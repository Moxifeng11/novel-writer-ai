/**
 * scheduler-segment-integration.ts — Scheduler 分段能力集成层
 *
 * 功能：在不修改现有 DeconstructionScheduler 内部逻辑的前提下，
 *       暴露"分段拆解"能力给上层调用者（如 batch UI、批量脚本）。
 *
 * 集成方式：
 * - 接受一个 scheduler 实例 + 各维度拆解器
 * - 对每个维度提供 analyzeWithSegments 方法
 * - 短文本直通原 scheduler（零开销）
 * - 长文本用 SegmentAwareBreakdown 分段 + 原拆解器逐段处理
 * - 流水线并行：统计分析和向量增强并行执行
 *
 * 适用范围：
 * - UI 上"批量大书拆解"按钮
 * - API 层面"按段拆解"调用
 * - P1 的"增量输出"基于此实现
 */

import { SegmentAwareBreakdown, SegmentBreakdownResult } from './segment-aware-breakdown';
import { countCjkAndWords } from '@/shared/word-count';
import { TextSegment } from './text-segmenter';
import { IncrementalResultAggregator, PartialResult, type AnalysisResult } from './incremental-result-aggregator';
import type { DeconstructionWorkerManager, DeconstructDimension } from './deconstruction-worker-manager';
import type { LLMEnhancer } from './llm-enhancer';
import type { StructureAnalysisResult } from './deconstructors/structure-deconstructor';
import type { ReadabilityAnalysisResult } from './deconstructors/readability-deconstructor';
import type { LLMEnhanceDimension } from './llm-prompts';
import type { CharacterCandidate } from './types/analysis-suggestion';
import { CharacterDeconstructor, LLM_VERIFY_MIN_CONFIDENCE } from './deconstructors/character-deconstructor';
import { admitVerdict } from '@/shared/verdict-signals';
import { reviewStructureOrderWithLLM } from './deconstructors/structure-deconstructor';
import { reviewShowTellWithLLM } from './deconstructors/readability-deconstructor';
import { createLogger } from '@/shared/logger';
import { blankChapterTitleLines } from '@/shared/text-utils';
import { extractCandidateEvidence } from '@/shared/character-evidence';
import { buildAliasMergePlan } from '@/shared/alias-merge';

/**
 * 调度器分段选项列表结构定义。
 */
export interface SchedulerSegmentOptions {
    maxDirectWords?: number;
    maxSegmentWords?: number;
    useVector?: boolean;
    llmEnhancer?: LLMEnhancer;
    llmEnabled?: boolean;
    onSegmentProgress?: (dimension: DeconstructDimension, segmentIndex: number, totalSegments: number, segmentProgress: number) => void;
    onOverallProgress?: (dimension: DeconstructDimension, progress: number, message: string) => void;
    /**
     * LLM 增强阶段的进度回调（AR77 缺陷 160）。
     *
     * combine 之后的增强此前完全静默：517 万字书卡在这里 77 分钟，
     * 界面停在分块进度最后一条不动。这里至少告知「正在做 LLM 增强」。
     */
    onEnhanceProgress?: (dimension: DeconstructDimension, message: string) => void;
    onPartialResult?: (result: PartialResult) => void;
}

const log = createLogger('SchedulerSegmentIntegration');

/**
 * SchedulerSegmentIntegration 类。
 */
export class SchedulerSegmentIntegration {
    private workerManager: DeconstructionWorkerManager;
    private breakdown: SegmentAwareBreakdown;

    constructor(workerManager: DeconstructionWorkerManager) {
        this.workerManager = workerManager;
        this.breakdown = new SegmentAwareBreakdown();
    }

