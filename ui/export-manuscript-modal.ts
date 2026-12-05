/**
 * export-manuscript-modal.ts — 成稿导出（P0-1）
 *
 * 选择项目与格式，编译为 Markdown / TXT / HTML / EPUB / DOCX 稿件。
 * HTML 带打印样式，可在浏览器中打印为 PDF；EPUB/DOCX 由本地构建器生成二进制。
 */

import { App, Modal, Notice, Setting, TFile, type DropdownComponent } from 'obsidian';
import { isChapterSettledText, isChapterWrittenRecord, isWrittenOrSettledStatus } from '@/shared/chapter-status';
import type NovelWriterPlugin from '@/main';
import {
    compileManuscript,
    type ManuscriptChapter,
    type ManuscriptFormat,
} from '@/engine/export/manuscript-compiler';
import { buildEpub } from '@/engine/export/epub-builder';
import { buildDocx } from '@/engine/export/docx-builder';
import type { BookBuildOptions } from '@/engine/export/epub-builder';
import { exportBinaryFile, exportTextFile } from '@/shared/export-file';
import { createLogger } from '@/shared/logger';
import { pjStepDir } from '@/shared/paths';
import { getChapterFileName, CHAPTER_FILE_TYPES } from '@/engine/chapter-utils';
import { getProjectMeta, findProjectCoverFile, loadProjectCover } from './project-utils';
import { showErrorNotice, showSuccessNotice, showWarningNotice } from './components/notice-helpers';
import type { CreationMode } from '@/shared/creation-mode';
import { collectModeManuscript, listModeUnits, parseVolumeNumberFromText } from '@/shared/mode-content';
import { formatExportPrecheck } from '@/shared/export-precheck';
import { checkManuscript, formatPrecheckSummary } from '@/shared/manuscript-precheck';
import { ManuscriptPrecheckModal } from './manuscript-precheck-modal';
import { buildPublicationFacts, checkPublicationReadiness, formatPublicationReport, PUBLICATION_LEVEL_LABELS, splitUnitsByBody, type PublicationLevel, type PublicationScope } from '@/shared/publication-profile';
import { getExecutionLedger } from '@/services/execution-ledger';
import type { JobRunContext } from '@/services/job-service';
import { yieldToUI } from '@/shared/yield';
import { listProjectIds } from '@/shared/project-catalog';
import { readPreResearchData } from '@/shared/pre-research';
import { buildPlatformPackage, type PlatformPackageInfo } from '@/shared/platform-export';
import { countCjkChars } from '@/shared/word-count';
import { markFlowExported } from './full-writer/creation-flow-state';

const log = createLogger('ExportManuscriptModal');

/** 读取项目元数据失败时的兜底单位名 */
const FALLBACK_UNIT_LABEL = '章';

type ExportFormat = ManuscriptFormat | 'epub' | 'docx';

const FORMAT_OPTIONS: Record<ExportFormat, {
    label: string;
    ext: string;
    mime: string;
    hint: string;
    binary?: boolean;
}> = {
    markdown: {
        label: 'Markdown（.md）',
        ext: 'md',
        mime: 'text/markdown;charset=utf-8',
        hint: '保留标题层级，适合二次编辑或导入其他写作工具。',
    },
    text: {
        label: '纯文本 TXT（.txt）',
        ext: 'txt',
        mime: 'text/plain;charset=utf-8',
        hint: '通用纯文本，适合番茄/起点等平台的 TXT 投稿。',
    },
    html: {
        label: 'HTML（可打印为 PDF）',
        ext: 'html',
        mime: 'text/html;charset=utf-8',
        hint: '用浏览器打开后选择「打印 → 另存为 PDF」。',
    },
    epub: {
        label: 'EPUB 电子书（.epub）',
        ext: 'epub',
        mime: 'application/epub+zip',
        hint: '手机/阅读器/微信读书导入；Kindle 可用「发送到 Kindle」自动转换。',
        binary: true,
    },
    docx: {
        label: 'Word 文档（.docx）',
        ext: 'docx',
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        hint: '编辑与出版社常用格式；标题层级、首行缩进与分页已排好。',
        binary: true,
    },
};

