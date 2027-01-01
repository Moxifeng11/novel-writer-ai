/**
 * deconstruction-scheduler.ts — 小说拆解调度器
 *
 * 功能：管理多本书籍的拆解任务队列，支持并发控制、进度回调、暂停/取消/恢复
 * 拆解维度：风格、节奏、技巧、结构、人设、伏笔
 *
 * 本次加固主要变更（v4.10.1）：
 * - pause 取消：暂停任务时正确取消进行中的拆解，避免后台继续运行
 * - 看门狗：Watchdog 活性检测机制，防止任务假死
 * - destroy：完整的资源销毁机制，插件卸载时清理所有任务和定时器
 * - pending 暂停：待处理任务也支持暂停入队控制
 * - 进度 debounce：进度更新防抖，减少 UI 刷新频率和写放大
 * - Map 清理：任务完成/取消/失败后及时清理内部 Map，防止内存泄漏
 */

import { App, Notice } from 'obsidian';
import { KnowledgeBaseManager, type VectorStatus } from '@/services/knowledge-base-manager';
import { FileSystemPort, ObsidianFileSystem } from '@/shared/file-system-port';
import { writeVaultText } from '@/shared/file-system-port';
import { VectorEnhancer } from './vector-enhancer';
import { LLMEnhancer, type LLMCaller, type LLMCallOptions } from './llm-enhancer';
import { resolveProviderSourceType, looksLikeLocalModelName as sharedLooksLikeLocalModelName } from '@/shared/model-source';
import {
    ALL_BREAKDOWN_DIMENSIONS,
    DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS,
    DIMENSION_LABELS,
    type BreakdownDimension,
    type DeconstructionEngineSettings,
    type DeconstructionQualityLevel,
} from '@/shared/deconstruction-settings';
import { StyleDeconstructor, StyleAnalysisResult } from './deconstructors/style-deconstructor';
import { RhythmDeconstructor, RhythmAnalysisResult } from './deconstructors/rhythm-deconstructor';
import { TechniqueDeconstructor, TechniqueAnalysisResult } from './deconstructors/technique-deconstructor';
import { ForeshadowDeconstructor, ForeshadowAnalysisResult } from './deconstructors/foreshadow-deconstructor';
import { StructureDeconstructor, StructureAnalysisResult } from './deconstructors/structure-deconstructor';
import { CharacterDeconstructor, CharacterAnalysisResult } from './deconstructors/character-deconstructor';
import { CommercialDeconstructor, CommercialAnalysisResult } from './deconstructors/commercial-deconstructor';
import { ReadabilityDeconstructor, ReadabilityAnalysisResult } from './deconstructors/readability-deconstructor';
import { DeconstructionWorkerManager } from './deconstruction-worker-manager';
import { ZhuqueDetector } from './zhuque-detector';
import { SchedulerSegmentIntegration } from './scheduler-segment-integration';
import type { AnalysisResult } from './incremental-result-aggregator';
import { SegmentAwareBreakdown } from './segment-aware-breakdown';
import { countTotalChars } from './text-segmenter';
import { ProgressEmitter } from '@/shared/progress-emitter';
import { getDegradationNotifier } from '@/shared/degradation-notifier';
import { resolvePluginWorkerUrl } from '@/shared/plugin-worker-url';
import { GenreDetector } from './genre/genre-detector';

/** LLM 增强本地模型被拒的一次性通知标记（避免每次拆解都弹） */
let llmLocalModelNotified = false;

/** 重置通知去重状态（仅测试用） */
export function resetLlmLocalModelNoticeForTest(): void {
    llmLocalModelNotified = false;
}

/**
 * 模型名是否像本地推理模型（兼容旧导出；实现已下沉 shared/model-source）。
 *
 * @param model - 模型名
 * @returns 像本地模型返回 true
 * @example
 * looksLikeLocalModelName('deepseek-r1:7b') // true
 */
export function looksLikeLocalModelName(model: string): boolean {
    return sharedLooksLikeLocalModelName(model);
}

/**
 * 通知「LLM 增强不支持本地模型」。
 *
 * 用户明确要求 LLM 增强必须用云端模型（本地会出错）。
 * 这里用统一的降级通知机制告知，而不是静默跳过。
 *
 * @param model - 被拒绝的本地模型名
 */
function notifyLlmLocalModelRejected(model: string): void {
    if (llmLocalModelNotified) return;
    llmLocalModelNotified = true;
    getDegradationNotifier().notify({
        source: 'llm',
        from: 'llm',
        to: 'statistical',
        reason: `LLM 增强不支持本地模型「${model}」——本地 7B 级模型做结构化输出成功率低且会阻塞主线程。请在设置里改用云端模型（如 deepseek / opencode）。向量模型（bge-m3）保持本地即可。`,
        severity: 'warning',
        recoverable: true,
    });
}

/** 重负载拆解通知去重（同一本书 + 同一原因只提示一次） */
const heavyTaskNotified = new Set<string>();

/** 重置重负载通知去重状态（仅测试用） */
export function resetHeavyTaskNoticeForTest(): void {
    heavyTaskNotified.clear();
}

/**
 * 通知「本次拆解开销较大」。
 *
 * @param bookName - 书名
 * @param reasons - 风险因素列表
 * @param severe - 是否严重（建议直接调整设置）
 */
function notifyHeavyDeconstruction(bookName: string, reasons: string[], severe: boolean): void {
    const key = `${bookName}|${reasons.join('|')}`;
    if (heavyTaskNotified.has(key)) return;
    heavyTaskNotified.add(key);
    getDegradationNotifier().notify({
        source: 'quality',
        from: 'full',
        to: severe ? 'reduced' : 'full',
        reason: `《${bookName}》拆解开销较大：${reasons.join('；')}。`
            + `拆解期间 Obsidian 可能卡顿——${severe
                ? '建议减少维度或关闭向量/LLM 增强后再试。'
                : '可关闭部分维度以提速。'}`,
        severity: severe ? 'warning' : 'info',
        recoverable: true,
    });
}

import { TimeEstimator } from '@/shared/time-estimator';
import { AdaptiveDebounceManager } from '@/shared/adaptive-debounce-manager';
import { QualityScorer, QualityScoringInput } from './quality-scorer';
import { yieldToUI } from '@/shared/yield';
import { parseCharacterEntries, buildCharacterCorpusUnits, parseCharacterVerifyResponse, type RawCharacterEntry } from '@/shared/corpus-builder';
import { buildCharacterVerifyPromptWithEvidence } from './llm-prompts';
import { extractCandidateEvidence } from '@/shared/character-evidence';
import { getCorpusUnitStore } from '@/shared/corpus-unit-store';
import { createLogger } from '@/shared/logger';
import { chunkOriginalText } from '@/services/knowledge-original-chunker';
import { KB_BREAKDOWN_HARD_LIMIT } from '@/shared/thresholds';
import { kbBookZhuqueDetectionFile } from '@/shared/paths';

const log = createLogger('DeconstructionScheduler');

/**
 * 语料生成的 LLM 人名校验参数（AR77 缺陷 149）。
 *
 * 全量拆解实测产出 922 个「人物」，其中大量伪人名（周围 1670 次、范围 298、
 * 高空中 305、万魔之、黄毛大、金实物…）。只校验出现次数靠前的条目：
 * 真实角色必然靠前，全量校验既贵又无收益。
 */
/** 单批校验的候选数 */
const CORPUS_VERIFY_BATCH = 20;
/** 单批校验的最大输出 token */
const CORPUS_VERIFY_MAX_OUTPUT = 2048;
/**
 * 保留阈值：低于此置信度视为伪人名（AR77 缺陷 339）。
 *
 * 旧值 0.5 与正式名单的 `LLM_VERIFY_MIN_CONFIDENCE = 0.08` 是两套口径：
 * 语料复核面对的是**已经通过正式人名校验的证据式 prompt** 的名单，同一批
 * 证据再判一次却用 6 倍阈值 → 同一证据二次抽签。实测 178 人 9 批全部成功、
 * 无漏答，0.5 却判掉 6 个（禽火神 0.3/558 次、小雨 0.1、万神 0.05、白毛狐狸 0.3、
 * 白毛异族 0.35、高冠侍者 0.1），其中 5 个在正式校验里已以 ≥0.08 放行。
 * 改为与正式名单同一阈值（0.08），口径一致；伪人名（0.05 档）仍会被剔除。
 */
const CORPUS_VERIFY_MIN_CONFIDENCE = 0.08;

import {
    kbBookBreakdownLogFile,
    kbBookDir,
    kbBookStyleFingerprintFile,
    kbBookRhythmAnalysisFile,
    kbBookWritingTechniquesFile,
    kbBookStructureBreakdownFile,
    kbBookCharacterExtractionFile,
    kbBookForeshadowDBFile,
    kbBookCommercialAnalysisFile,
    kbBookReadabilityAnalysisFile,
    kbGenreCorpusOverridesFile,
} from '@/shared/paths';
import {
    filterLearnableCandidates,
    isCorpusLearnThrottled,
    loadCorpusOverrides,
    mapWorldbuildingCategoryToCorpusKind,
    markCorpusLearned,
    mergeLearnedIntoOverrides,
    saveCorpusOverrides,
    type GenreCorpusOverridesFile,
    type LearnedCorpusCandidate,
} from './genre/genre-corpus/genre-corpus-learner';
import { GenreCorpusRegistry, buildGenreCorpusReference } from './genre/genre-corpus/genre-corpus-registry';

// 维度类型与默认配置已下沉到 shared/deconstruction-settings.ts（core 生成 DEFAULT_SETTINGS 需要），
// 此处仅再导出以兼容既有 ui / main 引用。
export type { BreakdownDimension, DeconstructionEngineSettings, DeconstructionQualityLevel };
export { ALL_BREAKDOWN_DIMENSIONS, DIMENSION_LABELS, DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS };

/**
 * 拆解维度质量评分。
 */
export interface DimensionQualityScore {
    completeness: number;
    consistency: number;
    confidence: number;
    overall: number;
    level: 'high' | 'medium' | 'low';
    usedLevel: DeconstructionQualityLevel;
}

/**
 * 拆解任务状态。
 */
export type TaskStatus = 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';

/**
 * 拆解进度。
 */
export interface BreakdownProgress {
    taskId: string;
    bookId: string;
    bookName: string;
    status: TaskStatus;
    totalProgress: number;
    currentDimension?: BreakdownDimension;
    dimensionProgress?: number;
    phase?: string;
    message?: string;
    error?: string;
    startedAt?: number;
    completedAt?: number;
    elapsed?: number;
    eta?: number;
    etaMin?: number;
    etaMax?: number;
    currentStep?: string;
}

/**
 * 拆解任务。
 */
export interface BreakdownTask {
    id: string;
    bookId: string;
    bookName: string;
    sourceText: string;
    dimensions: BreakdownDimension[];
    status: TaskStatus;
    progress: number;
    createdAt: number;
    startedAt?: number;
    completedAt?: number;
    error?: string;
    /** 向量化状态：拆解完成不等于检索可用（A5） */
    vectorStatus?: VectorStatus;
    /** 向量化失败原因 */
    vectorError?: string;
    /**
     * 失败的维度清单（DSH-20261113-21）：拆解抛错或写入失败的维度与原因。
     * 存在失败时任务状态不得为 completed、进度不得按全部完成计 100%。
     */
    failedDimensions?: Array<{ dimension: BreakdownDimension; error: string }>;
    preprocessedText?: { cleaned: string; wordCount: number; paragraphCount: number };
    /**
     * 任务识别出的题材 id（AR77 缺陷 354）。
     *
     * runTask 开始时用 GenreDetector（+ 题材语料信号）识别一次，传给各拆解器
     * （character 的性格标签表、foreshadow 的 worldbuilding 召回与题材伏笔词）。
     * 旧实现从不识别题材，8 个拆解器各自默认 xuanhuan_xianxia——西幻/都市书按修仙配置跑。
     */
    genreId?: string;
}

/**
 * 拆解完成提示（A5）：向量化失败时必须如实告知，并指路到知识库详情重试，
 * 不能无条件弹「拆解完成」让用户以为检索可用。
 * @param bookName - 书名
 * @param vector - 向量
 * @returns 文本结果
 */
export function buildBreakdownFinishNotice(
    bookName: string,
    vector: { status?: VectorStatus; error?: string },
): string {
    if (vector.status === 'failed') {
        const reason = vector.error ? `（${vector.error}）` : '';
        return `《${bookName}》拆解完成，但向量化失败${reason}，可在知识库详情重试向量化。`;
    }
    return `《${bookName}》拆解完成。可在知识库详情页点击"转为写作指纹"将结果导入指纹库。`;
}

/** 维度任务结局（DSH-20261113-21，纯函数输出） */
export interface DimensionTaskOutcome {
    status: 'completed' | 'failed';
    progress: number;
    allFailed: boolean;
    message: string;
    errorSummary: string;
}

/**
 * 维度任务结局判定（DSH-20261113-21，纯函数）。
 *
 * 语义（与 processTask 内联逻辑一致）：
 *   - 无失败维度 → completed / 100%
 *   - 有失败维度 → failed / 进度按成功维度计数（失败场景不得停在 100%）
 *   - 全部失败 → allFailed=true，提示指路重试；部分失败 → 列出失败维度名
 *
 * 选『failed』而不是新增 partial 档位：知识库卡片状态机（BreakdownStatus）
 * 没有 partial，新增会让 UI 与持久化双向膨胀；failed + error 摘要已能如实呈现。
 *
 * @param totalDimensions - 任务维度总数
 * @param failedDimensions - 失败维度与原因
 * @returns 状态/进度/提示消息
 */
export function resolveDimensionTaskOutcome(
    totalDimensions: number,
    failedDimensions: ReadonlyArray<{ dimension: BreakdownDimension; error: string }>,
): DimensionTaskOutcome {
    if (failedDimensions.length === 0) {
        return {
            status: 'completed',
            progress: 100,
            allFailed: false,
            message: '拆解完成',
            errorSummary: '',
        };
    }
    const allFailed = failedDimensions.length >= totalDimensions;
    const summary = failedDimensions
        .map(f => `${DIMENSION_LABELS[f.dimension]}: ${f.error}`)
        .join('；');
    const failedNames = failedDimensions.map(f => DIMENSION_LABELS[f.dimension]).join('、');
    const progress = Math.round(((totalDimensions - failedDimensions.length) / totalDimensions) * 100);
    return {
        status: 'failed',
        progress,
        allFailed,
        message: allFailed
            ? `拆解失败：${totalDimensions} 个维度全部失败，可在知识库详情重试`
            : `拆解部分完成（成功 ${totalDimensions - failedDimensions.length}/${totalDimensions}；失败维度：${failedNames}），可重试任务补齐`,
        errorSummary: `${allFailed ? '全部' : ''}维度拆解失败（${failedDimensions.length}/${totalDimensions}）：${summary}`,
    };
}

/**
 * 调度器选项。
 */
export interface SchedulerOptions {
    concurrency?: number;
}

const DIMENSION_OPERATION_TYPES: Record<BreakdownDimension, string> = {
    style: 'deconstruction:style',
    rhythm: 'deconstruction:rhythm',
    technique: 'deconstruction:technique',
    structure: 'deconstruction:structure',
    character: 'deconstruction:character',
    foreshadow: 'deconstruction:foreshadow',
    commercial: 'deconstruction:commercial',
    readability: 'deconstruction:readability',
};

const DIMENSION_FILE_MAP: Record<BreakdownDimension, (bookName: string, baseDir?: string) => string> = {
    style: kbBookStyleFingerprintFile,
    rhythm: kbBookRhythmAnalysisFile,
    technique: kbBookWritingTechniquesFile,
    structure: kbBookStructureBreakdownFile,
    character: kbBookCharacterExtractionFile,
    foreshadow: kbBookForeshadowDBFile,
    commercial: kbBookCommercialAnalysisFile,
    readability: kbBookReadabilityAnalysisFile,
};

const DEFAULT_DIMENSIONS: BreakdownDimension[] = ['style', 'rhythm', 'technique', 'structure', 'character', 'foreshadow'];

function generateTaskId(): string {
    return 'task_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
}

/**
 * 拆解调度设置。
 */
export interface DeconstructionSchedulerSettings {
    vectorEnhancedDeconstruction?: boolean;
    enableSegmentedBreakdown?: boolean;
    segmentedBreakdownThreshold?: number;
    segmentedBreakdownMaxWords?: number;
    qualityLevel?: DeconstructionQualityLevel;
    deconstructionEngine?: DeconstructionEngineSettings;
    /** 以下字段由插件 settings 透传，用于把拆解 LLM 路由到本地 provider */
    customProviders?: Array<{ id: string; endpoint: string; models?: string[]; sourceType?: 'cloud' | 'local' }>;
    providerKeys?: Record<string, string>;
    /**
     * EdgeOne Makers API Key（2026-11-25）。
     *
     * 用于朱雀 AIGC 检测。只在 `deconstructionEngine.includeZhuque` 为 true 时读取；
     * 未开启时完全不需要它（也不该要求用户配置）。
     */
    makersModelsKey?: string;
}

/**
 * 拆解调度器：任务队列、并发、重试与进度上报。
 */
export class DeconstructionScheduler {
    private app: App;
    private knowledgeBaseManager: KnowledgeBaseManager;
    private baseDir?: string;
    private options: Required<SchedulerOptions>;
    private tasks: Map<string, BreakdownTask> = new Map();
    private queue: string[] = [];
    private activeCount = 0;
    private fs: FileSystemPort | null = null;

    private progressCallbacks = new Set<(progress: BreakdownProgress) => void>();
    private completeCallbacks = new Set<(task: BreakdownTask) => void>();
    private failedCallbacks = new Set<(task: BreakdownTask) => void>();

    private abortControllers = new Map<string, AbortController>();
    private pauseResolvers = new Map<string, () => void>();

    private vectorEnhancer?: VectorEnhancer;
    private llmEnhancer?: LLMEnhancer;
    /** 当前增强器对应的模型/供应商/端点签名（AR77 缺陷 287） */
    private llmEnhancerKey?: string;
    private llmCallerGetter?: () => LLMCaller | undefined;
    private settingsGetter?: () => DeconstructionSchedulerSettings;
    /** 由 EngineRegistry 注入：返回当前共享 embedding 模型名（避免 services→engine 依赖） */
    private vectorModelResolver?: () => string | undefined;

    private styleDeconstructor?: StyleDeconstructor;
    private rhythmDeconstructor?: RhythmDeconstructor;
    private techniqueDeconstructor?: TechniqueDeconstructor;
    private foreshadowDeconstructor?: ForeshadowDeconstructor;
    private structureDeconstructor?: StructureDeconstructor;
    private characterDeconstructor?: CharacterDeconstructor;
    private commercialDeconstructor?: CommercialDeconstructor;
    private readabilityDeconstructor?: ReadabilityDeconstructor;

    private workerManager: DeconstructionWorkerManager;

    private taskEmitters = new Map<string, ProgressEmitter>();
    private timeEstimator: TimeEstimator;
    private dimensionStartTimes = new Map<string, number>();
    private heartbeatTimers = new Map<string, number>();
    /**
     * 维度执行期间的保活定时器（AR77 缺陷 157）。
     *
     * 与 `heartbeatTimers` 的区别：那个会**推进展示进度**（假进度），
     * 这个只写 `lastSeenAlive` —— 让 watchdog 知道「任务还活着」，
     * 但不干扰真实进度（进度由维度内部回调驱动）。
     */
    private keepAliveTimers = new Map<string, number>();
    /** 保活引用计数（任务级 + 维度级重叠，缺陷 161） */
    private keepAliveDepth = new Map<string, number>();
    /** 任务级保活定时器（覆盖收尾阶段，会刷新进度戳，缺陷 161） */
    private taskKeepAliveTimers = new Map<string, number>();
    /**
     * 最后一次「真实进度」变化的时间戳（AR77 缺陷 159）。
     * 与 `lastSeenAlive` 的区别：后者由保活定时器刷新，前者只在
     * 进度事件真正推进时更新。watchdog 用两者差值识别「假活」。
     */
    private lastProgressAt = new Map<string, number>();
    /**
     * 最近一次真正推进的总进度（AR77 缺陷 282）。
     *
     * `emitProgress` 也会被「排队中 / 已暂停 / 已取消 / 降级提示」这类
     * **非进度事件**调用。旧实现每次都刷新 `lastProgressAt`，
     * 等于只要有任何状态广播，STALL_TIMEOUT 就被重置 —— 与缺陷 265 同类。
     *
     * 现在只有 `totalProgress` 数值真的变化时才刷新进度戳。
     */
    private lastEmittedProgress = new Map<string, number>();
    /**
     * 已进入「收尾阶段」的任务 ID（AR77 缺陷 265）。
     *
     * 收尾阶段（朱雀 API / 批量落盘 / 报告写入）没有 progress 事件但确实在工作，
     * 需要用任务级保活刷新进度戳来避免被 STALL_TIMEOUT 误杀。
     *
     * 但**收尾之前**的保活绝不能刷进度戳 —— 那会把真正的死锁掩盖掉。
     * 实测（2026-12-14）：任务卡在 95% 长达 18.5 分钟，verifyCache 始终为 0，
     * 而 watchdog 因为任务级保活在刷 lastProgressAt 而没有判定死锁。
     */
    private finishingTasks = new Set<string>();

    private watchdogTimers = new Map<string, number>();
    private lastSeenAlive = new Map<string, number>();
    private static readonly WATCHDOG_INTERVAL = 30000; // 30秒检查一次
    private static readonly WATCHDOG_TIMEOUT = 120000; // 120秒无心跳判定为中断
    /**
     * 进度停滞阈值（AR77 缺陷 159）。
     *
     * keepAlive 解决了「误杀正常长维度」，但也掩盖了「真死锁」：
     * 实测卡在 technique 维度 77 分钟、progress 与 elapsed 完全冻结，
     * keepAlive 照常刷新使 watchdog 永不触发。
     *
     * 15 分钟的依据：正常路径下分块每块都会回调进度，LLM 单次请求有
     * 120–300s 超时；连续 15 分钟无**任何进度变化**只可能是死锁。
     */
    private static readonly STALL_TIMEOUT = 900000;

    private progressDebounceManager: AdaptiveDebounceManager;
    private static readonly PROGRESS_DEBOUNCE_DELAY = 500; // 进度落盘防抖延迟（ms）

    private segmentedBreakdown: SegmentAwareBreakdown;
    private segmentIntegration: SchedulerSegmentIntegration;

    private qualityScorer: QualityScorer;
    private pendingWrites: Map<string, string> = new Map();

    private dimensionCache: Map<string, { hash: string; signature: string; result: unknown }> = new Map();
    /** 维度结果缓存上限：重跑去重只需覆盖最近几本书（每本最多 8 维） */
    private static readonly DIMENSION_CACHE_MAX_ENTRIES = 16;

    constructor(
        app: App,
        knowledgeBaseManager: KnowledgeBaseManager,
        options?: SchedulerOptions & { baseDir?: string },
        private vectorStore?: { addBookSamples?(bookId: string, bookName: string, samples: unknown[], signal?: AbortSignal): Promise<unknown>; replaceBookSamples?(bookId: string, bookName: string, samples: unknown[], signal?: AbortSignal): Promise<unknown> },
        vectorEnhancer?: VectorEnhancer,
        settingsGetter?: () => DeconstructionSchedulerSettings
    ) {
        this.app = app;
        this.knowledgeBaseManager = knowledgeBaseManager;
        this.baseDir = options?.baseDir;
        this.options = {
            concurrency: options?.concurrency ?? 1,
        };
        this.vectorEnhancer = vectorEnhancer;
        this.settingsGetter = settingsGetter;
        this.timeEstimator = new TimeEstimator();
        void this.timeEstimator.loadHistory();
        this.initDeconstructors();
        this.workerManager = new DeconstructionWorkerManager(vectorEnhancer, {
            maxWorkers: 2,
            useWorker: true,
            workerUrl: resolvePluginWorkerUrl(app, 'deconstruction-worker.js') ?? undefined,
            workerFile: 'deconstruction-worker.js',
        });
        this.segmentIntegration = new SchedulerSegmentIntegration(this.workerManager);
        this.progressDebounceManager = new AdaptiveDebounceManager();
        this.segmentedBreakdown = new SegmentAwareBreakdown();
        this.qualityScorer = new QualityScorer();
    }

    private isSegmentedBreakdownEnabled(): boolean {
        if (!this.settingsGetter) return false;
        const settings = this.settingsGetter();
        if (settings.enableSegmentedBreakdown === false) return false;
        return true;
    }

    private getSegmentedBreakdownConfig(): { threshold: number; maxSegmentWords: number } {
        if (!this.settingsGetter) {
            return { threshold: 100000, maxSegmentWords: 50000 };
        }
        const settings = this.settingsGetter();
        return {
            threshold: settings.segmentedBreakdownThreshold ?? 100000,
            maxSegmentWords: settings.segmentedBreakdownMaxWords ?? 50000,
        };
    }

