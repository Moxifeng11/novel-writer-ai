import { App, Modal, Notice } from 'obsidian';
import { OperationConfirmModal } from './components/progress';
import { showErrorNotice, showSuccessNotice } from './components/notice-helpers';
import { appendSanitizedHtml } from '@/ui/rendering/safe-html';
import { KnowledgeBaseManager, BookBasicInfo } from '@/services/knowledge-base-manager';
import { DeconstructionScheduler } from '@/engine/deconstruction-scheduler';
import { VectorEnhancer } from '@/engine/vector-enhancer';
import { EmbeddingProviderFactory } from '@/engine/embedding/provider-factory';
import { KnowledgeToFingerprintConverter } from '@/engine/knowledge-to-fingerprint-converter';
import { StyleFingerprintLibrary } from '@/engine/style-fingerprint-library';
import {
    kbBookStyleFingerprintFile,
    kbBookRhythmAnalysisFile,
    kbBookWritingTechniquesFile,
    kbBookStructureBreakdownFile,
    kbBookCharacterExtractionFile,
    kbBookForeshadowDBFile,
    kbBookCommercialAnalysisFile,
    kbBookReadabilityAnalysisFile,
    kbBookDir,
} from '@/shared/paths';
import { ALL_BREAKDOWN_DIMENSIONS, type BreakdownDimension } from '@/shared/deconstruction-settings';
import { BookDetailRenderer } from './views/book-detail-renderer';
import type {
    StyleData as BookStyleData,
    TechniqueData as BookTechniqueData,
    StructureData as BookStructureData,
    CharacterKnowledgeData as BookCharacterData,
    ForeshadowData as BookForeshadowData,
} from './views/knowledge-base-view';
import { donutChart } from './svg-charts';
import { RefillModal } from './refill-modal';
import { createLogger } from '@/shared/logger';
import { t } from '@/i18n';
import { formatWordCount as formatWordCountText } from './views/kb-format';
import { openKnowledgeFolder } from './knowledge-folder-navigation';
import type NovelWriterPlugin from '@/main';


const log = createLogger('KnowledgeDetailModal');
type TabKey = 'overview' | BreakdownDimension;

/** Tab 名随语言变化，必须渲染时取（模块级常量会在加载时冻结语言） */
function tabLabels(): Record<TabKey, string> {
    const labels: Record<TabKey, string> = {
        overview: t('knowledgebase.dim.overview'),
        style: t('knowledgebase.dim.style'),
        rhythm: t('knowledgebase.dim.rhythm'),
        technique: t('knowledgebase.dim.technique'),
        structure: t('knowledgebase.dim.structure'),
        character: t('knowledgebase.dim.character'),
        foreshadow: t('knowledgebase.dim.foreshadow'),
        commercial: t('knowledgebase.dim.commercial'),
        readability: t('knowledgebase.dim.readability'),
    };
    return labels;
}

/** 每个维度环图颜色；键控避免新增维度时取到 undefined */
const DIMENSION_COLORS: Record<BreakdownDimension, string> = {
    'style': '#7c3aed',
    rhythm: '#ec4899',
    technique: '#f59e0b',
    structure: '#10b981',
    character: '#3b82f6',
    foreshadow: '#ef4444',
    commercial: '#8b5cf6',
    readability: '#06b6d4',
};

interface StyleData {
    avgSentenceLength?: number;
    avgParagraphLength?: number;
    dialogueRatio?: number;
    descriptionRatio?: number;
    features?: Record<string, string>;
    description?: string;
}

interface RhythmData {
    emotionCurve?: Array<{ label: string; emotion: number; density: number; overall: number }>;
    coolPoints?: Array<{ x: number; y: number; label: string; category: string }>;
    plotStages?: Array<{ name: string; start: number; end: number }>;
    structureMatches?: Array<{ label: string; value: number }>;
    keyEmotionPoints?: Array<{ position: string; description: string }>;
}

interface TechniqueData {
    categories?: Record<string, number>;
    techniques?: Array<{ name: string; category: string; examples: string[] }>;
    top10?: Array<{ name: string; count: number }>;
}

interface StructureData {
    timeline?: Array<{ position: number; label: string; description: string; type: string }>;
    threeLines?: { main: number; sub: number; romance: number };
    rhythmUnits?: Array<{ level: string; name: string; children?: string[] }>;
    structureType?: string;
    structureDescription?: string;
}