/**
 * 导出开始时冻结的配置快照。
 *
 * 导出会跨多次 await（读章节、构建电子书、写文件），期间用户仍可操作弹窗里的
 * 项目/格式下拉。冻结快照后，运行中的任务不会因为中途改选项而串项目或改格式。
 */
interface ExportRequest {
    project: string;
    format: ExportFormat;
    includeVolumeHeadings: boolean;
    includeChapterTitles: boolean;
    author: string;
    textBom: boolean;
    includeCover: boolean;
    publicationLevel: PublicationLevel;
    publicationScope: PublicationScope;
    textPrecheck: boolean;
}

/**
 * ExportManuscriptModal 类。
 */
export class ExportManuscriptModal extends Modal {
    private plugin: NovelWriterPlugin;
    private project: string;
    private format: ExportFormat = 'markdown';
    private includeVolumeHeadings = true;
    private includeChapterTitles = true;
    private unitLabel = '章';
    private creationMode: CreationMode = 'long';
    /** EPUB/DOCX 的元数据作者；留空则不写 creator */
    private author = '';
    /** TXT 是否加 UTF-8 BOM（旧版记事本兼容） */
    private textBom = false;
    /** EPUB 是否带封面（读取项目内 封面/cover.png|jpg|jpeg|webp） */
    private includeCover = true;
    /** 交付级别（默认成品：阻断空单元/无正文，字数与作者仅提示） */
    private publicationLevel: PublicationLevel = 'finished';
    /** 导出范围：full 整包 / written-only 仅已写单元 */
    private publicationScope: PublicationScope = 'full';
    /** 导出前是否跑文面体检（错别字/标点；本地规则，可在弹窗里关掉） */
    private textPrecheck = true;
    private scopeSettingRef: Setting | null = null;
    private scopeDropdownRef: DropdownComponent | null = null;

    private summaryEl!: HTMLElement;
    private hintEl!: HTMLElement;
    private authorRowEl: HTMLElement | null = null;
    private bomRowEl: HTMLElement | null = null;
    private coverRowEl: HTMLElement | null = null;
    private coverSettingRef: Setting | null = null;
    private activeJobId = '';
    /** 项目摘要刷新代际：切换项目后，旧项目的迟到元数据不能覆盖新项目 */
    private summarySeq = 0;

    constructor(
        app: App,
        plugin: NovelWriterPlugin,
        project: string,
        private readonly options: { onExported?: () => void } = {},
    ) {
        super(app);
        this.plugin = plugin;
        this.project = project;
    }