    /**
     * 最近一次 applyGenreToDeconstructors 注入的题材 id（2027-01-01 审计 P1：
     * setLlmEnhancer / setVectorEnhancer 会重建全部拆解器，必须重新注入并清掉
     * 上一任务的题材残留）。
     */
    private currentGenreId?: string;

    private initDeconstructors(): void {
        this.styleDeconstructor = new StyleDeconstructor(this.vectorEnhancer);
        this.rhythmDeconstructor = new RhythmDeconstructor(this.vectorEnhancer);
        this.techniqueDeconstructor = new TechniqueDeconstructor(this.vectorEnhancer);
        this.foreshadowDeconstructor = new ForeshadowDeconstructor(this.vectorEnhancer);
        this.structureDeconstructor = new StructureDeconstructor(this.vectorEnhancer);
        this.characterDeconstructor = new CharacterDeconstructor(this.vectorEnhancer);
        this.commercialDeconstructor = new CommercialDeconstructor(this.vectorEnhancer);
        this.readabilityDeconstructor = new ReadabilityDeconstructor(this.vectorEnhancer);
        if (this.llmEnhancer) {
            this.styleDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.rhythmDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.characterDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.foreshadowDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.techniqueDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.commercialDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.structureDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.readabilityDeconstructor.setLLMEnhancer(this.llmEnhancer);
        }
        // 重建后恢复题材注入（构造阶段 currentGenreId 为空，无副作用）
        if (this.currentGenreId) {
            this.applyGenreToDeconstructors(this.currentGenreId);
        }
    }

    /**
     * 注入向量增强器（可传空解除）。
     *
     * @param vectorEnhancer - 参数
     */
    setVectorEnhancer(vectorEnhancer?: VectorEnhancer): void {
        this.vectorEnhancer = vectorEnhancer;
        this.initDeconstructors();
        this.workerManager.setVectorEnhancer(vectorEnhancer);
    }

    /**
     * 注入 LLM 增强器。
     *
     * @param llmEnhancer - LLM 增强器
     */
    setLlmEnhancer(llmEnhancer: LLMEnhancer | null): void {
        this.llmEnhancer = llmEnhancer ?? undefined;
        this.initDeconstructors();
        this.workerManager.setLlmEnhancer(llmEnhancer);
    }

    /**
     * 题材串行锁（2027-01-01 审计 P1）：`maxConcurrency` 默认 2，多个任务并发时
     * 共享拆解器 / 共享 llmEnhancer.options.genreReference / workerManager.currentGenreId
     * 会被不同题材互相覆盖。不同题材的任务串行执行；同题材可并发。
     */
    private activeGenre: string | null = null;
    private genreLockCount = 0;
    private genreWaiters: Array<() => void> = [];

    private async acquireGenreLock(genre: string, signal?: AbortSignal): Promise<void> {
        while (this.activeGenre && this.activeGenre !== genre) {
            if (signal?.aborted) throw new Error('任务已取消');
            await new Promise<void>((resolve, reject) => {
                const waiter = (): void => { signal?.removeEventListener('abort', onAbort); resolve(); };
                const onAbort = (): void => {
                    // 取消时立即退出等待并移出队列（否则被取消的任务会永久挂在锁上）
                    const idx = this.genreWaiters.indexOf(waiter);
                    if (idx >= 0) this.genreWaiters.splice(idx, 1);
                    reject(new Error('任务已取消'));
                };
                this.genreWaiters.push(waiter);
                if (signal) signal.addEventListener('abort', onAbort, { once: true });
            });
        }
        this.activeGenre = genre;
        this.genreLockCount += 1;
    }

    private releaseGenreLock(genre: string | undefined): void {
        if (!genre || this.activeGenre !== genre) return;
        this.genreLockCount = Math.max(0, this.genreLockCount - 1);
        if (this.genreLockCount > 0) return;
        this.activeGenre = null;
        for (const w of this.genreWaiters.splice(0)) w();
    }

    /**
     * 把本次任务的题材 id 应用到各拆解器（AR77 缺陷 354）。
     *
     * 只对实现了 `setGenreId` 的拆解器生效（character / foreshadow 等）；
     * worker 线程内的拆解器由 `workerManager.setCurrentGenreId` 在任务载荷里下发。
     *
     * @param genreId - 识别出的题材 id
     */
    private applyGenreToDeconstructors(genreId: string): void {
        this.currentGenreId = genreId;
        const targets: Array<{ setGenreId?: (id: string) => void }> = [
            this.characterDeconstructor as unknown as { setGenreId?: (id: string) => void },
            this.foreshadowDeconstructor as unknown as { setGenreId?: (id: string) => void },
            this.techniqueDeconstructor as unknown as { setGenreId?: (id: string) => void },
        ];
        for (const t of targets) {
            try {
                if (t && typeof t.setGenreId === 'function') t.setGenreId(genreId);
            } catch (e) {
                log.debug('[DeconstructionScheduler] 题材注入拆解器失败（忽略）:', e);
            }
        }
        // 主线程和 worker 的分享实例（workerManager 持有另一套 character/foreshadow）
        try {
            const wm = this.workerManager as unknown as { setCurrentGenreId?: (id: string) => void };
            if (typeof wm.setCurrentGenreId === 'function') wm.setCurrentGenreId(genreId);
        } catch (e) {
            log.debug('[DeconstructionScheduler] 题材注入 workerManager 失败（忽略）:', e);
        }
        // AR77 缺陷 358：共享增强器的 verify prompt 也带上题材语料参照
        // 2027-01-01 审计 P1：同时记住本任务题材参照——非分段路径的共享增强器在
        // 首任务/重建时由 ensureLlmEnhancer 创建（此刻 llmEnhancer 还不存在），
        // 旧实现只在 applyGenreToDeconstructors 给已存在增强器设引 → 首任务参照为空。
        this.currentGenreReference = buildGenreCorpusReference(genreId) || undefined;
        try {
            const enh = this.llmEnhancer as unknown as { setGenreReference?: (ref?: string) => void } | undefined;
            if (typeof enh?.setGenreReference === 'function') {
                enh.setGenreReference(this.currentGenreReference);
            }
        } catch (e) {
            log.debug('[DeconstructionScheduler] 题材参照注入增强器失败（忽略）:', e);
        }
    }

    /** 最近一次识别出的题材语料参照（非分段路径共享增强器创建时使用；2027-01-01） */
    private currentGenreReference?: string;

    /**
     * 注入设置读取器。
     *
     * @param settingsGetter - 设置读取函数
     */
    setSettingsGetter(settingsGetter: () => DeconstructionSchedulerSettings): void {
        this.settingsGetter = settingsGetter;
    }

    /**
     * EngineRegistry 注入共享 embedding 模型名解析器。
     *
     * @param resolver - 解析器
     */
    setVectorModelResolver(resolver: () => string | undefined): void {
        this.vectorModelResolver = resolver;
    }

    /**
     * 设置 LLM 调用器获取器。AIEngine 是懒加载的，通过 getter 延迟获取避免在初始化阶段触发创建。
     *
     * @param getter - 读取函数
     */
    setLlmCaller(getter: () => LLMCaller | undefined): void {
        this.llmCallerGetter = getter;
    }

    /**
     * 设置拆解质量档位。
     *
     * @param level - 层级或档位
     */
    setQualityLevel(level: DeconstructionQualityLevel): void {
        if (!this.settingsGetter) return;
        const settings = this.settingsGetter();
        settings.qualityLevel = level;
        if (settings.deconstructionEngine) {
            settings.deconstructionEngine.defaultQualityLevel = level;
        }
    }

    private getQualityLevel(): DeconstructionQualityLevel {
        if (!this.settingsGetter) return 'standard';
        const settings = this.settingsGetter();
        if (settings.deconstructionEngine?.defaultQualityLevel) {
            return settings.deconstructionEngine.defaultQualityLevel;
        }
        return settings.qualityLevel ?? 'standard';
    }

    private isVectorEnhancementEnabled(): boolean {
        if (!this.vectorEnhancer) return false;
        if (!this.settingsGetter) return false;
        const settings = this.settingsGetter();
        if (settings.deconstructionEngine && typeof settings.deconstructionEngine.vectorEnabled === 'boolean') {
            return settings.deconstructionEngine.vectorEnabled;
        }
        return settings.vectorEnhancedDeconstruction ?? false;
    }

    /**
     * 读取拆解引擎设置。
     * @returns 设置对象
     */
    getDeconstructionEngineSettings(): DeconstructionEngineSettings {
        if (!this.settingsGetter) return { ...DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS };
        const settings = this.settingsGetter();
        const userDe = settings.deconstructionEngine;
        if (!userDe) return { ...DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS };
        return {
            ...DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS,
            ...userDe,
            enabledDimensions: Array.isArray(userDe.enabledDimensions) && userDe.enabledDimensions.length > 0
                ? [...userDe.enabledDimensions]
                : [...DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS.enabledDimensions],
        };
    }

    private getEnabledDimensions(): BreakdownDimension[] {
        return this.getDeconstructionEngineSettings().enabledDimensions;
    }

    private resolveDefaultDimensions(engineSettings: DeconstructionEngineSettings): BreakdownDimension[] {
        const base = engineSettings.enabledDimensions.length > 0
            ? [...engineSettings.enabledDimensions]
            : [...DEFAULT_DIMENSIONS];
        const set = new Set<BreakdownDimension>(base);
        if (engineSettings.includeCommercial && !set.has('commercial')) {
            set.add('commercial');
        }
        if (engineSettings.includeReadability && !set.has('readability')) {
            set.add('readability');
        }
        const ordered = ALL_BREAKDOWN_DIMENSIONS.filter(d => set.has(d));
        return ordered.length > 0 ? ordered : [...DEFAULT_DIMENSIONS];
    }

    private getTextSampleLimit(): number {
        const limit = this.getDeconstructionEngineSettings().textSampleLimit;
        return limit > 0 ? limit : DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS.textSampleLimit;
    }

    private isSampleModeEnabled(): boolean {
        return this.getDeconstructionEngineSettings().sampleMode === true;
    }

    private getEffectiveSourceText(task: BreakdownTask): string {
        return task.preprocessedText?.cleaned ?? task.sourceText;
    }

    /**
     * 段落计数（不构建数组）。
     *
     * 2026-11-28：旧 preprocessText 会把千万字正文 split 成 ~10 万元素数组
     * （~20MB 驻留），但全仓**没有任何消费者**——改成计数循环，
     * 语义与 `split(/\n{2,}/).filter(trim).length` 完全一致。
     *
     * @param cleaned - 清洗后的正文
     * @returns 非空段落数
     */
    private countParagraphs(cleaned: string): number {
        let count = 0;
        let hasContent = false;
        let blankRun = 0;
        for (let i = 0; i < cleaned.length; i++) {
            const ch = cleaned[i];
            if (ch === '\n') {
                blankRun++;
                if (blankRun === 2 && hasContent) {
                    count++;
                    hasContent = false;
                }
                continue;
            }
            blankRun = 0;
            if (ch !== ' ' && ch !== '\t' && ch !== '\r') hasContent = true;
        }
        if (hasContent) count++;
        return count;
    }

    /**
     * 决定拆解输入文本（全本拆解改造，2026-11-28）。
     *
     * 决策矩阵：
     * - 采样模式 → 截到 sampleLimit（mode='sample'）
     * - 分段启用且超过分段阈值 → 全本不截（mode='segmented-full'），
     *   SegmentAwareBreakdown 每段 5 万字进 Worker，逐段 yieldToUI
     * - 分段关闭且超 15 万字硬上限 → 截断护栏（mode='truncated'；
     *   老路径无分段，超限仍会卡，护栏保留）
     * - 其余 → 直通（mode='direct'）
     *
     * @param cleaned - 清洗后的全文
     * @param opts - 决策输入
     * @returns 输入文本与决策模式
     * @example
     * resolveInputPolicy(cleaned, { sampleMode: false, sampleLimit: 100000, segEnabled: true, segmentThreshold: 100000 });
     */
    private resolveInputPolicy(
        cleaned: string,
        opts: { sampleMode: boolean; sampleLimit: number; segEnabled: boolean; segmentThreshold: number },
    ): { inputText: string; mode: 'sample' | 'segmented-full' | 'truncated' | 'direct' } {
        if (opts.sampleMode) {
            if (cleaned.length > opts.sampleLimit) {
                return { inputText: cleaned.slice(0, opts.sampleLimit), mode: 'sample' };
            }
            return { inputText: cleaned, mode: 'direct' };
        }
        if (opts.segEnabled && cleaned.length > opts.segmentThreshold) {
            return { inputText: cleaned, mode: 'segmented-full' };
        }
        if (cleaned.length > KB_BREAKDOWN_HARD_LIMIT) {
            log.warn(
                `[DeconstructionScheduler] 原文 ${cleaned.length} 字超过拆解硬上限 ${KB_BREAKDOWN_HARD_LIMIT} 字，`
                + `已截断。如需全本拆解请开启「全文分批拆解」（设置 → 知识库引擎）。`,
            );
            return { inputText: cleaned.slice(0, KB_BREAKDOWN_HARD_LIMIT), mode: 'truncated' };
        }
        return { inputText: cleaned, mode: 'direct' };
    }

    private preprocessText(text: string): { cleaned: string; wordCount: number; paragraphCount: number } {
        const cleaned = text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
        const wordCount = cleaned.replace(/\s/g, '').length;
        const paragraphCount = this.countParagraphs(cleaned);
        return { cleaned, wordCount, paragraphCount };
    }

    /**
     * 最大并发数。
     * @returns 并发数
     */
    getMaxConcurrency(): number {
        const c = this.getDeconstructionEngineSettings().maxConcurrency;
        return c > 0 ? c : DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS.maxConcurrency;
    }

    /**
     * 是否启用自动升级。
     * @returns 布尔值
     */
    isAutoUpgradeEnabled(): boolean {
        return this.getDeconstructionEngineSettings().enableAutoUpgrade;
    }

    /**
     * 是否包含商业性拆解。
     * @returns 布尔值
     */
    isCommercialIncluded(): boolean {
        return this.getDeconstructionEngineSettings().includeCommercial;
    }

    /**
     * 是否包含可读性拆解。
     * @returns 布尔值
     */
    isReadabilityIncluded(): boolean {
        return this.getDeconstructionEngineSettings().includeReadability;
    }

    /**
     * 是否启用 LLM 增强。
     * @returns 布尔值
     */
    isLlmEnhancementEnabled(): boolean {
        return this.getDeconstructionEngineSettings().llmEnabled;
    }

    /**
     * 当前向量模型名。
     * @returns 模型名
     */
    getVectorModel(): string {
        // 实际向量由共享 EmbeddingService 生成；拆解设置里的 vectorModel 可能是旧值。
        // 优先返回真实模型，避免 UI/缓存 key 与实际向量模型不一致。
        const sharedModel = this.vectorModelResolver?.();
        if (sharedModel) return sharedModel;
        return this.getDeconstructionEngineSettings().vectorModel || DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS.vectorModel;
    }

    /**
     * 向量缓存条目上限。
     * @returns 数量
     */
    getVectorCacheSize(): number {
        const s = this.getDeconstructionEngineSettings().vectorCacheSize;
        return s > 0 ? s : DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS.vectorCacheSize;
    }

    /**
     * 向量批大小。
     * @returns 数量
     */
    getVectorBatchSize(): number {
        const s = this.getDeconstructionEngineSettings().vectorBatchSize;
        return s > 0 ? s : DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS.vectorBatchSize;
    }

    private async checkVectorAvailability(): Promise<{ available: boolean; reason?: string }> {
        if (!this.isVectorEnhancementEnabled()) {
            return { available: false, reason: '未启用向量增强' };
        }
        if (!this.vectorEnhancer) {
            return { available: false, reason: 'VectorEnhancer 未配置' };
        }
        try {
            const result = await this.vectorEnhancer.checkAvailability();
            return { available: result.available, reason: result.reason };
        } catch (e) {
            return { available: false, reason: e instanceof Error ? e.message : String(e) };
        }
    }

    private getFS(): FileSystemPort {
        if (!this.fs) {
            this.fs = new ObsidianFileSystem(this.app);
        }
        return this.fs;
    }

    /**
     * 添加任务。
     * @param bookId - 书籍 ID
     * @param sourceText - 参数值
     * @param dimensions - 参数值
     * @returns 文本结果
     */
    async addTask(
        bookId: string,
        sourceText: string,
        dimensions?: BreakdownDimension[]
    ): Promise<string> {
        const book = await this.knowledgeBaseManager.getBook(bookId);
        if (!book) {
            throw new Error(`书籍不存在: ${bookId}`);
        }

        // 同一本书只允许一个在途任务：并发拆解会各自「读现有 → 逐条 embed → 覆盖」，
        // 后完成者会丢掉先完成者的样本，embedding 也会重复计费。
        const active = this.getActiveTasks().find(t => t.bookId === bookId);
        if (active) {
            log.info(`[DeconstructionScheduler] 《${book.name}》已有在途任务 ${active.id}，不重复创建`);
            return active.id;
        }

        // AR77 缺陷 286：新任务不得复用本会话上一轮任务的维度缓存。
        // dimensionCache 只按 bookId:dimension 跨任务复用，且只比对内容哈希——
        // 同一版本号内改了拆解代码/提示词/模型都无法识别，旧结果会被原样再落盘。
        // 用户点「开始拆解 / 重试 / 补全」都期望按当前代码重算。
        for (const key of Array.from(this.dimensionCache.keys())) {
            if (key.startsWith(`${bookId}:`)) this.dimensionCache.delete(key);
        }

        const engineSettings = this.getDeconstructionEngineSettings();
        const resolvedDimensions = dimensions?.length
            ? dimensions
            : this.resolveDefaultDimensions(engineSettings);

        // 2026-11-25：拆解前风险预检。
        // 用户在 93 万字书上开 8 维 + 向量增强（会退回主线程）导致 Obsidian 卡死。
        // 这里在入队前就把「高开销组合」告知用户，而不是等到卡死才让用户猜。
        this.warnIfHeavyTask(book.name, sourceText.length, resolvedDimensions, engineSettings);

        const taskId = generateTaskId();
        const task: BreakdownTask = {
            id: taskId,
            bookId,
            bookName: book.name,
            sourceText,
            dimensions: resolvedDimensions,
            status: 'pending',
            progress: 0,
            createdAt: Date.now(),
        };

        this.tasks.set(taskId, task);
        await this.knowledgeBaseManager.setBreakdownStatus(bookId, 'processing', 0, undefined, {
            startedAt: task.createdAt,
            dimensions: task.dimensions,
        });
        this.queue.push(taskId);

        const emitter = new ProgressEmitter(taskId, `《${task.bookName}》拆解`);
        const stepNames = task.dimensions.map(d => DIMENSION_LABELS[d]);
        stepNames.push('向量化');
        emitter.registerSteps(stepNames);
        this.taskEmitters.set(taskId, emitter);

        this.emitProgress(task, {
            phase: '排队中',
            message: '任务已加入队列，等待执行',
        });

        this.scheduleNext();

        return taskId;
    }

    /**
     * 重跑整本书的指定维度。
     *
     * ## AR77 缺陷 260：重跑必须先清缓存
     *
     * `addTask` 的缓存键是 `bookId:dimension` + 内容哈希。**用户点「重新拆解」
     * 时期望的是「按当前代码重算」**，而内容哈希没变 → 命中缓存 →
     * `saveDimensionResult` 把**旧结果**再写一遍。
     *
     * 真实事故（2026-12-14）：修完缺陷 251–259 后连续三次 `rerunBook(character)`，
     * 任务都显示「完成 100%」，但报告文件时间戳不变、日志里没有任何维度小节——
     * 三次都命中了余额耗尽那轮留下的 202 个角色垃圾缓存。
     *
     * 缓存的本意是「同一次任务内多个维度重复读同一内容时不重算」，
     * 不该跨「用户主动重跑」生效。
     *
     * @param bookId - 书籍 ID
     * @param dimensions - 要重跑的维度（省略则全部）
     * @returns 任务 id
     */
    async rerunBook(bookId: string, dimensions?: BreakdownDimension[]): Promise<string> {
        const sourceText = await this.knowledgeBaseManager.getSourceText(bookId);
        // 清掉本书所有维度的缓存（不只 dimensions 里那几个：
        // 不传 dimensions 时要重跑全部，传了也别让没列的维度继续用旧缓存骗人）
        for (const key of Array.from(this.dimensionCache.keys())) {
            if (key.startsWith(`${bookId}:`)) this.dimensionCache.delete(key);
        }
        // AR77 缺陷 287：重跑同时清空 LLM 判定缓存（verify/alias 等），
        // 否则同一个增强器实例会把上一轮的判定结果原样返回。
        this.llmEnhancer?.clearLLMCache();
        log.info(`[DeconstructionScheduler] 重跑《${bookId}》${dimensions?.join('、') ?? '全部维度'}，已清除维度缓存与 LLM 判定缓存`);
        return await this.addTask(bookId, sourceText, dimensions);
    }

    /**
     * 取消任务。
     *
     * @param taskId - 任务 ID
     */
    async cancelTask(taskId: string): Promise<void> {
        const task = this.tasks.get(taskId);
        if (!task) return;

        const emitter = this.taskEmitters.get(taskId);

        if (task.status === 'pending') {
            this.queue = this.queue.filter(id => id !== taskId);
            task.status = 'cancelled';
            task.completedAt = Date.now();
            // 入队时已把书籍状态写成 processing；取消排队任务必须同步回 pending，
            // 否则界面会一直显示「拆解中」，直到下次启动 recoverInterruptedBooks。
            try {
                await this.knowledgeBaseManager.setBreakdownStatus(task.bookId, 'pending', 0);
            } catch (e) {
                log.warn('[DeconstructionScheduler] 取消排队任务后回写书籍状态失败:', e); // silent-ok: 状态回写失败不阻断取消
            }
            emitter?.cancel();
            this.cleanupTaskMaps(taskId);
            this.emitProgress(task, {
                phase: '已取消',
                message: '任务已取消',
            });
            return;
        }

        if (task.status === 'paused') {
            const controller = this.abortControllers.get(taskId);
            if (controller) {
                controller.abort();
            }
            this.stopWatchdog(taskId);
            this.stopHeartbeat(taskId);
            this.pauseResolvers.delete(taskId);
            // 2026-11-28 修真实缺陷（并发计数变负）：
            // paused 任务的 worker **还在跑**——它挂在 `waitForResume` 里。
            // 上面 `controller.abort()` 会让那个 Promise reject，worker 接着走
            // 自己的 `finally`，那里已经 `activeCount--` 并 `scheduleNext()`。
            // 原实现在这里**又减一次**，计数变负 → `while (activeCount < concurrency)`
            // 之后会一次启动超过上限的任务（默认 2 会变成 3+），重复计费 + 主线程卡死。
            //
            // 修法：这里绝不再碰 activeCount / scheduleNext，也**不能**提前删
            // abortControllers / cleanupTaskMaps——worker 恢复执行时还要用它们
            // （`abortControllers.delete` 在 worker 的 finally 里已有一份）。
            task.status = 'cancelled';
            task.completedAt = Date.now();
            try {
                await this.knowledgeBaseManager.setBreakdownStatus(task.bookId, 'pending', 0);
            } catch (e) {
                log.warn('[DeconstructionScheduler] 取消暂停任务后回写书籍状态失败:', e); // silent-ok: 状态回写失败不阻断取消
            }
            emitter?.cancel();
            this.emitProgress(task, {
                phase: '已取消',
                message: '任务已取消',
            });
            return;
        }

        if (task.status === 'running') {
            const controller = this.abortControllers.get(taskId);
            if (controller) {
                controller.abort();
            }
            task.status = 'cancelled';
            task.completedAt = Date.now();
            this.stopHeartbeat(taskId);
            emitter?.cancel();
            this.emitProgress(task, {
                phase: '已取消',
                message: '任务已取消',
            });
        }
    }

    /**
     * 取消某本书所有在途任务（删书时调用，避免任务继续写已删除的书目录/向量）
     *
     * @param bookId - 书籍 ID
     */
    async cancelByBook(bookId: string): Promise<void> {
        const active = this.getActiveTasks().filter(t => t.bookId === bookId);
        for (const task of active) {
            await this.cancelTask(task.id);
        }
    }

    /**
     * 移除任务。
     *
     * @param taskId - 任务 ID
     * @returns 是否移除
     */
    async removeTask(taskId: string): Promise<boolean> {
        const task = this.tasks.get(taskId);
        if (!task) return false;

        if (task.status === 'running' || task.status === 'pending' || task.status === 'paused') {
            return false;
        }

        this.queue = this.queue.filter(id => id !== taskId);
        this.tasks.delete(taskId);
        this.taskEmitters.delete(taskId);
        return true;
    }

