/**
 * segment-aware-breakdown.ts — 分段感知的拆解包装器
 *
 * 功能：为大文本（>30万字）自动启用分段拆解，对短文本保持原行为不变。
 *       任何维度拆解器都可以通过这个包装器获得"分段+进度可见+流式"能力。
 *
 * 核心策略：
 * - 短文本（<maxDirectWords）：直接调用原拆解器，零开销
 * - 长文本：自动分段 → 逐段拆解 → 合并结果 → 进度回调映射
 * - 合并：按维度类型（style/rhythm/character...）用各 deconstructor 自带合并逻辑
 *
 * 与现有 scheduler 集成：
 * - 在 breakdownDimension 中间加一层包装，不改外层调用
 * - 保留所有现有进度/取消/降级逻辑
 * - 流式读取由 StreamTextReader 提供，但分段是首选（更精确）
 */

import { TextSegment } from './text-segmenter';
import { countCjkAndWords } from '@/shared/word-count';
import { StreamTextReader } from './stream-text-reader';
import { yieldToUI } from '@/shared/yield';
import { createLogger } from '@/shared/logger';


const log = createLogger('SegmentAwareBreakdown');
/**
 * SegmentBreakdownOptions 类型定义。
 */
export interface SegmentBreakdownOptions {
    maxDirectWords?: number;
    maxSegmentWords?: number;
    onSegmentProgress?: (segmentIndex: number, totalSegments: number, segmentProgress: number) => void;
}

/**
 * SegmentBreakdownResult 类型定义。
 */
export interface SegmentBreakdownResult<T> {
    segments: T[];
    combinedResult: T;
    totalSegments: number;
}

const DEFAULT_OPTIONS: Required<Omit<SegmentBreakdownOptions, 'onSegmentProgress'>> = {
    maxDirectWords: 300000,
    maxSegmentWords: 50000,
};

type ResolvedSegmentBreakdownOptions = Required<Omit<SegmentBreakdownOptions, 'onSegmentProgress'>> & Pick<SegmentBreakdownOptions, 'onSegmentProgress'>;


/**
 * SegmentAwareBreakdown 类。
 */
export class SegmentAwareBreakdown {
    private options: ResolvedSegmentBreakdownOptions;

    constructor(options: SegmentBreakdownOptions = {}) {
        this.options = { ...DEFAULT_OPTIONS, ...options };
    }

    /**
     * 执行。
     * @param text - 文本内容
     * @param analyzeSegment - 参数值
     * @param combine - 参数值
     * @param signal - 取消信号
      * @returns SegmentBreakdownResult<T> 实例
     */
    async run<T>(
        text: string,
        analyzeSegment: (segment: TextSegment, signal?: AbortSignal) => Promise<T>,
        combine: (results: T[], totalWordCount: number, signal?: AbortSignal) => T | Promise<T>,
        signal?: AbortSignal
    ): Promise<SegmentBreakdownResult<T>> {
        if (this.isAborted(signal)) {
            throw new Error('aborted');
        }

        const totalWords = countCjkAndWords(text);

        // AR77 缺陷 231：分段判断必须同时看「CJK 字数」与「文本总长」。
        //
        // 只用 countCjkAndWords 会漏掉一类真实故障：编码错误的文本
        //（GB18030 被当 UTF-8 读）会变成大量替换字符 U+FFFD + 少量 ASCII，
        // CJK 字数极小但 text.length 极大。实测《莽荒纪》导入后：
        //   text.length = 7,790,420，CJK 字数 = 29,091
        // → 判定为「短文本 1 段」→ 不进 Worker 分块阶段 → 全程主线程，
        //   后续按字符遍历的算法跑 779 万次，UI 冻结 17 分钟以上。
        //
        // 用 text.length 做兜底：超过 maxDirectWords 的 4 倍（字符/字比通常 <2，
        // 留足余量）也强制分段，让重活进 Worker。
        const lengthFloor = this.options.maxDirectWords * 4;
        const tooLongByChars = text.length > lengthFloor;
        if (tooLongByChars) {
            log.warn(
                '[SegmentAwareBreakdown] 文本长度 ' + text.length
                + ' 远超阈值（CJK 字数仅 ' + totalWords + '），'
                + '疑似编码异常或大量非 CJK 内容；强制分段以保护主线程',
            );
        }

        if (totalWords <= this.options.maxDirectWords && !tooLongByChars) {
            const segment: TextSegment = {
                index: 0,
                text,
                startOffset: 0,
                endOffset: text.length,
                wordCount: totalWords,
            };

            const result = await analyzeSegment(segment, signal);
            if (this.isAborted(signal)) throw new Error('任务已取消');
            return {
                segments: [result],
                combinedResult: result,
                totalSegments: 1,
            };
        }

        const reader = new StreamTextReader({
            bufferSize: Math.max(this.options.maxSegmentWords * 2, 8192),
            segmentOptions: {
                maxSegmentWords: this.options.maxSegmentWords,
                minSegmentWords: Math.floor(this.options.maxSegmentWords * 0.4),
            },
        });
        await reader.fromString(text);

        const segmentResults: T[] = [];
        const estimatedTotal = Math.max(1, this.estimateSegments(text));
        let produced = 0;

        for await (const seg of reader) {
            if (this.isAborted(signal)) {
                throw new Error('任务已取消');
            }

            this.options.onSegmentProgress?.(produced, estimatedTotal, 0);
            const result = await analyzeSegment(seg, signal);
            segmentResults.push(result);
            produced++;
            this.options.onSegmentProgress?.(produced - 1, estimatedTotal, 1);

            await yieldToUI();
        }

        if (this.isAborted(signal)) throw new Error('任务已取消');
        const combined = await combine(segmentResults, totalWords, signal);
        if (this.isAborted(signal)) throw new Error('任务已取消');

        return {
            segments: segmentResults,
            combinedResult: combined,
            totalSegments: segmentResults.length,
        };
    }

    /**
     * shouldUseSegmented 方法。
     * @param text - 文本内容
     * @returns 是否成功
     */
    shouldUseSegmented(text: string): boolean {
        return countCjkAndWords(text) > this.options.maxDirectWords;
    }

    /**
     * estimateSegments 方法。
     * @param text - 文本内容
     * @returns 数值结果
     */
    estimateSegments(text: string): number {
        const words = countCjkAndWords(text);
        if (words <= this.options.maxDirectWords) {
            return 1;
        }
        return Math.ceil(words / this.options.maxSegmentWords);
    }

    private isAborted(signal?: AbortSignal): boolean {
        return signal?.aborted ?? false;
    }
}
