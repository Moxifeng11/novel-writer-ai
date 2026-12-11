/**
 * ar77-setting-conflict-not-genre.test.ts — 题材混合不是设定冲突（AR77 缺陷 197）
 *
 * ## 真实现象（带 settingKeywords 时实测）
 *
 * ```ts
 * const detectedSettings: string[] = [...(this.structuredContradictions ?? [])];
 * if (detectedSettings.length === 0) {
 *   for (const { pattern, setting } of SETTING_CONTRADICTION_PATTERNS) {
 *     if (pattern.test(text)) detectedSettings.push(setting);
 *   }
 * }
 * ...
 * if (detectedSettings.length >= 2) {
 *   contradictionScore = 60;
 *   issues.push(`检测到多种世界观元素：${detectedSettings.join('、')}，可能存在设定冲突`);
 * }
 * ```
 *
 * 输入一段**都市修仙**正文（手机 + 灵力 + 写字楼 + 金丹 + 汽车）：
 *
 * ```
 * score: 36 / level: warning
 * issues: ["检测到多种世界观元素：现代科技、修仙修真，可能存在设定冲突"]
 * settingCoverage: "100%"   ← 两词都命中，覆盖度满分
 * ```
 *
 * **题材混合被当成错误**。都市修仙、穿越文、跨界作品全都会中招，
 * 而 `settingCoverage: 100%` 与 `score: 36 / warning` 本身自相矛盾。
 *
 * ## 修法
 *
 * 词表降级为**描述**：`describedSettings` 只记录「本章涉及哪些世界观元素」；
 * 冲突判定只认上游的结构化矛盾（`structuredContradictions`）。
 *
 * ## 顺带核实（R4 的一条说法）
 *
 * R4 称「穿越/都市修仙必报设定冲突」。在当前代码里，
 * 未设置 `settingKeywords` 时 `evaluateSetting` 会**提前返回**
 *（`details.note = '未设置世界观设定关键词'`），词表根本不跑。
 * 所以那条只在用户手动配置了关键词后才成立 —— 修复覆盖了这种情况。
 *
 * ## 本测试锁什么
 *
 * 1. 都市修仙正文不报冲突（score 0 / 一致性良好）；
 * 2. `describedSettings` 仍记录涉及的世界观元素（描述能力保留）；
 * 3. 结构化矛盾仍报 issue（不误伤原有能力）；
 * 4. 未设置关键词时行为不变（提前返回）。
 */
import { describe, expect, it } from 'vitest';
import { PlotDivergenceEngine } from '@/engine/plot-divergence-engine';

/** 都市修仙正文（同时出现现代科技与修仙修真元素） */
function buildUrbanCultivationText(): string {
    return [
        '他掏出手机看了一眼时间，然后运转灵力，感受着体内真气的流动。',
        '这个都市里，修仙者与普通人共存，他必须小心隐藏自己的修为。',
        '他把手机揣进兜里，御剑飞向远处的写字楼，金丹在丹田里缓缓旋转。',
        '楼下是车水马龙的街道，汽车鸣笛声不绝，而他已在百米高空。',
        '他想起师父说过，修真之人不该插手凡俗事务，可这城市里到处是丹药的气息。',
    ].join('\n').repeat(3);
}

describe('AR77 缺陷 197：题材混合不是设定冲突', () => {
    it('都市修仙正文不报设定冲突', () => {
        const engine = new PlotDivergenceEngine({ settingKeywords: ['修仙', '都市'] });
        const r = engine.evaluate(buildUrbanCultivationText());
        const setting = r.settingDivergence;
        expect(setting.issues.filter(i => i.includes('设定冲突'))).toEqual([]);
        expect(setting.score).toBe(0);
        expect(setting.level).toBe('normal');
    });

    it('describedSettings 仍记录涉及的世界观元素（描述能力保留）', () => {
        const engine = new PlotDivergenceEngine({ settingKeywords: ['修仙', '都市'] });
        const r = engine.evaluate(buildUrbanCultivationText());
        const described = String(r.settingDivergence.details.describedSettings ?? '');
        expect(described).toContain('现代科技');
        expect(described).toContain('修仙修真');
    });

    it('结构化矛盾仍报 issue（不误伤原有能力）', () => {
        const engine = new PlotDivergenceEngine({
            settingKeywords: ['修仙'],
            structuredContradictions: ['第3章说主角不会飞，第7章却御剑而行'],
        });
        const r = engine.evaluate(buildUrbanCultivationText());
        const issues = r.settingDivergence.issues;
        expect(issues.some(i => i.includes('结构化设定矛盾'))).toBe(true);
        expect(issues.some(i => i.includes('不会飞'))).toBe(true);
    });

    it('未设置 settingKeywords 时提前返回（行为不变）', () => {
        const engine = new PlotDivergenceEngine();
        const r = engine.evaluate(buildUrbanCultivationText());
        expect(r.settingDivergence.details.note).toBe('未设置世界观设定关键词');
        expect(r.settingDivergence.issues).toEqual([]);
    });

    it('单一世界观（纯修仙）也不报冲突', () => {
        const text = [
            '他运转灵力，感受着真气的流动，金丹在丹田里缓缓旋转。',
            '御剑飞过山峦，远处是修仙者的宗门。',
            '丹药的气息从山谷里飘来，他加快了脚步。',
        ].join('\n').repeat(4);
        const engine = new PlotDivergenceEngine({ settingKeywords: ['修仙'] });
        const r = engine.evaluate(text);
        expect(r.settingDivergence.issues.filter(i => i.includes('设定冲突'))).toEqual([]);
    });
});