    /**
     * 暂停任务。
     *
     * @param taskId - 任务 ID
     */
    async pauseTask(taskId: string): Promise<void> {
        const task = this.tasks.get(taskId);
        if (!task) return;

        if (task.status === 'pending') {
            this.queue = this.queue.filter(id => id !== taskId);
            task.status = 'paused';
            const emitter = this.taskEmitters.get(taskId);
            emitter?.pause();
            this.emitProgress(task, {
                phase: '已暂停',
                message: '任务已暂停',
            });
            return;
        }

        if (task.status === 'running') {
            task.status = 'paused';
            this.stopHeartbeat(taskId);
            this.stopWatchdog(taskId);
            const emitter = this.taskEmitters.get(taskId);
            emitter?.pause();
            this.emitProgress(task, {
                phase: '已暂停',
                message: '任务已暂停',
            });
        }
    }

    /**
     * 恢复任务。
     *
     * @param taskId - 任务 ID
     */
    async resumeTask(taskId: string): Promise<void> {
        const task = this.tasks.get(taskId);
        if (!task) return;

        if (task.status === 'paused') {
            if (task.startedAt !== undefined) {
                task.status = 'running';
                this.startWatchdog(taskId, task.bookId);
                const emitter = this.taskEmitters.get(taskId);
                emitter?.start();
                const resolver = this.pauseResolvers.get(taskId);
                if (resolver) {
                    resolver();
                    this.pauseResolvers.delete(taskId);
                }
                this.emitProgress(task, {
                    phase: '继续执行',
                    message: '任务已恢复',
                });
            } else {
                task.status = 'pending';
                this.queue.push(taskId);
                const emitter = this.taskEmitters.get(taskId);
                emitter?.start();
                this.emitProgress(task, {
                    phase: '排队中',
                    message: '任务已恢复，等待执行',
                });
                this.scheduleNext();
            }
        }
    }

    /**
     * 按 id 取任务。
     *
     * @param taskId - 任务 ID
     * @returns 任务或 undefined
     */
    getTask(taskId: string): BreakdownTask | undefined {
        return this.tasks.get(taskId);
    }

    /**
     * 读取全部任务。
     * @returns 任务数组
     */
    getAllTasks(): BreakdownTask[] {
        return Array.from(this.tasks.values());
    }

    /**
     * 当前设置下实际启用的拆解维度（enabledDimensions + includeCommercial/Readability）。
     *
     * @returns 维度列表（按 ALL_BREAKDOWN_DIMENSIONS 排序）
     */
    getEffectiveDimensions(): BreakdownDimension[] {
        return this.resolveDefaultDimensions(this.getDeconstructionEngineSettings());
    }

    /**
     * 读取进行中任务。
     * @returns 任务数组
     */
    getActiveTasks(): BreakdownTask[] {
        return Array.from(this.tasks.values()).filter(
            t => t.status === 'running' || t.status === 'pending' || t.status === 'paused'
        );
    }

    /**
     * 取任务的进度发射器。
     *
     * @param taskId - 任务 ID
     * @returns 发射器或 undefined
     */
    getTaskEmitter(taskId: string): ProgressEmitter | undefined {
        return this.taskEmitters.get(taskId);
    }

    /**
     * 取时间估算器。
     * @returns 估算器
     */
    getTimeEstimator(): TimeEstimator {
        return this.timeEstimator;
    }

    /**
     * estimateDecompositionTime 方法。
     * @param wordCount - 词语数量
     * @param dimensions - 维度列表
     * @param vectorEnabled - 向量启用
     * @param qualityLevel - 质量档位
      * @returns number } 结果
     */
    estimateDecompositionTime(wordCount: number, dimensions?: BreakdownDimension[], vectorEnabled?: boolean, qualityLevel?: DeconstructionQualityLevel): { etaMin: number; etaMax: number; eta: number } {
        const dims = dimensions?.length ? dimensions : DEFAULT_DIMENSIONS;
        const level = qualityLevel ?? this.getQualityLevel();
        const useVector = vectorEnabled ?? (level !== 'fast' && this.isVectorEnhancementEnabled());
        const mode: 'statistical' | 'vector' = useVector ? 'vector' : 'statistical';
        let totalEta = 0;
        let totalEtaMin = 0;
        let totalEtaMax = 0;

        for (const dim of dims) {
            const result = this.timeEstimator.estimate({
                operationType: DIMENSION_OPERATION_TYPES[dim],
                wordCount,
                mode,
            });
            totalEta += result.eta;
            totalEtaMin += result.etaMin;
            totalEtaMax += result.etaMax;
        }

        if (level === 'deep') {
            totalEta = Math.round(totalEta * 1.5);
            totalEtaMin = Math.round(totalEtaMin * 1.5);
            totalEtaMax = Math.round(totalEtaMax * 1.5);
        }

        return { eta: totalEta, etaMin: totalEtaMin, etaMax: totalEtaMax };
    }

    /**
     * 订阅整体进度。
     *
     * @param callback - 回调
     * @returns 取消订阅函数
     */
    onProgress(callback: (progress: BreakdownProgress) => void): () => void {
        this.progressCallbacks.add(callback);
        return () => this.progressCallbacks.delete(callback);
    }

    /**
     * 订阅任务完成。
     *
     * @param callback - 回调
     * @returns 取消订阅函数
     */
    onTaskComplete(callback: (task: BreakdownTask) => void): () => void {
        this.completeCallbacks.add(callback);
        return () => this.completeCallbacks.delete(callback);
    }

    /**
     * 订阅任务失败。
     *
     * @param callback - 回调
     * @returns 取消订阅函数
     */
    onTaskFailed(callback: (task: BreakdownTask) => void): () => void {
        this.failedCallbacks.add(callback);
        return () => this.failedCallbacks.delete(callback);
    }

    private scheduleNext(): void {
        const effectiveConcurrency = Math.max(1, this.getMaxConcurrency() || this.options.concurrency);
        while (this.activeCount < effectiveConcurrency && this.queue.length > 0) {
            const taskId = this.queue.shift();
            if (!taskId) break;
            // 2026-11-28：防御性校验。当前 `removeTask` 会同步 `queue.filter`
            // 清掉失效 id，所以正常流程下不会命中。但 `runTask` 遇到不存在的 task
            // 会直接 return 而不 `activeCount++`——一旦将来新增「只删 tasks 不清队列」
            // 的路径，这里就会变成自旋。校验成本是 O(1)，留着更稳。
            if (!this.tasks.has(taskId)) {
                log.info('[DeconstructionScheduler] 跳过失效队列项:', taskId);
                continue;
            }
            void this.runTask(taskId);
        }
    }

    private async runTask(taskId: string): Promise<void> {
        const task = this.tasks.get(taskId);
        if (!task) return;

        this.activeCount++;
        /**
         * 2026-11-28 修真实缺陷（队列永久死锁）：
         *
         * `activeCount++` 之后、下方真正的 `try {` 之前还有 4 个 await
         * （checkVectorAvailability / appendBreakdownLog ×2 / computeContentHash）。
         * 其中 `appendBreakdownLog` 的首个 await 读 book 不在任何 try 内，
         * `preprocessText` 在超大文本上也可能抛。任一 reject 都会**跳过 finally**
         * → `activeCount` 永久 +1，watchdog / abortControllers 残留。
         * 默认 maxConcurrency=2，累计两次后 `scheduleNext` 的
         * `while (activeCount < concurrency)` 永不再成立，整个队列死锁，
         * 且没有任何自愈路径（只在 finally 与 cancel/resume 里调度）。
         *
         * 这里用 `settled` 标志加一层兜底 finally：正常路径由内层 finally
         * 收尾并置 settled=true；前置阶段抛错时由外层收尾，不会重复递减。
         */
        let settled = false;
        try {
            task.status = 'running';
            task.startedAt = Date.now();
            this.startWatchdog(taskId, task.bookId);

            const emitter = this.taskEmitters.get(taskId);
            emitter?.start();

            const controller = new AbortController();
            this.abortControllers.set(taskId, controller);

            const qualityLevel = this.getQualityLevel();
            const vectorDimensions: BreakdownDimension[] = [];
            const degradedDimensions: BreakdownDimension[] = [];
            const degradationReasons: Array<{ dimension: string; reason: string }> = [];
            // DSH-20261113-21：失败维度收集（拆解抛错或写入失败）——存在失败时任务
            // 不得以 completed/100% 收尾，也不得弹「拆解完成」。
            const failedDimensions: Array<{ dimension: BreakdownDimension; error: string }> = [];
            const dimensionQualityScores = new Map<BreakdownDimension, DimensionQualityScore>();
            const dimensionDurations = new Map<BreakdownDimension, number>();
            const dimensionResults = new Map<BreakdownDimension, unknown>();
            const sampleMode = this.isSampleModeEnabled();
            const sampleLimit = this.getTextSampleLimit();
            const rawWordCount = task.sourceText.length;
            /**
             * 输入文本决策（2026-11-28 全本拆解改造）。
             *
             * 2026-11-25 的修法：无论 sampleMode 与否都用 KB_BREAKDOWN_HARD_LIMIT
             * （15 万字）兜底截断。这在当时是正确的冻结防护，但它让全本拆解变成
             * 「只拆前 15 万字」——千万字的书只能覆盖 1.5%。
             *
             * 现在分段链路（SegmentAwareBreakdown + Worker + yieldToUI）已经齐备，
             * 且实测千万字的字符串清洗在主线程只有 ~5ms：截断护栏对「分段启用」
             * 的场景不再必要，反而成为全本拆解的障碍。新决策：
             * - 采样模式：按 sampleLimit 截（不变）
             * - 分段启用且超过分段阈值：**全本不截**，交 SegmentAwareBreakdown
             *   分段全量拆解（每段 5 万字进 Worker，逐段 yieldToUI）
             * - 分段关闭：保留 15 万字硬上限护栏（老路径无分段，超限仍会卡）
             */
            const pre = this.preprocessText(task.sourceText);
            const segEnabled = this.isSegmentedBreakdownEnabled();
            const segConfig = this.getSegmentedBreakdownConfig();
            const segmentThreshold = sampleMode
                ? Math.min(segConfig.threshold, sampleLimit)
                : segConfig.threshold;
            const inputPolicy = this.resolveInputPolicy(pre.cleaned, {
                sampleMode,
                sampleLimit,
                segEnabled,
                segmentThreshold,
            });
            const inputText = inputPolicy.inputText;
            task.preprocessedText = inputPolicy.inputText === pre.cleaned
                ? pre
                : { cleaned: inputText, wordCount: inputText.length, paragraphCount: this.countParagraphs(inputText) };
            const wordCount = task.preprocessedText.cleaned.length;
            const isSegmented = segEnabled && !sampleMode && wordCount > segmentThreshold;
            const estimatedSegments = isSegmented ? this.segmentedBreakdown.estimateSegments(task.preprocessedText.cleaned) : 1;
            let effectiveLevel: DeconstructionQualityLevel = qualityLevel;

            // AR77 缺陷 354：识别本书题材（一次，传给拆解器 / worldbuilding 召回 / prompt 参照）。
            // 旧实现从不识别：8 个拆解器各自默认 xuanhuan_xianxia，西幻=修仙配置。
            //
            // AR77 缺陷 359：纯统计 detect 返回 generic 时，用 detectWithLLM 兜底（旧实现
            // 从未被生产路径调用过，只活在单测里）。失败/无 caller 时保持 generic。
            try {
                if (!task.genreId) {
                    const detector = new GenreDetector();
                    const detection = detector.detect(task.preprocessedText.cleaned);
                    if (detection.genreId && detection.genreId !== 'generic') {
                        task.genreId = detection.genreId;
                    } else {
                        // LLM 兜底：仅在开启 LLM 增强且有 caller 时调用（不额外增加成本）
                        const llmCaller = this.llmCallerGetter?.();
                        const llmModel = this.getDeconstructionEngineSettings().llmModel;
                        if (this.isLlmEnhancementEnabled() && llmCaller && llmModel) {
                            try {
                                // 2027-01-01 审计 P2：LLM 题材兜底也要走用户选择的供应商/端点
                                // （旧实现只传模型名，caller 默认端点）；本地模型不支持结构化输出，跳过。
                                const detCallOptions = this.resolveLlmCallOptions(llmModel);
                                if (!detCallOptions?.localModelRejected) {
                                    const llmDet = await detector.detectWithLLM(
                                        task.preprocessedText.cleaned,
                                        llmCaller,
                                        { llmModel, callOptions: detCallOptions },
                                    );
                                    if (llmDet.genreId && llmDet.genreId !== 'generic') {
                                        task.genreId = llmDet.genreId;
                                    }
                                }
                            } catch (e) {
                                log.debug('[DeconstructionScheduler] 题材 LLM 兜底识别失败（忽略）:', e);
                            }
                        }
                    }
                    if (!task.genreId) {
                        const kbBook = await this.knowledgeBaseManager.getBook(task.bookId);
                        if (kbBook?.primaryGenre) task.genreId = kbBook.primaryGenre;
                    }
                }
            } catch (e) {
                log.warn('[DeconstructionScheduler] 题材识别失败（忽略，按默认题材继续）:', e);
            }
            if (task.genreId) {
                // 2027-01-01：不同题材的任务串行（避免并发任务互相覆盖共享拆解器的题材）
                await this.acquireGenreLock(task.genreId, controller.signal);
                this.applyGenreToDeconstructors(task.genreId);
            }

            // 预检向量模型可用性
            const vectorCheck = await this.checkVectorAvailability();
            const vectorAvailable = vectorCheck.available;

            const qualityLevelLabels: Record<DeconstructionQualityLevel, string> = {
                fast: '快速模式',
                standard: '标准模式',
                deep: '深度模式',
            };

            if (qualityLevel !== 'fast' && !vectorAvailable) {
                emitter?.setProgress(0, `⚠️ 向量模型不可用（${vectorCheck.reason}），各维度向量增强将按需局部降级`);
                this.emitProgress(task, {
                    phase: '降级提示',
                    message: `⚠️ 向量模型不可用（${vectorCheck.reason}），各维度向量增强将按需局部降级`,
                    totalProgress: 0,
                });
                await this.appendBreakdownLog(task.bookName, `## ⚠️ 向量模型不可用\n\n档位: ${qualityLevelLabels[qualityLevel]}\n原因: ${vectorCheck.reason}\n策略: 保持档位不变，各维度的向量增强按需局部降级\n\n`, task.bookId);
            } else if (vectorAvailable) {
                emitter?.setProgress(0, `${qualityLevelLabels[qualityLevel]}已就绪，开始拆解`);
                this.emitProgress(task, {
                    phase: `${qualityLevelLabels[qualityLevel]}已就绪`,
                    message: `${qualityLevelLabels[qualityLevel]}已就绪，开始拆解`,
                    totalProgress: 0,
                });
            }

            const workerMode = this.workerManager.isWorkerAvailable();
            const modeLabel = workerMode ? 'Worker 线程' : '⚠️ 主线程模式';

            emitter?.setProgress(0, `开始拆解《${task.bookName}》[${qualityLevelLabels[effectiveLevel]}] [${modeLabel}]`);
            this.emitProgress(task, {
                phase: '开始拆解',
                message: `开始拆解《${task.bookName}》[${qualityLevelLabels[effectiveLevel]}] [${modeLabel}]`,
                totalProgress: 0,
            });

            const coverageLine = sampleMode
                ? `覆盖字数: ${wordCount} 字（采样模式，前 ${sampleLimit} 字，原文 ${rawWordCount} 字）`
                : `覆盖字数: ${wordCount} 字（全本，原文 ${rawWordCount} 字）`;
            let logContent = `## ${this.formatDate(new Date())} - 开始拆解\n\n任务ID: ${taskId}\n拆解维度: ${task.dimensions.map(d => DIMENSION_LABELS[d]).join('、')}\n${coverageLine}\n分析模式: ${sampleMode ? '采样模式' : '全本模式'}\n质量档位: ${qualityLevelLabels[qualityLevel]}${effectiveLevel !== qualityLevel ? `（实际: ${qualityLevelLabels[effectiveLevel]}）` : ''}\n向量增强: ${vectorAvailable && qualityLevel !== 'fast' ? '已启用' : '未启用'}\n执行模式: ${modeLabel}\n全文分批: ${isSegmented ? `是（预计 ${estimatedSegments} 段）` : '否'}\n结果聚合: ${isSegmented ? '待完成' : '不适用'}\n\n`;
            await this.appendBreakdownLog(task.bookName, logContent, task.bookId);

            try {
                // AR77 缺陷 286：缓存命中必须同时满足「全文内容哈希 + 运行配置签名」。
                // 旧实现只哈希前 10 万字且不看模型/档位/分段配置：494 万字的书
                // 后段改动哈希不变，换 LLM 模型或开关也照样命中并写回旧结果。
                const contentHash = await this.computeContentHash(this.getEffectiveSourceText(task));
                const cacheSignature = this.buildDimensionCacheSignature({
                    qualityLevel,
                    sampleMode,
                    sampleLimit,
                    vectorAvailable,
                    segEnabled,
                    segmentThreshold,
                    maxSegmentWords: segConfig.maxSegmentWords,
                });
                const totalDimensions = task.dimensions.length;
                const dimConcurrency = Math.max(1, this.getDeconstructionEngineSettings().dimensionConcurrency);
                const completedSet = new Set<BreakdownDimension>();
                let aborted = false;

                const processDimension = async (dimension: BreakdownDimension) => {
                    if (controller.signal.aborted || aborted) return;

                    const currentStatus = task.status;
                    if (currentStatus === 'paused') {
                        try {
                            await this.waitForResume(taskId, controller.signal);
                        } catch {
                            aborted = true;
                            return;
                        }
                    }

                    if (controller.signal.aborted) { aborted = true; return; }

                    const cacheKey = `${task.bookId}:${dimension}`;
                    const cached = this.dimensionCache.get(cacheKey);
                    if (cached && cached.hash === contentHash && cached.signature === cacheSignature) {
                        // 缓存命中只代表「不必重算」，不代表报告已在磁盘上：
                        // 旧实现直接 return，重拆会显示 100% 但报告缺失/陈旧。
                        try {
                            await this.saveDimensionResult(task, dimension, cached.result as AnalysisResult | undefined);
                            const filePathFn = DIMENSION_FILE_MAP[dimension];
                            if (filePathFn) {
                                const cachedScore = this.qualityScorer.calculateQualityScore({
                                    dimension,
                                    result: cached.result,
                                    textLength: wordCount,
                                    usedLevel: qualityLevel,
                                    elapsedTime: 0,
                                });
                                dimensionQualityScores.set(dimension, cachedScore);
                                await this.injectQualityScoreToFrontmatter(
                                    filePathFn(task.bookName, this.baseDir),
                                    cachedScore,
                                );
                            }
                        } catch (e) {
                            const message = e instanceof Error ? e.message : String(e);
                            log.warn(`[DeconstructionScheduler] 缓存命中但保存${DIMENSION_LABELS[dimension]}失败:`, e);
                            failedDimensions.push({ dimension, error: `缓存命中但保存失败: ${message}` });
                            return;
                        }
                        // AR77 缺陷 286：缓存里存的是裸 result；旧实现又包了一层
                        // `{ usedVector, result }` 写进 dimensionResults，而正常路径写的
                        // 是裸结果——crossValidate 按字段路径取值全部落空，交叉验证被静默跳过。
                        dimensionResults.set(dimension, cached.result);
                        completedSet.add(dimension);
                        const progress = Math.round((completedSet.size / totalDimensions) * 100);
                        task.progress = progress;
                        emitter?.nextStep(`${DIMENSION_LABELS[dimension]} (缓存命中)`);
                        this.emitProgress(task, {
                            currentDimension: dimension,
                            dimensionProgress: 100,
                            phase: DIMENSION_LABELS[dimension],
                            message: `${DIMENSION_LABELS[dimension]} (缓存命中)`,
                            totalProgress: progress,
                        });
                        return;
                    }

                    emitter?.nextStep(`正在进行${DIMENSION_LABELS[dimension]}...`);
                    const dimensionStartTime = Date.now();
                    this.dimensionStartTimes.set(`${taskId}:${dimension}`, dimensionStartTime);

                    this.emitProgress(task, {
                        currentDimension: dimension,
                        dimensionProgress: 0,
                        phase: DIMENSION_LABELS[dimension],
                        message: `正在进行${DIMENSION_LABELS[dimension]}...`,
                        totalProgress: Math.round((completedSet.size / totalDimensions) * 100),
                    });

                    // 缺陷 157：维度执行区间内保活，避免长 LLM 等待/全本扫描被 watchdog 误杀。
                    // 用 try/finally 包住原有 try/catch：processDimension 有多条提前 return，
                    // 只有 finally 能保证每条退出路径都清理定时器。
                    this.startKeepAlive(taskId);
                    try {
                    try {
                        // AR77 缺陷 234：与取消信号竞速。底层 await 若不响应 abort，
                        // 会让整个维度循环永久挂起、activeCount 永不归还（实测 24% 卡死）。
                        const breakdownOutput = await this.raceWithAbort(
                            this.breakdownDimension(task, dimension, (dimProgress, message) => {
                            const overallProgress = Math.round(
                                ((completedSet.size + dimProgress / 100) / totalDimensions) * 100
                            );
                            task.progress = overallProgress;
                            emitter?.setStepProgress(dimProgress, message);
                            this.emitProgress(task, {
                                currentDimension: dimension,
                                dimensionProgress: dimProgress,
                                phase: DIMENSION_LABELS[dimension],
                                message,
                                totalProgress: overallProgress,
                            });
                            this.scheduleProgressPersist(task.bookId, overallProgress);
                            }, controller.signal, vectorAvailable && qualityLevel !== 'fast', degradedDimensions, degradationReasons),
                            controller.signal,
                        );

                        const usedVector = breakdownOutput.usedVector;
                        const dimResult = breakdownOutput.result;

                        const dimensionDuration = Date.now() - dimensionStartTime;
                        dimensionDurations.set(dimension, dimensionDuration);
                        this.timeEstimator.record({
                            operationType: DIMENSION_OPERATION_TYPES[dimension],
                            wordCount,
                            mode: usedVector ? 'vector' : 'statistical',
                            duration: dimensionDuration,
                        });
                        void this.timeEstimator.saveHistory();

                        if (dimResult !== undefined && dimResult !== null) {
                            // 非分段维度的 saveAnalysisToMarkdown 失败只 log.warn；
                            // 这里按报告 mtime 兜底：缺失或仍是本次任务开始前的旧报告，
                            // 都不能算完成（否则界面 100% 但报告为空/陈旧）。
                            const reportPath = DIMENSION_FILE_MAP[dimension]?.(task.bookName, this.baseDir);
                            if (reportPath) {
                                const stat = await this.app.vault.adapter.stat(reportPath).catch(() => null);
                                const startedAt = task.startedAt ?? task.createdAt;
                                if (!stat || (startedAt > 0 && stat.mtime < startedAt - 5000)) {
                                    const message = `报告未写入或未更新：${reportPath}`;
                                    log.warn(`[DeconstructionScheduler] ${DIMENSION_LABELS[dimension]} ${message}`);
                                    failedDimensions.push({ dimension, error: message });
                                    return;
                                }
                            }
                            dimensionResults.set(dimension, dimResult);
                            // 2026-11-28 修真实缺陷（无界内存）：缓存按 bookId:dimension 累积
                            // 整份维度分析结果，几十本书后不释放。设插入序上限，
                            // 超限淘汰最早条目（Map 迭代序=插入序）。
                            this.dimensionCache.set(cacheKey, { hash: contentHash, signature: cacheSignature, result: dimResult });
                            while (this.dimensionCache.size > DeconstructionScheduler.DIMENSION_CACHE_MAX_ENTRIES) {
                                const oldest = this.dimensionCache.keys().next().value;
                                if (oldest === undefined) break;
                                this.dimensionCache.delete(oldest);
                            }
                        } else {
                            const message = '维度未产出结果';
                            log.warn(`[DeconstructionScheduler] ${DIMENSION_LABELS[dimension]} ${message}`);
                            failedDimensions.push({ dimension, error: message });
                            return;
                        }

                        const isDegraded = degradedDimensions.includes(dimension);
                        const scoringInput: QualityScoringInput = {
                            dimension,
                            result: dimResult,
                            textLength: wordCount,
                            usedLevel: effectiveLevel,
                            elapsedTime: dimensionDuration,
                        };
                        const qualityScore = this.qualityScorer.calculateQualityScore(scoringInput);
                        if (isDegraded) {
                            const adjusted: DimensionQualityScore = {
                                ...qualityScore,
                                confidence: Math.max(30, qualityScore.confidence - 15),
                                completeness: Math.max(40, qualityScore.completeness - 10),
                            };
                            adjusted.overall = Math.round(0.4 * adjusted.completeness + 0.3 * adjusted.consistency + 0.3 * adjusted.confidence);
                            adjusted.level = adjusted.overall >= 80 ? 'high' : adjusted.overall >= 50 ? 'medium' : 'low';
                            dimensionQualityScores.set(dimension, adjusted);
                        } else {
                            dimensionQualityScores.set(dimension, qualityScore);
                        }
                        const finalScore = dimensionQualityScores.get(dimension)!;
                        const needUpgrade = this.qualityScorer.shouldUpgrade(finalScore);
                        const suggestedLevel = this.qualityScorer.suggestLevel(finalScore);

                        let dimLog = `### ${DIMENSION_LABELS[dimension]} - 完成\n`;
                        dimLog += `耗时: ${dimensionDuration}ms\n`;
                        dimLog += `向量增强: ${usedVector ? '已使用' : '未使用'}\n`;
                        dimLog += `质量评分: ${finalScore.overall}/100 (${finalScore.level})\n`;
                        dimLog += `  - 完整性: ${finalScore.completeness}/100\n`;
                        dimLog += `  - 一致性: ${finalScore.consistency}/100\n`;
                        dimLog += `  - 置信度: ${finalScore.confidence}/100\n`;
                        dimLog += `实际档位: ${qualityLevelLabels[finalScore.usedLevel]}\n`;
                        if (isDegraded) {
                            const reason = degradationReasons.find(r => r.dimension === dimension)?.reason || '未知原因';
                            dimLog += `降级原因: ${reason}\n`;
                        }
                        if (needUpgrade) {
                            dimLog += `⚠️ 建议升级到 ${qualityLevelLabels[suggestedLevel]}（综合评分 < 60，暂不自动重跑，仅标记）\n`;
                        }
                        dimLog += `\n`;
                        await this.appendBreakdownLog(task.bookName, dimLog, task.bookId);

                        const filePathFn = DIMENSION_FILE_MAP[dimension];
                        if (filePathFn && dimResult !== undefined && dimResult !== null) {
                            const filePath = filePathFn(task.bookName, this.baseDir);
                            await this.injectQualityScoreToFrontmatter(filePath, finalScore);
                        }

                        if (usedVector) {
                            vectorDimensions.push(dimension);
                        }

                        await yieldToUI();
                    } catch (dimError) {
                        if (controller.signal.aborted) {
                            aborted = true;
                            return;
                        }
                        const dimErrorMessage = dimError instanceof Error ? dimError.message : String(dimError);
                        log.warn(`[DeconstructionScheduler] 维度 ${dimension} 拆解失败:`, dimError);
                        // DSH-20261113-21 ①②：失败维度不得进 completedSet（否则循环结束
                        // 无条件 completed/100% 弹「拆解完成」），必须进 failedDimensions
                        // 供任务状态与 UI 提示使用；进度只按成功维度计数。
                        if (!task.failedDimensions) task.failedDimensions = [];
                        task.failedDimensions.push({ dimension, error: dimErrorMessage });
                        failedDimensions.push({ dimension, error: dimErrorMessage });
                        await this.appendBreakdownLog(task.bookName, `### ${DIMENSION_LABELS[dimension]} - 失败\n\n错误: ${dimErrorMessage}\n\n`, task.bookId);
                        task.progress = Math.round((completedSet.size / totalDimensions) * 100);
                        return;
                    }
                    } finally {
                        this.stopKeepAlive(taskId);
                    }

                    completedSet.add(dimension);
                    task.progress = Math.round((completedSet.size / totalDimensions) * 100);
                };

                await this.runWithConcurrencyLimit(task.dimensions, dimConcurrency, processDimension);

                if (aborted) {
                    throw new Error('aborted');
                }

                // AR77 缺陷 265：所有维度处理完毕 → 进入收尾阶段。
                // 从这里开始没有 progress 事件，需要靠保活刷进度戳避免被 STALL_TIMEOUT 误杀。
                this.markFinishing(taskId);

                // 朱雀人味检测（2026-11-25）：作为**独立后置检查**，不混进 8 个统计维度。
                //
                // 为什么独立：
                // 1. 8 维都是本地统计（可降级到纯统计），朱雀是外部 API（拿不到就是拿不到）
                // 2. 它测的是「人味」这个单一整体属性，不是可拆解的维度
                // 3. 混进 BreakdownDimension 要改 6 处 Record 类型，且会污染维度计数/进度
                //
                // 失败不影响主流程：朱雀不可用只记日志，不让整个拆解失败。
                await this.runZhuquePostCheck(task, inputText, emitter);

                // 先落批量写（成功维度的质量分 frontmatter），再判定失败——
                // 失败早退不能把成功维度已产出的数据留在 pending 里丢掉。
                await this.flushBatchWrites();
                await yieldToUI();

                // 收尾阶段（朱雀 API / 批量落盘）也可能被取消：取消后不得再走
                // completed 分支，否则用户先看到「已取消」又收到「拆解完成」。
                if (controller.signal.aborted || (task.status as TaskStatus) === 'cancelled') {
                    throw new Error('任务已取消');
                }

                // DSH-20261113-21 ②：存在失败维度时不得以 completed/100% 收尾，也不得弹
                // 「拆解完成」。结局由 resolveDimensionTaskOutcome 统一判定（failed 档位，
                // 进度按成功维度计数）。
                const outcome = resolveDimensionTaskOutcome(totalDimensions, failedDimensions);
                if (outcome.status === 'failed') {
                    task.status = outcome.status;
                    task.completedAt = Date.now();
                    task.progress = outcome.progress;
                    task.error = outcome.errorSummary;
                    emitter?.setProgress(outcome.progress, `《${task.bookName}》${outcome.message}`);
                    this.emitProgress(task, {
                        totalProgress: outcome.progress,
                        phase: '拆解失败',
                        message: `《${task.bookName}》${outcome.message}`,
                    });
                    this.flushProgressPersist(task.bookId);
                    await this.knowledgeBaseManager.setBreakdownStatus(task.bookId, 'failed', outcome.progress, outcome.errorSummary, {
                        startedAt: task.startedAt ?? task.createdAt,
                        dimensions: task.dimensions,
                        failedDimensions,
                    });
                    log.warn(`[DeconstructionScheduler] 《${task.bookName}》${outcome.message}`);
                    return;
                }

                const crossValidationResults = this.qualityScorer.crossValidate(dimensionResults as unknown as Partial<Record<BreakdownDimension, unknown>>);

                task.status = 'completed';
                task.completedAt = Date.now();
                task.progress = 100;

                const finishMessage = degradedDimensions.length > 0
                    ? `《${task.bookName}》拆解完成（${qualityLevelLabels[effectiveLevel]}，向量增强 ${vectorDimensions.length}/${totalDimensions}，${degradedDimensions.length} 维度降级）`
                    : `《${task.bookName}》拆解完成（${qualityLevelLabels[effectiveLevel]}，向量增强 ${vectorDimensions.length}/${totalDimensions}）`;

                emitter?.setProgress(100, finishMessage);
                emitter?.complete();
                this.emitProgress(task, {
                    totalProgress: 100,
                    phase: '拆解完成',
                    message: finishMessage,
                });

                this.flushProgressPersist(task.bookId);
                await this.knowledgeBaseManager.setBreakdownStatus(task.bookId, 'completed', 100, undefined, {
                    startedAt: task.startedAt ?? task.createdAt,
                    dimensions: task.dimensions,
                    failedDimensions: [],
                    // AR77 缺陷 141：把真实覆盖量写进书籍元信息，详情页据此展示
                    // 「分析覆盖 10 万字 / 全文 366 万字」，而不是只显示全文字数。
                    analyzedWords: wordCount,
                    sampleMode,
                });

                // AR77 缺陷 144：把拆解产物转成语料单元。
                //
                // 旧实现只有「风格指纹」被下游消费；人设/节奏/结构/伏笔拆完落盘后
                // 没有任何读取方——等于白拆。这里在完成时把人设产物提炼成
                // 「触发词 → 角色内核」的语料单元，供写作时按词激活。
                //
                // 失败只记日志：语料是增强，不能反过来让拆解报失败。
                try {
                    // AR77 缺陷 288：优先用本轮内存里的结果；报告 frontmatter 在缺陷 237
                    // 之后只保留标量，按旧 JSON 结构解析必得 0 条 → 旧语料永远不更新。
                    await this.extractCorpusUnits(
                        task,
                        dimensionResults.get('character') as CharacterAnalysisResult | undefined,
                    );
                } catch (e) {
                    log.warn('[DeconstructionScheduler] 语料单元生成失败（不影响拆解结果）:', e);
                }
            
                let finishLog = `## 拆解完成\n\n`;
                finishLog += `质量档位: ${qualityLevelLabels[effectiveLevel]}\n`;
                finishLog += `分析模式: ${sampleMode ? '采样模式' : '全本模式'}\n`;
                finishLog += `实际覆盖字数: ${wordCount} 字${sampleMode ? `（采样，原文 ${rawWordCount} 字）` : `（全本，原文 ${rawWordCount} 字）`}\n`;
                finishLog += `全文分批: ${isSegmented ? `是（${estimatedSegments} 段）` : '否'}\n`;
                finishLog += `结果聚合: ${isSegmented ? '已完成' : '不适用'}\n`;
                finishLog += `向量增强维度: ${vectorDimensions.length > 0 ? vectorDimensions.map(d => DIMENSION_LABELS[d]).join('、') : '无'}\n\n`;
            
                finishLog += `### 质量评分总览\n\n| 维度 | 综合评分 | 等级 | 完整性 | 一致性 | 置信度 | 耗时 |\n|------|----------|------|--------|--------|--------|------|\n`;
                for (const dim of task.dimensions) {
                    const score = dimensionQualityScores.get(dim);
                    const duration = dimensionDurations.get(dim);
                    if (score && duration !== undefined) {
                        finishLog += `| ${DIMENSION_LABELS[dim]} | ${score.overall} | ${score.level} | ${score.completeness} | ${score.consistency} | ${score.confidence} | ${duration}ms |\n`;
                    }
                }
                finishLog += `\n`;

                if (crossValidationResults.length > 0) {
                    const passedCount = crossValidationResults.filter(r => r.passed).length;
                    finishLog += `### 交叉验证（${passedCount}/${crossValidationResults.length} 通过）\n\n| 规则 | 维度A→B | 值A | 值B | 结果 | 说明 |\n|------|---------|------|------|------|------|\n`;
                    for (const cv of crossValidationResults) {
                        const dimPair = `${cv.rule.dimensionA}→${cv.rule.dimensionB}`;
                        finishLog += `| ${cv.rule.name} | ${dimPair} | ${cv.valueA} | ${cv.valueB} | ${cv.passed ? '✅' : '❌'} | ${cv.message} |\n`;
                    }
                    finishLog += `\n`;
                } else {
                    finishLog += `### 交叉验证\n\n无可执行的交叉验证规则（缺少必要维度结果）\n\n`;
                }

                await this.appendBreakdownLog(task.bookName, finishLog, task.bookId);

                if (degradedDimensions.length > 0) {
                    let summary = `## 降级摘要\n\n| 维度 | 降级原因 |\n|------|----------|\n`;
                    for (const dr of degradationReasons) {
                        summary += `| ${DIMENSION_LABELS[dr.dimension as BreakdownDimension]} | ${dr.reason} |\n`;
                    }
                    await this.appendBreakdownLog(task.bookName, summary, task.bookId);
                }

                try {
                    if (this.vectorStore && typeof this.vectorStore.addBookSamples === 'function') {
                        emitter?.nextStep('正在向量化...');
                        this.startHeartbeat(taskId, 0, 100, '向量化处理中...', true);
                        await this.vectorizeBook(task.bookId, task.bookName, controller.signal);
                        this.stopHeartbeat(taskId);
                        await this.recordVectorOutcome(task);
                        emitter?.setStepProgress(100, '向量化完成');
                        log.info(`[DeconstructionScheduler] 《${task.bookName}》向量化完成`);
                    }
                } catch (vecError) {
                    this.stopHeartbeat(taskId);
                    await this.recordVectorOutcome(task, vecError);
                }

                for (const cb of this.completeCallbacks) {
                    try {
                        cb(task);
                    } catch (e) {
                        log.warn('[DeconstructionScheduler] 完成回调执行失败:', e);
                    }
                }

                try {
                    // A5: 向量化失败不能再提示「拆解完成」了事，必须说明参考内容不可检索并指路重试
                    new Notice(
                        buildBreakdownFinishNotice(task.bookName, {
                            status: task.vectorStatus,
                            error: task.vectorError,
                        }),
                        task.vectorStatus === 'failed' ? 10000 : 6000,
                    );
                } catch { // silent-ok: 通知构造失败不能把已完成的任务改成失败
                }
            } catch (error) {
                // 先置 settled：下面的状态写盘/日志 await 若再次抛错，
                // 内层 finally 仍会跑（finally 一定执行），但外层兜底 finally
                // 不该再减一次 activeCount——否则计数变负、并发上限被突破。
                settled = true;
                this.stopHeartbeat(taskId);
                const finalStatus = task.status as TaskStatus;
                if (finalStatus === 'cancelled') {
                    emitter?.cancel();
                    this.cancelProgressPersist(task.bookId);
                    await this.knowledgeBaseManager.setBreakdownStatus(task.bookId, 'pending', task.progress);
                } else {
                    task.status = 'failed';
                    task.completedAt = Date.now();
                    task.error = error instanceof Error ? error.message : String(error);

                    emitter?.fail(task.error);
                    this.emitProgress(task, {
                        phase: '拆解失败',
                        message: `《${task.bookName}》拆解失败`,
                        error: task.error,
                    });

                    this.flushProgressPersist(task.bookId);
                    await this.knowledgeBaseManager.setBreakdownStatus(task.bookId, 'failed', task.progress, task.error, {
                        startedAt: task.startedAt ?? task.createdAt,
                        dimensions: task.dimensions,
                        failedDimensions: task.failedDimensions ?? [],
                    });
                    await this.appendBreakdownLog(task.bookName, `## 拆解失败\n\n错误: ${task.error}\n\n`, task.bookId);

                    for (const cb of this.failedCallbacks) {
                        try {
                            cb(task);
                        // silent-ok: 失败回调异常不影响拆解任务状态
                        } catch (e) {
                            log.warn('[DeconstructionScheduler] 失败回调执行失败:', e);
                        }
                    }
                }
            } finally {
                settled = true;
                this.stopHeartbeat(taskId);
                this.stopWatchdog(taskId);
                this.abortControllers.delete(taskId);
                this.pauseResolvers.delete(taskId);
                this.cleanupTaskMaps(taskId);
                this.releaseGenreLock(task.genreId);
                this.activeCount--;
                this.scheduleNext();
                // 2026-11-28 修真实缺陷（无界内存）：任务终态后 tasks Map 仍长持
                // 整本原文（93 万字 ≈ 1.9MB × sourceText + preprocessedText 两份），
                // 几十本书后内存持续上涨。终态后无人再读原文（重试已改走 rerunBook
                // 从知识库重读），这里释放。
                task.sourceText = '';
                task.preprocessedText = undefined;
            }
        } catch (prepError) {
            // 只在「前置准备阶段就已失败」时进入：内层 try 尚未开始，
            // 内层 finally 没跑过，所以这里必须自己收尾。
            log.error('[DeconstructionScheduler] 拆解前置准备失败，任务终止:', prepError);
            task.status = 'failed';
            task.error = prepError instanceof Error ? prepError.message : String(prepError);
            task.sourceText = '';
            task.preprocessedText = undefined;
            void this.appendBreakdownLog(
                task.bookName,
                `## 拆解失败（前置准备）\n\n错误: ${task.error}\n\n`,
                task.bookId,
            ).catch(() => { /* silent-ok: 日志写入失败不能再次抛出，否则外层 catch 逃逸 */ });
        } finally {
            if (!settled) {
                this.stopHeartbeat(taskId);
                this.stopWatchdog(taskId);
                this.abortControllers.delete(taskId);
                this.pauseResolvers.delete(taskId);
                this.cleanupTaskMaps(taskId);
                this.releaseGenreLock(task.genreId);
                this.activeCount--;
                this.scheduleNext();
            }
        }
    }

