/**
 * co-writing-view.ts — 句级协同写作视图 (v5.0)
 *
 * 交互闭环：Tab 生成建议 → 接受/编辑 → AI 验证 → 完成度调整方向。
 * （本文件为运行时恢复重建版，逻辑与上一个可用构建一致）
 */

import { ItemView, WorkspaceLeaf, Notice, MarkdownRenderer, TFile } from 'obsidian';
import { t, hasMessage } from '@/i18n';
import { isDirtySaveState, saveStateLabel, type SaveState } from './co-writing/save-state';
import { SUBDIR_STEP_ROOT, pjBodyFile } from '@/shared/paths';
import { getChaptersForProject, getProjectMeta } from '@/ui/project-utils';
import { readMergedVolumeOutline, progressHandle } from '@/utils/helpers';
import { revealLeafCompat } from '@/shared/workspace-reveal';
import { volumeNumber } from '@/shared/chapter-target';
import { CHAPTER_FILE_TYPES, findBodyFileV4 } from '@/engine/chapter-utils';

import NovelWriterPlugin from '@/main';
import { CoWriterEngine, resolveCoWriteLocalModel } from '@/engine/co-writer-engine';
import type { ChapterBriefInput } from '@/engine/chapter-brief';
import { CoWriteFacade } from './services/co-write-facade';
import type { BookBasicInfo } from '@/services/knowledge-base-manager';
import '@/shared/webnovel-knowledge-base';
import { EndingTractionEngine } from '@/engine/ending-traction-engine';
import './components/emotion-curve-view';
import { renderAIDetectionReport } from './components/ai-detection-report';
import { showErrorNotice, showSuccessNotice, showWarningNotice } from './components/notice-helpers';
import { ChapterSettlementModal } from './chapter-settlement-modal';

import { SuggestionEditModal } from './cowrite/suggestion-edit-modal';
import { IterateInstructionModal } from './cowrite/iterate-instruction-modal';
import { HistoryModal } from './cowrite/history-modal';
import { openProjectMemoryManager } from './services/memory-manager-host';
import { RefillModal } from './refill-modal';
import { OutlineExpandModal } from './outline-expand-modal';
import { LiveAnalysisController } from './cowrite/live-analysis-controller';
import type { PlotEvalGateState } from '@/shared/plot-eval-throttle';
import { captureScrollSnapshot, resolveRestoredScrollTop } from '@/shared/preview-scroll';
import { AdaptiveDebounceManager } from '@/shared/adaptive-debounce-manager';
import { AUTOSAVE_DELAY_MS } from '@/shared/interaction-timing';
import { onNodeDoc, resolveNodeDoc } from '@/shared/dom-window';
import { getCustomFontFamilies } from '@/services/font-manager';
import { FontManagerModal } from './font-manager-modal';
import { renderModelQuickSwitcher, type ModelQuickSwitcherHandle } from './model-quick-switcher';
import { SuggestionHistoryStore } from './cowrite/suggestion-history-store';
import { BodySaveController, type BodySaveFailure, type BodySaveOutcome } from './cowrite/body-save-controller';
import { parseQualityReport, type QualityIssue } from './co-writing/quality-report';
import {
    buildQualityFixPrompt,
    locateQualityTarget,
    resolveQualityFixApplication,
} from './co-writing/quality-fix';
import {
    clearStreamingPreview,
    ensureStreamingPreview,
    renderAssociationCards,
    renderAssociationLoading,
    renderStreamingSuggestionCard,
    renderSuggestionCards,
    renderValidationResult,
    updateStreamingPreview,
    type SuggestionCardActions,
} from './co-writing/suggestion-cards';
import {
    renderEmptySuggestionMessage,
    renderValidationLoadingMessage,
    showKnowledgeInjectionNotice as showKnowledgeNotice,
} from './co-writing/suggest-feedback';
import { renderSuggestionLoading } from './co-writing/suggestion-loading';
import {
    hideQualityPopup,
    scrollToTextInEditor,
    showQualityContextMenu,
    showQualityPopup,
} from './co-writing/quality-popup';
import { resolveInsertRange, type PendingRewriteRange } from './cowrite/insert-range';
import { BodyWriter } from '@/engine/body-writer';
import {
    DEFAULT_BODY_FORMAT,
    INDENT_TWO_FULL_WIDTH,
    type BodyFormatContract,
} from '@/shared/body-format';
import {
    describeContractShort,
    formatNovelManuscript,
    type TextEdit,
} from '@/shared/novel-format';
import { applyNwScope } from '@/utils/helpers';
import {
    associationToSuggestion,
    emptyMetrics
} from './cowrite/cowrite-mappers';
import { NovelAnalysisModal } from './novel-analysis-modal';
import { BatchImportModal } from './batch-import-modal';
import { KnowledgeMonitorModal } from './knowledge-monitor-modal';
import { SceneOutlineController } from './full-writer/scene-outline-controller';
import { QualityLoopModal } from './quality-loop-modal';
import { readChapterProductionState } from '@/services/chapter-production-state-service';
import { CorpusStore } from '@/services/corpus-store';
import { buildCorpusQueryText, retrieveCorpus } from '@/engine/corpus/corpus-retriever';
import { CHAPTER_STAGE_I18N_KEY, type ChapterProductionState } from '@/shared/chapter-production-state';
import { UnifiedEntityManagerModal } from './unified-entity-manager-modal';
import { SuggestionRecord, EditValidation, PlotCompletionMetrics, SentenceEditRecord } from '@/shared/types';
import './monitor-panel-b';
import { AssociationSuggestion } from '@/shared/co-writer-types';
import { ProgressEmitter, type ProgressState } from '@/shared/progress-emitter';
import { StepListComponent } from './components/progress/step-list';
import { TimeEstimator } from '@/shared/time-estimator';
import { createLogger } from '@/shared/logger';
import { getAssetStatus, getCompletenessIcon, renderAssetStatusBar } from '@/ui/co-writing/asset-status';
import '@/ui/co-writing/friendly-error';
import {
    buildBodyDir,
    buildStepFilePath,
    buildStepResultDirs,
    ensureVaultFolder,
    extractChapterTitleFromInfoPlan,
    extractChapterTitleFromOutline,
    isSameChapterIdentity,
} from '@/ui/co-writing/chapter-context';
import { renderGhostSuggestion, resolveGhostTrigger } from '@/ui/co-writing/ghost-association';
import { canColdStart, renderBriefPanel, updateStartButtonState } from '@/ui/co-writing/brief-panel';
import { computeWordGoalProgress, renderStatusBar, updateSaveStateDisplay } from '@/ui/co-writing/dashboard-status';
import {
    adjustReferenceWeight,
    setPrimaryReference,
    toggleReferenceBook,
    type KbReferenceHost,
} from '@/ui/co-writing/kb-reference-config';
import { isImeComposingEvent, resolveEditorShortcut } from '@/ui/co-writing/editor-shortcuts';
import {
  DEFAULT_FIND_OPTIONS,
  findMatches,
  nextMatchIndex,
  renderFindBar,
  replaceAll,
  replaceOne,
  type FindBarHandles,
  type FindMatch,
  type FindOptions,
} from '@/ui/co-writing/find-replace';
import { parseChapterNumber, renderChapterNav, type NavChapter } from '@/ui/co-writing/chapter-nav';
import { describeWordGoalSource, resolveChapterWordGoal, type ChapterWordGoal } from '@/ui/co-writing/word-goal';
import { canUndoRedo, ChapterHistoryStore, pushHistory, redoHistory, undoHistory } from '@/shared/edit-history';
import { applyEditorMetrics, formatCursorInfo, normalizeFontSize, normalizeLineHeight } from '@/ui/co-writing/editor-display';
import { copyEditorBoxStyles, renderHighlightDom, syncHighlightScroll } from '@/ui/co-writing/markdown-highlight';
import { renderEditorAux, syncHistoryButtons, syncToggleButton, type EditorAuxHandles } from '@/ui/co-writing/editor-aux';
import { diffLines } from '@/ui/co-writing/text-diff';
import { addChapterEventNode } from '@/ui/planning/canvas-link';
import { applyQualityHighlights } from '@/ui/co-writing/quality-highlight';
import {
    createScoreCard as createScoreCardFn,
    renderMetricBar as renderMetricBarFn,
    renderMetrics as renderMetricsFn,
    renderMetricsInto as renderMetricsIntoFn,
    type MetricsRenderHost,
} from '@/ui/co-writing/metrics-render';
import {
    checkSettlementDue as checkSettlementDueFn,
    completeChapter,
    markAsWritten as markAsWrittenFn,
    runSettlementConflictCheck as runSettlementConflictCheckFn,
    type SettlementActionsHost,
} from '@/ui/co-writing/settlement-actions';
import {
    runStreamSuggestion,
    runTabSuggest,
    type SuggestionFlowHost,
} from '@/ui/co-writing/suggestion-flow';
import { renderMonitorCards, type ForeshadowSnapshot } from '@/ui/co-writing/monitor-cards';
import { runMetricsRefresh, type MetricsRefreshHost } from '@/ui/co-writing/metrics-refresh';
import { resolveChapterLocation, stripChapterBody } from '@/ui/co-writing/chapter-context';
import { handleMarkdownShortcut } from '@/ui/co-writing/markdown-shortcut';
import {
    refreshAdviceInto,
    refreshMatchInto,
    refreshQuoteInto,
    renderAdviceTabContent,
    renderBookList,
    renderBooksTabContent,
    renderMatchTabContent,
    renderQuoteTabContent,
    type KbPanelHost,
} from '@/ui/co-writing/kb-panel';
import {
    applyLayoutFromSettings as applyLayoutToPanel,
    attachPanelResizer,
    applyEditorFont as applyEditorFontTo,
    refreshMarkdownStatus,
    renderHeader,
    renderLeftPanel,
    renderMarkdownStatus,
    renderMarkdownToolbar,
    type MarkdownStatusHandles,
} from './co-writing/layout-assembly';
import { GHOST_ASSOCIATION_MIN_INTERVAL_MS } from '@/shared/thresholds';
import { resolveCursorPosition } from '@/shared/cursor-position';
import { describePrerequisiteGaps, PREREQ_MIN_BODY_CHARS, type PrerequisiteCheck } from '@/shared/prereq-check';
import { buildQualityChapterKey } from '@/shared/quality-history';
import { isImeComposing } from '@/shared/keyboard';
import {
  renderControlPanelAssembly,
  type ControlPanelHandles,
  type ControlToolAction,
} from '@/ui/co-writing/control-panel';
import { ModelPickerModal } from '@/ui/co-writing/model-picker-modal';
import {
  buildPickerButtonLabel,
  buildSelectionPatch,
} from '@/ui/co-writing/model-picker';

const log = createLogger('CoWritingView');

/** 质量问题结构定义（实现见 co-writing/quality-report.ts；保留本文件既有导出路径兼容外部引用）。 */
export type { QualityIssue } from './co-writing/quality-report';

/**
 * VIEW_TYPE_CO_WRITE 常量。
 */
export const VIEW_TYPE_CO_WRITE = 'novel-writer-co-writing';

/**
 * CoWritingView 类。
 */
export class CoWritingView extends ItemView {
  plugin: NovelWriterPlugin;
  engine: CoWriterEngine;
  facade: CoWriteFacade;
  mainContainer!: HTMLElement;
  centerPanel!: HTMLElement;
  resizerEl!: HTMLElement;
  previewContent!: HTMLElement;
  rightEditor!: HTMLTextAreaElement;
  /** 编辑器容器（前置规划警告横幅挂在此处，才真正位于编辑器上方） */
  private editorWrapEl: HTMLElement | null = null;
  hintInput!: HTMLTextAreaElement;
  suggestionContainer!: HTMLElement;
  suggestionContent!: HTMLElement;
  suggestionStatusText!: HTMLElement;
  ghostSuggestionContainer!: HTMLElement;
  metricsContainer!: HTMLElement;
  statusBar!: HTMLElement;
  /** 查找条句柄（null = 未打开） */
  private findBar: FindBarHandles | null = null;
  /** 当前查找命中（正文变化时会重算） */
  private currentMatches: FindMatch[] = [];
  /** 当前命中下标 */
  private currentMatchIndex = -1;
  /** 当前查找选项 */
  private currentFindOptions: FindOptions = { ...DEFAULT_FIND_OPTIONS };
  /** 当前项目的章节列表（章节流转用） */
  private chapterList: NavChapter[] = [];
  /** 本章字数目标（E-03：大纲 > 项目 > 全局） */
  private chapterWordGoal: ChapterWordGoal | null = null;
  /** 章节流转槽位（与状态栏并列，避免刷新时被销毁） */
  private chapterNavSlot: HTMLElement | null = null;
  /** 已渲染导航对应的章节键（相同则不重建，避免输入时反复销毁下拉） */
  private chapterNavKey: string | null = null;
  /** 编辑辅助条句柄（撤销/字号/行距/专注/高亮/保存，E-04~E-08/E-11） */
  private auxBar: EditorAuxHandles | null = null;
  /** 语法着色镜像层（textarea 下方） */
  private highlightBackdrop: HTMLElement | null = null;
  /** 多章撤销栈（会话内，切章再回来可继续撤销） */
  private readonly editHistory = new ChapterHistoryStore();
  /** 最近一次提交撤销栈的时间（防抖用） */
  private lastHistoryPushAt = 0;
  /** 高亮层刷新定时器 */
  private highlightTimer: number | null = null;
  /** 上次渲染到镜像层的正文（内容未变则跳过重建，长文下避免无谓开销） */
  private highlightRenderedText: string | null = null;
  wordCountDisplay!: HTMLElement;
  wordGoalDisplay!: HTMLElement;
  saveStateDisplay!: HTMLElement;
  warningContainer!: HTMLElement;
  // A1+D1: OOC警告 + 实体状态变更
  tractionContainer!: HTMLElement;
  // v6.4: 质量控制报告面板
  qualityReportContainer!: HTMLElement;
  qualityIssues: QualityIssue[] = [];
  qualityReportPopup: HTMLElement | null = null;
  /** v4.79.0：建议编辑抽屉句柄（关闭视图时一并关闭，避免抽屉留在 body 上） */
  private suggestionEditModal: SuggestionEditModal | null = null;
  /** v4.79.0：文档级点击的解绑函数（按视图所属窗口绑定，popout 下才收得到点击） */
  private documentClickCleanup: (() => void) | null = null;
  private isQualityReportLoading = false;
  // v6.4: 浮窗监控面板
  floatingPanel!: HTMLElement;
  floatingBody!: HTMLElement;
  floatingMetricsSection!: HTMLElement;
  floatingQualitySection!: HTMLElement;
  // 监控面板容器
  monitorContainer!: HTMLElement;
  // D4: 情节牵引
  // v5.1 引擎实例
  tractionEngine: EndingTractionEngine | null = null;
  project = "";
  /** openChapter 代次：快速连切两章时，旧链在关键 await 后必须退出 */
  private openChapterSeq = 0;
  chapterName = "";
  chapterNum = 1;
  volume = "\u7B2C1\u5377";
  cursorHint = "";
  isSuggesting = false;
  isAssociating = false;
  currentSuggestions: SuggestionRecord[] = [];
  ghostSuggestion: SuggestionRecord | null = null;
  currentRecord: SentenceEditRecord | null = null;
  suggestionHistory: SentenceEditRecord[] = [];
  historyLoaded = false;
  /**
   * 改写候选对应的原选区。
   * 旧实现声明了同名字段却从未写入，采纳改写结果时一律读当前光标：
   * 用户在候选生成后点过别处，候选就被插到错误位置、原文留在原地。
   */
  pendingRewriteRange: PendingRewriteRange | null = null;
  /** 采纳进行中：防止双击「接受」/ 连按 Ctrl+1 重复插入同一段文本 */
  acceptInFlight = false;
  /**
   * 联想代次（独立于 suggestionEpoch）。
   * 旧实现用 suggestionEpoch 判断是否复位 isAssociating：
   * 联想在途时按 Tab 生成建议会递增该代次，于是 finally 永远不复位，
   * 之后手动联想与幽灵建议一起失效，直到切章。
   */
  private associationSeq = 0;
  lastSuggestAt = 0;
  lastPreviewAt = 0;
  /** 预览渲染代次：MarkdownRenderer 是异步的，旧渲染不得把内容写进新一章/新一轮 */
  private previewSeq = 0;
  /** 预览节流的尾随渲染定时器（窗口内被节流的刷新不能直接丢弃） */
  private previewTimer: number | null = null;
  /** 自动保存后的监控/指标刷新节流：1s 自动保存不应每次都重建全部卡片 */
  private dashboardRefreshTimer: number | null = null;
  /** 上次剧情完成度 AI 评估的章节身份 / 正文签名 / 时间，用于跳过无意义的重复请求 */
  private lastPlotEval: PlotEvalGateState | null = null;
  lastTractionAt = 0;
  private ghostDebounceManager = new AdaptiveDebounceManager({ debug: false });
  private autoSaveDebouncer = new AdaptiveDebounceManager({ debug: false });
  private bodySaveController: BodySaveController;
  /** Markdown 编辑器：当前项目的正文格式契约（写作规则推导） */
  private editorContract: BodyFormatContract = DEFAULT_BODY_FORMAT;
  private editorContractProject = '';
  private bodyWriter: BodyWriter | null = null;
  private mdStatusHandles: MarkdownStatusHandles | null = null;
  lastGhostSeed = "";
  /** 上一次自动联想请求的时间（0 = 尚未请求）：慢速打字时限频，避免每次停顿都打 AI */
  private lastGhostRequestAt = 0;
  /** 已提示过的同人设定加载失败（项目 + 文案），避免每次打开章节重复弹窗 */
  private lastFanficWarningKey = "";
  liveAnalysis!: LiveAnalysisController;
  historyStore!: SuggestionHistoryStore;
  private suggestAbortController: AbortController | null = null;  // v6.3: 防重复请求
  private metricsAbortController: AbortController | null = null;
  metricsStatus: 'idle' | 'evaluating' | 'error' = 'idle';
  private suggestBtn: HTMLButtonElement | null = null;  // BUG-K fix: 建议按钮引用，用于禁用态
  private briefContent: HTMLElement | null = null;  // 本章简报容器（承接规划成果）
  private briefSummaryEl: HTMLElement | null = null;
  private nextNodeBtn: HTMLButtonElement | null = null;  // v6.4: 推进下一节点按钮引用
  private modelToggleBtn: HTMLButtonElement | null = null;  // v7.2: 模型切换按钮引用
  private precisionModeBtn: HTMLButtonElement | null = null;
  /** 顶栏模型快速切换器（原右下角状态栏浮窗的替代入口） */
  private modelSwitcher: ModelQuickSwitcherHandle | null = null;
  private assetStatusBar: HTMLElement | null = null;

  // v7.3: 进度增强相关
  private suggestProgressEmitter: ProgressEmitter | null = null;
  private suggestStepList: StepListComponent | null = null;
  private suggestProgressContainer: HTMLElement | null = null;
  private suggestCancelBtn: HTMLButtonElement | null = null;
  private suggestRetryBtn: HTMLButtonElement | null = null;
  private suggestErrorContainer: HTMLElement | null = null;
  private suggestEtaDisplay: HTMLElement | null = null;
  private timeEstimator: TimeEstimator | null = null;
  private lastSuggestError: string | null = null;
  private lastSuggestParams: { precedingText: string; cursorHint: string; mode: string; count: number } | null = null;
  // NBI-03: 流式候选预览容器与卡片引用（按候选索引隔离更新）
  private suggestStreamingContainer: HTMLElement | null = null;
  private streamingPreviewCards: HTMLElement[] = [];
  // NBI-04: 临时指令应用状态标识
  private appliedHint: string | null = null;
  private hintStateDisplay: HTMLElement | null = null;
  // NBI-05: 建议上下文代次，切章或新请求开始即递增，异步结果仅在代次一致时写回
  private suggestionEpoch = 0;

  // 知识库 Tab 相关
  private rightTabContainer!: HTMLElement;
  private rightTabHeaders!: HTMLElement;
  private rightTabContents!: HTMLElement;
  private overviewTabContent!: HTMLElement;
  private sceneTabContent!: HTMLElement;
  private knowledgeTabContent!: HTMLElement;
  private activeRightTab: 'overview' | 'scenes' | 'knowledge' = 'overview';
  private sceneOutlineController: SceneOutlineController | null = null;
  private productionState: ChapterProductionState | null = null;
  private productionStageSeq = 0;

  // 知识库子 Tab
  private kbSubTabContent!: HTMLElement;
  private activeKbSubTab: 'books' | 'match' | 'quote' | 'advice' = 'books';
  private kbBookListContainer!: HTMLElement;
  private kbBookSearchInput!: HTMLInputElement;
  private kbMatchContainer!: HTMLElement;
  private kbQuoteContainer!: HTMLElement;
  private kbAdviceContainer!: HTMLElement;
  private expandedBookId: string | null = null;
  private kbBooksCache: BookBasicInfo[] = [];