interface CharacterKnowledgeData {
    mainCharacters?: Array<{ name: string; role: string; tags: string[]; growth?: string }>;
    relationships?: Array<{ from: string; to: string; type: string }>;
    allCharacters?: Array<{ name: string; role: string; tags: string[] }>;
}

interface ForeshadowData {
    items?: Array<{
        id: string;
        name: string;
        category: string;
        firstAppearance: string;
        echoes: string[];
        resolved: boolean;
        resolution?: string;
        importance?: number;
    }>;
    timeline?: Array<{ position: number; label: string; type: string; level?: number }>;
    stats?: { resolved: number; unresolved: number };
    pairs?: Array<{
        id: string;
        setupForeshadowName: string;
        payoffForeshadowName?: string;
        pairType: string;
        confidence: number;
        qualityScore?: number;
        matchDimensions?: {
            entityMatch: number;
            semanticMatch: number;
            temporalMatch: number;
            typeMatch: number;
        };
    }>;
    resolutionQualityStats?: {
        avgQuality: number;
        qualityDistribution: { excellent: number; good: number; fair: number; poor: number };
        lowQualityCount: number;
    };
    networkAnalysis?: {
        mainlineCount?: number;
        sidelineCount?: number;
        rhythmBalance?: {
            balanceScore: number;
            isBalanced: boolean;
        };
        densityByChapter?: Array<{
            chapter: number;
            setupCount: number;
            payoffCount: number;
            totalCount: number;
        }>;
    };
    unresolvedTracker?: {
        totalUnresolved: number;
        byImportance?: Array<{
            id: string;
            name: string;
            type: string;
            importance: number;
            plantedChapter: number;
            urgency: string;
            isForgotten?: boolean;
        }>;
        forgottenForeshadows?: Array<{
            name: string;
            plantedChapter: number;
            chaptersSincePlanted: number;
        }>;
        recallSuggestions?: Array<{
            chapter: number;
            foreshadows: string[];
            reason: string;
        }>;
    };
}

/**
 * KnowledgeDetailModal 类。
 */
export class KnowledgeDetailModal extends Modal {
    private bookId: string;
    private knowledgeManager: KnowledgeBaseManager;
    private deconstructionScheduler?: DeconstructionScheduler;
    private baseDir?: string;
    /** M3-4：构造注入的插件实例（替代私有 app.plugins） */
    private plugin?: NovelWriterPlugin;
    private onDeleted?: () => void;
    private bookInfo: BookBasicInfo | null = null;
    private activeTab: TabKey = 'overview';
    private expandedItems: Record<string, boolean> = {};
    private foreshadowFilter = 'all';

    private styleData: StyleData | null = null;
    private rhythmData: RhythmData | null = null;
    private techniqueData: TechniqueData | null = null;
    private structureData: StructureData | null = null;
    private characterData: CharacterKnowledgeData | null = null;
    private foreshadowData: ForeshadowData | null = null;
    private commercialData: Record<string, unknown> | null = null;
    private readabilityData: Record<string, unknown> | null = null;
    private detailRenderer: BookDetailRenderer | null = null;

    constructor(
        app: App,
        bookId: string,
        knowledgeManager: KnowledgeBaseManager,
        options?: {
            baseDir?: string;
            deconstructionScheduler?: DeconstructionScheduler;
            /** M3-4：由调用方注入插件实例，禁止再走私有 app.plugins */
            plugin?: NovelWriterPlugin;
            /** 删除成功后的回调（设置页需要重拉书籍列表） */
            onDeleted?: () => void;
        }
    ) {
        super(app);
        this.bookId = bookId;
        this.knowledgeManager = knowledgeManager;
        this.deconstructionScheduler = options?.deconstructionScheduler;
        this.baseDir = options?.baseDir;
        this.plugin = options?.plugin;
        this.onDeleted = options?.onDeleted;
    }

    /**
     * onOpen 方法。
     */
    async onOpen() {
        this.modalEl.addClass('nw-scope');
        await this.loadData();
        this.render();
    }

    /**
     * onClose 方法。
     */
    onClose() {
        this.contentEl.empty();
    }