    private async waitForResume(taskId: string, signal: AbortSignal): Promise<void> {
        return new Promise<void>((resolve, reject) => {
            const onAbort = () => {
                signal.removeEventListener('abort', onAbort);
                this.pauseResolvers.delete(taskId);
                reject(new Error('任务已取消'));
            };
            // 2026-11-28 修真实缺陷（监听器泄漏）：resumeTask 走 resolve 时 onAbort
            // 永不触发，监听器会一直挂在任务级 controller 上（每个 pause→resume
            // 循环漏一个）。两条退路都解绑，resolve 路径用包装函数先摘监听。
            const onResolved = () => {
                signal.removeEventListener('abort', onAbort);
                resolve();
            };
            this.pauseResolvers.set(taskId, onResolved);
            signal.addEventListener('abort', onAbort, { once: true });
        });
    }

    private shouldUseSegmentedDimension(task: BreakdownTask): boolean {
        const config = this.getSegmentedBreakdownConfig();
        const threshold = this.isSampleModeEnabled()
            ? Math.min(config.threshold, this.getTextSampleLimit())
            : config.threshold;
        const text = this.getEffectiveSourceText(task);
        return text.length > threshold || (this.isSegmentedBreakdownEnabled() && this.segmentIntegration.shouldSegment(text, {
            maxDirectWords: config.threshold,
            maxSegmentWords: config.maxSegmentWords,
        }));
    }

    private async breakdownDimensionWithSegments(
        task: BreakdownTask,
        dimension: BreakdownDimension,
        onProgress: (progress: number, message: string) => void,
        signal: AbortSignal,
        vectorAvailable: boolean,
        degradedDimensions: BreakdownDimension[],
        degradationReasons: Array<{ dimension: string; reason: string }>
    ): Promise<{ usedVector: boolean; result: AnalysisResult | undefined }> {
        const config = this.getSegmentedBreakdownConfig();
        const useVector = vectorAvailable && this.isVectorEnhancementEnabled();
        const maxDirectWords = this.isSampleModeEnabled()
            ? Math.min(config.threshold, this.getTextSampleLimit())
            : config.threshold;
        const llmEnabled = this.isLlmEnhancementEnabled();
        const llmCaller = this.llmCallerGetter?.();
        const llmModel = this.getDeconstructionEngineSettings().llmModel;
        const llmCallOptions = llmModel ? this.resolveLlmCallOptions(llmModel) : undefined;
        // 本地模型被拒时不能创建增强器：否则每个维度都会拿 localModelRejected
        // 的 callOptions 去请求默认端点（模型不存在），白跑且难排查。
        if (llmCallOptions?.localModelRejected) notifyLlmLocalModelRejected(llmModel);
        // AR77 缺陷 281：把角色校验的批级进度回调接出来。
        //
        // 96% 阶段（校验）此前在界面上是完全静止的：58 批跑 14 分钟，
        // 进度条停在 96 不动。这里把批级进度映射到 96→98，每完成一批推进一点：
        //   - 校验批 0%..100% → 96..98（校验占增强阶段主要时间）
        //   - 每推进一次都会走 onProgress → emitProgress → 刷 lastProgressAt
        //   - 用户能看到「96% → 96.3% → ...」，watchdog 也能区分在跑还是卡死
        // 仅当该维度是 character 时回调才有效（其它维度不调用 verifyCharactersWithLLM）。
        // 回调走 breakdownDimensionWithSegments 的 onProgress → 上层统一做：
        // task.progress、emitter、emitProgress（进而刷新 lastProgressAt）、进度落盘。
        const onVerifyProgress = (done: number, total: number, failed: number, elapsedMs: number): void => {
            if (total <= 0) return;
            // AR77 缺陷 281/282：每完成一批 = 真实推进，显式刷新停滞计时。
            // 即使 totalProgress 取整后没变（96→96），也不能让 watchdog 误判停滞。
            this.lastProgressAt.set(task.id, Date.now());
            const ratio = Math.min(1, done / total);
            const pct = Math.min(98, Math.max(96, Math.round(96 + ratio * 2)));
            const label = DIMENSION_LABELS[dimension];
            onProgress(
                pct,
                `${label} 角色校验 ${done}/${total} 批`
                    + `${failed > 0 ? `（失败 ${failed}）` : ''}`
                    + `（已用 ${Math.round(elapsedMs / 1000)}s）`,
            );
        };
        const llmEnhancer = (llmEnabled && llmCaller && llmModel && !llmCallOptions?.localModelRejected)
            ? new LLMEnhancer(llmCaller, {
                llmModel,
                maxTokens: 4096,
                callOptions: { ...llmCallOptions, signal },
                onVerifyProgress,
                // AR77 缺陷 358：把当前题材语料参照注入 verify prompt（防 巨龙/精灵/紫府 被当人名）。
                genreReference: task.genreId ? buildGenreCorpusReference(task.genreId) : undefined,
                // AR77 缺陷 344：verifyCharactersWithLLM 之后的 LLM 阶段（别名/复合词/
                // 关系/性格/性别复核…）不走 onVerifyProgress、也不发 progress → 15 分钟
                // STALL_TIMEOUT 会把正在工作的任务判「死锁」并 abort（实测 task_my0phcvz
                // 在 06:41 校验结束后又跑了 69 次 LLM 调用，06:57 被 aborted）。
                // 每次 LLM 调用都刷新停滞计时。
                onLlmActivity: () => {
                    this.lastProgressAt.set(task.id, Date.now());
                },
            })
            : undefined;
        const text = this.getEffectiveSourceText(task);

        try {
            const result = await this.segmentIntegration.analyzeWithSegments<AnalysisResult>(
                dimension,
                text,
                signal,
                {
                    maxDirectWords,
                    maxSegmentWords: config.maxSegmentWords,
                    useVector,
                    llmEnabled: this.isLlmEnhancementEnabled() && !!llmEnhancer,
                    llmEnhancer,
                    onSegmentProgress: (_dim, segmentIndex, totalSegments, segmentProgress) => {
                        // 缺陷 158：`totalSegments` 是估算值，实际切出的块可以更多，
                        // 直接当分母会显示「第 101/74 块」。用夹紧后的比例算进度，
                        // 文案在越界时改成「已处理 N 块」。
                        const doneBlocks = segmentIndex + segmentProgress;
                        const safeTotal = Math.max(1, totalSegments);
                        const mappedProgress = Math.min(
                            90,
                            Math.round((doneBlocks / safeTotal) * 90),
                        );
                        const label = doneBlocks > safeTotal
                            ? `${DIMENSION_LABELS[dimension]} 已处理 ${Math.ceil(doneBlocks)} 块...`
                            : `${DIMENSION_LABELS[dimension]} 第 ${segmentIndex + 1}/${safeTotal} 块处理中...`;
                        onProgress(mappedProgress, label);
                    },
                    onOverallProgress: (_dim, progress, message) => {
                        onProgress(Math.min(90, Math.round(progress * 0.9)), message);
                    },
                    // 缺陷 160：combine 之后的 LLM 增强此前完全静默，
                    // 517 万字书卡在这一段 77 分钟而界面停在分块最后一条。
                    // 90 是分块阶段上限，增强阶段给 90→99 的区间。
                    // AR77 缺陷 276：95→99 的区间要按子阶段细分，不能一律 95。
                    //
                    // 真实事故（2026-12-14）：任务在 95% 停了 15 分钟以上，
                    // 用户完全无法判断是在跑还是死了。实际进度戳一直在动
                    //（stallSec 只有 270 秒），只是**百分比不更新**——
                    // 校验、别名判定、向量增强、LLM 增强四个阶段全被映射成 95。
                    //
                    // 修法：按子阶段递增。阶段名里带「校验/别名」→ 96，
                    //「向量」→ 97，「增强」→ 98，其余 → 95。
                    // 这样用户至少能看到「还在往前挪」。
                    onEnhanceProgress: (_dim, message) => {
                        let pct = 95;
                        if (/校验/.test(message)) pct = 96;
                        else if (/别名/.test(message)) pct = 96;
                        else if (/向量/.test(message)) pct = 97;
                        else if (/增强/.test(message)) pct = 98;
                        onProgress(pct, message);
                    },
                }
            );

            if (dimension === 'structure') {
                const structure = result.combinedResult as StructureAnalysisResult;
                if (structure.stats) structure.stats.totalWordCount = countTotalChars(task.sourceText);
            }

            if (signal.aborted) throw new Error('任务已取消');
            await this.saveDimensionResult(task, dimension, result.combinedResult);
            onProgress(100, `${DIMENSION_LABELS[dimension]} 全文分块拆解完成（${result.totalSegments} 块）`);
            return { usedVector: useVector, result: result.combinedResult };
        } catch (error) {
            // 取消不是「向量失败」：不能再降级重跑纯统计
            if (signal.aborted) throw error;
            if (error instanceof TypeError || error instanceof ReferenceError) {
                throw error;
            }
            if (useVector) {
                degradedDimensions.push(dimension);
                degradationReasons.push({ dimension, reason: error instanceof Error ? error.message : String(error) });
                onProgress(45, `⚠️ ${DIMENSION_LABELS[dimension]} 分块向量增强失败，降级到纯统计分块`);
                const fallback = await this.segmentIntegration.analyzeWithSegments<AnalysisResult>(
                    dimension,
                    text,
                    signal,
                    {
                        maxDirectWords,
                        maxSegmentWords: config.maxSegmentWords,
                        useVector: false,
                        onSegmentProgress: (_dim, segmentIndex, totalSegments, segmentProgress) => {
                            // 缺陷 158：同上，估算总数可能小于实际块数
                            const doneBlocks = segmentIndex + segmentProgress;
                            const safeTotal = Math.max(1, totalSegments);
                            const mappedProgress = 45 + Math.min(
                                45,
                                Math.round((doneBlocks / safeTotal) * 45),
                            );
                            const label = doneBlocks > safeTotal
                                ? `${DIMENSION_LABELS[dimension]} 纯统计已处理 ${Math.ceil(doneBlocks)} 块...`
                                : `${DIMENSION_LABELS[dimension]} 纯统计第 ${segmentIndex + 1}/${safeTotal} 块处理中...`;
                            onProgress(mappedProgress, label);
                        },
                    }
                );

                if (dimension === 'structure') {
                    const structure = fallback.combinedResult as StructureAnalysisResult;
                    if (structure.stats) structure.stats.totalWordCount = countTotalChars(task.sourceText);
                }

                await this.saveDimensionResult(task, dimension, fallback.combinedResult);
                onProgress(100, `${DIMENSION_LABELS[dimension]} 全文分块拆解完成（纯统计降级，${fallback.totalSegments} 块）`);
                return { usedVector: false, result: fallback.combinedResult };
            }
            throw error;
        }
    }

