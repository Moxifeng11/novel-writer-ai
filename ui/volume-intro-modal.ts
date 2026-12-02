import { App, Modal, Notice, TFile } from 'obsidian';
import NovelWriterPlugin from '@/main';
import { AIEngine } from '@/engine/ai-engine';
import { showSuccess, showError, progressHandle } from '@/utils/helpers';
import { isVolumeOutlineFileName } from '@/shared/paths';
import { parseVolumeSummary, formatVolumePromptSummary, type VolumeBookSummary, type VolumeEntry } from '@/shared/volume-summary';
import { pjPromiseLedger, pjVolumeOutlineDir, pjWorldview, readProjectMeta } from '@/shared/paths';
import { parsePromiseLedger, formatOpenPromisesForPrompt } from '@/engine/promise-ledger';
import { resolveTaskModelConfig } from '@/shared/task-model';
import { entityDir } from '@/shared/entity-reader';
import {
    buildSynopsisPrompts,
    parseSynopsisVariants,
    styleLabel,
    SYNOPSIS_STYLE_META,
    SynopsisContext,
    SynopsisLength,
    SynopsisStyle,
    SynopsisVariant,
} from '@/shared/synopsis-spec';
import { SynopsisStore, SynopsisSnapshot } from '@/services/synopsis-store';
import { createLogger } from '@/shared/logger';
import { OperationConfirmModal } from '@/ui/components/progress/operation-confirm-modal';
import { t } from '@/i18n';

const log = createLogger('VolumeIntroModal');

/**
 * VolumeIntroModal 类。
 */
export class VolumeIntroModal extends Modal {
    private aiEngine: AIEngine;
    private store: SynopsisStore;
    private currentProject = '';
    private snapshot: SynopsisSnapshot | null = null;
    private editorText = '';
    private selectedVersionId = '';
    private selectedStyle: SynopsisStyle = 'hook';
    private length: SynopsisLength = 'standard';
    private generating = false;
    /** 项目切换代次：生成期间切项目，旧结果必须丢弃 */
    private generationSeq = 0;
    /** 项目切换代次：保存期间切项目，旧项目的续体不得写入新项目 */
    private projectEpoch = 0;
    private draftDirty = false;
    private draftTimer: number | null = null;

    constructor(
        app: App,
        private readonly plugin: NovelWriterPlugin,
        initialProject?: string,
    ) {
        super(app);
        this.aiEngine = plugin.aiEngine;
        this.store = new SynopsisStore(app);
        this.currentProject = initialProject || plugin.getActiveProject() || '';
    }

    /**
     * onOpen 方法。
     */
    async onOpen(): Promise<void> {
        this.modalEl.addClass('nw-scope', 'nw-modal-lg');
        this.contentEl.addClass('nw-form-stack');
        await this.render();
    }

    private async render(): Promise<void> {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h2', { text: '📝 全书简介生成器' });
        contentEl.createEl('p', {
            text: '多版本并存：生成后不会覆盖旧稿；选中项目会自动保存草稿，挑最有感觉的一版设为采用。',
            cls: 'setting-item-description',
        });

        const projects = await this.plugin.ctxManager.detectProjects();
        if (projects.length === 0) {
            contentEl.createEl('p', { text: '❌ 未找到项目，请先创建项目' });
            return;
        }
        if (!projects.includes(this.currentProject)) this.currentProject = projects[0];

        const projectRow = contentEl.createDiv({ cls: 'nw-flex-row-sm' });
        projectRow.createSpan({ text: '项目：' });
        const select = projectRow.createEl('select', { cls: 'nw-select' });
        for (const project of projects) {
            select.createEl('option', { value: project, text: project });
        }
        select.value = this.currentProject;
        select.onchange = () => void this.switchProject(select.value);

        if (!this.snapshot) await this.loadProject();

        const controls = contentEl.createDiv({ cls: 'nw-flex-row-sm' });
        controls.createSpan({ text: '长度：' });
        const lengthSelect = controls.createEl('select', { cls: 'nw-select' });
        lengthSelect.createEl('option', { value: 'short', text: '短版 120-180 字' });
        lengthSelect.createEl('option', { value: 'standard', text: '标准版 220-320 字' });
        lengthSelect.createEl('option', { value: 'long', text: '长版 350-500 字' });
        lengthSelect.value = this.length;
        lengthSelect.onchange = () => { this.length = lengthSelect.value as SynopsisLength; };

        const generateBtn = controls.createEl('button', {
            text: this.generating ? '⏳ 生成中...' : '✨ 生成四版简介',
            cls: 'nw-btn nw-btn-primary',
        });
        generateBtn.disabled = this.generating;
        generateBtn.onclick = () => void this.generate(generateBtn);

        this.renderVersions(contentEl);
        this.renderEditor(contentEl);
    }