    private async loadData(): Promise<void> {
        this.bookInfo = (await this.knowledgeManager.getBook(this.bookId)) ?? null;
        if (!this.bookInfo) return;

        // 风格指纹文件是 Markdown frontmatter 格式（---\n<JSON>\n---\n\n正文），
        // 直接 JSON.parse 必失败并被吞成 {}，风格维度永远显示空。
        // 与其余维度统一走 loadMarkdownFrontmatter。
        this.styleData = await this.loadMarkdownFrontmatter(
            kbBookStyleFingerprintFile(this.bookInfo.name, this.baseDir)
        );

        this.rhythmData = await this.loadMarkdownFrontmatter(
            kbBookRhythmAnalysisFile(this.bookInfo.name, this.baseDir)
        );

        this.techniqueData = await this.loadMarkdownFrontmatter(
            kbBookWritingTechniquesFile(this.bookInfo.name, this.baseDir)
        );

        this.structureData = await this.loadMarkdownFrontmatter(
            kbBookStructureBreakdownFile(this.bookInfo.name, this.baseDir)
        );

        this.characterData = await this.loadMarkdownFrontmatter(
            kbBookCharacterExtractionFile(this.bookInfo.name, this.baseDir)
        );

        this.foreshadowData = await this.loadMarkdownFrontmatter(
            kbBookForeshadowDBFile(this.bookInfo.name, this.baseDir)
        );

        this.commercialData = await this.loadMarkdownFrontmatter(
            kbBookCommercialAnalysisFile(this.bookInfo.name, this.baseDir)
        );

        this.readabilityData = await this.loadMarkdownFrontmatter(
            kbBookReadabilityAnalysisFile(this.bookInfo.name, this.baseDir)
        );
    }

    private async loadMarkdownFrontmatter(path: string): Promise<Record<string, unknown> | null> {
        const fs = (this.app.vault.adapter as { exists(p: string): Promise<boolean>; read(p: string): Promise<string> });
        try {
            if (!(await fs.exists(path))) return null;
            const content = await fs.read(path);
            const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
            if (!match) return null;
            try {
                return JSON.parse(match[1]);
            } catch (e) {
                log.warn(`[KnowledgeDetailModal] Failed to parse frontmatter JSON: ${path}`, e);
                return null;
            }
        } catch (e) {
            log.warn(`[KnowledgeDetailModal] Failed to load frontmatter: ${path}`, e);
            return null;
        }
    }

    private render(): void {
        const { contentEl } = this;
        contentEl.empty();

        const wrapper = contentEl.parentElement as HTMLElement;
        if (wrapper) {
            wrapper.addClass('nw-modal-lg');
        }
        contentEl.addClass('nw-modal-content-88');

        if (!this.bookInfo) {
            contentEl.createDiv({ text: t('knowledgeDetail.missing'), cls: 'nw-kd-missing' });
            return;
        }

        this.renderHeader(contentEl);
        this.renderTabs(contentEl);
        this.renderTabContent(contentEl);
    }

    private getPlugin(): NovelWriterPlugin | null {
        // M3-4：app.plugins 是私有 API，审核风险；只使用构造注入的实例
        return this.plugin ?? null;
    }

    private isReferenceBook(): boolean {
        const plugin = this.getPlugin();
        if (!plugin || !Array.isArray(plugin.referenceBookIds)) return false;
        return plugin.referenceBookIds.includes(this.bookId);
    }

    private toggleReferenceBook(): void {
        const plugin = this.getPlugin();
        if (!plugin) return;

        const bookName = this.bookInfo?.name || t('knowledgeDetail.unknownBook');
        const isRef = this.isReferenceBook();

        if (!Array.isArray(plugin.referenceBookIds)) {
            plugin.referenceBookIds = [];
        }

        if (isRef) {
            plugin.referenceBookIds = plugin.referenceBookIds.filter((id: string) => id !== this.bookId);
            showSuccessNotice(t('knowledgeDetail.ref.removed', { book: bookName }));
        } else {
            if (!plugin.referenceBookIds.includes(this.bookId)) {
                plugin.referenceBookIds.push(this.bookId);
            }
            showSuccessNotice(t('knowledgeDetail.ref.added', { book: bookName }));
        }

        // 只改内存镜像的话重启就回退：必须同时写 settings 并落盘
        plugin.settings.referenceBookIds = [...plugin.referenceBookIds];
        void plugin.saveSettings().catch((e: unknown) => {
            showErrorNotice(e instanceof Error ? e.message : String(e), { title: t('knowledgeDetail.ref.saveFailed'), timeout: 6000 });
        });

        this.render();
    }

