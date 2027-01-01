/**
 * deconstruction-worker-manager.ts — 拆解 Worker 管理器
 *
 * 功能：
 * - 封装 WorkerManager，专门用于拆解任务
 * - 提供 12 个便捷方法（6 个维度 × 2 种模式）
 * - 自动降级：Worker 不可用时回退到主线程执行
 * - 支持取消单个任务和全部任务
 *
 * 设计说明：
 * - 由于 esbuild 单文件打包限制，默认使用主线程降级模式
 * - 如果环境支持 Worker 且配置了 workerUrl，则使用 Worker 模式
 * - 降级模式下直接实例化拆解器并调用，保证功能完整性
 */

import { WorkerManager } from '@/services/worker-manager';
import { createLogger } from '@/shared/logger';
import { notifyWorkerUnavailable } from '@/shared/plugin-worker-url';
import { VectorEnhancer } from './vector-enhancer';
import { LLMEnhancer } from './llm-enhancer';
import { StyleDeconstructor, StyleAnalysisResult } from './deconstructors/style-deconstructor';
import { RhythmDeconstructor, RhythmAnalysisResult } from './deconstructors/rhythm-deconstructor';
import { TechniqueDeconstructor, TechniqueAnalysisResult } from './deconstructors/technique-deconstructor';
import { StructureDeconstructor, StructureAnalysisResult } from './deconstructors/structure-deconstructor';
import { CharacterDeconstructor, CharacterAnalysisResult } from './deconstructors/character-deconstructor';
import { ForeshadowDeconstructor, ForeshadowAnalysisResult } from './deconstructors/foreshadow-deconstructor';
import { CommercialDeconstructor, CommercialAnalysisResult } from './deconstructors/commercial-deconstructor';
import { ReadabilityDeconstructor, ReadabilityAnalysisResult } from './deconstructors/readability-deconstructor';
import { AntiAIDetector } from './anti-ai-detector';

const log = createLogger('DeconstructionWorkerManager');

/**
 * DeconstructDimension 类型定义。
 */
export type DeconstructDimension = 'style' | 'rhythm' | 'technique' | 'structure' | 'character' | 'foreshadow' | 'commercial' | 'readability';

/**
 * DeconstructionWorkerManagerOptions 类型定义。
 */
export interface DeconstructionWorkerManagerOptions {
    maxWorkers?: number;
    workerUrl?: string;
    /**
     * worker 文件名（如 'deconstruction-worker.js'）。
     * 磁盘脚本跨源不可用时，WorkerManager 用它取内联 Blob 兜底。
     */
    workerFile?: string;
    useWorker?: boolean;
}

interface CancelablePromise<T> extends Promise<T> {
    cancel: () => void;
}

/**
 * DeconstructionWorkerManager 类。
 */
export class DeconstructionWorkerManager {
    private workerManager: WorkerManager | null = null;
    private options: Required<Omit<DeconstructionWorkerManagerOptions, 'workerUrl' | 'workerFile'>> & {
        workerUrl?: string;
        workerFile?: string;
    };

    private styleDeconstructor: StyleDeconstructor | null = null;
    private rhythmDeconstructor: RhythmDeconstructor | null = null;
    private techniqueDeconstructor: TechniqueDeconstructor | null = null;
    private structureDeconstructor: StructureDeconstructor | null = null;
    private characterDeconstructor: CharacterDeconstructor | null = null;
    private foreshadowDeconstructor: ForeshadowDeconstructor | null = null;
    private commercialDeconstructor: CommercialDeconstructor | null = null;
    private readabilityDeconstructor: ReadabilityDeconstructor | null = null;

    private vectorEnhancer: VectorEnhancer | null = null;
    private llmEnhancer: LLMEnhancer | null = null;
    private useWorkerMode: boolean = false;
    private destroyed: boolean = false;
    private enhancementBypassLogged = false;
    /**
     * 分块统计阶段计数（AR77 缺陷 156）。
     *
     * 分块路径（`SchedulerSegmentIntegration.analyzeWithSegments`）在循环期间
     * 自增；此期间即使注入了 `llmEnhancer` 也让任务走 Worker，因为
     * **分块执行的是纯统计**，LLM 增强由调用方在 combine 之后单独做。
     *
     * 用计数器而非布尔：并发维度可能重叠进入/退出，布尔会互相覆盖。
     */
    private segmentStatsPhaseDepth = 0;