    private async saveDimensionResult(task: BreakdownTask, dimension: BreakdownDimension, result: AnalysisResult | undefined): Promise<void> {
        if (!result) throw new Error(`${DIMENSION_LABELS[dimension]}未产出结果，无法保存报告`);
        // 书已删除：不写维度文件，避免把已删除的书目录重新建出来；但也不能按成功计数。
        // 书名必须实时解析：任务运行中改名后，task.bookName 快照会把旧目录重新建出来。
        const liveBook = await this.knowledgeBaseManager.getBook(task.bookId);
        if (!liveBook) {
            log.info(`[DeconstructionScheduler] 书籍已删除，跳过保存${DIMENSION_LABELS[dimension]}结果`);
            throw new Error('书籍已删除，跳过保存结果');
        }
        const bookName = liveBook.name;
        // 2026-11-28 修真实缺陷（取消后仍写盘）：这里只校验「书是否还存在」，
        // 不校验任务是否已取消——用户看到「已取消」后，分段聚合完成仍会把整套
        // 维度报告写到磁盘（非分段路径每次落盘前都有 checkAbort，此处漏了）。
        if (task.status === 'cancelled' || task.status === 'failed') {
            log.info(`[DeconstructionScheduler] 任务已${task.status === 'cancelled' ? '取消' : '失败'}，跳过保存${DIMENSION_LABELS[dimension]}结果`);
            throw new Error(`任务已${task.status === 'cancelled' ? '取消' : '失败'}，跳过保存结果`);
        }
        try {
            switch (dimension) {
                case 'style':
                    await this.styleDeconstructor!.saveAnalysisToMarkdown(this.app, bookName, result as StyleAnalysisResult, this.baseDir);
                    break;
                case 'rhythm':
                    await this.rhythmDeconstructor!.saveAnalysisToMarkdown(this.app, bookName, result as RhythmAnalysisResult, this.baseDir);
                    break;
                case 'technique':
                    await this.techniqueDeconstructor!.saveAnalysisToMarkdown(this.app, bookName, result as TechniqueAnalysisResult, this.baseDir);
                    break;
                case 'structure':
                    await this.structureDeconstructor!.saveAnalysisToMarkdown(this.app, bookName, result as StructureAnalysisResult, this.baseDir);
                    break;
                case 'character':
                    await this.characterDeconstructor!.saveAnalysisToMarkdown(this.app, bookName, result as CharacterAnalysisResult, this.baseDir);
                    break;
                case 'foreshadow':
                    await this.foreshadowDeconstructor!.saveAnalysisToMarkdown(this.app, bookName, result as ForeshadowAnalysisResult, this.baseDir);
                    // AR77 缺陷 357：foreshadow 维度完成后，从 worldbuilding 设定里学习
                    // 题材语料候选（LLM 策展 → 写入 vault 覆盖层）。失败不影响报告保存。
                    await this.learnGenreCorpusFromWorldbuilding(task, result as ForeshadowAnalysisResult, bookName);
                    break;
                case 'commercial':
                    await this.commercialDeconstructor!.saveAnalysisToMarkdown(this.app, bookName, result as CommercialAnalysisResult, this.baseDir);
                    break;
                case 'readability':
                    await this.readabilityDeconstructor!.saveAnalysisToMarkdown(this.app, bookName, result as ReadabilityAnalysisResult, this.baseDir);
                    break;
            }
        } catch (e) {
            // DSH-20261113-21 ④：写入失败必须让任务可见（向上抛给 processDimension
            // 汇总进 failedDimensions），不得只 log.warn 后当作已保存。
            log.warn(`[DeconstructionScheduler] 保存${DIMENSION_LABELS[dimension]}全文分块结果失败:`, e);
            throw new Error(
                `保存${DIMENSION_LABELS[dimension]}结果失败: ${e instanceof Error ? e.message : String(e)}`
            );
        }
    }

    /**
     * 从 worldbuilding 设定中学习题材语料候选（AR77 缺陷 357；2027-01-01 改每本书每题材 + 多信号）。
     *
     * 流程：
     * 1. 取 `result.worldbuilding.entries`，按类别映射到语料 5 类（race/powerTier/faction/artifact）；
     * 2. 跳过题材语料里已有的词；
     * 3. 调 LLM 策展（`curateGenreCorpusWithLLM`）判断「是否值得进该题材通用语料」；
     * 4. 多信号准入（`filterLearnableCandidates`：confidence × 频次 × 跨章覆盖 × 来源，
     *    不再由单一 0.7 置信度拍板）的条目并入学习层 → 写 vault `_config/genre-corpus-overrides.json`；
     * 5. 刷新 `GenreCorpusRegistry` 覆盖层，后续拆解/写作立即用上；
     * 节流按「每本书每题材各学一次」：`lastLearnedAt['genreId::bookId']`，不同书互不阻塞。
     *
     * 失败一律静默降级（不阻断报告保存）；无 LLM 或题材未知时直接跳过。
     *
     * @param task - 当前任务（取 genreId/bookId）
     * @param result - foreshadow 维度结果（含 worldbuilding）
     * @param bookName - 书名（来源标注）
     * @returns Promise<void>
     */
    private async learnGenreCorpusFromWorldbuilding(
        task: BreakdownTask,
        result: ForeshadowAnalysisResult,
        bookName: string,
    ): Promise<void> {
        try {
            const genreId = task.genreId;
            if (!genreId || genreId === 'generic') return;
            const entries = result?.worldbuilding?.entries;
            if (!Array.isArray(entries) || entries.length === 0) return;
            const enhancer = this.llmEnhancer;
            if (!enhancer || typeof enhancer.curateGenreCorpusWithLLM !== 'function') return;

            const registry = GenreCorpusRegistry.getInstance();
            const corpus = registry.getCorpus(genreId);
            const displayName = corpus?.displayName || genreId;
            const existing = new Set(registry.listAllNames(genreId));

            // AR77 缺陷 361 + 2027-01-01：学习节流按「每本书每题材各学一次」——key = genreId::bookId，
            // 不同书互不阻塞（旧实现按 genreId 全局记，新书会被另本书的窗口挡住学不到东西）。
            const bookKey = task.bookId;
            const path = kbGenreCorpusOverridesFile(this.baseDir);
            const readText = async (p: string): Promise<string | null> => {
                try {
                    if (!(await this.app.vault.adapter.exists(p))) return null;
                    return await this.app.vault.adapter.read(p);
                } catch (e) { // silent-ok: 覆盖层读失败按空覆盖处理（loadCorpusOverrides 内有日志），不阻断拆解
                    log.debug('[DeconstructionScheduler] 读取题材语料覆盖层失败（按空处理）:', e);
                    return null;
                }
            };
            const writeText = async (p: string, content: string): Promise<void> => {
                const dir = p.split('/').slice(0, -1).join('/');
                await this.app.vault.adapter.mkdir(dir).catch(() => undefined); // silent-ok: mkdir 已存在会报错，忽略即可
                await this.app.vault.adapter.write(p, content); // write-entry-allow: 题材语料覆盖层是 _config 下的 JSON 配置（索引外派生数据，非用户可见 Markdown）
            };
            const overrides: GenreCorpusOverridesFile = await loadCorpusOverrides(readText, path);
            // 2027-01-01 审计 P1：覆盖层读/解析失败（loadOk=false）时放弃本次学习，
            // 否则空覆盖整文件写回会清空 user 层和旧 learned 层。
            if (overrides.loadOk === false) {
                log.warn('[DeconstructionScheduler] 题材语料覆盖层读取/解析失败，跳过本次学习（不写盘）');
                return;
            }
            if (isCorpusLearnThrottled(overrides.lastLearnedAt, genreId, Date.now(), bookKey)) {
                log.info(`[DeconstructionScheduler] 题材语料学习节流：${genreId}（${bookKey}）12 小时内已学过，跳过`);
                return;
            }

            // 只取能进语料的 5 类，按出现次数降序（高频更可能是通用术语）
            const candidates: Array<{
                name: string; category: string; count?: number;
                origin: 'keyword' | 'mined';
                chapterCount: number;
                totalChapters: number;
                sourceKind?: 'race' | 'powerTier' | 'faction' | 'artifact' | 'technique';
            }> = [];
            // positionsToChapterIndices 把全文切成 20 个等分章节段（与拆解器同口径）
            const totalChapters = 20;
            for (const e of entries) {
                if (!e?.name) continue;
                // 2027-01-01 审计 P2：优先用题材语料原始 kind（technique 与 powerTier 在
                // worldbuilding 都归 magic_system，不还原会把功法学成境界）。
                const kind = e.sourceKind ?? mapWorldbuildingCategoryToCorpusKind(e.category);
                if (!kind) continue;
                if (existing.has(e.name)) continue;
                if (e.name.length < 2 || e.name.length > 8) continue;
                candidates.push({
                    name: e.name,
                    category: e.category,
                    count: e.mentionCount,
                    origin: e.source === 'mined' ? 'mined' : 'keyword',
                    chapterCount: Array.isArray(e.chapters) ? e.chapters.length : 0,
                    totalChapters,
                    sourceKind: e.sourceKind,
                });
            }
            if (candidates.length === 0) return;
            candidates.sort((a, b) => (b.count ?? 0) - (a.count ?? 0));
            const top = candidates.slice(0, 40);

            const verdicts = await enhancer.curateGenreCorpusWithLLM(genreId, displayName, top, Array.from(existing).slice(0, 40));
            if (!verdicts || verdicts.size === 0) return;

            // 2027-01-01 审计 P1：LLM 策展**成功返回**后，即使后续没有新词通过
            // （全部 other / 低置信 / 已存在），也必须写 lastLearnedAt，否则同一本书
            // 每次重跑 foreshadow 都会重新调 LLM 策展（12h 节流窗口形同虚设）。
            const persistLearnedAt = async (): Promise<void> => {
                const nextLast = markCorpusLearned(overrides.lastLearnedAt, genreId, Date.now(), bookKey);
                await saveCorpusOverrides(writeText, path, {
                    ...overrides,
                    lastLearnedAt: nextLast,
                });
            };

            // 2027-01-01：准入不再由单一 confidence 拍板——带上频次/跨章覆盖/来源，
            // 由 filterLearnableCandidates 做多信号加权判决（LLM 只负责语义 kind + 置信度信号）。
            const learnedCandidates: LearnedCorpusCandidate[] = [];
            for (const c of top) {
                const v = verdicts.get(c.name);
                if (!v || v.kind === 'other') continue;
                learnedCandidates.push({
                    name: c.name,
                    kind: v.kind as LearnedCorpusCandidate['kind'],
                    fromBook: bookName,
                    count: c.count,
                    confidence: v.confidence,
                    origin: c.origin,
                    chapterCount: c.chapterCount,
                    totalChapters: c.totalChapters,
                    sourceKind: c.sourceKind,
                });
            }
            if (learnedCandidates.length === 0) {
                await persistLearnedAt();
                return;
            }

            const fresh = filterLearnableCandidates(
                learnedCandidates,
                corpus,
                overrides.learned[genreId],
            );
            const freshCount = Object.values(fresh).reduce((n, arr) => n + arr.length, 0);
            if (freshCount === 0) {
                await persistLearnedAt();
                return;
            }

            const nextLearned = mergeLearnedIntoOverrides(overrides.learned, genreId, fresh);
            const nextLastLearnedAt = markCorpusLearned(overrides.lastLearnedAt, genreId, Date.now(), bookKey);
            const saved = await saveCorpusOverrides(writeText, path, {
                ...overrides,
                learned: nextLearned,
                lastLearnedAt: nextLastLearnedAt,
            });
            if (!saved) return;
            registry.setOverrides(nextLearned, overrides.user);
            log.info(
                `[DeconstructionScheduler] 题材语料学习：${genreId}（${bookKey}）新增 ${freshCount} 个词条`
                + `（${learnedCandidates.slice(0, 6).map(c => c.name).join('、')}）`,
            );
        } catch (e) { // silent-ok: 题材语料学习是旁路增强，失败只记日志，不影响报告保存/拆解结果
            log.warn('[DeconstructionScheduler] 题材语料学习失败（忽略，不影响报告）:', e);
        }
    }

    private async injectQualityScoreToFrontmatter(filePath: string, score: DimensionQualityScore): Promise<void> {
        try {
            const content = await this.app.vault.adapter.read(filePath);
            const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
            if (!match) return;
            let frontmatter: Record<string, unknown>;
            try {
                frontmatter = JSON.parse(match[1]);
            } catch {
                return;
            }
            frontmatter._qualityScore = score;
            const newFrontmatter = JSON.stringify(frontmatter, null, 2);
            const newContent = content.replace(match[0], `---\n${newFrontmatter}\n---`);
            this.pendingWrites.set(filePath, newContent);
        // silent-ok: 质检分注入失败由报告 mtime 兜底判定（deconstruction-scheduler.ts:1415-1428）
        } catch (e) {
            log.warn(`[DeconstructionScheduler] Failed to inject quality score to ${filePath}:`, e);
        }
    }

    private async flushBatchWrites(): Promise<void> {
        if (this.pendingWrites.size === 0) return;
        const entries = Array.from(this.pendingWrites.entries());
        this.pendingWrites.clear();
        await Promise.all(entries.map(([path, content]) =>
            // 注入质量分的对象是用户可见分析报告：走索引写入，避免 metadataCache 陈旧。
            writeVaultText(this.app, path, content).catch(e =>
                log.warn(`[DeconstructionScheduler] 批量写入失败 ${path}:`, e)
            )
        ));
    }

    /**
     * 拆解前风险预检：高开销组合提前提醒用户。
     *
     * 2026-11-25：用户报告「知识库拆解直接导致 Obsidian 卡住」。
     * 根因是三个因素叠加（全文不截断 / 增强退回主线程 / 8 维全开），
     * 但用户在卡死前没有任何提示。这里在入队前算出风险等级并告知。
     *
     * 判定依据（按实际耗时权重）：
     * - 文本长度：超硬上限会截断，但接近上限仍然慢
     * - 维度数：每维一次独立统计扫描；style 维度还含 4 次向量化
     * - 增强开关：向量增强让 `*:vector` 任务退回主线程；LLM 增强让**全部**任务退回
     *
     * @param bookName - 书名（提示用）
     * @param textLength - 原文长度
     * @param dimensions - 本次要跑的维度
     * @param engineSettings - 拆解引擎设置
     */
    private warnIfHeavyTask(
        bookName: string,
        textLength: number,
        dimensions: BreakdownDimension[],
        engineSettings: DeconstructionEngineSettings,
    ): void {
        const dimCount = dimensions.length;
        const isMainThread = engineSettings.vectorEnabled || engineSettings.llmEnabled;
        const segEnabled = this.isSegmentedBreakdownEnabled();
        const segConfig = this.getSegmentedBreakdownConfig();
        const segmentedFullBook = segEnabled && textLength > segConfig.threshold;
        // 粗估：每维每 10 万字约 1 个「耗时单位」；style 维度含 4 次向量化权重加倍
        const weight = dimensions.reduce((n, d) => n + (d === 'style' ? 2 : 1), 0);
        // 2026-11-28 全本拆解改造：分段启用时按**全量字数**估（不再按截断后的 15 万），
        // 但每段进 Worker（不占主线程），耗时单位与老口径对齐：5 万字/段 ≈ 0.5 单位
        const estimatedSegments = Math.max(1, Math.ceil(textLength / segConfig.maxSegmentWords));
        const cost = segmentedFullBook
            ? estimatedSegments * (segConfig.maxSegmentWords / 100_000) * weight
            : (Math.min(textLength, KB_BREAKDOWN_HARD_LIMIT) / 100_000) * weight * (isMainThread ? 2 : 1);

        // 分级阈值（按实测手感校准）：
        //   < 3   → 不打扰（小文件/少维度，用户无需关心）
        //   3–15  → info（告知即可，仍可正常跑完）
        //   ≥ 15  → warning（明确建议调整设置，否则很可能卡顿）
        if (cost < 3) return; // 轻负载不打扰

        const reasons: string[] = [];
        if (segmentedFullBook) {
            reasons.push(
                `全本分段拆解：原文 ${textLength.toLocaleString()} 字，约 ${estimatedSegments} 段/维`
                + ` × ${dimCount} 维（Worker 执行，不阻塞界面，但总耗时会明显变长）`,
            );
        } else if (textLength > KB_BREAKDOWN_HARD_LIMIT) {
            reasons.push(`原文 ${textLength.toLocaleString()} 字，将按 ${KB_BREAKDOWN_HARD_LIMIT.toLocaleString()} 字截断处理`);
        }
        if (dimCount >= 7) reasons.push(`${dimCount} 个维度全开`);
        if (engineSettings.vectorEnabled) reasons.push('向量增强已开（部分任务退回主线程）');
        if (engineSettings.llmEnabled) reasons.push('LLM 增强已开（全部任务退回主线程）');

        // 分段全本模式不阻塞主线程，warning 阈值放宽（40 单位 ≈ 千万字节最近）
        const warningThreshold = segmentedFullBook ? 40 : 15;
        notifyHeavyDeconstruction(bookName, reasons, cost >= warningThreshold);
    }

    /**
     * 解析 LLM 增强的调用选项。
     *
     * 2026-11-25 设计约束（用户要求）：**LLM 增强不允许使用本地模型**。
     *
     * 原因：拆解增强要求严格的 JSON 结构化输出，本地 7B 级模型（deepseek-r1:7b 等）
     * 成功率低且会长时间占用主线程（Ollama 单请求串行）。用户实测「这样会导致错误」。
     *
     * 注意与向量的区别：`vectorModel`（bge-m3 等）**必须**本地 —— embedding 是
     * 轻量 HTTP 调用、不要求结构化输出，本地跑更快更省。两者用途不同，不能一刀切。
     *
     * @param model - 模型名
     * @returns 本地模型返回 `CLOUD_ONLY_REJECTED` 标记；云端模型返回路由选项或 undefined（走默认）
     */
    private resolveLlmCallOptions(model: string): LLMCallOptions | undefined {
        const settings = this.settingsGetter?.();
        if (!settings || !model) return undefined;
        // 模型名像本地模型时一律拒绝：即使它被登记在某个被误标为 cloud 的
        // provider 下，`qwen2.5:7b` 这类尺寸标签也不适合做结构化增强。
        if (looksLikeLocalModelName(model)) {
            log.warn(`[DeconstructionScheduler] LLM 增强不支持本地模型「${model}」，已跳过增强（请改用云端模型）`);
            return { disableFallback: true, localModelRejected: true };
        }
        const providers = settings.customProviders || [];
        // AR77 缺陷 154：优先按用户选择的 providerId 精确匹配。
        //
        // 同一模型名可能在多个供应商下都有（实测 `deepseek-flash` 同时存在于
        // deepseek 官网 / 日日新 / SenseNova / opencode 四家）。旧实现只按模型名
        // `find`，永远命中第一个——用户选「日日新 / deepseek-flash」却打到 DeepSeek 官网。
        const preferredId = this.getDeconstructionEngineSettings().llmProviderId;
        const byId = preferredId
            ? providers.find(p => p.id === preferredId && Array.isArray(p.models) && p.models.includes(model))
            : undefined;
        const owner = byId ?? providers.find(p =>
            Array.isArray(p.models) && p.models.includes(model),
        );
        if (!owner) {
            // 模型没登记在自定义 provider 里：其余情况 → 走 caller 默认（云端）。
            return undefined;
        }
        const sourceType = resolveProviderSourceType({
            id: owner.id,
            endpoint: owner.endpoint,
            sourceType: owner.sourceType,
        });
        if (sourceType === 'local') {
            // 本地模型：不发起请求，返回标记让调用方跳过增强
            log.warn(`[DeconstructionScheduler] LLM 增强不支持本地模型「${model}」，已跳过增强（请改用云端模型）`);
            return { disableFallback: true, localModelRejected: true };
        }
        return {
            endpoint: owner.endpoint,
            apiKey: settings.providerKeys?.[owner.id] || '',
            disableFallback: true,
        };
    }

    private ensureLlmEnhancer(): void {
        // 设置面板关闭 LLM 后必须立即清空：旧实现只在首次创建时判断，
        // 本会话后续维度仍会持有旧增强器继续调用（用户以为已关，实际还在计费）。
        if (!this.isLlmEnhancementEnabled()) {
            if (this.llmEnhancer) {
                log.info('[DeconstructionScheduler] LLM 增强已关闭，清空增强器');
                this.setLlmEnhancer(null);
            }
            this.llmEnhancerKey = undefined;
            return;
        }
        const caller = this.llmCallerGetter?.();
        const model = this.getDeconstructionEngineSettings().llmModel;
        if (!caller || !model) return;
        const callOptions = this.resolveLlmCallOptions(model);
        // 本地模型被拒 → 不创建增强器（否则每个维度都会白跑一次请求）
        if (callOptions?.localModelRejected) {
            notifyLlmLocalModelRejected(model);
            return;
        }
        // AR77 缺陷 287：模型/供应商/端点变化后必须重建增强器并清空旧缓存。
        // 旧实现已有增强器就直接返回，让本会话后续任务继续用旧模型旧判定。
        const key = `${model}|${callOptions?.endpoint ?? ''}|${callOptions?.apiKey ? 'key' : ''}|${callOptions?.disableFallback ? 1 : 0}`;
        if (this.llmEnhancer && this.llmEnhancerKey === key) return;
        if (this.llmEnhancer) {
            log.warn('[DeconstructionScheduler] LLM 增强配置已变化，重建增强器并清空旧缓存');
            this.llmEnhancer.clearLLMCache();
        }
        this.llmEnhancerKey = key;
        this.setLlmEnhancer(new LLMEnhancer(caller, {
            llmModel: model,
            maxTokens: 4096,
            callOptions,
            // 2027-01-01 审计 P1：创建时带上当前任务题材参照（首任务/重建路径）。
            genreReference: this.currentGenreReference,
            // AR77 缺陷 344：非分块路径的增强器是跨任务共享的，用全局活跃任务刷新停滞计时。
            onLlmActivity: () => {
                const now = Date.now();
                for (const id of this.lastProgressAt.keys()) this.lastProgressAt.set(id, now);
            },
        }));
    }

    private async breakdownDimension(
        task: BreakdownTask,
        dimension: BreakdownDimension,
        onProgress: (progress: number, message: string) => void,
        signal: AbortSignal,
        vectorAvailable: boolean,
        degradedDimensions: BreakdownDimension[],
        degradationReasons: Array<{ dimension: string; reason: string }>
    ): Promise<{ usedVector: boolean; result: AnalysisResult | undefined }> {
        // 非分块路径此前从未创建 LLMEnhancer：设置里打开“LLM 增强”后，
        // initDeconstructors 的 this.llmEnhancer 永远是 undefined，增强静默不生效。
        this.ensureLlmEnhancer();
        if (this.shouldUseSegmentedDimension(task)) {
            return await this.breakdownDimensionWithSegments(task, dimension, onProgress, signal, vectorAvailable, degradedDimensions, degradationReasons);
        }

        switch (dimension) {
            case 'style':
                return await this.breakdownStyle(task, onProgress, signal, vectorAvailable, degradedDimensions, degradationReasons);
            case 'rhythm':
                return await this.breakdownRhythm(task, onProgress, signal, vectorAvailable, degradedDimensions, degradationReasons);
            case 'technique':
                return await this.breakdownTechnique(task, onProgress, signal, vectorAvailable, degradedDimensions, degradationReasons);
            case 'structure':
                return await this.breakdownStructure(task, onProgress, signal, vectorAvailable, degradedDimensions, degradationReasons);
            case 'character':
                return await this.breakdownCharacter(task, onProgress, signal, vectorAvailable, degradedDimensions, degradationReasons);
            case 'foreshadow':
                return await this.breakdownForeshadow(task, onProgress, signal, vectorAvailable, degradedDimensions, degradationReasons);
            case 'commercial':
                return await this.breakdownCommercial(task, onProgress, signal, vectorAvailable, degradedDimensions, degradationReasons);
            case 'readability':
                return await this.breakdownReadability(task, onProgress, signal, vectorAvailable, degradedDimensions, degradationReasons);
            default:
                return { usedVector: false, result: undefined };
        }
    }