    /**
     * analyzeWithSegments 方法。
     * @param dimension - 参数值
     * @param text - 文本内容
     * @param signal - 取消信号
     * @param options - 配置项
      * @returns SegmentBreakdownResult<T> 实例
     */
    async analyzeWithSegments<T>(
        dimension: DeconstructDimension,
        text: string,
        signal: AbortSignal,
        options: SchedulerSegmentOptions = {}
    ): Promise<SegmentBreakdownResult<T>> {
        const useVector = options.useVector ?? true;

        const aggregator = new IncrementalResultAggregator();
        if (options.onPartialResult) {
            aggregator.onPartialResult(options.onPartialResult);
        }

        const useSegmented = this.shouldSegment(text, options);

        if (!useSegmented) {
            if (signal.aborted) {
                throw new Error('任务已取消');
            }
            const segment: TextSegment = {
                index: 0,
                text,
                startOffset: 0,
                endOffset: text.length,
                wordCount: countCjkAndWords(text),
            };

            let result: T;
            if (useVector) {
                result = await this.processSingleSegmentPipeline<T>(dimension, segment, options, aggregator);
            } else {
                const handler = this.getDimensionHandler<T>(dimension, false);
                if (!handler) {
                    throw new Error(`不支持的维度: ${dimension}`);
                }
                result = await handler(segment, (p) => {
                    options.onOverallProgress?.(dimension, p, `${dimension} 处理中...`);
                });
                aggregator.addSegmentResult(dimension, result as unknown as AnalysisResult, 0, 1);
            }

            result = await this.enhanceWithLLMIfNeeded(dimension, sampleTextForLLM(text), result, options, signal);

            return {
                segments: [result],
                combinedResult: result,
                totalSegments: 1,
            };
        }

        const breakdown = new SegmentAwareBreakdown({
            maxDirectWords: options.maxDirectWords ?? 300000,
            maxSegmentWords: options.maxSegmentWords ?? 50000,
            onSegmentProgress: (segIdx, totalSegs, segProg) => {
                options.onSegmentProgress?.(dimension, segIdx, totalSegs, segProg);
            },
        });

        const totalSegs = breakdown.estimateSegments(text);

        if (useVector) {
            // AR77 缺陷 156：分块阶段只做**纯统计**（走 Worker，不阻塞 UI），
            // 向量增强改为 combine 之后**做一次**。
            //
            // 旧实现每块都调 `processSingleSegmentPipeline` → `analyzeWithVector`，
            // 即「每块统计 + 每块向量」。517 万字 = 101 块 × 每块数十条示例
            // → 数千次 embedding 请求串行等待，实测卡在 technique 维度 77 分钟。
            //
            // 现在：块级纯统计（Worker）+ 合并结果单次向量增强（请求量从
            // 块数×示例数 降到 合并后示例数）。
            const plainHandler = this.getDimensionHandler<T>(dimension, false);
            if (!plainHandler) {
                throw new Error(`不支持的维度: ${dimension}`);
            }
            // 可选能力：测试替身/旧实现可能没有 getVectorEnhancer，
            // 缺失时跳过向量增强（等价于向量不可用，统计结果仍然正确）。
            const vectorEnhancer = this.workerManager.getVectorEnhancer?.<T>(dimension) ?? null;

            let combined: T;
            let vectorResult: SegmentBreakdownResult<T> | undefined;
            const beginPhase = this.workerManager.beginSegmentStatsPhase?.bind(this.workerManager);
            const endPhase = this.workerManager.endSegmentStatsPhase?.bind(this.workerManager);
            beginPhase?.();
            try {
                vectorResult = await breakdown.run<T>(
                    text,
                    async (segment) => {
                        const result = await plainHandler(segment, (segProg) => {
                            const overall = ((segment.index * 100 + segProg) / Math.max(1, totalSegs));
                            options.onOverallProgress?.(
                                dimension,
                                overall * 0.7,
                                `${dimension} 统计第 ${segment.index + 1} 段处理中...`,
                            );
                        });
                        aggregator.addSegmentResult(dimension, result as unknown as AnalysisResult, segment.index, totalSegs);
                        return result;
                    },
                    async (results) => {
                        // AR77 缺陷 164：每块的 qcchSegments / rhythmUnits 位置是
                        // **块内局部比例**（0-1），聚合器 flatMap 拼接后这些值不再是
                        // 全文坐标 —— 实测 74 块 × 4 段 = 296 条，第 1 段的 endPosition
                        // 变成某块的块内值，导致报告显示「起：第1-1574章」。
                        // 这里在 combine 前把每块的位置换算到全文坐标系。
                        this.normalizeSegmentPositions(results as Array<Record<string, unknown>>, results.length);
                        combined = this.combineResults<T>(results, dimension);
                        return combined;
                    },
                    signal,
                );
            } finally {
                endPhase?.();
            }

            // combine 之后：先做 LLM 角色校验（缺陷 167），再做向量增强。
            //
            // AR77 缺陷 167：`character-deconstructor.analyze()` 内部的
            // `verifyCharactersWithLLM` 依赖 `this.llmEnhancer`，但分块统计现在跑在
            // Worker 里（bundle 不含增强器），于是**校验被静默跳过** ——
            // 实测人设报告仍产出「周围/白学宫/万象真/夏王朝」这类伪角色。
            //
            // 校验挪到这里做：combine 后的名单是全局的，只需一次 LLM 调用，
            // 且在主线程（持有 llmEnhancer）。
            let finalResult: T = combined!;
            // AR77 缺陷 289：角色收口（全文碎片归并/全文频次重校）不依赖 LLM，
            // 关闭 LLM 时也必须执行；LLM 人名校验与别名归并仅在有增强器时运行。
            if (dimension === 'character') {
                if (options.llmEnabled && options.llmEnhancer) {
                    options.onEnhanceProgress?.(dimension, `${dimension} 角色名 LLM 校验中...`);
                }
                try {
                    finalResult = await this.verifyCombinedCharacters<T>(
                        finalResult,
                        text,
                        options.llmEnabled && options.llmEnhancer ? options.llmEnhancer : undefined,
                    );
                } catch (e) {
                    log.warn('[SchedulerSegmentIntegration] 合并后角色名 LLM 校验失败，保留统计结果', e);
                }
            }

            // AR77 缺陷 220：叙事顺序 LLM 复核必须在 combine 之后做。
            // 块级统计跑在 Worker（无 LLMEnhancer），analyze() 里的复核会被静默跳过。
            if (dimension === 'structure' && options.llmEnabled && options.llmEnhancer) {
                options.onEnhanceProgress?.(dimension, `${dimension} 叙事顺序 LLM 复核中...`);
                try {
                    finalResult = await this.reviewCombinedStructureOrder<T>(
                        finalResult,
                        text,
                        options.llmEnhancer,
                    );
                } catch (e) {
                    log.warn('[SchedulerSegmentIntegration] 合并后叙事顺序复核失败，保留统计结果', e);
                }
            }

            // AR77 缺陷 223：展示/讲述复核同样必须在 combine 之后做。
            if (dimension === 'readability' && options.llmEnabled && options.llmEnhancer) {
                options.onEnhanceProgress?.(dimension, `${dimension} 展示/讲述 LLM 复核中...`);
                try {
                    finalResult = await this.reviewCombinedShowTell<T>(
                        finalResult,
                        text,
                        options.llmEnhancer,
                    );
                } catch (e) {
                    log.warn('[SchedulerSegmentIntegration] 合并后展示/讲述复核失败，保留统计结果', e);
                }
            }

            // 向量增强只做一次
            if (vectorEnhancer) {
                options.onEnhanceProgress?.(dimension, `${dimension} 向量增强中...`);
                try {
                    // 缺陷 162：foreshadow 用 firstAppearance.paragraphIndex 取段落，
                    // 索引是统计阶段在**全文**上算的。传抽样文本会让它重新切出
                    // 段数不足的数组、索引错位 → 向量算在无关段落上。
                    // 所以这里额外传全文段落（只在需要的维度用得上，其它维度忽略）。
                    //
                    // AR77 缺陷 264：向量增强必须有超时。
                    //
                    // 真实事故（2026-12-14）：任务卡在 95% 超过 15 分钟不结束。
                    // 向量增强对每个角色/每段做 embedding 请求（175 个角色 = 175 次），
                    // 而它**在 verifyCombinedCharacters 之后、enhanceWithLLMIfNeeded 之前**，
                    // 两个有超时的环节都盖不到它。embedding 服务慢或挂住时整条链路阻塞。
                    //
                    // 5 分钟依据：正常 embedding 是轻量 HTTP（bge-m3 单条几十毫秒），
                    // 175 条并发/串行都远低于此；给 5 分钟已是极宽松。
                    const VECTOR_ENHANCE_TIMEOUT_MS = 300_000;
                    let vectorTimeoutHandle: number | undefined;
                    const vectorTimeout = new Promise<never>((_, reject) => {
                        vectorTimeoutHandle = window.setTimeout(
                            () => reject(new Error(`向量增强超时（${VECTOR_ENHANCE_TIMEOUT_MS / 60000} 分钟）`)),
                            VECTOR_ENHANCE_TIMEOUT_MS,
                        );
                    });
                    try {
                        finalResult = await Promise.race([
                            vectorEnhancer(finalResult, sampleTextForLLM(text), text),
                            vectorTimeout,
                        ]);
                    } finally {
                        if (vectorTimeoutHandle !== undefined) window.clearTimeout(vectorTimeoutHandle);
                    }
                } catch (e) {
                    log.warn(`[SchedulerSegmentIntegration] ${dimension} 合并后向量增强失败，使用统计结果`, e);
                }
            }

            const enhanced = await this.enhanceWithLLMIfNeeded(dimension, sampleTextForLLM(text), finalResult, options, signal);
            aggregator.markDimensionComplete(dimension);
            return {
                segments: vectorResult?.segments ?? [],
                combinedResult: enhanced,
                totalSegments: vectorResult?.totalSegments ?? totalSegs,
            };
        }

        const handler = this.getDimensionHandler<T>(dimension, false);
        if (!handler) {
            throw new Error(`不支持的维度: ${dimension}`);
        }

        // AR77 缺陷 156：纯统计分块阶段开启 Worker 模式。
        //
        // 这段循环跑的是逐段**纯统计**（Worker bundle 里本来就没有 llmEnhancer），
        // 而 LLM 增强发生在 combine 之后的 `enhanceWithLLMIfNeeded`（主线程）。
        // 旧实现只要设置了 llmEnhancer 就把整个维度赶回主线程，
        // 517 万字的 technique 维度因此有 101 块纯统计在主线程硬跑 77 分钟。
        //
        // 只包「逐段扫描」：combine 与 LLM 增强仍在主线程（退出阶段后执行）。
        let combined: T;
        let breakdownResult: SegmentBreakdownResult<T> | undefined;
        // 阶段开关是可选能力：测试替身/旧实现可能没有这两个方法，
        // 缺失时退化为原行为（不影响正确性，只是不享受 Worker 加速）。
        const beginPhase = this.workerManager.beginSegmentStatsPhase?.bind(this.workerManager);
        const endPhase = this.workerManager.endSegmentStatsPhase?.bind(this.workerManager);
        beginPhase?.();
        try {
            breakdownResult = await breakdown.run<T>(
                text,
                async (segment) => {
                    const result = await handler(segment, (segProg) => {
                        const overall = ((segment.index * 100 + segProg) / Math.max(1, totalSegs));
                        options.onOverallProgress?.(dimension, overall, `${dimension} 第 ${segment.index + 1} 段处理中...`);
                    });

                    aggregator.addSegmentResult(dimension, result as unknown as AnalysisResult, segment.index, totalSegs);
                    return result;
                },
                async (results) => {
                    // combine 是纯 CPU、无 IO，留在阶段内不阻塞（且能复用结果）。
                    // 缺陷 164：同上，combine 前把块内局部位置换算成全文坐标。
                    this.normalizeSegmentPositions(results as Array<Record<string, unknown>>, results.length);
                    combined = this.combineResults<T>(results, dimension);
                    return combined;
                },
                signal,
            );
        } finally {
            endPhase?.();
        }

        // 阶段外做 LLM 增强：需要主线程的 LLMEnhancer。
        //
        // 缺陷 167：角色维度要先做一次「人名校验」再进通用增强——
        // 分块统计跑在 Worker 里（无 llmEnhancer），`analyze()` 内部那份校验
        // 被静默跳过，实测伪角色（周围/白学宫/万象真/夏王朝）全部落库。
        let beforeEnhance: T = combined!;
        // AR77 缺陷 289：同上方 useVector 路径——纯统计收口不受 LLM 开关门控。
        if (dimension === 'character') {
            if (options.llmEnabled && options.llmEnhancer) {
                options.onEnhanceProgress?.(dimension, `${dimension} 角色名 LLM 校验中...`);
            }
            try {
                beforeEnhance = await this.verifyCombinedCharacters<T>(
                    beforeEnhance,
                    text,
                    options.llmEnabled && options.llmEnhancer ? options.llmEnhancer : undefined,
                );
            } catch (e) {
                log.warn('[SchedulerSegmentIntegration] 合并后角色名 LLM 校验失败，保留统计结果', e);
            }
        }

        if (dimension === 'readability' && options.llmEnabled && options.llmEnhancer) {
            options.onEnhanceProgress?.(dimension, `${dimension} 展示/讲述 LLM 复核中...`);
            try {
                beforeEnhance = await this.reviewCombinedShowTell<T>(
                    beforeEnhance,
                    text,
                    options.llmEnhancer,
                );
            } catch (e) {
                log.warn('[SchedulerSegmentIntegration] 合并后展示/讲述复核失败，保留统计结果', e);
            }
        }

        if (dimension === 'structure' && options.llmEnabled && options.llmEnhancer) {
            options.onEnhanceProgress?.(dimension, `${dimension} 叙事顺序 LLM 复核中...`);
            try {
                beforeEnhance = await this.reviewCombinedStructureOrder<T>(
                    beforeEnhance,
                    text,
                    options.llmEnhancer,
                );
            } catch (e) {
                log.warn('[SchedulerSegmentIntegration] 合并后叙事顺序复核失败，保留统计结果', e);
            }

        }

        const enhanced = await this.enhanceWithLLMIfNeeded(
            dimension,
            sampleTextForLLM(text),
            beforeEnhance,
            options,
            signal,
        );
        aggregator.markDimensionComplete(dimension);
        return {
            segments: breakdownResult?.segments ?? [],
            combinedResult: enhanced,
            totalSegments: breakdownResult?.totalSegments ?? totalSegs,
        };
    }

    private async processSingleSegmentPipeline<T>(
        dimension: DeconstructDimension,
        segment: TextSegment,
        options: SchedulerSegmentOptions,
        aggregator: IncrementalResultAggregator
    ): Promise<T> {
        // analyzeWithVector 内部已经先跑 analyze；旧实现同时跑统计+向量两个 handler，
        // 同一段统计算两遍、LLM 开启时每段调两次。按当前模式只选一个 handler。
        const useVector = options.useVector === true;
        const handler = this.getDimensionHandler<T>(dimension, useVector);
        if (!handler) {
            throw new Error(`不支持的维度: ${dimension}`);
        }

        const result = await handler(segment, (segProg) => {
            options.onOverallProgress?.(
                dimension,
                useVector ? 50 + segProg * 0.5 : segProg * 0.5,
                useVector ? `${dimension} 向量增强中...` : `${dimension} 统计分析中...`,
            );
        });

        aggregator.addSegmentResult(dimension, result as unknown as AnalysisResult, segment.index, 1);
        return result;
    }