    /**
     * 当前任务的题材 id（AR77 缺陷 354）。
     *
     * 调度器在识别题材后调用 setCurrentGenreId；主线程拆解器直接 setGenreId，
     * Worker 任务载荷里随 `genreId`，worker 端再 setGenreId 到自己的实例。
     */
    private currentGenreId?: string;

    constructor(
        vectorEnhancer?: VectorEnhancer,
        options?: DeconstructionWorkerManagerOptions
    ) {
        this.options = {
            maxWorkers: options?.maxWorkers ?? 2,
            useWorker: options?.useWorker ?? true,
            workerUrl: options?.workerUrl,
            workerFile: options?.workerFile,
        };

        this.vectorEnhancer = vectorEnhancer || null;
        this.initMainThreadDeconstructors();
        this.initWorkerManager();
    }

    private initMainThreadDeconstructors(): void {
        this.styleDeconstructor = new StyleDeconstructor(this.vectorEnhancer || undefined);
        this.rhythmDeconstructor = new RhythmDeconstructor(this.vectorEnhancer || undefined);
        this.techniqueDeconstructor = new TechniqueDeconstructor(this.vectorEnhancer || undefined);
        this.structureDeconstructor = new StructureDeconstructor(this.vectorEnhancer || undefined);
        this.characterDeconstructor = new CharacterDeconstructor(this.vectorEnhancer || undefined);
        this.foreshadowDeconstructor = new ForeshadowDeconstructor(this.vectorEnhancer || undefined);
        this.commercialDeconstructor = new CommercialDeconstructor(this.vectorEnhancer || undefined);
        this.readabilityDeconstructor = new ReadabilityDeconstructor(this.vectorEnhancer || undefined);
        if (this.llmEnhancer) {
            this.styleDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.rhythmDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.characterDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.techniqueDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.foreshadowDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.commercialDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.structureDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.readabilityDeconstructor.setLLMEnhancer(this.llmEnhancer);
        }
        // 2027-01-01 审计 P2：重建实例后把 currentGenreId 重新注入（旧实现丢失题材）。
        if (this.currentGenreId) {
            this.setCurrentGenreId(this.currentGenreId);
        }
    }

    private initWorkerManager(): void {
        if (!this.options.useWorker) {
            log.info('Worker 模式未启用，使用主线程模式');
            this.useWorkerMode = false;
            return;
        }

        // 有内联源码时 workerUrl 可以为空：WorkerManager 会自己解压内联 Blob。
        if (!this.options.workerUrl && !this.options.workerFile) {
            log.warn('未解析到 Worker 资源路径，使用主线程模式');
            notifyWorkerUnavailable('未找到拆解 Worker 资源（workers/deconstruction-worker.js）');
            this.useWorkerMode = false;
            return;
        }

        try {
            this.workerManager = new WorkerManager({
                maxWorkers: this.options.maxWorkers,
                fallbackToMain: true,
                workerUrl: this.options.workerUrl,
                workerFile: this.options.workerFile,
            });

            this.registerFallbackHandlers();
            this.useWorkerMode = this.workerManager.isWorkerAvailable();

            if (this.useWorkerMode) {
                log.info('Worker 模式初始化成功');
            } else {
                log.warn('Worker 不可用，自动降级到主线程模式');
                notifyWorkerUnavailable('拆解 Worker 不可用');
            }
        } catch (e) {
            log.warn('WorkerManager 初始化失败，降级到主线程模式:', e);
            notifyWorkerUnavailable(
                `拆解 Worker 初始化失败：${e instanceof Error ? e.message : String(e)}`
            );
            this.useWorkerMode = false;
            this.workerManager = null;
        }
    }

