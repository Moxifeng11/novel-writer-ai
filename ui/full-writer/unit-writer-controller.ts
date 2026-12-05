/**
 * unit-writer-controller.ts — 短篇/剧本的单元写作工作台
 *
 * 三栏：左单元列表、中正文编辑器 + AI 工具条、右大纲/设定/上一单元结尾。
 * 与长篇章节工作台的区别：不跑 11 步流水线，只做「读上下文 → 生成/续写/
 * 改写 → 保存 → 回写状态」这一条最短闭环。
 */
import type { App } from 'obsidian';
import { t } from '@/i18n';
import { Notice } from 'obsidian';
import type NovelWriterPlugin from '@/main';
import type { AIEngine } from '@/engine/ai-engine';
import type { CreationMode } from '@/shared/creation-mode';
import { getCreationModeLabel } from '@/shared/creation-mode';
import {
    listModeUnits,
    modeUnitDisplay,
    modeUnitLabel,
    type ModeUnitInfo,
} from '@/shared/mode-content';
import { countUnitWords, createBodyWriterUnitFilePort, createObsidianUnitFilePort, generateUnitText, loadUnitWriterContext, saveUnitBody, type UnitFilePort, type UnitGenerateOptions, type UnitWriteAction, type UnitWriterContext } from '@/engine/mode-unit-writer';
import { HumanizeReportModal } from '@/ui/humanize-report-modal';
import { evaluateModeUnitQuality, saveUnitQualityReport } from '@/engine/mode-unit-quality';
import { settleModeUnit } from '@/engine/mode-unit-settlement';
import { evaluateRevision } from '@/engine/revision/revision-guard';
import { isWrittenOrSettledStatus } from '@/shared/chapter-status';
import { modeRevisionOptions } from '@/shared/quality-profile';
import { namesFromEntitySummary } from '@/engine/mode-runtime';
import { resolveAssociations } from '@/engine/context/association-resolver';
import { ENGINE_NAMES } from '@/shared/engine-names';
import { StyleFingerprintLibrary } from '@/engine/style-fingerprint-library';
import { OperationConfirmModal } from '@/ui/components/progress/operation-confirm-modal';
import { showErrorNotice, showSuccessNotice, showWarningNotice } from '@/ui/components/notice-helpers';
import { canUndoRedo, ChapterHistoryStore, pushHistory, redoHistory, undoHistory } from '@/shared/edit-history';
import { SAVE_FEEDBACK_MS } from '@/shared/interaction-timing';
import { createLogger } from '@/shared/logger';
import type { ProtocolLine } from '@/shared/protocol-lines';
import { pushUsageScope } from '@/services/usage-ledger';
import type { WriterTab } from './full-writer-store';
import type { FlowDocKind } from './flow-panel-controller';
import { AUTOSAVE_DELAY_MS } from '@/shared/interaction-timing';
import { buildContextPrompt, buildPresetSelection } from '@/shared/write-context-modules';
import {
    buildGenerationOptionsPrompt,
    normalizeContentFocus,
    normalizeContinuationMode,
    normalizePacing,
} from '@/shared/write-generation-options';

const log = createLogger('UnitWriterController');

/**
 * UnitWriterDeps 类型定义。
 */
export interface UnitWriterDeps {
    app: App;
    plugin: NovelWriterPlugin;
    aiEngine: AIEngine;
    updateTab: (tabId: string, updates: Partial<WriterTab>) => void;
    refreshTabBar: () => void;
    onOpenDocument: (project: string, mode: CreationMode, kind: FlowDocKind) => void;
    onCreateUnits: (project: string) => void;
    onOpenFlow: (project: string) => void;
}

interface RewriteSelection {
    start: number;
    end: number;
    originalText: string;
}

/**
 * UnitWriterController 类。
 */
export class UnitWriterController {
    private container: HTMLElement | null = null;
    /** tabContent 本体；类加在子容器上，切换单元时仍需复用这层 */
    private hostEl: HTMLElement | null = null;
    private tab: WriterTab | null = null;
    private ctx: UnitWriterContext | null = null;
    private units: ModeUnitInfo[] = [];
    private port: UnitFilePort;

    private editorEl: HTMLTextAreaElement | null = null;
    private headerMetaEl: HTMLElement | null = null;
    private saveStateEl: HTMLElement | null = null;
    private aiStatusEl: HTMLElement | null = null;
    private qualityEl: HTMLElement | null = null;
    private toolbarEl: HTMLElement | null = null;

    private dirty = false;
    private saveTimer: number | null = null;
    private saving: Promise<void> | null = null;
    private pendingSaveOptions: { markWritten?: boolean; title?: string } = {};
    private running = false;
    /** 生成轮次；取消/新一轮生成后旧续体据此停止回写（AR27） */
    private runSeq = 0;
    private abortController: AbortController | null = null;
    private pendingRewrite: RewriteSelection | null = null;
    /** 本次生成解析出的协议行，保存时另写待确认清单 */
    private pendingProtocolLines: ProtocolLine[] = [];
    private destroyed = false;

    private readonly editHistory = new ChapterHistoryStore();
    private lastHistoryPushAt = 0;
    private undoBtn: HTMLButtonElement | null = null;
    private redoBtn: HTMLButtonElement | null = null;
    private historyBarEl: HTMLElement | null = null;

    constructor(private readonly deps: UnitWriterDeps) {
        this.port = createObsidianUnitFilePort(deps.app);
    }

