/**
 * opening-explore-modal.ts — 开书探讨（11 步引导）
 *
 * 对应云笔「探讨模式」：每步一问，带引导说明 / 输入占位 / 快速想法；
 * 第 10 步「情节脉络」必须等前 9 步全部有答案才能进入。
 *
 * 答案写进 `01-世界架构/设定库.md` 的受管块，现有正文上下文自动消费。
 */
import { App, Modal, Notice, TFile } from 'obsidian';
import { ObsidianFileSystem } from '@/shared/file-system-port';
import {
    OPENING_EXPLORE_STEPS,
    exploreProgress,
    missingExploreDependencies,
    type OpeningExploreAnswers,
} from '@/shared/opening-explore';
import { loadOpeningExplore, saveOpeningExploreStep } from '@/engine/opening-explore-service';
import { getSettingLibPath } from '@/shared/paths';
import { createLogger } from '@/shared/logger';
import { t } from '@/i18n';

const log = createLogger('OpeningExploreModal');

/**
 * 开书探讨弹窗。
 */
export class OpeningExploreModal extends Modal {
    private readonly project: string;
    private readonly fs: ObsidianFileSystem;
    private answers: OpeningExploreAnswers = {};
    private current = 0;
    private draft = '';
    private listEl: HTMLElement | null = null;
    private mainEl: HTMLElement | null = null;
    private saving = false;
    /** 加载代际/关闭标记：关闭后丢弃迟到的答案读取，避免重绘已分离 DOM */
    private loadSeq = 0;
    private closed = false;

    /**
     * @param app - Obsidian 应用
     * @param project - 项目路径
     */
    constructor(app: App, project: string) {
        super(app);
        this.project = project;
        this.fs = new ObsidianFileSystem(app);
    }

    /** 打开时加载。 */
    onOpen(): void {
        this.closed = false;
        // 2026-12-02 用户要求：开书探讨改回居中弹窗（不再走右侧抽屉）。
        // 11 步引导 + 步骤列表 + 输入区需要横向空间，居中的 900px 档比 520px 抽屉更合适。
        this.modalEl.addClass('nw-scope', 'nw-modal', 'nw-modal-lg');
        this.titleEl.setText(t('openingExplore.title'));
        this.contentEl.empty();
        this.contentEl.addClass('nw-opening-explore');
        const content = this.contentEl.createDiv({ cls: 'nw-opening-explore-content' });
        this.listEl = content.createDiv({ cls: 'nw-opening-explore-steps' });
        this.mainEl = content.createDiv({ cls: 'nw-opening-explore-main' });
        void this.load();
    }

    /** 关闭时把当前草稿落盘（失败只记录，不阻塞关闭）。 */
    onClose(): void {
        this.closed = true;
        this.loadSeq += 1;
        void this.saveDraft();
        this.contentEl.empty();
    }

    /** 读取答案并渲染。 */
    private async load(): Promise<void> {
        const seq = ++this.loadSeq;
        const answers = await loadOpeningExplore(this.fs, this.project);
        if (seq !== this.loadSeq || this.closed) return;
        this.answers = answers;
        const firstUnfinished = OPENING_EXPLORE_STEPS.findIndex(
            (step) => !String(this.answers[step.id] ?? '').trim() && this.isUnlocked(step.id),
        );
        this.current = firstUnfinished >= 0 ? firstUnfinished : 0;
        this.draft = this.answers[OPENING_EXPLORE_STEPS[this.current].id] ?? '';
        this.render();
    }

    /** 渲染侧栏 + 主区。 */
    private render(): void {
        if (!this.listEl || !this.mainEl) return;
        this.listEl.empty();
        const progress = exploreProgress(this.answers);
        this.listEl.createDiv({
            cls: 'nw-opening-explore-progress',
            text: t('openingExplore.progress', { done: String(progress.done), total: String(progress.total) }),
        });
        OPENING_EXPLORE_STEPS.forEach((step, index) => {
            const unlocked = this.isUnlocked(step.id);
            const done = Boolean(String(this.answers[step.id] ?? '').trim());
            const row = this.listEl!.createDiv({
                cls: `nw-opening-explore-step${index === this.current ? ' is-active' : ''}${done ? ' is-done' : ''}${unlocked ? '' : ' is-locked'}`,
            });
            row.tabIndex = 0;
            row.setAttribute('role', 'button');
            row.addEventListener('keydown', (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                void this.goTo(index);
            });
            row.createSpan({ cls: 'nw-opening-explore-step-no', text: String(index + 1) });
            row.createSpan({ cls: 'nw-opening-explore-step-title', text: t(step.titleKey) });
            row.createSpan({ cls: 'nw-opening-explore-step-state', text: done ? '✓' : unlocked ? '' : '🔒' });
            row.addEventListener('click', () => void this.goTo(index));
        });
        this.renderMain();
    }