    private registerFallbackHandlers(): void {
        if (!this.workerManager) return;

        this.workerManager.registerFallbackHandler('deconstruct:style', (input, onProgress) => {
            return this.executeWithProgress(
                () => this.styleDeconstructor!.analyze(input.text),
                onProgress,
                '风格分析'
            );
        });

        this.workerManager.registerFallbackHandler('deconstruct:style:vector', (input, onProgress) => {
            return this.executeWithProgress(
                () => this.styleDeconstructor!.analyzeWithVector(input.text),
                onProgress,
                '风格分析（向量增强）'
            );
        });

        this.workerManager.registerFallbackHandler('deconstruct:rhythm', (input, onProgress) => {
            return this.executeWithProgress(
                () => this.rhythmDeconstructor!.analyze(input.text),
                onProgress,
                '节奏分析'
            );
        });

        this.workerManager.registerFallbackHandler('deconstruct:rhythm:vector', (input, onProgress) => {
            return this.executeWithProgress(
                () => this.rhythmDeconstructor!.analyzeWithVector(input.text),
                onProgress,
                '节奏分析（向量增强）'
            );
        });

        this.workerManager.registerFallbackHandler('deconstruct:technique', (input, onProgress) => {
            return this.executeWithProgress(
                () => this.techniqueDeconstructor!.analyze(input.text),
                onProgress,
                '写作技巧分析'
            );
        });

        this.workerManager.registerFallbackHandler('deconstruct:technique:vector', (input, onProgress) => {
            return this.executeWithProgress(
                () => this.techniqueDeconstructor!.analyzeWithVector(input.text),
                onProgress,
                '写作技巧分析（向量增强）'
            );
        });

        this.workerManager.registerFallbackHandler('deconstruct:structure', (input, onProgress) => {
            return this.executeWithProgress(
                () => this.structureDeconstructor!.analyze(input.text),
                onProgress,
                '结构拆解'
            );
        });

        this.workerManager.registerFallbackHandler('deconstruct:structure:vector', (input, onProgress) => {
            return this.executeWithProgress(
                () => this.structureDeconstructor!.analyzeWithVector(input.text),
                onProgress,
                '结构拆解（向量增强）'
            );
        });

        this.workerManager.registerFallbackHandler('deconstruct:character', (input, onProgress) => {
            return this.executeWithProgress(
                () => this.characterDeconstructor!.analyze(input.text),
                onProgress,
                '人设提取'
            );
        });

        this.workerManager.registerFallbackHandler('deconstruct:character:vector', (input, onProgress) => {
            return this.executeWithProgress(
                () => this.characterDeconstructor!.analyzeWithVector(input.text),
                onProgress,
                '人设提取（向量增强）'
            );
        });

        this.workerManager.registerFallbackHandler('deconstruct:foreshadow', (input, onProgress) => {
            return this.executeWithProgress(
                () => this.foreshadowDeconstructor!.analyze(input.text),
                onProgress,
                '伏笔梳理'
            );
        });

        this.workerManager.registerFallbackHandler('deconstruct:foreshadow:vector', (input, onProgress) => {
            return this.executeWithProgress(
                () => this.foreshadowDeconstructor!.analyzeWithVector(input.text),
                onProgress,
                '伏笔梳理（向量增强）'
            );
        });

        this.workerManager.registerFallbackHandler('deconstruct:commercial', (input, onProgress) => {
            return this.executeWithProgress(
                () => this.commercialDeconstructor!.analyze(input.text),
                onProgress,
                '商业价值分析'
            );
        });

        this.workerManager.registerFallbackHandler('deconstruct:commercial:vector', (input, onProgress) => {
            return this.executeWithProgress(
                () => this.commercialDeconstructor!.analyzeWithVector(input.text),
                onProgress,
                '商业价值分析（向量增强）'
            );
        });

        this.workerManager.registerFallbackHandler('deconstruct:readability', (input, onProgress) => {
            return this.executeWithProgress(
                () => this.readabilityDeconstructor!.analyze(input.text),
                onProgress,
                '可读性分析'
            );
        });

        this.workerManager.registerFallbackHandler('deconstruct:readability:vector', (input, onProgress) => {
            return this.executeWithProgress(
                () => this.readabilityDeconstructor!.analyzeWithVector(input.text),
                onProgress,
                '可读性分析（向量增强）'
            );
        });
    }

    private async executeWithProgress<T>(
        fn: () => T | Promise<T>,
        onProgress?: (progress: number, message?: string) => void,
        taskName: string = '任务'
    ): Promise<T> {
        onProgress?.(0, `开始${taskName}...`);
        const result = await fn();
        onProgress?.(100, `${taskName}完成`);
        return result;
    }

    /**
     * 进入分块统计阶段（AR77 缺陷 156）。
     *
     * 此阶段内的维度任务即使开启了 LLM 增强也走 Worker：
     * 分块执行的是纯统计，LLM 增强由调用方在 combine 之后做。
     * 必须与 `endSegmentStatsPhase()` 成对调用（建议 try/finally）。
     */
    beginSegmentStatsPhase(): void {
        this.segmentStatsPhaseDepth += 1;
        if (this.segmentStatsPhaseDepth === 1) {
            // 分块统计已接管重活：之前那条「LLM 增强→改主线程」的提示不再成立，
            // 下次若真的退回主线程（如向量维度）需要重新提示。
            this.enhancementBypassLogged = false;
        }
    }