    /**
     * onOpen 方法。
     */
    onOpen(): void {
        this.modalEl.addClass('nw-scope', 'nw-modal');
        this.titleEl.setText('📦 成稿导出');
        const { contentEl } = this;
        contentEl.empty();

        const projects = listProjects(this.app);
        if (projects.length === 0 && !this.project) {
            contentEl.createEl('p', { text: '⚠️ 未找到可导出的项目目录。' });
            return;
        }
        // 外部入口（创作流程/命令）传进来的项目可能不在 listProjects 的识别范围内
        // （例如旧版根目录项目），不能静默切换到别的项目去导出。
        if (this.project && !projects.includes(this.project)) projects.unshift(this.project);
        if (!this.project) this.project = projects[0];

        new Setting(contentEl)
            .setName('项目')
            .addDropdown((dropdown) => {
                for (const project of projects) dropdown.addOption(project, project);
                dropdown.setValue(this.project);
                dropdown.onChange((value) => {
                    this.project = value;
                    void this.refreshSummary();
                });
            });

        new Setting(contentEl)
            .setName('格式')
            .setDesc('EPUB 适合阅读器；DOCX 适合编辑/投稿；HTML 可打印为 PDF')
            .addDropdown((dropdown) => {
                for (const [value, option] of Object.entries(FORMAT_OPTIONS)) {
                    dropdown.addOption(value, option.label);
                }
                dropdown.setValue(this.format);
                dropdown.onChange((value) => {
                    this.format = value as ExportFormat;
                    this.syncFormatRows();
                    this.refreshHint();
                });
            });

        const authorSetting = new Setting(contentEl)
            .setName('作者（EPUB/DOCX 元数据）')
            .setDesc('可留空；只影响电子书/Word 的作者字段，不写进正文')
            .addText((text) => text
                .setPlaceholder('笔名或真名')
                .setValue(this.author)
                .onChange((value) => { this.author = value.trim(); }));
        this.authorRowEl = authorSetting.settingEl;

        const bomSetting = new Setting(contentEl)
            .setName('TXT 带 UTF-8 BOM')
            .setDesc('旧版 Windows 记事本识别中文更稳；多数投稿平台不需要')
            .addToggle((toggle) => toggle
                .setValue(this.textBom)
                .onChange((value) => { this.textBom = value; }));
        this.bomRowEl = bomSetting.settingEl;

        const coverSetting = new Setting(contentEl)
            .setName('包含封面图')
            .setDesc('读取项目内「封面/cover.png」等文件')
            .addToggle((toggle) => toggle
                .setValue(this.includeCover)
                .onChange((value) => { this.includeCover = value; }));
        this.coverRowEl = coverSetting.settingEl;
        this.coverSettingRef = coverSetting;

        new Setting(contentEl)
            .setName('包含卷标题')
            .addToggle((toggle) =>
                toggle.setValue(this.includeVolumeHeadings).onChange((value) => {
                    this.includeVolumeHeadings = value;
                })
            );

        new Setting(contentEl)
            .setName('包含章标题')
            .addToggle((toggle) =>
                toggle.setValue(this.includeChapterTitles).onChange((value) => {
                    this.includeChapterTitles = value;
                })
            );

        new Setting(contentEl)
            .setName('交付检查')
            .setDesc('草稿仅提示；成品阻断空单元/无正文；平台投稿额外要求作者（全格式）与字数下限一半')
            .addDropdown((dropdown) => {
                for (const [value, label] of Object.entries(PUBLICATION_LEVEL_LABELS)) {
                    dropdown.addOption(value, label);
                }
                dropdown.setValue(this.publicationLevel);
                dropdown.onChange((value) => {
                    this.publicationLevel = value as PublicationLevel;
                    // 平台投稿必须整包：强制 full 并禁用范围选择
                    if (this.publicationLevel === 'submission') {
                        this.publicationScope = 'full';
                        this.scopeDropdownRef?.setValue('full');
                        this.scopeSettingRef?.setDisabled(true);
                    } else {
                        this.scopeSettingRef?.setDisabled(false);
                    }
                    this.syncFormatRows();
                    this.refreshHint();
                });
            });

        const scopeSetting = new Setting(contentEl)
            .setName('导出范围')
            .setDesc('「仅已写单元」会跳过空正文单元（批量建章留下的骨架），不会出现在导出文件里')
            .addDropdown((dropdown) => {
                dropdown.addOption('full', '全部单元（整包）');
                dropdown.addOption('written-only', '仅已写单元（跳过空单元）');
                dropdown.setValue(this.publicationScope);
                dropdown.onChange((value) => {
                    this.publicationScope = value as PublicationScope;
                });
                this.scopeDropdownRef = dropdown;
            });
        this.scopeSettingRef = scopeSetting;

        new Setting(contentEl)
            .setName('文面体检')
            .setDesc('导出前扫描错别字与标点（本地规则，不调用 AI）；只提示不阻断')
            .addToggle((toggle) =>
                toggle.setValue(this.textPrecheck).onChange((value) => {
                    this.textPrecheck = value;
                })
            )
            .addButton((button) =>
                button.setButtonText('查看问题').onClick(() => {
                    new ManuscriptPrecheckModal(this.app, this.project).open();
                })
            );

        this.summaryEl = contentEl.createDiv({ cls: 'nw-export-summary' });
        this.hintEl = contentEl.createDiv({ cls: 'nw-export-hint' });

        const footer = contentEl.createDiv({ cls: 'nw-modal-footer' });
        const cancel = footer.createEl('button', {
            text: '取消',
            cls: 'nw-btn nw-btn-secondary',
            attr: { type: 'button' },
        });
        cancel.onclick = () => {
            if (this.activeJobId) this.plugin.getJobService().cancel(this.activeJobId);
            this.close();
        };

        const exportBtn = footer.createEl('button', {
            text: '导出',
            cls: 'nw-btn nw-btn-primary',
            attr: { type: 'button' },
        });
        exportBtn.onclick = async () => {
            if (this.activeJobId) return;
            exportBtn.disabled = true;
            exportBtn.setText('正在编译...');
            const jobs = this.plugin.getJobService();
            const request = this.createExportRequest();
            const bookTitle = request.project.split('/').pop() || request.project;
            const job = jobs.start({
                kind: 'export',
                title: `导出《${bookTitle}》· ${request.format.toUpperCase()}`,
                project: request.project,
                run: async (ctx) => {
                    ctx.update({ current: 0, total: 1, label: '编译中' });
                    await this.exportManuscript(ctx, request);
                    ctx.update({ current: 1, total: 1, label: '完成' });
                    return true;
                },
            });
            this.activeJobId = job.id;
            try {
                const final = await jobs.waitFor(job.id);
                if (final.status === 'failed') {
                    log.error('[Export] 导出失败:', final.error);
                    showErrorNotice(final.error || '未知错误', { title: '导出失败', timeout: 8000 });
                }
            } finally {
                this.activeJobId = '';
                exportBtn.disabled = false;
                exportBtn.setText('导出');
            }
        };

        this.syncFormatRows();
        void this.refreshSummary();
        this.refreshHint();
    }

