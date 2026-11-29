import { App, Modal, Notice, TFile } from 'obsidian';
import NovelWriterPlugin from '@/main';
import { AIEngine, BatchEntityResult } from '@/engine/ai-engine';
import { ContextManager } from '@/engine/context-manager';
import { mkdirp, showSuccess, showProgress, hideProgress } from '@/utils/helpers';
import '@/shared/template-validator';
import { entityDir } from '@/shared/entity-reader';
import { mergeFanficRequirement } from '@/shared/fanfic-rules';
import { readFanficPromptBlockWithNotice } from './fanfic-prompt-notice';
import { ExistingEntityManagerModal } from './existing-entity-manager';
import { pjWorldview, pjSettingLib, SUBDIR_LOCS } from '@/shared/paths';
import { saveEntities, formatSaveOutcome } from '@/shared/entity-persistence';
import { createLogger } from '@/shared/logger';
import { nextFrame } from '@/shared/yield';
import { isImeComposing } from '@/shared/keyboard';
import { t } from '@/i18n';
import { ModalDirtyGuard } from './components/modal-dirty-guard';


const log = createLogger('GenerateLocationModal');
interface ManagedEntity {
    entity: BatchEntityResult;
    deleted: boolean;
    modified: boolean;
    validated: boolean;
}

/**
 * 生成地点弹窗。
 */
export class GenerateLocationModal extends Modal {
    private plugin: NovelWriterPlugin;
    private aiEngine: AIEngine;
    private contextManager: ContextManager;
    private _pendingResults: ManagedEntity[] = [];
    private _currentProject: string = '';
    /** 未保存修改的关闭确认（审计 A-5） */
    private dirtyGuard = new ModalDirtyGuard();

    constructor(app: App, plugin: NovelWriterPlugin) {
        super(app);
        this.plugin = plugin;
        this.aiEngine = plugin.aiEngine;
        this.contextManager = plugin.ctxManager;
    }

    /**
     * onOpen 方法。
     */
    onOpen(): void {
    this.modalEl.addClass('nw-scope');
        const { contentEl } = this;

        const wrapper = contentEl.parentElement as HTMLElement;
        if (wrapper) {
            wrapper.addClass('nw-modal-form');
        }
        contentEl.addClass('nw-entity-scope');
        contentEl.addClass('nw-form-stack');

        contentEl.empty();
        this.dirtyGuard.attach(this, this.app);
        contentEl.addEventListener('input', () => this.dirtyGuard.markDirty());
        contentEl.addEventListener('change', () => this.dirtyGuard.markDirty());
        this._pendingResults = [];
        this._renderInputForm();
    }

    /**
     * onClose 方法。
     */
    onClose(): void {
        super.onClose();
        this.plugin._entityModalJustClosed = true;
        const callbacks = this.plugin._entityModalCloseCallbacks;
        while (callbacks.length > 0) {
            const cb = callbacks.shift();
            try { cb?.(); } catch (e) { log.warn('[小说工坊] 实体Modal关闭回调异常:', e); }
        }
    }

