/**
 * ar77-scene-location-preposition.test.ts — 「在」不能当地点证据（AR77 缺陷 183）
 *
 * ## 真实数据（《莽荒纪》前 50 万字）
 *
 * ```
 * 地点词合计命中 3,276 次
 *   其中「在」3,104 次 = 94.7%
 *   真地点名词（房间/大厅/山洞/森林/街道…）只有 172 次
 *
 * locationScore = min(100, count × 15)  →  100（阈值 30，满格）
 * distributionScore：三段都含「在」→ 恒 100
 * ```
 *
 * 后果：「场景地点描写不足」这条建议**永远不会触发**，
 * 而 scene 维度的 0.15 权重永远满分——完成度被人为抬高。
 *
 * ## 修法
 *
 * 把「在」从关键词表移出，改成结构判据 `在 + 处所名词`：
 * - 「在房间里」✓
 * - 「在山顶上」✓
 * - 「他在看」✗
 *
 * ## 本测试锁什么
 *
 * 1. 纯虚词「在」不再贡献地点分；
 * 2. 「在 + 处所」仍能贡献；
 * 3. 显式地点动词/名词仍能贡献；
 * 4. 无地点描写的文本会触发「场景地点描写不足」建议（旧实现永不触发）。
 */
import { describe, expect, it } from 'vitest';
import { PlotCompletionEngine } from '@/engine/plot-completion-engine';

/** 大量含「在」但无地点描写的文本（模拟正常中文叙述） */
const FUNCTIONAL_ZAI_TEXT = [
  '他在想这件事，觉得有些不对劲。',
  '我在等你回来，你却在躲避。',
  '刀在桌上放着，没有人动它。',
  '她在这里站了很久，心里很乱。',
].join('\n\n').repeat(8);

/** 有明确地点描写的文本 */
const LOCATION_TEXT = [
  '他走进那座宫殿，大厅里空无一人。',
  '穿过森林，来到山谷深处，河畔的风很冷。',
  '他坐在房间里，望着窗外的街道。',
].join('\n\n').repeat(8);

describe('AR77 缺陷 183：「在」不能充当场景地点证据', () => {
    it('纯「在」文本不再把地点分拉满', () => {
        const engine = new PlotCompletionEngine();
        const result = engine.evaluate(FUNCTIONAL_ZAI_TEXT);
        const scene = result.sceneCompletion;
        const locationMentions = Number(scene.details.locationMentions ?? 0);
        // 旧实现：每句一个「在」，50 万字量级直接 100 分
        // 新实现：只认「在 + 处所」，这段里只有「在这里」算
        expect(locationMentions).toBeLessThan(20);
    });

    it('无地点描写的文本会触发「场景地点描写不足」建议', () => {
        const engine = new PlotCompletionEngine();
        // 构造完全无地点词的文本
        const noLocation = '他想了很多，最后决定放弃。她笑了笑，没有回答。\n\n'.repeat(10);
        const result = engine.evaluate(noLocation);
        const hasLocationSuggestion = result.sceneCompletion.suggestions
            .some(s => s.includes('地点') || s.includes('位置'));
        expect(hasLocationSuggestion).toBe(true);
    });

    it('真地点描写仍能拿高分（不误伤）', () => {
        const engine = new PlotCompletionEngine();
        const result = engine.evaluate(LOCATION_TEXT);
        const locationMentions = Number(result.sceneCompletion.details.locationMentions ?? 0);
        expect(locationMentions).toBeGreaterThan(5);
        // 不应触发「地点不足」
        const hasLocationSuggestion = result.sceneCompletion.suggestions
            .some(s => s.includes('地点描写不足'));
        expect(hasLocationSuggestion).toBe(false);
    });

    it('「在 + 处所」结构能被识别', () => {
        const engine = new PlotCompletionEngine();
        const text = [
            '他在房间里坐下。',
            '她在山谷中行走。',
            '刀在桌上放着。',
            '他们在城门外等候。',
        ].join('\n\n').repeat(10);
        const result = engine.evaluate(text);
        const locationMentions = Number(result.sceneCompletion.details.locationMentions ?? 0);
        expect(locationMentions).toBeGreaterThan(10);
    });

    it('句末「在」不被误算（他在看。）', () => {
        const engine = new PlotCompletionEngine();
        const text = '他在看。我在想。她在等。\n\n'.repeat(15);
        const result = engine.evaluate(text);
        const locationMentions = Number(result.sceneCompletion.details.locationMentions ?? 0);
        expect(locationMentions).toBe(0);
    });
});