    /**
     * 退出分块统计阶段（AR77 缺陷 156）。
     */
    endSegmentStatsPhase(): void {
        this.segmentStatsPhaseDepth = Math.max(0, this.segmentStatsPhaseDepth - 1);
    }

    /**
     * 当前是否处于分块统计阶段。
     * @returns 布尔值
     */
    isInSegmentStatsPhase(): boolean {
        return this.segmentStatsPhaseDepth > 0;
    }

    /**
     * 取「合并后向量增强」入口（AR77 缺陷 156）。
     *
     * 分块路径把逐块纯统计交给 Worker 之后，向量增强只在 combine 之后做一次。
     * 本方法返回该维度的 `enhanceWithVector` 闭包；没有向量逻辑的维度返回 null。
     *
     * 返回的闭包接收 `(combinedResult, sampleText, fullText?)`。
     *
     * **第三个参数是缺陷 162 的关键**：foreshadow 维度用
     * `firstAppearance.paragraphIndex` 去段落数组里取「埋设段落」，索引是
     * 统计阶段在**全文**上算的。若只传抽样文本、让它自己切分，段数不足
     * 会导致索引错位、向量算在无关段落上。所以分块路径必须把全文段落传进来。
     *
     * @param dimension - 维度名
     * @returns 增强闭包；该维度无向量逻辑时 null
     */
    getVectorEnhancer<T = unknown>(
        dimension: DeconstructDimension,
    ): ((result: T, sampleText: string, fullText?: string) => Promise<T>) | null {
        const wrap = <R>(fn: (result: R, text: string, fullText?: string) => Promise<R>) =>
            async (result: T, sampleText: string, fullText?: string): Promise<T> => {
                return fn(result as unknown as R, sampleText, fullText) as unknown as Promise<T>;
            };

        switch (dimension) {
            case 'style':
                return this.styleDeconstructor ? wrap(this.styleDeconstructor.enhanceWithVector.bind(this.styleDeconstructor)) : null;
            case 'rhythm':
                return this.rhythmDeconstructor ? wrap(this.rhythmDeconstructor.enhanceWithVector.bind(this.rhythmDeconstructor)) : null;
            case 'technique':
                return this.techniqueDeconstructor ? wrap(this.techniqueDeconstructor.enhanceWithVector.bind(this.techniqueDeconstructor)) : null;
            case 'structure':
                return this.structureDeconstructor ? wrap(this.structureDeconstructor.enhanceWithVector.bind(this.structureDeconstructor)) : null;
            case 'character':
                return this.characterDeconstructor ? wrap(this.characterDeconstructor.enhanceWithVector.bind(this.characterDeconstructor)) : null;
            case 'foreshadow':
                return this.foreshadowDeconstructor ? wrap(this.foreshadowDeconstructor.enhanceWithVector.bind(this.foreshadowDeconstructor)) : null;
            default:
                // commercial / readability 没有向量增强逻辑
                return null;
        }
    }

    /**
     * Worker 是否可用（不可用走主线程）。
     * @returns 布尔值
     */
    isWorkerAvailable(): boolean {
        // LLM 增强会强制主线程；向量任务在 executeTask 内部按 taskType 单独绕过 Worker。
        return !this.llmEnhancer && this.useWorkerMode && this.workerManager?.isWorkerAvailable() === true;
    }

    /**
     * 取主线程角色拆解器（AR77 缺陷 285）。
     *
     * 分块路径在 `verifyCombinedCharacters` 过滤/归并角色后，必须重算
     * `networkStats` / `networkCentrality` / `relationDetails` / `voiceFingerprint`
     * 等派生字段——这些字段在 combine 时用的是「最后一个分块」的旧值
     *（`...results[last]`），过滤后不重算就会把已删角色带进报告。
     *
     * @returns 主线程角色拆解器；未初始化时为 null
     */
    getCharacterDeconstructor(): CharacterDeconstructor | null {
        return this.characterDeconstructor;
    }