    private async onConvertToFingerprint(buttonEl: HTMLButtonElement): Promise<void> {
        try {
            if (!this.bookInfo) {
                new Notice(t('knowledgeDetail.fp.noBook'));
                return;
            }

            const stylePath = kbBookStyleFingerprintFile(this.bookInfo.name, this.baseDir);
            const adapter = this.app.vault.adapter as { exists(p: string): Promise<boolean> };
            const exists = await adapter.exists(stylePath);
            if (!exists) {
                new Notice(t('knowledgeDetail.fp.noStyle'));
                return;
            }

            const converter = new KnowledgeToFingerprintConverter(this.app);
            const fingerprint = await converter.convert(this.bookId, this.bookInfo.name, this.baseDir);

            const plugin = this.getPlugin();
            // settings 上没有 activeProject 字段；唯一真源是 getActiveProject()（活动文件 / 工作台上下文）
            const activeProject = plugin?.getActiveProject();
            if (!activeProject) {
                new Notice(t('knowledgeDetail.fp.noProject'));
                return;
            }

            const library = StyleFingerprintLibrary.get(this.app, activeProject);
            await library.addFromKnowledge(fingerprint);

            showSuccessNotice(t('knowledgeDetail.fp.done', { book: this.bookInfo.name }));
            buttonEl.setText(t('knowledgeDetail.fp.doneLabel'));
            buttonEl.disabled = true;
        } catch (e) {
            log.error('[KnowledgeDetailModal] 转换指纹失败:', e);
            showErrorNotice(e instanceof Error ? e.message : String(e), { title: t('knowledgeDetail.fp.failed') });
        }
    }


    private renderHeader(container: HTMLElement): void {
        const header = container.createDiv({ cls: 'nw-kd-header' });
        
        const titleWrap = header.createDiv({ cls: 'nw-kd-header-main' });
        titleWrap.createEl('h3', { text: `📚 ${this.bookInfo!.name}`, cls: 'nw-kd-title' });

        const isRef = this.isReferenceBook();
        const refBtn = titleWrap.createEl('button', {
            text: isRef ? t('knowledgeDetail.ref.remove') : t('knowledgeDetail.ref.add'),
            attr: { type: 'button' },
            cls: `nw-kd-ref-btn${isRef ? ' nw-kd-ref-btn--on' : ''}`,
        });
        refBtn.addEventListener('click', () => this.toggleReferenceBook());

        const closeBtn = header.createEl('button', {
            text: '✕',
            attr: { type: 'button' },
            cls: 'nw-kd-close-btn',
        });
        closeBtn.addEventListener('click', () => this.close());
    }

    private renderTabs(container: HTMLElement): void {
        const tabsContainer = container.createDiv({
            cls: 'nw-kd-tabs'
        });

        const tabKeys: TabKey[] = ['overview', ...ALL_BREAKDOWN_DIMENSIONS];
        for (const key of tabKeys) {
            const tab = tabsContainer.createEl('button', {
                text: tabLabels()[key],
                attr: { type: 'button' },
                cls: `nw-kd-tab${this.activeTab === key ? ' nw-kd-tab--active' : ''}`,
            });
            tab.addEventListener('click', () => {
                this.activeTab = key;
                this.render();
            });
        }
    }

    /** 复用知识库主视图的 8 维渲染器，避免详情弹窗与主视图字段契约漂移 */
    private getDetailRenderer(): BookDetailRenderer {
        if (this.detailRenderer) return this.detailRenderer;
        const dimensionLabels = Object.fromEntries(
            ALL_BREAKDOWN_DIMENSIONS.map(dim => [dim, tabLabels()[dim]]),
        ) as Record<BreakdownDimension, string>;
        this.detailRenderer = new BookDetailRenderer({
            app: this.app,
            getKb: () => this.knowledgeManager.getKnowledgeBase(),
            getKbManager: () => this.knowledgeManager,
            getStyleData: () => this.styleData as unknown as BookStyleData | null,
            getRhythmData: () => this.rhythmData,
            getTechniqueData: () => this.techniqueData as unknown as BookTechniqueData | null,
            getStructureData: () => this.structureData as unknown as BookStructureData | null,
            getCharacterData: () => this.characterData as unknown as BookCharacterData | null,
            getForeshadowData: () => this.foreshadowData as unknown as BookForeshadowData | null,
            getCommercialData: () => this.commercialData,
            getReadabilityData: () => this.readabilityData,
            getCurrentBook: () => this.bookInfo ?? undefined,
            formatWordCount: (count) => this.formatWordCount(count ?? 0),
            formatDateTime: (ts) => this.formatDateTime(ts),
            formatDuration: () => '',
            getChannelLabel: (channel) => channel,
            getStatusLabel: (status) => this.getStatusText(status),
            getDeconstructionScheduler: () => this.deconstructionScheduler ?? null,
            getExpandedItems: () => this.expandedItems,
            getForeshadowFilter: () => this.foreshadowFilter,
            setForeshadowFilter: (value) => { this.foreshadowFilter = value; },
            getDimensionLabels: () => dimensionLabels,
            onClassifyBook: async () => undefined,
            onEditBook: () => undefined,
            onApplyGenreRecommendation: async () => undefined,
            onAddCustomTag: async () => undefined,
            onDeleteCustomTag: async () => undefined,
            onRequestReRender: () => this.render(),
        });
        return this.detailRenderer;
    }

