/**
 * mode-document-modal.ts — 短篇/剧本专属文档编辑
 *
 * 用于故事核、分节大纲、场景圣经、分集大纲、分镜表等模式内文档。
 * 只读写 短篇创作/ 或 剧本创作/，不触碰长篇 03-大纲与章节。
 */
import { App, Modal } from 'obsidian';
import type NovelWriterPlugin from '@/main';
import { creationModeDisplayName, type CreationMode } from '@/shared/creation-mode';
import { modeDocPath, modeDocStarter } from '@/shared/mode-content';
import { resolveProjectMode } from '@/shared/project-mode';
import { writeVaultText } from '@/shared/file-system-port';
import { generateModeDoc, MODE_DOC_ERROR_ENGINE_NOT_READY } from '@/engine/mode-doc-service';
import { pushUsageScope } from '@/services/usage-ledger';
import { t } from '@/i18n';
import { OperationConfirmModal } from './components/progress';
import { showErrorNotice, showSuccessNotice } from './components/notice-helpers';
import { ModalDirtyGuard } from './components/modal-dirty-guard';

/**
 * ModeDocumentKind 类型定义。
 */
export type ModeDocumentKind = 'storyCore' | 'outline' | 'bible' | 'storyboard';

/** 文档标题键：分集/分节大纲按模式分叉，其余按文档类型。 */
function docTitleKey(mode: CreationMode, kind: ModeDocumentKind): string {
    if (kind === 'storyCore') return 'modeDoc.titleStoryCore';
    if (kind === 'bible') return 'modeDoc.titleBible';
    if (kind === 'storyboard') return 'modeDoc.titleStoryboard';
    return mode === 'short' ? 'modeDoc.titleOutlineShort' : 'modeDoc.titleOutlineScript';
}

/** 文档说明键。 */
function docDescriptionKey(kind: ModeDocumentKind): string {
    switch (kind) {
        case 'storyCore': return 'modeDoc.descStoryCore';
        case 'bible': return 'modeDoc.descBible';
        case 'storyboard': return 'modeDoc.descStoryboard';
        default: return 'modeDoc.descOutline';
    }
}

/**
 * ModeDocumentModal 类。
 */
export class ModeDocumentModal extends Modal {
    /** 未保存修改的关闭确认（审计 A-5） */
    private dirtyGuard = new ModalDirtyGuard();
    /** 在途生成的中止器：关闭弹窗即中止（缺陷 100） */
    private _genAbort: AbortController | null = null;
    /** 分批大纲当前批信息：非分批生成时为 null（缺陷 101） */
    private _lastBatch: { batch: number; total: number; start: number; end: number; doneBatches: number } | null = null;

    constructor(
        app: App,
        private readonly plugin: NovelWriterPlugin,
        private readonly mode: CreationMode,
        private readonly kind: ModeDocumentKind,
        private readonly project?: string
    ) {
        super(app);
    }