    private renderVersions(container: HTMLElement): void {
        const section = container.createDiv({ cls: 'nw-card' });
        const versions = this.snapshot?.versions || [];
        const activeId = this.snapshot?.index.activeId || '';
        section.createEl('h3', { text: `版本（${versions.length}）` });
        if (versions.length === 0) {
            section.createEl('p', { text: '还没有版本；先生成四版或把草稿保存为新版本。' });
            return;
        }
        for (const version of versions) {
            const row = section.createDiv({ cls: 'nw-flex-row-sm' });
            const active = version.id === activeId ? '✅ ' : '';
            row.createSpan({
                text: `${active}${version.id} · ${styleLabel(version.style)} · ${version.charCount} 字 · ${new Date(version.createdAt).toLocaleString()}`,
                cls: 'nw-text-13-normal-flex',
            });
            const preview = row.createEl('button', { text: '预览', cls: 'nw-btn nw-btn-secondary' });
            preview.onclick = () => {
                this.selectedVersionId = version.id;
                this.editorText = version.text;
                this.selectedStyle = version.style;
                void this.render();
            };
            const adopt = row.createEl('button', { text: '采用', cls: 'nw-btn nw-btn-secondary' });
            adopt.onclick = () => void this.adoptVersion(version.id);
            const del = row.createEl('button', { text: '删除', cls: 'nw-btn nw-btn-danger' });
            del.onclick = () => void this.deleteVersion(version.id);
        }
    }

    /** 采用指定版本；确认/写入期间切项目则丢弃续体，避免把旧项目快照写进新项目 */
    private async adoptVersion(versionId: string): Promise<void> {
        const project = this.currentProject;
        const epoch = this.projectEpoch;
        try {
            await this.store.setActive(project, versionId);
            if (!this.isProjectCurrent(project, epoch)) return;
            const snapshot = await this.store.load(project);
            if (!this.isProjectCurrent(project, epoch)) return;
            this.snapshot = snapshot;
            new Notice(`✅ 已采用 ${versionId}`, 4000);
            void this.render();
        } catch (e) {
            if (!this.isProjectCurrent(project, epoch)) return;
            showError(`采用失败：${e instanceof Error ? e.message : String(e)}`);
        }
    }

    /** 删除指定版本；确认框/删除期间切项目则不在新项目上重载或重绘 */
    private async deleteVersion(versionId: string): Promise<void> {
        const project = this.currentProject;
        const epoch = this.projectEpoch;
        const confirmed = await OperationConfirmModal.confirm(this.app, {
            title: t('common.confirmTexts.deleteVolumeVersion.title', { id: versionId }),
            description: t('common.confirmTexts.deleteVolumeVersion.desc'),
            warning: t('common.confirmTexts.deleteVolumeVersion.warning'),
            confirmText: t('common.confirm'),
            cancelText: t('common.cancel'),
        });
        if (!confirmed || !this.isProjectCurrent(project, epoch)) return;
        await this.store.deleteVersion(project, versionId);
        if (!this.isProjectCurrent(project, epoch)) return;
        const snapshot = await this.store.load(project);
        if (!this.isProjectCurrent(project, epoch)) return;
        this.snapshot = snapshot;
        void this.render();
    }