  constructor(leaf: WorkspaceLeaf, plugin: NovelWriterPlugin) {
    super(leaf);
    this.plugin = plugin;
    this.engine = plugin.coWriterEngine;
    this.facade = new CoWriteFacade({ plugin });
    this.liveAnalysis = new LiveAnalysisController(this);
    this.historyStore = new SuggestionHistoryStore(this);
    this.timeEstimator = new TimeEstimator();
    // D2：保存管线收敛到独立 controller（身份快照 / 串行 / 切章冲刷）
    this.bodySaveController = new BodySaveController({
      app: this.app,
      getBodyText: () => this.rightEditor?.value,
      getIdentity: () => ({
        project: this.project,
        volume: this.volume,
        chapterNum: this.chapterNum,
        chapterName: this.chapterName,
        bodyPath: this.getBodyPath(),
      }),
      updateControlState: (state) => this.updateControlState(state),
      getChapterTitle: (identity) => this.getChapterTitle(identity),
      isSameChapterIdentity: (identity) => this.isSameChapterIdentity(identity),
      onSaved: () => {
        // 自动保存每 1s 一次：合并到 2s 节流，避免每次保存都全库取文件并重建 5 张卡片。
        if (this.dashboardRefreshTimer !== null) return;
        this.dashboardRefreshTimer = window.setTimeout(() => {
          this.dashboardRefreshTimer = null;
          this.renderMetrics(this.facade.getSession()?.currentMetrics || emptyMetrics());
          this.liveAnalysis.scheduleRefresh("save");
          // 实体卡片读的就是当前正文的 frontmatter：保存后必须重绘，否则一直显示保存前的统计
          this.renderMonitorPanel();
          // P1-4: 保存后检查是否需要结算
          this.checkSettlementDue();
          void this.refreshProductionStage();
        }, 2000);
      },
      takePendingAutoSave: () => {
        const hasPending = this.autoSaveDebouncer.hasPending("auto-save");
        this.autoSaveDebouncer.cancel("auto-save");
        return hasPending;
      },
      scheduleAutoSave: () => this.scheduleAutoSave(),
      onProjectMissing: () => {
        showWarningNotice(t("cowrite.projectDeletedWarning"), { timeout: 8000 });
        void this.clearChapterBinding({ skipFlush: true });
      },
    });
  }
  /**
   * 视图类型标识。
   * @returns 视图类型
   */
  getViewType() {
    return VIEW_TYPE_CO_WRITE;
  }
  /**
   * 侧栏/标签页显示名。
   * @returns 显示名
   */
  getDisplayText() {
    return t('cowrite.view.title');
  }
  /**
   * 视图图标。
   * @returns 图标名
   */
  getIcon() {
    return "pen-nib";
  }
  /**
   * 视图打开：渲染布局、绑定事件、恢复章节状态。
   */
  async onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    applyNwScope(this);
    this.renderLayout();
    this.applyLayoutFromSettings();
    this.bindEvents();
    // 视图实例可能被复用：重建时解除 onClose 设下的「不再排程」闸门
    this.liveAnalysis.markOpened();
    // 字体只在下拉 change 时应用过：重开视图后下拉显示已选字体，正文仍是默认字体
    this.applyEditorFont(this.facade.settings.coWriteEditorFont || '');
    this.renderEmptySuggestions();
    this.renderMetrics(this.facade.getSession()?.currentMetrics || emptyMetrics());
    // E-07：恢复上次的专注模式（设置已持久化，视图重建后必须重新应用）
    if (this.facade.settings.coWriteFocusMode === true) this.toggleFocusMode(true);
    if (this.project && this.chapterName) {
      await this.openChapter(this.project, this.chapterName, this.volume, this.chapterNum);
      await this.historyStore.loadSuggestionHistory();
    }
    const mode = this.facade.settings.coWriteModelMode || 'local';
    if (mode === 'local' && !resolveCoWriteLocalModel(this.facade.settings)) {
      // M-2（用户拍板）：本地模式未选本地模型时自动切云端，不再把请求打到 localhost
      showWarningNotice(t('cowrite.localNoModel'), { timeout: 8000 });
    } else if (mode === 'cloud') {
      const providerId = this.facade.settings.coWriteCloudProvider || '';
      if (!providerId) {
        showWarningNotice(t('cowrite.cloudNoProvider'), { timeout: 8000 });
      }
    }
    const precisionMode = this.facade.settings.precisionMode || false;
    this.facade.setPrecisionMode(precisionMode);
    this.updatePrecisionModeBtn();