    /**
     * onOpen 方法。
     */
    async onOpen(): Promise<void> {
        this.modalEl.addClass('nw-scope', 'nw-modal');
        this.titleEl.setText(this.mode === 'long' ? t('modeDoc.fallbackTitle') : t(docTitleKey(this.mode, this.kind)));
        const { contentEl } = this;
        contentEl.empty();
        this.dirtyGuard.attach(this, this.app);
        contentEl.addEventListener('input', () => this.dirtyGuard.markDirty());

        if (this.mode === 'long' || !this.project) {
            contentEl.createEl('p', { text: t('modeDoc.contentUnsupported') });
            return;
        }

        // 命令入口可能带着「短篇」参数落到剧本项目上；写入前必须核对项目真实模式
        const projectMode = await resolveProjectMode(this.app, this.project);
        if (projectMode !== this.mode) {
            contentEl.createEl('p', {
                text: t('modeDoc.modeMismatch', {
                    projectMode: creationModeDisplayName(projectMode),
                    saveMode: creationModeDisplayName(this.mode),
                }),
            });
            return;
        }

        contentEl.createEl('p', {
            cls: 'nw-text-12-muted',
            text: t(docDescriptionKey(this.kind)),
        });
        contentEl.createEl('p', {
            cls: 'nw-text-12-muted',
            text: t('modeDoc.savePath', { path: modeDocPath(this.project, this.mode, this.kind) }),
        });

        const textarea = contentEl.createEl('textarea', {
            cls: 'nw-textarea nw-form-textarea nw-mode-doc-editor',
            attr: { rows: '18', placeholder: t('modeDoc.placeholder') },
        });
        textarea.value = modeDocStarter(this.project, this.mode, this.kind);
        void this.load(textarea);

        const aiRow = contentEl.createDiv({ cls: 'nw-mode-doc-ai-row' });
        const instruction = aiRow.createEl('input', {
            cls: 'nw-input nw-mode-doc-instruction',
            attr: { type: 'text', placeholder: t('modeDoc.instructionPlaceholder') },
        });
        const aiBtn = aiRow.createEl('button', {
            text: t('modeDoc.generate'),
            cls: 'nw-btn nw-btn-secondary',
            attr: { type: 'button' },
        });
        aiBtn.onclick = () => {
            void this.generateWithAI(textarea, instruction.value, aiBtn);
        };

        const footer = contentEl.createDiv({ cls: 'nw-modal-footer' });
        const cancel = footer.createEl('button', {
            text: t('common.cancel'),
            cls: 'nw-btn nw-btn-secondary',
            attr: { type: 'button' },
        });
        cancel.onclick = () => {
            this.dirtyGuard.markClean();
            this.close();
        };
        const save = footer.createEl('button', {
            text: t('modeDoc.save'),
            cls: 'nw-btn nw-btn-primary',
            attr: { type: 'button' },
        });
        save.onclick = () => { void this.save(textarea.value); };
    }

    private async load(textarea: HTMLTextAreaElement): Promise<void> {
        if (!this.project) return;
        try {
            const path = modeDocPath(this.project, this.mode, this.kind);
            if (await this.app.vault.adapter.exists(path)) {
                textarea.value = await this.app.vault.adapter.read(path);
            }
        } catch (e) {
            showErrorNotice(e instanceof Error ? e.message : String(e), { title: t('modeDoc.readFailedTitle'), timeout: 5000 });
        }
    }

