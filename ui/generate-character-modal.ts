import { App, Modal, Notice, TFile } from 'obsidian';
import NovelWriterPlugin from '@/main';
import { AIEngine, BatchEntityResult } from '@/engine/ai-engine';
import { ContextManager } from '@/engine/context-manager';
import { mkdirp, showSuccess } from '@/utils/helpers';
import { validateCharacterOutput } from '@/shared/template-validator';
import { entityDir, listEntityFiles, type EntityKind } from '@/shared/entity-reader';
import { mergeFanficRequirement } from '@/shared/fanfic-rules';
import { readFanficPromptBlockWithNotice } from './fanfic-prompt-notice';
import { ExistingEntityManagerModal } from './existing-entity-manager';
import { pjWorldview, pjSettingLib, SUBDIR_CHARS } from '@/shared/paths';
import { saveEntities, formatSaveOutcome } from '@/shared/entity-persistence';
import '@/engine/ai-character-generator';
import { ENGINE_NAMES } from '@/shared/engine-names';
import { CharacterRawData as CharacterData } from '@/shared/types';
import { getDegradationNotifier } from '@/shared/degradation-notifier';
import { createLogger } from '@/shared/logger';
import { nextFrame } from '@/shared/yield';
import { isImeComposing } from '@/shared/keyboard';
import { showErrorNotice, showWarningNotice } from '@/ui/components/notice-helpers';
import { getLocale, t } from '@/i18n';
import { ModalDirtyGuard } from './components/modal-dirty-guard';


const log = createLogger('GenerateCharacterModal');

/** 缺失字段列表：中文用顿号，英文用逗号。 */
function joinFields(fields: string[]): string {
    return fields.join(getLocale() === 'en-US' ? ', ' : '、');
}
interface ManagedEntity {
    entity: BatchEntityResult;
    deleted: boolean;
    modified: boolean;
    validated: boolean;
}

/**
 * 生成角色弹窗。
 */