    private renderEditor(container: HTMLElement): void {
        const section = container.createDiv({ cls: 'nw-card' });
        section.createEl('h3', { text: '编辑 / 保存' });
        const row = section.createDiv({ cls: 'nw-flex-row-sm' });
        row.createSpan({ text: '风格：' });
        const styleSelect = row.createEl('select', { cls: 'nw-select' });
        for (const [style, meta] of Object.entries(SYNOPSIS_STYLE_META)) {
            styleSelect.createEl('option', { value: style, text: meta.label });
        }
        styleSelect.value = this.selectedStyle;
        styleSelect.onchange = () => { this.selectedStyle = styleSelect.value as SynopsisStyle; };

        const saveAsNew = row.createEl('button', { text: '💾 保存为新版本', cls: 'nw-btn nw-btn-primary' });
        saveAsNew.onclick = () => void this.saveAsVersion();
        const saveChanges = row.createEl('button', { text: '保存当前修改', cls: 'nw-btn nw-btn-secondary' });
        saveChanges.disabled = !this.selectedVersionId;
        saveChanges.onclick = () => void this.saveChanges();
        const adopt = row.createEl('button', { text: '设为采用', cls: 'nw-btn nw-btn-secondary' });
        adopt.disabled = !this.selectedVersionId;
        adopt.onclick = () => void this.adoptSelected();

        const editor = section.createEl('textarea', { cls: 'nw-textarea nw-u-minh-150px' });
        editor.rows = 16;
        editor.value = this.editorText;
        editor.placeholder = '生成的简介会出现在这里；也可以直接手写。';
        editor.oninput = () => {
            this.editorText = editor.value;
            this.draftDirty = true;
            this.scheduleDraftSave();
        };
        section.createEl('p', {
            text: this.draftDirty ? '草稿会自动保存到当前项目。' : '草稿已保存。',
            cls: 'setting-item-description',
        });
    }

    private async switchProject(project: string): Promise<void> {
        this.generationSeq++;
        this.projectEpoch++;
        await this.flushDraft();
        this.currentProject = project;
        this.snapshot = null;
        this.selectedVersionId = '';
        this.editorText = '';
        await this.loadProject();
        await this.render();
    }

    private async loadProject(): Promise<void> {
        const project = this.currentProject;
        const epoch = this.projectEpoch;
        try {
            const snapshot = await this.store.load(project);
            // 加载期间切了项目：旧项目快照不得覆盖新项目的编辑器状态
            if (!this.isProjectCurrent(project, epoch)) return;
            this.snapshot = snapshot;
            const active = snapshot.versions.find(v => v.id === snapshot.index.activeId);
            const draft = snapshot.draft;
            if (draft.trim()) {
                this.editorText = draft;
                this.draftDirty = false;
            } else if (this.selectedVersionId) {
                this.editorText = snapshot.versions.find(v => v.id === this.selectedVersionId)?.text || '';
            } else if (active) {
                this.selectedVersionId = active.id;
                this.editorText = active.text;
            } else if (snapshot.versions[0]) {
                this.selectedVersionId = snapshot.versions[0].id;
                this.editorText = snapshot.versions[0].text;
            } else {
                this.editorText = '';
            }
        } catch (e) {
            if (!this.isProjectCurrent(project, epoch)) return;
            log.warn('[VolumeIntroModal] 加载项目简介失败:', e);
            this.snapshot = { index: { version: 1, activeId: '', items: [] }, versions: [], draft: '' };
        }
    }

