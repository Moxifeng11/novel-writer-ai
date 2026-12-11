/**
 * ar77-emotion-curve-false-positive.test.ts — 情绪曲线三处「名单即结论」（AR77 缺陷 199）
 *
 * ## 实测证据（修复前）
 *
 * ```ts
 * { emotion: 'joy',      pattern: /...轻松|平静|安宁.../g },
 * { emotion: 'surprise', pattern: /惊讶|震惊|意外|吃惊|错愕|愕然|突然/g },
 * const intensity = bestHits === 0 ? 50 : Math.min(100, 40 + bestHits * 12);
 * ```
 *
 * | 输入 | 判定 | 实际 |
 * |---|---|---|
 * | 他突然站起来，走向门口 | **surprise(100)** | 「突然」是动作起始标记，不是惊讶 |
 * | 他平静地坐着，什么也不想 | **joy(100)** | 「平静」是低唤醒中性，不是喜悦 |
 * | 他一点也不悲伤，反而觉得轻松 | joy(100) | 否定词被忽略（结果恰好对，但理由错） |
 *
 * 而 `emotion-curve-analyzer` 的输出直接喂给 `quality-score-engine.evaluateEmotion`：
 * `dominantEmotion` / `arcType` / `volatility` 全部来自这个词表 argmax。
 *
 * ## 修法
 *
 * 1. **去掉「突然」**：惊讶只认 `惊讶/震惊/意外/吃惊/错愕/愕然`；
 * 2. **去掉「平静/安宁」**：低唤醒中性，归入 neutral；
 * 3. **否定前缀**：命中词前 3 字内有 `不/没/无/别/未` 则跳过该次命中；
 * 4. **强度按命中数分段**（1-2 → 60 / 3-5 → 80 / 6+ → 95），
 *    不再用 `40 + hits×12` 线性放大（旧公式让 5 个「开心」和 5 个「悲伤」都得 100）。
 *
 * ## 本测试锁什么
 *
 * 1. 「突然」不产生 surprise；
 * 2. 「平静」不产生 joy；
 * 3. 「一点也不悲伤」不产生 sadness；
 * 4. 真情绪词仍能识别（不误伤）；
 * 5. 强度不再是线性 100。
 */
import { describe, expect, it } from 'vitest';
import { EmotionCurveAnalyzer } from '@/engine/emotion-curve-analyzer';

/** 文本要够长才会分段（analyze 对短文本返回空 points） */
const LONG = (s: string) => s.repeat(20);

async function dominantOf(text: string): Promise<string> {
    const r = await new EmotionCurveAnalyzer().analyze(LONG(text));
    return r.dominantEmotion;
}

async function pointsOf(text: string): Promise<Array<{ emotion: string; intensity: number }>> {
    const r = await new EmotionCurveAnalyzer().analyze(LONG(text));
    return r.points;
}

describe('AR77 缺陷 199：情绪曲线的三处误判', () => {
    it('「突然」不再被判惊讶', async () => {
        const d = await dominantOf('他突然站起来，走向门口。');
        expect(d).not.toBe('surprise');
    });

    it('「平静」不再被判喜悦', async () => {
        const d = await dominantOf('他平静地坐着，什么也不想。');
        expect(d).not.toBe('joy');
    });

    it('「一点也不悲伤」不产生 sadness', async () => {
        const points = await pointsOf('他一点也不悲伤，反而觉得轻松。');
        expect(points.every(p => p.emotion !== 'sadness')).toBe(true);
    });

    it('「并不恐惧」不产生 fear', async () => {
        const points = await pointsOf('他并不恐惧，只是有些疲惫。');
        expect(points.every(p => p.emotion !== 'fear')).toBe(true);
    });

    it('真惊讶仍能识别（不误伤）', async () => {
        const d = await dominantOf('他惊讶地看着眼前的一切，震惊得说不出话。');
        expect(d).toBe('surprise');
    });

    it('真悲伤仍能识别', async () => {
        const d = await dominantOf('他感到深深的悲伤和绝望，孤独笼罩着他。');
        expect(d).toBe('sadness');
    });

    it('真喜悦仍能识别', async () => {
        const d = await dominantOf('他开心地笑了，心里充满幸福和满足。');
        expect(d).toBe('joy');
    });

    it('强度不再是线性 100（命中数分段）', async () => {
        // 单个情绪词只应得到 60 分档，不是 100
        const points = await pointsOf('他开心地笑了。');
        expect(points[0].intensity).toBeLessThan(100);
        expect(points[0].intensity).toBeGreaterThanOrEqual(50);
    });

    it('无情绪词 → neutral(50)', async () => {
        const points = await pointsOf('他推开门，走了进去，屋里很暗。');
        expect(points[0].emotion).toBe('neutral');
        expect(points[0].intensity).toBe(50);
    });
});