    /**
     * 统一维度向量增强 + 降级执行流程。
     *
     * 消除 8 个 breakdownXxx 方法中重复的「首次尝试 → 失败重试 → 降级到纯统计」控制流。
     * 各维度仅需提供差异化描述符（worker 方法、fallback deconstructor、进度映射）。
     *
     * 降级发生时通过统一降级事件系统（DegradationNotifier）上报，替代散落的 console.warn。
     */
    private async runDimensionWithFallback<T>(
        descriptor: {
            dimension: BreakdownDimension;
            task: BreakdownTask;
            onProgress: (progress: number, message: string) => void;
            signal: AbortSignal;
            vectorAvailable: boolean;
            degradedDimensions: BreakdownDimension[];
            degradationReasons: Array<{ dimension: string; reason: string }>;
            runVector: () => { cancel: () => void } & Promise<T>;
            runPlain: () => { cancel: () => void } & Promise<T>;
            runVectorRetry: () => { cancel: () => void } & Promise<T>;
            runFallback: () => Promise<T>;
        }
    ): Promise<{ usedVector: boolean; result: T }> {
        const {
            dimension,
            onProgress,
            signal,
            vectorAvailable,
            degradedDimensions,
            degradationReasons,
        } = descriptor;
        const dimensionName = DIMENSION_LABELS[dimension];

        const useVector = vectorAvailable && this.isVectorEnhancementEnabled();
        let result: T;
        let vectorUsed = false;
        let workerTask: { cancel: () => void } | null = null;

        try {
            const taskPromise = useVector ? descriptor.runVector() : descriptor.runPlain();
            workerTask = taskPromise;

            const abortHandler = () => {
                workerTask?.cancel();
            };
            signal.addEventListener('abort', abortHandler);
            try {
                result = await taskPromise;
            } finally {
                signal.removeEventListener('abort', abortHandler);
            }

            this.checkAbort(signal);
            vectorUsed = useVector;
        } catch (firstError) {
            if (firstError instanceof TypeError || firstError instanceof ReferenceError) {
                log.error('[DeconstructionScheduler] 代码异常，不降级:', firstError);
                throw firstError;
            }

            if (useVector) {
                log.warn(`[DeconstructionScheduler] ${dimensionName}首次失败，2秒后重试:`, firstError);
                onProgress(35, `${dimensionName}向量计算失败，重试中...`);
                await this.delay(2000);
                this.checkAbort(signal);

                try {
                    const retryPromise = descriptor.runVectorRetry();
                    workerTask = retryPromise;

                    const abortHandler = () => {
                        workerTask?.cancel();
                    };
                    signal.addEventListener('abort', abortHandler);
                    try {
                        result = await retryPromise;
                    } finally {
                        signal.removeEventListener('abort', abortHandler);
                    }

                    vectorUsed = true;
                    log.info(`[DeconstructionScheduler] ${dimensionName}重试成功`);
                } catch (retryError) {
                    if (retryError instanceof TypeError || retryError instanceof ReferenceError) {
                        throw retryError;
                    }
                    const reason = retryError instanceof Error ? retryError.message : String(retryError);
                    onProgress(50, `⚠️ ${dimensionName}向量增强失败，已降级到纯统计`);
                    result = await descriptor.runFallback();
                    vectorUsed = false;
                    degradedDimensions.push(dimension);
                    degradationReasons.push({ dimension, reason });
                    getDegradationNotifier().notify({
                        source: 'vector',
                        dimension,
                        from: 'vector',
                        to: 'statistics',
                        reason,
                        severity: 'warning',
                        recoverable: true,
                    });
                }
            } else {
                throw firstError;
            }
        }

        return { usedVector: vectorUsed, result };
    }

    private async breakdownStyle(
        task: BreakdownTask,
        onProgress: (progress: number, message: string) => void,
        signal: AbortSignal,
        vectorAvailable: boolean,
        degradedDimensions: BreakdownDimension[],
        degradationReasons: Array<{ dimension: string; reason: string }>
    ): Promise<{ usedVector: boolean; result: StyleAnalysisResult | undefined }> {
        const dimension: BreakdownDimension = 'style';
        const text = this.getEffectiveSourceText(task);

        onProgress(10, '正在分析句式节奏...');
        this.checkAbort(signal);

        if (!this.styleDeconstructor && !this.workerManager) {
            await this.delay(200);
            onProgress(30, '正在分析用词偏好...');
            this.checkAbort(signal);
            await this.delay(200);
            onProgress(50, '正在分析叙事特点...');
            this.checkAbort(signal);
            await this.delay(200);
            onProgress(70, '正在分析修辞手法...');
            this.checkAbort(signal);
            await this.delay(200);
            onProgress(90, '正在生成风格报告...');
            this.checkAbort(signal);
            await this.delay(200);
            onProgress(100, '风格分析完成');
            return { usedVector: false, result: undefined };
        }

        const startTime = Date.now();
        const { usedVector: vectorUsed, result } = await this.runDimensionWithFallback<StyleAnalysisResult>({
            dimension,
            task,
            onProgress,
            signal,
            vectorAvailable,
            degradedDimensions,
            degradationReasons,
            runVector: () => this.workerManager.analyzeStyleWithVector(text, (p, msg) => {
                onProgress(Math.round(25 + p * 0.35), msg || '向量计算中...');
            }, signal),
            runPlain: () => this.workerManager.analyzeStyle(text, (p, msg) => {
                onProgress(Math.round(p * 0.6), msg || '分析中...');
            }, signal),
            runVectorRetry: () => this.workerManager.analyzeStyleWithVector(text, (p, msg) => {
                onProgress(Math.round(35 + p * 0.15), msg || '重试中...');
            }, signal),
            runFallback: () => this.styleDeconstructor!.analyze(text, undefined, signal),
        });

        const elapsed = Date.now() - startTime;
        this.checkAbort(signal);

        onProgress(60, vectorUsed ? '向量验证完成，生成报告...' : '正在分析叙事特点...');
        this.checkAbort(signal);

        try {
            await this.styleDeconstructor!.saveAnalysisToMarkdown(
                this.app,
                task.bookName,
                result,
                this.baseDir
            );
        // silent-ok: 保存失败由调用方按报告 mtime 兜底记入 failedDimensions（deconstruction-scheduler.ts:1415-1428）
        } catch (e) {
            log.warn('[DeconstructionScheduler] 保存风格分析结果失败:', e);
        }

        this.checkAbort(signal);
        onProgress(100, vectorUsed ? `风格分析完成（向量增强，耗时 ${elapsed}ms）` : '风格分析完成');

        if (vectorUsed) {
            log.info(`[DeconstructionScheduler] 风格维度向量增强耗时: ${elapsed}ms`);
        }

        return { usedVector: vectorUsed, result };
    }

    private async breakdownRhythm(
        task: BreakdownTask,
        onProgress: (progress: number, message: string) => void,
        signal: AbortSignal,
        vectorAvailable: boolean,
        degradedDimensions: BreakdownDimension[],
        degradationReasons: Array<{ dimension: string; reason: string }>
    ): Promise<{ usedVector: boolean; result: RhythmAnalysisResult | undefined }> {
        const dimension: BreakdownDimension = 'rhythm';
        const text = this.getEffectiveSourceText(task);

        onProgress(10, '正在分析章节节奏...');
        this.checkAbort(signal);

        if (!this.rhythmDeconstructor && !this.workerManager) {
            await this.delay(150);
            onProgress(50, '正在分析情绪曲线...');
            this.checkAbort(signal);
            await this.delay(150);
            onProgress(80, '正在生成节奏报告...');
            this.checkAbort(signal);
            await this.delay(150);
            onProgress(100, '节奏分析完成');
            return { usedVector: false, result: undefined };
        }

        const startTime = Date.now();
        const { usedVector: vectorUsed, result } = await this.runDimensionWithFallback<RhythmAnalysisResult>({
            dimension,
            task,
            onProgress,
            signal,
            vectorAvailable,
            degradedDimensions,
            degradationReasons,
            runVector: () => this.workerManager.analyzeRhythmWithVector(text, (p, msg) => {
                onProgress(Math.round(30 + p * 0.4), msg || '向量计算中...');
            }, signal),
            runPlain: () => this.workerManager.analyzeRhythm(text, (p, msg) => {
                onProgress(Math.round(p * 0.7), msg || '分析中...');
            }, signal),
            runVectorRetry: () => this.workerManager.analyzeRhythmWithVector(text, (p, msg) => {
                onProgress(Math.round(35 + p * 0.15), msg || '重试中...');
            }, signal),
            runFallback: () => this.rhythmDeconstructor!.analyze(text, signal),
        });

        const elapsed = Date.now() - startTime;
        this.checkAbort(signal);

        onProgress(70, vectorUsed ? '向量验证完成，生成报告...' : '正在生成节奏报告...');
        this.checkAbort(signal);

        try {
            await this.rhythmDeconstructor!.saveAnalysisToMarkdown(
                this.app,
                task.bookName,
                result,
                this.baseDir
            );
        // silent-ok: 保存失败由调用方按报告 mtime 兜底记入 failedDimensions（deconstruction-scheduler.ts:1415-1428）
        } catch (e) {
            log.warn('[DeconstructionScheduler] 保存节奏分析结果失败:', e);
        }

        this.checkAbort(signal);
        onProgress(100, vectorUsed ? `节奏分析完成（向量增强，耗时 ${elapsed}ms）` : '节奏分析完成');

        if (vectorUsed) {
            log.info(`[DeconstructionScheduler] 节奏维度向量增强耗时: ${elapsed}ms`);
        }

        return { usedVector: vectorUsed, result };
    }

    private async breakdownTechnique(
        task: BreakdownTask,
        onProgress: (progress: number, message: string) => void,
        signal: AbortSignal,
        vectorAvailable: boolean,
        degradedDimensions: BreakdownDimension[],
        degradationReasons: Array<{ dimension: string; reason: string }>
    ): Promise<{ usedVector: boolean; result: TechniqueAnalysisResult | undefined }> {
        const dimension: BreakdownDimension = 'technique';
        const text = this.getEffectiveSourceText(task);

        onProgress(10, '正在识别写作技巧...');
        this.checkAbort(signal);

        if (!this.techniqueDeconstructor && !this.workerManager) {
            await this.delay(150);
            onProgress(60, '正在分类整理技巧...');
            this.checkAbort(signal);
            await this.delay(150);
            onProgress(100, '写作技巧分析完成');
            return { usedVector: false, result: undefined };
        }

        const startTime = Date.now();
        const { usedVector: vectorUsed, result } = await this.runDimensionWithFallback<TechniqueAnalysisResult>({
            dimension,
            task,
            onProgress,
            signal,
            vectorAvailable,
            degradedDimensions,
            degradationReasons,
            runVector: () => this.workerManager.analyzeTechniqueWithVector(text, (p, msg) => {
                onProgress(Math.round(25 + p * 0.45), msg || '向量计算中...');
            }),
            runPlain: () => this.workerManager.analyzeTechnique(text, (p, msg) => {
                onProgress(Math.round(p * 0.7), msg || '分析中...');
            }),
            runVectorRetry: () => this.workerManager.analyzeTechniqueWithVector(text, (p, msg) => {
                onProgress(Math.round(35 + p * 0.15), msg || '重试中...');
            }),
            runFallback: () => this.techniqueDeconstructor!.analyze(text),
        });

        const elapsed = Date.now() - startTime;
        this.checkAbort(signal);

        onProgress(70, vectorUsed ? '向量验证完成，整理结果...' : '正在分类整理技巧...');
        this.checkAbort(signal);

        try {
            await this.techniqueDeconstructor!.saveAnalysisToMarkdown(
                this.app,
                task.bookName,
                result,
                this.baseDir
            );
        // silent-ok: 保存失败由调用方按报告 mtime 兜底记入 failedDimensions（deconstruction-scheduler.ts:1415-1428）
        } catch (e) {
            log.warn('[DeconstructionScheduler] 保存技巧分析结果失败:', e);
        }

        this.checkAbort(signal);
        onProgress(100, vectorUsed ? `写作技巧分析完成（向量增强，耗时 ${elapsed}ms）` : '写作技巧分析完成');

        if (vectorUsed) {
            log.info(`[DeconstructionScheduler] 技巧维度向量增强耗时: ${elapsed}ms`);
        }

        return { usedVector: vectorUsed, result };
    }

    private async breakdownStructure(
        task: BreakdownTask,
        onProgress: (progress: number, message: string) => void,
        signal: AbortSignal,
        vectorAvailable: boolean,
        degradedDimensions: BreakdownDimension[],
        degradationReasons: Array<{ dimension: string; reason: string }>
    ): Promise<{ usedVector: boolean; result: StructureAnalysisResult | undefined }> {
        const dimension: BreakdownDimension = 'structure';
        const text = this.getEffectiveSourceText(task);

        onProgress(20, '正在分析整体结构...');
        this.checkAbort(signal);

        if (!this.structureDeconstructor && !this.workerManager) {
            await this.delay(150);
            onProgress(50, '正在拆解章节结构...');
            this.checkAbort(signal);
            await this.delay(150);
            onProgress(80, '正在生成结构导图...');
            this.checkAbort(signal);
            await this.delay(150);
            onProgress(100, '结构拆解完成');
            return { usedVector: false, result: undefined };
        }

        const startTime = Date.now();
        const { usedVector: vectorUsed, result } = await this.runDimensionWithFallback<StructureAnalysisResult>({
            dimension,
            task,
            onProgress,
            signal,
            vectorAvailable,
            degradedDimensions,
            degradationReasons,
            runVector: () => this.workerManager.analyzeStructureWithVector(text, (p, msg) => {
                onProgress(Math.round(30 + p * 0.3), msg || '向量计算中...');
            }),
            runPlain: () => this.workerManager.analyzeStructure(text, (p, msg) => {
                onProgress(Math.round(20 + p * 0.4), msg || '分析中...');
            }),
            runVectorRetry: () => this.workerManager.analyzeStructureWithVector(text, (p, msg) => {
                onProgress(Math.round(35 + p * 0.15), msg || '重试中...');
            }),
            runFallback: () => this.structureDeconstructor!.analyze(text),
        });

        const elapsed = Date.now() - startTime;
        this.checkAbort(signal);

        if (result?.stats) {
            result.stats.totalWordCount = countTotalChars(task.sourceText);
        }

        onProgress(60, vectorUsed ? '向量验证完成，生成结构导图...' : '正在拆解章节结构...');
        this.checkAbort(signal);

        try {
            await this.structureDeconstructor!.saveAnalysisToMarkdown(
                this.app,
                task.bookName,
                result,
                this.baseDir
            );
        // silent-ok: 保存失败由调用方按报告 mtime 兜底记入 failedDimensions（deconstruction-scheduler.ts:1415-1428）
        } catch (e) {
            log.warn('[DeconstructionScheduler] 保存结构分析结果失败:', e);
        }

        this.checkAbort(signal);
        onProgress(100, vectorUsed ? `结构拆解完成（向量增强，耗时 ${elapsed}ms）` : '结构拆解完成');

        if (vectorUsed) {
            log.info(`[DeconstructionScheduler] 结构维度向量增强耗时: ${elapsed}ms`);
        }

        return { usedVector: vectorUsed, result };
    }

    private async breakdownCharacter(
        task: BreakdownTask,
        onProgress: (progress: number, message: string) => void,
        signal: AbortSignal,
        vectorAvailable: boolean,
        degradedDimensions: BreakdownDimension[],
        degradationReasons: Array<{ dimension: string; reason: string }>
    ): Promise<{ usedVector: boolean; result: CharacterAnalysisResult | undefined }> {
        const dimension: BreakdownDimension = 'character';
        const text = this.getEffectiveSourceText(task);

        onProgress(15, '正在识别主要人物...');
        this.checkAbort(signal);

        if (!this.characterDeconstructor && !this.workerManager) {
            await this.delay(150);
            onProgress(40, '正在提取人物设定...');
            this.checkAbort(signal);
            await this.delay(150);
            onProgress(70, '正在分析人物关系...');
            this.checkAbort(signal);
            await this.delay(150);
            onProgress(100, '人设提取完成');
            return { usedVector: false, result: undefined };
        }

        const startTime = Date.now();
        const { usedVector: vectorUsed, result } = await this.runDimensionWithFallback<CharacterAnalysisResult>({
            dimension,
            task,
            onProgress,
            signal,
            vectorAvailable,
            degradedDimensions,
            degradationReasons,
            runVector: () => this.workerManager.analyzeCharacterWithVector(text, (p, msg) => {
                onProgress(Math.round(30 + p * 0.2), msg || '向量计算中...');
            }, signal),
            runPlain: () => this.workerManager.analyzeCharacter(text, (p, msg) => {
                onProgress(Math.round(15 + p * 0.35), msg || '分析中...');
            }, signal),
            runVectorRetry: () => this.workerManager.analyzeCharacterWithVector(text, (p, msg) => {
                onProgress(Math.round(35 + p * 0.15), msg || '重试中...');
            }, signal),
            runFallback: () => this.characterDeconstructor!.analyze(text, signal),
        });

        const elapsed = Date.now() - startTime;
        this.checkAbort(signal);

        onProgress(50, vectorUsed ? '向量验证完成，分析人物关系...' : '正在提取人物设定...');
        this.checkAbort(signal);

        try {
            await this.characterDeconstructor!.saveAnalysisToMarkdown(
                this.app,
                task.bookName,
                result,
                this.baseDir
            );
        // silent-ok: 保存失败由调用方按报告 mtime 兜底记入 failedDimensions（deconstruction-scheduler.ts:1415-1428）
        } catch (e) {
            log.warn('[DeconstructionScheduler] 保存人设分析结果失败:', e);
        }

        this.checkAbort(signal);
        onProgress(100, vectorUsed ? `人设提取完成（向量增强，耗时 ${elapsed}ms）` : '人设提取完成');

        if (vectorUsed) {
            log.info(`[DeconstructionScheduler] 人设维度向量增强耗时: ${elapsed}ms`);
        }

        return { usedVector: vectorUsed, result };
    }

    private async breakdownForeshadow(
        task: BreakdownTask,
        onProgress: (progress: number, message: string) => void,
        signal: AbortSignal,
        vectorAvailable: boolean,
        degradedDimensions: BreakdownDimension[],
        degradationReasons: Array<{ dimension: string; reason: string }>
    ): Promise<{ usedVector: boolean; result: ForeshadowAnalysisResult | undefined }> {
        const dimension: BreakdownDimension = 'foreshadow';
        const text = this.getEffectiveSourceText(task);

        onProgress(10, '正在识别伏笔线索...');
        this.checkAbort(signal);

        if (!this.foreshadowDeconstructor && !this.workerManager) {
            await this.delay(150);
            onProgress(50, '正在追踪伏笔回收...');
            this.checkAbort(signal);
            await this.delay(150);
            onProgress(80, '正在整理伏笔库...');
            this.checkAbort(signal);
            await this.delay(150);
            onProgress(100, '伏笔梳理完成');
            return { usedVector: false, result: undefined };
        }

        const startTime = Date.now();
        const { usedVector: vectorUsed, result } = await this.runDimensionWithFallback<ForeshadowAnalysisResult>({
            dimension,
            task,
            onProgress,
            signal,
            vectorAvailable,
            degradedDimensions,
            degradationReasons,
            runVector: () => this.workerManager.analyzeForeshadowWithVector(text, (p, msg) => {
                onProgress(Math.round(25 + p * 0.35), msg || '向量计算中...');
            }, signal),
            runPlain: () => this.workerManager.analyzeForeshadow(text, (p, msg) => {
                onProgress(Math.round(10 + p * 0.5), msg || '分析中...');
            }, signal),
            runVectorRetry: () => this.workerManager.analyzeForeshadowWithVector(text, (p, msg) => {
                onProgress(Math.round(35 + p * 0.15), msg || '重试中...');
            }, signal),
            runFallback: () => this.foreshadowDeconstructor!.analyze(text, signal),
        });

        const elapsed = Date.now() - startTime;
        this.checkAbort(signal);

        onProgress(60, vectorUsed ? '向量验证完成，追踪回收...' : '正在追踪伏笔回收...');
        this.checkAbort(signal);

        try {
            await this.foreshadowDeconstructor!.saveAnalysisToMarkdown(
                this.app,
                task.bookName,
                result,
                this.baseDir
            );
        // silent-ok: 保存失败由调用方按报告 mtime 兜底记入 failedDimensions（deconstruction-scheduler.ts:1415-1428）
        } catch (e) {
            log.warn('[DeconstructionScheduler] 保存伏笔分析结果失败:', e);
        }

        // 2027-01-01 审计 P1：非分段路径（短书/采样/分段关闭）此前不经过 saveDimensionResult，
        // 学习钩子从未被调用 → 题材语料学习只在分段/缓存命中路径发生。这里补一次统一调用
        // （learnGenreCorpusFromWorldbuilding 自带节流与异常兜底，重复调用安全）。
        await this.learnGenreCorpusFromWorldbuilding(task, result, task.bookName);

        this.checkAbort(signal);
        onProgress(100, vectorUsed ? `伏笔梳理完成（向量增强，耗时 ${elapsed}ms）` : '伏笔梳理完成');

        if (vectorUsed) {
            log.info(`[DeconstructionScheduler] 伏笔维度向量增强耗时: ${elapsed}ms`);
        }

        return { usedVector: vectorUsed, result };
    }

    private async breakdownCommercial(
        task: BreakdownTask,
        onProgress: (progress: number, message: string) => void,
        signal: AbortSignal,
        vectorAvailable: boolean,
        degradedDimensions: BreakdownDimension[],
        degradationReasons: Array<{ dimension: string; reason: string }>
    ): Promise<{ usedVector: boolean; result: CommercialAnalysisResult | undefined }> {
        const dimension: BreakdownDimension = 'commercial';
        const text = this.getEffectiveSourceText(task);

        onProgress(10, '正在分析商业价值...');
        this.checkAbort(signal);

        if (!this.commercialDeconstructor && !this.workerManager) {
            await this.delay(150);
            onProgress(40, '正在评估黄金三章...');
            this.checkAbort(signal);
            await this.delay(150);
            onProgress(70, '正在分析波浪节奏...');
            this.checkAbort(signal);
            await this.delay(150);
            onProgress(100, '商业价值分析完成');
            return { usedVector: false, result: undefined };
        }

        const startTime = Date.now();
        const { usedVector: vectorUsed, result } = await this.runDimensionWithFallback<CommercialAnalysisResult>({
            dimension,
            task,
            onProgress,
            signal,
            vectorAvailable,
            degradedDimensions,
            degradationReasons,
            runVector: () => this.workerManager.analyzeCommercialWithVector(text, (p, msg) => {
                onProgress(Math.round(20 + p * 0.5), msg || '向量计算中...');
            }),
            runPlain: () => this.workerManager.analyzeCommercial(text, (p, msg) => {
                onProgress(Math.round(p * 0.6), msg || '分析中...');
            }),
            runVectorRetry: () => this.workerManager.analyzeCommercialWithVector(text, (p, msg) => {
                onProgress(Math.round(35 + p * 0.15), msg || '重试中...');
            }),
            runFallback: () => this.commercialDeconstructor!.analyze(text),
        });

        const elapsed = Date.now() - startTime;
        this.checkAbort(signal);

        onProgress(70, vectorUsed ? '向量验证完成，生成报告...' : '正在生成商业价值报告...');
        this.checkAbort(signal);

        try {
            await this.commercialDeconstructor!.saveAnalysisToMarkdown(
                this.app,
                task.bookName,
                result,
                this.baseDir
            );
        // silent-ok: 保存失败由调用方按报告 mtime 兜底记入 failedDimensions（deconstruction-scheduler.ts:1415-1428）
        } catch (e) {
            log.warn('[DeconstructionScheduler] 保存商业价值分析结果失败:', e);
        }

        this.checkAbort(signal);
        onProgress(100, vectorUsed ? `商业价值分析完成（向量增强，耗时 ${elapsed}ms）` : '商业价值分析完成');

        if (vectorUsed) {
            log.info(`[DeconstructionScheduler] 商业价值维度向量增强耗时: ${elapsed}ms`);
        }

        return { usedVector: vectorUsed, result };
    }