    /**
     * 渲染。
     * @param container - 容器元素
     * @param tab - 页签
     */
    async render(container: HTMLElement, tab: WriterTab): Promise<void> {
        // 控制器会跨单元/跨页签复用：先落盘，否则重新 render 会用磁盘旧内容
        // 覆盖未保存的编辑，或让旧定时器把正文写到错误路径。
        if (this.ctx && this.editorEl && (this.dirty || this.saveTimer !== null)) {
            const saved = await this.flushSave();
            if (!saved) {
                // 落盘失败还继续 render，会用磁盘旧内容顶掉未保存的正文；取消本次切换
                new Notice(t('fullwriter.uw.saveFailedBlockSwitch'), 5000);
                return;
            }
        }
        this.hostEl = container;
        this.tab = tab;
        this.destroyed = false;
        container.empty();
        this.container = container.createDiv({ cls: 'nw-unit-panel' });

        if (!tab.project || !tab.unitNumber) {
            this.ctx = null;
            this.container.createDiv({ cls: 'nw-unit-empty', text: t('fullwriter.uw.missingInfo') });
            return;
        }

        const loading = this.container.createDiv({ cls: 'nw-unit-loading', text: t('fullwriter.uw.readingUnit') });
        try {
            const mode = tab.mode ?? 'short';
            this.units = listModeUnits(this.deps.app, tab.project, mode);
            this.ctx = await loadUnitWriterContext(this.deps.app, tab.project, mode, tab.unitNumber, {
                vectorStore: this.deps.plugin.engineRegistry.getOrNull(ENGINE_NAMES.KNOWLEDGE_VECTOR_STORE),
                fingerprintLibrary: StyleFingerprintLibrary.get(this.deps.app, tab.project),
            });
            if (this.destroyed) return;
            loading.remove();
            this.renderLayout();
        } catch (e) {
            loading.remove();
            const message = e instanceof Error ? e.message : String(e);
            const error = this.container.createDiv({ cls: 'nw-unit-error' });
            error.createDiv({ cls: 'nw-unit-error-title', text: t('fullwriter.uw.readFailed') });
            error.createDiv({ cls: 'nw-unit-error-detail', text: message });
            const retry = error.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: t('fullwriter.fp.retry') });
            retry.onclick = () => { void this.render(container, tab); };
        }
    }

    /**
     * 释放。
     */
    dispose(): void {
        this.destroyed = true;
        this.abortController?.abort();
        this.abortController = null;
        if (this.saveTimer !== null) {
            window.clearTimeout(this.saveTimer);
            this.saveTimer = null;
        }
        if (this.dirty) void this.flushSave();
        this.container = null;
        this.hostEl = null;
        this.ctx = null;
        this.tab = null;
    }

    /**
     * cancelActiveGeneration 方法。
     */
    cancelActiveGeneration(): void {
        if (!this.running && !this.abortController) return;
        this.abortController?.abort();
        this.abortController = null;
        this.running = false;
        this.setAiStatus(t('fullwriter.uw.aiCancelled'));
    }

    // ============================================================
    // 布局
    // ============================================================

    private renderLayout(): void {
        if (!this.container || !this.ctx) return;
        this.container.empty();
        const layout = this.container.createDiv({ cls: 'nw-unit-layout' });
        const sidebar = layout.createDiv({ cls: 'nw-unit-sidebar' });
        const main = layout.createDiv({ cls: 'nw-unit-main' });
        const inspector = layout.createDiv({ cls: 'nw-unit-inspector' });

        this.renderSidebar(sidebar);
        this.renderEditor(main);
        this.renderInspector(inspector);
    }

    private renderSidebar(sidebar: HTMLElement): void {
        if (!this.ctx) return;
        const mode = this.ctx.mode;
        const label = modeUnitLabel(mode);

        const head = sidebar.createDiv({ cls: 'nw-unit-sidebar-head' });
        head.createDiv({ cls: 'nw-unit-sidebar-title', text: `${getCreationModeLabel(mode)} · ${this.units.length} ${label}` });
        const createBtn = head.createEl('button', { cls: 'nw-btn nw-btn-secondary nw-unit-create', text: t('fullwriter.uw.createBtn', { unit: label }) });
        createBtn.onclick = () => {
            if (this.ctx) this.deps.onCreateUnits(this.ctx.project);
        };

        const nav = sidebar.createDiv({ cls: 'nw-unit-nav' });
        const prev = nav.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: t('fullwriter.uw.prevUnitBtn', { unit: label }) });
        prev.disabled = !this.units.some(unit => unit.number < (this.ctx?.unitNumber ?? 0));
        prev.onclick = () => {
            const target = [...this.units].reverse().find(unit => unit.number < (this.ctx?.unitNumber ?? 0));
            if (target) void this.switchUnit(target.number);
        };
        const next = nav.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: t('fullwriter.uw.nextUnitBtn', { unit: label }) });
        next.disabled = !this.units.some(unit => unit.number > (this.ctx?.unitNumber ?? 0));
        next.onclick = () => {
            const target = this.units.find(unit => unit.number > (this.ctx?.unitNumber ?? 0));
            if (target) void this.switchUnit(target.number);
        };

        if (this.units.length === 0) {
            const empty = sidebar.createDiv({ cls: 'nw-unit-sidebar-empty' });
            empty.createDiv({ text: t('fullwriter.uw.noSkeleton', { unit: label }) });
            empty.createDiv({ cls: 'nw-unit-sidebar-empty-hint', text: t('fullwriter.uw.noSkeletonHint', { unit: label }) });
            return;
        }

        const list = sidebar.createEl('ul', { cls: 'nw-unit-list' });
        for (const unit of this.units) {
            const item = list.createEl('li', {
                cls: `nw-unit-list-item${unit.number === this.ctx.unitNumber ? ' nw-is-active' : ''}${isWrittenOrSettledStatus(unit.status) ? ' nw-is-written' : ''}`,
            });
            item.createSpan({ cls: 'nw-unit-list-num', text: unit.unitName });
            item.createSpan({ cls: 'nw-unit-list-title', text: unit.title || t('fullwriter.uw.untitled') });
            item.createSpan({
                cls: 'nw-unit-list-words',
                text: unit.words > 0 ? t('fullwriter.uw.wordCount', { count: unit.words }) : (isWrittenOrSettledStatus(unit.status) ? t('fullwriter.uw.written') : t('fullwriter.uw.pendingWrite')),
            });
            item.onclick = () => {
                if (unit.number !== this.ctx?.unitNumber) void this.switchUnit(unit.number);
            };
        }

        const active = list.querySelector('.is-active') as HTMLElement | null;
        active?.scrollIntoView({ block: 'nearest' });
    }

    private renderEditor(main: HTMLElement): void {
        if (!this.ctx) return;
        const header = main.createDiv({ cls: 'nw-unit-header' });

        const titleInput = header.createEl('input', {
            cls: 'nw-unit-title-input',
            attr: { type: 'text', placeholder: t('fullwriter.uw.titlePlaceholder', { unit: this.ctx.unitName }) },
        });
        titleInput.value = this.units.find(unit => unit.number === this.ctx?.unitNumber)?.title || '';
        titleInput.addEventListener('input', () => {
            this.pendingSaveOptions.title = titleInput.value.trim();
            this.dirty = true;
            this.scheduleSave();
        });

        this.headerMetaEl = header.createDiv({ cls: 'nw-unit-header-meta' });
        this.saveStateEl = this.headerMetaEl.createSpan({ cls: 'nw-unit-save-state', text: t('fullwriter.uw.stateSaved') });
        this.historyBarEl = header.createDiv({ cls: 'nw-unit-history' });
        this.undoBtn = this.historyBarEl.createEl('button', {
            cls: 'nw-btn nw-btn-secondary nw-unit-history-btn',
            text: t('fullwriter.uw.undoBtn'),
            attr: { type: 'button', title: t('fullwriter.uw.undoTip'), 'aria-label': t('fullwriter.uw.undoBtn') },
        });
        this.undoBtn.onclick = () => this.undoEdit();
        this.redoBtn = this.historyBarEl.createEl('button', {
            cls: 'nw-btn nw-btn-secondary nw-unit-history-btn',
            text: t('fullwriter.uw.redoBtn'),
            attr: { type: 'button', title: t('fullwriter.uw.redoTip'), 'aria-label': t('fullwriter.uw.redoBtn') },
        });
        this.redoBtn.onclick = () => this.redoEdit();
        this.updateHeaderMeta();

        this.editorEl = main.createEl('textarea', {
            cls: 'nw-unit-editor',
            attr: {
                placeholder: t('fullwriter.uw.bodyPlaceholder'),
                spellcheck: 'false',
            },
        });
        this.editorEl.value = this.ctx.existingBody.replace(/^\n+/, '');
        this.lastHistoryPushAt = 0;
        this.seedHistory();
        this.editorEl.addEventListener('input', () => {
            this.dirty = true;
            this.updateHeaderMeta();
            this.setSaveState(t('fullwriter.uw.stateEditing'));
            this.scheduleSave();
            this.pushHistorySnapshot();
        });
        // 失焦时补一版：800ms 节流可能吞掉最后一段输入，切走后就找不回来了
        this.editorEl.addEventListener('blur', () => this.pushHistorySnapshot(true));
        // Ctrl+S 绑在单元容器上而不是 textarea 上（审计 A-2）：焦点落在工具条按钮/标题框时
        // 事件不会到 textarea，快捷键就落回 Obsidian，而工具条 tip 承诺的是「保存正文」。
        main.addEventListener('keydown', (event: KeyboardEvent) => {
            if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
            const key = event.key.toLowerCase();
            // 撤销/重做走自建栈（A-17）：textarea 原生栈在切单元/重开页签后不可用
            if (event.target === this.editorEl && (key === 'z' || key === 'y')) {
                event.preventDefault();
                if (key === 'y' || event.shiftKey) this.redoEdit();
                else this.undoEdit();
                return;
            }
            if (key !== 's') return;
            event.preventDefault();
            void this.flushSave().then(ok => {
                if (ok) showSuccessNotice(t('common.bodySaved'), { timeout: SAVE_FEEDBACK_MS });
            });
        });

        this.toolbarEl = main.createDiv({ cls: 'nw-unit-toolbar' });
        this.renderToolbar();

        this.aiStatusEl = main.createDiv({ cls: 'nw-unit-ai-status' });
    }

    private renderToolbar(): void {
        if (!this.toolbarEl) return;
        this.toolbarEl.empty();
        const make = (label: string, primary: boolean, onClick: () => void): HTMLButtonElement => {
            const button = this.toolbarEl!.createEl('button', {
                cls: `nw-btn ${primary ? 'nw-btn-primary' : 'nw-btn-secondary'}`,
                text: label,
                attr: { type: 'button' },
            });
            button.disabled = this.running;
            button.onclick = onClick;
            return button;
        };

        const hasBody = countUnitWords(this.getBody()) > 80;
        make(hasBody ? t('fullwriter.uw.regenSectionBtn') : t('fullwriter.uw.aiGenSectionBtn'), !hasBody, () => { void this.runAI('generate'); });
        make(t('fullwriter.uw.continueBtn'), false, () => { void this.runAI('continue'); });
        make(t('fullwriter.uw.rewriteSelBtn'), false, () => { void this.runAI('rewrite'); });
        const qualityLabel = (this.ctx?.mode ?? 'short') === 'script' ? t('fullwriter.uw.qcScript') : t('fullwriter.uw.qcSixDim');
        make(qualityLabel, false, () => { void this.runQualityCheck(); });
        make(t('fullwriter.uw.humanCheckBtn'), false, () => this.openHumanizeReport());
        const complete = make(t('fullwriter.uw.completeBtn', { unit: modeUnitLabel(this.ctx?.mode ?? 'short') }), false, () => { void this.completeUnit(); });
        make(t('fullwriter.uw.settleBtn'), false, () => { void this.settleCurrentUnit(); });
        complete.addClass('nw-unit-complete');
    }

    private renderInspector(inspector: HTMLElement): void {
        if (!this.ctx) return;
        const mode = this.ctx.mode;
        const label = modeUnitLabel(mode);
        inspector.createDiv({ cls: 'nw-unit-inspector-title', text: t('fullwriter.uw.referenceTitle') });

        this.renderInspectorSection(
            inspector,
            t('fullwriter.uw.sectionOutline', { unit: label }),
            this.ctx.outlineSection || t('fullwriter.uw.noOutlineSection'),
            () => this.deps.onOpenDocument(this.ctx!.project, mode, 'outline'),
        );

        this.renderInspectorSection(
            inspector,
            mode === 'script' ? t('fullwriter.selector.qtSceneBible') : t('fullwriter.selector.qtStoryCore'),
            this.ctx.storyDoc || t('fullwriter.uw.unfilled'),
            () => this.deps.onOpenDocument(this.ctx!.project, mode, mode === 'script' ? 'bible' : 'storyCore'),
        );

        if (this.ctx.previousTail) {
            this.renderInspectorSection(inspector, t('fullwriter.uw.prevTail', { unit: label }), this.ctx.previousTail, null);
        }

        this.qualityEl = inspector.createDiv({ cls: 'nw-unit-quality' });
        this.qualityEl.createDiv({ cls: 'nw-unit-quality-empty', text: t('fullwriter.uw.qualityHint') });

        const footer = inspector.createDiv({ cls: 'nw-unit-inspector-footer' });
        const flow = footer.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: t('cowrite.brief.viewFlowBtn') });
        flow.onclick = () => this.deps.onOpenFlow(this.ctx!.project);
    }

    private renderInspectorSection(
        parent: HTMLElement,
        title: string,
        content: string,
        onEdit: (() => void) | null,
    ): void {
        const details = parent.createEl('details', { cls: 'nw-unit-inspector-section', attr: { open: 'true' } });
        const summary = details.createEl('summary', { cls: 'nw-unit-inspector-summary' });
        summary.createSpan({ text: title });
        if (onEdit) {
            const edit = summary.createEl('button', { cls: 'nw-unit-inspector-edit', text: t('fullwriter.sr.editBtn2') });
            edit.onclick = (event) => {
                event.preventDefault();
                event.stopPropagation();
                onEdit();
            };
        }
        const pre = details.createDiv({ cls: 'nw-unit-inspector-content' });
        pre.setText(content.length > 2400 ? `${content.slice(0, 2400)}\n…` : content);
    }

    // ============================================================
    // 状态与保存
    // ============================================================

    private getBody(): string {
        return this.editorEl?.value ?? '';
    }

    private setBody(text: string): void {
        if (!this.editorEl) return;
        this.editorEl.value = text;
        this.dirty = true;
        this.updateHeaderMeta();
        // AI 结果 / 一键排版也是可撤销的一步
        this.pushHistorySnapshot(true);
    }

    private updateHeaderMeta(): void {
        if (!this.headerMetaEl || !this.ctx) return;
        const words = countUnitWords(this.getBody());
        const unit = this.units.find(item => item.number === this.ctx?.unitNumber);
        const written = isWrittenOrSettledStatus(unit?.status);
        this.headerMetaEl.setText(
            t('fullwriter.uw.summaryLine', { unit: this.ctx.unitName, words, state: written ? t('fullwriter.uw.written') : t('fullwriter.uw.pendingWrite') }),
        );
        if (this.saveStateEl) this.headerMetaEl.appendChild(this.saveStateEl);
    }

    /** 撤销栈键：按「项目|单元」隔离，切换单元再回来仍然可撤销 */
    private unitHistoryKey(): string {
        return (this.ctx?.project ?? '') + '|' + (this.ctx?.unitNumber ?? 0);
    }

    /** 用当前正文初始化该单元的撤销栈（已有栈则只补当前值） */
    private seedHistory(): void {
        if (!this.editorEl) return;
        const history = this.editHistory.get(this.unitHistoryKey(), this.editorEl.value);
        pushHistory(history, this.editorEl.value);
        this.refreshHistoryButtons();
    }

    /**
     * 提交一次撤销快照。
     *
     * @param force - 跳过节流（关键操作 / 失焦时用）
     */
    private pushHistorySnapshot(force = false): void {
        if (!this.editorEl) return;
        const now = Date.now();
        // 800ms 节流：连续打字不会产生几十个快照，但仍能按段撤销
        if (!force && now - this.lastHistoryPushAt < 800) return;
        this.lastHistoryPushAt = now;
        const history = this.editHistory.get(this.unitHistoryKey(), this.editorEl.value);
        pushHistory(history, this.editorEl.value);
        this.refreshHistoryButtons();
    }

    /** 执行撤销 */
    private undoEdit(): void {
        const editor = this.editorEl;
        if (!editor) return;
        const history = this.editHistory.get(this.unitHistoryKey(), editor.value);
        // 先把当前内容补进栈，避免「输入后立刻撤销」丢掉最新一版
        pushHistory(history, editor.value);
        const previous = undoHistory(history);
        if (previous === null) {
            showWarningNotice(t('cowrite.undoEarliest'), { timeout: 2000 });
            this.refreshHistoryButtons();
            return;
        }
        this.applyHistoryText(previous);
    }

    /** 执行重做 */
    private redoEdit(): void {
        const editor = this.editorEl;
        if (!editor) return;
        const history = this.editHistory.get(this.unitHistoryKey(), editor.value);
        const next = redoHistory(history);
        if (next === null) {
            showWarningNotice(t('cowrite.redoEmpty'), { timeout: 2000 });
            this.refreshHistoryButtons();
            return;
        }
        this.applyHistoryText(next);
    }

    /** 把历史状态写回编辑器并排入保存（不动撤销指针） */
    private applyHistoryText(text: string): void {
        const editor = this.editorEl;
        if (!editor) return;
        editor.value = text;
        editor.selectionStart = text.length;
        editor.selectionEnd = text.length;
        this.dirty = true;
        this.updateHeaderMeta();
        this.setSaveState(t('fullwriter.uw.stateEditing'));
        this.scheduleSave();
        this.refreshHistoryButtons();
    }

    /** 刷新撤销/重做按钮禁用态 */
    private refreshHistoryButtons(): void {
        if (!this.undoBtn || !this.redoBtn) return;
        const history = this.editHistory.get(this.unitHistoryKey(), this.editorEl?.value ?? '');
        const state = canUndoRedo(history);
        this.undoBtn.disabled = !state.canUndo;
        this.redoBtn.disabled = !state.canRedo;
    }

    private setSaveState(text: string): void {
        this.saveStateEl?.setText(text);
    }

    private setAiStatus(text: string): void {
        this.aiStatusEl?.setText(text);
    }

    private scheduleSave(): void {
        if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
        this.saveTimer = window.setTimeout(() => {
            this.saveTimer = null;
            void this.flushSave();
        }, AUTOSAVE_DELAY_MS);
    }

    private async flushSave(options: { markWritten?: boolean; title?: string } = {}): Promise<boolean> {
        if (this.saveTimer !== null) {
            window.clearTimeout(this.saveTimer);
            this.saveTimer = null;
        }
        this.pendingSaveOptions = { ...this.pendingSaveOptions, ...options };
        if (!this.ctx) return false;

        if (this.saving) {
            try { await this.saving; } catch { /* 上一轮已提示 */ }
        }
        if (!this.dirty && !this.pendingSaveOptions.markWritten && !this.pendingSaveOptions.title) {
            this.setSaveState(t('fullwriter.uw.stateSaved'));
            return true;
        }

        const ctx = this.ctx;
        const body = this.getBody();
        const protocolLines = this.pendingProtocolLines;
        const saveOptions: { markWritten?: boolean; title?: string; protocolLines?: ProtocolLine[] } = {
            ...this.pendingSaveOptions,
            ...(protocolLines.length > 0 ? { protocolLines } : {}),
        };
        this.pendingSaveOptions = {};
        this.dirty = false;
        this.setSaveState(t('fullwriter.uw.stateSaving'));

        let ok = false;
        const savePort = ctx.project && (ctx.mode === 'short' || ctx.mode === 'script')
            ? createBodyWriterUnitFilePort(this.deps.app, { project: ctx.project, mode: ctx.mode })
            : this.port;
        const run = saveUnitBody(savePort, ctx.unitPath, body, saveOptions);
        this.saving = run.then(() => undefined, () => undefined);
        try {
            const { words } = await run;
            this.setSaveState(t('fullwriter.uw.stateSaved'));
            const unit = this.units.find(item => item.number === ctx.unitNumber);
            if (unit) {
                unit.words = words;
                if (saveOptions.markWritten) unit.status = 'written';
            }
            // 清单已落盘；后续自动保存不再重复写
            if (this.pendingProtocolLines === protocolLines) this.pendingProtocolLines = [];
            ok = true;
        } catch (e) {
            this.dirty = true;
            this.setSaveState(t('fullwriter.uw.stateSaveFailed'));
            showErrorNotice(e instanceof Error ? e.message : String(e), { title: t('fullwriter.uw.saveFailedTitle'), timeout: 6000 });
        } finally {
            this.saving = null;
        }
        return ok;
    }

    // ============================================================
    // AI
    // ============================================================

    private getSelection(): RewriteSelection | null {
        if (!this.editorEl) return null;
        const start = this.editorEl.selectionStart;
        const end = this.editorEl.selectionEnd;
        if (start === end) return null;
        const originalText = this.editorEl.value.slice(start, end);
        if (!originalText.trim()) return null;
        return { start, end, originalText };
    }

    private async runAI(action: UnitWriteAction): Promise<void> {
        if (this.running || !this.ctx || !this.editorEl) return;

        if (action === 'generate' && countUnitWords(this.getBody()) > 80) {
            const confirmed = await OperationConfirmModal.confirm(this.deps.app, {
                title: t('fullwriter.uw.regenConfirmTitle'),
                description: t('fullwriter.uw.regenConfirmDesc'),
                confirmText: t('fullwriter.uw.regenConfirmOk'),
                cancelText: t('common.cancel'),
                warning: t('fullwriter.uw.regenConfirmWarning'),
            });
            if (!confirmed) return;
        }

        if (action === 'rewrite') {
            const selection = this.getSelection();
            if (!selection) {
                new Notice(t('fullwriter.uw.needSelection'), 4000);
                return;
            }
            this.pendingRewrite = selection;
        }

        const ctx = this.ctx;
        const originalBody = this.getBody();
        const selection = this.pendingRewrite;
        try {
            const bundle = await resolveAssociations({
                app: this.deps.app,
                project: ctx.project,
                task: 'unit',
                text: (selection?.originalText || originalBody).slice(-1600),
                chapter: ctx.unitNumber,
                budgetTokens: 800,
            });
            ctx.associationText = bundle.text;
        } catch {
            ctx.associationText = '';
        }

        // 2026-12-04：短篇/剧本单元写作此前绕过专注模式/视角/衔接/侧重/节奏，
        // 用户在设置页改这些选项在这里不生效——与续写弹窗同一类分裂，现补齐。
        try {
            const settings = this.deps.plugin.settings;
            const preset = settings.writeContextPreset || 'focus';
            const view = settings.writingPerspective || 'thirdLimited';
            ctx.contextModules = [
                buildContextPrompt(buildPresetSelection(preset), view),
                buildGenerationOptionsPrompt({
                    continuationMode: normalizeContinuationMode(settings.continuationMode),
                    contentFocus: normalizeContentFocus(settings.contentFocus),
                    pacing: normalizePacing(settings.writingPace),
                }),
            ].filter(part => part.trim().length > 0).join('\n\n');
        } catch { // silent-ok: 上下文模块组装失败不应阻断写作，退化为不注入
            ctx.contextModules = '';
        }

        this.running = true;
        this.pendingProtocolLines = [];
        const runSeq = ++this.runSeq;
        const controller = new AbortController();
        const signal = controller.signal;
        this.abortController = controller;
        this.renderToolbar();
        this.setAiStatus(action === 'rewrite' ? t('fullwriter.uw.aiRewriting') : t('fullwriter.uw.aiWriting'));
        let streamed = '';
        let generated = '';
        let buffer = '';
        let flushTimer: number | null = null;

        const flushStream = (): void => {
            if (flushTimer !== null) return;
            flushTimer = window.setTimeout(() => {
                flushTimer = null;
                // 取消/切单元/已被新一轮生成接管后，旧定时器不得再改写编辑器（AR27）
                if (action === 'rewrite' || !this.editorEl
                    || this.runSeq !== runSeq || this.ctx !== ctx || signal.aborted) return;
                this.editorEl.value = buffer;
                this.editorEl.scrollTop = this.editorEl.scrollHeight;
                this.updateHeaderMeta();
            }, 60);
        };

        const options: UnitGenerateOptions = {
            model: this.deps.plugin.settings.proModel,
            maxTokens: this.deps.plugin.settings.maxOutput,
            compressionMode: this.deps.plugin.settings.contextCompressionMode ?? 'extractive',
            selection: selection?.originalText,
            signal,
            structuredChangeLines: this.deps.plugin.settings.structuredChangeLines === true,
            onProtocolLines: (lines) => {
                this.pendingProtocolLines = lines;
            },
            onDelta: (chunk) => {
                streamed += chunk;
                if (action === 'rewrite') {
                    this.setAiStatus(t('fullwriter.uw.aiRewritingWords', { count: countUnitWords(streamed) }));
                    return;
                }
                buffer = action === 'generate'
                    ? streamed
                    : `${originalBody.replace(/\s+$/, '')}\n\n${streamed}`;
                flushStream();
            },
        };

        try {
            if (action === 'generate') {
                buffer = '';
                this.editorEl.value = '';
            } else if (action === 'continue') {
                buffer = originalBody.replace(/\s+$/, '');
            }
            // 用量归因：本次生成/续写/改写挂到 source=unit + 项目 + 「单元#动作」，
            // 账本记录不再全部混进「ai」来源；嵌套 try/finally 保证 scope 一定退出。
            const exitUsage = pushUsageScope({
                source: 'unit',
                project: ctx.project,
                stepKey: `${ctx.unitName}#${action}`,
            });
            try {
                generated = await generateUnitText(this.deps.aiEngine, ctx, action, options);
            } finally {
                exitUsage();
            }
            // 取消/切单元/已被新一轮生成接管时，迟到的结果不得写进编辑器或落盘（AR27）
            if (signal.aborted || this.runSeq !== runSeq || this.ctx !== ctx) return;

            if (action === 'rewrite' && selection) {
                const current = this.getBody();
                const gate = evaluateRevision(
                    selection.originalText,
                    generated,
                    modeRevisionOptions(ctx.mode, namesFromEntitySummary(ctx.entities ?? '')),
                );
                if (!gate.accept) {
                    showWarningNotice(gate.reasons.join('；'), { title: t('fullwriter.uw.rewriteNotApplied'), timeout: 8000 });
                    this.setAiStatus(t('fullwriter.uw.gateBlocked'));
                } else if (current.slice(selection.start, selection.end) !== selection.originalText) {
                    showWarningNotice(t('cowrite.rewriteSourceChanged'), { timeout: 6000 });
                } else {
                    this.setBody(
                        `${current.slice(0, selection.start)}${generated}${current.slice(selection.end)}`,
                    );
                }
            } else {
                // 流式 buffer 含模型原样输出；这里改用已剥离协议行的返回值，
                // 避免保存时把 CR/CI 等协议行写进正文。
                buffer = action === 'generate'
                    ? generated
                    : `${originalBody.replace(/\s+$/, '')}\n\n${generated}`;
                this.editorEl.value = buffer || originalBody;
                this.dirty = true;
                this.pushHistorySnapshot(true);
            }

            this.pendingRewrite = null;
            this.updateHeaderMeta();
            this.setAiStatus(t('fullwriter.uw.aiDoneSaved', { count: countUnitWords(generated) }));
            await this.flushSave();
            this.renderToolbar();
        } catch (e) {
            // 旧续体不得回写已切换的单元，也不得覆盖新一轮生成（AR27）
            if (this.runSeq !== runSeq || this.ctx !== ctx || !this.editorEl) return;
            const name = (e as { name?: string })?.name;
            this.editorEl.value = originalBody;
            this.pushHistorySnapshot(true);
            // 生成前手写的内容可能还没到自动保存时间；取消/失败时也要落盘
            this.dirty = true;
            void this.flushSave();
            if (name === 'AbortError') {
                this.setAiStatus(t('fullwriter.uw.aiCancelledNoChange'));
            } else {
                const message = e instanceof Error ? e.message : String(e);
                log.warn('[单元写作] 生成失败:', message);
                this.setAiStatus(t('fullwriter.uw.genFailedStatus', { msg: message }));
                showErrorNotice(message, { title: t('cowrite.genFailedTitle'), timeout: 8000 });
            }
        } finally {
            if (flushTimer !== null) window.clearTimeout(flushTimer);
            // 被取消或新一轮生成接管时，旧续体不得清掉新一轮的运行状态（AR27）
            if (this.abortController === controller) {
                this.running = false;
                this.abortController = null;
            }
            this.renderToolbar();
        }
    }

    // ============================================================
    // 质量检查 / 完成 / 切换
    // ============================================================

    /**
     * 本单元六维质检：复用 QualityScoreEngine + 模式专属检查（开篇钩子/可拍性），
     * 结果写回单元 frontmatter 与 `04-质检`/`05-质检` 报告。不调 AI。
     */
    private async runQualityCheck(): Promise<void> {
        if (!this.qualityEl || !this.ctx) return;
        const body = this.getBody();
        if (countUnitWords(body) < 100) {
            new Notice(t('fullwriter.uw.tooShortForCheck'), 4000);
            return;
        }
        const heavy = this.deps.plugin.engineRegistry.getOrNull(ENGINE_NAMES.HEAVY_TASK_WORKER_MANAGER);
        if (!heavy) {
            new Notice(t('fullwriter.uw.qualityEngineNotInit'), 6000);
            return;
        }
        this.qualityEl.empty();
        this.qualityEl.createDiv({ cls: 'nw-unit-quality-loading', text: t('fullwriter.uw.qualityRunning') });
        try {
            const report = await evaluateModeUnitQuality({
                mode: this.ctx.mode,
                body,
                title: this.ctx.unitName,
                outline: this.ctx.outlineSection,
                characterNames: namesFromEntitySummary(this.ctx.entities ?? ''),
                evaluator: {
                    evaluate: (text, context, _signal) => heavy.evaluateQuality(text, context).catch(error => {
                        throw error;
                    }),
                },
            });
            if (!this.qualityEl) return;
            this.qualityEl.empty();

            const head = this.qualityEl.createDiv({ cls: 'nw-unit-quality-head' });
            head.createSpan({ cls: 'nw-unit-quality-score', text: String(report.overallScore) });
            head.createSpan({ cls: 'nw-unit-quality-unit', text: '/100' });
            head.createSpan({ cls: `nw-unit-quality-result ${report.passed ? 'nw-is-pass' : 'nw-is-fail'}`, text: report.passed ? t('fullwriter.uw.passed') : t('fullwriter.uw.notPassed') });
            head.createSpan({ cls: 'nw-unit-quality-level', text: report.grade });

            const grid = this.qualityEl.createDiv({ cls: 'nw-unit-quality-grid' });
            for (const item of report.dimensions) {
                const cell = grid.createDiv({ cls: 'nw-unit-quality-cell' });
                cell.createSpan({ cls: 'nw-unit-quality-label', text: item.label });
                cell.createSpan({
                    cls: `nw-unit-quality-value${item.score < 55 ? ' nw-is-low' : ''}`,
                    text: String(item.score),
                });
            }

            const extras = this.qualityEl.createDiv({ cls: 'nw-unit-quality-extras' });
            for (const item of report.extras) {
                extras.createDiv({
                    cls: `nw-unit-quality-extra${item.passed ? '' : ' nw-is-warn'}`,
                    text: `${item.passed ? '✅' : '⚠️'} ${item.label}：${item.value}`,
                });
            }

            if (report.issues.length > 0) {
                const issues = this.qualityEl.createDiv({ cls: 'nw-unit-quality-issues' });
                issues.createDiv({ cls: 'nw-unit-quality-issues-title', text: t('fullwriter.uw.mainIssues') });
                for (const issue of report.issues.slice(0, 6)) {
                    issues.createDiv({ cls: 'nw-unit-quality-issue', text: `· ${issue}` });
                }
            } else {
                this.qualityEl.createDiv({ cls: 'nw-unit-quality-empty', text: t('fullwriter.uw.noIssues') });
            }

            const path = await saveUnitQualityReport(
                this.deps.app,
                this.ctx.project,
                this.ctx.unitPath,
                this.ctx.unitName,
                report,
            );
            this.qualityEl.createDiv({ cls: 'nw-unit-quality-saved', text: t('fullwriter.uw.savedTo', { path }) });
            this.setAiStatus(t('fullwriter.uw.qualityResult', { result: report.passed ? t('fullwriter.uw.passed') : t('fullwriter.uw.notPassed'), score: report.overallScore }));
        } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            showErrorNotice(message, { title: t('fullwriter.uw.qualityFailedTitle'), timeout: 8000 });
            if (!this.qualityEl) return;
            this.qualityEl.empty();
            this.qualityEl.createDiv({
                cls: 'nw-unit-error-detail',
                text: t('fullwriter.uw.qualityFailedBody', { msg: message }),
            });
        }
    }

    /** 单元结算：出场确认 + status=settled；失败给可见原因。 */
    private async settleCurrentUnit(): Promise<void> {
        if (!this.ctx) return;
        const body = this.getBody();
        if (countUnitWords(body) < 50) {
            new Notice(t('fullwriter.uw.tooShortForSettle'), 5000);
            return;
        }
        const saved = await this.flushSave({ markWritten: true });
        if (!saved) return;
        const settlement = this.deps.plugin.engineRegistry.getOrNull(ENGINE_NAMES.SETTLEMENT_ENGINE);
        if (!settlement) {
            new Notice(t('fullwriter.uw.settleEngineNotInit'), 6000);
            return;
        }
        try {
            const result = await settleModeUnit(
                this.deps.app,
                settlement,
                this.ctx.project,
                this.ctx.unitPath,
                this.ctx.unitName,
                this.ctx.mode,
                body,
            );
            if (result.detail.lightPartial) {
                // 部分失败不能报成功，单元 status 也保持未结算，便于重跑
                showWarningNotice(t('fullwriter.uw.settledPartial', { unit: this.ctx.unitName }), { timeout: 8000 });
                this.setAiStatus(t('fullwriter.uw.settledPartialStatus', { path: result.reportPath }));
            } else {
                showSuccessNotice(t('fullwriter.uw.settled', { unit: this.ctx.unitName, count: result.updated }), { timeout: 5000 });
                this.setAiStatus(t('fullwriter.uw.settledStatus', { path: result.reportPath }));
            }
            this.updateHeaderMeta();
        } catch (e) {
            showErrorNotice(e instanceof Error ? e.message : String(e), { title: t('fullwriter.uw.settleFailedTitle'), timeout: 8000 });
        }
    }

    private openHumanizeReport(): void {
        const body = this.getBody();
        if (!body.trim()) {
            new Notice(t('fullwriter.uw.bodyStillEmpty'), 3000);
            return;
        }
        new HumanizeReportModal(this.deps.app, {
            bodyText: body,
            onApply: async (nextText: string) => {
                this.setBody(nextText);
                const saved = await this.flushSave();
                // 保存失败时 flushSave 已提示错误，这里不能再报「已重排」
                if (saved) showSuccessNotice(t('fullwriter.uw.rearranged'), { timeout: 3000 });
            },
        }).open();
    }

    private async completeUnit(): Promise<void> {
        if (!this.ctx) return;
        if (countUnitWords(this.getBody()) < 50) {
            new Notice(t('fullwriter.uw.tooShortToComplete'), 5000);
            return;
        }
        const saved = await this.flushSave({ markWritten: true });
        if (!saved) return;
        showSuccessNotice(t('fullwriter.uw.markedWritten', { unit: this.ctx.unitName }), { timeout: 4000 });

        const current = this.ctx.unitNumber;
        const next = this.units.find(unit => unit.number > current);
        if (next) {
            await this.switchUnit(next.number);
            return;
        }
        if (this.ctx) this.deps.onOpenFlow(this.ctx.project);
    }

    private async switchUnit(targetNumber: number): Promise<void> {
        if (!this.ctx || !this.tab) return;
        if (targetNumber === this.ctx.unitNumber) return;
        this.abortController?.abort();
        const saved = await this.flushSave();
        if (!saved) {
            // 当前单元未落盘就切走，旧编辑会永远丢失；提示后停在原单元
            new Notice(t('fullwriter.uw.saveFailedBlockSwitch'), 5000);
            return;
        }

        const mode = this.ctx.mode;
        const unitName = modeUnitDisplay(targetNumber, mode);
        this.tab.unitNumber = targetNumber;
        this.tab.unitName = unitName;
        this.tab.label = `✍️ ${unitName}`;
        this.deps.updateTab(this.tab.id, {
            unitNumber: targetNumber,
            unitName,
            label: this.tab.label,
        });
        this.deps.refreshTabBar();
        this.ctx = null;
        if (this.hostEl) await this.render(this.hostEl, this.tab);
    }
}