    /**
     * 注入向量增强器。
     *
     * @param vectorEnhancer - 参数
     */
    setVectorEnhancer(vectorEnhancer?: VectorEnhancer): void {
        this.vectorEnhancer = vectorEnhancer || null;
        this.styleDeconstructor = new StyleDeconstructor(this.vectorEnhancer || undefined);
        this.rhythmDeconstructor = new RhythmDeconstructor(this.vectorEnhancer || undefined);
        this.techniqueDeconstructor = new TechniqueDeconstructor(this.vectorEnhancer || undefined);
        this.structureDeconstructor = new StructureDeconstructor(this.vectorEnhancer || undefined);
        this.characterDeconstructor = new CharacterDeconstructor(this.vectorEnhancer || undefined);
        this.foreshadowDeconstructor = new ForeshadowDeconstructor(this.vectorEnhancer || undefined);
        this.commercialDeconstructor = new CommercialDeconstructor(this.vectorEnhancer || undefined);
        this.readabilityDeconstructor = new ReadabilityDeconstructor(this.vectorEnhancer || undefined);
        if (this.llmEnhancer) {
            this.styleDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.rhythmDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.characterDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.techniqueDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.foreshadowDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.commercialDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.structureDeconstructor.setLLMEnhancer(this.llmEnhancer);
            this.readabilityDeconstructor.setLLMEnhancer(this.llmEnhancer);
        }
    }

    /**
     * 注入 LLM 增强器。
     *
     * @param llmEnhancer - LLM 增强器
     */
    setLlmEnhancer(llmEnhancer: LLMEnhancer | null): void {
        this.llmEnhancer = llmEnhancer;
        const optional = llmEnhancer ?? undefined;
        this.styleDeconstructor?.setLLMEnhancer(optional);
        this.rhythmDeconstructor?.setLLMEnhancer(optional);
        this.characterDeconstructor?.setLLMEnhancer(optional);
        this.techniqueDeconstructor?.setLLMEnhancer(optional);
        this.foreshadowDeconstructor?.setLLMEnhancer(optional);
        this.structureDeconstructor?.setLLMEnhancer(optional);
        this.readabilityDeconstructor?.setLLMEnhancer(optional);
        this.commercialDeconstructor?.setLLMEnhancer(optional);
    }

    /**
     * 设置当前任务题材 id（AR77 缺陷 354）。
     *
     * 主线程拆解器直接 setGenreId；Worker 载荷在 executeTask 里随 `genreId` 下发。
     *
     * @param genreId - 题材 id（可为检测器/知识库风格）
     */
    setCurrentGenreId(genreId?: string): void {
        this.currentGenreId = genreId;
        const targets: Array<{ setGenreId?: (id: string) => void }> = [
            this.characterDeconstructor as unknown as { setGenreId?: (id: string) => void },
            this.foreshadowDeconstructor as unknown as { setGenreId?: (id: string) => void },
            this.techniqueDeconstructor as unknown as { setGenreId?: (id: string) => void },
        ];
        for (const t of targets) {
            try { if (t && typeof t.setGenreId === 'function' && genreId) t.setGenreId(genreId); } catch { /* silent-ok: 题材注入失败不阻断拆解 */ }
        }
    }

    /**
     * 拆解文风（Worker/主线程）。
     *
     * @param text - 文本内容
     * @param onProgress - 参数
     * @param signal - 中止信号（可选）
     * @returns 分析结果
     */
    analyzeStyle(
        text: string,
        onProgress?: (progress: number, message?: string) => void,
        signal?: AbortSignal,
    ): CancelablePromise<StyleAnalysisResult> {
        return this.executeTask('deconstruct:style', text, onProgress, signal);
    }

    /**
     * 带向量增强的文风拆解。
     *
     * @param text - 文本内容
     * @param onProgress - 参数
     * @param signal - 中止信号（可选）
     * @returns 分析结果
     */
    analyzeStyleWithVector(
        text: string,
        onProgress?: (progress: number, message?: string) => void,
        signal?: AbortSignal,
    ): CancelablePromise<StyleAnalysisResult> {
        return this.executeTask('deconstruct:style:vector', text, onProgress, signal);
    }

    /**
     * 拆解节奏。
     *
     * @param text - 文本内容
     * @param onProgress - 参数
     * @param signal - 中止信号（可选）
     * @returns 分析结果
     */
    analyzeRhythm(
        text: string,
        onProgress?: (progress: number, message?: string) => void,
        signal?: AbortSignal,
    ): CancelablePromise<RhythmAnalysisResult> {
        return this.executeTask('deconstruct:rhythm', text, onProgress, signal);
    }