    private renderTabContent(container: HTMLElement): void {
        if (this.activeTab !== 'overview') {
            const failure = this.bookInfo?.failedDimensions?.find(item => item.dimension === this.activeTab);
            if (failure) {
                container.createDiv({
                    cls: 'nw-kd-stale-banner',
                    text: t('knowledgeDetail.stale.failedDimension', {
                        dimension: tabLabels()[this.activeTab],
                        reason: failure.error,
                    }),
                });
            }
        }
        switch (this.activeTab) {
            case 'overview':
                this.renderOverviewTab(container);
                break;
            case 'style':
                this.getDetailRenderer().renderBookStyleTab(container);
                break;
            case 'rhythm':
                this.getDetailRenderer().renderBookRhythmTab(container);
                break;
            case 'technique':
                this.getDetailRenderer().renderBookTechniqueTab(container);
                break;
            case 'structure':
                this.getDetailRenderer().renderBookStructureTab(container);
                break;
            case 'character':
                this.getDetailRenderer().renderBookCharacterTab(container);
                break;
            case 'foreshadow':
                this.getDetailRenderer().renderBookForeshadowTab(container);
                break;
            case 'commercial':
                this.getDetailRenderer().renderBookCommercialTab(container);
                break;
            case 'readability':
                this.getDetailRenderer().renderBookReadabilityTab(container);
                break;
        }
    }