    /**
     * onClose 方法。
     */
    onClose(): void {
        // 关闭后不再让进行中的项目摘要刷新回写弹窗状态。
        this.summarySeq += 1;
        this.contentEl.empty();
    }

    private refreshHint(): void {
        const option = FORMAT_OPTIONS[this.format];
        const modeHint = this.creationMode === 'short'
            ? '短篇按「节」输出，适合番茄短篇投稿。'
            : this.creationMode === 'script'
                ? '剧本按「集」输出，保留场次/人物/动作/对白格式。'
                : '';
        this.hintEl.setText(
            `将导出 .${option.ext}。${option.hint}${modeHint ? ` ${modeHint}` : ''}`
        );
    }

    /**
     * 短篇/剧本没有「卷」的概念，隐藏卷标题开关；章标题按模式改称节/集标题。
     * 作者与 BOM 选项只在对应格式下出现。
     */
    private syncFormatRows(): void {
        const isLong = this.creationMode === 'long';
        const chapterHeading = this.creationMode === 'short'
            ? '包含节标题'
            : this.creationMode === 'script'
                ? '包含集标题'
                : '包含章标题';
        if (this.authorRowEl) {
            const needsAuthorRow = this.format === 'epub' || this.format === 'docx' || this.publicationLevel === 'submission';
            this.authorRowEl.style.display = needsAuthorRow ? '' : 'none';
            const nameEl = this.authorRowEl.querySelector('.setting-item-name');
            if (nameEl) {
                nameEl.setText(this.publicationLevel === 'submission' ? '作者（平台投稿必填）' : '作者（EPUB/DOCX 元数据）');
            }
        }
        if (this.bomRowEl) {
            this.bomRowEl.style.display = this.format === 'text' ? '' : 'none';
        }
        if (this.coverRowEl) {
            this.coverRowEl.style.display = this.format === 'epub' ? '' : 'none';
        }
        if (this.format === 'epub') void this.refreshCoverHint();
        // 直接操作 Setting 行 DOM：不同 Obsidian 版本 Setting.addToggle 的返回值不稳定，
        // 保存实例再 setName 会静默失效。
        for (const row of Array.from(this.contentEl.querySelectorAll<HTMLElement>('.setting-item'))) {
            const nameEl = row.querySelector('.setting-item-name');
            const name = nameEl?.textContent?.trim();
            if (name === '包含卷标题') row.style.display = isLong ? '' : 'none';
            if (name === '包含章标题' || name === '包含节标题' || name === '包含集标题') {
                nameEl!.textContent = chapterHeading;
            }
        }
    }