    /**
     * 带向量增强的节奏拆解。
     *
     * @param text - 文本内容
     * @param onProgress - 参数
     * @param signal - 中止信号（可选）
     * @returns 分析结果
     */
    analyzeRhythmWithVector(
        text: string,
        onProgress?: (progress: number, message?: string) => void,
        signal?: AbortSignal,
    ): CancelablePromise<RhythmAnalysisResult> {
        return this.executeTask('deconstruct:rhythm:vector', text, onProgress, signal);
    }

    /**
     * 拆解技法。
     *
     * @param text - 文本内容
     * @param onProgress - 参数
     * @returns 分析结果
     */
    analyzeTechnique(
        text: string,
        onProgress?: (progress: number, message?: string) => void
    ): CancelablePromise<TechniqueAnalysisResult> {
        return this.executeTask('deconstruct:technique', text, onProgress);
    }

    /**
     * 带向量增强的技法拆解。
     *
     * @param text - 文本内容
     * @param onProgress - 参数
     * @returns 分析结果
     */
    analyzeTechniqueWithVector(
        text: string,
        onProgress?: (progress: number, message?: string) => void
    ): CancelablePromise<TechniqueAnalysisResult> {
        return this.executeTask('deconstruct:technique:vector', text, onProgress);
    }

    /**
     * 拆解结构。
     *
     * @param text - 文本内容
     * @param onProgress - 参数
     * @returns 分析结果
     */
    analyzeStructure(
        text: string,
        onProgress?: (progress: number, message?: string) => void
    ): CancelablePromise<StructureAnalysisResult> {
        return this.executeTask('deconstruct:structure', text, onProgress);
    }

    /**
     * 带向量增强的结构拆解。
     *
     * @param text - 文本内容
     * @param onProgress - 参数
     * @returns 分析结果
     */
    analyzeStructureWithVector(
        text: string,
        onProgress?: (progress: number, message?: string) => void
    ): CancelablePromise<StructureAnalysisResult> {
        return this.executeTask('deconstruct:structure:vector', text, onProgress);
    }

    /**
     * 拆解人物。
     *
     * @param text - 文本内容
     * @param onProgress - 参数
     * @param signal - 中止信号（可选）
     * @returns 分析结果
     */
    analyzeCharacter(
        text: string,
        onProgress?: (progress: number, message?: string) => void,
        signal?: AbortSignal,
    ): CancelablePromise<CharacterAnalysisResult> {
        return this.executeTask('deconstruct:character', text, onProgress, signal);
    }

    /**
     * 带向量增强的人物拆解。
     *
     * @param text - 文本内容
     * @param onProgress - 参数
     * @param signal - 中止信号（可选）
     * @returns 分析结果
     */
    analyzeCharacterWithVector(
        text: string,
        onProgress?: (progress: number, message?: string) => void,
        signal?: AbortSignal,
    ): CancelablePromise<CharacterAnalysisResult> {
        return this.executeTask('deconstruct:character:vector', text, onProgress, signal);
    }

    /**
     * 拆解伏笔。
     *
     * @param text - 文本内容
     * @param onProgress - 参数
     * @param signal - 中止信号（可选）
     * @returns 分析结果
     */
    analyzeForeshadow(
        text: string,
        onProgress?: (progress: number, message?: string) => void,
        signal?: AbortSignal,
    ): CancelablePromise<ForeshadowAnalysisResult> {
        return this.executeTask('deconstruct:foreshadow', text, onProgress, signal);
    }

    /**
     * 带向量增强的伏笔拆解。
     *
     * @param text - 文本内容
     * @param onProgress - 参数
     * @param signal - 中止信号（可选）
     * @returns 分析结果
     */
    analyzeForeshadowWithVector(
        text: string,
        onProgress?: (progress: number, message?: string) => void,
        signal?: AbortSignal,
    ): CancelablePromise<ForeshadowAnalysisResult> {
        return this.executeTask('deconstruct:foreshadow:vector', text, onProgress, signal);
    }

    /**
     * 商业性拆解。
     *
     * @param text - 文本内容
     * @param onProgress - 参数
     * @returns 分析结果
     */
    analyzeCommercial(
        text: string,
        onProgress?: (progress: number, message?: string) => void
    ): CancelablePromise<CommercialAnalysisResult> {
        return this.executeTask('deconstruct:commercial', text, onProgress);
    }