    /**
     * 是否应该分段。
     * @param text - 文本内容
     * @param options - 配置项
     * @returns 是否成功
     */
    shouldSegment(text: string, options: SchedulerSegmentOptions = {}): boolean {
        const words = countCjkAndWords(text);
        const threshold = options.maxDirectWords ?? 300000;
        return words > threshold;
    }

    /**
     * estimateSegments 方法。
     * @param text - 文本内容
     * @param options - 配置项
     * @returns 数值结果
     */
    estimateSegments(text: string, options: SchedulerSegmentOptions = {}): number {
        const words = countCjkAndWords(text);
        const threshold = options.maxDirectWords ?? 300000;
        const maxSeg = options.maxSegmentWords ?? 50000;
        if (words <= threshold) return 1;
        return Math.ceil(words / maxSeg);
    }

    private getDimensionHandler<T>(
        dimension: DeconstructDimension,
        useVector: boolean
    ): ((segment: TextSegment, onProgress: (p: number) => void) => Promise<T>) | null {
        const map: Record<DeconstructDimension, (text: string, onProgress?: (p: number, m?: string) => void) => unknown> = {
            style: useVector ? this.workerManager.analyzeStyleWithVector.bind(this.workerManager) : this.workerManager.analyzeStyle.bind(this.workerManager),
            rhythm: useVector ? this.workerManager.analyzeRhythmWithVector.bind(this.workerManager) : this.workerManager.analyzeRhythm.bind(this.workerManager),
            technique: useVector ? this.workerManager.analyzeTechniqueWithVector.bind(this.workerManager) : this.workerManager.analyzeTechnique.bind(this.workerManager),
            structure: useVector ? this.workerManager.analyzeStructureWithVector.bind(this.workerManager) : this.workerManager.analyzeStructure.bind(this.workerManager),
            character: useVector ? this.workerManager.analyzeCharacterWithVector.bind(this.workerManager) : this.workerManager.analyzeCharacter.bind(this.workerManager),
            foreshadow: useVector ? this.workerManager.analyzeForeshadowWithVector.bind(this.workerManager) : this.workerManager.analyzeForeshadow.bind(this.workerManager),
            commercial: useVector ? this.workerManager.analyzeCommercialWithVector.bind(this.workerManager) : this.workerManager.analyzeCommercial.bind(this.workerManager),
            readability: useVector ? this.workerManager.analyzeReadabilityWithVector.bind(this.workerManager) : this.workerManager.analyzeReadability.bind(this.workerManager),
        };

        const fn = map[dimension];
        if (!fn) return null;

        return async (segment, onProgress) => {
            return (await fn(segment.text, onProgress)) as T;
        };
    }