    /** EPUB 封面提示：找到哪个文件 / 项目里还没有封面 */
    private async refreshCoverHint(): Promise<void> {
        if (!this.coverSettingRef || !this.coverRowEl || this.coverRowEl.style.display === 'none') return;
        const found = findProjectCoverFile(this.app, this.project);
        this.coverSettingRef.setDesc(found
            ? `已找到封面：${found.file.path}（导出时嵌入 EPUB）`
            : '未找到封面：在项目内建「封面/cover.png」（或 .jpg / .jpeg / .webp）后重新导出');
    }

    private async refreshSummary(): Promise<void> {
        const seq = ++this.summarySeq;
        const project = this.project;
        try {
            const meta = await getProjectMeta(this.app, project);
            // 用户可能在元数据读取期间又切了项目；旧结果只能丢弃。
            if (seq !== this.summarySeq || project !== this.project) return;
            this.creationMode = meta.creationMode;
            this.unitLabel = meta.unitLabel;
        } catch {
            if (seq !== this.summarySeq || project !== this.project) return;
            this.creationMode = 'long';
            this.unitLabel = FALLBACK_UNIT_LABEL;
        }
        this.refreshHint();
        this.syncFormatRows();
        const files = this.creationMode === 'long'
            ? listChapterFiles(this.app, this.project)
            : listModeUnits(this.app, this.project, this.creationMode).map(unit => unit.file);
        const words = files.reduce((sum, file) => {
            const cache = this.app.metadataCache.getFileCache(file);
            const count = cache?.frontmatter?.['word_count'];
            return sum + (typeof count === 'number' ? count : 0);
        }, 0);
        this.summaryEl.setText(
            files.length === 0
                ? '⚠️ 该项目下未找到正文文件。'
                : `📄 共 ${files.length} ${this.unitLabel}${words > 0 ? ` · 约 ${words} 字（frontmatter 统计）` : ''}`
        );
    }

    /** 冻结当前弹窗选项；导出期间用户改选项不影响已启动的任务。 */
    private createExportRequest(): ExportRequest {
        return {
            project: this.project,
            format: this.format,
            includeVolumeHeadings: this.includeVolumeHeadings,
            includeChapterTitles: this.includeChapterTitles,
            author: this.author,
            textBom: this.textBom,
            includeCover: this.includeCover,
            publicationLevel: this.publicationLevel,
            publicationScope: this.publicationScope,
            textPrecheck: this.textPrecheck,
        };
    }

