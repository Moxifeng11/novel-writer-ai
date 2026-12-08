/**
 * ar77-segment-position-normalize.test.ts — 分块结果的位置必须换算成全文坐标（AR77 缺陷 164）
 *
 * ## 真实现象（65 分钟那次全本拆解的报告）
 *
 * `结构拆解.md` 里起承转合显示：
 * ```
 * | 起 | 0% | 20% | 第1-1574章 |
 * | 承 | 20% | 39% | 第5-1577章 |
 * ```
 * 全书 1580 章，「起」段（0–20%）不可能是第 1-1574 章。
 *
 * ## 根因
 *
 * `structure` 维度会走分块路径（`shouldSegment: true`，517 万字 → 74 块）。
 * 每块内部的 `qcchSegments` / `rhythmUnits` 的 `startPosition`/`endPosition`
 * 都是**块内局部比例**（0–1）。
 *
 * `IncrementalResultAggregator` 对 `qcchSegments` 只做 `flatMap` 拼接，
 * 不换算位置。于是聚合结果里 74×4 = 296 条区间，第 1 条的 `endPosition`
 * 是某块的块内值（可能接近 1）→ 报告把 0.999 换算成「第 1574 章」。
 *
 * ## 修复
 *
 * `SchedulerSegmentIntegration` 在 combine 之前调用
 * `normalizeSegmentPositions(results, totalBlocks)`：
 * ```
 * global = (blockIndex + local) / totalBlocks
 * ```
 *
 * ## 本测试锁什么
 *
 * 换算公式正确、跨块单调不重叠、单块（不分段）时不改变数值。
 */
import { describe, expect, it } from 'vitest';
import { SchedulerSegmentIntegration } from '@/engine/scheduler-segment-integration';
import type { DeconstructionWorkerManager } from '@/engine/deconstruction-worker-manager';

type Internals = {
    normalizeSegmentPositions(results: Array<Record<string, unknown>>, totalBlocks: number): void;
};

function makeIntegration(): Internals {
    const fake = {} as DeconstructionWorkerManager;
    return new SchedulerSegmentIntegration(fake) as unknown as Internals;
}

describe('AR77 缺陷 164：分块位置归一化到全文坐标', () => {
    it('第 i 块的局部 [0,1] 映射到全局 [i/N, (i+1)/N]', () => {
        const integration = makeIntegration();
        const results = [
            { qcchSegments: [{ type: '起', startPosition: 0, endPosition: 1 }] },
            { qcchSegments: [{ type: '起', startPosition: 0, endPosition: 1 }] },
        ];

        integration.normalizeSegmentPositions(results, 2);

        const first = (results[0].qcchSegments as Array<{ startPosition: number; endPosition: number }>)[0];
        const second = (results[1].qcchSegments as Array<{ startPosition: number; endPosition: number }>)[0];
        expect(first.startPosition).toBe(0);
        expect(first.endPosition).toBe(0.5);
        expect(second.startPosition).toBe(0.5);
        expect(second.endPosition).toBe(1);
    });

    it('跨块的区间单调递增、不重叠（这是「第1-1574章」问题的直接反面）', () => {
        const integration = makeIntegration();
        const results = Array.from({ length: 4 }, () => ({
            qcchSegments: [
                { type: '起', startPosition: 0, endPosition: 0.25 },
                { type: '承', startPosition: 0.25, endPosition: 0.5 },
                { type: '转', startPosition: 0.5, endPosition: 0.75 },
                { type: '合', startPosition: 0.75, endPosition: 1 },
            ],
        }));

        integration.normalizeSegmentPositions(results, 4);

        const all: Array<{ s: number; e: number }> = [];
        for (const r of results) {
            for (const seg of r.qcchSegments as Array<{ startPosition: number; endPosition: number }>) {
                all.push({ s: seg.startPosition, e: seg.endPosition });
            }
        }
        // 16 条区间严格递增
        for (let i = 1; i < all.length; i += 1) {
            expect(all[i].s).toBeGreaterThanOrEqual(all[i - 1].e - 1e-9);
        }
        expect(all[0].s).toBe(0);
        expect(all[all.length - 1].e).toBe(1);
    });

    it('rhythmUnits 也一起换算', () => {
        const integration = makeIntegration();
        const results = [
            { rhythmUnits: [{ level: 'chapter', startPosition: 0, endPosition: 1 }] },
            { rhythmUnits: [{ level: 'chapter', startPosition: 0, endPosition: 1 }] },
        ];

        integration.normalizeSegmentPositions(results, 2);

        const first = (results[0].rhythmUnits as Array<{ startPosition: number; endPosition: number }>)[0];
        expect(first.endPosition).toBe(0.5);
    });

    it('单块（不分段）时数值不变', () => {
        const integration = makeIntegration();
        const results = [
            { qcchSegments: [{ type: '起', startPosition: 0.2, endPosition: 0.4 }] },
        ];

        integration.normalizeSegmentPositions(results, 1);

        const seg = (results[0].qcchSegments as Array<{ startPosition: number; endPosition: number }>)[0];
        expect(seg.startPosition).toBe(0.2);
        expect(seg.endPosition).toBe(0.4);
    });

    it('缺字段/非数组时安全跳过，不抛错', () => {
        const integration = makeIntegration();
        const results: Array<Record<string, unknown>> = [
            {},
            { qcchSegments: null },
            { rhythmUnits: 'not-an-array' },
            { qcchSegments: [null, { type: '起' }] },
        ];
        expect(() => integration.normalizeSegmentPositions(results, 4)).not.toThrow();
    });
});