    /**
     * 把分块结果的「块内局部位置」换算成「全文位置」（AR77 缺陷 164）。
     *
     * 每个块的 `qcchSegments` / `rhythmUnits` 里的 `startPosition`/`endPosition`
     * 都是相对**该块**的 0-1 比例。聚合器只做 flatMap 拼接，不会换算，
     * 于是 74 块 × 4 段 = 296 条，第 1 段的 `endPosition` 变成某块的块内值，
     * 报告里出现「起：第1-1574章」这种明显错误。
     *
     * 换算公式：`global = (blockIndex + local) / totalBlocks`。
     *
     * 原地修改（这些结果对象在 combine 之后不再被单独使用）。
     *
     * @param results - 各块的统计结果（按块序排列）
     * @param totalBlocks - 块总数
     */
    /**
     * 合并后的角色收口（AR77 缺陷 167/241/242/248/250/257/271/284/285/289）。
     *
     * 1. 全文碎片归并（241）与全文频次重校（284）——不依赖 LLM，始终执行
     * 2. LLM 人名校验（167）与别名归并（250/257）——仅增强器可用时执行
     * 3. 名单变化（过滤或归并）后全量重算派生字段（285/289）
     *
     * 只做**过滤与去重**，不改动统计字段（出场次数等仍来自纯统计）。
     * 校验失败时原样返回（拆解不能因校验调用失败而崩）。
     *
     * @param result - 合并后的角色分析结果
     * @param textSample - 全文（校验器按候选抽原文证据，采样会让后段角色无证据）
     * @param enhancer - LLM 增强器（可选；关闭 LLM 时仍完成纯统计收口）
     * @returns 过滤后的结果
     */
    private async verifyCombinedCharacters<T>(
        result: T,
        rawText: string,
        enhancer?: LLMEnhancer,
    ): Promise<T> {
        // AR77 缺陷 314：全文里的「章节目录 第X章 …」整行不是正文叙事句。
        // 等长空白化后再做碎片归并/全文重数/LLM 证据抽取/别名判定/关系重建，
        // 避免目录标题（如「余薇和纪宁（本卷终章）」）被当成真实共现证据。
        const textSample = blankChapterTitleLines(rawText);
        const shaped = result as unknown as {
            characters?: Array<Record<string, unknown> & { name?: string; appearanceCount?: number }>;
            stats?: Record<string, number>;
        };
        const characters = shaped?.characters;
        if (!Array.isArray(characters) || characters.length === 0) return result;

        // AR77 缺陷 241：合并后的角色表要用**全文**再跑一次碎片归并。
        //
        // 分段拆解时，每段独立调 analyze()，而 mergeCharacterFragments 用
        // 「该段文本」统计出现次数。碎片与真名的 10 倍关系在单段内往往不成立
        //（实测：5 万字段里「夏皇摇头」0 次、「夏皇」0 次，两者都不在该段），
        // 于是碎片在各段都被保留，combine 后成了最终名单。
        //
        // 这里用全文重跑一次归并——全文频次才是判据的依据。
        // AR77 缺陷 289：本段不依赖 LLM，关闭 LLM 时也必须跑完（此前整体被
        // `options.llmEnabled && options.llmEnhancer` 门住，关 LLM 时全部跳过）。
        const normalizedNames = characters
            .map(c => c.name)
            .filter((n): n is string => typeof n === 'string' && n.length > 0);
        const beforeMergeCount = normalizedNames.length;
        CharacterDeconstructor.mergeCharacterFragmentsInListStatic(textSample, normalizedNames);
        const mergedNames = new Set(normalizedNames);
        const afterMerge = characters.filter(c => mergedNames.has(String(c.name ?? '')));
        if (afterMerge.length < beforeMergeCount) {
            log.info(
                `[SchedulerSegmentIntegration] 全文碎片归并：${beforeMergeCount} → ${afterMerge.length}`,
            );
        }
        const finalCharacters = afterMerge.length > 0 ? afterMerge : characters;

        // AR77 缺陷 302：在「全文频次重校 / LLM 校验」**之前**先用全文重数一遍出场/提及/
        // 对话/视角/关键事件——否则重校与 AI 置信度都用的是分段候选池口径的旧数
        //（纪宁 26160 vs 全文 43929、菩提 155 vs 1236），部分真角色甚至因块内少计
        // 低于 5 次被误删。
        try {
            const dcRecount = this.workerManager.getCharacterDeconstructor?.();
            if (dcRecount && typeof dcRecount.recountCharacterCountsFromFullText === 'function') {
                dcRecount.recountCharacterCountsFromFullText(
                    textSample,
                    finalCharacters as unknown as never,
                );
            }
        } catch (e) {
            log.warn('[SchedulerSegmentIntegration] 全文计数重算失败，沿用分段统计:', e);
        }

        // AR77 缺陷 284：全文频次重校候选池。
        //
        // ## 为什么分段路径的候选池虚高（实测 1159 个）
        //
        // 每段（5 万字）跑 `extractNameCandidates`，它的门槛是 **weight >= 5**：
        //   - 姓氏正则每命中一次 +2（命中 3 次就 weight 6 ≥ 5）
        //   - 段首权重 / 标题共现再往上加
        // 所以「段内出现 3 次」的普通词就能进候选；74 段的并集 = 1159 个。
        // 实测其中 **754 个全文出现 < 10 次** —— 正是碎片最密集的区段。
        //
        // ## 修复：合并后用「全文真实出现次数」重校
        //
        // `appearanceCount` 在合并时是各段求和（≈ 全文出现次数）。直接要求
        // `appearanceCount >= MIN_FULLTEXT_MENTIONS（5）`，与单块路径的
        // 「count >= 5」同一量级，但用的是**真实次数**而不是加权分。
        // 校准后候选池回到 ~500（1159 → 499 实测），25 批 / 并发 4 ≈ 4-5 分钟。
        //
        // 边界：过滤后为空则回退原集合（不能因阈值把名单清空）。
        const MIN_FULLTEXT_MENTIONS = 5;
        const frequencyKept = finalCharacters.filter(c => {
            const count = Number(c.appearanceCount ?? 0);
            return count >= MIN_FULLTEXT_MENTIONS;
        });
        if (frequencyKept.length > 0 && frequencyKept.length < finalCharacters.length) {
            log.warn(
                `[SchedulerSegmentIntegration] 全文频次重校：${finalCharacters.length} → ${frequencyKept.length}`
                + `（剔除 ${finalCharacters.length - frequencyKept.length} 个全文出现 < ${MIN_FULLTEXT_MENTIONS} 次的候选）`,
            );
        }
        const calibratedCharacters = frequencyKept.length > 0 ? frequencyKept : finalCharacters;

        // 基础输出对象：即使 LLM 关闭，也带上 241/284 的归并校准结果（缺陷 289）。
        const next = { ...shaped, characters: calibratedCharacters.slice() } as unknown as {
            characters: Array<Record<string, unknown> & { name?: string; appearanceCount?: number }>;
            voiceFingerprint?: { characters?: Array<Record<string, unknown>> };
            stats?: { totalCharacters?: number };
            relations?: Array<{ fromId: string; toId: string; type: string; weight?: number }>;
        };
        next.relations = Array.isArray((shaped as { relations?: unknown }).relations)
            ? (shaped as { relations: Array<{ fromId: string; toId: string; type: string; weight?: number }> }).relations.map(r => ({ ...r }))
            : [];

        // AR77 缺陷 248：声音指纹的说话人也要跟着角色表过滤。
        // 它来自**块级** analyzeVoiceFingerprint，说话人是块内统计出的候选，
        // 从没经过人名校验——实测《莽荒纪》报告尾部仍有
        // 厄孔担心 / 余薇没 / 传音安抚 / 有些不甘 这类「名字+动词」碎片。
        const filterVoiceTo = (allowed: Set<string>): void => {
            const vf = next.voiceFingerprint;
            if (!vf || !Array.isArray(vf.characters)) return;
            const before = vf.characters.length;
            const vfKept = vf.characters.filter(
                f => allowed.has(String(f.characterName ?? '')),
            );
            vf.characters = vfKept;
            if (vfKept.length < before) {
                log.info(
                    `[SchedulerSegmentIntegration] 声音指纹同步过滤：${before} → ${vfKept.length}`,
                );
            }
        };
        filterVoiceTo(new Set(calibratedCharacters.map(c => String(c.name ?? ''))));

        // AR77 缺陷 273/274：分阶段打点。
        //
        // 真实事故（2026-12-14）：任务卡 95% 达 12+ 分钟，靠 `verifyCache.size === 0`
        // 完全无法区分「校验在跑」与「卡在别处」——而缓存只在**全部批次成功后**
        // 才写入，所以 0 并不代表没跑。
        //
        // 缺陷 274：这些打点最初写成 `log.info`，而 `shared/logger` 的
        // `globalLogLevel` 默认是 `'warn'` —— **info 全部被静默过滤**，
        // 加了日志却一条都看不到。长任务的阶段进度必须用 `warn` 才有用户可见性。
        const verifyT0 = Date.now();
        const stamp = (): number => Date.now() - verifyT0;
        log.warn(
            `[SchedulerSegmentIntegration] 角色校验开始：候选 ${calibratedCharacters.length} 个`
            + `（全文 ${textSample.length} 字，LLM ${enhancer ? '开启' : '关闭'}）`,
        );

        // AR77 缺陷 271（已被 278 取代）：分块路径曾限制送审数量，方向错误。
        //
        // ## 真实现象（2026-12-14，sensenova-6.8-flash-lite）
        //
        // 499 个候选全量送审 → 25 批：
        // - 单批实测 34–36 秒（并发被限流降级到 1 时更慢）
        // - 理论总耗时 ~856 秒，超过当时的预算上限
        // - 结果：要么总超时降级（499 个全部未校验），要么卡到 watchdog 杀任务
        //
        // 单块路径 `analyze()` 一直有 `MAX_LLM_VERIFY = 120` + 可疑度加权排序，
        // 分块路径漏了这条 —— 于是大书走分块时送审量随候选数线性膨胀。
        //
        // 修法：与单块路径一致的 Top-N + 可疑度加权：
        // - 可疑度：「候选表里存在它的更短前缀」→ 优先送审（缺陷 246）
        // - 其余按出场次数降序
        // - 未送审的长尾**保留**（统计门槛已过滤过一轮，删掉会误杀低频真角色）
        // AR77 缺陷 278：**移除硬上限**，改为全量送审 + 按批数算预算。
        //
        // ## 271 的 120 上限是错的方向
        //
        // 271 给分块路径补了与单块一致的 Top-120 上限，理由是与单块对齐。
        // 但实测（2026-12-14《莽荒纪》）：1159 个候选里 754 个出场 < 10 次，
        // 正是碎片最密集的区段。Top-120 只覆盖高频段，**低频碎片全部漏网**——
        // 报告角色数从 499 反涨到 1159。
        //
        // ## 试错记录（缺陷 277）：想用统计判据先粗筛，不可行
        //
        // 「前驱/后继字符种类数」实测与碎片**完全重叠**：
        //   碎片 白勺 0.93 / 真名 冬峮真仙 0.85 / 真名 金枪天神 0.89
        // 绝对值、比值都分不开。用户规矩也明确：不用名单/统计拍板，交给 LLM。
        //
        // ## 真正可行的方案：全量送审 + 足额预算
        //
        // 实测吞吐（sensenova-6.8-flash-lite，VERIFY_BATCH_SIZE=20）：
        // - 20 个一批：36.5 秒
        // - 50 个一批：**180 秒且全部返回 0.5**（批太长，模型输出被截断）
        //   → 20/批 是有依据的，不能靠加大批次省时间
        // - 1159 个 = 58 批 / 并发 4 = 15 轮 × 36s ≈ 9 分钟（可接受）
        //
        // 所以：不限制送审量，靠 270 的「按并发轮次算预算」兜住时间。
        if (enhancer) {
            const MAX_LLM_VERIFY = Number.POSITIVE_INFINITY;
            const candidateNameSet = new Set(
                calibratedCharacters.map(c => String(c.name ?? '')).filter(Boolean),
            );
            // 送审优先级（AR77 缺陷 246）：有更短前缀候选的名字优先送审。
            //
            // ## 已试错并撤回的方案（缺陷 277）
            //
            // 试过用「前驱/后继字符种类数」判碎片，实测不成立：
            //
            // | 类型 | 名字 | 次数 | 多样性 | 比值 |
            // |---|---|---|---|---|
            // | 碎片 | 嘀咕 | 193 | 57 | 0.30 |
            // | 碎片 | 白勺 | 27 | 25 | **0.93** |
            // | 真名 | 崔府君 | 97 | 44 | 0.45 |
            // | 真名 | 冬峮真仙 | 27 | 23 | **0.85** |
            // | 真名 | 金枪天神 | 9 | 8 | 0.89 |
            //
            // 真名与碎片的多样性**完全重叠**：低次数名字的多样性上限就是出现次数，
            // 单字/双字碎片也可能出现在各种搭配里。绝对值和比值都不可用。
            //
            // 这与用户的规矩一致：**不用名单、不靠统计拍板，判定交给 LLM**。
            // 统计只负责「送审顺序」，不负责「是不是角色」。
            const suspectScore = (name: string): number => {
                for (let cut = 1; cut <= 2; cut += 1) {
                    const parent = name.slice(0, -cut);
                    if (parent.length >= 2 && candidateNameSet.has(parent)) return 1000;
                }
                return 0;
            };

            const ranked = calibratedCharacters
                .map(c => ({ char: c, name: String(c.name ?? '') }))
                .filter(x => x.name.length > 0)
                .sort((a, b) => {
                    const sa = suspectScore(a.name) + Number(a.char.appearanceCount ?? 0);
                    const sb = suspectScore(b.name) + Number(b.char.appearanceCount ?? 0);
                    return sb - sa;
                });
            const toVerify = ranked.slice(0, MAX_LLM_VERIFY);
            const notSentNames = new Set(ranked.slice(MAX_LLM_VERIFY).map(x => x.name));

            const candidates: CharacterCandidate[] = toVerify.map((x, idx) => ({
                name: x.name,
                aliases: [],
                confidence: Math.min(1, Number(x.char.appearanceCount ?? 0) / 100),
                source: 'rule' as const,
                evidence: [],
                mentionCount: Number(x.char.appearanceCount ?? 0),
                firstAppearance: idx / Math.max(1, toVerify.length),
                lastAppearance: idx / Math.max(1, toVerify.length),
            }));

            if (candidates.length > 0) {
                log.warn(
                    `[SchedulerSegmentIntegration] 送审 ${candidates.length} 个（准备耗时 ${stamp()}ms）`,
                );
                if (notSentNames.size > 0) {
                    log.info(
                        `[SchedulerSegmentIntegration] 角色校验送审 ${candidates.length}/${finalCharacters.length}`
                        + `（${notSentNames.size} 个低频长尾未送审，保留统计结果）`,
                    );
                }

                // AR77 缺陷 230：verifyCharactersWithLLM 内部按候选抽原文证据，
                // 需要全文而非采样文本（采样会让后段出场的角色没有证据）。
                const verified = await enhancer.verifyCharactersWithLLM(candidates, textSample);
                log.warn(
                    `[SchedulerSegmentIntegration] 角色校验返回：${verified.length} 个结果`
                    + `（累计 ${stamp()}ms）`,
                );
                const keep = new Set(
                    verified
                        .filter(v => (v.confidence ?? 0) >= LLM_VERIFY_MIN_CONFIDENCE)
                        .map(v => v.name),
                );

                // 全部被判掉时不采纳 LLM 过滤，但**不能**返回 combine 的原始 result：
                // 那会丢掉 241 的碎片归并与 284 的全文频次重校（AR77 缺陷 289）。
                // 这里保留 calibratedCharacters 继续走派生字段重算。
                //
                // AR77 缺陷 242：与之相对的另一端——「全部通过」时**绝不能**提前返回。
                // result 是 combine 的原始输出，里面的碎片还没被 finalCharacters 归并掉。
                if (keep.size === 0) {
                    log.warn('[SchedulerSegmentIntegration] 角色校验全部判否，保留全文归并/校准后的统计名单');
                } else {
                    // AR77 缺陷 271：只剔除「被送审且被判掉」的；未送审的长尾保留。
                    // 与单块路径 `analyze()` 的语义保持一致。
                    const verifiedNameSet = new Set(candidates.map(c => c.name));
                    const filtered = calibratedCharacters.filter(c => {
                        const name = String(c.name ?? '');
                        return !verifiedNameSet.has(name) || keep.has(name);
                    });
                    if (filtered.length > 0) {
                        const kept = new Set(filtered.map(c => String(c.name ?? '')));
                        const removed = candidates.map(c => c.name).filter(name => !kept.has(name));
                        if (removed.length > 0) {
                            log.info(
                                `[SchedulerSegmentIntegration] 合并后角色校验剔除 ${removed.length} 个伪角色：`
                                + removed.slice(0, 12).join('、'),
                            );
                        }
                        next.characters = filtered;
                        filterVoiceTo(kept);
                        if (next.stats && typeof next.stats.totalCharacters === 'number') {
                            next.stats.totalCharacters = filtered.length;
                        }
                    } else {
                        log.warn('[SchedulerSegmentIntegration] 角色校验把名单清空，保留全文归并/校准后的统计名单');
                    }
                }
            }
        }

        // AR77 缺陷 321：补发现必须在别名归并**之前**跑——
        // 旧顺序是先别名归并（只判当时名单）、再补发现，于是补发现新加入的角色
        //（龙鲸妖王 / 绯雪城主 / 金钟老祖…）永远不会被 verifyAliasPairs 复核，
        // 实测「龙鲸 ↔ 龙鲸妖王」LLM 判同一人 0.85 但名单里仍是两条，
        // 「绯雪 ↔ 绯雪城主」也并存。
        // 补发现先跑，新角色与老角色一起进别名归并 → 同一人合成一条。
        if (enhancer) {
            try {
                const dc = this.workerManager.getCharacterDeconstructor?.();
                if (dc && typeof dc.discoverMissingCharactersFromFullText === 'function') {
                    const existing = next.characters as unknown as Array<{ name?: string }>;
                    // AR77 缺陷 321：候选池保留切片后，完整名（万神道君 / 魔手道祖 /
                    // 三寿道人…）与短片段（万神 / 魔手…）会同时进入前 400，送审时
                    // 同批对照（extractCandidateEvidence 的「相近候选」），由 LLM 判
                    // 片段 0.05、完整名 0.69；上限 200 会截掉后半段真角色（贝塔莱厄 /
                    // 燧人氏 / 留真 / 相柳方 等 9 个）。
                    const discovered = dc.discoverMissingCharactersFromFullText(
                        textSample,
                        existing as never,
                        400,
                    );
                    if (discovered.length > 0) {
                        const dCandidates: CharacterCandidate[] = discovered.map(c => ({
                            name: c.name,
                            aliases: [],
                            confidence: Math.min(1, (c.appearanceCount ?? 0) / 100),
                            source: 'rule' as const,
                            evidence: [],
                            mentionCount: c.appearanceCount ?? 0,
                            firstAppearance: c.firstAppearance,
                            lastAppearance: c.lastAppearance,
                        }));
                        const verifiedNew = await enhancer.verifyCharactersWithLLM(dCandidates, textSample);
                        // AR77 缺陷 307：只有 `applyVerifyResults` 真正拿到 LLM 结论的候选
                        //（source 变为 'llm'）才算通过。LLM 漏答 / 批次失败时原始统计置信度
                        // 会被保留（高达 1.0），若只看 confidence 会把「师姐 / 教主 / 母亲」
                        // 这类泛称按旧置信度放行。
                        const acceptedNames = new Set(
                            verifiedNew
                                .filter(v => v.source === 'llm' && (v.confidence ?? 0) >= LLM_VERIFY_MIN_CONFIDENCE)
                                .map(v => v.name),
                        );
                        const omittedByLLM = verifiedNew
                            .filter(v => v.source !== 'llm')
                            .map(v => v.name);
                        if (omittedByLLM.length > 0) {
                            log.warn(
                                `[SchedulerSegmentIntegration] 补发现候选 ${omittedByLLM.length} 个未获 LLM 结论（按未通过处理）：`
                                + omittedByLLM.slice(0, 10).join('、'),
                            );
                        }
                        const additions = discovered.filter(c => acceptedNames.has(c.name));
                        if (additions.length > 0) {
                            const usedIds = new Set(next.characters.map(c => String(c.id ?? '')));
                            for (const c of additions) {
                                let id = c.id;
                                while (usedIds.has(id)) id = `${id}_`;
                                usedIds.add(id);
                                next.characters.push({
                                    ...(c as unknown as Record<string, unknown>),
                                    id,
                                });
                            }
                            log.warn(
                                `[SchedulerSegmentIntegration] 全文补发现角色：${additions.length} 个`
                                + `（${additions.slice(0, 8).map(c => c.name).join('、')}）`,
                            );
                        }
                    }
                }
            } catch (e) {
                log.warn('[SchedulerSegmentIntegration] 全文补发现角色失败，保留原名单:', e);
            }
        }

        // AR77 缺陷 250：人名校验只判「是不是角色」，不判「是不是同一个人」。
        //
        // 实测《莽荒纪》123 个「角色」里有 9 组是别名对：金阳/金阳神君、
        // 黎星/黎星宫主、徐符/徐符仙人、侯五城/侯五城主…两边各有独立的
        // 出场次数、关系网、弧线，主角判定也因此错乱。
        //
        // 次数比判据分不开它们（同人组 0.55–0.79、不同指代组 0.22–0.23 重叠），
        // 必须问 LLM。这里做的是「主名按次数选，别名并入主名」。
        let relationsRemapped = false;
        if (enhancer && next.characters.length > 1) {
            try {
                const filtered = next.characters;
                const names = filtered.map(c => String(c.name ?? '')).filter(Boolean);
                log.warn(
                    `[SchedulerSegmentIntegration] 别名对判定开始：${names.length} 个角色`
                    + `（累计 ${stamp()}ms）`,
                );
                const aliasResults = await enhancer.verifyAliasPairs(names, textSample);
                log.warn(
                    `[SchedulerSegmentIntegration] 别名对判定返回：${aliasResults.length} 对`
                    + `（累计 ${stamp()}ms）`,
                );
                // AR77 缺陷 326：道号/绰号/尊称这类**无语义字面重合**的别名
                //（北冥=纪宁、火仙子=苏尤姬、白叔=白水泽、吕祖=吕洞宾）不在
                // verifyAliasPairs 的「差 1–2 字前后缀」候选集里，永远并不到一起。
                // 用标记词句子（道号/本名/自称/名叫/称呼）筛候选对交 LLM 判 samePerson。
                let semanticResults: Array<{ shortName: string; longName: string; samePerson: boolean; confidence: number }> = [];
                if (typeof enhancer.verifySemanticAliasPairs === 'function') {
                    try {
                        semanticResults = await enhancer.verifySemanticAliasPairs(names, textSample);
                        log.warn(
                            `[SchedulerSegmentIntegration] 语义别名判定返回：${semanticResults.length} 对`
                            + `（累计 ${stamp()}ms）`,
                        );
                    } catch (e) {
                        log.warn('[SchedulerSegmentIntegration] 语义别名判定失败，跳过:', e);
                    }
                }
                const allAliasResults = [...aliasResults, ...semanticResults];
                // 2027-01-02 多信号准入（与 character-deconstructor 单块路径同口径）：
                // confidence × 0.6 + 证据强度（频次对数+证据句数）× 0.25 + 一致性 × 0.15。
                const appearanceForAlias = new Map<string, number>(
                    filtered.map(c => [String(c.name ?? ''), Number(c.appearanceCount ?? 0) || 0]),
                );
                const merges = allAliasResults.filter(r => {
                    if (r.samePerson !== true) return false;
                    const mentions = Math.max(
                        appearanceForAlias.get(r.shortName ?? '') ?? 0,
                        appearanceForAlias.get(r.longName ?? '') ?? 0,
                    );
                    return admitVerdict('alias', { confidence: r.confidence ?? 0, mentions, snippets: 3 }).admitted;
                });
                if (merges.length > 0) {
                    // AR77 缺陷 257：主名按**出现次数**选，不按字面长度。
                    //
                    // `verifyAliasPairs` 的语义是「短名 / 长名是否同一人」，
                    // 但「谁是主名」是另一个问题。真实数据：
                    //
                    // | 短名 | 次数 | 长名 | 次数 | 正确主名 |
                    // |---|---|---|---|---|
                    // | 纪宁 | 43,929 | 金衣纪宁 | 几十 | **纪宁** |
                    // | 纪宁 | 43,929 | 魔神纪宁 | 几十 | **纪宁** |
                    // | 金阳 | 73 | 金阳神君 | 56 | 金阳 |
                    // | 侯五城 | 140 | 侯五城主 | 77 | 侯五城 |
                    //
                    // 旧实现一律「短名并入长名」，于是主角「纪宁」被并进
                    // 「金衣纪宁」（他只是纪宁的一个形态），主角从报告里消失。
                    //
                    // 修法：同人组内按出现次数选主名，次数相同时才优先字面更长的
                    //（「金阳/金阳神君」这类尊称在同频时取全称）。
                    const appearanceOf = new Map<string, number>();
                    for (const c of filtered) {
                        appearanceOf.set(String(c.name ?? ''), Number(c.appearanceCount ?? 0));
                    }
                    // AR77 缺陷 336：主名按「独立出现次数」选（用最长匹配主正则一次扫全文，
                    // 每个命中位置只归属最长名字）。短名计数被更长名吞掉的部分让短名虚高：
                    // 易波 521（独立 44）vs 易波帝君 178 → 主名应为 易波帝君；
                    // 纪宁 独立 43,704 ≫ 金衣纪宁 51 → 主名纪宁。
                    //
                    // AR77 缺陷 341：336 的「最长匹配主正则」只含**合并组内的名字**，
                    // 组外更长的复合词（赤明九天图 / 赤明界域 / 易波界 / 芒涯国）仍被
                    // 算作短名的独立出现 → 赤明 389 > 赤明道祖 383、易波 343 > 易波帝君 178
                    // 错选短名为主名（与 336 注释自己的「易波 独立 44」矛盾）。
                    // 改用 extractCandidateEvidence 的 independentOccurrences（它按
                    // 1–2 字扩展词的覆盖剔除复合词内部命中，实测 赤明 60 vs 344、易波 75 vs 178）。
                    const aliasNames = Array.from(new Set(merges.flatMap(m => [m.shortName, m.longName])))
                        .filter(n => n && n.length >= 2);
                    const standaloneCount = new Map<string, number>();
                    if (aliasNames.length > 0) {
                        try {
                            const evs = extractCandidateEvidence(textSample, aliasNames, {
                                maxSnippets: 1,
                                maxSnippetChars: 40,
                            });
                            for (const ev of evs) {
                                standaloneCount.set(ev.name, ev.independentOccurrences ?? ev.totalOccurrences);
                            }
                        } catch (e) {
                            log.warn('[SchedulerSegmentIntegration] 独立出现次数统计失败，回退总次数:', e);
                        }
                    }
                    // AR77 缺陷 345：主名选择 + aliasToMain + resolve 抽到共享的
                    // buildAliasMergePlan（与单块路径同口径），并加「链式归并安全闸」：
                    // 若 loser 的 winner 自己又被并入更远的主名（A→B→C），必须对
                    // A ↔ C 做一次**直接**复核——只凭传递性合并会把一次误判放大
                    // （实测 厄孔至尊→北冥→纪宁 把 156 次的独立角色挂进主角别名）。
                    const plan = buildAliasMergePlan(merges, standaloneCount, appearanceOf);
                    const chainedSuspects = plan.findChained();
                    if (chainedSuspects.length > 0) {
                        if (typeof enhancer.verifyChainedAliasPairs === 'function') {
                            try {
                                const confirmed = await enhancer.verifyChainedAliasPairs(
                                    names,
                                    chainedSuspects.map(s => ({ name: s.name, root: s.root })),
                                    textSample,
                                );
                                for (const s of chainedSuspects) {
                                    const key = [s.name, s.root].sort().join('|');
                                    if (!confirmed.has(key)) {
                                        plan.drop(s.name);
                                        log.warn(
                                            `[SchedulerSegmentIntegration] 链式归并复核否决：${s.name}↛${s.root}`
                                            + `（经 ${s.via}），保留为独立角色`,
                                        );
                                    }
                                }
                            } catch (e) {
                                log.warn('[SchedulerSegmentIntegration] 链式归并复核失败，保留链式归并:', e);
                            }
                        } else {
                            log.warn(
                                `[SchedulerSegmentIntegration] 链式归并嫌疑 ${chainedSuspects.length} 对（增强器无复核方法，保留原归并）：`
                                + chainedSuspects.slice(0, 6).map(s => `${s.name}→${s.via}→${s.root}`).join('、'),
                            );
                        }
                    }
                    const aliasToMain = plan.aliasToMain;
                    const resolve = (name: string): string => plan.resolve(name);
                    const mergedCharacters = filtered.filter(c => {
                        const n = String(c.name ?? '');
                        // 主名保留；被判为别名的丢弃
                        return plan.keepCharacter(n);
                    });
                    // 把别名的出场次数/对话次数累加到主名
                    const byName = new Map(mergedCharacters.map(c => [String(c.name ?? ''), c]));
                    for (const [aliasName, mainName] of aliasToMain) {
                        const target = byName.get(resolve(mainName));
                        const source = filtered.find(c => String(c.name ?? '') === aliasName);
                        if (!target || !source) continue;
                        target.appearanceCount = Number(target.appearanceCount ?? 0) + Number(source.appearanceCount ?? 0);
                        target.dialogueCount = Number(target.dialogueCount ?? 0) + Number(source.dialogueCount ?? 0);
                        target.aliases = Array.from(new Set([
                            ...((target.aliases as string[] | undefined) ?? []),
                            aliasName,
                        ]));
                    }
                    if (mergedCharacters.length < filtered.length) {
                        log.info(
                            `[SchedulerSegmentIntegration] 别名归并：${filtered.length} → ${mergedCharacters.length}`
                            + `（${merges.slice(0, 6).map(m => `${m.shortName}↔${m.longName}`).join('、')}）`,
                        );
                        next.characters = mergedCharacters;
                        if (next.stats && typeof next.stats.totalCharacters === 'number') {
                            next.stats.totalCharacters = mergedCharacters.length;
                        }
                        // 声音指纹同步：短名的指纹合并到长名（取对话数多的那份）
                        const vf = next.voiceFingerprint;
                        if (vf && Array.isArray(vf.characters)) {
                            const vfByName = new Map(
                                vf.characters.map(f => [String(f.characterName ?? ''), f]),
                            );
                            for (const [aliasName, mainName] of aliasToMain) {
                                const targetName = resolve(mainName);
                                const src = vfByName.get(aliasName);
                                const dst = vfByName.get(targetName);
                                if (!src) continue;
                                if (dst) {
                                    dst.dialogueCount = Number(dst.dialogueCount ?? 0) + Number(src.dialogueCount ?? 0);
                                    vfByName.delete(aliasName);
                                } else {
                                    src.characterName = targetName;
                                    vfByName.set(targetName, src);
                                    vfByName.delete(aliasName);
                                }
                            }
                            vf.characters = Array.from(vfByName.values());
                        }

                        // AR77 缺陷 289：别名归并后必须把 relations 端点从 loser 改到 winner。
                        // 旧实现只累加计数，loser 的 id 已不在新名单 → 紧接着的
                        // reconcileDerivedFields 把指向它的边当孤儿全部删除，
                        // 主角与别名之间的整批关系边凭空消失。
                        const winnerIdByOldName = new Map<string, string>();
                        for (const c of mergedCharacters) winnerIdByOldName.set(String(c.name ?? ''), String(c.id ?? ''));
                        const remapId = (id: string): string => {
                            for (const c of filtered) {
                                if (String(c.id ?? '') !== id) continue;
                                const n = String(c.name ?? '');
                                if (!aliasToMain.has(n)) return id;
                                return winnerIdByOldName.get(resolve(n)) ?? id;
                            }
                            return id;
                        };
                        if (Array.isArray(next.relations)) {
                            // AR77 缺陷 291：无向对去重 + 类型优先具体关系 + 权重封顶 1
                            const pairKeyOf = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
                            const dedup = new Map<string, { fromId: string; toId: string; type: string; weight?: number }>();
                            for (const r of next.relations) {
                                const newFromId = remapId(r.fromId);
                                const newToId = remapId(r.toId);
                                if (newFromId !== r.fromId || newToId !== r.toId) relationsRemapped = true;
                                if (newFromId === newToId) continue;
                                const key = pairKeyOf(newFromId, newToId);
                                const weight = Math.min(1, Math.max(0, Number(r.weight ?? 0)));
                                const prev = dedup.get(key);
                                if (!prev) {
                                    dedup.set(key, { ...r, fromId: newFromId, toId: newToId, weight });
                                } else {
                                    if (prev.type === '互动' && r.type !== '互动') prev.type = r.type;
                                    prev.weight = Math.min(1, Math.max(prev.weight ?? 0, weight));
                                }
                            }
                            next.relations = Array.from(dedup.values());
                        }
                    }
                }
            } catch (e) { // silent-ok: 别名归并是增强步骤，失败时保留未归并的角色表（角色本身已通过人名校验，只是没合并同人条目），不能因此让整个拆解维度崩掉
                log.warn('[SchedulerSegmentIntegration] 别名对判定失败，保留未归并结果', e);
            }
        }

        // AR77 缺陷 328：复合词吞并（应龙卫 / 刑天阵 / 翼蛇湖 / 孟婆汤）。
        //
        // 全文重数按最长匹配统计角色名，但「应龙」507 次里 418 次是「应龙卫」
        //（大夏王朝组织）、「刑天」616 次里 448 次是「刑天神」（另一位角色）、
        // 「翼蛇」610 次里 304 次是「翼蛇湖」（地名）、「孟婆」28 次里 13 次是「孟婆汤」。
        // 这些复合词把角色出场次数、共现关系、性别归属全部抬高；而「通合天仙」
        // 「孔撒道君」「雷辛道君」是本人全称必须计入——语义问题交给 LLM 逐条判定，
        // 结果写入 compoundExclusions，reconcile 的计数/性别/关系重建都会跳过这些词。
        // 必须在 reconcile 之前跑，否则重数已经把复合词算进去了。
        if (enhancer && Array.isArray(next.characters) && next.characters.length > 0) {
            try {
                const dc = this.workerManager.getCharacterDeconstructor?.();
                if (dc && typeof dc.refineCompoundWordsWithLLM === 'function') {
                    const t0 = Date.now();
                    const applied = await dc.refineCompoundWordsWithLLM(
                        textSample,
                        next.characters as unknown as never,
                        enhancer,
                    );
                    log.warn(
                        `[SchedulerSegmentIntegration] 复合词归类完成：排除 ${applied} 个`
                        + `（${Date.now() - t0}ms）`,
                    );
                }
            } catch (e) {
                log.warn('[SchedulerSegmentIntegration] 复合词归类失败，保留原计数:', e);
            }
        }

        // AR77 缺陷 285：过滤/归并后必须重算派生字段。
        //
        // ## 问题（实测：缓存中 164 角色结果）
        //
        // `combineCharacterResults` 用 `...results[results.length - 1]` 继承了
        // **最后一个分块**的 networkStats / networkCentrality / relationDetails，
        // 而 `verifyCombinedCharacters` 把角色表过滤到 164 后没有重算它们：
        //
        // | 字段 | 实际值 | 应该是什么 |
        // |---|---|---|
        // | relations | 2296（2143 条指向已删角色） | 仅两端存活的边 |
        // | char.relationships | 2712 个指向已删角色 | 过滤后重建 |
        // | relationDetails | 30 条（25 条孤儿，char_12 ↔ char_17） | 按新名单重建 |
        // | networkCentrality | 26 个角色（最后一段） | 164 个角色 |
        // | hubCharacters | 余薇、孔至尊、白衣纪宁 | 仅现存角色 |
        // | stats.avgAppearancePerCharacter | 34.94 | 258.96（42470/164） |
        //
        // 只要名单发生变化就全量重算（耗时实测：中心性 7.4s + 指纹 3.3s + 关系明细 <1s）。
        const finalChars = next.characters as Array<{ name?: string }>;
        const originalCount = characters.length;
        const changed = finalChars.length !== originalCount
            || finalChars.some((c, i) => String(c.name ?? '') !== String(characters[i]?.name ?? ''))
            || relationsRemapped;
        // AR77 缺陷 296-299：reconcile 不再只在「名单变化」时跑——分段合并产出的
        // first/lastAppearance、growthStages、characterArc、timeline 全是块内局部
        // 坐标，关系权重是各段封顶后的 max（98% 饱和在 100%），antagonist 也在
        // combine 全局重算里被覆盖成非反派。这些必须无条件用全文重算。
        {
            const reconcileT0 = Date.now();
            try {
                const dc = this.workerManager.getCharacterDeconstructor?.();
                if (dc && typeof dc.reconcileDerivedFields === 'function') {
                    log.warn(
                        `[SchedulerSegmentIntegration] 重算派生字段（${originalCount} → ${finalChars.length} 个角色）${changed ? '（名单已变化）' : ''}...`,
                    );
                    // AR77 缺陷 332：频次门槛（>=5）传入 reconcile，在重数之后、派生字段之前
                    // 过滤——否则 networkCentrality / networkStats / relationDetails 会残留
                    // 将被剔除的角色。
                    const reconciled = await dc.reconcileDerivedFields(
                        textSample,
                        next as unknown as never,
                        { minAppearances: 5 },
                    );
                    Object.assign(next, reconciled);
                    // Object.assign 会把 characters 等引用覆盖回去，这里保留 next 的引用供后续使用
                    const reconciledChars = (reconciled as { characters?: unknown[] }).characters;
                    if (Array.isArray(reconciledChars)) {
                        next.characters = reconciledChars as Array<Record<string, unknown> & { name?: string; appearanceCount?: number }>;
                    }
                    log.warn(
                        `[SchedulerSegmentIntegration] 派生字段重算完成（${Date.now() - reconcileT0}ms）`,
                    );
                } else {
                    log.warn('[SchedulerSegmentIntegration] 无角色拆解器可用，跳过派生字段重算');
                }
            } catch (e) {
                log.warn('[SchedulerSegmentIntegration] 派生字段重算失败，保留原统计值:', e);
            }
        }

        // AR77 缺陷 324：频次门槛（>=5）必须**后置**到补发现/别名归并/reconcile 之后。
        //
        // 旧顺序：先按分段计数过滤 >=5 → 再补发现（可新增角色）→ 再别名归并
        //（短名并入长名）→ 再 reconcile 用全文重数。于是：
        // - 补发现新增的角色没经过频次门槛（`石兄` 全文仅 1 次，分段 char_696 仍在）；
        // - 别名归并后短名计数累加进主名，长名可能本来 <5 但合并后 >=5。
        // 这里在 reconcile 之后用**全文重数后的最终计数**再过滤一次 <5 的。
        // 边界：过滤后为空则保留原集合（不能因阈值把名单清空）。
        try {
            const dcFreq = this.workerManager.getCharacterDeconstructor?.();
            if (dcFreq && typeof dcFreq.recountCharacterCountsFromFullText === 'function' && Array.isArray(next.characters)) {
                dcFreq.recountCharacterCountsFromFullText(textSample, next.characters as never);
                const MIN_FINAL_MENTIONS = 5;
                const before = next.characters.length;
                const kept = next.characters.filter(c => Number((c as { appearanceCount?: number }).appearanceCount ?? 0) >= MIN_FINAL_MENTIONS);
                if (kept.length > 0 && kept.length < before) {
                    const dropped = next.characters
                        .filter(c => !kept.includes(c))
                        .map(c => `${String((c as { name?: string }).name ?? '')}(${Number((c as { appearanceCount?: number }).appearanceCount ?? 0)})`);
                    log.warn(
                        `[SchedulerSegmentIntegration] 最终频次复核（reconcile 后）：${before} → ${kept.length}`
                        + `（剔除全文出现 < ${MIN_FINAL_MENTIONS} 次的 ${before - kept.length} 个：${dropped.slice(0, 10).join('、')}）`,
                    );
                    const keptIds = new Set(kept.map(c => String((c as { id?: string }).id ?? '')));
                    next.characters = kept;
                    if (Array.isArray(next.relations)) {
                        next.relations = next.relations.filter(r => keptIds.has(r.fromId) && keptIds.has(r.toId));
                    }
                    // 同步清理 character.relationships 里指向被剔除角色的条目
                    for (const c of next.characters) {
                        const rels = (c as { relationships?: Array<{ targetId?: string }> }).relationships;
                        if (Array.isArray(rels)) {
                            (c as { relationships?: Array<{ targetId?: string }> }).relationships = rels.filter(
                                r => keptIds.has(String(r.targetId ?? '')),
                            );
                        }
                    }
                    filterVoiceTo(new Set(kept.map(c => String((c as { name?: string }).name ?? ''))));
                    const statsObj = next.stats as Record<string, number> | undefined;
                    if (statsObj) {
                        if (typeof statsObj.totalCharacters === 'number') statsObj.totalCharacters = kept.length;
                        const totalApp = kept.reduce(
                            (sum, c) => sum + Number((c as { appearanceCount?: number }).appearanceCount ?? 0),
                            0,
                        );
                        if (typeof statsObj.avgAppearancePerCharacter === 'number' && kept.length > 0) {
                            statsObj.avgAppearancePerCharacter = Math.round((totalApp / kept.length) * 100) / 100;
                        }
                    }
                }
            }
        } catch (e) {
            log.warn('[SchedulerSegmentIntegration] 最终频次复核失败，保留原名单:', e);
        }

        // AR77 缺陷 290：分段路径的 LLM 关系类型复核。
        //
        // 分块统计走 Worker（bundle 不含 llmEnhancer），每块 analyzeRelations() 的
        // LLM 关系判定整段被跳过 → 落库关系几乎全是规则兜底的「互动」
        //（实测 146 角色报告：129 条关系里 125 条「互动」）。
        // 单块路径有 LLM、分段路径没有，两条路径口径不一致。
        // combine/过滤/别名归并后在这里对「互动」边统一补一次分类。
        if (enhancer && Array.isArray(next.relations) && next.relations.length > 0) {
            try {
                const dc = this.workerManager.getCharacterDeconstructor?.();
                if (dc && typeof dc.refineRelationTypesWithLLM === 'function') {
                    const refineT0 = Date.now();
                    log.warn(`[SchedulerSegmentIntegration] 合并后关系类型复核开始（${next.relations.length} 条边）...`);
                    const refined = await dc.refineRelationTypesWithLLM(
                        textSample,
                        next as unknown as never,
                        enhancer,
                    );
                    Object.assign(next, refined);
                    log.warn(`[SchedulerSegmentIntegration] 合并后关系类型复核完成（${Date.now() - refineT0}ms）`);
                }
            } catch (e) {
                log.warn('[SchedulerSegmentIntegration] 合并后关系类型复核失败，保留规则类型:', e);
            }
        }

        // AR77 缺陷 305：性格标签 LLM 复核（统计版只有 5 条 behaviorTraits，
        // 148 角色里 89 个性格为空、有标签的几乎全是易怒/温和）。
        if (enhancer && Array.isArray(next.characters) && next.characters.length > 0) {
            try {
                const dc = this.workerManager.getCharacterDeconstructor?.();
                if (dc && typeof dc.refinePersonalitiesWithLLM === 'function') {
                    const t0 = Date.now();
                    log.warn(`[SchedulerSegmentIntegration] 合并后性格复核开始（${next.characters.length} 个角色）...`);
                    const refined = await dc.refinePersonalitiesWithLLM(
                        textSample,
                        next as unknown as never,
                        enhancer,
                    );
                    Object.assign(next, refined);
                    log.warn(`[SchedulerSegmentIntegration] 合并后性格复核完成（${Date.now() - t0}ms）`);
                }
            } catch (e) {
                log.warn('[SchedulerSegmentIntegration] 合并后性格复核失败，保留统计性格:', e);
            }
        }

        // AR77 缺陷 303：性别 LLM 复核（统计版按代词归属 + 称谓初判，LLM 按证据句子定稿）。
        if (enhancer && Array.isArray(next.characters) && next.characters.length > 0) {
            try {
                const dc = this.workerManager.getCharacterDeconstructor?.();
                if (dc && typeof dc.refineGendersWithLLM === 'function') {
                    const t0 = Date.now();
                    log.warn(`[SchedulerSegmentIntegration] 合并后性别复核开始（${next.characters.length} 个角色）...`);
                    const refined = await dc.refineGendersWithLLM(
                        textSample,
                        next as unknown as never,
                        enhancer,
                    );
                    Object.assign(next, refined);
                    log.warn(`[SchedulerSegmentIntegration] 合并后性别复核完成（${Date.now() - t0}ms）`);
                }
            } catch (e) {
                log.warn('[SchedulerSegmentIntegration] 合并后性别复核失败，保留统计性别:', e);
            }
        }

        return next as unknown as T;
    }