export class GenerateCharacterModal extends Modal {
    private plugin: NovelWriterPlugin;
    private aiEngine: AIEngine;
    private contextManager: ContextManager;
    private _pendingResults: ManagedEntity[] = [];
    /** 上一次生成全部失败时的原始输出（用于结果页给出可排查的现场） */
    private _lastFailedRawOutput = '';
    private _integrityFailures: string[] = [];
    private _currentProject: string = '';
    private _abortController: AbortController | null = null;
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
        // 取消正在进行的AI调用
        if (this._abortController) {
            this._abortController.abort();
            this._abortController = null;
            log.info('[小说工坊] 实体生成已取消');
        }
        this.plugin._entityModalJustClosed = true;
        const callbacks = this.plugin._entityModalCloseCallbacks;
        while (callbacks.length > 0) {
            const cb = callbacks.shift();
            // silent-ok: 关闭回调异常不影响实体生成结果
            try { cb?.(); } catch (e) { log.warn('[小说工坊] 实体Modal关闭回调异常:', e); }
        }
    }

    private _renderInputForm(): void {
        const { contentEl } = this;
        contentEl.empty();

        const titleBar = contentEl.createDiv({ cls: 'nw-gen-modal-titlebar' });
        titleBar.createEl('h2', { text: t('characterGen.title') });
        const manageBtn = titleBar.createEl('button', { text: t('characterGen.manage'), cls: 'nw-gen-modal-manage-btn' });

        const projectSelect = contentEl.createEl('select', { cls: 'nw-select novel-writer-select' });

        manageBtn.onclick = () => {
            const project = projectSelect.value || this._currentProject;
            if (!project) { new Notice(t('characterGen.selectProjectFirst'), 3000); return; }
            this.dirtyGuard.markClean();
            this.close();
            new ExistingEntityManagerModal(this.app, this.plugin, project, SUBDIR_CHARS, t('characterGen.manageLabel')).open();
        };

        const populate = async () => {
            const projects = await this.contextManager.detectProjects();
            if (projects.length === 0) {
                contentEl.createEl('p', { text: t('characterGen.noProjects') });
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
                text: t('characterGen.nameLabel'),
                cls: 'nw-gen-modal-name-label'
            });
            const nameInput = contentEl.createEl('input', {
                type: 'text',
                placeholder: t('characterGen.namePlaceholder'),
                cls: 'nw-input novel-writer-input'
            });

            const countRow = contentEl.createDiv({ cls: 'nw-gen-modal-count-row' });
            countRow.createEl('label', { text: t('characterGen.countLabel') });
            const countInput = countRow.createEl('input', { type: 'number', value: '5', cls: 'nw-input nw-gen-modal-count-input' });
            countInput.setAttr('min', '1'); countInput.setAttr('max', '20');
            const countHint = countRow.createSpan({ text: t('characterGen.countHint'), cls: 'nw-gen-modal-count-hint' });

            nameInput.oninput = () => {
                const rawNames = nameInput.value.trim();
                const nameList = rawNames ? rawNames.split(/[,，]/).map(n => n.trim()).filter(n => !!n) : [];
                if (nameList.length > 0) {
                    countInput.value = String(nameList.length);
                    countInput.disabled = true;
                    countHint.setText(t('characterGen.countSpecified', { count: nameList.length }));
                } else {
                    countInput.disabled = false;
                    countHint.setText(t('characterGen.countHint'));
                }
            };

            contentEl.createEl('label', {
                text: t('characterGen.promptLabel'),
                cls: 'nw-gen-modal-prompt-label'
            });
            const promptInput = contentEl.createEl('textarea', {
                placeholder: t('characterGen.promptPlaceholder'),
                cls: 'nw-textarea novel-writer-textarea nw-gen-modal-prompt-textarea'
            });

            const progressLabel = contentEl.createDiv({ cls: 'nw-gen-modal-progress' });

            // 脉冲动画进度条
            const progressBarTrack = contentEl.createDiv({ cls: 'nw-gen-modal-progress-bar nw-u-d-none' });
            const progressBarFill = progressBarTrack.createDiv({ cls: 'nw-gen-modal-progress-fill' });

            const generateButton = contentEl.createEl('button', {
                text: t('characterGen.generate'), cls: 'nw-btn nw-btn-primary novel-writer-primary-button'
            });

            generateButton.onclick = async () => {
                const project = projectSelect.value;
                this._currentProject = project;
                const rawNames = nameInput.value.trim();
                const nameList = rawNames ? rawNames.split(/[,，]/).map(n => n.trim()).filter(n => !!n) : [];
                const count = nameList.length > 0 ? nameList.length : (parseInt(countInput.value, 10) || 5);
                const prompt = promptInput.value.trim();

                if (!this.plugin.hasAiCredentials) { new Notice(t('characterGen.needCredentials'), 5000); return; }

                const ctx = this.plugin._pendingEntityContext;
                const isEarlyStage = ctx?.isEarlyStage && ctx.project === project;
                if (ctx) this.plugin._pendingEntityContext = null;

                const EARLY_STAGE_HINT = `【前期内容提示】
这是项目前期的核心人物设定。请确保：
1. 每个人物有清晰的身份定位和核心动机
2. 人物关系有明确的起点（不要设计后期才揭露的秘密）
3. 为后续人物弧光留出成长空间
4. 性格特征要鲜明，有代表性
5. 背景故事要有足够细节支撑人物行为逻辑

`;
                const basePrompt = isEarlyStage
                    ? (prompt ? `${EARLY_STAGE_HINT}${prompt}` : EARLY_STAGE_HINT.trim())
                    : prompt;
                // 同人项目的人物必须落在原作体系内（性格/力量体系/关系不得与原作冲突），
                // 否则人物卡会成为后续 OOC 检测的错误基准
                const fanficBlock = await readFanficPromptBlockWithNotice(this.app, project);
                const effectivePrompt = mergeFanficRequirement(fanficBlock, basePrompt);

                // 创建取消控制器
                this._abortController = new AbortController();
                this._integrityFailures = [];
                const signal = this._abortController.signal;

                // 立即显示进度反馈，消除黑盒感
                generateButton.disabled = true;
                const modelName = this.plugin.settings.flashModel || this.plugin.settings.defaultModel || 'AI';
                generateButton.setText(t('characterGen.generating', { count, model: modelName }));
                progressLabel.removeClass('nw-u-d-none');
                progressLabel.setText(t('characterGen.preparing', { model: modelName }));
                progressBarTrack.removeClass('nw-u-d-none');
                progressBarFill.addClass('nw-progress-anim');
                // 等一帧让进度条先渲染（后台窗口由 nextFrame 内部超时兜底，见 P0-2）
                await nextFrame();

                let worldView = '';
                try {
                    const wf = this.app.vault.getAbstractFileByPath(pjWorldview(project));
                    if (wf instanceof TFile) worldView = await this.app.vault.read(wf);
                // silent-ok: 操作异常已记录日志，弹窗关闭不影响已写入数据
                } catch (e) { log.warn('[小说工坊] 操作异常:', e instanceof Error ? e.message : e); }

                if (!worldView) { new Notice(t('characterGen.noWorldview'), 5000); }

                // 读取设定库
                let settingLib = '';
                try {
                    const sf = this.app.vault.getAbstractFileByPath(pjSettingLib(project));
                    if (sf instanceof TFile) {
                        settingLib = await this.app.vault.read(sf);
                        // 设定库只有注释占位符时视为空
                        if (settingLib.trim().replace(/<!--[\s\S]*?-->/g, '').trim().length === 0) {
                            settingLib = '';
                        }
                    }
                } catch (e) { log.warn('[小说工坊] 读取设定库失败:', e instanceof Error ? e.message : e); }

                // 收集已有实体摘要
                const existingEntities = await this.collectExistingEntities(project);

                // 更新进度文字为生成中
                progressLabel.setText(t('characterGen.creating', { model: modelName }));

                let isFirstCharacter = false;
                try {
                    const files = listEntityFiles(this.app, project, 'characters');
                    if (files.length === 0) {
                        isFirstCharacter = true;
                    } else {
                        let hasProtagonist = false;
                        for (const file of files) {
                            try {
                                const content = await this.app.vault.read(file);
                                if (content.includes('身份：主角') || content.includes('身份: 主角')) {
                                    hasProtagonist = true;
                                    break;
                                }
                            // silent-ok: 读取失败按空白表单处理，不阻断生成
                            } catch (e) { log.warn('[小说工坊] 读取人物文件失败:', file?.path, e instanceof Error ? e.message : e); }
                        }
                        isFirstCharacter = !hasProtagonist;
                    }
                } catch { isFirstCharacter = false; }

                // 一次请求生成过多人物会被输出上限截断，5 张卡实测跑满 10 分钟仍全部校验失败
                // （缺陷 87）。改为分批：每批最多 2 个，逐批生成后合并；单批失败只影响该批。
                const BATCH_SIZE = 2;
                const totalBatches = Math.max(1, Math.ceil(count / BATCH_SIZE));
                const batchResponses: Array<{ content: string }> = [];
                for (let batch = 0; batch < totalBatches; batch++) {
                    if (signal.aborted) break;
                    const batchCount = Math.min(BATCH_SIZE, count - batch * BATCH_SIZE);
                    const batchNames = nameList.slice(batch * BATCH_SIZE, (batch + 1) * BATCH_SIZE);
                    if (totalBatches > 1) {
                        progressLabel.setText(t('characterGen.generatingBatch', {
                            batch: batch + 1,
                            total: totalBatches,
                            count: batchCount,
                        }));
                    }
                    try {
                        const batchResult = await this.aiEngine.generateCharacters(
                            worldView, batchCount, effectivePrompt, undefined,
                            isFirstCharacter && batch === 0, batchNames, settingLib, signal, existingEntities,
                        );
                        if (batchResult.error) {
                            showErrorNotice(t('characterGen.generateFailed', { message: batchResult.error }), { timeout: 8000 });
                            break;
                        }
                        batchResponses.push(batchResult);
                    } catch (e) {
                        log.warn(`[小说工坊] 第 ${batch + 1} 批人物生成失败:`, e instanceof Error ? e.message : e);
                        showWarningNotice(t('characterGen.batchFailed', {
                            batch: batch + 1,
                            total: totalBatches,
                            message: e instanceof Error ? e.message : String(e),
                        }), { timeout: 8000 });
                        break;
                    }
                }
                if (batchResponses.length === 0) {
                    generateButton.disabled = false; generateButton.setText(t('characterGen.generate')); progressLabel.addClass('nw-u-d-none'); progressBarTrack.addClass('nw-u-d-none'); progressBarFill.removeClass('nw-progress-anim');
                    return;
                }
                const result = {
                    content: batchResponses.map(r => r.content).join('\n\n'),
                };
                if (signal.aborted) { log.info('[小说工坊] 生成已取消，跳过后续处理'); return; }
                this.splitCharacterBlocks(result.content, count);
                let characters = await this.parseCharacters(result.content, count, signal);

                const MAX_RETRIES = 2;
                for (let retry = 0; retry < MAX_RETRIES && characters.length < count; retry++) {
                    const missingCount = count - characters.length;
                    if (missingCount <= 0) break;
                    if (signal.aborted) { break; }
                    log.info(`[小说工坊] 人物补全第${retry + 1}轮：已有 ${characters.length}/${count}，还需 ${missingCount} 个`);
                    new Notice(t('characterGen.retrying', { count: missingCount }), 2000);
                    try {
                        const retryResult = await this.aiEngine.generateCharacters(
                            worldView, missingCount,
                            prompt ? `${prompt}\n\n【注意】之前生成的人物中有不完整的被丢弃，请重新生成 ${missingCount} 个全新的、完整的人物卡。确保每个字段都有内容，不要用待补充。` :
                                `请重新生成 ${missingCount} 个全新的、完整的人物卡。确保每个字段都有内容，不要用待补充。`,
                            undefined, isFirstCharacter && characters.length === 0, nameList, settingLib, signal, existingEntities
                        );
                        if (retryResult.error) break;
                        const newChars = await this.parseCharacters(retryResult.content, missingCount, signal);
                        for (const nc of newChars) {
                            if (characters.length >= count) break;
                            if (!characters.find(c => c.name === nc.name)) {
                                characters.push(nc);
                            }
                        }
                    } catch (e) { log.warn('[小说工坊] 人物补全重试失败:', e instanceof Error ? e.message : e); break; }
                }

                characters = characters.slice(0, count);

                this._pendingResults = characters.map(c => ({
                    entity: { name: c.name, content: c.rawContent },
                    deleted: false, modified: false, validated: true
                }));
                this._abortController = null;
                if (this._integrityFailures.length > 0) {
                    showWarningNotice(
                        t('characterGen.integrityDropped', {
                            count: this._integrityFailures.length,
                            list: `${this._integrityFailures.slice(0, 5).join('\n')}${this._integrityFailures.length > 5 ? '\n…' : ''}`,
                        }),
                        { timeout: 12000 }
                    );
                }
                // 全部被丢弃时不能只显示「0 待保存」：用户等了十几分钟却不知道发生了什么（缺陷 87）。
                // 这里把原因、原始输出去向和可操作建议放到结果页。
                if (characters.length === 0 && result.content.trim()) {
                    this._lastFailedRawOutput = result.content;
                }
                this._renderManagementPanel(t('characterGen.entityLabel'));
            };
        };
        void populate();
    }

    private _renderManagementPanel(entityLabel: string): void {
        const { contentEl } = this;
        contentEl.empty();

        const header = contentEl.createDiv({ cls: 'nw-gen-modal-mgmt-header' });
        header.createEl('h3', { text: t('characterGen.managementTitle') });
        const activeCount = this._pendingResults.filter(r => !r.deleted).length;
        const deletedCount = this._pendingResults.filter(r => r.deleted).length;
        header.createSpan({
            text: t('characterGen.pendingSave', { active: activeCount }) + (deletedCount > 0 ? t('characterGen.deletedSuffix', { count: deletedCount }) : ''),
            cls: 'nw-gen-modal-mgmt-count'
        });

        const listContainer = contentEl.createDiv({ cls: 'nw-gen-modal-list' });

        // 全部被丢时给出原因与建议（缺陷 87）：用户此前只能看到「0 待保存」
        if (activeCount === 0 && this._integrityFailures.length > 0) {
            const diag = listContainer.createDiv({ cls: 'nw-gen-modal-card' });
            diag.createEl('h4', { text: t('characterGen.allDroppedTitle') });
            diag.createEl('p', { text: t('characterGen.allDroppedHint', { count: this._integrityFailures.length }) });
            const reasons = diag.createEl('ul');
            for (const reason of this._integrityFailures.slice(0, 5)) {
                reasons.createEl('li', { text: reason });
            }
            if (this._lastFailedRawOutput) {
                const details = diag.createEl('details');
                details.createEl('summary', { text: t('characterGen.allDroppedRawSummary') });
                details.createEl('pre', { text: this._lastFailedRawOutput.slice(0, 4000) });
            }
        }

        this._pendingResults.forEach((managed, idx) => {
            const card = listContainer.createDiv({ cls: `nw-gen-modal-card${managed.deleted ? ' is-deleted' : ''}` });

            const titleRow = card.createDiv({ cls: 'nw-gen-modal-title-row' });

            if (managed.deleted) {
                titleRow.createSpan({ text: t('characterGen.deletedName', { name: managed.entity.name }), cls: 'nw-gen-modal-deleted-name' });
            } else {
                const nameSpan = titleRow.createSpan({ text: t('characterGen.entityName', { name: managed.entity.name }), cls: 'nw-gen-modal-entity-name' });
                const renameBtn = titleRow.createEl('button', { text: t('characterGen.rename'), cls: 'nw-gen-modal-sm-btn' });
                renameBtn.onclick = () => {
                    const existing = card.querySelector('.rename-inline');
                    if (existing) { existing.remove(); renameBtn.setText(t('characterGen.rename')); return; }
                    renameBtn.setText(t('characterGen.renameCollapse'));
                    const inline = card.createDiv({ cls: 'rename-inline' });
                    inline.addClass('nw-gen-modal-inline-row');
                    const input = inline.createEl('input', { type: 'text', value: managed.entity.name });
                    input.addClass('nw-gen-modal-inline-input');
                    const confirmBtn = inline.createEl('button', { text: t('characterGen.confirm') });
                    confirmBtn.addClass('nw-gen-modal-inline-btn', 'nw-gen-modal-inline-btn-primary');
                    confirmBtn.onclick = () => {
                        const nm = input.value;
                        if (!nm || !nm.trim()) { inline.remove(); renameBtn.setText(t('characterGen.rename')); return; }
                        managed.entity.name = nm.trim();
                        managed.modified = true;
                        nameSpan.setText(t('characterGen.entityName', { name: managed.entity.name }));
                        inline.remove();
                        renameBtn.setText(t('characterGen.rename'));
                    };
                    const cancelBtn = inline.createEl('button', { text: t('characterGen.cancel') });
                    cancelBtn.addClass('nw-gen-modal-inline-btn');
                    cancelBtn.onclick = () => { inline.remove(); renameBtn.setText(t('characterGen.rename')); };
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
            contentPreview.createEl('pre', { text: previewText || t('characterGen.empty') });

            const actionRow = card.createDiv({ cls: 'nw-gen-modal-action-row' });
            if (!managed.deleted) {
                const editBtn = actionRow.createEl('button', { text: t('characterGen.edit'), cls: 'nw-gen-modal-sm-btn' });
                editBtn.onclick = () => {
                    const exist = card.querySelector('.entity-editor');
                    if (exist) { exist.remove(); editBtn.setText(t('characterGen.editIdle')); return; }
                    editBtn.setText(t('characterGen.editCollapse'));
                    const ed = card.createDiv({ cls: 'entity-editor' });
                    ed.addClass('nw-gen-modal-editor');
                    const ta = ed.createEl('textarea');
                    ta.value = managed.entity.content;
                    ta.addClass('nw-gen-modal-editor-textarea');
                    const br = ed.createDiv();
                    br.addClass('nw-gen-modal-editor-actions');
                    const sb = br.createEl('button', { text: t('characterGen.stageSave') });
                    sb.addClass('nw-gen-modal-editor-btn');
                    sb.onclick = () => {
                        managed.entity.content = ta.value;
                        managed.modified = true;
                        contentPreview.querySelector('pre')!.textContent = ta.value.replace(/^---[\s\S]*?---/, '').trim().slice(0, 300);
                        ed.remove();
                        editBtn.setText(t('characterGen.editIdle'));
                    };
                    const cb = br.createEl('button', { text: t('characterGen.cancel') });
                    cb.addClass('nw-gen-modal-editor-btn');
                    cb.onclick = () => { ed.remove(); editBtn.setText(t('characterGen.editIdle')); };
                };
                const delBtn = actionRow.createEl('button', { text: t('characterGen.delete'), cls: 'nw-gen-modal-sm-btn nw-gen-modal-del-btn' });
                delBtn.onclick = () => {
                    managed.deleted = true;
                    this._renderManagementPanel(entityLabel);
                };
            } else {
                const restoreBtn = actionRow.createEl('button', { text: t('characterGen.restore'), cls: 'nw-gen-modal-sm-btn' });
                restoreBtn.onclick = () => {
                    managed.deleted = false;
                    this._renderManagementPanel(entityLabel);
                };
            }
        });

        const footer = contentEl.createDiv({ cls: 'nw-gen-modal-footer' });
        const saveBtn = footer.createEl('button', {
            text: t('characterGen.saveCount', { count: activeCount, label: entityLabel }),
            cls: 'nw-btn nw-btn-primary novel-writer-primary-button'
        });
        saveBtn.onclick = async () => this._saveAllEntities(entityLabel);

        const backBtn = footer.createEl('button', {
            text: t('characterGen.back'), cls: 'nw-btn'
        });
        backBtn.onclick = () => this._renderInputForm();
    }

    private async _saveAllEntities(entityLabel: string): Promise<void> {
        const toSave = this._pendingResults.filter(r => !r.deleted);
        if (toSave.length === 0) { new Notice(t('characterGen.noSavable'), 3000); return; }

        await mkdirp(this.app, entityDir(this._currentProject, 'characters'));
        const outcome = await saveEntities(
            this.app,
            this._currentProject,
            'characters',
            toSave.map(managed => ({ name: managed.entity.name, content: managed.entity.content }))
        );
        const createdCount = outcome.saved.length + outcome.renamed.length;

        showSuccess(formatSaveOutcome(outcome, 'characters'));
        // 已落盘：关窗不再提示丢弃（成功页上的继续/关闭按钮直接关闭）
        this.dirtyGuard.markClean();
        await this.ensureProtagonistMarked(this._currentProject);

        // 保存成功后显示引导，不立即关闭
        const { contentEl } = this;
        contentEl.empty();
        const successDiv = contentEl.createDiv({ cls: 'nw-gen-modal-success' });
        successDiv.addClass('nw-gen-modal-success');
        successDiv.createDiv({ text: '✅', cls: 'nw-gen-modal-success-icon' });
        successDiv.createEl('h3', { text: t('characterGen.savedCount', { count: createdCount, label: entityLabel }), cls: 'nw-gen-modal-success-title' });
        successDiv.createEl('p', { text: t('characterGen.savedDesc'), cls: 'nw-gen-modal-success-desc' });
        
        const btnBar = successDiv.createDiv({ cls: 'nw-gen-modal-success-actions' });
        const nextBtn = btnBar.createEl('button', { text: t('characterGen.next') });
        nextBtn.addClass('nw-gen-modal-next-btn');
        nextBtn.onclick = () => this.close();
        const closeBtn = btnBar.createEl('button', { text: t('characterGen.close') });
        closeBtn.addClass('nw-gen-modal-close-btn');
        closeBtn.onclick = () => this.close();
    }

    private async ensureProtagonistMarked(project: string): Promise<void> {
        try {
            const files = listEntityFiles(this.app, project, 'characters');
            if (files.length === 0) return;
            const contents = await Promise.all(
                files.map(f => this.app.vault.read(f).catch(() => ''))
            );
            const protagonistIdx = contents.findIndex(c => c.includes('身份：主角') || c.includes('身份: 主角'));
            if (protagonistIdx === -1) {
                const firstFile = files[0];
                const content = contents[0];
                const updated = content.replace(
                    /(身份[：:]\s*)([^\n]*)/,
                    '$1主角'
                );
                if (updated !== content) {
                    await this.app.vault.modify(firstFile, updated);
                    log.info('[小说工坊] 已自动标记主角:', firstFile.path);
                }
            }
        } catch (e) {
            log.warn('[小说工坊] 标记主角失败:', e instanceof Error ? e.message : e);
            showWarningNotice(t('common.protagonistMarkFailed'));
        }
    }

    private async collectExistingEntities(project: string): Promise<string> {
        const summaries: string[] = [];
        const dirs: Array<{ kind: EntityKind; label: string }> = [
            { kind: 'characters', label: '人物' },
            { kind: 'factions', label: '势力' },
            { kind: 'locations', label: '地点' },
            { kind: 'items', label: '物品功法' }
        ];
        for (const dir of dirs) {
            try {
                const files = listEntityFiles(this.app, project, dir.kind);
                if (files.length === 0) continue;
                const contents = await Promise.all(files.map(f => this.app.vault.read(f).catch(() => '')));
                for (let i = 0; i < files.length; i++) {
                    const content = contents[i];
                    // 提取YAML frontmatter中的关键字段
                    const fmMatch = content.match(/^---\n([\s\S]*?)\n---/);
                    if (fmMatch) {
                        const fm = fmMatch[1];
                        const name = fm.match(/姓名:\s*(.+)/)?.[1]?.trim() || fm.match(/名称:\s*(.+)/)?.[1]?.trim() || files[i].basename;
                        const identity = fm.match(/身份:\s*(.+)/)?.[1]?.trim() || fm.match(/类型:\s*(.+)/)?.[1]?.trim() || '';
                        const faction = fm.match(/所属势力:\s*(.+)/)?.[1]?.trim() || '';
                        const location = fm.match(/所在地点:\s*(.+)/)?.[1]?.trim() || '';
                        const summary = `【${dir.label}】${name}${identity ? `（${identity}）` : ''}${faction ? ` | 所属：${faction}` : ''}${location ? ` | 位于：${location}` : ''}`;
                        summaries.push(summary);
                    }
                }
            } catch (e) { log.warn(`[小说工坊] 收集${dir.label}摘要失败:`, e); }
        }
        return summaries.length > 0 ? summaries.join('\n') : '';
    }

    private async parseCharacters(content: string, expectedCount?: number, signal?: AbortSignal): Promise<CharacterData[]> {
        const characters: CharacterData[] = [];
        const characterBlocks = this.splitCharacterBlocks(content, expectedCount);
        for (const block of characterBlocks) {
            const trimmedBlock = block.trim();
            let validation = validateCharacterOutput(trimmedBlock);
            if (!validation.valid && validation.missingFields.length > 0 && validation.missingFields.length <= 5) {
                // 不完整实体：尝试补全而非丢弃
                const name = this.extractCharacterName(trimmedBlock);
                if (name) {
                    log.info(`[小说工坊] 角色卡 ${name} 缺失字段: ${validation.missingFields.join('、')}，尝试补全`);
                    try {
                        const generator = this.plugin.engineRegistry.get(ENGINE_NAMES.CHARACTER_GENERATOR);
                        const completed = await generator.completeCharacter(trimmedBlock, validation.missingFields, signal);
                        const reValidation = validateCharacterOutput(completed.trim());
                        if (reValidation.valid) {
                            characters.push({ name, rawContent: completed.trim() });
                            log.info(`[小说工坊] 角色卡 ${name} 补全成功`);
                            continue;
                        } else {
                            log.warn(`[小说工坊] 角色卡 ${name} 补全后仍不完整: ${reValidation.missingFields.join('、')}`);
                            this._integrityFailures.push(t('characterGen.droppedAfterComplete', { name, fields: joinFields(reValidation.missingFields.slice(0, 4)) }));
                            showWarningNotice(t('characterGen.incompleteAfterComplete', { name }), { timeout: 5000 });
                            getDegradationNotifier().notify({ source: 'llm', from: 'full', to: 'partial', reason: t('characterGen.degradationIncomplete', { name, fields: joinFields(reValidation.missingFields) }), severity: 'warning', recoverable: true });
                            continue;
                        }
                    } catch (e) {
                        log.warn(`[小说工坊] 角色卡 ${name} 补全失败:`, e instanceof Error ? e.message : e);
                        this._integrityFailures.push(t('characterGen.droppedCompleteFailed', { name, message: e instanceof Error ? e.message : String(e) }));
                        showWarningNotice(t('characterGen.completeFailed', { name }), { timeout: 5000 });
                        getDegradationNotifier().notify({ source: 'llm', from: 'full', to: 'partial', reason: t('characterGen.degradationFailed', { name, fields: joinFields(validation.missingFields) }), severity: 'warning', recoverable: true });
                        continue;
                    }
                }
                continue;
            }
            if (validation.valid) {
                const name = this.extractCharacterName(trimmedBlock);
                if (!name) continue;
                characters.push({ name, rawContent: trimmedBlock });
            }
        }
        return characters;
    }

    private splitCharacterBlocks(content: string, expectedCount?: number): string[] {
        const lines = content.split('\n');
        const dashIndices: number[] = [];
        for (let i = 0; i < lines.length; i++) {
            if (/^---\s*$/.test(lines[i])) dashIndices.push(i);
        }
        if (dashIndices.length < 2) {
            return content.split(/^(?=---\s*$)/m).filter(b => b.trim());
        }
        const expected = typeof expectedCount === 'number' && expectedCount > 0 ? expectedCount : 0;
        const isStandardFormat = expected > 0 ? dashIndices.length >= expected * 2 : dashIndices.length % 2 === 0;
        if (isStandardFormat) {
            const blocks: string[] = [];
            let i = 0;
            while (i < dashIndices.length) {
                const closeIdx = dashIndices[i + 1];
                if (closeIdx === undefined) break;
                let nextOpen = dashIndices.length;
                for (let j = i + 2; j < dashIndices.length; j++) {
                    if (j + 1 < dashIndices.length) { nextOpen = j; break; }
                }
                const blockLines = lines.slice(dashIndices[i], dashIndices[nextOpen] !== undefined ? dashIndices[nextOpen] : lines.length);
                const blockText = blockLines.join('\n').trim();
                if (blockText) blocks.push(blockText);
                i = nextOpen;
            }
            return blocks;
        }
        const blocks: string[] = [];
        for (let k = 0; k < dashIndices.length; k++) {
            const startIdx = dashIndices[k];
            const endIdx = k + 1 < dashIndices.length ? dashIndices[k + 1] : lines.length;
            const blockLines = lines.slice(startIdx, endIdx);
            let blockText = blockLines.join('\n').trim();
            if (!blockText) continue;
            const dashCountInBlock = (blockText.match(/^---\s*$/gm) || []).length;
            if (dashCountInBlock === 1) blockText = blockText + '\n---';
            blocks.push(blockText);
        }
        return blocks;
    }

    private extractCharacterName(content: string): string | null {
        const nameMatch = content.match(/^(?:姓名|名字|名称)[：:]\s*(.+)$/m);
        if (nameMatch) return nameMatch[1].trim();
        const h1Match = content.match(/^#\s+(.+)$/m);
        if (h1Match) return h1Match[1].trim();
        return null;
    }
}