    private _renderInputForm(): void {
        const { contentEl } = this;
        contentEl.empty();

        const titleBar = contentEl.createDiv({ cls: 'nw-gen-modal-titlebar' });
        titleBar.createEl('h2', { text: t('entityGen.location.title') });
        const manageBtn = titleBar.createEl('button', { text: t('entityGen.location.manage'), cls: 'nw-gen-modal-manage-btn' });

        const projectSelect = contentEl.createEl('select', { cls: 'nw-select novel-writer-select' });

        manageBtn.onclick = () => {
            const project = projectSelect.value || this._currentProject;
            if (!project) { new Notice(t('entityGen.common.selectProjectFirst'), 3000); return; }
            this.dirtyGuard.markClean();
            this.close();
            new ExistingEntityManagerModal(this.app, this.plugin, project, SUBDIR_LOCS, t('entityGen.location.manageLabel')).open();
        };

        const populate = async () => {
            const projects = await this.contextManager.detectProjects();
            if (projects.length === 0) {
                contentEl.createEl('p', { text: t('entityGen.common.noProjects') });
                return;
            }
            projects.forEach(p => projectSelect.createEl('option', { value: p, text: p }));
            const preSelected = this.plugin._pendingEntityProject;
            if (preSelected && projects.includes(preSelected)) {
                projectSelect.value = preSelected;
                this.plugin._pendingEntityProject = null;
            } else if (this._currentProject && projects.includes(this._currentProject)) {
                projectSelect.value = this._currentProject;
            }

            contentEl.createEl('label', {
                text: t('entityGen.common.nameLabel'),
                cls: 'nw-gen-modal-name-label'
            });
            const nameInput = contentEl.createEl('input', {
                type: 'text',
                placeholder: t('entityGen.location.namePlaceholder'),
                cls: 'nw-input novel-writer-input'
            });

            const countRow = contentEl.createDiv({ cls: 'nw-gen-modal-count-row' });
            countRow.createEl('label', { text: t('entityGen.common.countLabel') });
            const countInput = countRow.createEl('input', { type: 'number', value: '3', cls: 'nw-gen-modal-count-input' });
            countInput.setAttr('min', '1'); countInput.setAttr('max', '20');
            const countHint = countRow.createSpan({ text: t('entityGen.common.countHint'), cls: 'nw-gen-modal-count-hint' });

            nameInput.oninput = () => {
                const rawNames = nameInput.value.trim();
                const nameList = rawNames ? rawNames.split(/[,，]/).map(n => n.trim()).filter(n => !!n) : [];
                if (nameList.length > 0) {
                    countInput.value = String(nameList.length);
                    countInput.disabled = true;
                    countHint.setText(t('entityGen.common.countSpecified', { count: nameList.length }));
                } else {
                    countInput.disabled = false;
                    countHint.setText(t('entityGen.common.countHint'));
                }
            };

            contentEl.createEl('label', {
                text: t('entityGen.location.promptLabel'),
                cls: 'nw-gen-modal-prompt-label'
            });
            const promptInput = contentEl.createEl('textarea', {
                placeholder: t('entityGen.location.promptPlaceholder'),
                cls: 'nw-textarea novel-writer-textarea nw-gen-modal-prompt-textarea'
            });

            const progressLabel = contentEl.createDiv({ cls: 'nw-gen-modal-progress' });

            // 脉冲动画进度条
            const progressBarTrack = contentEl.createDiv({ cls: 'nw-gen-modal-progress-bar nw-u-d-none' });
            const progressBarFill = progressBarTrack.createDiv({ cls: 'nw-gen-modal-progress-fill' });

            const generateButton = contentEl.createEl('button', {
                text: t('entityGen.location.generate'), cls: 'nw-btn nw-btn-primary novel-writer-primary-button'
            });

            generateButton.onclick = async () => {
                const project = projectSelect.value;
                this._currentProject = project;
                const rawNames = nameInput.value.trim();
                const nameList = rawNames ? rawNames.split(/[,，]/).map(n => n.trim()).filter(n => !!n) : [];
                const count = nameList.length > 0 ? nameList.length : (parseInt(countInput.value, 10) || 3);
                const prompt = promptInput.value.trim();

                if (!this.plugin.hasAiCredentials) { new Notice(t('entityGen.common.needCredentials'), 5000); return; }

                const ctx = this.plugin._pendingEntityContext;
                const isEarlyStage = ctx?.isEarlyStage && ctx.project === project;
                if (ctx) this.plugin._pendingEntityContext = null;

                const EARLY_STAGE_HINT = t('entityGen.location.earlyStageHint');
                const basePrompt = isEarlyStage
                    ? (prompt ? `${EARLY_STAGE_HINT}${prompt}` : EARLY_STAGE_HINT.trim())
                    : prompt;
                // 同人项目的地点必须落在原作体系内：把原作核心设定与创作规则前置到生成要求里
                const fanficBlock = await readFanficPromptBlockWithNotice(this.app, project);
                const effectivePrompt = mergeFanficRequirement(fanficBlock, basePrompt);

                // 立即显示进度反馈，消除黑盒感
                const originalButtonText = generateButton.textContent || t('entityGen.location.generate');
                generateButton.disabled = true;
                const modelName = this.plugin.settings.flashModel || this.plugin.settings.defaultModel || 'AI';
                generateButton.setText(t('entityGen.common.generating', { count, label: t('entityGen.location.entityLabel'), model: modelName }));
                progressLabel.removeClass('nw-u-d-none');
                progressLabel.setText(t('entityGen.common.preparing', { model: modelName }));
                progressBarTrack.removeClass('nw-u-d-none');
                progressBarFill.addClass('nw-progress-anim');
                showProgress(t('entityGen.location.showProgress', { model: modelName }));
                // 等一帧让进度条先渲染（后台窗口由 nextFrame 内部超时兜底，见 P0-2）
                await nextFrame();

                let wv = '';
                try { const wf = this.app.vault.getAbstractFileByPath(pjWorldview(project)); if (wf instanceof TFile) wv = await this.app.vault.read(wf); } catch (e) { log.warn("[小说工坊] 操作异常:", e instanceof Error ? e.message : e); }
                if (!wv) { new Notice(t('entityGen.common.noWorldview'), 5000); }

                // 读取设定库
                let settingLib = '';
                try {
                    const sf = this.app.vault.getAbstractFileByPath(pjSettingLib(project));
                    if (sf instanceof TFile) {
                        settingLib = await this.app.vault.read(sf);
                        if (settingLib.trim().replace(/<!--[\s\S]*?-->/g, '').trim().length === 0) {
                            settingLib = '';
                        }
                    }
                } catch (e) { log.warn('[小说工坊] 读取设定库失败:', e instanceof Error ? e.message : e); }

                // 更新进度文字为生成中
                progressLabel.setText(t('entityGen.common.creating', { model: modelName }));

                let results;
                try {
                    results = await this.aiEngine.generateLocationsBatch(wv, nameList, effectivePrompt, count, '', settingLib);
                } catch (e) {
                    hideProgress();
                    new Notice(t('entityGen.common.aiFailed', { message: String((e as { message?: string })?.message || e) }), 8000);
                    log.error('[生成地点] AI异常:', e);
                    generateButton.disabled = false; generateButton.setText(originalButtonText); progressLabel.addClass('nw-u-d-none'); progressBarTrack.addClass('nw-u-d-none'); progressBarFill.removeClass('nw-progress-anim');
                    return;
                }
                if (results.length === 0) {
                    hideProgress();
                    new Notice(t('entityGen.common.generateFailed'), 8000);
                    generateButton.disabled = false; generateButton.setText(originalButtonText); progressLabel.addClass('nw-u-d-none'); progressBarTrack.addClass('nw-u-d-none'); progressBarFill.removeClass('nw-progress-anim');
                    return;
                }

                hideProgress();
                showSuccess(`已生成 ${results.length} 个地点`);
                this._pendingResults = results.map(r => ({ entity: r, deleted: false, modified: false, validated: false }));
                this._renderManagementPanel(t('entityGen.location.entityLabel'));
            };
        };
        void populate();
    }