    private normalizeSegmentPositions(results: Array<Record<string, unknown>>, totalBlocks: number): void {
        const blocks = Math.max(1, totalBlocks);
        for (let index = 0; index < results.length; index += 1) {
            const result = results[index];
            if (!result || typeof result !== 'object') continue;
            const offset = index / blocks;
            const span = 1 / blocks;

            const scaleList = (list: unknown): void => {
                if (!Array.isArray(list)) return;
                for (const item of list) {
                    if (!item || typeof item !== 'object') continue;
                    const entry = item as Record<string, unknown>;
                    if (typeof entry.startPosition === 'number') {
                        entry.startPosition = offset + entry.startPosition * span;
                    }
                    if (typeof entry.endPosition === 'number') {
                        entry.endPosition = offset + entry.endPosition * span;
                    }
                }
            };

            scaleList(result.qcchSegments);
            scaleList(result.rhythmUnits);

            // AR77 缺陷 220：闪回/预叙的 position 也是块内局部比例，
            // 漏换算会让大书的《结构拆解.md》出现错位坐标。
            const temporality = result.narrativeTemporality as
                | { order?: { flashbacks?: unknown[]; flashforwards?: unknown[] } }
                | undefined;
            if (temporality?.order) {
                const scalePosition = (list: unknown): void => {
                    if (!Array.isArray(list)) return;
                    for (const item of list) {
                        if (!item || typeof item !== 'object') continue;
                        const entry = item as Record<string, unknown>;
                        if (typeof entry.position === 'number') {
                            entry.position = offset + entry.position * span;
                        }
                        if (typeof entry.targetPosition === 'number') {
                            entry.targetPosition = offset + entry.targetPosition * span;
                        }
                    }
                };
                scalePosition(temporality.order.flashbacks);
                scalePosition(temporality.order.flashforwards);
            }
        }
    }