    private async generate(button: HTMLButtonElement): Promise<void> {
        if (this.generating) return;
        if (!this.currentProject) {
            showError('请先选择项目');
            return;
        }
        if (!this.plugin.hasAiCredentials) {
            showError('请先配置 API 密钥或本地模型端点');
            return;
        }
        this.generating = true;
        const projectAtStart = this.currentProject;
        const generationSeq = ++this.generationSeq;
        button.disabled = true;
        button.textContent = '⏳ 生成中...';
        const notice = progressHandle('volume-intro-generate', '⏳ 正在生成四版全书简介...');
        try {
            const ctx = await this.buildContext(projectAtStart);
            const prompts = buildSynopsisPrompts(ctx, this.length);
            const config = resolveTaskModelConfig(
                this.plugin.settings,
                'quality',
                (model, endpoint) => this.plugin.resolveModelLimits(model, endpoint),
            );
            const result = await this.aiEngine.callAI(
                prompts.system,
                prompts.user,
                config.model,
                0.9,
                Math.min(4096, config.maxOutput),
                {
                    endpoint: config.endpoint,
                    apiKey: config.apiKey,
                    disableFallback: config.sourceType === 'local',
                    thinkingMode: config.thinkingMode,
                    thinkingBudget: config.thinkingBudget,
                },
            );
            if (generationSeq !== this.generationSeq || this.currentProject !== projectAtStart) {
                showError(t('volumeIntro.projectSwitched'));
                return;
            }
            if (result.error) {
                showError(`全书简介生成失败：${result.error}`);
                return;
            }
            const variants = parseSynopsisVariants(result.content);
            if (variants.length === 0) {
                showError('模型没有返回可解析的简介版本，请重试');
                return;
            }
            if (generationSeq !== this.generationSeq || this.currentProject !== projectAtStart) {
                showError(t('volumeIntro.projectSwitched'));
                return;
            }
            for (const variant of variants) {
                await this.store.saveVariant(projectAtStart, variant, { model: config.model });
            }
            await this.store.saveDraft(projectAtStart, variants[0].text);
            // 保存循环有多处 await：期间用户可能已切项目。若此时把旧项目快照写进 this，
            // 新项目页面会显示旧项目简介，saveAsVersion 还会把它写进新项目。
            if (generationSeq !== this.generationSeq || this.currentProject !== projectAtStart) {
                showError(t('volumeIntro.projectSwitched'));
                return;
            }
            this.snapshot = await this.store.load(projectAtStart);
            if (generationSeq !== this.generationSeq || this.currentProject !== projectAtStart) {
                showError(t('volumeIntro.projectSwitched'));
                return;
            }
            this.editorText = variants[0].text;
            this.selectedStyle = variants[0].style;
            this.selectedVersionId = this.snapshot.versions[0]?.id || '';
            this.draftDirty = false;
            showSuccess(`已生成 ${variants.length} 版简介；挑一版设为采用`);
        } catch (e) {
            log.error('[VolumeIntroModal] 生成失败:', e);
            showError(`生成失败：${e instanceof Error ? e.message : String(e)}`);
        } finally {
            notice.hide();
            this.generating = false;
            // 成功/失败都要重绘：旧实现成功时在 generating=true 下标渲染，
            // 新按钮又是 disabled+「生成中」，finally 只置 false 不重绘 → 永久卡死。
            await this.render();
        }
    }

    private async saveAsVersion(): Promise<void> {
        const text = this.editorText.trim();
        if (!text) {
            showError('简介内容为空');
            return;
        }
        const project = this.currentProject;
        const epoch = this.projectEpoch;
        const variant: SynopsisVariant = {
            style: this.selectedStyle,
            title: `${styleLabel(this.selectedStyle)}版`,
            text,
            wordCount: text.replace(/\s/g, '').length,
        };
        try {
            const meta = await this.store.saveVariant(project, variant);
            if (!this.isProjectCurrent(project, epoch)) return;
            this.snapshot = await this.store.load(project);
            if (!this.isProjectCurrent(project, epoch)) return;
            this.selectedVersionId = meta.id;
            this.draftDirty = false;
            await this.store.saveDraft(project, text);
            if (!this.isProjectCurrent(project, epoch)) return;
            new Notice(`✅ 已保存新版本 ${meta.id}`, 4000);
            await this.render();
        } catch (e) {
            showError(`保存失败：${e instanceof Error ? e.message : String(e)}`);
        }
    }

    private async saveChanges(): Promise<void> {
        if (!this.selectedVersionId) return;
        const project = this.currentProject;
        const epoch = this.projectEpoch;
        const text = this.editorText;
        try {
            await this.store.updateVariantText(project, this.selectedVersionId, text);
            if (!this.isProjectCurrent(project, epoch)) return;
            this.snapshot = await this.store.load(project);
            if (!this.isProjectCurrent(project, epoch)) return;
            this.draftDirty = false;
            new Notice('✅ 当前版本已更新', 4000);
            await this.render();
        } catch (e) {
            showError(`保存失败：${e instanceof Error ? e.message : String(e)}`);
        }
    }

    private async adoptSelected(): Promise<void> {
        if (!this.selectedVersionId) return;
        const project = this.currentProject;
        const epoch = this.projectEpoch;
        try {
            await this.store.setActive(project, this.selectedVersionId);
            if (!this.isProjectCurrent(project, epoch)) return;
            this.snapshot = await this.store.load(project);
            if (!this.isProjectCurrent(project, epoch)) return;
            new Notice('✅ 已设为当前采用版本', 4000);
            await this.render();
        } catch (e) {
            showError(`采用失败：${e instanceof Error ? e.message : String(e)}`);
        }
    }