    /**
     * 朱雀人味检测后置检查（2026-11-25）。
     *
     * 拆解完 8 个统计维度后跑一次，把真实的人工率写进独立的
     * `朱雀人味检测.md`，不混进任何统计维度文件。
     *
     * 为什么值得做：本仓 8 维全是代理指标（句长/标点/词表），
     * 与朱雀人工率的相关性弱（长句 r=0.150）。只有朱雀自己给的分才可信。
     *
     * 失败语义：任何失败（未开启/无 key/额度不足/超时）都只记日志并返回，
     * **不让整个拆解失败**——朱雀是增值信息，不是必需步骤。
     *
     * @param task - 拆解任务
     * @param text - 本次实际拆解的文本（已按硬上限截断）
     * @param emitter - 进度发射器
     */
    private async runZhuquePostCheck(
        task: BreakdownTask,
        text: string,
        emitter?: ProgressEmitter,
    ): Promise<void> {
        const engineSettings = this.getDeconstructionEngineSettings();
        if (!engineSettings.includeZhuque) return;

        const apiKey = String(this.settingsGetter?.()?.makersModelsKey || '').trim();
        if (!apiKey) {
            log.warn('[DeconstructionScheduler] 已开启朱雀检测但未配置 MAKERS_MODELS_KEY，跳过');
            return;
        }

        const detector = new ZhuqueDetector({
            enabled: true,
            apiKey,
            maxChars: engineSettings.zhuqueMaxChars,
        });
        emitter?.setProgress(98, '正在调用朱雀人味检测...');
        try {
            const r = await detector.detect(text);
            if (!r.available) {
                log.warn(`[DeconstructionScheduler] 朱雀检测不可用：${r.reason}`);
                await this.appendBreakdownLog(
                    task.bookName,
                    `## 朱雀人味检测\n\n不可用：${r.reason}\n\n`,
                    task.bookId,
                );
                return;
            }

            const gradeLabel: Record<string, string> = {
                HUMAN: '人工（≥80%）',
                LIKELY_HUMAN: '偏人工（≥50%）',
                MIXED: '混合（≥20%）',
                LIKELY_AI: '偏 AI（>0%）',
                AI: 'AI（0%）',
            };
            const md = [
                '## 朱雀人味检测（AIGC 判定）',
                '',
                `- **人工率**：${r.humanRate}%`,
                `- **AI 率**：${r.aiRate}%`,
                `- **疑似 AI**：${r.suspectedRate}%`,
                `- **整体置信度（softmax）**：${r.softmax.toFixed(4)}（越高越像 AI）`,
                `- **判定档位**：${gradeLabel[r.grade] || r.grade}`,
                `- **检测字数**：${r.textLength} 字`,
                `- **消耗额度**：${r.billedTokens} tokens（Makers 每月 50 万）`,
                '',
                '> 这是**唯一直接测「人味」**的判定。其余 8 个维度的句长/标点/词表',
                '> 都是代理指标，与朱雀人工率相关性弱（长句 r=0.150），不应单独用来判断像不像人写。',
                '',
            ];
            if (r.segments && r.segments.length > 1) {
                const aiSegs = r.segments.filter(s => s.label !== 0);
                if (aiSegs.length > 0) {
                    md.push('### AI 味集中的分段', '');
                    for (const s of aiSegs.slice(0, 5)) {
                        md.push(`- 第 ${s.order} 段（置信 ${s.conf.toFixed(3)}）：${s.text}`);
                    }
                    md.push('');
                }
            }
            await writeVaultText(this.app, kbBookZhuqueDetectionFile(task.bookName, this.baseDir), md.join('\n'));
            log.info(
                `[DeconstructionScheduler] 《${task.bookName}》朱雀：人工 ${r.humanRate}% / `
                + `${r.grade} / softmax ${r.softmax.toFixed(4)} / ${r.billedTokens} tokens`,
            );
        } catch (e) { // silent-ok: 朱雀是增值信息，失败不能让整个拆解任务失败；已记日志并写不可用说明
            log.warn('[DeconstructionScheduler] 朱雀检测异常（不影响拆解结果）:', e);
        }
    }

    private async breakdownReadability(
        task: BreakdownTask,
        onProgress: (progress: number, message: string) => void,
        signal: AbortSignal,
        vectorAvailable: boolean,
        degradedDimensions: BreakdownDimension[],
        degradationReasons: Array<{ dimension: string; reason: string }>
    ): Promise<{ usedVector: boolean; result: ReadabilityAnalysisResult | undefined }> {
        const dimension: BreakdownDimension = 'readability';
        const text = this.getEffectiveSourceText(task);

        onProgress(10, '正在分析可读性...');
        this.checkAbort(signal);

        if (!this.readabilityDeconstructor && !this.workerManager) {
            await this.delay(150);
            onProgress(40, '正在分析 Show vs Tell...');
            this.checkAbort(signal);
            await this.delay(150);
            onProgress(70, '正在检测 AI 痕迹...');
            this.checkAbort(signal);
            await this.delay(150);
            onProgress(100, '可读性分析完成');
            return { usedVector: false, result: undefined };
        }

        const startTime = Date.now();
        const { usedVector: vectorUsed, result } = await this.runDimensionWithFallback<ReadabilityAnalysisResult>({
            dimension,
            task,
            onProgress,
            signal,
            vectorAvailable,
            degradedDimensions,
            degradationReasons,
            runVector: () => this.workerManager.analyzeReadabilityWithVector(text, (p, msg) => {
                onProgress(Math.round(20 + p * 0.5), msg || '向量计算中...');
            }),
            runPlain: () => this.workerManager.analyzeReadability(text, (p, msg) => {
                onProgress(Math.round(p * 0.6), msg || '分析中...');
            }),
            runVectorRetry: () => this.workerManager.analyzeReadabilityWithVector(text, (p, msg) => {
                onProgress(Math.round(35 + p * 0.15), msg || '重试中...');
            }),
            runFallback: () => this.readabilityDeconstructor!.analyze(text),
        });

        const elapsed = Date.now() - startTime;
        this.checkAbort(signal);

        onProgress(70, vectorUsed ? '向量验证完成，生成报告...' : '正在生成可读性报告...');
        this.checkAbort(signal);

        try {
            await this.readabilityDeconstructor!.saveAnalysisToMarkdown(
                this.app,
                task.bookName,
                result,
                this.baseDir
            );
        // silent-ok: 保存失败由调用方按报告 mtime 兜底记入 failedDimensions（deconstruction-scheduler.ts:1415-1428）
        } catch (e) {
            log.warn('[DeconstructionScheduler] 保存可读性分析结果失败:', e);
        }

        this.checkAbort(signal);
        onProgress(100, vectorUsed ? `可读性分析完成（向量增强，耗时 ${elapsed}ms）` : '可读性分析完成');

        if (vectorUsed) {
            log.info(`[DeconstructionScheduler] 可读性维度向量增强耗时: ${elapsed}ms`);
        }

        return { usedVector: vectorUsed, result };
    }

    private checkAbort(signal: AbortSignal): void {
        if (signal.aborted) {
            throw new Error('任务已取消');
        }
    }

    private async runWithConcurrencyLimit<T>(
        items: T[],
        concurrency: number,
        fn: (item: T) => Promise<void>
    ): Promise<void> {
        const executing = new Set<Promise<void>>();
        for (const item of items) {
            // DSH-20261113-21 ③：去掉对任务函数返回 Promise 的二次吞异常——
            // 逃逸异常必须向上传播交给任务级失败处理，不能静默吞掉。
            const p = fn(item).then(() => { executing.delete(p); });
            executing.add(p);
            if (executing.size >= concurrency) {
                await Promise.race(executing);
            }
        }
        await Promise.all(executing);
    }