    /**
     * 带向量增强的商业性拆解。
     *
     * @param text - 文本内容
     * @param onProgress - 参数
     * @returns 分析结果
     */
    analyzeCommercialWithVector(
        text: string,
        onProgress?: (progress: number, message?: string) => void
    ): CancelablePromise<CommercialAnalysisResult> {
        return this.executeTask('deconstruct:commercial:vector', text, onProgress);
    }

    /**
     * 可读性拆解。
     *
     * @param text - 文本内容
     * @param onProgress - 参数
     * @returns 分析结果
     */
    analyzeReadability(
        text: string,
        onProgress?: (progress: number, message?: string) => void
    ): CancelablePromise<ReadabilityAnalysisResult> {
        return this.executeTask('deconstruct:readability', text, onProgress);
    }

    /**
     * 带向量增强的可读性拆解。
     *
     * @param text - 文本内容
     * @param onProgress - 参数
     * @returns 分析结果
     */
    analyzeReadabilityWithVector(
        text: string,
        onProgress?: (progress: number, message?: string) => void
    ): CancelablePromise<ReadabilityAnalysisResult> {
        return this.executeTask('deconstruct:readability:vector', text, onProgress);
    }

    /**
     * 执行维度任务（Worker 优先，必要时降级主线程）。
     *
     * @param taskType - 任务类型
     * @param text - 文本内容
     * @param onProgress - 进度回调
     * @param signal - 中止信号
     * @param options - 执行选项
     * @param options.allowWorkerWhenLlm
     *   AR77 缺陷 156：分块统计路径传 `true` —— Worker 执行的本来就是纯统计
     *   （Worker bundle 没有 llmEnhancer），LLM 增强由主线程在 combine 之后做。
     *   旧实现只要 `llmEnhancer` 非空就把**全部维度**赶回主线程，
     *   导致 517 万字 technique 维度 101 块纯统计在主线程硬跑 77 分钟。
     */
    private executeTask<T>(
        taskType: string,
        text: string,
        onProgress?: (progress: number, message?: string) => void,
        signal?: AbortSignal,
        options?: { allowWorkerWhenLlm?: boolean },
    ): CancelablePromise<T> {
        if (this.destroyed) {
            const promise = Promise.reject(new Error('DeconstructionWorkerManager has been destroyed')) as CancelablePromise<T>;
            promise.cancel = () => {};
            return promise;
        }

        // Worker 是独立 bundle：vectorEnhancer / LLMEnhancer 无法随主线程实例进入。
        // - 向量任务（*:vector）需要主线程的 VectorEnhancer
        // - 启用 LLM 增强时，**分块统计路径**仍可走 Worker（缺陷 156）
        //
        // 缺陷 156 修复：旧实现是 `Boolean(this.llmEnhancer) || ...`，只要 LLM 开着
        // 就把全部 8 维赶回主线程。但 Worker bundle 里根本没有 llmEnhancer，
        // `deconstruct:*` 一直是纯统计；LLM 增强实际发生在主线程的
        // `SchedulerSegmentIntegration.enhanceWithLLMIfNeeded`（combine 之后）。
        // 所以分块阶段完全可以让 Worker 做重活。
        const vectorNeedsMain = taskType.endsWith(':vector') && Boolean(this.vectorEnhancer);
        const inSegmentStats = this.segmentStatsPhaseDepth > 0 || options?.allowWorkerWhenLlm === true;
        const llmNeedsMain = Boolean(this.llmEnhancer) && !inSegmentStats;
        const needsEnhancement = llmNeedsMain || vectorNeedsMain;
        if (needsEnhancement && this.useWorkerMode && !this.enhancementBypassLogged) {
            this.enhancementBypassLogged = true;
            const why = vectorNeedsMain ? '向量增强' : 'LLM 增强';
            log.info(`[DeconstructionWorkerManager] ${why}已启用，Worker 降级为主线程执行以保留增强结果`);
            // 2026-11-25：改为用户可见提示。此前只 log.info，用户不知道已降级，
            // 大文件（数十万字）拆解时界面卡死却找不到原因。
            notifyWorkerUnavailable(
                `已启用${why}：拆解改在主线程执行，长文本可能卡顿。`
                + `如需流畅处理大文件，可关闭${why}，或减少拆解维度。`,
            );
        }

        if (this.useWorkerMode && this.workerManager && !needsEnhancement) {
            // R2: Worker 是独立 bundle，主线程设置的扩充词无法自动抵达，
            // 因此随任务载荷下发（空数组时不带该字段，载荷与改造前一致）。
            const extraAiWords = AntiAIDetector.getExtraHighFreqWords();
            // AR77 缺陷 354：Worker 是独立模块实例，题材 id 同样随载荷下发。
            const payload: { text: string; antiAiWords?: string[]; genreId?: string } = { text };
            if (extraAiWords.length > 0) payload.antiAiWords = extraAiWords;
            if (this.currentGenreId) payload.genreId = this.currentGenreId;
            return this.workerManager.executeTask<typeof payload, T>(
                taskType,
                payload,
                onProgress
            );
        }

        return this.executeMainThreadTask<T>(taskType, text, onProgress, signal);
    }