    /**
     * 合并后复核叙事顺序（AR77 缺陷 220）。
     *
     * 位置必须已换算成全文坐标（normalizeSegmentPositions），
     * 否则按 position 取到的原文摘录会落在错误的段上。
     *
     * @param result - 合并结果
     * @param text - 全文
     * @param enhancer - LLM 增强器
     * @returns 复核后的结果
     */
    private async reviewCombinedStructureOrder<T>(
        result: T,
        text: string,
        enhancer: LLMEnhancer,
    ): Promise<T> {
        const shaped = result as unknown as StructureAnalysisResult;
        if (!shaped || !shaped.narrativeTemporality) return result;
        return await reviewStructureOrderWithLLM(enhancer, shaped, text) as unknown as T;
    }

    /**
     * 合并后复核展示/讲述（AR77 缺陷 223）。
     *
     * @param result - 合并结果
     * @param text - 全文
     * @param enhancer - LLM 增强器
     * @returns 复核后的结果
     */
    private async reviewCombinedShowTell<T>(
        result: T,
        text: string,
        enhancer: LLMEnhancer,
    ): Promise<T> {
        const shaped = result as unknown as ReadabilityAnalysisResult;
        if (!shaped || !shaped.showTell) return result;
        return await reviewShowTellWithLLM(enhancer, shaped, text) as unknown as T;
    }

