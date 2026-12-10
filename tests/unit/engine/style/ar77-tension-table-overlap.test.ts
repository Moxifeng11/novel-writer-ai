/**
 * ar77-tension-table-overlap.test.ts — 张力三表不能重复计同一 token（AR77 缺陷 189）
 *
 * ## 实测证据
 *
 * `SUSPENSE_WORDS` 里混进了 11 个**转折连词**：
 * ```
 * 然而 · 但是 · 可是 · 不过 · 只是 · 倒是 · 却 · 竟然 · 居然 · 岂料 · 谁知
 * ```
 * 它们同时在 `TURNING_POINT_WORDS` 里 → 同一个 token 被数两次：
 * 一次抬高 `suspenseDensity`，一次抬高 `turningPointDensity`，
 * 两者都进 `calculateClimaxDistribution` 的段落张力值。
 *
 * 于是「然而」重复出现的段落，张力被双倍放大 → 高潮位置判定偏移。
 *
 * ## 修法
 *
 * 转折归转折，悬念归悬念。悬念表只留真正的悬念信号：
 * - 突发性：突然/忽然/猛然/骤然/陡然/瞬间/霎时/刹那
 * - 悬念名词：谜/谜团/秘密/隐情/玄机/蹊跷
 * - 意外：想不到/没想到/果然/不出所料
 *
 * ## 同时修的第二个问题
 *
 * `PROPER_NOUN_MARKERS` 是 30 个**单字**（宗/门/派/阁/楼…），
 * 旧实现直接数它们的出现次数当「专有名词数」。
 * 《莽荒纪》前 50 万字实测 4,718 次 = 13.3/千字，而结论阈值是 5/千字
 * → 「专有名词密集」恒定触发。
 *
 * 改为名字形态判据：后缀前一个字必须是实词（不是虚词/数量词/代词）。
 * 实测降到 3,017 次 = 8.53/千字（降 36%），仍是密集但那是真实分布。
 */
import { describe, expect, it } from 'vitest';
import { StyleFeaturesAnalyzerV2 } from '@/engine/style/style-features-v2';

describe('AR77 缺陷 189：张力三表不重叠', () => {
    it('转折连词不再同时抬高悬念密度', async () => {
        const decon = new StyleFeaturesAnalyzerV2();
        // 只有转折连词，没有悬念信号
        const turningOnly = '然而他走了。但是他没回头。可是天已经黑了。\n\n'.repeat(20);
        const result = await decon.analyze(turningOnly);
        const tension = result.features.tension;
        // 转折密度应当 > 0（识别到了转折）
        expect(tension.turningPointDensity).toBeGreaterThan(0);
        // 悬念密度应当为 0（这些不是悬念）
        expect(tension.suspenseDensity).toBe(0);
    });

    it('真悬念信号仍被识别', async () => {
        const decon = new StyleFeaturesAnalyzerV2();
        const suspenseOnly = '突然，门开了。他猛然回头，看到一个模糊的谜团。\n\n'.repeat(20);
        const result = await decon.analyze(suspenseOnly);
        expect(result.features.tension.suspenseDensity).toBeGreaterThan(0);
    });
});

describe('AR77 缺陷 189：专名不能靠单字数', () => {
    it('虚词 + 后缀不算专名（的城 / 一座山 / 这座门）', async () => {
        const decon = new StyleFeaturesAnalyzerV2();
        // 判据层面直接验证（比走完整 analyze 更精确）：
        // 「的X」「一座X」「这座X」都不该算专名
        const internals = decon as unknown as { countProperNouns(text: string): number };
        expect(internals.countProperNouns('他的门')).toBe(0);
        expect(internals.countProperNouns('一座山')).toBe(0);
        expect(internals.countProperNouns('这座宫殿')).toBe(0);
        // 真专名仍算
        expect(internals.countProperNouns('青云宗')).toBe(1);
        expect(internals.countProperNouns('天墉城')).toBe(1);
    });

    it('「专有名词密集」不再是定性结论（阈值 5 → 20，且措辞降级）', async () => {
        const decon = new StyleFeaturesAnalyzerV2();
        const text = '他走在路上，风从背后吹来。远处的云压得很低。\n\n'.repeat(20);
        const result = await decon.analyze(text);
        // 旧实现只要 > 5/千字 就断言「专有名词密集」，噪声也照报
        expect(result.features.infoDensity.description).not.toContain('专有名词密集');
    });

    it('真专名仍被识别（青云宗 / 天墉城 / 黑风寨）', async () => {
        const decon = new StyleFeaturesAnalyzerV2();
        const properNounText = [
            '青云宗的山门就在眼前。',
            '天墉城的城墙高得吓人。',
            '黑风寨的寨主姓王。',
            '他从落霞谷一路走到白帝城。',
        ].join('\n\n').repeat(12);
        const result = await decon.analyze(properNounText);
        const density = result.features.infoDensity.properNounDensity;
        expect(density).toBeGreaterThan(0);
    });

    it('专名密度不再恒定超过「密集」阈值', async () => {
        const decon = new StyleFeaturesAnalyzerV2();
        // 纯叙述，几乎没有专名
        const narrative = '他走在路上，风从背后吹来。远处的云压得很低。他想起昨天的事。\n\n'.repeat(25);
        const result = await decon.analyze(narrative);
        const density = result.features.infoDensity.properNounDensity;
        expect(density).toBeLessThan(5);
    });
});