    // ============== Tab 1: 概览 ==============
    private renderOverviewTab(container: HTMLElement): void {
        const book = this.bookInfo!;

        const infoCard = container.createDiv({
            cls: 'nw-kd-info-card'
        });
        infoCard.createDiv({ text: t('knowledgeDetail.info.title'), cls: 'nw-kd-section-title' });

        const grid = infoCard.createDiv({ cls: 'nw-kd-info-grid' });
        this.renderInfoRow(grid, t('knowledgeDetail.info.bookName'), book.name);
        this.renderInfoRow(grid, t('knowledgeDetail.info.author'), book.author || t('knowledgeDetail.common.unknown'));
        this.renderInfoRow(grid, t('knowledgeDetail.info.themeTags'), book.themeTags.length ? book.themeTags.join(t('knowledgeDetail.common.listSep')) : t('knowledgeDetail.common.none'));
        this.renderInfoRow(grid, t('knowledgeDetail.info.wordCount'), book.wordCount ? this.formatWordCount(book.wordCount) : t('knowledgeDetail.common.unknown'));
        this.renderInfoRow(grid, t('knowledgeDetail.info.updatedAt'), this.formatDateTime(book.updatedAt));
        this.renderInfoRow(grid, t('knowledgeDetail.info.breakdownStatus'), this.getStatusText(book.breakdownStatus));
        this.renderInfoRow(grid, t('knowledgeDetail.info.vectorStatus'), this.getVectorStatusText(book.vectorStatus, book.vectorError));

        if (book.failedDimensions?.length || book.breakdownError) {
            const failedNames = (book.failedDimensions ?? [])
                .map(item => tabLabels()[item.dimension])
                .join(t('knowledgeDetail.common.listSep'));
            container.createDiv({
                cls: 'nw-kd-stale-banner',
                text: book.failedDimensions?.length
                    ? t('knowledgeDetail.stale.failedList', { dimensions: failedNames })
                    : t('knowledgeDetail.stale.failedUnknown'),
            });
        }

        const chartSection = container.createDiv({ cls: 'nw-kd-section' });
        chartSection.createDiv({ text: t('knowledgeDetail.info.completeness'), cls: 'nw-kd-section-title' });

        // 环图分母用本次实际请求的维度；旧数据没有该字段才回退 8 维
        const requested = book.breakdownDimensions?.length ? book.breakdownDimensions : ALL_BREAKDOWN_DIMENSIONS;
        const donutData = requested.map(dim => ({
            label: tabLabels()[dim],
            value: this.getDimensionProgress(dim),
            color: DIMENSION_COLORS[dim],
        }));

        const donutCard = chartSection.createDiv({
            cls: 'nw-kd-card'
        });
        appendSanitizedHtml(donutCard, donutChart(donutData, { size: 300 }));

        const actionsSection = container.createDiv({ cls: 'nw-kd-section' });
        actionsSection.createDiv({ text: t('knowledgeDetail.actions.title'), cls: 'nw-kd-section-title' });

        const btnRow = actionsSection.createDiv({ cls: 'nw-kd-actions' });

        const reanalyzeBtn = btnRow.createEl('button', {
            text: t('knowledgeDetail.actions.rerun'),
            attr: { type: 'button' },
            cls: 'nw-kd-btn',
        });
        reanalyzeBtn.addEventListener('click', () => {
            if (!this.ensureScheduler()) return;
            new RefillModal(this.app, {
                    type: 'knowledge',
                    bookId: this.bookId,
                    bookName: this.bookInfo?.name || '',
                    knowledgeBaseManager: this.knowledgeManager,
                    deconstructionScheduler: this.deconstructionScheduler!,
                }).open();
        });

        const convertFingerprintBtn = btnRow.createEl('button', {
            text: t('knowledgeDetail.actions.toFingerprint'),
            attr: { type: 'button' },
            cls: 'nw-kd-btn',
        });
        convertFingerprintBtn.addEventListener('click', () => { void this.onConvertToFingerprint(convertFingerprintBtn); });

        // A5: 向量化失败时给出唯一可恢复入口，复用 revectorizeBook，不必重新拆解
        if (book.vectorStatus === 'failed') {
            const retryVectorBtn = btnRow.createEl('button', {
                text: t('knowledgeDetail.actions.retryVector'),
                attr: { type: 'button', title: book.vectorError || t('knowledgeDetail.actions.retryVectorTip') },
                cls: 'nw-kd-btn',
            });
            retryVectorBtn.addEventListener('click', () => { void (async () => {
                const scheduler = this.ensureScheduler();
                if (!scheduler) return;
                retryVectorBtn.disabled = true;
                retryVectorBtn.textContent = t('knowledgeDetail.actions.vectorizing');
                try {
                    await scheduler.revectorizeBook(book.id, book.name);
                    showSuccessNotice(t('knowledgeDetail.actions.revectorDone', { book: book.name }));
                    this.bookInfo = (await this.knowledgeManager.getBook(this.bookId)) ?? this.bookInfo;
                    this.render();
                } catch (e) {
                    const message = e instanceof Error ? e.message : String(e);
                    showErrorNotice(message, { title: t('knowledgeDetail.actions.revectorFailed', { book: book.name }), timeout: 8000 });
                    retryVectorBtn.disabled = false;
                    retryVectorBtn.textContent = t('knowledgeDetail.actions.retryVector');
                }
            })(); });
        }

        const openFolderBtn = btnRow.createEl('button', {
            text: t('knowledgeDetail.actions.openFolder'),
            attr: { type: 'button' },
            cls: 'nw-kd-btn',
        });
        openFolderBtn.addEventListener('click', () => {
            const dir = kbBookDir(book.name, this.baseDir);
            const file = this.app.vault.getAbstractFileByPath(dir);
            if (file) void openKnowledgeFolder(this.app, dir);
        });

        const deleteBtn = btnRow.createEl('button', {
            text: t('knowledgeDetail.actions.delete'),
            attr: { type: 'button' },
            cls: 'nw-kd-btn nw-kd-btn--danger',
        });
        deleteBtn.addEventListener('click', () => { void (async () => {
            const confirmed = await OperationConfirmModal.confirm(this.app, {
                title: t('knowledgeDetail.delete.title'),
                description: t('knowledgeDetail.delete.desc', { book: book.name }),
                warning: t('knowledgebase.common.irreversible'),
                confirmText: t('knowledgebase.common.confirmDelete'),
                cancelText: t('knowledgebase.common.cancel'),
            });
            if (!confirmed) return;
            try {
                // 先取消在途拆解，避免任务结束后把已删除的书目录/向量重新写回来
                await this.deconstructionScheduler?.cancelByBook(this.bookId);
                await this.knowledgeManager.deleteBook(this.bookId);
                showSuccessNotice(t('knowledgeDetail.delete.done'));
                this.onDeleted?.();
                this.close();
            } catch (e) {
                log.error('[KnowledgeDetailModal] 删除书籍失败:', e);
                showErrorNotice(e instanceof Error ? e.message : String(e), { title: t('knowledgeDetail.delete.failed') });
            }
        })(); });

        const descSection = container.createDiv({
            cls: 'nw-kd-synopsis'
        });
        descSection.textContent = book.synopsis || t('knowledgeDetail.overview.noSynopsis');
    }