    /** 保存续体是否仍属于发起时的项目（项目切换后一律丢弃） */
    private isProjectCurrent(project: string, epoch: number): boolean {
        return this.currentProject === project && this.projectEpoch === epoch;
    }

    private scheduleDraftSave(): void {
        if (this.draftTimer) window.clearTimeout(this.draftTimer);
        this.draftTimer = window.setTimeout(() => { void this.flushDraft(); }, 800);
    }

    private async flushDraft(): Promise<void> {
        if (this.draftTimer) {
            window.clearTimeout(this.draftTimer);
            this.draftTimer = null;
        }
        if (!this.draftDirty || !this.currentProject) return;
        try {
            await this.store.saveDraft(this.currentProject, this.editorText);
            this.draftDirty = false;
        } catch (e) {
            log.warn('[VolumeIntroModal] 自动保存草稿失败:', e);
        }
    }

    private async buildContext(project: string): Promise<SynopsisContext> {
        const meta = await readProjectMeta(this.app, project) || '';
        const genre = meta.match(/##\s*题材\s*\n\s*(.+)/)?.[1]?.trim() || '';
        const description = meta.match(/##\s*描述\s*\n([\s\S]*?)(?=\n## |$)/)?.[1]?.trim() || '';
        const worldview = await this.readVaultFile(pjWorldview(project), 2000);
        const characters = await this.readCharacterExcerpt(project);
        const promises = await this.readOpenPromises(project);
        const { bookSummary, volumes } = await this.readVolumes(project);
        return {
            project,
            genre,
            description,
            worldviewExcerpt: worldview,
            protagonist: characters,
            volumeSummary: this.buildFullSummary(bookSummary, volumes),
            openPromises: promises,
        };
    }

    private async readVaultFile(path: string, maxChars: number): Promise<string> {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) return '';
        try {
            return (await this.app.vault.read(file)).slice(0, maxChars);
        } catch {
            return '';
        }
    }

    private async readCharacterExcerpt(project: string): Promise<string> {
        const prefix = `${entityDir(project, 'characters')}/`;
        const files = this.app.vault.getFiles()
            .filter(file => file.path.startsWith(prefix) && file.extension === 'md')
            .slice(0, 3);
        const parts: string[] = [];
        for (const file of files) {
            try {
                const content = await this.app.vault.read(file);
                const name = content.match(/^姓名:\s*(.+)$/m)?.[1]?.trim() || file.basename;
                const motivation = content.match(/核心动机[：:]\s*(.+)/)?.[1]?.trim() || '';
                parts.push(`- ${name}${motivation ? `：${motivation}` : ''}`);
            } catch {
                // 单个人物读取失败不影响简介生成
            }
        }
        return parts.join('\n');
    }

    private async readOpenPromises(project: string): Promise<string> {
        const file = this.app.vault.getAbstractFileByPath(pjPromiseLedger(project));
        if (!(file instanceof TFile)) return '';
        try {
            const items = parsePromiseLedger(await this.app.vault.read(file));
            return formatOpenPromisesForPrompt(items, 999, 6);
        } catch {
            return '';
        }
    }

    private async readVolumes(project: string): Promise<{ bookSummary: VolumeBookSummary; volumes: VolumeEntry[] }> {
        const volumeDir = pjVolumeOutlineDir(project);
        const volumeFiles = this.app.vault.getFiles()
            .filter(f => f.path.startsWith(`${volumeDir}/`) && isVolumeOutlineFileName(f.name))
            .sort((a, b) => a.path.localeCompare(b.path, 'zh-Hans-CN'));
        const parts: string[] = [];
        for (const file of volumeFiles) {
            try { parts.push(await this.app.vault.read(file)); } catch (e) { log.warn('[VolumeIntroModal] 读取失败:', file.path, e); }
        }
        return parseVolumeSummary(parts.join('\n\n'));
    }

    private buildFullSummary(bookSummary: VolumeBookSummary, volumes: VolumeEntry[]): string {
        return formatVolumePromptSummary(volumes, { bookSummary, maxChars: 6000 });
    }

    /**
     * onClose 方法。
     */
    onClose(): void {
        void this.flushDraftAndClear();
    }

    private async flushDraftAndClear(): Promise<void> {
        await this.flushDraft();
        this.contentEl.empty();
    }
}