    private combineResults<T>(results: T[], dimension: DeconstructDimension): T {
        const aggregator = new IncrementalResultAggregator({ debounceMs: 0, progressThreshold: 0 });
        results.forEach((result, index) => {
            aggregator.addSegmentResult(dimension, result as unknown as AnalysisResult, index, results.length);
        });
        return (aggregator.getPartialResult(dimension)?.combinedResult ?? results[results.length - 1]) as unknown as T;
    }

    /**
     * LLM 增强的兜底超时（AR77 缺陷 160）。
     *
     * 真实故障：517 万字书在 technique 维度 combine 之后卡 77 分钟，
     * `elapsed` 完全冻结——这段时间没有任何进度回调，也没有本层超时。
     * `callAI` 虽有 per-request 超时（120s 默认），但重试/降级链叠加后
     * 累计等待可能远超预期；若客户端内部某路径未正确应用超时则会无限等。
     *
     * 10 分钟依据：增强输入是抽样文本（≤16000 字）+ 小体积统计 JSON，
     * 正常几秒到几十秒；10 分钟已极宽松。超时后降级纯统计，不阻塞拆解。
     */
    private static readonly ENHANCE_TIMEOUT_MS = 600000;

    private async enhanceWithLLMIfNeeded<T>(
        dimension: DeconstructDimension,
        text: string,
        result: T,
        options: SchedulerSegmentOptions,
        signal?: AbortSignal,
    ): Promise<T> {
        if (!options.llmEnabled || !options.llmEnhancer) {
            return result;
        }

        // AR77 缺陷 174：没有专属 prompt 的维度不做 LLM 增强。
        // 旧实现把 technique/structure/commercial/readability 全塞进 style prompt，
        // 产出「写作风格关键词」并浅合并进这些维度的结果 —— 语义错配的垃圾字段。
        const llmDimension = this.mapToLLMDimension(dimension);
        if (!llmDimension) {
            return result;
        }

        // 缺陷 160：进来先告知，避免界面停在分块进度最后一条不动
        options.onEnhanceProgress?.(dimension, dimension + " LLM 增强中...");

        const enhancePromise = options.llmEnhancer.enhanceResult(
            result as Record<string, unknown>,
            text,
            llmDimension,
            undefined,
            signal,
        );

        // 缺陷 160：兜底超时，超时降级纯统计结果
        let timeoutHandle: number | undefined;
        const timeoutPromise = new Promise<"timeout">(resolve => {
            timeoutHandle = window.setTimeout(
                () => resolve("timeout"),
                SchedulerSegmentIntegration.ENHANCE_TIMEOUT_MS,
            );
        });

        try {
            const outcome = await Promise.race([enhancePromise, timeoutPromise]);
            if (outcome === "timeout") {
                log.warn(
                    "[SchedulerSegmentIntegration] " + dimension + " LLM 增强超过 "
                    + (SchedulerSegmentIntegration.ENHANCE_TIMEOUT_MS / 60000) + " 分钟，降级为纯统计结果",
                );
                options.onEnhanceProgress?.(dimension, dimension + " LLM 增强超时，已使用统计结果");
                return result;
            }
            options.onEnhanceProgress?.(dimension, dimension + " LLM 增强完成");
            return outcome as T;
        } finally {
            if (timeoutHandle !== undefined) window.clearTimeout(timeoutHandle);
        }
    }