    private async exportManuscript(ctx: JobRunContext | undefined, request: ExportRequest): Promise<void> {
        this.throwIfAborted(ctx);
        // 以快照里的项目重新读取创作模式，避免切换项目后仍沿用上一个项目的长篇/短篇设置。
        const meta = await getProjectMeta(this.app, request.project).catch(() => ({
            creationMode: 'long' as CreationMode,
            unitLabel: FALLBACK_UNIT_LABEL,
        }));
        const creationMode = meta.creationMode;
        const unitLabel = meta.unitLabel;
        this.throwIfAborted(ctx);
        const chapters = creationMode === 'long'
            ? await collectChapters(this.app, request.project)
            : await collectModeManuscript(this.app, request.project, creationMode);
        this.throwIfAborted(ctx);
        if (chapters.length === 0) {
            new Notice('⚠️ 未找到可导出的正文');
            return;
        }

        // 交付检查范围：平台投稿强制整包；其余档可选「仅已写单元」并跳过空骨架
        const unitsForCheck = chapters.map(chapter => ({
            unit: chapter.chapter,
            title: chapter.title,
            content: chapter.content,
        }));
        const writtenOnly = request.publicationScope === 'written-only' && request.publicationLevel !== 'submission';
        let exportChapters = chapters;
        let skippedEmptyUnits = 0;
        if (writtenOnly) {
            const split = splitUnitsByBody(unitsForCheck);
            // 短篇/剧本骨架本身有「本节目标」等文本，不能只按空正文判断；
            // 与导出前检查统一按 status 过滤，避免把 pending 骨架导出成「已写」。
            const indexes = creationMode === 'long'
                ? split.nonEmptyIndexes
                : split.nonEmptyIndexes.filter(index => {
                    const chapter = chapters[index] as { status?: string; content: string };
                    return isChapterWrittenRecord(chapter.status, true, chapter.content.length);
                });
            exportChapters = indexes.map(index => chapters[index]);
            skippedEmptyUnits = chapters.length - indexes.length;
            if (exportChapters.length === 0) {
                new Notice(`⚠️ 没有已写正文可导出（已跳过 ${skippedEmptyUnits} 个空/未完成${unitLabel}）`);
                return;
            }
        }

        // v4.25/v4.28 导出前质量门槛（只告警不阻断）：长篇列未结算/未过质控的章，
        // 短篇/剧本列未完成的节/集，让「导出」成为一次显式的质量确认点，而不是静默打包半成品。
        let precheck: string | null = null;
        if (creationMode === 'long') {
            // 逐章从正文 frontmatter 读 status；质控完成与否用步骤结果文件存在性判断。
            const unsettled: string[] = [];
            const unreviewed: string[] = [];
            for (const chapter of chapters.slice(0, 400)) {
                const label = `${chapter.chapter}${chapter.title ? ` ${chapter.title}` : ''}`;
                const settled = isChapterSettledText(chapter.content);
                if (!settled) unsettled.push(label);
                // 卷号解析走唯一真源（D2 收敛）；解析失败仍按原兜底取第 1 卷
                const volN = parseVolumeNumberFromText(chapter.volume) || 1;
                const stepDir = pjStepDir(request.project, volN, chapter.chapterNum);
                const qcFile = this.app.vault.getAbstractFileByPath(`${stepDir}/${getChapterFileName(chapter.chapter, CHAPTER_FILE_TYPES.qualityControl)}`);
                if (!(qcFile instanceof TFile)) unreviewed.push(label);
            }
            precheck = formatExportPrecheck({ mode: 'long', unsettled, unreviewed });
        } else {
            // 短篇/剧本没有独立质控产物，完成度只由单元 frontmatter status 表达；
            // 正文为空的单元同样算未完成（导出会得到空节/空集）。
            const units = listModeUnits(this.app, request.project, creationMode);
            const bodyByPath = new Map(chapters.map(ch => [ch.path, ch.content]));
            const unfinished = units
                .filter(unit => {
                    const done = isWrittenOrSettledStatus(unit.status);
                    const body = bodyByPath.get(unit.file.path) ?? '';
                    const empty = body.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim().length === 0;
                    return !done || empty;
                })
                .map(unit => `${unit.unitName}${unit.title ? ` ${unit.title}` : ''}`);
            precheck = formatExportPrecheck({ mode: creationMode, unfinished });
        }
        this.throwIfAborted(ctx);
        let platformPackage: PlatformPackageInfo | null = null;
        if (creationMode === 'short' || creationMode === 'script') {
            const preResearch = await readPreResearchData(this.app.vault.adapter, request.project);
            const platformWordCount = exportChapters.reduce((sum, chapter) => sum + countCjkChars(chapter.content), 0);
            platformPackage = buildPlatformPackage({
                mode: creationMode,
                project: request.project,
                preResearch,
                chapters: exportChapters,
                wordCount: platformWordCount,
            });
            if (platformPackage.hits.length > 0) {
                const hits = platformPackage.hits.map(hit => `${hit.term}×${hit.count}（${hit.category}）`).join('、');
                precheck = `${precheck ? `${precheck}
` : ''}⚠️ 平台敏感词预检：${hits}。建议导出前替换或确认上下文。`;
            }
        }
        // 商业化出版检查：按交付级别分级（草稿仅提示 / 成品阻断空单元 / 投稿全格式作者+字数）
        const publicationIssues = checkPublicationReadiness(buildPublicationFacts(
            exportChapters.map(chapter => ({ unit: chapter.chapter, title: chapter.title, content: chapter.content })),
            {
                mode: creationMode,
                title: request.project.split('/').pop() || request.project,
                author: request.author,
                unitLabel: unitLabel,
                includeChapterTitles: request.includeChapterTitles,
                format: request.format,
                level: request.publicationLevel,
                scope: writtenOnly ? 'written-only' : 'full',
                excludeEmptyUnits: writtenOnly,
            },
        ));
        const blockers = publicationIssues.filter(issue => issue.level === 'blocker');
        if (blockers.length > 0) {
            const hint = request.publicationLevel === 'finished' && blockers.some(issue => issue.code === 'empty-units')
                ? '\n可将「导出范围」改为「仅已写单元」后重试。'
                : '';
            throw new Error(`${formatPublicationReport(blockers) || '出版检查未通过'}${hint}`);
        }
        const publicationReport = formatPublicationReport(publicationIssues);
        if (publicationReport) {
            precheck = `${precheck ? `${precheck}\n` : ''}${publicationReport}`;
        }
        if (request.textPrecheck) {
            const textReport = checkManuscript(exportChapters.map(chapter => ({
                name: chapter.title ? chapter.chapter + ' ' + chapter.title : chapter.chapter,
                path: chapter.path,
                text: chapter.content,
            })));
            const textSummary = formatPrecheckSummary(textReport, 3);
            if (textSummary) {
                precheck = `${precheck ? `${precheck}\n` : ''}${textSummary}（在「🔎 文面体检」里可逐条跳转）`;
            }
        }
        if (precheck) new Notice(precheck, 8000);

        const bookTitle = request.project.split('/').pop() || request.project;
        const includeVolumeHeadings = creationMode === 'long' ? request.includeVolumeHeadings : false;
        const bookOptions: BookBuildOptions = {
            includeVolumeHeadings,
            includeChapterTitles: request.includeChapterTitles,
            unitLabel: unitLabel,
            metadata: {
                title: bookTitle,
                author: request.author || undefined,
                language: 'zh-CN',
                description: platformPackage?.synopsis || undefined,
                subject: platformPackage?.tags,
            },
        };

        const option = FORMAT_OPTIONS[request.format];
        const date = new Date().toISOString().slice(0, 10);
        const modeSuffix = creationMode === 'short' ? '短篇' : creationMode === 'script' ? '剧本' : '全稿';
        const filename = platformPackage
            ? `${platformPackage.platform.filenamePrefix}_${bookTitle}_${date}.${option.ext}`
            : `${request.project}-${modeSuffix}-${date}.${option.ext}`;

        let chapterCount = 0;
        let wordCount = 0;
        let emptyChapters = 0;
        let result;

        this.throwIfAborted(ctx);
        if (request.format === 'epub' || request.format === 'docx') {
            if (request.format === 'epub') {
                const cover = request.includeCover ? await loadProjectCover(this.app, request.project) : undefined;
                if (request.includeCover && !cover) {
                    showWarningNotice('未找到项目封面（封面/cover.png 等），已生成无封面 EPUB', { timeout: 4000 });
                }
                bookOptions.metadata.cover = cover;
            }
            const built = request.format === 'epub'
                ? buildEpub(exportChapters, bookOptions)
                : buildDocx(exportChapters, bookOptions);
            chapterCount = built.chapterCount;
            wordCount = built.wordCount;
            emptyChapters = built.emptyChapters;
            result = await exportBinaryFile(this.app, filename, built.data, { mime: option.mime, preferVault: true });
        } else {
            const compiled = compileManuscript(exportChapters, {
                format: request.format,
                includeVolumeHeadings,
                includeChapterTitles: request.includeChapterTitles,
                bookTitle,
                unitLabel: unitLabel,
            });
            chapterCount = compiled.chapterCount;
            wordCount = compiled.wordCount;
            emptyChapters = compiled.emptyChapters;
            const header = platformPackage && (request.format === 'text' || request.format === 'markdown')
                ? platformPackage.header
                : '';
            const content = request.format === 'text' && request.textBom
                ? `\uFEFF${header}${compiled.content}`
                : `${header}${compiled.content}`;
            result = await exportTextFile(this.app, filename, content, { mime: option.mime, preferVault: true });
        }

        this.throwIfAborted(ctx);
        if (!result.ok) return;

        const emptyNote = emptyChapters > 0 ? `，其中 ${emptyChapters} ${unitLabel}为空` : '';
        const skippedNote = skippedEmptyUnits > 0 ? `，已跳过 ${skippedEmptyUnits} 个空${unitLabel}` : '';
        showSuccessNotice(
            `已导出 ${chapterCount} ${unitLabel} / ${wordCount} 字${emptyNote}${skippedNote}${platformPackage ? `（${platformPackage.platform.name}）` : ''}`,
            { timeout: 6000 }
        );
        log.info('[ExportManuscript] 导出完成:', {
            project: request.project,
            format: request.format,
            chapters: chapterCount,
            words: wordCount,
            mode: result.mode,
        });
        // 执行登记表：导出结果可被 Agent 的 get_execution_status 读到
        getExecutionLedger().recordCompleted({
            commandId: 'novel-writer-export-manuscript',
            project: request.project,
            source: 'ui',
            label: `导出 ${request.format.toUpperCase()}`,
            detail: `${chapterCount} ${unitLabel} / ${wordCount} 字${emptyNote}`,
        });
        // 不只依赖调用方回调：命令面板/快捷工具直接 new 本弹窗时也必须标记导出完成，
        // 否则流程页永远显示「未导出」并诱导重复导出。
        markFlowExported(request.project);
        this.options.onExported?.();
        this.close();
    }