    private getDimensionData(dim: BreakdownDimension): unknown {
        const byDim: Record<BreakdownDimension, unknown> = {
            style: this.styleData,
            rhythm: this.rhythmData,
            technique: this.techniqueData,
            structure: this.structureData,
            character: this.characterData,
            foreshadow: this.foreshadowData,
            commercial: this.commercialData,
            readability: this.readabilityData,
        };
        return byDim[dim];
    }

    private getDimensionProgress(dim: BreakdownDimension): number {
        const book = this.bookInfo;
        // 本次拆解明确失败的维度不得因旧报告存在而显示 100%
        if (book?.failedDimensions?.some(item => item.dimension === dim)) return 0;
        const data = this.getDimensionData(dim);
        // 空对象不能算「已完成」：解析失败时会得到 {}，旧实现会报 100% 与空数据矛盾
        return data && typeof data === 'object' && Object.keys(data).length > 0 ? 100 : 0;
    }

    private renderInfoRow(container: HTMLElement, label: string, value: string): void {
        const row = container.createDiv({ cls: 'nw-kd-info-row' });
        row.createSpan({ text: `${label}:`, cls: 'nw-kd-info-label' });
        row.createSpan({ text: value, cls: 'nw-kd-info-value' });
    }

    private formatWordCount(count: number): string {
        return formatWordCountText(count);
    }

    private formatDateTime(timestamp: number): string {
        const date = new Date(timestamp);
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, '0');
        const d = String(date.getDate()).padStart(2, '0');
        const h = String(date.getHours()).padStart(2, '0');
        const min = String(date.getMinutes()).padStart(2, '0');
        return `${y}-${m}-${d} ${h}:${min}`;
    }

    private getStatusText(status: string): string {
        const map: Record<string, string> = {
            pending: t('knowledgeDetail.status.pending'),
            processing: t('knowledgeDetail.status.processing'),
            completed: t('knowledgeDetail.status.completed'),
            failed: t('knowledgeDetail.status.failed'),
        };
        return map[status] || status;
    }

    /** A5: 向量状态与拆解状态分开显示，失败原因直接挂在值里 */
    private getVectorStatusText(status?: string, error?: string): string {
        if (status === 'failed') return `${t('knowledgeDetail.vector.failed')}${error ? t('knowledgeDetail.vector.failedDetail', { error }) : ''}`;
        if (status === 'done') return t('knowledgeDetail.vector.done');
        if (status === 'pending') return t('knowledgeDetail.vector.pending');
        return t('knowledgeDetail.vector.none');
    }

    /** 详情页与「重新拆解」共用同一个调度器实例；缺依赖时提示并返回 null */
    private ensureScheduler(): DeconstructionScheduler | null {
        if (this.deconstructionScheduler) return this.deconstructionScheduler;
        try {
            const plugin = this.plugin;
            if (!plugin) {
                new Notice(t('knowledgeDetail.empty.noScheduler'));
                return null;
            }
            const embeddingProvider = EmbeddingProviderFactory.fromSettings(plugin.settings);
            const vectorEnhancer = new VectorEnhancer(embeddingProvider);
            this.deconstructionScheduler = new DeconstructionScheduler(
                this.app,
                this.knowledgeManager,
                undefined,
                undefined,
                vectorEnhancer,
                () => plugin.settings || {}
            );
            return this.deconstructionScheduler;
        } catch (e) {
            log.warn('[KnowledgeDetailModal] 创建 deconstructionScheduler 失败:', e);
            new Notice(t('knowledgeDetail.empty.noScheduler'));
            return null;
        }
    }
}