    private _renderManagementPanel(entityLabel: string): void {
        const { contentEl } = this;
        contentEl.empty();

        const header = contentEl.createDiv({ cls: 'nw-gen-modal-mgmt-header' });
        header.createEl('h3', { text: t('entityGen.common.managementTitle') });
        const activeCount = this._pendingResults.filter(r => !r.deleted).length;
        const deletedCount = this._pendingResults.filter(r => r.deleted).length;
        header.createSpan({
            text: t('entityGen.common.pendingSave', { active: activeCount }) + (deletedCount > 0 ? t('entityGen.common.deletedSuffix', { count: deletedCount }) : ''),
            cls: 'nw-gen-modal-mgmt-count'
        });

        const listContainer = contentEl.createDiv({ cls: 'nw-gen-modal-list' });

        this._pendingResults.forEach((managed, idx) => {
            const card = listContainer.createDiv({ cls: `nw-gen-modal-card${managed.deleted ? ' is-deleted' : ''}` });

            const titleRow = card.createDiv({ cls: 'nw-gen-modal-title-row' });

            if (managed.deleted) {
                titleRow.createSpan({ text: t('entityGen.common.deletedName', { name: managed.entity.name }), cls: 'nw-gen-modal-deleted-name' });
            } else {
                const nameSpan = titleRow.createSpan({ text: t('entityGen.location.entityName', { name: managed.entity.name }), cls: 'nw-gen-modal-entity-name' });
                const renameBtn = titleRow.createEl('button', { text: t('entityGen.common.rename'), cls: 'nw-gen-modal-sm-btn' });
                renameBtn.onclick = () => {
                    const existing = card.querySelector('.rename-inline');
                    if (existing) { existing.remove(); renameBtn.setText(t('entityGen.common.rename')); return; }
                    renameBtn.setText(t('entityGen.common.renameCollapse'));
                    const inline = card.createDiv({ cls: 'rename-inline' });
                    inline.addClass('nw-gen-modal-inline-row');
                    const input = inline.createEl('input', { type: 'text', value: managed.entity.name });
                    input.addClass('nw-gen-modal-inline-input');
                    const confirmBtn = inline.createEl('button', { text: t('entityGen.common.confirm') });
                    confirmBtn.addClass('nw-gen-modal-inline-btn', 'nw-gen-modal-inline-btn-primary');
                    confirmBtn.onclick = () => {
                        const nm = input.value;
                        if (!nm || !nm.trim()) { inline.remove(); renameBtn.setText(t('entityGen.common.rename')); return; }
                        managed.entity.name = nm.trim();
                        managed.modified = true;
                        nameSpan.setText(t('entityGen.location.entityName', { name: managed.entity.name }));
                        inline.remove();
                        renameBtn.setText(t('entityGen.common.rename'));
                    };
                    const cancelBtn = inline.createEl('button', { text: t('entityGen.common.cancel') });
                    cancelBtn.addClass('nw-gen-modal-inline-btn');
                    cancelBtn.onclick = () => { inline.remove(); renameBtn.setText(t('entityGen.common.rename')); };
                    input.addEventListener('keydown', (e) => {
                        if (isImeComposing(e)) return;
                        if (e.key === 'Enter') confirmBtn.click();
                        if (e.key === 'Escape') cancelBtn.click();
                    });
                    input.focus();
                };
            }

            const contentPreview = card.createDiv({ cls: 'nw-gen-modal-content-preview' });
            const previewText = managed.entity.content
                ? managed.entity.content.replace(/^---[\s\S]*?---/, '').trim().slice(0, 300)
                : '';
            contentPreview.createEl('pre', { text: previewText || t('entityGen.common.empty') });

            const actionRow = card.createDiv({ cls: 'nw-gen-modal-action-row' });
            if (!managed.deleted) {
                const editBtn = actionRow.createEl('button', { text: t('entityGen.common.edit'), cls: 'nw-gen-modal-sm-btn' });
                editBtn.onclick = () => {
                    const exist = card.querySelector('.entity-editor');
                    if (exist) { exist.remove(); editBtn.setText(t('entityGen.common.editIdle')); return; }
                    editBtn.setText(t('entityGen.common.editCollapse'));
                    const ed = card.createDiv({ cls: 'entity-editor' });
                    ed.addClass('nw-gen-modal-editor');
                    const ta = ed.createEl('textarea');
                    ta.value = managed.entity.content;
                    ta.addClass('nw-gen-modal-editor-textarea');
                    const br = ed.createDiv();
                    br.addClass('nw-gen-modal-editor-actions');
                    const sb = br.createEl('button', { text: t('entityGen.common.stageSave') });
                    sb.addClass('nw-gen-modal-editor-btn');
                    sb.onclick = () => {
                        managed.entity.content = ta.value;
                        managed.modified = true;
                        contentPreview.querySelector('pre')!.textContent = ta.value.replace(/^---[\s\S]*?---/, '').trim().slice(0, 300);
                        ed.remove();
                        editBtn.setText(t('entityGen.common.editIdle'));
                    };
                    const cb = br.createEl('button', { text: t('entityGen.common.cancel') });
                    cb.addClass('nw-gen-modal-editor-btn');
                    cb.onclick = () => { ed.remove(); editBtn.setText(t('entityGen.common.editIdle')); };
                };
                const delBtn = actionRow.createEl('button', { text: t('entityGen.common.delete'), cls: 'nw-gen-modal-sm-btn nw-gen-modal-del-btn' });
                delBtn.onclick = () => {
                    managed.deleted = true;
                    this._renderManagementPanel(entityLabel);
                };
            } else {
                const restoreBtn = actionRow.createEl('button', { text: t('entityGen.common.restore'), cls: 'nw-gen-modal-sm-btn' });
                restoreBtn.onclick = () => {
                    managed.deleted = false;
                    this._renderManagementPanel(entityLabel);
                };
            }
        });

        const footer = contentEl.createDiv({ cls: 'nw-gen-modal-footer' });
        const saveBtn = footer.createEl('button', {
            text: t('entityGen.common.saveCount', { count: activeCount, label: entityLabel }),
            cls: 'nw-btn nw-btn-primary novel-writer-primary-button'
        });
        saveBtn.onclick = async () => this._saveAllEntities();

        const backBtn = footer.createEl('button', {
            text: t('entityGen.common.back'), cls: 'nw-btn'
        });
        backBtn.onclick = () => this._renderInputForm();
    }

    private async _saveAllEntities(): Promise<void> {
        const toSave = this._pendingResults.filter(r => !r.deleted);
        if (toSave.length === 0) { new Notice(t('entityGen.common.noSavable'), 3000); return; }

        await mkdirp(this.app, entityDir(this._currentProject, 'locations'));
        const outcome = await saveEntities(
            this.app,
            this._currentProject,
            'locations',
            toSave.map(managed => ({ name: managed.entity.name, content: managed.entity.content }))
        );

        this.dirtyGuard.markClean();
        showSuccess(formatSaveOutcome(outcome, 'locations'));
        this.close();
    }
}