    /**
     * 带取消竞速的维度执行（AR77 缺陷 234）。
     *
     * ## 为什么需要
     *
     * 实测：366 万字拆解跑到 24% 时用户取消，任务状态变 `cancelled`、
     * `controller.signal.aborted === true`，但 **`activeCount` 永久停在 1**：
     *
     * - 心跳仍在刷新（`lastSeenAlive` 8 秒前）
     * - CPU 完全不动（244.046875 连续 30 秒零增长）
     * - 60 秒内零 LLM 调用
     * - Worker 队列空、活跃任务 0
     *
     * 结论：主线程卡在某个**不响应 abort signal** 的 await 上
     *（Worker 已空闲，说明不是 Worker 任务；无 LLM 调用，说明不是 API 请求）。
     * 该 await 永不 resolve → `finally` 里的 `activeCount--` 永不执行
     * → 后续所有拆解被 `maxConcurrency` 卡死。
     *
     * ## 修法
     *
     * 让维度执行与「取消信号」竞速：signal abort 后立即以 reject 结束，
     * 不再等待底层 await。底层 Promise 会继续在后台跑完（无法强制终止），
     * 但**任务生命周期不再被它拖住**，`finally` 能正常执行、计数能归还。
     *
     * 底层仍在跑的副作用：它可能在任务已 cancelled 后继续写报告/向量。
     * 这比「永久占住并发槽」可接受——且现有代码在写入前都会检查
     * `controller.signal.aborted`（1560/1607 行）。
     *
     * @param work - 维度执行 Promise
     * @param signal - 取消信号
     * @returns work 的结果
     * @throws 取消时抛 `任务已取消`
     */
    private async raceWithAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
        if (signal.aborted) throw new Error('任务已取消');
        let onAbort: (() => void) | null = null;
        const abortPromise = new Promise<never>((_, reject) => {
            onAbort = () => reject(new Error('任务已取消'));
            signal.addEventListener('abort', onAbort, { once: true });
        });
        try {
            return await Promise.race([work, abortPromise]);
        } finally {
            if (onAbort) signal.removeEventListener('abort', onAbort);
        }
    }

    private delay(ms: number): Promise<void> {
        return new Promise(resolve => window.setTimeout(resolve, ms));
    }

    /**
     * 维度执行期间保活（AR77 缺陷 157）。
     *
     * 为什么需要：`lastSeenAlive` 原本只有 `emitProgress` 与 `startHeartbeat`
     * 两个写入点，而 `startHeartbeat` 全仓只在向量化那一段调用一次。常规维度里
     * 只要连续 120 秒没触发 `emitProgress`（LLM 请求等待、全本同步扫描、
     * 章节树构建都算），watchdog 就会把还在正常跑的任务判成「已中断」并 abort。
     *
     * 这里每 20 秒只写一次存活时间，**不推进展示进度**。
     *
     * @param taskId - 任务 ID
     */
    private startKeepAlive(taskId: string): void {
        // 引用计数：任务级保活（startWatchdog）与维度级保活（processDimension）
        // 会重叠，用计数避免维度结束时把任务级定时器也停掉（缺陷 161）。
        const depth = (this.keepAliveDepth.get(taskId) ?? 0) + 1;
        this.keepAliveDepth.set(taskId, depth);
        if (!this.lastProgressAt.has(taskId)) {
            this.lastProgressAt.set(taskId, Date.now());
        }
        if (depth > 1) return;
        const timer = window.setInterval(() => {
            this.lastSeenAlive.set(taskId, Date.now());
        }, 20000);
        this.keepAliveTimers.set(taskId, timer);
    }

    private stopKeepAlive(taskId: string): void {
        const depth = Math.max(0, (this.keepAliveDepth.get(taskId) ?? 1) - 1);
        if (depth > 0) {
            this.keepAliveDepth.set(taskId, depth);
            return;
        }
        this.keepAliveDepth.delete(taskId);
        const timer = this.keepAliveTimers.get(taskId);
        if (timer) {
            window.clearInterval(timer);
            this.keepAliveTimers.delete(taskId);
        }
        // 不停 lastProgressAt：同一任务的后续阶段还要继续用它判断停滞
    }

    /**
     * 任务级保活（AR77 缺陷 161）。
     *
     * 与维度级 `startKeepAlive` 的区别：本方法同时刷新 `lastProgressAt`。
     * 任务级保活覆盖的是「收尾阶段」（朱雀 API / 批量落盘 / 报告写入）——
     * 那段时间确实在干活、只是没有 progress 事件；若沿用 `STALL_TIMEOUT`
     * 判据会被误判死锁（实测 88% 被杀）。
     *
     * 维度级保活则**不能**刷 `lastProgressAt`：那正是区分「真死锁」的关键
     * （缺陷 159：卡死 77 分钟但保活照常刷新，靠进度戳才发现）。
     *
     * @param taskId - 任务 ID
     */
    private startTaskKeepAlive(taskId: string): void {
        this.stopTaskKeepAlive(taskId);
        const timer = window.setInterval(() => {
            const now = Date.now();
            this.lastSeenAlive.set(taskId, now);
            // AR77 缺陷 265：只有**收尾阶段**才刷新进度戳。
            //
            // 旧实现无条件刷新，导致「保活还活着」与「进度在动」两件事被绑在一起，
            // STALL_TIMEOUT 永远不触发 —— 实测任务卡 95% 达 18.5 分钟也没被杀。
            //
            // 现在：收尾之前只刷心跳（watchdog 仍能看到「进程还活着」），
            // 进度戳只在真实 progress 事件或 markFinishing() 时前进。
            if (this.finishingTasks.has(taskId)) {
                this.lastProgressAt.set(taskId, now);
            }
        }, 20000);
        this.taskKeepAliveTimers.set(taskId, timer);
    }

    /**
     * 标记任务已进入收尾阶段（AR77 缺陷 265）。
     *
     * 收尾阶段没有 progress 事件，需要靠保活刷进度戳来避免被 STALL_TIMEOUT 误杀。
     * 必须在「所有维度处理完毕、只剩落盘」的时刻调用。
     *
     * @param taskId - 任务 ID
     */
    private markFinishing(taskId: string): void {
        this.finishingTasks.add(taskId);
        this.lastProgressAt.set(taskId, Date.now());
    }

    private stopTaskKeepAlive(taskId: string): void {
        const timer = this.taskKeepAliveTimers.get(taskId);
        if (timer) {
            window.clearInterval(timer);
            this.taskKeepAliveTimers.delete(taskId);
        }
        this.finishingTasks.delete(taskId);
    }

    private startHeartbeat(taskId: string, minProgress: number, maxProgress: number, message: string, isStepProgress = false): void {
        this.stopHeartbeat(taskId);
        const emitter = this.taskEmitters.get(taskId);
        if (!emitter) return;

        const range = maxProgress - minProgress;
        const duration = 30000;
        const interval = 2000;
        const steps = duration / interval;
        const incrementPerStep = range / steps;
        let currentProgress = minProgress;

        const timer = window.setInterval(() => {
            currentProgress = Math.min(currentProgress + incrementPerStep, maxProgress - 0.5);
            // 2026-11-28 修真实缺陷（长向量化被误判中断）：
            // watchdog 只看 `lastSeenAlive`，而此前只有 `emitProgress` 与
            // `startWatchdog` 会写它。向量化阶段（vectorizeBook 全程）**没有任何
            // emitProgress 调用**，只靠 startHeartbeat 推进展示进度——于是超过
            // WATCHDOG_TIMEOUT(120s) 就会被判「任务已中断」，把已经跑到 100% 的
            // 任务改成 failed 并 abort，向量库还会记录一次失败。
            //
            // 心跳定时器本身就是「任务还活着」的权威信号，同一个 tick 里喂一次。
            this.lastSeenAlive.set(taskId, Date.now());
            if (isStepProgress) {
                emitter.setStepProgress(currentProgress, message);
            } else {
                emitter.setProgress(currentProgress, message);
            }
        }, interval);

        this.heartbeatTimers.set(taskId, timer);
    }

    private stopHeartbeat(taskId: string): void {
        const timer = this.heartbeatTimers.get(taskId);
        if (timer) {
            window.clearInterval(timer);
            this.heartbeatTimers.delete(taskId);
        }
    }

    private startWatchdog(taskId: string, bookId: string): void {
        this.stopWatchdog(taskId);
        this.lastSeenAlive.set(taskId, Date.now());
        // AR77 缺陷 161：任务级保活。缺陷 157 只在维度循环内保活，
        // 维度跑完后的收尾阶段（朱雀 API / 批量落盘 / 报告写入）不刷心跳，
        // 实测在 88% 被 watchdog 杀掉。这里在任务开始时启动，任务终态时停止。
        this.startTaskKeepAlive(taskId);
        const timer = window.setInterval(() => {
            const lastAlive = this.lastSeenAlive.get(taskId);
            if (!lastAlive) return;
            const elapsed = Date.now() - lastAlive;
            if (elapsed > DeconstructionScheduler.WATCHDOG_TIMEOUT) {
                log.warn(`[拆解] Watchdog: 任务 ${taskId} 超过 ${elapsed / 1000}秒 无心跳，判定为中断`);
                void this.handleWatchdogTimeout(taskId, bookId);
                return;
            }
            // 缺陷 159：心跳还在（keepAlive 刷新中），但真实进度长期不动 → 死锁。
            // 不能让保活把真卡死也一起掩盖掉。
            const lastProgress = this.lastProgressAt.get(taskId);
            if (lastProgress) {
                const stalledMs = Date.now() - lastProgress;
                if (stalledMs > DeconstructionScheduler.STALL_TIMEOUT) {
                    log.warn(
                        `[拆解] Watchdog: 任务 ${taskId} 进度已停滞 ${Math.round(stalledMs / 1000)}秒`
                        + `（心跳仍活着，判定为死锁）`
                    );
                    void this.handleWatchdogTimeout(taskId, bookId, 'stalled');
                }
            }
        }, DeconstructionScheduler.WATCHDOG_INTERVAL);
        this.watchdogTimers.set(taskId, timer);
    }

    private stopWatchdog(taskId: string): void {
        // 任务级保活随 watchdog 一起停（缺陷 161）
        this.stopTaskKeepAlive(taskId);
        const timer = this.watchdogTimers.get(taskId);
        if (timer) {
            window.clearInterval(timer);
            this.watchdogTimers.delete(taskId);
        }
        this.lastSeenAlive.delete(taskId);
    }

    private scheduleProgressPersist(bookId: string, progress: number): void {
        this.progressDebounceManager.debounceFixed(
            `progress:${bookId}`,
            () => {
                void this.knowledgeBaseManager.setBreakdownStatus(bookId, 'processing', progress);
            },
            DeconstructionScheduler.PROGRESS_DEBOUNCE_DELAY
        );
    }

    private flushProgressPersist(bookId: string): void {
        this.progressDebounceManager.flush(`progress:${bookId}`);
    }

    private cancelProgressPersist(bookId: string): void {
        this.progressDebounceManager.cancel(`progress:${bookId}`);
    }

    private cleanupTaskMaps(taskId: string): void {
        for (const key of this.dimensionStartTimes.keys()) {
            if (key.startsWith(`${taskId}:`)) {
                this.dimensionStartTimes.delete(key);
            }
        }
    }

    private async handleWatchdogTimeout(
        taskId: string,
        bookId: string,
        reason: 'heartbeat' | 'stalled' = 'heartbeat',
    ): Promise<void> {
        this.stopWatchdog(taskId);
        this.stopKeepAlive(taskId);
        this.lastProgressAt.delete(taskId);
        this.lastEmittedProgress.delete(taskId);
        const task = this.tasks.get(taskId);
        if (task) {
            task.status = 'failed';
            task.error = reason === 'stalled'
                ? '任务进度长时间无变化，判定为死锁（心跳仍在，但无实际推进）'
                : '任务心跳超时，可能已中断';
        }
        // 中止任务
        const controller = this.abortControllers.get(taskId);
        if (controller) {
            controller.abort();
        }
        // 更新书籍状态为 interrupted
        this.flushProgressPersist(bookId);
        await this.knowledgeBaseManager.setBreakdownStatus(bookId, 'interrupted', task?.progress, undefined, {
            startedAt: task?.startedAt ?? task?.createdAt,
            dimensions: task?.dimensions,
            failedDimensions: task?.failedDimensions ?? [],
        });
        // 通知用户
        new Notice(
            reason === 'stalled'
                ? `⚠️ 拆解任务进度长时间无变化，已判定为死锁并停止`
                : `⚠️ 拆解任务可能已中断，请检查或重新拆解`,
            5000,
        );
        // 触发进度更新
        if (task) {
            this.emitProgress(task, {
                phase: '已中断',
                message: task.error ?? '任务已中断',
                error: task.error,
            });
        }
    }

    private emitProgress(
        task: BreakdownTask,
        extra: Partial<BreakdownProgress> = {}
    ): void {
        this.lastSeenAlive.set(task.id, Date.now());
        // AR77 缺陷 282：只有**真实进度推进**才刷新停滞计时。
        //
        // 旧实现无条件刷新 —— 「排队中 / 已暂停 / 已取消 / 降级提示」等
        // 非进度事件也会重置 lastProgressAt，STALL_TIMEOUT 被这类广播绕开。
        // 这里比较 totalProgress 是否真的变化（含未显式传入时用 task.progress）。
        const totalNow = extra.totalProgress ?? task.progress;
        const prev = this.lastEmittedProgress.get(task.id);
        if (typeof totalNow === 'number' && totalNow !== prev) {
            this.lastEmittedProgress.set(task.id, totalNow);
            // 缺陷 159：真实进度推进，刷新停滞计时
            this.lastProgressAt.set(task.id, Date.now());
        }

        const emitter = this.taskEmitters.get(task.id);
        const emitterState = emitter?.getState();

        const progress: BreakdownProgress = {
            taskId: task.id,
            bookId: task.bookId,
            bookName: task.bookName,
            status: task.status,
            totalProgress: task.progress,
            startedAt: task.startedAt,
            completedAt: task.completedAt,
            elapsed: emitterState?.elapsed,
            eta: emitterState?.eta,
            etaMin: emitterState?.etaMin,
            etaMax: emitterState?.etaMax,
            currentStep: emitterState?.currentStep,
            ...extra,
        };

        for (const cb of this.progressCallbacks) {
            try {
                cb(progress);
            // silent-ok: 进度回调异常不影响拆解结果
            } catch (e) {
                log.warn('[DeconstructionScheduler] 进度回调执行失败:', e);
            }
        }
    }

    /**
     * 把拆解产物转成「语料单元」并入库（AR77 缺陷 144）。
     *
     * ## 为什么需要
     *
     * 拆解产出 6 份产物，但下游只消费「风格指纹」一份；人设/节奏/结构/伏笔
     * 落盘后无人读取。用户的原话是「拆出来的东西还要能立马转化成有用的东西」——
     * 这个函数就是把「人设提取.md」转成写作时可激活的知识。
     *
     * 产出形态：`triggers`（人物名 + 干净别名）→ `kernel`（角色内核），
     * 写作时正文命中触发词就把内核注入提示词。
     *
     * ## 边界
     *
     * - 只处理 character 维度；其他维度暂未定义「触发词」语义，不硬凑；
     * - 产物缺失/损坏时静默跳过（返回 0），由调用方记日志；
     * - 与已有单元按 `kind:name` 合并，同书重拆替换旧单元而非累加。
     *
     * @param task - 拆解任务
     * @returns 写入的单元数
     */
    private async extractCorpusUnits(task: BreakdownTask, characterResult?: CharacterAnalysisResult): Promise<number> {
        if (!task.dimensions.includes('character')) return 0;

        // AR77 缺陷 288：优先用本轮拆解内存里的角色结果，不再依赖报告文件格式。
        // 缺陷 237 把 frontmatter 标量化后，报告里已没有 `{ characters: [...] }` JSON，
        // parseCharacterEntries 只能返回空数组 → extractCorpusUnits 静默 return 0，
        // 2026-12-12 的旧语料单元永远留在写作提示词里。
        let entries: RawCharacterEntry[] = [];
        if (characterResult && Array.isArray(characterResult.characters) && characterResult.characters.length > 0) {
            entries = characterResult.characters.map(c => ({
                name: c.name,
                aliases: c.aliases ?? [],
                role: c.role,
                gender: c.gender,
                appearanceCount: c.appearanceCount,
                mentionCount: c.mentionCount,
                personality: c.personality ?? [],
                abilities: c.abilities ?? [],
                firstAppearance: c.firstAppearance,
                lastAppearance: c.lastAppearance,
            }));
        } else {
            const characterFile = kbBookCharacterExtractionFile(task.bookName, this.baseDir);
            let raw = '';
            try {
                const fs = this.getFS();
                if (!(await fs.exists(characterFile))) return 0;
                raw = await fs.read(characterFile);
            } catch (e) {
                log.warn('[DeconstructionScheduler] 读取人设产物失败，跳过语料生成:', e);
                return 0;
            }
            entries = parseCharacterEntries(raw);
        }
        if (entries.length === 0) return 0;

        // AR77 缺陷 149：先用 LLM 清洗名单，再生成语料单元。
        //
        // ## 实测污染（《莽荒纪》517 万字符全量拆解，关 LLM 增强时）
        //
        // 产物里有 **922 个「人物」**，大量是伪人名：
        //   周围(1670次) / 范围(298) / 高空中(305) / 万魔之 / 黄毛大 / 金实物 / 龙域界 …
        // 纯统计的姓氏正则无法区分「周围」不是人名（周是真姓）。
        // 这些垃圾如果直接变成语料单元，会以 weight=1.00 排在触发词首位，
        // 写作时正文一出现「周围」就注入一段莫名其妙的角色内核。
        //
        // ## 为什么在这里清洗而不是在拆解器里
        //
        // 拆解器的 LLM 复核只在 llmEnabled 时生效；而全量拆解为避免缺陷 145
        // （LLM 增强禁用 Worker）往往要关掉它。语料生成是**下游消费点**，
        // 在这里补一道门，无论拆解怎么配都能保证落库的单元是干净的。
        //
        // AR77 缺陷 288：不再按出现次数截断 Top-120——截断是另一种「名单拍板」，
        // 会把低频真角色直接丢弃。全部条目走证据式 LLM 校验（按批并发可控）。
        const ranked = entries
            .slice()
            .sort((a, b) => (b.appearanceCount ?? b.mentionCount ?? 0) - (a.appearanceCount ?? a.mentionCount ?? 0));
        const verified = await this.verifyCorpusCharacters(ranked, task);
        if (verified.length === 0) return 0;

        const units = buildCharacterCorpusUnits(verified, `知识库:${task.bookName}`);
        if (units.length === 0) return 0;

        // AR77 缺陷 149 其二：同一本书的单元必须**整体替换**，不能与旧单元合并。
        //
        // 实测：先跑了一次未校验的全量拆解（落库 119 条脏单元，含周围/范围/高空中），
        // 再跑 LLM 校验版（生成 22 条干净单元）时，`upsert` 是合并语义——
        // 旧的 119 条原地不动，新单元只是并进去，脏数据永远清不掉。
        //
        // 所以这里按 `source` 前缀剔除旧单元再写：
        // 同一本书重拆 = 重新定义它的语料，旧结论不该保留。
        const store = getCorpusUnitStore(this.app);
        const sourceTag = `知识库:${task.bookName}`;
        const existing = await store.load();
        const kept = existing.filter(u => u.source !== sourceTag);
        if (kept.length !== existing.length) {
            log.info(
                `[DeconstructionScheduler] 替换同书旧语料单元 ${existing.length - kept.length} 条`
                + `（${sourceTag}）`,
            );
        }
        const merged = await store.save([...kept, ...units]);
        void merged;
        log.info(
            `[DeconstructionScheduler] 语料单元：本书生成 ${units.length} 个角色内核`,
        );
        return units.length;
    }

    /**
     * 用 LLM 校验候选人名，返回通过校验的条目（AR77 缺陷 149）。
     *
     * @param entries - 候选条目（已按出现次数排序、已截断）
     * @param task - 拆解任务（取正文样本）
     * @returns 通过校验的条目；LLM 不可用或失败时**原样返回**（降级：宁可带噪声也不能没有语料）
     */
    private async verifyCorpusCharacters(
        entries: readonly RawCharacterEntry[],
        task: BreakdownTask,
    ): Promise<RawCharacterEntry[]> {
        if (entries.length === 0) return [];
        const caller = this.llmCallerGetter?.();
        const settings = this.getDeconstructionEngineSettings();
        if (!caller || !settings.llmEnabled || !settings.llmModel) {
            // 没开 LLM：如实降级——名单会带噪声，但至少语料可用
            log.warn(
                '[DeconstructionScheduler] 未启用 LLM 增强，人设名单未经复核，'
                + `语料单元可能包含伪人名（本次候选 ${entries.length} 条）`,
            );
            return [...entries];
        }

        try {
            // AR77 缺陷 288：改走证据式校验（与 verifyCharactersWithLLM 同口径）。
            // 旧实现只给模型看前 12,000 字（全书 0.2%）+ 名字形态——后段出场的角色
            // 没有任何上下文，模型只能靠名字形态猜。
            //
            // AR77 缺陷 337：语料复核必须走**用户选择的供应商/端点**（与拆解维度同一个
            // resolveLlmCallOptions）。旧实现只传模型名，caller 默认端点 + 默认供应商——
            // 实测用户选 opencode/deepseek-v4.1-flash 后，语料复核仍打到 DeepSeek 官网
            // 导致 HTTP 402，整批请求失败 → 全部「保留该批」→ 伪人名进入语料单元。
            const corpusCallOptions = this.resolveLlmCallOptions(settings.llmModel);
            if (corpusCallOptions?.localModelRejected) {
                log.warn('[DeconstructionScheduler] 语料复核跳过：本地模型不支持结构化输出');
                return [...entries];
            }
            const fullText = String(task.preprocessedText?.cleaned || task.sourceText || '');
            const entryByName = new Map<string, RawCharacterEntry>();
            for (const e of entries) {
                const n = String(e.name || '').trim();
                if (n && !entryByName.has(n)) entryByName.set(n, e);
            }
            const names = Array.from(entryByName.keys());
            const evidence = extractCandidateEvidence(fullText, names, {
                maxSnippets: 3,
                maxSnippetChars: 120,
            });
            const verified: RawCharacterEntry[] = [];

            for (let i = 0; i < evidence.length; i += CORPUS_VERIFY_BATCH) {
                const batch = evidence.slice(i, i + CORPUS_VERIFY_BATCH);
                // 2027-01-01 审计 P1：语料复核的 verify prompt 也带题材参照
                // （旧实现不传 → 巨龙/精灵/紫府 等题材术语可能被当角色放行）。
                const { systemPrompt, userPrompt } = buildCharacterVerifyPromptWithEvidence(
                    batch,
                    task.genreId ? buildGenreCorpusReference(task.genreId) : undefined,
                );
                const response = await caller.callAI(
                    systemPrompt,
                    userPrompt,
                    settings.llmModel,
                    0.1,
                    CORPUS_VERIFY_MAX_OUTPUT,
                    corpusCallOptions,
                );
                if (response.error) {
                    log.warn('[DeconstructionScheduler] 人名校验请求失败，保留该批:', response.error);
                    for (const item of batch) {
                        const entry = entryByName.get(item.name);
                        if (entry) verified.push(entry);
                    }
                    continue;
                }
                const results = parseCharacterVerifyResponse(response.content);
                for (const item of batch) {
                    const verdict = results.get(item.name);
                    // 没给结论的按不保留处理（宁可少一个也不让垃圾进语料）
                    if (verdict !== undefined && verdict >= CORPUS_VERIFY_MIN_CONFIDENCE) {
                        const entry = entryByName.get(item.name);
                        if (entry) verified.push(entry);
                    }
                }
            }
            log.info(
                `[DeconstructionScheduler] 人设复核：${entries.length} 条候选 → ${verified.length} 条通过`,
            );
            return verified;
        } catch (e) {
            log.warn('[DeconstructionScheduler] 人设复核异常，保留原名单:', e);
            return [...entries];
        }
    }

    private async appendBreakdownLog(bookName: string, content: string, bookId?: string): Promise<void> {
        // 书已删除：不写日志，避免 fs.mkdir 把已删除的书目录重新建出来。
        if (bookId && !(await this.knowledgeBaseManager.getBook(bookId))) {
            return;
        }
        try {
            const fs = this.getFS();
            const logPath = kbBookBreakdownLogFile(bookName, this.baseDir);
            const bookDir = kbBookDir(bookName, this.baseDir);

            await fs.mkdir(bookDir).catch(() => undefined);

            let existingContent = '';
            try {
                existingContent = await fs.read(logPath);
            } catch {
                existingContent = '# 拆解日志\n\n';
            }

            const newContent = existingContent + content;
            await fs.write(logPath, newContent);
        // silent-ok: 拆解日志是过程记录，写失败不改任务结果
        } catch (e) {
            log.warn('[DeconstructionScheduler] 写入拆解日志失败:', e);
        }
    }

    private formatDate(date: Date): string {
        const pad = (n: number) => n.toString().padStart(2, '0');
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }

    /**
     * 按当前 embedding 模型重算一本书的向量（不重新拆解、不调用 AI）。
     * 与拆解流程不同，这里在向量存储缺失时抛错：批量重向量化需要把「没做成」如实报给用户，
     * 静默跳过会让人以为已经修好。
     * @param bookId - 书籍 ID
     * @param bookName - 书名
     */
    async revectorizeBook(bookId: string, bookName: string): Promise<void> {
        if (!this.vectorStore || typeof this.vectorStore.addBookSamples !== 'function') {
            throw new Error('拆解调度器未配置向量存储');
        }
        try {
            await this.vectorizeBook(bookId, bookName);
            await this.persistVectorStatus(bookId, 'done');
        } catch (e) {
            await this.persistVectorStatus(bookId, 'failed', e instanceof Error ? e.message : String(e));
            throw e;
        }
    }

    /**
     * 记录向量化结果（A5）：拆解完成不等于检索可用，结果必须写回任务与书籍信息；
     * 失败时走统一降级通知，避免只写日志。
     */
    private async recordVectorOutcome(task: BreakdownTask, error?: unknown): Promise<void> {
        if (error === undefined) {
            task.vectorStatus = 'done';
            task.vectorError = undefined;
            await this.persistVectorStatus(task.bookId, 'done');
            return;
        }
        const message = error instanceof Error ? error.message : String(error);
        task.vectorStatus = 'failed';
        task.vectorError = message;
        await this.persistVectorStatus(task.bookId, 'failed', message);
        getDegradationNotifier().notify({
            source: 'vector',
            from: 'vectorized',
            to: 'not_vectorized',
            reason: `《${task.bookName}》拆解后向量化失败：${message}`,
            severity: 'warning',
            recoverable: true,
        });
        log.warn(`[DeconstructionScheduler] 《${task.bookName}》向量化失败:`, error);
    }

    /** 向量状态落盘；旧测试 mock / 未初始化的 manager 缺少该能力时静默跳过 */
    private async persistVectorStatus(bookId: string, status: VectorStatus, error?: string): Promise<void> {
        try {
            if (typeof this.knowledgeBaseManager.setVectorStatus === 'function') {
                await this.knowledgeBaseManager.setVectorStatus(bookId, status, error);
            }
        // silent-ok: 向量状态为派生缓存，失败可由源文件重建
        } catch (e) {
            log.warn('[DeconstructionScheduler] 向量状态落盘失败:', e);
        }
    }

    private async vectorizeBook(bookId: string, bookName: string, signal?: AbortSignal): Promise<void> {
        if (!this.vectorStore || typeof this.vectorStore.addBookSamples !== 'function') {
            log.info('[DeconstructionScheduler] vectorStore 未配置，跳过向量化');
            return;
        }

        // 拆解过程中书籍可能被删除：此时不要再写向量，否则向量文件会「复活」一本不存在的书。
        const alive = await this.knowledgeBaseManager.getBook(bookId);
        if (!alive) {
            log.info(`[DeconstructionScheduler] 书籍已删除，跳过向量化: ${bookId}`);
            return;
        }
        // 改名后必须用当前书名，否则会按旧目录重建
        bookName = alive.name;

        const samples: Array<{
            dimension: 'style' | 'rhythm' | 'technique' | 'structure' | 'character' | 'foreshadow' | 'original';
            category?: string;
            sample: string;
            position?: number;
        }> = [];

        // Phase 4.3：原文分块提供真实的句法/叙事质感。
        try {
            const sourceText = await this.knowledgeBaseManager.getSourceText(bookId);
            const chunks = chunkOriginalText(sourceText);
            chunks.forEach(chunk => {
                samples.push({
                    dimension: 'original',
                    category: '原文片段',
                    sample: chunk.sample,
                    position: chunk.position,
                });
            });
            if (chunks.length > 0) {
                log.info(`[DeconstructionScheduler] 《${bookName}》原文分块完成：${chunks.length} 段`);
            }
        } catch (e) {
            log.warn('[DeconstructionScheduler] 读取原文失败，仅向量化拆解报告样本:', e);
        }

        // 原文分块与拆解报告维度是互补关系，不是替代关系：
        // 风格/节奏/技巧/结构/人物/伏笔只存在于报告里，原文只提供句法质感。
        // 二者二选一会让另一类对应的 prompt 段整段消失（有原文时风格/节奏/技巧全空，
        // 无原文时「原文片段」恒空）。各提取器读不到文件时自行返回空数组。
        {
            const styleSamples = await this.extractStyleSamples(bookName);
            samples.push(...styleSamples);

            const rhythmSamples = await this.extractRhythmSamples(bookName);
            samples.push(...rhythmSamples);

            const techniqueSamples = await this.extractTechniqueSamples(bookName);
            samples.push(...techniqueSamples);

            const structureSamples = await this.extractStructureSamples(bookName);
            samples.push(...structureSamples);

            const characterSamples = await this.extractCharacterSamples(bookName);
            samples.push(...characterSamples);

            const foreshadowSamples = await this.extractForeshadowSamples(bookName);
            samples.push(...foreshadowSamples);
        }

        if (samples.length === 0) {
            // v4.83.1：这里曾经只是 log 后 return——调用方随后仍会
            // `recordVectorOutcome(task)` 把状态标成 'done'，于是「向量库实际为空、
            // 界面显示向量化成功、RAG 检索永远召回不到」三者并存。
            // 拆解完成不等于检索可用（A5），没有样本必须如实报失败。
            throw new Error('没有可向量化的内容：原文与拆解报告均未产出片段，检索不可用');
        }

        // 2026-11-28 修真实缺陷（取消后仍整本计费）：
        // `vectorizeBook` 不接收 signal——取消拆解后，上面收集样本、下面
        // `replaceBookSamples` 里的逐条 embed 仍会跑完整本书并计费。
        // 这里在真正 embedding 前查一次任务状态：已取消/已失败就不再写向量。
        // （无法中断「正在跑的那一次 embed」，但至少不再继续后续批次。）
        const ownerTask = [...this.tasks.values()].find(t => t.bookId === bookId);
        if (ownerTask && (ownerTask.status === 'cancelled' || ownerTask.status === 'failed')) {
            log.info(`[DeconstructionScheduler] 任务已 ${ownerTask.status}，跳过向量化写入: ${bookName}`);
            throw new Error(`任务已${ownerTask.status === 'cancelled' ? '取消' : '失败'}，跳过向量化`);
        }

        if (signal?.aborted) {
            throw new Error('任务已取消，跳过向量化');
        }
        // 重新拆解时替换整本书向量，避免新旧样本叠加导致索引膨胀
        if (typeof this.vectorStore.replaceBookSamples === 'function') {
            await this.vectorStore.replaceBookSamples(bookId, bookName, samples, signal);
        } else {
            await this.vectorStore.addBookSamples(bookId, bookName, samples, signal);
        }
    }

    private async extractStyleSamples(bookName: string): Promise<Array<{ dimension: 'style'; category?: string; sample: string; position?: number }>> {
        const samples: Array<{ dimension: 'style'; category?: string; sample: string; position?: number }> = [];
        try {
            const filePath = kbBookStyleFingerprintFile(bookName, this.baseDir);
            const content = await this.readFileSafely(filePath);
            if (!content) return samples;

            let textContent = content;
            try {
                const json = JSON.parse(content);
                textContent = JSON.stringify(json, null, 2);
            } catch { // silent-ok: 不是 JSON 时按原始文本分段
            }

            const paragraphs = this.extractParagraphs(textContent, 5);
            paragraphs.forEach((p, i) => {
                samples.push({
                    dimension: 'style',
                    category: `风格示例${i + 1}`,
                    sample: this.truncateText(p, 200),
                    position: i,
                });
            });
        } catch (e) {
            log.warn('[DeconstructionScheduler] 提取风格示例失败:', e);
        }
        return samples;
    }

    private async extractRhythmSamples(bookName: string): Promise<Array<{ dimension: 'rhythm'; category?: string; sample: string; position?: number }>> {
        const samples: Array<{ dimension: 'rhythm'; category?: string; sample: string; position?: number }> = [];
        try {
            const filePath = kbBookRhythmAnalysisFile(bookName, this.baseDir);
            const content = await this.readFileSafely(filePath);
            if (!content) return samples;

            const paragraphs = this.extractParagraphs(content, 5);
            paragraphs.forEach((p, i) => {
                samples.push({
                    dimension: 'rhythm',
                    category: `节奏示例${i + 1}`,
                    sample: this.truncateText(p, 200),
                    position: i,
                });
            });
        } catch (e) {
            log.warn('[DeconstructionScheduler] 提取节奏示例失败:', e);
        }
        return samples;
    }

    private async extractTechniqueSamples(bookName: string): Promise<Array<{ dimension: 'technique'; category?: string; sample: string; position?: number }>> {
        const samples: Array<{ dimension: 'technique'; category?: string; sample: string; position?: number }> = [];
        try {
            const filePath = kbBookWritingTechniquesFile(bookName, this.baseDir);
            const content = await this.readFileSafely(filePath);
            if (!content) return samples;

            const paragraphs = this.extractParagraphs(content, 6);
            paragraphs.forEach((p, i) => {
                samples.push({
                    dimension: 'technique',
                    category: `技巧示例${i + 1}`,
                    sample: this.truncateText(p, 250),
                    position: i,
                });
            });
        } catch (e) {
            log.warn('[DeconstructionScheduler] 提取技巧示例失败:', e);
        }
        return samples;
    }

    private async extractStructureSamples(bookName: string): Promise<Array<{ dimension: 'structure'; category?: string; sample: string; position?: number }>> {
        const samples: Array<{ dimension: 'structure'; category?: string; sample: string; position?: number }> = [];
        try {
            const filePath = kbBookStructureBreakdownFile(bookName, this.baseDir);
            const content = await this.readFileSafely(filePath);
            if (!content) return samples;

            const paragraphs = this.extractParagraphs(content, 4);
            const categories = ['起', '承', '转', '合'];
            paragraphs.forEach((p, i) => {
                samples.push({
                    dimension: 'structure',
                    category: categories[i] || `结构节点${i + 1}`,
                    sample: this.truncateText(p, 250),
                    position: i,
                });
            });
        } catch (e) {
            log.warn('[DeconstructionScheduler] 提取结构示例失败:', e);
        }
        return samples;
    }

    private async extractCharacterSamples(bookName: string): Promise<Array<{ dimension: 'character'; category?: string; sample: string; position?: number }>> {
        const samples: Array<{ dimension: 'character'; category?: string; sample: string; position?: number }> = [];
        try {
            const filePath = kbBookCharacterExtractionFile(bookName, this.baseDir);
            const content = await this.readFileSafely(filePath);
            if (!content) return samples;

            const paragraphs = this.extractParagraphs(content, 3);
            paragraphs.forEach((p, i) => {
                samples.push({
                    dimension: 'character',
                    category: `人物${i + 1}`,
                    sample: this.truncateText(p, 300),
                    position: i,
                });
            });
        } catch (e) {
            log.warn('[DeconstructionScheduler] 提取人设示例失败:', e);
        }
        return samples;
    }

    private async extractForeshadowSamples(bookName: string): Promise<Array<{ dimension: 'foreshadow'; category?: string; sample: string; position?: number }>> {
        const samples: Array<{ dimension: 'foreshadow'; category?: string; sample: string; position?: number }> = [];
        try {
            const filePath = kbBookForeshadowDBFile(bookName, this.baseDir);
            const content = await this.readFileSafely(filePath);
            if (!content) return samples;

            const paragraphs = this.extractParagraphs(content, 5);
            paragraphs.forEach((p, i) => {
                samples.push({
                    dimension: 'foreshadow',
                    category: `伏笔${i + 1}`,
                    sample: this.truncateText(p, 200),
                    position: i,
                });
            });
        } catch (e) {
            log.warn('[DeconstructionScheduler] 提取伏笔示例失败:', e);
        }
        return samples;
    }

    private async readFileSafely(filePath: string): Promise<string | null> {
        try {
            const fs = this.getFS();
            return await fs.read(filePath);
        } catch {
            return null;
        }
    }

    private extractParagraphs(content: string, maxCount: number): string[] {
        const cleaned = content
            .replace(/^---\n[\s\S]*?\n---\n/, '')
            .replace(/^#.*$/gm, '')
            .trim();

        const paragraphs = cleaned
            .split(/\n\s*\n/)
            .map(p => p.trim())
            .filter(p => p.length > 20 && p.length < 500);

        return paragraphs.slice(0, maxCount);
    }

    private truncateText(text: string, maxLength: number): string {
        if (text.length <= maxLength) return text;
        return text.substring(0, maxLength) + '...';
    }

    private simpleHash(text: string): string {
        let hash = 0;
        const str = text;
        for (let i = 0; i < str.length; i++) {
            const char = str.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash;
        }
        return Math.abs(hash).toString(16).padStart(8, '0');
    }

    /**
     * 维度结果缓存的运行配置签名（AR77 缺陷 286）。
     *
     * 只比对内容哈希不够：同一版本号下改拆解代码/提示词，或用户在设置里换了
     * LLM 模型/供应商/档位/采样/分段参数，内容哈希都没变，旧结果会被原样写回报告。
     * 这里把影响维度结果的运行配置纳入签名。
     *
     * @param ctx - 本次任务的运行配置
     * @returns 稳定签名串
     */
    private buildDimensionCacheSignature(ctx: {
        qualityLevel: DeconstructionQualityLevel;
        sampleMode: boolean;
        sampleLimit: number;
        vectorAvailable: boolean;
        segEnabled: boolean;
        segmentThreshold: number;
        maxSegmentWords: number;
    }): string {
        const de = this.getDeconstructionEngineSettings();
        const version = typeof PLUGIN_VERSION !== 'undefined' ? PLUGIN_VERSION : 'dev';
        return [
            `v=${version}`,
            `llm=${de.llmEnabled ? 1 : 0}:${de.llmModel ?? ''}:${de.llmProviderId ?? ''}`,
            `q=${ctx.qualityLevel}`,
            `vec=${ctx.vectorAvailable && ctx.qualityLevel !== 'fast' ? 1 : 0}`,
            `sample=${ctx.sampleMode ? 1 : 0}:${ctx.sampleLimit}`,
            `seg=${ctx.segEnabled ? 1 : 0}:${ctx.segmentThreshold}:${ctx.maxSegmentWords}`,
        ].join('|');
    }

    private async computeContentHash(text: string): Promise<string> {
        try {
            const encoder = new TextEncoder();
            // AR77 缺陷 286：必须哈希全文。旧实现只取前 100000 字，
            // 长书后半段的任何修改都不会改变哈希 → 命中旧缓存。
            const data = encoder.encode(text);
            const hashBuffer = await crypto.subtle.digest('SHA-256', data);
            const hashArray = Array.from(new Uint8Array(hashBuffer));
            return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
        } catch {
            return this.simpleHash(text);
        }
    }

    /**
     * 释放资源（EngineRegistry.disposeAll 契约）：先冲刷待写队列，再销毁定时器/Worker。
     *
     * @returns 无
     */
    async dispose(): Promise<void> {
        try {
            await this.flushBatchWrites();
        } catch (e) {
            log.warn('[DeconstructionScheduler] 销毁前冲刷待写队列失败:', e);
        }
        this.destroy();
    }

    /**
     * 销毁调度器并清理资源。
     */
    destroy(): void {
        for (const timer of this.keepAliveTimers.values()) {
            window.clearInterval(timer);
        }
        this.keepAliveTimers.clear();
        this.keepAliveDepth.clear();
        for (const timer of this.taskKeepAliveTimers.values()) {
            window.clearInterval(timer);
        }
        this.taskKeepAliveTimers.clear();
        this.lastProgressAt.clear();
        this.lastEmittedProgress.clear();

        for (const timer of this.heartbeatTimers.values()) {
            window.clearInterval(timer);
        }
        this.heartbeatTimers.clear();

        for (const timer of this.watchdogTimers.values()) {
            window.clearInterval(timer);
        }
        this.watchdogTimers.clear();
        this.lastSeenAlive.clear();

        for (const controller of this.abortControllers.values()) {
            controller.abort();
        }
        this.abortControllers.clear();

        this.pauseResolvers.clear();
        this.dimensionStartTimes.clear();
        this.taskEmitters.clear();
        this.dimensionCache.clear();
        this.queue = [];
        this.tasks.clear();
        this.activeCount = 0;
        // v4.79.0（交叉审计 B-1）：防抖队列里的进度回调也要取消——否则卸载后仍会
        // 回调 knowledgeBaseManager.setBreakdownStatus（落在 flush 之后，写已释放对象）。
        this.progressDebounceManager.dispose();

        this.progressCallbacks.clear();
        this.completeCallbacks.clear();
        this.failedCallbacks.clear();

        const disposable = this.workerManager as unknown as { destroy?: () => void };
        if (typeof disposable.destroy === 'function') {
            disposable.destroy();
        }
    }
}