    /**
     * 维度 → LLM 增强维度映射（AR77 缺陷 174）。
     *
     * ## 旧实现的问题
     *
     * ```ts
     * if (dimension === 'technique' || 'structure' || 'commercial' || 'readability') return 'style';
     * ```
     *
     * 四个完全不同的维度都被塞进**写作风格** prompt。实测给 technique 维度
     * （技法计数数据）喂 style prompt，LLM 返回：
     * ```
     * { primaryStyle: "白描", styleKeywords: ["短句","动作描写","简洁","武侠"] }
     * ```
     * —— 全是写作风格，与技法毫无关系。这些字段被浅合并进技法结果对象，
     * 成为**无人读取的垃圾字段**（`styleKeywords` 在任何维度都没有消费方）。
     *
     * ## 现在
     *
     * 这四个维度**没有专属 prompt，且统计结果已足够充分**
     * （技法有计数+置信度+质量分、结构有单元树、商业有十项评分、可读性有六维）。
     * 与其用错 prompt 污染结果，不如**不做 LLM 增强**——返回 null 表示跳过。
     *
     * 将来若为它们写专属 prompt，在这里加分支即可。
     *
     * @param dimension - 拆解维度
     * @returns LLM 增强维度；null = 该维度不做 LLM 增强
     */
    private mapToLLMDimension(dimension: DeconstructDimension): LLMEnhanceDimension | null {
        // AR77 缺陷 175：character 维度也不能走 personality prompt。
        //
        // `buildPersonalityPrompt` 输出 `{ personality: string[], evidence: string[] }`，
        // 是**针对单个角色**的人格特征；而 character 维度传入的是整个
        // `CharacterAnalysisResult`（含全部角色）。浅合并后 `result.personality`
        // 成了结果级字段，但 `CharacterAnalysisResult` 根本没有这个字段
        //（`Character` 才有）——又是一次语义错配。
        //
        // character 维度已有人名 LLM 校验（verifyCharactersWithLLM）与关系判定
        //（classifyRelationsWithLLM）两个**专属**调用，不需要这个通用增强。
        if (dimension === 'style') return 'style';
        if (dimension === 'rhythm') return 'rhythm';
        if (dimension === 'foreshadow') return 'foreshadow';
        // character / technique / structure / commercial / readability：跳过通用增强
        return null;
    }

}

/**
 * LLM 增强的输入抽样上界。
 *
 * 2026-11-28 修真实缺陷：`llm-prompts` 对 `${text}` **无上限插值**，而
 * `analyzeWithSegments` 的 LLM 增强此前把整本书文本（全本拆解时可达千万字）
 * 直接传进来——生成 1000 万字 prompt，任何云端模型都无法处理。
 * 抽样策略：开头 + 中部 + 结尾（LLM 需要文风参考，首尾与中段代表性最好）。
 *
 * @param text - 全文
 * @returns ≤ LLM_TEXT_SAMPLE_MAX 字的抽样
 * @example
 * sampleTextForLLM(hugeBookText) // 约 1.6 万字
 */
export function sampleTextForLLM(text: string): string {
    const MAX = 16000;
    const raw = String(text || '');
    if (raw.length <= MAX) return raw;
    const head = raw.slice(0, 8000);
    const tail = raw.slice(-4000);
    const midStart = Math.floor(raw.length / 2) - 2000;
    const mid = raw.slice(midStart, midStart + 4000);
    return `${head}
……（全文过长，中段有省略）……
${mid}
……（后段省略）……
${tail}`;
}
