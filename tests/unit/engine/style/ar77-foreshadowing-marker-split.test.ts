/**
 * ar77-foreshadowing-marker-split.test.ts — 省略号不是伏笔（AR77 缺陷 180）
 *
 * ## 真实数据（《莽荒纪》全本 3,655,346 汉字）
 *
 * ```
 * '……'   13,962 次   ← 对话省略号
 * '伏笔'       1 次
 * '暗示'       3 次
 * '预示'       1 次
 * ────────────────────
 * 旧口径「伏笔标记」合计 13,968，每千字 3.82
 * 真伏笔词只占 5 个 → 99.96% 是标点
 * ```
 *
 * `FORESHADOWING_MARKERS` 原本是：
 * ```ts
 * ['...', '……', '（注：', '(注:', '【注】', '※', '†', '伏笔', '暗示', '预示']
 * ```
 * 于是 `tension.description` 输出「伏笔标记较多」，
 * 并注入写作提示词（`v2-feature-section.ts:62`「伏笔 3.8/千字」）。
 *
 * ## 修法
 *
 * 1. 拆表：`FORESHADOWING_MARKERS` 只留真伏笔词与显式批注；
 *    省略号移到 `ELLIPSIS_MARKERS`，单独统计为 `ellipsisMarkerCount`。
 * 2. 结论文案从「伏笔标记较多」改为「有显式伏笔提示」，阈值从 1/千字
 *    改为 > 0（真伏笔词在长篇里本来就极少）。
 * 3. `ellipsisMarkerCount` 接入 `TensionStats` 与写作提示词摘要（R-T8：
 *    产出必须有消费方）。
 *
 * ## 本测试锁什么
 *
 * 1. 纯对白省略号文本：`foreshadowingMarkerCount === 0`，`ellipsisMarkerCount > 0`；
 * 2. 显式批注标记：「（注：」「【注】」计入伏笔提示，不计入省略；
 * 3. 直说词（伏笔/暗示/预示）计入伏笔提示；
 * 4. 描述文案不再出现「伏笔标记较多」；
 * 5. 写作提示词摘要把两个量分开报。
 */
import { describe, expect, it } from 'vitest';
import { StyleFeaturesAnalyzerV2 } from '@/engine/style/style-features-v2';
import { summarizeV2Dimension } from '@/engine/style/v2-feature-section';
import type { TensionStats } from '@/engine/style/style-dimensions-v2';

/** 造一段纯对话省略号文本（模拟真实网文的对白密度） */
function ellipsisHeavyText(rounds: number): string {
    const block = [
        '“你……你说什么……”他愣住了。',
        '“我……我也不知道……”她低下头。',
        '“那……那我们怎么办……”',
        '他沉默了很久，才说：“……走吧。”',
    ].join('\n\n');
    return Array.from({ length: rounds }, () => block).join('\n\n');
}

describe('AR77 缺陷 180：省略号不能算伏笔', () => {
    it('纯对白省略号：伏笔提示为 0，省略号密度 > 0', async () => {
        const decon = new StyleFeaturesAnalyzerV2();
        const result = await decon.analyze(ellipsisHeavyText(8));
        const tension = result.features.tension;

        // 旧实现会得到 foreshadowingMarkerCount > 0（把 …… 算伏笔）
        expect(tension.foreshadowingMarkerCount).toBe(0);
        // 省略号应当被单独统计到
        expect(tension.ellipsisMarkerCount).toBeGreaterThan(0);
    });

    it('显式批注标记算伏笔提示，不算省略', async () => {
        const decon = new StyleFeaturesAnalyzerV2();
        const text = '他转身离开。（注：此处为伏笔，后文会揭晓）\n\n他走了很远。';
        const result = await decon.analyze(text);
        const tension = result.features.tension;

        expect(tension.foreshadowingMarkerCount).toBeGreaterThan(0);
        expect(tension.ellipsisMarkerCount).toBe(0);
    });

    it('直说词（伏笔/暗示/预示）算伏笔提示', async () => {
        const decon = new StyleFeaturesAnalyzerV2();
        const text = '这是一处伏笔。作者在这里留下暗示，预示了后来的结局。';
        const result = await decon.analyze(text);
        expect(result.features.tension.foreshadowingMarkerCount).toBeGreaterThan(0);
    });

    it('描述文案不再出现「伏笔标记较多」', async () => {
        const decon = new StyleFeaturesAnalyzerV2();
        const result = await decon.analyze(ellipsisHeavyText(8));
        expect(result.features.tension.description).not.toContain('伏笔标记较多');
    });

    it('真伏笔提示出现时，文案说「有显式伏笔提示」', async () => {
        const decon = new StyleFeaturesAnalyzerV2();
        const text = '这是一处伏笔。（注：后文回收）\n\n他终于明白了。';
        const result = await decon.analyze(text);
        expect(result.features.tension.description).toContain('有显式伏笔提示');
    });

    it('写作提示词摘要把伏笔与省略分开报（R-T8：新字段必须被消费）', () => {
        const stats: TensionStats = {
            suspenseDensity: 2,
            conflictFrequency: 1.5,
            turningPointDensity: 1,
            foreshadowingMarkerCount: 0.01,
            ellipsisMarkerCount: 3.8,
            climaxDistribution: { early: 0.2, middle: 0.5, late: 0.3 },
            description: '',
            samples: [],
            status: 'complete',
        };
        const summary = summarizeV2Dimension('tension', stats);
        expect(summary).toContain('伏笔提示');
        expect(summary).toContain('省略');
        // 省略号密度必须出现（否则新字段又是死字段）
        expect(summary).toContain('3.8');
    });

    it('空文本不崩，两个新字段都是 0', async () => {
        const decon = new StyleFeaturesAnalyzerV2();
        const result = await decon.analyze('   ');
        const tension = result.features.tension;
        expect(tension.foreshadowingMarkerCount).toBe(0);
        expect(tension.ellipsisMarkerCount).toBe(0);
    });
});