    private async generateWithAI(
        textarea: HTMLTextAreaElement,
        instruction: string,
        button: HTMLButtonElement,
    ): Promise<void> {
        if (!this.project || button.disabled) return;
        const existing = textarea.value.trim();
        if (existing.length > 80) {
            const confirmed = await OperationConfirmModal.confirm(this.app, {
                title: t('modeDoc.overwriteTitle'),
                description: t('modeDoc.overwriteDesc'),
                warning: t('modeDoc.overwriteWarning'),
                confirmText: t('modeDoc.overwriteConfirm'),
                cancelText: t('common.cancel'),
            });
            if (!confirmed) return;
        }
        button.disabled = true;
        button.setText(t('modeDoc.generating'));
        // 每次生成用新中止器：上一次取消不应污染这一次（缺陷 100）
        this._genAbort?.abort();
        this._genAbort = new AbortController();
        this._lastBatch = null;
        const startedAt = Date.now();
        // 长生成必须让用户看到已等待时长：旧实现只有一个静态「生成中…」，
        // 100 秒时用户无法判断是卡死还是仍在跑（缺陷 100）。
        const elapsedTimer = window.setInterval(() => {
            const seconds = Math.floor((Date.now() - startedAt) / 1000);
            // 分批大纲时把批进度一起显示，用户能判断进度而不是只看一句「生成中…」
            if (this._lastBatch) {
                const batch = this._lastBatch;
                // 已至少完成 1 批时，按实际批速度估算剩余时长（比静态文案更有决策价值）
                if (batch.doneBatches > 0 && batch.total > 1) {
                    const avgMs = (Date.now() - startedAt) / batch.doneBatches;
                    const remainBatches = batch.total - batch.doneBatches;
                    const minutes = Math.max(1, Math.round((avgMs * remainBatches) / 60_000));
                    button.setText(t('modeDoc.generatingBatchEta', {
                        batch: batch.batch,
                        total: batch.total,
                        start: batch.start,
                        end: batch.end,
                        seconds,
                        minutes,
                    }));
                } else {
                    button.setText(t('modeDoc.generatingBatchElapsed', {
                        batch: batch.batch,
                        total: batch.total,
                        start: batch.start,
                        end: batch.end,
                        seconds,
                    }));
                }
            } else {
                button.setText(t('modeDoc.generatingElapsed', { seconds }));
            }
        }, 10_000);
        try {
            // 归因到用量账本：本次 AI 调用记在 document / doc:<kind> 名下
            const exitUsage = pushUsageScope({ source: 'document', project: this.project, stepKey: `doc:${this.kind}` });
            try {
                // 2026-12-04 消除双实现：生成走 engine/mode-doc-service（与 Agent 同源）。
                // persist:false —— 只生成文本，由本弹窗填进编辑框让用户改，再手动保存。
                const result = await generateModeDoc(
                    { app: this.app, plugin: this.plugin },
                    this.project,
                    this.mode,
                    this.kind,
                    {
                        instruction: instruction.trim(),
                        existingText: existing,
                        persist: false,
                        signal: this._genAbort?.signal,
                        onBatch: (batch, total, start, end) => {
                            const doneBatches = this._lastBatch?.doneBatches ?? 0;
                            this._lastBatch = { batch, total, start, end, doneBatches };
                            button.setText(t('modeDoc.generatingBatch', {
                                batch, total, start, end,
                            }));
                        },
                        // 每批完成就把累积结果写进编辑区：后面某批失败也不会丢掉已完成部分
                        onProgress: (accumulated, batch, total) => {
                            textarea.value = accumulated;
                            if (this._lastBatch) this._lastBatch.doneBatches = batch;
                            showSuccessNotice(t('modeDoc.batchDoneNotice', { batch, total }), { timeout: 4000 });
                        },
                    },
                );
                if (!result.ok) {
                    // 引擎层只给稳定错误码，界面文案在这里用 t() 组装（分层规矩）。
                    const message = result.error === MODE_DOC_ERROR_ENGINE_NOT_READY
                        ? t('modeDoc.engineNotReady')
                        : (result.error || t('modeDoc.generateFailedFallback'));
                    throw new Error(message);
                }
                textarea.value = result.text ?? '';
                showSuccessNotice(t('modeDoc.generatedNotice'), { timeout: 5000 });
            } finally {
                exitUsage();
            }
        } catch (e) {
            // 用户关窗导致的中止不算失败，不弹错误提示
            if (!this._genAbort?.signal.aborted) {
                // 缺陷 103：等了 5 分钟才失败时，8 秒自动消失的通知等于没提示
                // （实测分镜表跑到 304 秒失败，回头看时通知已消失，界面只剩空表格）。
                // 失败提示改为常驻并在标题里带上已等待时长，由用户手动关闭。
                const seconds = Math.floor((Date.now() - startedAt) / 1000);
                showErrorNotice(
                    e instanceof Error ? e.message : String(e),
                    { title: t('modeDoc.generateFailedAfter', { seconds }), timeout: 0 },
                );
            }
        } finally {
            window.clearInterval(elapsedTimer);
            this._genAbort = null;
            this._lastBatch = null;
            button.disabled = false;
            button.setText(t('modeDoc.generate'));
        }
    }

    private async save(content: string): Promise<void> {
        if (!this.project) return;
        try {
            const path = modeDocPath(this.project, this.mode, this.kind);
            await writeVaultText(this.app, path, content);
            showSuccessNotice(t('modeDoc.savedNotice'), { timeout: 3000 });
            this.dirtyGuard.markClean();
            this.close();
        } catch (e) {
            showErrorNotice(e instanceof Error ? e.message : String(e), { title: t('modeDoc.saveFailedTitle'), timeout: 6000 });
        }
    }

    /**
     * onClose 方法。
     */
    onClose(): void {
        // 关闭弹窗必须中止在途生成：旧实现不传 signal，用户关掉界面后请求继续跑到
        // 300s 超时并继续计费（缺陷 100）。
        this._genAbort?.abort();
        this._genAbort = null;
        this.contentEl.empty();
    }
}