    /** 渲染当前步骤的主区。 */
    private renderMain(): void {
        if (!this.mainEl) return;
        const step = OPENING_EXPLORE_STEPS[this.current];
        const unlocked = this.isUnlocked(step.id);
        this.mainEl.empty();
        this.mainEl.createEl('h3', { text: `${this.current + 1}. ${t(step.titleKey)}` });
        this.mainEl.createEl('p', { cls: 'nw-opening-explore-guide', text: t(step.guideKey) });
        if (!unlocked) {
            const missing = missingExploreDependencies(step, this.answers)
                .map((id) => t(OPENING_EXPLORE_STEPS.find((item) => item.id === id)?.titleKey ?? ''));
            this.mainEl.createEl('p', {
                cls: 'nw-opening-explore-locked',
                text: t('openingExplore.locked', { steps: missing.join(', ') }),
            });
            return;
        }
        const ideas = this.mainEl.createDiv({ cls: 'nw-opening-explore-ideas' });
        for (const key of step.ideaKeys) {
            // i18n-dynamic-ok: 键值来自 shared/opening-explore.ts 的 ideaKeys 字面量数组，静态检查不追踪循环变量
            const ideaText = t(key);
            const idea = ideas.createEl('button', { cls: 'nw-opening-explore-idea', text: ideaText });
            idea.addEventListener('click', () => this.applyIdea(ideaText));
        }
        const textarea = this.mainEl.createEl('textarea', {
            cls: 'nw-opening-explore-input',
            attr: { placeholder: t(step.placeholderKey), rows: '8' },
        });
        textarea.value = this.draft;
        textarea.addEventListener('input', () => { this.draft = textarea.value; });
        const actions = this.mainEl.createDiv({ cls: 'nw-opening-explore-actions' });
        const save = actions.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: t('openingExplore.save') });
        save.addEventListener('click', () => void this.saveDraft(true));
        const next = actions.createEl('button', { cls: 'nw-btn nw-btn-primary', text: t('openingExplore.saveNext') });
        next.addEventListener('click', () => void this.saveAndNext());
        const open = actions.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: t('openingExplore.openSettingLib') });
        open.addEventListener('click', () => void this.openSettingLib());
    }

    /** 快速想法：空则填入，否则追加为一条 bullet */
    private applyIdea(idea: string): void {
        this.draft = this.draft.trim() ? `${this.draft.trimEnd()}\n- ${idea}` : idea;
        this.renderMain();
    }

    /** 切换步骤（先保存当前草稿） */
    private async goTo(index: number): Promise<void> {
        if (index === this.current) return;
        const target = OPENING_EXPLORE_STEPS[index];
        if (!this.isUnlocked(target.id)) {
            const missing = missingExploreDependencies(target, this.answers)
                .map((id) => t(OPENING_EXPLORE_STEPS.find((item) => item.id === id)?.titleKey ?? ''));
            new Notice(t('openingExplore.locked', { steps: missing.join(', ') }));
            return;
        }
        if (!(await this.saveDraft())) return;
        this.current = index;
        this.draft = this.answers[target.id] ?? '';
        this.render();
    }

    /** 保存当前草稿，可选提示 */
    private async saveDraft(notify = false): Promise<boolean> {
        if (this.saving) return false;
        const step = OPENING_EXPLORE_STEPS[this.current];
        if (!this.isUnlocked(step.id)) return false;
        if (this.draft === (this.answers[step.id] ?? '')) {
            if (notify) new Notice(t('openingExplore.saved'));
            return true;
        }
        this.saving = true;
        try {
            this.answers = await saveOpeningExploreStep(this.fs, this.project, step.id, this.draft);
            if (notify) new Notice(t('openingExplore.saved'));
            return true;
        } catch (e) {
            log.warn('[OpeningExplore] save failed:', e instanceof Error ? e.message : String(e));
            new Notice(t('openingExplore.saveFailed'));
            return false;
        } finally {
            this.saving = false;
        }
    }

    /** 保存并进入下一步 */
    private async saveAndNext(): Promise<void> {
        if (!(await this.saveDraft())) return;
        if (this.current < OPENING_EXPLORE_STEPS.length - 1) {
            this.current += 1;
            this.draft = this.answers[OPENING_EXPLORE_STEPS[this.current].id] ?? '';
            this.render();
        } else {
            new Notice(t('openingExplore.finished'));
        }
    }

    /** 打开设定库 */
    private async openSettingLib(): Promise<void> {
        const path = getSettingLibPath(this.project);
        const file = this.app.vault.getAbstractFileByPath(path);
        if (file instanceof TFile) {
            await this.app.workspace.getLeaf(false).openFile(file);
            this.close();
            return;
        }
        new Notice(t('openingExplore.settingLibMissing', { path }));
    }

    /** 依赖是否满足 */
    private isUnlocked(stepId: string): boolean {
        const step = OPENING_EXPLORE_STEPS.find((item) => item.id === stepId);
        return step ? missingExploreDependencies(step, this.answers).length === 0 : true;
    }
}