    private throwIfAborted(ctx?: JobRunContext): void {
        if (!ctx?.signal.aborted) return;
        const error = new Error('导出已取消');
        error.name = 'AbortError';
        throw error;
    }
}

/**
 * 列出长篇/短篇/剧本三库中的项目目录。
 *
 * 唯一实现在 `shared/project-catalog.ts`；这里保留原函数名供既有调用方使用。
 *
 * @param app - Obsidian 应用实例
 * @returns 项目 ID 数组
 */
export function listProjects(app: App): string[] {
    return listProjectIds(app);
}

/**
 * 列出项目正文文件（正文/第N卷/第N章_正文.md）
 *
 * @param app - Obsidian 应用实例
 * @param project - 项目（路径或对象）
 * @returns 结果数组
 */
export function listChapterFiles(app: App, project: string): TFile[] {
    const prefix = `${project}/03-大纲与章节/正文/`;
    return app.vault.getFiles().filter(
        (file) => file.path.startsWith(prefix) && /第\d+章[^/]*_正文\.md$/.test(file.name)
    );
}

/**
 * 读取并解析章节元数据 + 正文
 *
 * @param app - Obsidian 应用实例
 * @param project - 项目（路径或对象）
 * @returns 结果数组
 */
export async function collectChapters(app: App, project: string): Promise<ManuscriptChapter[]> {
    const files = listChapterFiles(app, project);
    const matched = files
        .map(file => ({ file, match: file.path.match(/\/正文\/(第\d+卷)\/(第(\d+)章)[^/]*_正文\.md$/) }))
        .filter((item): item is { file: TFile; match: RegExpMatchArray } => item.match !== null);
    const chapters: ManuscriptChapter[] = new Array(matched.length);

    // 400 章项目串行读盘会造成明显停顿；并发 6 批并在批次间让出主线程。
    for (let start = 0; start < matched.length; start += 6) {
        const batch = matched.slice(start, start + 6);
        await Promise.all(batch.map(async (item, offset) => {
            const { file, match } = item;
            const cache = app.metadataCache.getFileCache(file);
            const title = cache?.frontmatter?.['标题'];
            chapters[start + offset] = {
                volume: match[1],
                chapter: match[2],
                chapterNum: parseInt(match[3], 10),
                title: typeof title === 'string' ? title.trim() : '',
                content: await app.vault.read(file),
                path: file.path,
            };
        }));
        if (start % 30 === 0) await yieldToUI();
    }

    return chapters;
}