    private executeMainThreadTask<T>(
        taskType: string,
        text: string,
        onProgress?: (progress: number, message?: string) => void,
        signal?: AbortSignal,
    ): CancelablePromise<T> {
        let cancelled = false;

        const promise = (async (): Promise<T> => {
            try {
                const taskMap: Record<string, () => unknown> = {
                    'deconstruct:style': () => this.styleDeconstructor!.analyze(text, undefined, signal),
                    'deconstruct:style:vector': () => this.styleDeconstructor!.analyzeWithVector(text, undefined, signal),
                    'deconstruct:rhythm': () => this.rhythmDeconstructor!.analyze(text, signal),
                    'deconstruct:rhythm:vector': () => this.rhythmDeconstructor!.analyzeWithVector(text, signal),
                    'deconstruct:technique': () => this.techniqueDeconstructor!.analyze(text),
                    'deconstruct:technique:vector': () => this.techniqueDeconstructor!.analyzeWithVector(text),
                    'deconstruct:structure': () => this.structureDeconstructor!.analyze(text),
                    'deconstruct:structure:vector': () => this.structureDeconstructor!.analyzeWithVector(text),
                    'deconstruct:character': () => this.characterDeconstructor!.analyze(text, signal),
                    'deconstruct:character:vector': () => this.characterDeconstructor!.analyzeWithVector(text, signal),
                    'deconstruct:foreshadow': () => this.foreshadowDeconstructor!.analyze(text, signal),
                    'deconstruct:foreshadow:vector': () => this.foreshadowDeconstructor!.analyzeWithVector(text, signal),
                    'deconstruct:commercial': () => this.commercialDeconstructor!.analyze(text),
                    'deconstruct:commercial:vector': () => this.commercialDeconstructor!.analyzeWithVector(text),
                    'deconstruct:readability': () => this.readabilityDeconstructor!.analyze(text),
                    'deconstruct:readability:vector': () => this.readabilityDeconstructor!.analyzeWithVector(text),
                };

                const fn = taskMap[taskType];
                if (!fn) {
                    throw new Error(`Unknown task type: ${taskType}`);
                }

                if (cancelled) {
                    throw new Error('Task cancelled');
                }

                onProgress?.(0, '⚠️ 主线程模式 — 开始分析...');

                const result = await fn();

                if (cancelled) {
                    throw new Error('Task cancelled');
                }

                onProgress?.(100, '分析完成');
                return result as T;
            } catch (error) {
                throw error instanceof Error ? error : new Error(String(error));
            }
        })() as CancelablePromise<T>;

        promise.cancel = () => {
            cancelled = true;
        };

        return promise;
    }

    /**
     * 取消全部在跑任务。
     */
    cancelAll(): void {
        if (this.workerManager) {
            this.workerManager.cancelAll();
        }
    }

    /**
     * 销毁 Worker 池。
     */
    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;

        this.cancelAll();

        if (this.workerManager) {
            this.workerManager.destroy();
            this.workerManager = null;
        }

        this.styleDeconstructor = null;
        this.rhythmDeconstructor = null;
        this.techniqueDeconstructor = null;
        this.structureDeconstructor = null;
        this.characterDeconstructor = null;
        this.foreshadowDeconstructor = null;
        this.commercialDeconstructor = null;
        this.readabilityDeconstructor = null;
        this.vectorEnhancer = null;

        log.info('DeconstructionWorkerManager 已销毁');
    }

}