    if (this.timeEstimator) {
      await this.timeEstimator.loadHistory();
    }
  }
  /**
   * 视图关闭：释放编辑器/监听器/定时器。
   *
   * D3-13：整个关闭流程必须**同步**登记进卸载屏障。旧实现先 `await saveHistory()`，
   * 之后才 track(saveBody)，而插件卸载流程 detach 叶子不 await onClose，
   * drain 看到空集合直接返回 → 旧实例保存可能在新实例启动后落盘覆盖正文。
   */
  async onClose() {
    const closing = this.performClose();
    void this.plugin?._unloadBarrier?.track(closing);
    await closing;
  }

  /** onClose 的实际清理与保存（由 onClose 同步登记进卸载屏障） */
  private async performClose(): Promise<void> {
    if (this.dashboardRefreshTimer !== null) {
      window.clearTimeout(this.dashboardRefreshTimer);
      this.dashboardRefreshTimer = null;
    }
    this.modelSwitcher?.destroy();
    this.modelSwitcher = null;
    this.clearPreviewTimer();
    // 关闭后仍在途的完成度评估与预览渲染都要作废：
    // 旧实现只 abort 了建议请求，指标请求会继续烧额度并把结果写进已分离的 DOM
    if (this.metricsAbortController) {
      this.metricsAbortController.abort();
      this.metricsAbortController = null;
    }
    this.previewSeq++;
    if (this.suggestAbortController) {
      this.suggestAbortController.abort();
      this.suggestAbortController = null;
    }
    if (this.suggestProgressEmitter) {
      this.suggestProgressEmitter.cancel();
      this.suggestProgressEmitter = null;
    }
    if (this.suggestStepList) {
      this.suggestStepList.destroy();
      this.suggestStepList = null;
    }
    if (this.timeEstimator) {
      await this.timeEstimator.saveHistory();
      this.timeEstimator = null;
    }
    this.ghostDebounceManager.dispose();
    // F1（维度①审计）：必须先置位再 await saveBody——保存成功后的 onSaved
    // 会调 scheduleRefresh('save')，只 clearTimers 会被立刻重新排起来。
    if (this.liveAnalysis && typeof this.liveAnalysis.markClosed === 'function') {
      this.liveAnalysis.markClosed();
    }
    // v4.79.0（交叉审计 B-3）：浮窗与建议抽屉挂在 body 上，视图关闭必须一并收走
    if (this.qualityReportPopup) {
      this.hideQualityPopup();
    }
    if (this.suggestionEditModal) {
      this.suggestionEditModal.close();
      this.suggestionEditModal = null;
    }
    if (this.documentClickCleanup) {
      this.documentClickCleanup();
      this.documentClickCleanup = null;
    }
    // NBI-04: 视图卸载后不残留「指令已应用」状态
    this.appliedHint = null;
    // L2-1/D3-13：整个 performClose 已由 onClose 同步登记进卸载屏障，
    // 这里只 await 保存本身（不再单独 track，避免重复登记与顺序歧义）。
    await this.saveBody(false);
    // Scene outline panel keeps its own 1s debounce: closing the view inside that window
    // used to drop the pending edit together with the controller (AR57 #75). Flush it here,
    // same contract as switching chapters (loadScenes flushes before reloading).
    if (this.sceneOutlineController) {
      try {
        await this.sceneOutlineController.flushPendingSave();
      } catch (e) { // silent-ok: 视图已在关闭，失败只记日志，不能阻断其余清理
        log.warn('[CoWritingView] Failed to flush scene outline before close:', e);
      }
    }
    this.autoSaveDebouncer.dispose();
  }
  /**
   * D6：清空章节绑定，回到「未绑定章节」空态。
   * 视图是单例：无显式上下文的入口若只 revealLeaf，上一本书/上一章的
   * project/chapterNum 会继续被保存、建议与面板使用（跨书串数据）。
   */
  /**
   * 清空当前章节绑定。
   *
   * @param options.skipFlush - 项目已删除时跳过落盘冲刷（写入保护会拒绝保存）
   */
  async clearChapterBinding(options?: { skipFlush?: boolean }): Promise<void> {
    if (!this.project && !this.chapterName) {
      this.statusBar?.setText(t("cowrite.noChapterBound"));
      return;
    }
    // 未落盘的旧正文先按旧身份保存；失败则中止清空，避免丢字。
    // 项目已删除时不能 flush：写入保护会拒绝，且 flush 失败会阻止清空绑定。
    if (!options?.skipFlush) {
      const flushed = await this.flushPendingBodySaveBeforeChapterSwitch();
      if (!flushed) {
        showWarningNotice(t("cowrite.prevBodySaveBlocked"), { timeout: 4000 });
        return;
      }
    }
    this.clearPreviewTimer();
    this.beginSuggestionEpoch();
    this.abortActiveSuggestion();
    this.clearStaleSuggestions();
    this.isAssociating = false;
    this.lastGhostSeed = "";
    this.lastGhostRequestAt = 0;
    this.renderEmptySuggestions(t("cowrite.noChapterForSuggestions"));
    this.project = "";
    this.chapterName = "";
    this.volume = "第1卷";
    this.chapterNum = 1;
    this.tractionEngine = null;
    this.historyLoaded = false;
    this.resetPlotMetricsForChapterSwitch();
    this.liveAnalysis.resetForChapterSwitch();
    this.warningContainer?.empty();
    if (this.rightEditor) this.rightEditor.value = "";
    this.renderMetrics(emptyMetrics());
    this.statusBar?.setText(t("cowrite.noChapterBound"));
    // 清空绑定后：高亮层/光标/撤销栈/章节导航都要跟着清，避免残留上一章内容
    this.syncHighlightSoon();
    this.refreshCursorInfo();
    this.chapterList = [];
    this.chapterNavKey = null;
    this.chapterNavSlot?.empty();
    this.highlightRenderedText = null;
    this.refreshHistoryButtons();
  }
  /** 按章号反查正文实际所在卷；找不到返回 null（调用方回落第 1 卷） */
  private resolveVolumeForChapter(project: string, chapterNum: number): string | null {
    const bodyRoot = `${project}/03-大纲与章节/正文/`;
    const pattern = new RegExp(`/第\\d+卷/第${chapterNum}章[^/]*_正文\\.md$`);
    const hit = this.app.vault.getFiles().find(f => f.path.startsWith(bodyRoot) && pattern.test(f.path));
    return hit ? hit.path.slice(bodyRoot.length).split('/')[0] : null;
  }
  /**
   * 打开指定章节的协同写作视图
   *
   * @param project - 项目（路径或对象）
   * @param chapterName2 - 章节名
   * @param volume2 - 第二卷
   * @param chapterNum - 章号
   */
  async openChapter(project: string, chapterName2: string, volume2?: string, chapterNum?: number) {
    const seq = ++this.openChapterSeq;
    // 只传 2 个参数时旧默认值是「第1卷/第1章」，会把第 3 卷第 12 章绑定成第 1 卷第 1 章、
    // 保存直接写错文件。身份推定集中在 chapter-context：缺参按章名推定章号，并按正文实际位置反查卷。
    const location = resolveChapterLocation(
      chapterName2,
      volume2,
      chapterNum,
      this.resolveVolumeForChapter.bind(this, project),
    );
    volume2 = location.volume;
    chapterNum = location.chapterNum;
    // 上一章排队中的自动保存必须先用「旧身份」落盘：下面一旦改写 project/chapterNum，
    // 2s 防抖里的保存就会用新章路径写入旧章正文（静默串章）。
    const flushed = await this.flushPendingBodySaveBeforeChapterSwitch();
    if (seq !== this.openChapterSeq) return;
    if (!flushed) {
      showWarningNotice(t("cowrite.prevBodySaveBlockedSwitch"), { timeout: 4000 });
      return;
    }
    // 切章先取消上一章排队的尾随渲染，避免旧正文在新章加载期间被补渲染一次
    this.clearPreviewTimer();
    // NBI-05: 切换章节即作废旧建议上下文，避免在途生成/联想的旧章结果写回新章
    this.beginSuggestionEpoch();
    this.abortActiveSuggestion();
    this.clearStaleSuggestions();
    this.isAssociating = false;
    this.lastGhostSeed = "";
    this.lastGhostRequestAt = 0;
    this.renderEmptySuggestions();

    this.project = project;
    this.chapterName = chapterName2;
    this.volume = volume2;
    this.chapterNum = chapterNum;
    // 完成度评估同理：在途的旧章结果不能写进新章，状态机也不能停在 evaluating
    this.resetPlotMetricsForChapterSwitch();
    // 设定守卫同理：旧章在途的 OOC/实体结果不得写进新章，跨章长度基准也要清零
    this.liveAnalysis.resetForChapterSwitch();
    // 上一章的「送入确认队列」按钮必须一起清掉：
    // 引擎侧 init 已清空待确认变更，留着按钮只会把旧章的变更按新章身份入队。
    this.warningContainer?.empty();
    this.historyLoaded = false; // B3: 章节切换后重新加载历史

    // P0: 前置规划完整性检查 — 确保 AI 建议生成时有充分上下文
    await this.checkPrerequisites(project, chapterName2, volume2);
    if (seq !== this.openChapterSeq) return;

    if (!this.rightEditor)
      return;
    // 切换章节先清空编辑器，避免未写入的新章节沿用上一章内容（关闭视图时会把旧内容误存）
    this.rightEditor.value = '';
    let bodyOnly = '';
    try {
      const bodyPath = this.getBodyPath();
      const file = this.app.vault.getAbstractFileByPath(bodyPath);
      if (file instanceof TFile) {
        const fullContent = await this.app.vault.read(file);
        bodyOnly = stripChapterBody(fullContent);
        this.rightEditor.value = bodyOnly;
      }
    } catch (e) {
      log.warn("[CoWritingView] \u8BFB\u53D6\u5DF2\u6709\u6B63\u6587\u5931\u8D25:", e);
    }
    const volumeNum = parseInt(volume2.replace(/[^\d]/g, '')) || 1;
    this.facade.syncChapterLoaded(project, volumeNum, chapterNum, chapterName2, bodyOnly, bodyOnly.trim().length);
    // 把载入时的磁盘正文登记为保存基线：此后若工作台/批量先写了新正文，
    // 本视图关闭时保存会识别为外部覆盖并拒绝，而不是用旧编辑器内容整篇盖回去。
    this.bodySaveController.rememberBaseline({
      project: this.project,
      volume: this.volume,
      chapterNum: this.chapterNum,
      chapterName: this.chapterName,
      bodyPath: this.getBodyPath(),
    }, bodyOnly);
    // 切章会重建/覆写正文容器：字体设置在这里补一次，保证与下拉显示一致
    this.applyEditorFont(this.facade.settings.coWriteEditorFont || '');
    this.updateControlState('loaded');
    if (this.activeRightTab === 'scenes') this.renderScenesTab();
    // E-02/E-03：切章后刷新章节流转列表与本章字数目标（大纲优先）
    await this.refreshChapterListAsync();
    await this.loadChapterWordGoal();
    // 切章时关闭查找条：旧命中偏移对新正文无意义
    this.closeFindBar();
    this.highlightRenderedText = null;
    // E-04：切章后把新章内容作为该章撤销栈起点（切回来仍可继续撤销）
    this.editHistory.get(this.historyKey(), bodyOnly);
    this.pushHistorySnapshot(true);
    this.syncHighlightSoon();
    this.refreshCursorInfo();
    // 状态栏已在 updateControlState('loaded') 刷过；这里只需重绘依赖 wordGoal 的目标区，
    // 旧实现又调一次 refreshStatusBar()，同一流程整栏重建两次。
    this.refreshWordGoalDisplay();
    this.updateMarkdownStatus();
    void this.resolveEditorContract().then(() => this.updateMarkdownStatus());
    // initEngine 之前 facade 仍是上一章的会话：用旧 metrics 会先渲染一遍旧章完成度
    this.renderMetrics(emptyMetrics());
    await this.historyStore.loadSuggestionHistory();
    if (seq !== this.openChapterSeq) return;
    await this.refreshPreview(true);
    if (seq !== this.openChapterSeq) return;
    try {
      await this.facade.initEngine(project, chapterName2, volume2, chapterNum);
      if (seq !== this.openChapterSeq) return;
      // 同人设定缺失/损坏时协同会以「空规则」继续写作：必须让用户看见，而不是只写日志
      this.warnFanficRulesOnce();
      // 承接规划成果：从磁盘读取本章 6 个规划文件 → ChapterBrief
      const briefInput = await this.loadChapterBriefInput(bodyOnly);
      this.facade.setChapterBrief(briefInput);
      // 2026-11-28：缓存大纲/情绪规划原文，updatePlotCompletion 时传给面板 B，
      // 解析「预期节奏」——rhythm-intent 的生产注入点此前一直为空。
      this.lastPlanHints = { outline: briefInput.outline || '', emotionPlan: briefInput.emotionPlan || '' };
      this.facade.updateSnapshot(this.rightEditor.value);
      this.tractionEngine = await this.facade.createEndingTractionEngine(project);
      await this.renderAllPanels();
      // 切章已清空牵引区（旧章进度不能停留），引擎就绪后立即补一次新章数据
      await this.liveAnalysis.renderTractionPanel();
      this.updatePlotCompletion();
      this.updateStartButtonState();
    } catch (e) {
      log.warn("[CoWritingView] \u4E0A\u4E0B\u6587\u521D\u59CB\u5316\u5931\u8D25:", e);
      showWarningNotice("\u4E0A\u4E0B\u6587\u52A0\u8F7D\u5931\u8D25\uFF0C\u53E5\u7EA7\u5EFA\u8BAE\u53EF\u80FD\u53D7\u9650", { timeout: 4000 });
    }
  }

  /** P0: 前置规划完整性检查 — 确保 CoWritingView 写作时有充分的章节上下文 */
  private async checkPrerequisites(project: string, chapterName: string, volume: string): Promise<void> {
    // v4.5.1 fix: 用 "第N章" 前缀，与 pjStepDir/pjStepFile 规范一致
    const chapterPrefix = `第${this.chapterNum}章`;
    const stepDir = `${project}/${SUBDIR_STEP_ROOT}/${volume}/${chapterPrefix}`;

    // 同一视图内可能多次切换章节：先无条件移除旧横幅。
    // 只在「有缺口」分支里移除的话，规划补齐后旧横幅会一直残留。
    this.contentEl.querySelectorAll('.nw-cowrite-prereq-warning').forEach(el => el.remove());

    // 检查关键前置步骤文件是否存在 / 是否只是空模板
    const files = [
      { name: t('cowrite.stepNameInfoPlan'), file: `${stepDir}/${chapterPrefix}_信息规划.md` },
      { name: t('cowrite.stepNameOutline'), file: `${stepDir}/${chapterPrefix}_大纲摘要.md` },
    ];
    const checks: PrerequisiteCheck[] = [];
    for (const item of files) {
      const f = this.app.vault.getAbstractFileByPath(item.file);
      if (!(f instanceof TFile)) {
        checks.push({ name: item.name, exists: false });
        continue;
      }
      try {
        const content = await this.app.vault.read(f);
        const body = content.replace(/^---[\s\S]*?---/, '').trim();
        checks.push({ name: item.name, exists: true, bodyLength: body.length });
      } catch {
        checks.push({ name: item.name, exists: true, readFailed: true });
      }
    }

    const missing = describePrerequisiteGaps(checks, PREREQ_MIN_BODY_CHARS);
    if (missing.length === 0) return;

    // 挂在编辑器容器顶部：此前挂在 contentEl 末尾，实际位于三栏布局下方（多半在视口外）
    const host = this.editorWrapEl ?? this.contentEl;
    const banner = host.createDiv({
      cls: 'nw-cowrite-prereq-warning',
      attr: { style: 'flex:0 0 auto; background: var(--text-warning-bg, #fff3cd); color: var(--text-warning); padding: 8px 12px; margin: 0 0 4px; border-radius: 4px; font-size: 0.82em; border-left: 3px solid var(--text-warning, #f59e0b);' },
    });
    host.insertBefore(banner, host.firstChild);
    banner.createEl('strong', { text: t('cowrite.prereqBannerTitle') });
    banner.createSpan({ text: t('cowrite.prereqBannerDetail', { missing: missing.join('、') }) });
    // 8 秒后淡出并移除节点（只把 opacity 设 0 会留下不可见但仍占位的元素）
    window.setTimeout(() => {
      banner.addClass('nw-fade-out');
      window.setTimeout(() => banner.remove(), 1100);
    }, 8000);
    log.warn(`[CoWritingView] 前置规划检查 — 缺失: ${missing.join(', ')}`);
  }

  /**
   * 读取本章规划文件，作为协同写作的输入（磁盘为准，不依赖工作台内存状态）。
   * 对应：信息规划 / 情节蒸馏 / 大纲摘要 / 情绪规划 / Scene展开。
   */
  private async loadChapterBriefInput(bodyText: string): Promise<ChapterBriefInput> {
    const chapterPrefix = `第${this.chapterNum}章`;
    const stepDir = `${this.project}/${SUBDIR_STEP_ROOT}/${this.volume}/${chapterPrefix}`;
    const read = async (stepType: string): Promise<string> => {
      const f = this.app.vault.getAbstractFileByPath(`${stepDir}/${chapterPrefix}_${stepType}.md`);
      if (!(f instanceof TFile)) return '';
      try {
        const raw = await this.app.vault.read(f);
        // 去掉 YAML frontmatter：大纲与情节蒸馏拼接后，第二份 fm 会落在文本中间
        return raw.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
      } catch {
        return '';
      }
    };
    const [sceneExpansion, emotionPlan, infoPlan, outline, plotCore] = await Promise.all([
      read(CHAPTER_FILE_TYPES.sceneExpand),
      read(CHAPTER_FILE_TYPES.emotionPlan),
      read(CHAPTER_FILE_TYPES.infoPlan),
      read(CHAPTER_FILE_TYPES.outline),
      read(CHAPTER_FILE_TYPES.plotDistill),
    ]);
    return {
      sceneExpansion,
      emotionPlan,
      infoPlan,
      outline: [outline, plotCore].filter(Boolean).join('\n\n'),
      bodyText,
    };
  }

  /**
   * 渲染三栏布局（编辑器/建议/辅助面板）。
   */
  renderLayout() {
    this.mainContainer = this.contentEl.createDiv({ cls: "nw-cowrite-root" });
    const header = this.mainContainer.createDiv({ cls: "nw-cowrite-header" });

    const headerHandles = renderHeader(header, {
      openWriter: () => { void this.plugin.openFullWriterView(); },
      openKnowledge: () => { this.openKnowledgePanel(); },
      openFingerprintLibrary: () => { this.plugin.executeCommand("novel-writer-fingerprint-library"); },
      openEntityManager: () => {
        if (this.project) {
          new UnifiedEntityManagerModal(this.app, this.plugin, this.project).open();
        } else {
          new Notice(t("cowrite.needProjectChapter"), 3000);
        }
      },
      togglePrecisionMode: () => { void this.togglePrecisionMode(); },
      renderAssetStatus: () => { void this.renderAssetStatusBar(); },
      renderModelSwitcher: (el) => renderModelQuickSwitcher(el, this.plugin),
    });
    this.statusBar = headerHandles.statusBar;
    this.chapterNavSlot = headerHandles.chapterNavSlot;
    this.modelSwitcher = headerHandles.modelSwitcher;
    this.precisionModeBtn = headerHandles.precisionModeBtn;
    this.assetStatusBar = headerHandles.assetStatusBar;

    const mainArea = this.mainContainer.createDiv({ cls: "nw-cowrite-main" });

    // 左侧：预览区（可折叠，默认窄）
    const leftPanel = mainArea.createDiv({ cls: "nw-cowrite-left" });
    const leftHandles = renderLeftPanel(leftPanel);
    this.briefSummaryEl = leftHandles.briefSummary;
    this.briefContent = leftHandles.briefContent;
    this.previewContent = leftHandles.previewContent;

    // 中央：编辑器 + 拖拽条 + 建议面板（左右分栏）
    const centerPanel = mainArea.createDiv({ cls: "nw-cowrite-center" });
    this.centerPanel = centerPanel;
    const editorWrap = centerPanel.createDiv({ cls: "nw-cowrite-editor-wrap" });
    this.editorWrapEl = editorWrap;
    // E-04~E-11：编辑辅助条（撤销/字号/行距/专注/高亮/保存）独立成行，
    // 不塞进 Markdown 工具条，避免窄面板下换行错位
    this.buildEditorAuxBar(editorWrap);
    this.buildMarkdownToolbar(editorWrap);
    // E-11：语法着色镜像层必须与 textarea 完全同盒，先建层再建 textarea
    const editorStack = editorWrap.createDiv({ cls: "nw-cowrite-editor-stack" });
    this.highlightBackdrop = editorStack.createDiv({ cls: "nw-cowrite-editor-backdrop" });
    this.rightEditor = editorStack.createEl("textarea", { cls: "nw-cowrite-editor has-md-chrome" });
    this.rightEditor.spellcheck = false;
    this.rightEditor.placeholder = t("cowrite.editorPlaceholder");
    // 镜像层在辅助条之后才创建：这里补一次视觉参数，保证字号/行高/字体四层一致
    this.applyEditorVisuals();
    this.ghostSuggestionContainer = editorWrap.createDiv({ cls: "nw-cowrite-ghost-suggestion" });
    this.ghostSuggestionContainer.addEventListener("click", () => {
      if (this.ghostSuggestion && !this.isSuggesting)
        void this.handleAcceptSuggestion(this.ghostSuggestion);
    });
    this.buildMarkdownStatus(editorWrap);

    // 拖拽分隔条
    this.resizerEl = centerPanel.createDiv({ cls: "nw-cowrite-resizer" });
    this.initResizer();

    // v7.0: 建议窗口移到编辑器区域右侧，作为独立一栏
    this.suggestionContainer = centerPanel.createDiv({ cls: "nw-cowrite-suggestions-panel" });
    const suggestionHeader = this.suggestionContainer.createDiv({ cls: "nw-cowrite-suggestions-header" });
    suggestionHeader.createDiv({ cls: "nw-cowrite-suggestions-title", text: t("cowrite.suggestionsTitle") });
    this.suggestionStatusText = suggestionHeader.createDiv({ cls: "nw-cowrite-suggestions-status", text: t("cowrite.waitingForGen") });
    const suggestionCloseBtn = suggestionHeader.createEl("button", { text: "✕", cls: "nw-cowrite-suggestions-close" });
    suggestionCloseBtn.addEventListener("click", () => {
      this.toggleSuggestionPanel(false);
    });
    this.suggestionContent = this.suggestionContainer.createDiv({ cls: "nw-cowrite-suggestions-content" });

    // 右侧：Tab 化面板（概览 + 知识库）—— 装配见 co-writing/control-panel
    const rightPanel = mainArea.createDiv({ cls: "nw-cowrite-right" });
    const panelHandles = this.buildRightPanel(rightPanel);
    this.adoptRightPanelHandles(panelHandles);

    this.renderKnowledgeTab();

    // 所有层都已创建：统一应用一次视觉参数（字体/字号/行距/高亮可见性）
    this.applyEditorVisuals();
    this.renderEmptySuggestions();
  }

  /**
   * 装配右栏与控制台（实现见 `ui/co-writing/control-panel`）。
   *
   * @param rightPanel - 右栏容器
   * @returns 需要回填到视图字段的元素句柄
   * @example
   * ```ts
   * const handles = this.buildRightPanel(mainArea.createDiv({ cls: 'nw-cowrite-right' }));
   * ```
   */
  private buildRightPanel(rightPanel: HTMLElement): ControlPanelHandles {
    return renderControlPanelAssembly(rightPanel, {
      switchRightTab: (tab) => this.switchRightTab(tab),
      handleModelToggle: () => { void this.handleModelToggle(); },
      handleAdvanceNextNode: () => { void this.handleAdvanceNextNode(); },
      handleTabSuggest: () => { void this.handleTabSuggest(true); },
      handleComplete: () => { void this.handleComplete(); },
      handleAssociationSuggest: () => { void this.handleAssociationSuggest(); },
      handleOutlineExpand: () => this.handleOutlineExpand(),
      handleRewriteSelection: () => { void this.handleRewriteSelection(); },
      runToolAction: (action) => this.runControlToolAction(action),
      applySceneHint: (hint) => {
        this.hintInput.value = hint;
        this.cursorHint = hint;
        this.facade.setCursorHint(hint);
      },
      updateModelToggleBtn: () => this.updateModelToggleBtn(),
      renderMonitorPanel: () => this.renderMonitorPanel(),
      // v4.79.0：按视图所属窗口绑定（此前绑主窗口 document，popout 内点外部不收起）
      registerDocumentClick: (handler) => {
        this.documentClickCleanup?.();
        this.documentClickCleanup = onNodeDoc(this.containerEl, "click", handler);
      },
    });
  }

  /** 把右栏装配产出的元素句柄回填到视图字段 */
  private adoptRightPanelHandles(h: ControlPanelHandles): void {
    this.rightTabContainer = h.rightTabContainer;
    this.rightTabHeaders = h.rightTabHeaders;
    this.rightTabContents = h.rightTabContents;
    this.overviewTabContent = h.overviewTabContent;
    this.sceneTabContent = h.sceneTabContent;
    this.knowledgeTabContent = h.knowledgeTabContent;
    this.metricsContainer = h.metricsContainer;
    this.tractionContainer = h.tractionContainer;
    this.wordCountDisplay = h.wordCountDisplay;
    this.wordGoalDisplay = h.wordGoalDisplay;
    this.hintStateDisplay = h.hintStateDisplay;
    this.saveStateDisplay = h.saveStateDisplay;
    this.hintInput = h.hintInput;
    this.modelToggleBtn = h.modelToggleBtn;
    this.nextNodeBtn = h.nextNodeBtn;
    this.suggestBtn = h.suggestBtn;
    this.warningContainer = h.warningContainer;
    this.monitorContainer = h.monitorContainer;
  }

  /** 控制台「更多工具」动作分发 */
  private runControlToolAction(action: ControlToolAction): void {
    switch (action) {
      case 'history': this.handleOpenHistory(); return;
      case 'memory': this.handleOpenMemoryManager(); return;
      case 'batch-import': this.openBatchImportModal(); return;
      case 'monitor': this.openKnowledgeMonitorModal(); return;
      case 'analysis': this.openAnalysisModal(); return;
      case 'guard': void this.liveAnalysis.inspectSettingGuard('manual'); return;
      case 'quality': void this.loadQualityReport(); return;
      case 'quality-loop': this.openQualityLoop(); return;
      case 'save': void this.saveBody(true); return;
      case 'written': void this.markAsWritten(); return;
    }
  }
  /** v6.4: 创建浮窗监控面板 */
  createFloatingPanel() {
    if (this.floatingPanel) return;
    const host = this.mainContainer || this.contentEl;
    this.floatingPanel = host.createDiv({ cls: "nw-float-monitor" });
    this.floatingPanel.addClass('nw-u-d-none');
    const head = this.floatingPanel.createDiv({ cls: "nw-float-monitor-head" });
    head.createSpan({ cls: "nw-float-monitor-title", text: "\u{1F4CA} \u5267\u60C5\u76D1\u63A7\u4E2D\u5FC3" });
    const closeBtn = head.createSpan({ cls: "nw-float-monitor-close", text: "\u2715" });
    closeBtn.addEventListener('click', () => this.toggleFloatingPanel(false));
    this.floatingBody = this.floatingPanel.createDiv({ cls: "nw-float-monitor-body" });
    this.floatingMetricsSection = this.floatingBody.createDiv({ cls: "nw-float-monitor-section" });
    this.floatingQualitySection = this.floatingBody.createDiv({ cls: "nw-float-monitor-section" });
  }
  /**
   * 展开/收起浮动面板。
   *
   * @param show - 参数
   */
  toggleFloatingPanel(show?: boolean) {
    if (!this.floatingPanel) this.createFloatingPanel();
    if (!this.floatingPanel) return;
    const visible = show !== undefined ? show : this.floatingPanel.style.display !== 'flex';
    this.floatingPanel.style.display = visible ? 'flex' : 'none';
    if (visible) {
      this.renderFloatingMetrics();
      this.renderFloatingQuality();
    }
  }
  /**
   * 渲染浮动指标面板。
   */
  renderFloatingMetrics() {
    if (!this.floatingMetricsSection) return;
    this.floatingMetricsSection.empty();
    const metrics = this.engine?.getSession()?.currentMetrics || { sceneObjectivesMet: 0, characterArcsAdvanced: 0, foreshadowingSeeded: 0, emotionalArcProgress: 0, overallCompletion: 0, suggestionAdvice: '', nextDirectionHints: [], evaluatedAt: 0 };
    this.renderMetricsInto(metrics, this.floatingMetricsSection);
  }
  /**
   * 渲染浮动质量面板。
   */
  renderFloatingQuality() {
    if (!this.floatingQualitySection) return;
    this.floatingQualitySection.empty();
    // AI 味检测报告（对当前正文实时检测，独立于质检报告）
    const aiBody = this.rightEditor?.value || '';
    if (aiBody.trim().length > 0) {
      const aiReport = this.floatingQualitySection.createDiv({ cls: 'nw-ai-report-wrap' });
      renderAIDetectionReport(aiReport, aiBody);
    }
    if (this.qualityIssues.length === 0) {
      this.floatingQualitySection.createDiv({ cls: "nw-quality-report-empty", text: "\u70B9\u51FB\u300C\u8D28\u68C0\u300D\u6309\u94AE\u52A0\u8F7D\u62A5\u544A\u3002" });
      return;
    }
    const head = this.floatingQualitySection.createDiv({ cls: "nw-quality-report-head" });
    head.createSpan({ cls: "nw-quality-report-title", text: "\u{1F4CB} \u8D28\u63A7\u62A5\u544A" });
    head.createSpan({ cls: "nw-quality-report-status", text: `${this.qualityIssues.length} \u9879\u95EE\u9898` });
    const list = this.floatingQualitySection.createDiv({ cls: "nw-quality-report-list" });
    for (const issue of this.qualityIssues) {
      const item = list.createDiv({ cls: `nw-quality-issue nw-quality-issue-${issue.priority}` });
      const textRow = item.createDiv({ cls: "nw-quality-issue-text" });
      textRow.createSpan({ cls: "nw-quality-issue-severity", text: issue.severity });
      textRow.createSpan({ cls: "nw-quality-issue-problem", text: issue.problem });
      const p = item.querySelector('.nw-quality-issue-problem') as HTMLElement;
      if (p) {
        p.addEventListener('click', () => { this.scrollToTextInEditor(issue.locationText); });
        p.addEventListener('mouseenter', (e) => { this.showQualityPopup(e, issue); });
        p.addEventListener('mouseleave', () => { this.hideQualityPopup(); });
        p.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          this.showQualityContextMenu(e, issue);
        });
      }
      item.createDiv({ cls: "nw-quality-issue-suggestion", text: issue.suggestion });
      const actionsRow = item.createDiv({ cls: "nw-quality-issue-actions" });
      const fixBtn = actionsRow.createEl("button", { text: "\u{1F527} \u4FEE\u590D", cls: "nw-quality-fix-btn" });
      fixBtn.addEventListener("click", () => void this.handleQualityFix(issue));
    }
  }
  /**
   * 绑定编辑器与面板事件（含 IME 守卫）。
   */
  bindEvents() {
    this.rightEditor.addEventListener("keydown", (event: KeyboardEvent) => { void this.handleEditorKeydown(event); });
    // Ctrl+S 兜底（审计 A-2）：焦点在工具条按钮/侧栏控件时事件不会到编辑器，
    // 挂在视图容器上保证「视图内按 Ctrl+S 就保存」的承诺成立（编辑器层已处理的不重复）。
    this.contentEl.addEventListener("keydown", (event: KeyboardEvent) => this.handleViewSaveShortcut(event));
    // E-10：光标移动/选区变化也要刷新行列与选中字数
    this.rightEditor.addEventListener("keyup", () => this.refreshCursorInfo());
    this.rightEditor.addEventListener("mouseup", () => this.refreshCursorInfo());
    this.rightEditor.addEventListener("select", () => this.refreshCursorInfo());
    // E-11：滚动同步镜像层，避免着色文本与光标错位
    this.rightEditor.addEventListener("scroll", () => syncHighlightScroll(this.highlightBackdrop, this.rightEditor));
    this.rightEditor.addEventListener("input", () => {
      this.facade.updateSnapshot(this.rightEditor.value);
      this.updateMarkdownStatus();
      // E-04/E-10/E-11：撤销快照、光标位置、语法着色随输入更新
      this.pushHistorySnapshot();
      this.refreshCursorInfo();
      this.syncHighlightSoon();
      this.updateControlState('editing');
      void this.refreshPreview(false);
      this.liveAnalysis.scheduleRefresh("input");
      this.scheduleGhostAssociationRefresh();
      this.updatePlotCompletion();
      this.updateStartButtonState();
      this.autoSaveDebouncer.debounceFixed("brief-panel", () => this.renderBriefPanel(), 800);
      this.scheduleAutoSave();
    });
    this.hintInput.addEventListener("keydown", (event: KeyboardEvent) => {
      if (isImeComposing(event)) return;
      // Enter 应用；Shift+Enter 保留换行，让临时指令可以多行书写
      if (event.key === "Enter" && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        this.applyHint();
      }
    });
    // NBI-04: 输入框内容与已应用指令不一致时，标识即时失效
    this.hintInput.addEventListener("input", () => this.refreshHintState());
  }

  /**
   * 切章时中止在途的剧情完成度评估并复位状态机。
   * `refreshMetrics` 的返回只校验 `signal.aborted`，切章若不 abort，
   * 旧章结果会 `syncPlotCompletion` 并渲染进新章；状态停在 evaluating
   * 还会让新章顶部一直显示「评估中」。
   */
  private resetPlotMetricsForChapterSwitch(): void {
    if (this.metricsAbortController) {
      this.metricsAbortController.abort();
      this.metricsAbortController = null;
    }
    this.metricsStatus = 'idle';
  }

  /**
   * 同人设定加载失败时提示一次（同项目同文案不重复），避免无原作约束静默写作。
   * 每次生成收口/联想完成都会复查：设定文件可能在会话中被删除或移动。
   * 警告消失（设定恢复）时清空去重键，否则同一文案再次失效将不再提示。
   */
  private warnFanficRulesOnce(): void {
    const warning = this.engine?.getFanficRulesWarning?.() ?? null;
    if (!warning) {
      this.lastFanficWarningKey = "";
      return;
    }
    const key = `${this.project}|${warning}`;
    if (key === this.lastFanficWarningKey) return;
    this.lastFanficWarningKey = key;
    showWarningNotice(warning.replace(/^⚠️\s*/u, ''), { timeout: 8000 });
  }

  /** NBI-04: 根据输入框与已应用指令的一致性刷新「指令已应用」标识 */
  private refreshHintState(): void {
    if (!this.hintStateDisplay) return;
    const current = this.hintInput?.value.trim() ?? "";
    const visible = this.appliedHint !== null && this.appliedHint !== "" && current === this.appliedHint;
    // 统一走状态类：初始挂载的 nw-u-d-none 必须被移除，否则只改 inline display 会被类继续隐藏
    this.hintStateDisplay.toggleClass('nw-u-d-none', !visible);
  }
  /**
   * 装配编辑辅助条（E-04/E-06/E-07/E-08/E-11）。
   *
   * @param wrap - 编辑器容器
   */
  private buildEditorAuxBar(wrap: HTMLElement): void {
    const settings = this.facade.settings;
    this.auxBar = renderEditorAux(wrap, {
      onUndo: () => this.undoEdit(),
      onRedo: () => this.redoEdit(),
      onFontSizeChange: size => this.applyDisplayMetrics(size, normalizeLineHeight(settings.coWriteLineHeight)),
      onLineHeightChange: height => this.applyDisplayMetrics(normalizeFontSize(settings.coWriteFontSize), height),
      onToggleFocus: () => this.toggleFocusMode(),
      onToggleHighlight: () => this.toggleHighlight(),
      onSave: () => { void this.saveBody(true); },
      // 规划 ↔ 正文：把本章登记为规划画布事件节点
      onAddToPlanning: () => { void this.addChapterToPlanningCanvas(); },
    }, {
      fontSize: normalizeFontSize(settings.coWriteFontSize),
      lineHeight: normalizeLineHeight(settings.coWriteLineHeight),
      focusMode: settings.coWriteFocusMode === true,
      highlight: settings.coWriteSyntaxHighlight !== false,
    });
    this.applyDisplayMetrics(
      normalizeFontSize(settings.coWriteFontSize),
      normalizeLineHeight(settings.coWriteLineHeight),
    );
    this.applyHighlightSetting(settings.coWriteSyntaxHighlight !== false);
    this.syncAuxToggles();
    this.refreshHistoryButtons();
  }

  /**
   * 统一应用编辑器视觉参数（字体 + 字号 + 行距 + 盒模型），四层一次对齐。
   *
   * 布局阶段镜像层晚于辅助条创建，必须再调用一次，否则镜像层会沿用父级行高。
   */
  private applyEditorVisuals(): void {
    const settings = this.facade.settings;
    const size = normalizeFontSize(settings.coWriteFontSize);
    const height = normalizeLineHeight(settings.coWriteLineHeight);
    applyEditorFontTo({ editor: this.rightEditor, ghost: this.ghostSuggestionContainer, preview: this.previewContent }, settings.coWriteEditorFont || '');
    applyEditorMetrics({
      editor: this.rightEditor,
      ghost: this.ghostSuggestionContainer,
      preview: this.previewContent,
      backdrop: this.highlightBackdrop,
    }, size, height);
    if (this.rightEditor && this.highlightBackdrop) {
      this.highlightBackdrop.style.fontFamily = this.rightEditor.style.fontFamily
        || getComputedStyle(this.rightEditor).fontFamily;
      copyEditorBoxStyles(this.rightEditor, this.highlightBackdrop);
    }
    // 高亮开关的「可见性」必须在这里同步：编辑器/镜像层晚于辅助条创建，
    // 只在 buildEditorAuxBar 里设置会导致首次打开时两层文字都可见（重影）。
    const highlightOn = this.facade.settings.coWriteSyntaxHighlight !== false;
    this.rightEditor?.toggleClass('nw-cowrite-editor-highlight-on', highlightOn);
    this.highlightBackdrop?.toggleClass('nw-u-d-none', !highlightOn);
    this.syncAuxToggles();
    this.syncHighlightSoon();
  }

  /**
   * 应用字号/行距（编辑器 + 幽灵层 + 预览 + 高亮镜像层必须一致，否则错位）。
   *
   * @param fontSize - 字号（px）
   * @param lineHeight - 行距倍数
   */
  private applyDisplayMetrics(fontSize: number, lineHeight: number): void {
    const size = normalizeFontSize(fontSize);
    const height = normalizeLineHeight(lineHeight);
    this.facade.settings.coWriteFontSize = size;
    this.facade.settings.coWriteLineHeight = height;
    void this.plugin.saveSettings();
    applyEditorMetrics({
      editor: this.rightEditor,
      ghost: this.ghostSuggestionContainer,
      preview: this.previewContent,
      backdrop: this.highlightBackdrop,
    }, size, height);
    // 字号变化后镜像层尺寸需重算
    copyEditorBoxStyles(this.rightEditor, this.highlightBackdrop);
    if (this.auxBar) {
      this.auxBar.fontSelect.value = String(size);
      this.auxBar.lineSelect.value = String(height);
    }
    this.syncHighlightSoon();
  }

  /**
   * 开启/关闭语法着色（E-11）。
   *
   * @param enabled - 是否启用
   */
  private applyHighlightSetting(enabled: boolean): void {
    const changed = this.facade.settings.coWriteSyntaxHighlight !== enabled;
    if (changed) {
      this.facade.settings.coWriteSyntaxHighlight = enabled;
      void this.plugin.saveSettings();
    }
    const backdrop = this.highlightBackdrop;
    const editor = this.rightEditor;
    if (backdrop) backdrop.toggleClass('nw-u-d-none', !enabled);
    // 关闭着色时恢复 textarea 文字可见
    editor?.toggleClass('nw-cowrite-editor-highlight-on', enabled);
    if (enabled) this.syncHighlightSoon();
    this.syncAuxToggles();
  }

  /** 切换语法着色 */
  private toggleHighlight(): void {
    this.applyHighlightSetting(this.facade.settings.coWriteSyntaxHighlight === false);
  }

  /**
   * 刷新高亮镜像层内容（内容变化后调用；带 60ms 防抖避免每键重排）。
   */
  private syncHighlightSoon(): void {
    if (this.facade.settings.coWriteSyntaxHighlight === false) return;
    if (this.highlightTimer !== null) window.clearTimeout(this.highlightTimer);
    this.highlightTimer = window.setTimeout(() => {
      this.highlightTimer = null;
      const backdrop = this.highlightBackdrop;
      const editor = this.rightEditor;
      if (!backdrop || !editor) return;
      // 盒模型样式必须从 textarea 实时复制，避免主题/类覆盖导致错位
      copyEditorBoxStyles(editor, backdrop);
      // 内容未变（滚动/光标/尺寸变化）时不重建整篇 DOM，长文下省掉大量开销。
      // 注意：纯文本内容只会产生「文本节点」，不能用 childElementCount 判断是否渲染过。
      if (editor.value !== this.highlightRenderedText) {
        // 用 DOM 节点渲染（不用 innerHTML）：内容经 textContent 写入，无注入风险
        renderHighlightDom(backdrop, editor.value);
        this.highlightRenderedText = editor.value;
      }
      syncHighlightScroll(backdrop, editor);
    }, 60);
  }

  /** 同步「专注/高亮」按钮按下态 */
  private syncAuxToggles(): void {
    if (!this.auxBar) return;
    syncToggleButton(this.auxBar.highlightBtn, this.facade.settings.coWriteSyntaxHighlight !== false);
    syncToggleButton(this.auxBar.focusBtn, this.isFocusMode());
  }

  /** 是否处于专注模式 */
  private isFocusMode(): boolean {
    return this.mainContainer?.hasClass('nw-cowrite-focus') === true;
  }

  /**
   * 切换专注模式（E-07，2026-12-02 改版）。
   *
   * 旧行为：隐藏左右栏与建议面板，只留正文居中——两侧大片空白没有利用。
   * 新行为：左右栏保留并收窄成「本章情报 / 辅助创作」（见 23-co-writing-editor.css），
   * 中栏吃满剩余宽度；<1100px 窄窗口自动退回单栏。Esc 仍可退出。
   *
   * @param force - 强制指定开关；缺省为切换
   */
  private toggleFocusMode(force?: boolean): void {
    const next = typeof force === 'boolean' ? force : !this.isFocusMode();
    this.mainContainer?.toggleClass('nw-cowrite-focus', next);
    this.facade.settings.coWriteFocusMode = next;
    void this.plugin.saveSettings();
    this.syncAuxToggles();
    if (next) this.rightEditor?.focus();
  }

  /**
   * 把当前章节登记为规划画布的事件节点（规划 ↔ 正文双向链接）。
   *
   * 已登记过则提示跳过（同一章不重复建节点）。
   */
  private async addChapterToPlanningCanvas(): Promise<void> {
    if (!this.project || !this.chapterNum) {
      showWarningNotice(t('cowrite.needBinding'), { timeout: 2500 });
      return;
    }
    const title = this.chapterName || `第${this.chapterNum}章`;
    const summary = (this.facade.getChapterBrief()?.outlineSummary || '').slice(0, 200);
    try {
      // 先保存正文，避免登记到还没落盘的内容
      await this.saveBody(false);
      const result = await addChapterEventNode(this.app, this.project, this.chapterNum, title, summary);
      if (result.added) {
        showSuccessNotice(t('cowrite.planningCanvasRegistered', { title }), { timeout: 2500 });
      } else {
        // canvas-link 只返回稳定 code（UI 文案必须走 i18n）；未知 code 回退到通用提示
        const skipKey = result.reason ? `cowrite.planningSkip.${result.reason}` : '';
        const skipText = skipKey && hasMessage(skipKey) ? t(skipKey, {}) : t('cowrite.planningSkipped');
        showWarningNotice(skipText, { timeout: 2500 });
      }
    } catch (error) {
      log.warn('[CoWritingView] 登记规划画布失败:', error);
      showWarningNotice(t('cowrite.planningCanvasFailed'), { timeout: 3000 });
    }
  }

  /** 当前章节的撤销栈键 */
  private historyKey(): string {
    return `${this.project || ''}|${this.chapterName || ''}`;
  }

  /**
   * 提交一次撤销快照（编辑输入后防抖调用）。
   *
   * @param force - 跳过节流（关键操作前用）
   */
  private pushHistorySnapshot(force = false): void {
    const editor = this.rightEditor;
    if (!editor) return;
    const now = Date.now();
    // 800ms 节流：连续打字不产生几十个快照，但仍能按段撤销
    if (!force && now - this.lastHistoryPushAt < 800) return;
    this.lastHistoryPushAt = now;
    const history = this.editHistory.get(this.historyKey(), editor.value);
    pushHistory(history, editor.value);
    this.refreshHistoryButtons();
  }

  /** 执行撤销 */
  private undoEdit(): void {
    const editor = this.rightEditor;
    if (!editor) return;
    const history = this.editHistory.get(this.historyKey(), editor.value);
    // 先把当前内容补进栈，避免「输入后立刻撤销」丢掉最新一版
    pushHistory(history, editor.value);
    const previous = undoHistory(history);
    if (previous === null) {
      showWarningNotice(t('cowrite.undoEarliest'), { timeout: 2000 });
      return;
    }
    this.applyTextEdit({ text: previous, selectionStart: previous.length, selectionEnd: previous.length });
    this.refreshHistoryButtons();
  }

  /** 执行重做 */
  private redoEdit(): void {
    const editor = this.rightEditor;
    if (!editor) return;
    const history = this.editHistory.get(this.historyKey(), editor.value);
    const next = redoHistory(history);
    if (next === null) {
      showWarningNotice(t('cowrite.redoEmpty'), { timeout: 2000 });
      return;
    }
    this.applyTextEdit({ text: next, selectionStart: next.length, selectionEnd: next.length });
    this.refreshHistoryButtons();
  }

  /** 刷新撤销/重做按钮禁用态 */
  private refreshHistoryButtons(): void {
    if (!this.auxBar) return;
    const history = this.editHistory.get(this.historyKey(), this.rightEditor?.value ?? '');
    const state = canUndoRedo(history);
    syncHistoryButtons(this.auxBar.undoBtn, this.auxBar.redoBtn, state);
  }

  /** 刷新光标位置（E-10） */
  private refreshCursorInfo(): void {
    const el = this.mdStatusHandles?.cursorEl;
    if (!el || !this.rightEditor) return;
    const text = this.rightEditor.value;
    el.setText(formatCursorInfo(text, this.rightEditor.selectionStart ?? 0, this.rightEditor.selectionEnd ?? 0));
  }

  /** 编辑器顶部：字体选择 + Markdown / 段落 / 一键排版工具条 */
  private buildMarkdownToolbar(wrap: HTMLElement): void {
    renderMarkdownToolbar(wrap, {
      saved: this.facade.settings.coWriteEditorFont || '',
      customFamilies: getCustomFontFamilies(this.plugin),
      openManager: () => new FontManagerModal(this.app, this.plugin).open(),
      onSelect: (value) => {
        this.facade.settings.coWriteEditorFont = value;
        void this.plugin.saveSettings();
        this.applyEditorFont(value);
      },
    }, {
      getEditor: () => this.rightEditor,
      getContract: () => this.editorContract,
      applyTextEdit: (edit) => this.applyTextEdit(edit),
      applyNovelFormat: () => this.applyNovelFormat(),
    });
  }

  /** 应用编辑器字体（空串=恢复主题默认） */
  private applyEditorFont(fontFamily: string): void {
    applyEditorFontTo({ editor: this.rightEditor, ghost: this.ghostSuggestionContainer, preview: this.previewContent }, fontFamily);
    // 字体族/字号/行高/盒模型统一同步到镜像层（统一入口，避免多处逻辑漂移）
    this.applyEditorVisuals();
  }

  /** 编辑器底部：Markdown / 格式契约 / 字数 / 段落 */
  private buildMarkdownStatus(wrap: HTMLElement): void {
    this.mdStatusHandles = renderMarkdownStatus(wrap);
    this.updateMarkdownStatus();
  }

  private updateMarkdownStatus(): void {
    if (!this.mdStatusHandles) return;
    refreshMarkdownStatus(this.mdStatusHandles, this.rightEditor?.value ?? '', this.editorContract);
  }

  private getBodyWriter(): BodyWriter {
    if (!this.bodyWriter) this.bodyWriter = new BodyWriter({ app: this.app });
    return this.bodyWriter;
  }

  /** 读取项目「写作规则.md」推导的正文契约；项目切换时重算 */
  private async resolveEditorContract(): Promise<BodyFormatContract> {
    const project = this.project || '';
    if (project && this.editorContractProject === project) return this.editorContract;
    if (!project) {
      this.editorContract = { ...DEFAULT_BODY_FORMAT };
      this.editorContractProject = '';
      this.updateMarkdownStatus();
      return this.editorContract;
    }
    try {
      this.editorContract = await this.getBodyWriter().resolveContract(project);
      this.editorContractProject = project;
    } catch (e) {
      log.warn('[CoWritingView] 读取写作规则失败，使用默认排版契约:', e);
      this.editorContract = { ...DEFAULT_BODY_FORMAT };
      this.editorContractProject = project;
    }
    this.updateMarkdownStatus();
    return this.editorContract;
  }

  /**
   * 应用一次编辑器文本变更。
   * 优先 execCommand('insertText')，保留原生撤销栈；失败时回退到 value + input。
   */
  private applyTextEdit(edit: TextEdit): void {
    const editor = this.rightEditor;
    if (!editor) return;
    if (edit.text === editor.value) {
      editor.focus();
      editor.setSelectionRange(edit.selectionStart, edit.selectionEnd);
      return;
    }
    editor.focus();
    // 用 setRangeText 替换整段：既保留原生撤销栈，又不依赖已废弃的 document.execCommand('insertText')
    editor.setRangeText(edit.text, 0, editor.value.length, 'end');
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    const start = Math.min(edit.selectionStart, editor.value.length);
    const end = Math.min(edit.selectionEnd, editor.value.length);
    editor.setSelectionRange(start, end);
    this.updateMarkdownStatus();
  }

  private handleMarkdownShortcut(event: KeyboardEvent): boolean {
    return handleMarkdownShortcut(event, {
      editor: this.rightEditor,
      indent: this.editorContract.indent || INDENT_TWO_FULL_WIDTH,
      applyTextEdit: (edit) => this.applyTextEdit(edit),
      applyNovelFormat: () => { void this.applyNovelFormat(); },
    });
  }

  /** 一键排版：按项目写作规则把全文规整为小说格式 */
  private async applyNovelFormat(): Promise<void> {
    const editor = this.rightEditor;
    if (!editor) return;
    const raw = editor.value;
    if (!raw.trim()) {
      new Notice(t('cowrite.formatEmptyEditor'));
      return;
    }
    const contract = await this.resolveEditorContract();
    const formatted = formatNovelManuscript(raw, contract);
    if (formatted === raw) {
      new Notice(t('cowrite.alreadyNovelFormat'));
      return;
    }
    this.applyTextEdit({
      text: formatted,
      selectionStart: formatted.length,
      selectionEnd: formatted.length,
    });
    const sourceHint = contract.source === 'writing-rules' ? '' : t('cowrite.formatNoRulesHint');
    showSuccessNotice(t('cowrite.formattedNotice', { detail: describeContractShort(contract), hint: sourceHint }), { timeout: 4000 });
  }

  /**
   * 查找/替换快捷键拦截（E-01）：Ctrl+F 打开、Ctrl+H 直接带替换、Esc 关闭。
   *
   * 只在编辑器聚焦时拦截，焦点在别处时 Obsidian 全局搜索保持原行为。
   *
   * @param event - 键盘事件
   * @returns 是否已处理
   */
  private handleFindShortcut(event: KeyboardEvent): boolean {
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    // E-04：撤销/重做交给自建栈（原生栈在切章/重开后不可用）
    if (mod && key === 'z') {
      event.preventDefault();
      if (event.shiftKey) this.redoEdit();
      else this.undoEdit();
      return true;
    }
    if (mod && key === 'y') {
      event.preventDefault();
      this.redoEdit();
      return true;
    }
    if (mod && key === 'f') {
      event.preventDefault();
      this.openFindBar(false);
      return true;
    }
    if (mod && key === 'h') {
      event.preventDefault();
      this.openFindBar(true);
      return true;
    }
    if (event.key === 'Escape') {
      if (this.findBar) {
        event.preventDefault();
        this.closeFindBar();
        return true;
      }
      // E-07：专注模式下 Esc 直接退出
      if (this.isFocusMode()) {
        event.preventDefault();
        this.toggleFocusMode(false);
        return true;
      }
    }
    return false;
  }

  /**
   * 打开查找条（已打开则只聚焦，不重复渲染）。
   *
   * @param withReplace - 是否同时展开替换行
   */
  private openFindBar(withReplace: boolean): void {
    if (this.findBar) {
      this.findBar.input.focus();
      this.findBar.input.select();
      if (withReplace) this.findBar.setReplaceVisible(true);
      return;
    }
    const host = this.editorWrapEl;
    if (!host) return;
    this.findBar = renderFindBar(host, {
      onQueryChange: (query, options) => {
        this.currentFindOptions = options;
        this.recomputeMatches(query);
      },
      onNavigate: direction => this.navigateMatch(direction),
      onReplaceOne: replacement => this.replaceCurrentMatch(replacement),
      onReplaceAll: replacement => this.replaceAllMatches(replacement),
      onClose: () => this.closeFindBar(),
    });
    if (withReplace) this.findBar.setReplaceVisible(true);
    // 用选中文本预填查找词（选中后 Ctrl+F 是最自然的入口）
    const selected = this.getSelectedText();
    if (selected && selected.length <= 120) {
      this.findBar.input.value = selected;
      this.recomputeMatches(selected);
    }
    this.findBar.input.focus();
    this.findBar.input.select();
    this.updateFindCounter();
  }

  /** 关闭查找条并清除高亮 */
  private closeFindBar(): void {
    if (!this.findBar) return;
    this.findBar.root.remove();
    this.findBar = null;
    this.currentMatches = [];
    this.currentMatchIndex = -1;
    this.rightEditor?.focus();
  }

  /** 编辑器当前选中的文本（无选中返回空串） */
  private getSelectedText(): string {
    const editor = this.rightEditor;
    if (!editor) return '';
    const start = editor.selectionStart ?? 0;
    const end = editor.selectionEnd ?? 0;
    return end > start ? editor.value.slice(start, end) : '';
  }

  /**
   * 重新计算命中并刷新计数。
   *
   * @param query - 查找词
   */
  private recomputeMatches(query: string): void {
    const text = this.rightEditor?.value ?? '';
    this.currentMatches = findMatches(text, query, this.currentFindOptions);
    // 保持当前命中位置：按光标重新定位
    const cursor = this.rightEditor?.selectionStart ?? 0;
    this.currentMatchIndex = this.currentMatches.length > 0
      ? Math.max(0, nextMatchIndex(this.currentMatches, cursor - 1, 1))
      : -1;
    // 实时高亮首个命中的选区，让用户看到结果在哪
    if (this.currentMatchIndex >= 0 && this.currentMatches[this.currentMatchIndex]) {
      const match = this.currentMatches[this.currentMatchIndex];
      this.rightEditor?.setSelectionRange(match.start, match.end);
    }
    this.updateFindCounter();
  }

  /** 刷新命中计数文案 */
  private updateFindCounter(): void {
    if (!this.findBar) return;
    const total = this.currentMatches.length;
    const current = this.currentMatchIndex >= 0 ? this.currentMatchIndex + 1 : 0;
    this.findBar.counter.setText(total === 0 ? '0/0' : `${current}/${total}`);
    this.findBar.counter.toggleClass('nw-cowrite-findbar-counter-empty', total === 0);
  }

  /**
   * 跳到下一个/上一个命中。
   *
   * @param direction - 1 下一个 / -1 上一个
   */
  private navigateMatch(direction: 1 | -1): void {
    const editor = this.rightEditor;
    if (!editor || this.currentMatches.length === 0) return;
    const cursor = this.currentMatchIndex >= 0 ? this.currentMatches[this.currentMatchIndex].start : (editor.selectionStart ?? 0);
    // direction=1 时从「当前命中之后」开始找，避免原地不动
    const from = direction === 1 ? cursor + 1 : cursor - 1;
    const index = nextMatchIndex(this.currentMatches, from, direction);
    this.currentMatchIndex = index;
    const match = this.currentMatches[index];
    if (!match) return;
    editor.focus();
    editor.setSelectionRange(match.start, match.end);
    // 让命中行进入可视区（textarea 无 scrollIntoView，按行号估算）
    const lineIndex = editor.value.slice(0, match.start).split('\n').length - 1;
    const lineHeight = 24;
    const targetTop = Math.max(0, lineIndex * lineHeight - editor.clientHeight / 2);
    editor.scrollTop = targetTop;
    this.updateFindCounter();
  }

  /**
   * 替换当前命中。
   *
   * @param replacement - 替换文本
   */
  private replaceCurrentMatch(replacement: string): void {
    const editor = this.rightEditor;
    if (!editor || this.currentMatchIndex < 0) return;
    const match = this.currentMatches[this.currentMatchIndex];
    if (!match) return;
    const result = replaceOne(editor.value, match, replacement);
    this.applyTextEdit({ text: result.text, selectionStart: result.cursor, selectionEnd: result.cursor });
    // 正文已变，按同一查找词重算命中（保持继续替换的可用性）
    if (this.findBar) this.recomputeMatches(this.findBar.input.value);
  }

  /**
   * 全部替换。
   *
   * @param replacement - 替换文本
   */
  private replaceAllMatches(replacement: string): void {
    const editor = this.rightEditor;
    if (!editor || this.currentMatches.length === 0) return;
    const count = this.currentMatches.length;
    const result = replaceAll(editor.value, this.currentMatches, replacement);
    this.applyTextEdit({ text: result.text, selectionStart: 0, selectionEnd: 0 });
    if (this.findBar) this.recomputeMatches(this.findBar.input.value);
    showSuccessNotice(t('cowrite.replacedCount', { count }), { timeout: 2500 });
  }

  /**
   * 视图级 Ctrl+S 兜底：焦点不在正文编辑器时也要保存。
   *
   * @param event - 键盘事件
   */
  private handleViewSaveShortcut(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    if (event.key.toLowerCase() !== 's') return;
    if (isImeComposingEvent(event)) return;
    if (event.target === this.rightEditor) return; // 编辑器层已处理（还要走建议/联想等状态机）
    event.preventDefault();
    void this.saveFromShortcut();
  }

  /**
   * Ctrl+S 的统一动作：先存撤销快照，再落盘。
   *
   * 协同视图的撤销栈是自己维护的（不是浏览器 textarea 原生栈），
   * 所以这里比单元写作台多一步快照；两者共用的是「提示文案 + 时长」。
   */
  private async saveFromShortcut(): Promise<void> {
    this.pushHistorySnapshot(true);
    await this.saveBody(true);
  }

  /**
   * 处理编辑器快捷键（Tab 建议/格式命令）。
   *
   * @param event - 事件
   */
  async handleEditorKeydown(event: KeyboardEvent) {
    // P1-15（v4.27）：中文输入法组合期间不拦截任何按键，
    // 否则 Tab/数字键会被当成「接受建议」，候选词被打断。
    if (isImeComposingEvent(event)) return;
    // E-01：查找/替换优先（Ctrl+F 不落到 Obsidian 全局搜索）
    if (this.handleFindShortcut(event)) return;
    if (this.handleMarkdownShortcut(event)) return;
    const action = resolveEditorShortcut(event, {
      hasGhost: !!this.ghostSuggestion,
      isSuggesting: this.isSuggesting,
      suggestionCount: this.currentSuggestions.length,
    });
    if (action.kind === 'none') return;
    event.preventDefault();
    switch (action.kind) {
      case 'accept-ghost':
        if (this.ghostSuggestion) await this.handleAcceptSuggestion(this.ghostSuggestion);
        return;
      case 'accept-index':
        await this.acceptByIndex(action.index);
        return;
      case 'suggest':
        await this.handleTabSuggest(action.force);
        return;
      case 'association':
        await this.handleAssociationSuggest();
        return;
      case 'history':
        this.handleOpenHistory();
        return;
      case 'rewrite':
        void this.handleRewriteSelection();
        return;
      case 'save':
        await this.saveFromShortcut();
        return;
      case 'focus-hint':
        this.hintInput.focus();
        return;
      case 'escape':
        this.currentSuggestions = [];
        this.currentRecord = null;
        this.renderEmptySuggestions("\u5DF2\u53D6\u6D88\u5F53\u524D\u5EFA\u8BAE\u3002\u6309 Tab / Ctrl+J \u91CD\u65B0\u751F\u6210\u3002");
        return;
    }
  }
  /**
   * 触发 Tab 建议生成。
   *
   * @param force = false - 参数
   */
  async handleTabSuggest(force = false) {
    await runTabSuggest(this.suggestionFlowHost(), force);
  }

  /** 建议流程宿主：状态通过 getter/setter 与视图字段同步。 */
  private suggestionFlowHost(): SuggestionFlowHost {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- 宿主对象用 getter 实时读视图字段，必须闭包捕获视图实例，不能改成箭头函数
    const view = this;
    return {
      get project() { return view.project; },
      get volume() { return view.volume; },
      get chapterNum() { return view.chapterNum; },
      get rightEditor() { return view.rightEditor; },
      get cursorHint() { return view.cursorHint; },
      canColdStart: () => view.canColdStart(),
      get isSuggesting() { return view.isSuggesting; },
      get lastSuggestAt() { return view.lastSuggestAt; },
      get suggestAbortController() { return view.suggestAbortController; },
      get suggestProgressEmitter() { return view.suggestProgressEmitter; },
      get suggestEtaDisplay() { return view.suggestEtaDisplay ?? null; },
      get suggestBtn() { return view.suggestBtn ?? null; },
      get timeEstimator() { return view.timeEstimator ?? null; },
      get facade() { return view.facade; },
      setSuggesting: value => { view.isSuggesting = value; },
      setLastSuggestAt: at => { view.lastSuggestAt = at; },
      setSuggestAbortController: controller => { view.suggestAbortController = controller; },
      setSuggestProgressEmitter: emitter => { view.suggestProgressEmitter = emitter; },
      beginSuggestionEpoch: () => view.beginSuggestionEpoch(),
      isCurrentSuggestionEpoch: epoch => view.isCurrentSuggestionEpoch(epoch),
      isSuggestRequestOwner: signal => view.isSuggestRequestOwner(signal),
      clearStaleSuggestions: () => view.clearStaleSuggestions(),
      renderSuggestionLoading: () => view.renderSuggestionLoading(),
      simulateStepDelay: (ms, signal) => view.simulateStepDelay(ms, signal),
      updateStreamingPreview: (index, cumulative) => view.updateStreamingPreview(index, cumulative),
      clearStreamingPreview: () => view.clearStreamingPreview(),
      renderSuggestionCards: suggestions => view.renderSuggestionCards(suggestions),
      renderStreamingSuggestionCard: (direction, style, index, currentText, isStreaming) => view.renderStreamingSuggestionCard(direction, style, index, currentText, isStreaming),
      showKnowledgeInjectionNotice: () => view.showKnowledgeInjectionNotice(),
      renderEmptySuggestions: message => view.renderEmptySuggestions(message),
      retrySuggestion: () => view.retrySuggestion(),
      openRefillModal: type => view.openRefillModal(type),
      setCurrentSuggestions: suggestions => { view.currentSuggestions = suggestions; },
      setCurrentRecord: record => { view.currentRecord = record; },
      setLastSuggestParams: params => { view.lastSuggestParams = params; },
      setLastSuggestError: error => { view.lastSuggestError = error; },
      getSuggestionStatusText: () => view.suggestionStatusText ?? null,
      getSuggestionContent: () => view.suggestionContent,
      showSuggestionPanel: () => view.showSuggestionPanel(),
      updateStartButtonState: () => view.updateStartButtonState(),
    };
  }

  private async simulateStepDelay(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => resolve(), ms);
      signal.addEventListener('abort', () => {
        window.clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      }, { once: true });
    });
  }

  /**
   * 打开「渠道 → 模型」选择弹层（2026-12-02 替代原来的本地/云端二态切换）。
   *
   * 原实现只在 local/cloud 之间翻转，云端固定用 `coWriteCloudProvider`，
   * 已接入的多渠道多模型没有选择入口，表现为「多模型只能用这一个」。
   */
  handleModelToggle() {
    const settings = this.facade.settings;
    const providers = this.plugin.getAllProviders();
    new ModelPickerModal(this.app, providers, settings, {
      onPick: (channelId, model, isLocal) => {
        void this.applyModelSelection(channelId, model, isLocal);
      },
    }).open();
  }

  /**
   * 应用模型选择：写设置、清残留、刷新按钮、按需提示缺 Key。
   *
   * @param channelId - 渠道 ID
   * @param model - 模型名（空串表示跟随渠道默认）
   * @param isLocal - 是否本地渠道
   */
  private async applyModelSelection(channelId: string, model: string, isLocal: boolean): Promise<void> {
    const settings = this.facade.settings;
    Object.assign(settings, buildSelectionPatch(channelId, model, isLocal));
    await this.plugin.saveSettings();
    this.updateModelToggleBtn();

    if (isLocal) {
      if (!resolveCoWriteLocalModel(settings)) {
        showWarningNotice(t('cowrite.localModelMissing'), { timeout: 5000 });
      }
    } else {
      const apiKey = settings.providerKeys?.[channelId] || '';
      if (!apiKey) {
        showWarningNotice(t('cowrite.providerKeyMissing', { provider: channelId }), { timeout: 5000 });
      }
    }
    showSuccessNotice(
      t('cowrite.switchedModel', { mode: isLocal ? t('cowrite.modeLocal') : t('cowrite.modeCloud') }),
      { timeout: 2000 },
    );
  }

  /** v7.2: 更新模型切换按钮文字（显示「渠道 · 模型」，见 model-picker.ts） */
  updateModelToggleBtn() {
    if (!this.modelToggleBtn) return;
    this.modelToggleBtn.textContent = buildPickerButtonLabel(
      this.facade.settings,
      this.plugin.getAllProviders(),
      {
        local: t('cowrite.panel.modelLocal'),
        unset: t('cowrite.panel.modelUnset'),
        localModel: t('cowrite.panel.modelLocalBtn'),
      },
    );
  }

  /** 切换精准模式 */
  async togglePrecisionMode() {
    const current = this.facade.settings.precisionMode || false;
    const enabled = !current;
    this.facade.settings.precisionMode = enabled;
    await this.plugin.saveSettings();
    this.facade.setPrecisionMode(enabled);
    this.updatePrecisionModeBtn();
    showSuccessNotice(enabled ? t('cowrite.precisionOn') : t('cowrite.precisionOff'), { timeout: 2000 });
  }

  /** 更新精准模式按钮文字和高亮 */
  updatePrecisionModeBtn() {
    if (!this.precisionModeBtn) return;
    const enabled = this.facade.settings.precisionMode || false;
    if (enabled) {
      this.precisionModeBtn.textContent = t('cowrite.precisionOnBtn');
      this.precisionModeBtn.addClass('nw-precision-on');
    } else {
      this.precisionModeBtn.textContent = t('cowrite.precisionBtn');
      this.precisionModeBtn.removeClass('nw-precision-on');
    }
  }

  /** v6.4: 推进到下一个未完成剧情节点 */
  async handleAdvanceNextNode() {
    const body = this.rightEditor.value;
    const progress = this.facade.getPlotProgress(body);
    if (progress.totalNodes === 0) {
      new Notice(t("cowrite.noPlotNodes"));
      return;
    }
    if (progress.allCompleted) {
      new Notice(t("cowrite.allNodesDone"));
      return;
    }
    const node = progress.nextNode;
    const hintParts: string[] = [];
    if (node?.goal) hintParts.push(t('cowrite.nodeHintGoal', { goal: node.goal }));
    if (node?.location) hintParts.push(t('cowrite.nodeHintLocation', { location: node.location }));
    if (node?.characters) hintParts.push(t('cowrite.nodeHintCharacters', { characters: node.characters }));
    if (node?.conflict) hintParts.push(t('cowrite.nodeHintConflict', { conflict: node.conflict }));
    const savedHint = this.cursorHint;
    this.cursorHint = hintParts.join("；");
    try {
      await this.handleTabSuggest(true);
    } finally {
      this.cursorHint = savedHint;
    }
  }

  /** v6.4: 根据当前节点进度更新"推进下一节点"按钮文字 */
  updateNextNodeButton() {
    if (!this.nextNodeBtn) return;
    const body = this.rightEditor.value;
    const progress = this.facade.getPlotProgress(body);
    let text: string;
    if (progress.totalNodes === 0) {
      text = t("cowrite.nodeNone");
    } else if (progress.allCompleted) {
      text = t("cowrite.nodeDone");
    } else {
      text = t('cowrite.nodeProgress', { current: progress.currentIndex + 1, total: progress.totalNodes });
    }
    this.nextNodeBtn.textContent = text;
  }
  private showSuggestionPanel() {
    this.toggleSuggestionPanel(true);
  }

  private toggleSuggestionPanel(visible: boolean) {
    if (!this.centerPanel) return;
    this.centerPanel.toggleClass('is-panel-collapsed', !visible);
    const settings = this.facade.settings;
    if (settings.coWriteSuggestionPanelVisible !== visible) {
      settings.coWriteSuggestionPanelVisible = visible;
      void this.plugin.saveSettings();
    }
  }

  private applyLayoutFromSettings() {
    if (!this.centerPanel) return;
    applyLayoutToPanel(this.centerPanel, this.facade.settings);
  }

  /** 编辑区 / 建议区 分隔条（统一原语 createPanelResizer，见 layout-assembly）。 */
  private initResizer() {
    if (!this.resizerEl || !this.centerPanel) return;
    attachPanelResizer({
      container: this.centerPanel,
      element: this.resizerEl,
      ratio: this.facade.settings.coWriteEditorWidthRatio || 0.65,
      onCommit: (percent) => {
        this.facade.settings.coWriteEditorWidthRatio = percent / 100;
        void this.plugin.saveSettings();
      },
      registerCleanup: (fn) => this.register(fn),
    });
  }

  /**
   * 渲染建议卡片列表。
   *
   * @param suggestions - 建议列表
   */
  renderSuggestionCards(suggestions: SuggestionRecord[]) {
    this.setGhostSuggestion(null);
    this.showSuggestionPanel();
    if (this.suggestionStatusText) this.suggestionStatusText.textContent = t('cowrite.suggestionsCount', { count: suggestions.length });
    renderSuggestionCards(this.suggestionContent, suggestions, this.suggestionCardActions());
  }

  /** 组装建议卡动作宿主（采纳互斥锁仍由视图持有）。 */
  private suggestionCardActions(): SuggestionCardActions {
    return {
      onAccept: suggestion => { void this.handleAcceptSuggestion(suggestion); },
      onEdit: (suggestion, initialText) => this.handleEditSuggestion(suggestion, initialText),
      onIterate: suggestion => { void this.handleIterateSuggestion(suggestion); },
      onReject: suggestionId => this.rejectSuggestion(suggestionId),
      onContinue: async (modifiedText, suggestion, validation, editDurationMs) => {
        await this.insertTextAndRecord(modifiedText, suggestion, validation, editDurationMs);
      },
      tryBeginAccept: () => {
        if (this.acceptInFlight) return false;
        this.acceptInFlight = true;
        return true;
      },
      endAccept: () => {
        this.acceptInFlight = false;
      },
      createScoreCard: (label, value) => this.createScoreCard(label, value),
      // E-05：候选与「当前光标前正文」做行级差异，帮助判断改动范围
      computeDiff: suggestion => {
        const text = this.rightEditor?.value ?? '';
        if (!text.trim()) return null;
        const cursor = this.rightEditor?.selectionStart ?? 0;
        const before = text.slice(0, cursor);
        return diffLines(before, (before ? before.replace(/\s+$/, '') + '\n' : '') + suggestion.text);
      },
    };
  }
  // B2: 多轮迭代改写——基于单条候选做定向迭代，不重新生成整组
  /**
   * 对单条建议做迭代精修。
   *
   * @param suggestion - 建议
   */
  async handleIterateSuggestion(suggestion: SuggestionRecord) {
    const instruction = await this.promptIterateInstruction();
    if (!instruction)
      return;
    if (this.isSuggesting)
      return;
    this.isSuggesting = true;
    // Phase 3.2: 迭代与建议共用中止控制器，切章/关闭视图/新请求都会取消在途迭代
    if (this.suggestAbortController) {
      this.suggestAbortController.abort();
      this.suggestAbortController = null;
    }
    this.suggestAbortController = new AbortController();
    const signal = this.suggestAbortController.signal;
    // NBI-05: 迭代结果受代次约束，切章或新请求开始后不再写回
    const epoch = this.beginSuggestionEpoch();
    try {
      const cursor = resolveCursorPosition(this.rightEditor.selectionStart, this.rightEditor.value.length);
      const precedingText = this.rightEditor.value.slice(0, cursor);
      const iterated = await this.facade.iterateSuggestion(suggestion, instruction, precedingText, this.cursorHint, signal);
      if (signal.aborted || !this.isCurrentSuggestionEpoch(epoch)) return;
      if (!iterated) {
        showErrorNotice("\u8FED\u4EE3\u672A\u8FD4\u56DE\u65B0\u5019\u9009\uFF0C\u8BF7\u8C03\u6574\u6307\u4EE4\u540E\u91CD\u8BD5\u3002", { timeout: 2500 });
        return;
      }
      const idx = this.currentSuggestions.findIndex((s) => s.id === suggestion.id);
      if (idx >= 0)
        this.currentSuggestions[idx] = iterated;
      else
        this.currentSuggestions.push(iterated);
      if (this.currentRecord)
        this.currentRecord.suggestions = this.currentSuggestions;
      this.renderSuggestionCards(this.currentSuggestions);
      this.showKnowledgeInjectionNotice();
    } catch {
      if (signal.aborted || !this.isCurrentSuggestionEpoch(epoch)) return;
      showErrorNotice("\u8FED\u4EE3\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002", { timeout: 2500 });
    } finally {
      // 仅当控制器仍归本次迭代时复位，避免覆盖接管后的新请求状态
      if (this.suggestAbortController?.signal === signal) {
        this.suggestAbortController = null;
      }
      // NBI-05: 旧代次迭代不得清掉接管请求的进行态
      if (this.isCurrentSuggestionEpoch(epoch)) this.isSuggesting = false;
    }
  }
  // B2: 弹出输入框获取迭代指令
  /**
   * 向用户询问迭代指令。
   * @returns 指令文本或 null
   */
  promptIterateInstruction(): Promise<string | null> {
    return new Promise<string | null>((resolve) => {
      const modal = new IterateInstructionModal(this.app, (value) => resolve(value));
      modal.open();
    });
  }
  /**
   * 拒绝一条建议。
   *
   * @param suggestionId - 建议 ID
   */
  rejectSuggestion(suggestionId: string) {
    this.currentSuggestions = this.currentSuggestions.filter((s) => s.id !== suggestionId);
    if (this.ghostSuggestion?.id === suggestionId)
      this.setGhostSuggestion(null);
    if (this.currentRecord)
      this.currentRecord.suggestions = this.currentSuggestions;
    if (this.currentSuggestions.length > 0) {
      this.renderSuggestionCards(this.currentSuggestions);
    } else {
      this.renderEmptySuggestions("\u5DF2\u62D2\u7EDD\u672C\u8F6E\u5EFA\u8BAE\u3002\u6309 Tab / Ctrl+J \u91CD\u65B0\u751F\u6210\u3002");
    }
  }
  /**
   * 对选中文本做定向改写。
   */
  async handleRewriteSelection() {
    const start = this.rightEditor.selectionStart;
    const end = this.rightEditor.selectionEnd;
    if (start === end) {
      new Notice("\u8BF7\u5148\u9009\u4E2D\u9700\u8981\u6539\u5199\u7684\u6587\u672C\uFF0C\u518D\u6309 Ctrl+Shift+R\u3002", 2500);
      return;
    }
    if (this.isSuggesting)
      return;
    this.isSuggesting = true;
    // NBI-06: 改写与建议共用中止控制器，使「✕ 取消生成」与关闭视图对改写同样生效
    this.suggestAbortController = new AbortController();
    const signal = this.suggestAbortController.signal;
    // NBI-05: 改写结果同样受代次约束，切章后不再写回
    const epoch = this.beginSuggestionEpoch();
    // RG-02: 改写期间不允许接受上一轮建议
    this.clearStaleSuggestions();
    this.renderSuggestionLoading();
    const selectedText = this.rightEditor.value.slice(start, end);
    const beforeContext = this.rightEditor.value.slice(0, start);
    const afterContext = this.rightEditor.value.slice(end);
    // 记下改写区间：候选生成后用户可能点/移动到别处，采纳时必须替换这里
    this.pendingRewriteRange = { start, end, originalText: selectedText };
    this.currentRecord = {
      id: `rewrite_${Date.now()}`,
      triggerText: beforeContext.slice(-200),
      cursorPosition: start,
      suggestions: [],
      humanModifiedText: "",
      editDurationMs: 0,
      createdAt: Date.now()
    };
    try {
      const suggestions = await this.facade.rewriteSelection(
        selectedText,
        beforeContext,
        afterContext,
        this.cursorHint,
        3,
        (index, cumulative) => {
          if (signal.aborted || !this.isCurrentSuggestionEpoch(epoch)) return;
          this.updateStreamingPreview(index, cumulative);
        },
        signal
      );
      if (signal.aborted || !this.isCurrentSuggestionEpoch(epoch)) {
        // 改写未产出：区间作废，避免后续普通建议误用
        this.pendingRewriteRange = null;
        if (this.isSuggestRequestOwner(signal)) {
          this.clearStreamingPreview();
          if (this.suggestionStatusText) this.suggestionStatusText.textContent = t("cowrite.genCancelled");
        }
        return;
      }
      this.currentSuggestions = suggestions;
      this.currentRecord.suggestions = suggestions;
      if (suggestions.length === 0) {
        this.pendingRewriteRange = null;
        this.renderEmptySuggestions("\u6CA1\u6709\u751F\u6210\u6539\u5199\u5019\u9009\u3002\u53EF\u4EE5\u8C03\u6574\u9009\u533A\u6216\u4E34\u65F6\u6307\u4EE4\u540E\u91CD\u8BD5\u3002");
        return;
      }
      this.renderSuggestionCards(suggestions);
      this.showKnowledgeInjectionNotice();
    } catch (e) {
      this.pendingRewriteRange = null;
      if (signal.aborted || !this.isCurrentSuggestionEpoch(epoch)) {
        if (this.isSuggestRequestOwner(signal)) {
          this.clearStreamingPreview();
          if (this.suggestionStatusText) this.suggestionStatusText.textContent = t("cowrite.genCancelled");
        }
        return;
      }
      log.warn("[CoWritingView] \u9009\u533A\u6539\u5199\u5931\u8D25:", e);
      // RG-02: 失败时清理未完成的流式骨架，避免残留半成品状态
      this.clearStreamingPreview();
      this.renderEmptySuggestions("\u9009\u533A\u6539\u5199\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002");
    } finally {
      // NBI-05/06: 仅当控制器仍归本次改写时复位，避免覆盖接管后的新请求状态
      if (this.suggestAbortController?.signal === signal) {
        this.isSuggesting = false;
        this.suggestAbortController = null;
      }
    }
  }
  /**
   * 把大纲节点展开为正文建议。
   */
  handleOutlineExpand() {
    const start = this.rightEditor.selectionStart;
    const end = this.rightEditor.selectionEnd;
    const selectedText = this.rightEditor.value.slice(start, end);
    const allText = this.rightEditor.value;
    const sourceText = selectedText || allText;
    const hasSelection = end > start;

    const modal = new OutlineExpandModal(this.app, this.plugin, sourceText, {
      mode: selectedText ? 'paragraph' : 'chapter',
      targetWords: selectedText ? Math.max(500, Math.floor(selectedText.length * 2)) : 3000,
      // 正文为空时，弹窗回退读取本章 Scene 展开，避免左栏空白无法扩写
      chapterContext: {
        project: this.project,
        volumeNum: parseInt(this.volume.replace(/[^\d]/g, '')) || 1,
        chapterNum: this.chapterNum,
      },
      // 写回语义与命令面板一致：有选区 → 替换该区间；整章扩写 → 整篇替换。
      // 必须走 applyProgrammaticEdit（唯一程序化改写入口），否则快照/高亮/光标不刷新，
      // 且自动保存只挂在 input 上会导致切章丢字。
      onApply: (text: string) => {
        const value = this.rightEditor.value;
        if (!hasSelection) {
          this.applyProgrammaticEdit(text, text.length, 'outline-expand');
          return;
        }
        // 选区在弹窗打开后被改动时退化为光标插入，避免把结果写到用户没看的地方
        if (value.slice(start, end) !== selectedText) {
          const caret = this.rightEditor.selectionStart ?? value.length;
          this.applyProgrammaticEdit(
            `${value.slice(0, caret)}${text}${value.slice(caret)}`,
            caret + text.length,
            'outline-expand',
          );
          return;
        }
        this.applyProgrammaticEdit(
          `${value.slice(0, start)}${text}${value.slice(end)}`,
          start + text.length,
          'outline-expand',
        );
      },
    });
    modal.open();
  }
  /**
   * 生成联想/关联建议。
   */
  async handleAssociationSuggest() {
    if (this.isAssociating || this.isSuggesting)
      return;
    // UX 修复：未绑定章节时引擎未初始化，避免空等
    if (!this.project || !this.volume || !this.chapterNum) {
      new Notice(t("cowrite.needChapterForSuggest"), 3e3);
      return;
    }
    if (!this.rightEditor.value.trim() && !this.canColdStart()) {
      new Notice(t("cowrite.needBodyOrScene"), 5000);
      return;
    }
    this.isAssociating = true;
    // 联想归属用独立令牌：其它流程递增 suggestionEpoch 不应让本次 finally 跳过复位
    const associationToken = ++this.associationSeq;
    // Phase 3.2: 联想与建议共用中止控制器，切章/关闭视图/新请求都会取消在途联想
    if (this.suggestAbortController) {
      this.suggestAbortController.abort();
      this.suggestAbortController = null;
    }
    this.suggestAbortController = new AbortController();
    const signal = this.suggestAbortController.signal;
    // NBI-05: 联想结果受代次约束，切章后不再写回
    const epoch = this.beginSuggestionEpoch();
    // RG-02: 联想开始即作废旧候选，避免联想期间 Ctrl+1~3 插入上一轮建议
    this.clearStaleSuggestions();
    this.renderAssociationLoading();
    const cursor = resolveCursorPosition(this.rightEditor.selectionStart, this.rightEditor.value.length);
    try {
      const associations = await this.facade.suggestAssociation(cursor, this.rightEditor.value, "manual", signal);
      if (signal.aborted || !this.isCurrentSuggestionEpoch(epoch)) return;
      // 联想不经过知识注入收口，这里同样要复查同人设定是否已失效
      this.warnFanficRulesOnce();
      if (associations.length === 0) {
        this.renderEmptySuggestions("\u6682\u65F6\u6CA1\u6709\u8054\u60F3\u5230\u5408\u9002\u7EED\u5199\u3002\u53EF\u4EE5\u591A\u5199\u4E00\u53E5\uFF0C\u6216\u7528 Tab \u751F\u6210\u65B9\u5411\u5EFA\u8BAE\u3002");
        return;
      }
      this.currentSuggestions = associations.map((association, index) => associationToSuggestion(association, index));
      this.currentRecord = {
        id: `assoc_${Date.now()}`,
        triggerText: this.rightEditor.value.slice(Math.max(0, cursor - 200), cursor),
        cursorPosition: cursor,
        suggestions: this.currentSuggestions,
        humanModifiedText: "",
        editDurationMs: 0,
        createdAt: Date.now()
      };
      this.setGhostSuggestion(this.currentSuggestions[0] || null);
      this.renderAssociationCards(associations, this.currentSuggestions);
    } catch (e) {
      if (signal.aborted || !this.isCurrentSuggestionEpoch(epoch)) return;
      log.warn("[CoWritingView] \u8054\u60F3\u8F93\u5165\u5931\u8D25:", e);
      this.showSuggestionPanel();
      if (this.suggestionStatusText) this.suggestionStatusText.textContent = t("cowrite.suggestFailed");
      this.suggestionContent.empty();
      this.suggestionContent.createDiv({ cls: "novel-writer-cowrite-error", text: "\u8054\u60F3\u8F93\u5165\u5931\u8D25\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002" });
    } finally {
      // 仅当控制器仍归本次联想时复位，避免覆盖接管后的新请求状态
      if (this.suggestAbortController?.signal === signal) {
        this.suggestAbortController = null;
      }
      // 只要没有更晚的联想接管，就必须复位；旧实现挂在 suggestionEpoch 上，
      // 联想期间按一次 Tab 就永久卡住联想与幽灵建议
      if (associationToken === this.associationSeq) this.isAssociating = false;
    }
  }
  /**
   * 渲染联想建议卡片。
   *
   * @param associations - 关联列表
   * @param suggestions - 建议列表
   */
  renderAssociationCards(associations: AssociationSuggestion[], suggestions: SuggestionRecord[]) {
    this.showSuggestionPanel();
    if (this.suggestionStatusText) this.suggestionStatusText.textContent = t('cowrite.suggestionsFromContext', { count: suggestions.length });
    renderAssociationCards(this.suggestionContent, associations, suggestions, this.suggestionCardActions());
  }
  /**
   * 渲染联想加载态。
   */
  renderAssociationLoading() {
    this.showSuggestionPanel();
    if (this.suggestionStatusText) this.suggestionStatusText.textContent = t("cowrite.suggesting");
    renderAssociationLoading(this.suggestionContent);
  }
  /**
   * 按序号采纳建议。
   *
   * @param index - 索引
   */
  async acceptByIndex(index: number) {
    // RG-02: 生成/改写进行中时 currentSuggestions 可能仍是上一轮残留，禁止按索引接受
    if (this.isSuggesting) return;
    // 采纳进行中：Tab/Ctrl+1 连发时第二次不能把同一段文本再插一遍
    if (this.acceptInFlight) return;
    const suggestion = this.currentSuggestions[index];
    if (suggestion)
      await this.handleAcceptSuggestion(suggestion);
  }
  /**
   * 采纳建议并写入正文。
   *
   * @param suggestion - 建议
   */
  async handleAcceptSuggestion(suggestion: SuggestionRecord) {
    // 双击「接受」与连按 Tab 都走这里：异步窗口期（历史落盘/预览/指标评估）内必须互斥
    if (this.acceptInFlight) return;
    this.acceptInFlight = true;
    try {
      await this.insertTextAndRecord(suggestion.text, suggestion, void 0, 0);
    } finally {
      this.acceptInFlight = false;
    }
  }
  /**
   * 编辑建议后再采纳。
   *
   * @param suggestion - 建议
   * @param initialText - 参数
   */
  handleEditSuggestion(suggestion: SuggestionRecord, initialText?: string) {
    const startedAt = Date.now();
    const modal = new SuggestionEditModal(
      this.app,
      suggestion,
      initialText || suggestion.text,
      async (modifiedText) => {
        const context = this.getContextBeforeCursor(500);
        this.renderValidationLoading();
        try {
          const validation = await this.facade.validateEdit(modifiedText, suggestion, context);
          this.renderValidationResult(validation, modifiedText, suggestion, Date.now() - startedAt);
        } catch (e) {
          // 旧实现没有 catch：验证请求失败后建议面板永远停在「验证中…」，
          // 原候选卡片也已被 renderValidationLoading 清空，只能重新生成才能恢复。
          log.warn("[CoWritingView] 建议验证失败:", e);
          this.showSuggestionPanel();
          if (this.suggestionStatusText) this.suggestionStatusText.textContent = t("cowrite.validateFailed");
          this.suggestionContent.empty();
          const box = this.suggestionContent.createDiv({ cls: "nw-cowrite-error-card novel-writer-cowrite-error" });
          box.createDiv({ cls: "nw-cowrite-error-card__text", text: t("cowrite.validateRequestFailed") });
          const actions = box.createDiv({ cls: "nw-cowrite-error-card__actions" });
          const retry = actions.createEl("button", { text: t("cowrite.retryValidate"), cls: "nw-btn nw-btn-primary" });
          retry.addEventListener("click", () => this.handleEditSuggestion(suggestion, modifiedText));
          const dismiss = actions.createEl("button", { text: t("cowrite.backToSuggestions"), cls: "nw-btn nw-btn-ghost" });
          dismiss.addEventListener("click", () => this.renderSuggestionCards(this.currentSuggestions));
        }
      },
      resolveNodeDoc(this.containerEl) ?? undefined
    );
    // v4.79.0：记录抽屉句柄（关闭视图时一并关闭；popout 下挂到视图所属窗口）
    this.suggestionEditModal?.close();
    this.suggestionEditModal = modal;
    modal.open();
  }
  /**
   * 渲染编辑校验结果。
   *
   * @param validation - 校验结果
   * @param modifiedText - 修改后文本
   * @param suggestion - 建议
   * @param editDurationMs - 编辑耗时（毫秒）
   */
  renderValidationResult(validation: EditValidation, modifiedText: string, suggestion: SuggestionRecord, editDurationMs: number) {
    this.showSuggestionPanel();
    const degraded = validation.degraded === true;
    if (this.suggestionStatusText) {
      this.suggestionStatusText.textContent = degraded ? t("cowrite.validateStatusFail") : (validation.isValid ? t("cowrite.validatePassed") : t("cowrite.validateRisky"));
    }
    renderValidationResult(this.suggestionContent, validation, modifiedText, suggestion, editDurationMs, this.suggestionCardActions());
  }
  /**
   * 插入文本并记录编辑交互。
   *
   * @param text - 文本内容
   * @param suggestion - 建议
   * @param validation - 校验结果
   * @param editDurationMs - 编辑耗时（毫秒）
   */
  async insertTextAndRecord(text: string, suggestion: SuggestionRecord, validation: EditValidation | undefined, editDurationMs: number) {
    // NBI-05: 记录接受时的代次，收尾时若已开始新一轮生成则不得覆盖其面板
    const epoch = this.suggestionEpoch;
    const editor = this.rightEditor;
    // 改写候选优先替换发起改写时的那段选区；普通建议用当前光标/选区
    const resolved = resolveInsertRange({
      text: editor.value,
      selectionStart: editor.selectionStart,
      selectionEnd: editor.selectionEnd,
      pendingRewrite: this.pendingRewriteRange,
    });
    if (resolved.staleRewrite) {
      // 原文在候选生成后被改动：宁可不应用，也不能覆盖用户新写的内容
      this.pendingRewriteRange = null;
      showWarningNotice(t("cowrite.rewriteSourceChanged"), { timeout: 4000 });
      this.finalizeAcceptedInsert(epoch);
      return;
    }
    const before = editor.value.slice(0, resolved.start);
    const after = editor.value.slice(resolved.end);
    const replacesSelection = resolved.end > resolved.start;
    const insertText = replacesSelection || text.startsWith("\n") || before.endsWith("\n") || before.length === 0 ? text : `
${text}`;
    const nextText = before + insertText + after;
    const newCursor = resolved.start + insertText.length;
    // 先取快照再清空候选：历史记录里的 suggestions 需要生成时那一轮
    const record = {
      ...this.currentRecord || {
        id: `rec_${Date.now()}`,
        triggerText: before.slice(-200),
        cursorPosition: resolved.start,
        suggestions: this.currentSuggestions,
        createdAt: Date.now()
      },
      chosenSuggestionId: suggestion.id,
      humanModifiedText: text,
      validationResult: validation,
      editDurationMs,
      acceptedAt: Date.now()
    };
    this.pendingRewriteRange = null;
    // 同步清空候选：后面的 await（历史落盘 / 预览 / 指标评估）窗口期内
    // 不能再按 Ctrl+1 或点「接受」拿到同一条
    this.currentSuggestions = [];
    this.setGhostSuggestion(null);
    this.applyProgrammaticEdit(nextText, newCursor, resolved.fromPendingRewrite ? t('cowrite.applySourceRewrite') : t('cowrite.applySourceSuggest'));
    this.facade.recordInteraction(record);
    this.facade.syncEditRecord(record);
    this.facade.syncEditorCursor(newCursor);
    this.facade.syncChapterContent(nextText, nextText.trim().length);
    this.suggestionHistory.push(record);
    if (this.suggestionHistory.length > 20) this.suggestionHistory.shift();
    await this.historyStore.persistSuggestionHistory();
    this.updateStartButtonState();
    await this.refreshPreview(true);
    await this.refreshMetrics(false);
    this.liveAnalysis.scheduleRefresh("insert");
    this.finalizeAcceptedInsert(epoch);
  }

  /** NBI-05: 接受后的收尾；代次已变化说明期间开始了新一轮生成，保留其进度面板 */
  private finalizeAcceptedInsert(epoch: number): void {
    if (!this.isCurrentSuggestionEpoch(epoch)) return;
    this.currentSuggestions = [];
    this.setGhostSuggestion(null);
    this.currentRecord = null;
    this.renderEmptySuggestions("\u5DF2\u63D2\u5165\u3002\u7EE7\u7EED\u5199\u4F5C\u540E\u6309 Tab \u751F\u6210\u4E0B\u4E00\u8F6E\u4E3B\u5EFA\u8BAE\uFF1B\u6709\u5EFA\u8BAE\u65F6 Tab \u4F1A\u76F4\u63A5\u63A5\u53D7\u7B2C\u4E00\u6761\u3002");
  }
  /** 取消已排队的尾随渲染（强制刷新会立即渲染，视图关闭时也不能留定时器） */
  private clearPreviewTimer(): void {
    if (this.previewTimer !== null) {
      window.clearTimeout(this.previewTimer);
      this.previewTimer = null;
    }
  }
  /** 在节流窗口剩余时间后补一次渲染（连续输入只保留最后一次） */
  private schedulePreviewFlush(delay: number): void {
    this.clearPreviewTimer();
    this.previewTimer = window.setTimeout(() => {
      this.previewTimer = null;
      void this.refreshPreview(false);
    }, delay);
  }
  /**
   * 刷新预览。
   *
   * @param force - 是否强制
   */
  async refreshPreview(force: boolean) {
    const now = Date.now();
    if (!force && now - this.lastPreviewAt < 500) {
      // 节流窗口内不能直接丢弃：最后一次输入往往就落在这里，丢了下一次输入前预览会一直落后
      this.schedulePreviewFlush(500 - (now - this.lastPreviewAt));
      return;
    }
    this.clearPreviewTimer();
    this.lastPreviewAt = now;
    const token = ++this.previewSeq;
    // 全量重渲染会重建 DOM 并把 scrollTop 归零：先记锚点，渲染后恢复
    const scrollSnapshot = this.previewContent
      ? captureScrollSnapshot(this.previewContent.scrollTop, this.previewContent.scrollHeight, this.previewContent.clientHeight)
      : null;
    const content = this.rightEditor?.value?.trim() || '';
    if (!content) {
      this.previewContent.empty();
      this.previewContent.createDiv({ cls: "novel-writer-cowrite-empty", text: "\u6B63\u6587\u9884\u89C8\u4F1A\u5728\u8FD9\u91CC\u5B9E\u65F6\u540C\u6B65\u3002" });
      return;
    }
    // v4.76.0：`MarkdownRenderer.renderMarkdown` 自 1.4 起弃用（官方审查会报），
    // 换成新签名 render(app, markdown, el, sourcePath, component)；异步语义不变，
    // 仍先渲染到 detached 容器，代次匹配才整体搬运。
    //
    // `ownerDocument.createDiv()` 会把元素**挂到该 document 的 body**，而 popout/
    // 视图重建期间 body 可能已被替换，导致
    // `HierarchyRequestError: Only one element on document allowed`
    // （真实实例实测加载期连报 63 次）。
    // 用 obsidian 导出的 `createDiv()`：创建**游离元素**（不挂父节点），
    // MarkdownRenderer 往里 appendChild 完全合法，也不污染 document。
    const staging = createDiv();
    await MarkdownRenderer.render(this.app, content, staging, this.getBodyPath(), this);
    if (token !== this.previewSeq) return;
    this.previewContent.empty();
    while (staging.firstChild) {
      this.previewContent.appendChild(staging.firstChild);
    }
    this.applyHighlightsToDOM();
    if (scrollSnapshot) {
      this.previewContent.scrollTop = resolveRestoredScrollTop(
        scrollSnapshot,
        this.previewContent.scrollHeight,
        this.previewContent.clientHeight,
      );
    }
  }
  /** v6.4: 在已渲染的预览 DOM 中搜索质量问题文字并高亮 */
  private applyHighlightsToDOM() {
    applyQualityHighlights(this.previewContent, this.qualityIssues, {
      showPopup: (e, issue) => this.showQualityPopup(e, issue),
      hidePopup: () => this.hideQualityPopup(),
      showContextMenu: (e, issue) => this.showQualityContextMenu(e, issue),
    });
  }
  /**
   * 刷新指标。
   *
   * @param force - 是否强制
   */
  async refreshMetrics(force: boolean) {
    return runMetricsRefresh(this.metricsRefreshHost(), force);
  }
  /** 指标刷新宿主：状态读写经 getter/setter 转发，编排逻辑在 metrics-refresh。 */
  private metricsRefreshHost(): MetricsRefreshHost {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- 宿主对象用 getter 实时读视图字段，必须闭包捕获视图实例，不能改成箭头函数
    const view = this;
    return {
      getProject: () => view.project,
      getChapterNum: () => view.chapterNum,
      getEditorText: () => view.rightEditor?.value || '',
      getLastPlotEval: () => view.lastPlotEval,
      setLastPlotEval: state => { view.lastPlotEval = state; },
      getAbortController: () => view.metricsAbortController,
      setAbortController: controller => { view.metricsAbortController = controller; },
      getMetricsStatus: () => view.metricsStatus,
      setMetricsStatus: status => { view.metricsStatus = status; },
      getSessionMetrics: () => view.facade.getSession()?.currentMetrics || null,
      evaluatePlotComplete: (text, signal) => view.facade.evaluatePlotComplete(text, signal),
      adjustDirection: metrics => view.facade.adjustDirection(metrics),
      syncPlotCompletion: metrics => view.facade.syncPlotCompletion(metrics),
      updateNextNodeButton: () => view.updateNextNodeButton(),
      renderMetrics: metrics => view.renderMetrics(metrics),
      renderFloatingMetrics: () => view.renderFloatingMetrics(),
    };
  }
  /** 指标渲染宿主：字段通过 getter 实时读取。 */
  private metricsHost(): MetricsRenderHost {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- 宿主对象用 getter 实时读视图字段，必须闭包捕获视图实例，不能改成箭头函数
    const view = this;
    return {
      get metricsContainer() { return view.metricsContainer; },
      get rightEditor() { return view.rightEditor ?? null; },
      get metricsStatus() { return view.metricsStatus; },
      get project() { return view.project; },
      get volume() { return view.volume; },
      get chapterName() { return view.chapterName; },
      get targetWordCount() { return view.chapterWordGoal?.goal ?? view.facade.settings.defaultWordCount ?? 3000; },
      get saveStateText() { return view.saveStateDisplay?.textContent || "\u672A\u77E5"; },
      refreshMetrics: force => view.refreshMetrics(force),
    };
  }
  /**
   * 渲染情节完成度指标。
   *
   * @param metrics - 指标
   */
  renderMetrics(metrics: PlotCompletionMetrics) {
    renderMetricsFn(this.metricsHost(), metrics);
  }
  /**
   * 渲染指标条。
   *
   * @param label - 显示标签
   * @param value - 值
   */
  renderMetricBar(label: string, value: number) {
    renderMetricBarFn(this.metricsHost(), label, value);
  }
  /**
   * 创建评分卡。
   *
   * @param label - 显示标签
   * @param value - 值
   * @returns 元素
   */
  createScoreCard(label: string, value: number) {
    return createScoreCardFn(label, value);
  }
  /**
   * RG-02: 新一轮生成/改写/联想开始前作废旧候选与幽灵建议。
   * 中止或失败路径不会回填候选，若不清理，Ctrl+1~3 仍能插入与当前面板不符的旧建议。
   */
  private clearStaleSuggestions(): void {
    this.currentSuggestions = [];
    this.setGhostSuggestion(null);
    // 新一轮生成（Tab / 联想 / 改写 / 切章）都会先走到这里：
    // 上一轮的改写区间必须随之作废，否则普通建议会拿它去替换一段无关正文。
    this.pendingRewriteRange = null;
  }

  /** RG-02: 清理动作是否仍归属最新一次生成请求，避免旧请求误清新请求的流式骨架与进度 */
  private isSuggestRequestOwner(signal: AbortSignal): boolean {
    return this.suggestAbortController?.signal === signal;
  }

  /** NBI-05: 开启新的建议上下文代次，使所有在途异步结果失效 */
  private beginSuggestionEpoch(): number {
    return ++this.suggestionEpoch;
  }

  /** NBI-05: 异步结果是否仍属于当前建议上下文（章节 + 最近一次请求） */
  private isCurrentSuggestionEpoch(epoch: number): boolean {
    return epoch === this.suggestionEpoch;
  }

  /** NBI-05: 切章时中止在途建议/改写并复位生成态，避免旧章结果继续写入 */
  private abortActiveSuggestion(): void {
    if (this.suggestAbortController) {
      this.suggestAbortController.abort();
      this.suggestAbortController = null;
    }
    if (this.suggestProgressEmitter) {
      this.suggestProgressEmitter.cancel();
      this.suggestProgressEmitter = null;
    }
    this.isSuggesting = false;
    if (this.suggestBtn) {
      this.suggestBtn.disabled = false;
      this.updateStartButtonState();
    }
    this.clearStreamingPreview();
  }

  /**
   * 渲染建议加载态。
   */
  renderSuggestionLoading() {
    this.showSuggestionPanel();
    if (this.suggestionStatusText) this.suggestionStatusText.textContent = t("cowrite.generating");
    this.suggestionContent.empty();
    this.lastSuggestError = null;
    renderSuggestionLoading({
      container: this.suggestionContent,
      onCancel: () => this.cancelSuggestion(),
      onRetry: () => this.retrySuggestion(),
      setProgressContainer: el => { this.suggestProgressContainer = el; },
      setEtaDisplay: el => { this.suggestEtaDisplay = el; },
      setStepList: el => { this.suggestStepList = el; },
      resetStreamingCards: () => { this.streamingPreviewCards = []; },
      setStreamingContainer: el => { this.suggestStreamingContainer = el; },
      setCancelButton: el => { this.suggestCancelBtn = el; },
      setRetryButton: el => { this.suggestRetryBtn = el; },
      setErrorContainer: el => { this.suggestErrorContainer = el; },
      bindProgressEmitter: stepList => {
        if (this.suggestProgressEmitter) {
          stepList.bindEmitter(this.suggestProgressEmitter);
          this.suggestProgressEmitter.on((state: ProgressState) => {
            this.updateSuggestProgressUI(state);
          });
        }
      },
    });
  }

  /**
   * NBI-03: 展开流式候选预览骨架。
   * 首个回调（含空文本重置回调）到达时创建，容器已销毁则跳过。
   */
  private ensureStreamingPreview(): void {
    ensureStreamingPreview(this.suggestStreamingContainer, this.streamingPreviewCards);
  }

  /** NBI-03: 按候选索引更新流式文本，互不干扰 */
  private updateStreamingPreview(index: number, cumulativeText: string): void {
    this.ensureStreamingPreview();
    updateStreamingPreview(this.suggestStreamingContainer, this.streamingPreviewCards, index, cumulativeText);
  }

  /** NBI-03: 中止或异常时移除未完成的「生成中」卡片，避免 DOM 残留 */
  private clearStreamingPreview(): void {
    clearStreamingPreview(this.suggestStreamingContainer);
    this.streamingPreviewCards = [];
    this.suggestStreamingContainer = null;
  }

  private updateSuggestProgressUI(state: ProgressState): void {
    if (!this.suggestEtaDisplay) return;

    if (state.status === 'running' && state.eta !== undefined && state.eta >= 3000) {
      const seconds = Math.ceil(state.eta / 1000);
      if (seconds > 0) {
        this.suggestEtaDisplay.setText(t('cowrite.etaRemaining', { seconds }));
      }
    }

    if (state.status === 'failed') {
      this.showSuggestError(state.error || t('cowrite.genFailedRetry'));
    }

    if (state.status === 'cancelled') {
      if (this.suggestionStatusText) {
        this.suggestionStatusText.textContent = t("cowrite.genCancelled");
      }
    }
  }

  private showSuggestError(error: string): void {
    if (!this.suggestErrorContainer || !this.suggestRetryBtn || !this.suggestCancelBtn) return;

    this.suggestErrorContainer.removeClass('nw-u-d-none');
    this.suggestErrorContainer.empty();
    this.suggestErrorContainer.createDiv({
      text: t("cowrite.genFailedTitle"),
      attr: { style: "font-weight:600;font-size:13px;margin-bottom:6px;color:var(--text-error, #ef4444);" }
    });
    this.suggestErrorContainer.createDiv({
      text: error,
      attr: { style: "font-size:12px;color:var(--text-muted);" }
    });

    this.suggestRetryBtn.removeClass('nw-u-d-none');
    this.suggestCancelBtn.addClass('nw-u-d-none');

    if (this.suggestionStatusText) {
      this.suggestionStatusText.textContent = t("cowrite.genFailedStatus");
    }
  }

  private cancelSuggestion(): void {
    if (this.suggestAbortController) {
      this.suggestAbortController.abort();
    }
    if (this.suggestProgressEmitter) {
      this.suggestProgressEmitter.cancel();
    }
  }

  private retrySuggestion(): void {
    if (!this.lastSuggestParams) return;
    void this.handleTabSuggest(true);
  }

  /**
   * 渲染流式建议卡。
   *
   * @param direction - 方向
   * @param style - 文风
   * @param index - 索引
   * @param currentText - 当前文本
   * @param isStreaming - 是否流式
    * @returns HTMLElement 实例
   */
  renderStreamingSuggestionCard(
    direction: string,
    style: string,
    index: number,
    currentText: string,
    isStreaming: boolean
  ): HTMLElement {
    this.showSuggestionPanel();
    const statusText = isStreaming ? t("cowrite.generating") : t('cowrite.suggestionN', { count: index + 1 });
    if (this.suggestionStatusText) this.suggestionStatusText.textContent = statusText;
    return renderStreamingSuggestionCard(this.suggestionContent, direction, style, index, currentText, isStreaming);
  }

  /**
   * 流式生成建议。
   *
   * @param directionIndex - 方向索引
   */
  async handleStreamSuggestion(directionIndex: number = 0) {
    await runStreamSuggestion(this.suggestionFlowHost(), directionIndex);
  }
  /**
   * 显示知识注入提示。
   */
  showKnowledgeInjectionNotice() {
    // 生成完成后的统一收口：同人设定可能在会话中被删除/移动，这里补一次失效复查
    this.warnFanficRulesOnce();
    showKnowledgeNotice(this.facade.lastKnowledgeCount || 0, this.facade.lastKnowledgeDroppedCount || 0);
  }
  /**
   * 渲染校验加载态。
   */
  renderValidationLoading() {
    this.showSuggestionPanel();
    if (this.suggestionStatusText) this.suggestionStatusText.textContent = t("cowrite.validateInProgress");
    this.suggestionContent.empty();
    renderValidationLoadingMessage(this.suggestionContent);
  }
  /**
   * 渲染空建议提示。
   *
   * @param message = "\u6309 Tab \u751F\u6210\u4E3B\u5EFA\u8BAE\uFF1B\u6709\u5EFA\u8BAE\u65F6 Tab \u63A5\u53D7\u7B2C\u4E00\u6761\u3002Ctrl+J \u6362\u4E00\u7EC4\uFF0CCtrl+K/Ctrl+Space \u8054\u60F3\uFF0C\u9009\u4E2D\u6587\u672C\u540E Ctrl+Shift+R \u6539\u5199\u3002" - 参数
   */
  renderEmptySuggestions(message = t('cowrite.emptySuggestionsHint')) {
    this.setGhostSuggestion(null);
    this.showSuggestionPanel();
    if (this.suggestionStatusText) this.suggestionStatusText.textContent = "等待生成";
    this.suggestionContent.empty();
    renderEmptySuggestionMessage(this.suggestionContent, message);
  }

  // ==================== 知识库 Tab 相关方法 ====================

  /**
   * 切换右栏页签。
   *
   * @param tab - 页签
   */
  switchRightTab(tab: 'overview' | 'scenes' | 'knowledge') {
    this.activeRightTab = tab;
    this.facade.syncRightPanelTab(tab);
    const headers = this.rightTabHeaders.querySelectorAll('.nw-cowrite-tab-header');
    headers.forEach(h => {
      h.toggleClass('is-active', h.getAttribute('data-tab') === tab);
    });
    const contents = this.rightTabContents.querySelectorAll('.nw-cowrite-tab-content');
    contents.forEach(c => {
      c.toggleClass('is-active', c.getAttribute('data-tab') === tab);
    });
    if (tab === 'knowledge') {
      void this.loadKbBooks();
      // 语料命中区在布局创建时只渲染一次；构建/启停语料或改完正文后切回本页签必须重算，
      // 否则会一直显示布局创建时的空态（P2 验收时实测踩到）。
      this.refreshCorpusHits();
    }
    if (tab === 'scenes') {
      this.renderScenesTab();
    }
  }

  /** 场景卡 Tab：复用全屏写作的 SceneOutlineController，避免第二套解析/保存 */
  renderScenesTab(): void {
    const container = this.sceneTabContent;
    if (!container) return;
    container.empty();
    if (!this.project || !this.chapterNum) {
      container.createDiv({ cls: 'nw-cowrite-scene-empty', text: t('cowrite.needProjectChapter') });
      return;
    }
    const wrap = container.createDiv({ cls: 'nw-cowrite-scene-tab' });
    const controller = new SceneOutlineController({
      app: this.app,
      plugin: this.plugin,
      getProject: () => this.project,
      getChapterNum: () => this.chapterNum,
      getVolume: () => this.volume,
      getChapDir: () => '',
      onSceneChange: () => {
        this.renderBriefPanel();
        void this.refreshPreview(true);
        this.scheduleAutoSave();
      },
    });
    this.sceneOutlineController = controller;
    void controller.render(wrap);
  }

  /** 打开质量闭环面板（预填当前项目/章节） */
  private openQualityLoop(): void {
    if (!this.project) {
      new Notice(t('cowrite.needProjectChapter'), 2000);
      return;
    }
    new QualityLoopModal(this.plugin, this.project, this.chapterName).open();
  }

  /**
   * 渲染知识库页签。
   */
  renderKnowledgeTab() {
    const container = this.knowledgeTabContent;
    container.empty();

    const subTabHeaders = container.createDiv({ cls: "nw-kb-subtab-headers" });
    const subTabs: Array<{ key: 'books' | 'match' | 'quote' | 'advice'; label: string; icon: string }> = [
      { key: 'books', label: t('cowrite.tabBooks'), icon: '📚' },
      { key: 'match', label: t('cowrite.tabMatch'), icon: '🎯' },
      { key: 'quote', label: t('cowrite.tabQuote'), icon: '✨' },
      { key: 'advice', label: t('cowrite.tabAdvice'), icon: '💡' },
    ];
    subTabs.forEach(tab => {
      const btn = subTabHeaders.createDiv({
        cls: `nw-kb-subtab-header${this.activeKbSubTab === tab.key ? ' is-active' : ''}`,
        text: `${tab.icon} ${tab.label}`,
        attr: { "data-subtab": tab.key }
      });
      btn.addEventListener('click', () => this.switchKbSubTab(tab.key));
    });

    this.kbSubTabContent = container.createDiv({ cls: "nw-kb-subtab-contents" });

    this.renderKbBooksTab();
    this.renderKbMatchTab();
    this.renderKbQuoteTab();
    this.renderKbAdviceTab();

    const corpusSection = container.createDiv({ cls: 'nw-cowrite-corpus' });
    corpusSection.createDiv({ cls: 'nw-cowrite-corpus-title', text: t('cowrite.panel.corpusTitle') });
    const corpusList = corpusSection.createDiv({ cls: 'nw-cowrite-corpus-list' });
    void this.renderCorpusHits(corpusList);
  }

  /** 重渲染知识库 Tab 底部的语料命中（页签切回时刷新） */
  private refreshCorpusHits(): void {
    const list = this.knowledgeTabContent?.querySelector<HTMLElement>('.nw-cowrite-corpus-list');
    if (!list) return;
    list.empty();
    void this.renderCorpusHits(list);
  }

  /** 知识库 Tab 底部：本次可用的梗/桥段命中 */
  private async renderCorpusHits(list: HTMLElement): Promise<void> {
    try {
      const entries = await new CorpusStore(this.app).listEnabled();
      // 语义检索与注入器同口径：有向量库就叠加余弦信号，嵌入不可用时退化到关键词。
      const queryText = buildCorpusQueryText({ text: this.rightEditor?.value || '' });
      const vector = this.plugin.knowledgeVectorStore
        ? await this.plugin.knowledgeVectorStore.embedQueryText(queryText)
        : null;
      const hits = retrieveCorpus(entries, {
        text: this.rightEditor?.value || '',
        vector: vector ?? undefined,
        topN: 3,
      });
      if (hits.length === 0) {
        list.createDiv({ cls: 'nw-cowrite-corpus-empty', text: t('cowrite.panel.corpusEmpty') });
        return;
      }
      for (const hit of hits) {
        const card = list.createDiv({ cls: 'nw-cowrite-corpus-card' });
        card.createDiv({ cls: 'nw-cowrite-corpus-card-title', text: `[${hit.entry.kind}] ${hit.entry.title}` });
        card.createDiv({ cls: 'nw-cowrite-corpus-card-summary', text: hit.entry.summary });
      }
    } catch {
      list.createDiv({ cls: 'nw-cowrite-corpus-empty', text: t('cowrite.panel.corpusEmpty') });
    }
  }

  /**
   * 切换知识库子页签。
   *
   * @param tab - 页签
   */
  switchKbSubTab(tab: 'books' | 'match' | 'quote' | 'advice') {
    this.activeKbSubTab = tab;
    const headers = this.knowledgeTabContent.querySelectorAll('.nw-kb-subtab-header');
    headers.forEach(h => {
      h.toggleClass('is-active', h.getAttribute('data-subtab') === tab);
    });
    const contents = this.kbSubTabContent.querySelectorAll('.nw-kb-subtab-content');
    contents.forEach(c => {
      c.toggleClass('is-active', c.getAttribute('data-subtab') === tab);
    });
    if (tab === 'books') {
      void this.loadKbBooks();
    } else if (tab === 'match') {
      this.refreshChapterMatch();
    } else if (tab === 'quote') {
      this.refreshQuotePanel();
    } else if (tab === 'advice') {
      this.refreshWritingAdvice();
    }
  }

  // ========== 子 Tab 1: 参考书籍列表 ==========

  /** 知识库面板宿主：把视图状态与动作以快照方式注入纯渲染模块 */
  private kbPanelHost(): KbPanelHost {
    return {
      books: this.kbBooksCache,
      expandedBookId: this.expandedBookId,
      editorText: this.rightEditor?.value || '',
      activeReferenceIds: this.facade.getReferenceBooks(),
      getKnowledgeBase: () => this.facade.knowledgeBaseManager?.getKnowledgeBase() ?? null,
      insertText: text => this.quickInsertText(text),
      insertTechnique: tech => this.insertTechniqueExample(tech),
      openKnowledgePanel: () => this.openKnowledgePanel(),
      setExpandedBookId: id => { this.expandedBookId = id; },
      refreshBookList: () => this.renderKbBookList(),
      toggleReferenceBook: (id, name, enable) => this.toggleReferenceBook(id, name, enable),
      setPrimaryReference: id => this.setPrimaryReference(id),
      adjustReferenceWeight: (id, weight) => this.adjustReferenceWeight(id, weight),
    };
  }

  /**
   * 渲染知识库书籍页签。
   */
  renderKbBooksTab() {
    const { searchInput, listContainer } = renderBooksTabContent(
      this.kbSubTabContent,
      this.kbPanelHost(),
      () => this.renderKbBookList(),
    );
    this.kbBookSearchInput = searchInput;
    this.kbBookListContainer = listContainer;
  }

  /**
   * 加载知识库书籍。
   */
  async loadKbBooks() {
    if (!this.facade.knowledgeBaseManager) return;
    try {
      this.kbBooksCache = await this.facade.knowledgeBaseManager.getAllBooks();
      this.renderKbBookList();
    } catch (e) {
      log.warn('[CoWritingView] 加载知识库书籍失败:', e);
    }
  }

  /**
   * 渲染书籍列表。
   */
  renderKbBookList() {
    if (!this.kbBookListContainer) return;
    renderBookList(
      this.kbBookListContainer,
      this.kbPanelHost(),
      this.kbBookSearchInput?.value.trim().toLowerCase() || '',
    );
  }

  /**
   * 启用/停用参考书。
   *
   * @param bookId - 书籍 ID
   * @param bookName - 书名
   * @param enable - 是否启用
   */
  toggleReferenceBook(bookId: string, bookName: string, enable: boolean): void {
    toggleReferenceBook(this.kbReferenceHost(), bookId, bookName, enable);
  }

  /**
   * 设置主参考书。
   *
   * @param bookId - 书籍 ID
   */
  setPrimaryReference(bookId: string): void {
    setPrimaryReference(this.kbReferenceHost(), bookId);
  }

  /**
   * 权重滑杆：写进设置并立即作用到注入器
   *
   * @param bookId - 书籍 ID
   * @param weight - 权重
   */
  adjustReferenceWeight(bookId: string, weight: number): void {
    adjustReferenceWeight(this.kbReferenceHost(), bookId, weight);
  }

  /** 参考书配置宿主：插件镜像/设置/引擎同步的唯一接线点。 */
  private kbReferenceHost(): KbReferenceHost {
    return {
      getReferences: () => this.facade.getReferenceBooks(),
      getWeights: () => this.plugin.settings.referenceBookWeights ?? {},
      mirrorReferences: ids => {
        this.plugin.referenceBookIds = ids;
        this.plugin.settings.referenceBookIds = ids;
      },
      setWeights: weights => {
        this.plugin.settings.referenceBookWeights = weights;
      },
      saveSettings: () => { void this.plugin.saveSettings(); },
      applyConfig: config => {
        void this.facade.setReferenceBooksWithWeight(config)
          .catch(e => log.warn('[CoWritingView] 应用参考书籍权重失败:', e));
      },
      renderBookList: () => this.renderKbBookList(),
      refreshChapterMatch: () => this.refreshChapterMatch(),
      refreshWritingAdvice: () => this.refreshWritingAdvice(),
      notifySuccess: message => showSuccessNotice(message, { timeout: 2000 }),
      notifyLimit: message => new Notice(message, 3e3),
    };
  }

  // ========== 子 Tab 2: 当前章节匹配 ==========

  /**
   * 渲染匹配页签。
   */
  renderKbMatchTab() {
    this.kbMatchContainer = renderMatchTabContent(this.kbSubTabContent, this.kbPanelHost());
  }

  /**
   * 刷新本章匹配。
   */
  refreshChapterMatch() {
    if (!this.kbMatchContainer) return;
    refreshMatchInto(this.kbMatchContainer, this.kbPanelHost());
  }

  // ========== 子 Tab 3: 快速引用 ==========

  /**
   * 渲染引用页签。
   */
  renderKbQuoteTab() {
    this.kbQuoteContainer = renderQuoteTabContent(this.kbSubTabContent, this.kbPanelHost());
  }

  /**
   * 刷新技法引用面板。
   */
  refreshQuotePanel() {
    if (!this.kbQuoteContainer) return;
    refreshQuoteInto(this.kbQuoteContainer, this.kbPanelHost());
  }

  /**
   * 插入技法示例。
   *
   * @param tech - 技法
   */
  insertTechniqueExample(tech: { name: string; description: string }) {
    const exampleText = `【${tech.name}】${tech.description}`;
    this.quickInsertText(exampleText);
    showSuccessNotice(t('cowrite.techInserted', { name: tech.name }), { timeout: 1500 });
  }

  /**
   * 快速插入文本。
   *
   * @param text - 文本内容
   */
  quickInsertText(text: string) {
    const editor = this.rightEditor;
    if (!editor) return;
    const start = resolveCursorPosition(editor.selectionStart, editor.value.length);
    const end = Math.max(start, resolveCursorPosition(editor.selectionEnd, editor.value.length, 'start'));
    const before = editor.value.slice(0, start);
    const after = editor.value.slice(end);
    const insert = before.endsWith('\n') || before.length === 0 ? text : text;
    const nextText = before + insert + after;
    this.applyProgrammaticEdit(nextText, start + insert.length, t('cowrite.kbTagInsert'));
    void this.refreshPreview(false);
  }

  // ========== 子 Tab 4: 写作建议 ==========

  /**
   * 渲染建议页签。
   */
  renderKbAdviceTab() {
    this.kbAdviceContainer = renderAdviceTabContent(this.kbSubTabContent, this.kbPanelHost());
  }

  /**
   * 刷新写作建议。
   */
  refreshWritingAdvice() {
    if (!this.kbAdviceContainer) return;
    refreshAdviceInto(this.kbAdviceContainer, this.kbPanelHost());
  }

  // ==================== 知识库 Tab 方法结束 ====================

  /**
   * 设置幽灵建议。
   *
   * @param suggestion - 建议
   */
  setGhostSuggestion(suggestion: SuggestionRecord | null) {
    this.ghostSuggestion = suggestion;
    renderGhostSuggestion(this.ghostSuggestionContainer, suggestion);
  }
  private isGhostAssociationEnabled(): boolean {
    return this.plugin.settings.autoGhostAssociation !== false;
  }
  /**
   * 安排幽灵联想刷新（防抖）。
   */
  scheduleGhostAssociationRefresh() {
    this.setGhostSuggestion(null);
    if (!this.isGhostAssociationEnabled())
      return;
    this.ghostDebounceManager.debounceFixed('ghost-association', () => {
      void this.refreshGhostAssociation();
    }, 2500);
  }
  /**
   * 刷新幽灵联想。
   */
  async refreshGhostAssociation() {
    if (!this.isGhostAssociationEnabled()) {
      this.setGhostSuggestion(null);
      return;
    }
    const text = this.rightEditor?.value || "";
    const cursor = resolveCursorPosition(this.rightEditor?.selectionStart, text.length);
    const trigger = resolveGhostTrigger({
      enabled: true,
      isAssociating: this.isAssociating,
      isSuggesting: this.isSuggesting,
      suggestionCount: this.currentSuggestions.length,
      text,
      cursor,
      lastSeed: this.lastGhostSeed,
      now: Date.now(),
      lastRequestAt: this.lastGhostRequestAt,
      minIntervalMs: GHOST_ASSOCIATION_MIN_INTERVAL_MS,
    });
    if (!trigger) return;
    const seed = trigger.seed;
    this.lastGhostSeed = seed;
    this.lastGhostRequestAt = trigger.requestedAt;
    // NBI-05: 自动联想结果只在建议上下文未变化时写回
    const epoch = this.suggestionEpoch;
    // Phase 3.2: 自动联想同样可取消（关视图/切章/被新请求接管）
    if (this.suggestAbortController) this.suggestAbortController.abort();
    this.suggestAbortController = new AbortController();
    const signal = this.suggestAbortController.signal;
    try {
      this.isAssociating = true;
      const associations = await this.facade.suggestAssociation(cursor, text, "space", signal);
      if (signal.aborted || !this.isCurrentSuggestionEpoch(epoch) || this.isSuggesting || this.currentSuggestions.length > 0)
        return;
      // 设置可能在请求在途时被关闭：关闭后不得把结果写回界面
      if (!this.isGhostAssociationEnabled())
        return;
      // 自动联想是高频后台生成，同样要复查同人设定是否已失效
      this.warnFanficRulesOnce();
      this.currentSuggestions = associations.map((association, index) => associationToSuggestion(association, index));
      this.currentRecord = {
        id: `ghost_${Date.now()}`,
        triggerText: seed,
        cursorPosition: cursor,
        suggestions: this.currentSuggestions,
        humanModifiedText: "",
        editDurationMs: 0,
        createdAt: Date.now()
      };
      this.setGhostSuggestion(this.currentSuggestions[0] || null);
      this.renderAssociationCards(associations, this.currentSuggestions);
    } catch (e) {
      if (signal.aborted) return;
      log.warn("[CoWritingView] B1: \u81EA\u52A8\u8054\u60F3\u5931\u8D25:", e);
    } finally {
      if (this.suggestAbortController?.signal === signal) {
        this.suggestAbortController = null;
      }
      // NBI-05: 自动联想结束即释放联想进行态（结果写回已由代次守卫拦截）
      this.isAssociating = false;
    }
  }
  /**
   * 刷新状态栏。
   */
  refreshStatusBar() {
    renderStatusBar({
      statusBar: this.statusBar,
      wordCountDisplay: this.wordCountDisplay,
      wordGoalDisplay: this.wordGoalDisplay,
      project: this.project,
      volume: this.volume,
      chapterName: this.chapterName,
      chapterNum: this.chapterNum,
      editorText: this.rightEditor?.value || '',
      // E-03：目标按「大纲每章字数 > 项目配置 > 全局默认」解析，不再死读全局值
      wordGoal: (this.chapterWordGoal?.goal ?? this.facade.settings.defaultWordCount) || 3000,
      wordGoalSource: this.chapterWordGoal ? describeWordGoalSource(this.chapterWordGoal.source) : undefined,
    });
    // E-02：章节流转渲染到独立槽位，且仅在章节变化时重建
    this.renderChapterNavInto();
    void this.refreshProductionStage();
  }

  /** 读取并绘制当前章节生产阶段（大纲→正文→质检→结算） */
  private async refreshProductionStage(): Promise<void> {
    const token = ++this.productionStageSeq;
    if (!this.project || !this.chapterNum) {
      this.productionState = null;
      this.paintProductionStage();
      return;
    }
    const volNum = parseInt(this.volume.replace(/[^\d]/g, ''), 10) || 1;
    try {
      const state = await readChapterProductionState(
        this.app,
        this.project,
        volNum,
        this.chapterNum,
        this.rightEditor?.value || '',
      );
      if (token !== this.productionStageSeq) return;
      this.productionState = state;
    } catch {
      if (token !== this.productionStageSeq) return;
      this.productionState = null;
    }
    this.paintProductionStage();
  }

  private paintProductionStage(): void {
    const bar = this.statusBar;
    if (!bar) return;
    bar.querySelector('.nw-cowrite-stage')?.remove();
    if (!this.productionState) return;
    const span = bar.createSpan({
      cls: 'nw-cowrite-stage',
      text: t(CHAPTER_STAGE_I18N_KEY[this.productionState.stage]),
    });
    if (this.productionState.blockers.length > 0) {
      span.addClass('nw-cowrite-stage--blocked');
      span.setAttr('title', t('common.productionStage.blocked'));
    }
  }

  /**
   * 只刷新字数目标区（切章后 loadChapterWordGoal 会更新目标值）。
   *
   * 状态栏正文行由 refreshStatusBar 负责；这里不重建整栏，
   * 避免切章流程里同一状态栏被连续 empty() 两次。
   */
  private refreshWordGoalDisplay() {
    const display = this.wordGoalDisplay;
    if (!display) return;
    const count = (this.rightEditor?.value || '').trim().length;
    const goal = (this.chapterWordGoal?.goal ?? this.facade.settings.defaultWordCount) || 3000;
    const sourceTag = this.chapterWordGoal ? `（${describeWordGoalSource(this.chapterWordGoal.source)}）` : '';
    display.setText(t('cowrite.dash.goalProgress', { goal, source: sourceTag, progress: computeWordGoalProgress(count, goal) }));
  }

  /**
   * 在状态栏渲染章节流转控件（E-02）。
   *
   * 章节列表在 openChapter 时刷新；为空时按当前章号从项目扫描一次兜底。
   */
  private renderChapterNavInto(): void {
    const slot = this.chapterNavSlot;
    if (!slot) return;
    const key = `${this.project || ''}|${this.chapterName || ''}|${this.chapterList.length}`;
    // 同一章节不重建：状态栏每次输入都会刷新，重建会让下拉在用户操作时消失
    if (key === this.chapterNavKey && slot.childElementCount > 0) return;
    slot.empty();
    if (!this.project) {
      this.chapterNavKey = key;
      return;
    }
    renderChapterNav(slot, this.chapterList, this.chapterName, {
      onSelect: chapter => { void this.switchChapterTo(chapter); },
      onStep: () => { /* 按钮直接带目标章，这里不需要额外处理 */ },
    });
    this.chapterNavKey = key;
  }

  /**
   * 切换到指定章节（先保存当前章，再走 openChapter 的完整切章流程）。
   *
   * @param target - 目标章节
   */
  private async switchChapterTo(target: NavChapter): Promise<void> {
    if (!this.project || !target) return;
    if (target.chapter === this.chapterName) return;
    // openChapter 内部会 flush 上一章待保存内容；这里再显式保存一次，
    // 让「有未保存修改」的场景有可见反馈，且保存失败可中止切章。
    const saved = await this.saveBody(false);
    if (!saved) {
      showWarningNotice(t('cowrite.chapterSaveBlocked'), { timeout: 4000 });
      return;
    }
    await this.openChapter(this.project, target.chapter, target.volume, target.number || undefined);
    showSuccessNotice(t('cowrite.switchedChapter', { chapter: target.chapter }), { timeout: 2000 });
  }

  /**
   * 刷新章节列表（切项目/切章后调用）。
   */
  private async refreshChapterListAsync(): Promise<void> {
    if (!this.project) {
      this.chapterList = [];
      return;
    }
    try {
      const entries = getChaptersForProject(this.app, this.project);
      this.chapterList = entries
        .map(entry => ({
          chapter: entry.chapter,
          volume: entry.volume,
          title: entry.title,
          number: parseChapterNumber(entry.chapter),
        }))
        .sort((a, b) => a.number - b.number);
    } catch (e) {
      log.warn('[CoWritingView] 章节列表加载失败:', e);
      this.chapterList = [];
    }
  }

  /**
   * 解析本章字数目标（E-03 / D1）。
   *
   * 读取合并分卷大纲 → 解析「每章字数」；失败按项目配置、全局默认依次回退。
   */
  private async loadChapterWordGoal(): Promise<void> {
    if (!this.project) {
      this.chapterWordGoal = null;
      return;
    }
    let outlineContent: string | null = null;
    try {
      outlineContent = (await readMergedVolumeOutline(this.app, this.project)) || null;
    } catch (e) {
      log.warn('[CoWritingView] 读取分卷大纲失败，字数目标回退:', e);
    }
    let meta: { modeTargetWords?: number; modeTargetUnits?: number } = {};
    try {
      const projectMeta = await getProjectMeta(this.app, this.project);
      meta = { modeTargetWords: projectMeta.modeTargetWords, modeTargetUnits: projectMeta.modeTargetUnits };
    } catch {
      meta = {};
    }
    this.chapterWordGoal = resolveChapterWordGoal({
      outlineContent,
      modeTargetWords: meta.modeTargetWords,
      modeTargetUnits: meta.modeTargetUnits,
      defaultWordCount: this.facade.settings.defaultWordCount || 3000,
    });
  }
  /**
   * 更新控件状态。
   *
   * @param state - 保存状态（稳定枚举，不随语言变）
   */
  updateControlState(state: SaveState) {
    this.refreshStatusBar();
    // 展示文案按当前语言求值；判脏比枚举（i18n 跨层数据⑤）
    const label = saveStateLabel(state);
    updateSaveStateDisplay(this.saveStateDisplay, label);
    // E-08：辅助条上的保存状态与主状态同步（避免两处显示不一致）
    if (this.auxBar) {
      this.auxBar.saveState.setText(label);
      this.auxBar.saveState.toggleClass('nw-cowrite-aux-state-dirty', isDirtySaveState(state));
    }
  }
  /**
   * 应用提示。
   */
  applyHint() {
    this.cursorHint = this.hintInput.value.trim();
    this.facade.setCursorHint(this.cursorHint);
    // NBI-04: 记录已应用指令（空字符串同样记录，标识仅在非空且一致时显示）
    this.appliedHint = this.cursorHint;
    this.refreshHintState();
    showSuccessNotice(this.cursorHint ? `\u5DF2\u5E94\u7528\u4E34\u65F6\u6307\u4EE4\uFF1A${this.cursorHint}` : "\u5DF2\u6E05\u7A7A\u4E34\u65F6\u6307\u4EE4", { timeout: 2500 });
  }
  /**
   * 取光标前上下文。
   *
   * @param limit - 上限
   * @returns 文本
   */
  getContextBeforeCursor(limit: number) {
    const cursor = resolveCursorPosition(this.rightEditor.selectionStart, this.rightEditor.value.length);
    return this.rightEditor.value.slice(0, cursor).slice(-limit);
  }
  /**
   * 取正文路径。
   * @returns 路径
   */
  getBodyPath() {
    // 已存在的正文可能带标题（第3章_风起_正文.md）：先查真实文件，再回退标准裸路径。
    // 旧实现永远拼裸路径，标题化章节会读空、保存时又新建第二个正文文件。
    const volN = volumeNumber(this.volume) || 1;
    return findBodyFileV4(this.app, this.project, volN, this.chapterNum)?.path
      ?? pjBodyFile(this.project, volN, this.chapterNum);
  }
  /**
   * 取正文目录。
   * @returns 目录
   */
  getBodyDir() {
    return buildBodyDir(this.project, this.volume);
  }
  /**
   * 取步骤结果目录列表。
   * @returns 目录数组
   */
  getStepResultDirs() {
    // v4.5.1 fix: 步骤结果目录也用 "第N章" 前缀，与 checkChaptersComplete 正则一致
    return buildStepResultDirs(this.project, this.volume, this.chapterNum);
  }
  private getStepFilePath(
    stepType: string,
    identity?: { project: string; volume: string; chapterNum: number }
  ): string {
    const project = identity?.project ?? this.project;
    const volume = identity?.volume ?? this.volume;
    const chapterNum = identity?.chapterNum ?? this.chapterNum;
    return buildStepFilePath(project, volume, chapterNum, stepType);
  }
  /**
   * 取章节标题。
   *
   * @param identity - 参数
   * @returns 标题
   */
  async getChapterTitle(
    identity?: { project: string; volume: string; chapterNum: number }
  ): Promise<string> {
    const project = identity?.project ?? this.project;
    const volume = identity?.volume ?? this.volume;
    if (!project || !volume) return '';
    try {
      const infoPlanPath = this.getStepFilePath('\u4FE1\u606F\u89C4\u5212', identity);
      const infoPlanFile = this.app.vault.getAbstractFileByPath(infoPlanPath);
      const infoPlanContent = infoPlanFile instanceof TFile ? await this.app.vault.read(infoPlanFile) : null;
      const infoPlanTitle = infoPlanContent ? extractChapterTitleFromInfoPlan(infoPlanContent) : '';
      if (infoPlanTitle) return infoPlanTitle;
      const outlinePath = this.getStepFilePath('\u5927\u7EB2\u6458\u8981', identity);
      const outlineFile = this.app.vault.getAbstractFileByPath(outlinePath);
      const outlineContent = outlineFile instanceof TFile ? await this.app.vault.read(outlineFile) : null;
      return outlineContent ? extractChapterTitleFromOutline(outlineContent) : '';
    } catch (e) {
      log.warn('[CoWritingView] 提取章节标题失败:', e);
    }
    return '';
  }
  /**
   * 确保 vault 目录存在。
   *
   * @param dirPath - 目录路径
   */
  async ensureVaultFolder(dirPath: string) {
    await ensureVaultFolder(this.app.vault, dirPath);
  }
  /**
   * 保存正文。
   *
   * @param showNotice - 提示函数
   * @returns 是否成功
   */
  async saveBody(showNotice: boolean): Promise<boolean> {
    // D2：保存管线已抽到 body-save-controller，方法签名保持不变
    return this.bodySaveController.save(showNotice);
  }

  /**
   * 保存并返回本次调用的详细结果。
   *
   * @param showNotice - 是否显示保存提示
   * @returns 本次保存的 ok 与失败原因（并发保存互不覆盖）
   */
  saveBodyDetailed(showNotice: boolean): Promise<BodySaveOutcome> {
    return this.bodySaveController.saveDetailed(showNotice);
  }

  /**
   * 最近一次保存失败原因。
   *
   * @returns 失败原因；最近一次保存成功或尚未保存时为 null
   */
  getLastSaveFailure(): BodySaveFailure | null {
    return this.bodySaveController.lastFailure;
  }

  /**
   * 最近保存尝试轨迹（诊断/E2E 用）。
   *
   * @returns 最近 20 次 start/ok/fail 事件
   */
  getSaveDebugTrail(): ReadonlyArray<{ event: string; reason?: string; bodyLen: number }> {
    return this.bodySaveController.debugTrail;
  }

  /** 排一次自动保存（输入与程序化写入共用同一入口） */
  private scheduleAutoSave(): void {
    this.autoSaveDebouncer.debounceFixed("auto-save", () => {
      void this.saveBody(false);
    }, AUTOSAVE_DELAY_MS);
  }

  /**
   * 程序化改写正文的唯一入口。
   *
   * 直接给 textarea 赋值不会派发 input，旧实现的自动保存只挂在 input 上，
   * 于是「采纳建议后立刻切章」时 `flushBeforeChapterSwitch` 看到没有 pending
   * 直接放行 → 刚插入的整段文字被新章正文覆盖掉。
   * @param nextText - 下一个文本
   * @param cursorPos - 光标位置
   * @param reason - 原因
   */
  applyProgrammaticEdit(nextText: string, cursorPos: number, reason: string): void {
    if (!this.rightEditor) return;
    this.rightEditor.value = nextText;
    const pos = Math.max(0, Math.min(cursorPos, nextText.length));
    this.rightEditor.selectionStart = this.rightEditor.selectionEnd = pos;
    this.rightEditor.focus();
    this.facade.updateSnapshot(nextText);
    // 程序化改写不派发 input：高亮层、撤销栈、光标信息都要显式刷新，
    // 否则采纳建议后正文与着色文本会一旧一新（错行）。
    this.pushHistorySnapshot(true);
    this.refreshCursorInfo();
    this.syncHighlightSoon();
    // 快照已更新，但落盘必须显式排程
    this.bodySaveController.markDirty();
    this.updateControlState('editing');
    log.info(`[CoWritingView] 程序化写入（${reason}）: ${nextText.length} 字`);
  }

  /** 当前视图是否仍绑定快照里的章节（用于丢弃切章后的旧保存结果） */
  private isSameChapterIdentity(identity: {
    project: string;
    chapterNum: number;
    bodyPath: string;
  }): boolean {
    return isSameChapterIdentity(identity, {
      project: this.project,
      chapterNum: this.chapterNum,
      bodyPath: this.getBodyPath(),
    });
  }

  /**
   * 切章前冲刷上一章排队中的自动保存。
   * 行为与文档见 `BodySaveController#flushBeforeChapterSwitch`。
   */
  private async flushPendingBodySaveBeforeChapterSwitch(): Promise<boolean> {
    return this.bodySaveController.flushBeforeChapterSwitch();
  }

  /** 结算动作宿主：文件/弹窗/指标通过 getter 实时读取。 */
  private settlementHost(): SettlementActionsHost {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- 宿主对象用 getter 实时读视图字段，必须闭包捕获视图实例，不能改成箭头函数
    const view = this;
    return {
      get app() { return view.app; },
      get plugin() { return view.plugin; },
      get project() { return view.project; },
      get volume() { return view.volume; },
      get chapterNum() { return view.chapterNum; },
      get chapterName() { return view.chapterName; },
      get rightEditor() { return view.rightEditor ?? null; },
      get statusBar() { return view.statusBar ?? null; },
      getBodyPath: () => view.getBodyPath(),
      saveBody: showNotice => view.saveBody(showNotice),
      renderMetrics: metrics => view.renderMetrics(metrics),
      refreshMetrics: force => view.refreshMetrics(force),
      getSessionMetrics: () => view.facade.getSession()?.currentMetrics || null,
      handleComplete: () => view.handleComplete(),
      openSettlementModal: () => {
        new ChapterSettlementModal(view.app, view.plugin, {
          project: view.project,
          volume: view.volume,
          chapterNum: view.chapterNum,
          chapterName: view.chapterName || `\u7B2C${view.chapterNum}\u7AE0`
        }).open();
      },
    };
  }
  /** P1-4: 检查章节是否需要结算，在状态栏显示提醒 */
  private checkSettlementDue(): void {
    checkSettlementDueFn(this.settlementHost());
  }
  /**
   * 标记本章已写。
   */
  async markAsWritten() {
    await markAsWrittenFn(this.settlementHost());
  }
  /**
   * 完成本章（触发结算/后续流程）。
   */
  async handleComplete() {
    await completeChapter(this.settlementHost());
  }

  /** P0-2: 结算前冲突检测提示（复用 ConflictDetector，失败不阻塞结算） */
  private async runSettlementConflictCheck(): Promise<void> {
    await runSettlementConflictCheckFn(this.settlementHost());
  }

  /**
   * 打开分析报告弹窗。
   */
  openAnalysisModal() {
    const text = this.rightEditor?.value || '';
    new NovelAnalysisModal(this.app, {
      text,
      projectName: this.project,
      plugin: this.plugin
    }).open();
  }

  /** 打开知识库视图 */
  openKnowledgePanel(): void {
    const workspace = this.app.workspace;
    const existingLeaves = workspace.getLeavesOfType('novel-writer-knowledge-base');
    if (existingLeaves.length > 0) {
      revealLeafCompat(workspace, existingLeaves[0]);
      return;
    }
    const leaf = workspace.getLeaf('tab');
    if (leaf) {
      void leaf.setViewState({ type: 'novel-writer-knowledge-base', active: true });
    }
  }

  /** 打开批量导入弹窗 */
  openBatchImportModal() {
    if (!this.facade.knowledgeBaseManager || !this.plugin.knowledgeTagManager || !this.plugin.deconstructionScheduler) {
      new Notice(t('cowrite.kbNotInitWait'));
      return;
    }
    new BatchImportModal(this.app, {
      knowledgeBaseManager: this.facade.knowledgeBaseManager,
      deconstructionScheduler: this.plugin.deconstructionScheduler,
      tagManager: this.plugin.knowledgeTagManager,
      engineRegistry: this.plugin.engineRegistry,
      onComplete: () => {
        showSuccessNotice(t('cowrite.batchImportDone'));
      }
    }).open();
  }

  /** 打开知识库监控弹窗 */
  openKnowledgeMonitorModal() {
    if (!this.plugin.deconstructionScheduler || !this.facade.knowledgeBaseManager) {
      new Notice(t('cowrite.kbNotInitWait'));
      return;
    }
    new KnowledgeMonitorModal(
      this.app,
      this.plugin.deconstructionScheduler,
      this.facade.knowledgeBaseManager,
      this.plugin,
    ).open();
  }

  /**
   * 获取当前光标在章节中的相对位置 (0-1)
   *
   * @returns 数值结果
   */
  getCursorRelativePosition(): number {
    const editor = this.rightEditor;
    if (!editor || !editor.value) return 0;
    const cursor = resolveCursorPosition(editor.selectionStart, editor.value.length, 'start');
    const total = editor.value.length || 1;
    return Math.min(1, Math.max(0, cursor / total));
  }

  /**
   * 获取光标前的文本（用于上下文检索）
   *
   * @param maxLen - 最大长度
   * @returns 文本结果
   */
  getPrecedingText(maxLen: number = 500): string {
    const editor = this.rightEditor;
    if (!editor) return '';
    const cursor = resolveCursorPosition(editor.selectionStart, editor.value.length, 'start');
    const start = Math.max(0, cursor - maxLen);
    return editor.value.slice(start, cursor);
  }

  /** v6.0: 打开质量检查 — 先保存正文，跳转全写作视图并定位到质量控制步骤（index=8） */
  async handleOpenQualityCheck() {
    await this.saveBody(true);
    await this.plugin.openFullWriterView?.();
    window.setTimeout(() => {
      const leaves = this.app.workspace.getLeavesOfType('novel-writer-full-writer');
      if (leaves.length > 0) {
        const view = leaves[0].view as unknown as {
            chapterStateManager?: { currentStepIndex: number };
            renderInContainer?: (container: HTMLElement) => void;
            tabContent?: HTMLElement;
        };
        if (view?.chapterStateManager) {
          view.chapterStateManager.currentStepIndex = 8;
          if (typeof view.renderInContainer === 'function' && view.tabContent) {
            view.renderInContainer(view.tabContent);
          }
        }
      }
    }, 300);
  }
  /**
   * v6.4: 将指标渲染到指定容器
   *
   * @param metrics - 指标
   * @param container - 容器元素
   */
  renderMetricsInto(metrics: PlotCompletionMetrics, container: HTMLElement) {
    renderMetricsIntoFn(this.metricsHost(), metrics, container);
  }
  /** v6.4: 加载质量控制报告 */
  async loadQualityReport() {
    if (!this.project || !this.volume || !this.chapterNum) {
      new Notice("\u26A0\uFE0F \u672A\u7ED1\u5B9A\u7AE0\u8282", 2000);
      return;
    }
    if (this.isQualityReportLoading) return;
    this.isQualityReportLoading = true;
    try {
      const chapterName = this.chapterName || `\u7B2C${this.chapterNum}\u7AE0`;
      const reportPath = `${this.project}/${SUBDIR_STEP_ROOT}/${this.volume}/${chapterName}/${chapterName}_\u8D28\u91CF\u63A7\u5236.md`;
      const reportFile = this.app.vault.getAbstractFileByPath(reportPath);
      if (!(reportFile instanceof TFile)) {
        new Notice("\u26A0\uFE0F \u8D28\u91CF\u63A7\u5236\u62A5\u544A\u4E0D\u5B58\u5728\uFF0C\u8BF7\u5148\u5728\u300C\u6D41\u7A0B\u89C4\u5212\u300D\u4E2D\u8FD0\u884C\u300C\u8D28\u91CF\u63A7\u5236\u300D\u6B65\u9AA4", 5000);
        return;
      }
      const content = await this.app.vault.read(reportFile);
      this.qualityIssues = this.parseQualityReport(content);
      this.toggleFloatingPanel(true);
      this.renderFloatingQuality();
      const count = this.qualityIssues.filter(i => i.severity === '\u274C').length;
      showSuccessNotice(`\u8D28\u68C0\u5B8C\u6210\uFF1A\u53D1\u73B0 ${count} \u4E2A\u95EE\u9898, ${this.qualityIssues.length} \u9879\u5F85\u5904\u7406`, { timeout: 3000 });
      void this.refreshPreview(true);
    } catch (e) {
      log.warn('[CoWritingView] \u52A0\u8F7D\u8D28\u91CF\u63A7\u5236\u62A5\u544A\u5931\u8D25:', e);
      showErrorNotice("\u52A0\u8F7D\u8D28\u91CF\u63A7\u5236\u62A5\u544A\u5931\u8D25", { timeout: 3000 });
    } finally {
      this.isQualityReportLoading = false;
    }
  }

  /** v6.4: 解析质量控制报告 markdown 为结构化问题列表（实现见 co-writing/quality-report.ts） */
  private parseQualityReport(content: string): QualityIssue[] {
    return parseQualityReport(content);
  }

  /** v6.4: 浮窗显示问题详情 */
  private showQualityPopup(event: MouseEvent, issue: QualityIssue) {
    this.hideQualityPopup();
    this.qualityReportPopup = showQualityPopup(issue, event);
  }

  private hideQualityPopup() {
    hideQualityPopup(this.qualityReportPopup);
    this.qualityReportPopup = null;
  }

  /** v6.4: 右键菜单：AI 修复 */
  private showQualityContextMenu(event: MouseEvent, issue: QualityIssue) {
    showQualityContextMenu(event, issue, {
      onFix: () => { void this.handleQualityFix(issue); },
      onLocate: () => this.scrollToTextInEditor(issue.locationText),
    });
  }

  /** v6.4: 在编辑器中定位到包含指定文字的段落 */
  private scrollToTextInEditor(text: string) {
    scrollToTextInEditor(this.rightEditor, text);
  }

  /**
   * v6.4: AI 修复质量问题
   *
   * @param issue - 问题
   */
  async handleQualityFix(issue: QualityIssue) {
    if (!this.rightEditor?.value) {
      new Notice("\u26A0\uFE0F \u6B63\u6587\u4E3A\u7A7A\uFF0C\u65E0\u6CD5\u4FEE\u590D", 2000);
      return;
    }
    const fullText = this.rightEditor.value;
    const target = locateQualityTarget(fullText, issue.locationText);

    const fixingNotice = progressHandle('cowrite-quality-fix', `\uD83D\uDD27 \u6B63\u5728\u4FEE\u590D: ${issue.problem.slice(0, 30)}...`);

    try {
      const prompt = buildQualityFixPrompt(issue, target);

      const response = await this.engine.callCoWriteForUi('', prompt, 0.3, 1200);
      const fixedText = response?.content || '';
      const application = resolveQualityFixApplication(this.rightEditor.value, target, fixedText);

      if (application.kind === 'stale') {
        showWarningNotice("\u6B63\u6587\u5DF2\u6539\u52A8\uFF0C\u672C\u6B21\u4FEE\u590D\u672A\u5E94\u7528\uFF0C\u8BF7\u91CD\u65B0\u68C0\u6D4B\u540E\u518D\u8BD5", { timeout: 4000 });
        return;
      }
      if (application.kind === 'replace') {
        this.applyProgrammaticEdit(application.newText, application.selection, t('cowrite.aiQualityFix'));
        void this.refreshPreview(true);
        showSuccessNotice("\u4FEE\u590D\u5B8C\u6210", { timeout: 2000 });
      } else if (application.kind === 'append') {
        this.applyProgrammaticEdit(application.newText, application.selection, t('cowrite.aiFixAppend'));
        void this.refreshPreview(true);
        showWarningNotice("\u672A\u5B9A\u4F4D\u5230\u7CBE\u786E\u4F4D\u7F6E\uFF0C\u5EFA\u8BAE\u5DF2\u8FFD\u52A0\u5728\u672B\u5C3E", { timeout: 3000 });
      }
    } catch (e) {
      log.warn('[CoWritingView] AI\u4FEE\u590D\u5931\u8D25:', e);
      showErrorNotice("AI \u4FEE\u590D\u5931\u8D25", { timeout: 2000 });
    } finally {
      fixingNotice.hide();
    }
  }

  // ---- 基础 UI 方法 ----

  /** 渲染左栏「本章简报」：大纲 + 场景列表 + 当前场景卡 + 信息释放 */
  private renderBriefPanel(): void {
    if (!this.briefContent) return;
    renderBriefPanel({
      container: this.briefContent,
      summaryEl: this.briefSummaryEl,
      getBrief: () => this.facade.getChapterBrief(),
      openFullWriterView: () => { void this.plugin.openFullWriterView(); },
      // E-09：缺规划时就地给入口，不用来回跳视图
      openSceneStep: () => {
        if (!this.project) return;
        void this.plugin.openProjectWizard(this.project);
      },
      openSceneTab: () => this.switchRightTab('scenes'),
      openFlowTab: () => {
        if (!this.project) return;
        void this.plugin.openCreationFlow?.(this.project);
      },
      focusEditor: () => this.rightEditor?.focus(),
      selectScene: index => {
        const brief = this.facade.getChapterBrief();
        const scene = brief?.scenes[index];
        this.facade.setCurrentSceneIndex(index);
        this.renderBriefPanel();
        this.updatePlotCompletion();
        showSuccessNotice(`已切换当前场景：第${scene?.index ?? index + 1}场 ${scene?.name || ""}`, { timeout: 2000 });
      },
    });
  }

  /** 空正文是否可以从章节规划冷启动 */
  private canColdStart(): boolean {
    return canColdStart(this.facade.getChapterBrief());
  }

  /** 空正文时把主按钮改为「生成开头」，避免用户找不到冷启动入口 */
  private updateStartButtonState(): void {
    updateStartButtonState(this.suggestBtn, this.isSuggesting, this.rightEditor?.value || '');
  }

  /**
   * 渲染全部面板。
   */
  async renderAllPanels() {
    const jobs: Array<() => Promise<void> | void> = [
      () => this.renderBriefPanel(),
      () => this.refreshPreview(true),
      () => this.renderMetrics(this.facade.getSession()?.currentMetrics || emptyMetrics()),
      () => this.refreshMetrics(false),
      // 右侧监控卡的数据随章节/守卫变化：旧实现只在 renderLayout 时渲染过一次
      () => this.renderMonitorPanel(),
      () => {
        if (this.suggestionContent && !this.suggestionContent.children.length) this.renderEmptySuggestions();
      },
      () => {
        if (this.floatingPanel?.style.display === 'flex') {
          this.renderFloatingMetrics();
          this.renderFloatingQuality();
        }
      }
    ];
    for (const job of jobs) {
      try { await job(); } catch (e) { log.warn('[CoWritingView] 面板刷新失败:', e); }
    }
  }

  /**
   * 打开历史。
   */
  handleOpenHistory() {
    const records = this.engine?.getHistory?.() || this.engine?.getSession()?.interactions || [];
    new HistoryModal(this.app, records.slice(-20).reverse(), (text: string) => {
      if (!this.rightEditor) return;
      const start = this.rightEditor.selectionStart ?? this.rightEditor.value.length;
      const end = this.rightEditor.selectionEnd ?? start;
      const nextText = this.rightEditor.value.slice(0, start) + text + this.rightEditor.value.slice(end);
      this.applyProgrammaticEdit(nextText, start + text.length, t('cowrite.historyBackfill'));
      void this.refreshPreview(true);
    }).open();
  }
  /**
   * 打开记忆管理。
   */
  handleOpenMemoryManager() {
    if (!this.project) return;
    // 与命令面板共用项目级宿主：偏好按「近期使用优先」排序，并带上本章上下文
    void openProjectMemoryManager(this.app, this.plugin, this.project, this.chapterName);
  }

  /** 最近一次读到的规划文本（大纲/情绪规划），供面板 B 解析预期节奏；切章时更新 */
  private lastPlanHints: { outline?: string; emotionPlan?: string } | null = null;

  private updatePlotCompletion(): void {
    try {
      const workspaceManager = this.plugin.workspaceManager;
      if (!workspaceManager) return;
      const panelB = workspaceManager.getMonitorPanelB();
      if (!panelB) return;

      const text = this.rightEditor?.value || '';
      // 与实时质量落盘共用同一章键构造：本章名可能不含章号（如「初始之痕」），
      // 直接用章节名会让同一章在质量历史里出现两种 key，基线把一章算成两章
      const chapterKey = buildQualityChapterKey(this.project, this.chapterNum, this.chapterName);
      // 协同写作视图不是 Markdown 文件，activeFile 推导不出项目；这里主动注入项目名，
      // 否则面板 B 的质量历史/基线拿不到项目，整章不恢复历史。
      if (this.project) {
        panelB.setActiveProject(this.project);
      }
      panelB.updateCompletion(text, chapterKey, this.lastPlanHints ?? undefined);
    } catch (e) {
      log.warn('[CoWritingView] 更新剧情完成度失败:', e);
    }
  }

  private renderMonitorPanel() {
    if (!this.monitorContainer) return;
    renderMonitorCards({
      container: this.monitorContainer,
      getInjectionLedgerText: () => this.facade.engine.getInjectionLedgerText(),
      getForeshadowSnapshot: () => {
        const snapshot = (this.facade.getSession() as unknown as {
          snapshot?: { foreshadows?: ForeshadowSnapshot };
        } | null)?.snapshot?.foreshadows;
        return snapshot || null;
      },
      getBodyPath: () => this.project && this.chapterNum ? this.getBodyPath() : '',
      getProject: () => this.project,
      getFile: path => {
        const file = this.app.vault.getAbstractFileByPath(path);
        return file instanceof TFile ? file : null;
      },
      getFiles: () => this.app.vault.getFiles(),
      getFrontmatter: file => this.app.metadataCache.getFileCache(file)?.frontmatter || {},
      getGuardSummary: () => this.liveAnalysis?.getGuardSummary?.() ?? null,
      getEditorText: () => this.rightEditor?.value || '',
    });
  }

  /** 供实时分析控制器在守卫/保存后刷新监控卡（旧实现只在布局时渲染一次） */
  refreshMonitorPanel(): void {
    this.renderMonitorPanel();
  }

  private async getAssetStatus() {
    return getAssetStatus(this.facade.knowledgeBaseManager, this.facade.getFingerprintLibrary());
  }

  private getCompletenessIcon(completeness: number): { icon: string; color: string } {
    return getCompletenessIcon(completeness);
  }

  private async renderAssetStatusBar(): Promise<void> {
    if (!this.assetStatusBar) return;
    const status = await this.getAssetStatus();
    renderAssetStatusBar(this.assetStatusBar, status, () => this.openRefillModal('knowledge'));
  }

  private openRefillModal(type: 'knowledge' | 'fingerprint'): void {
    if (type === 'knowledge') {
      if (!this.facade.knowledgeBaseManager || !this.plugin.deconstructionScheduler) {
        new Notice(t('cowrite.kbNotInitWait'));
        return;
      }
      this.facade.knowledgeBaseManager.getAllBooks().then(allBooks => {
        const incompleteBook = allBooks.find(b => b.breakdownStatus !== 'completed');
        if (incompleteBook) {
          new RefillModal(this.app, {
            type: 'knowledge',
            bookId: incompleteBook.id,
            bookName: incompleteBook.name,
            knowledgeBaseManager: this.facade.knowledgeBaseManager!,
            deconstructionScheduler: this.plugin.deconstructionScheduler!,
          }).open();
        } else {
          new Notice(t('cowrite.allBooksDeconstructed'));
        }
      }).catch(() => {
        showErrorNotice(t('cowrite.bookListFailed'));
      });
    }
  }
}
