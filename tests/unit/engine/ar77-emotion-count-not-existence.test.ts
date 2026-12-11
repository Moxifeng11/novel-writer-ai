/**
 * ar77-emotion-count-not-existence.test.ts — 情绪判定不能「有即定」（AR77 缺陷 200）
 *
 * ## 实测证据（修复前）
 *
 * ```ts
 * const positivePatterns = /(喜悦|开心|高兴|幸福|温暖|希望|...)/;
 * if (positivePatterns.test(text)) {
 *   valence = 'positive'; dominantEmotion = '喜悦'; intensity += 20;
 * } else if (negativePatterns.test(text)) { ... }
 * ```
 *
 * `.test()` 只判**有无**，且 `if/else if` 让 positive 有固定优先级：
 *
 * | 输入 | 判定 | 问题 |
 * |---|---|---|
 * | 她死在他怀里，他痛苦得无法呼吸，绝望淹没了他 | negative/悲伤 | 正确 |
 * | 她死在他怀里，他痛苦得无法呼吸，绝望淹没了他，**但他心里还留着一丝希望** | **positive/喜悦** | 一个「希望」压过整段死亡与绝望 |
 *
 * 这是本阶段最严重的一条：情绪曲线的 `valence` 直接进分析报告。
 *
 * ## 修法
 *
 * 三个词表各自**计数**，取命中数最多者；平票时按
 * `negative > tension > positive` 排（悲剧基调优先，避免被单字翻盘）。
 *
 * 顺带修掉张力信号的重复加分：旧实现 tension 既在 if/else 链里
 * 又单独 `if (tensionPatterns.test)` 加 25，会重复。
 *
 * ## 本测试锁什么
 *
 * 1. 「一个希望」不再翻盘整段悲剧；
 * 2. 纯悲剧仍是 negative/悲伤；
 * 3. 真喜悦仍判 positive；
 * 4. 纯张力判 negative/紧张；
 * 5. 平票时悲剧优先；
 * 6. 张力不重复加分（intensity 不因重复判断溢出）。
 */
import { describe, expect, it } from 'vitest';
import { AnalysisReportEngine } from '@/engine/analysis-report-engine';

type Segment = { valence: string; dominantEmotion: string; intensity: number };

function makeEngine(): { analyzeEmotionSegment(t: string, i: number, s: number): Promise<Segment> } {
    return new AnalysisReportEngine({} as never, { callAI: async () => ({ content: '[]' }) } as never, {} as never) as unknown as {
        analyzeEmotionSegment(t: string, i: number, s: number): Promise<Segment>;
    };
}

async function seg(text: string): Promise<Segment> {
    return makeEngine().analyzeEmotionSegment(text, 0, 0);
}

describe('AR77 缺陷 200：情绪判定要计数，不要「有即定」', () => {
    it('「一个希望」不再翻盘整段悲剧', async () => {
        const r = await seg(
            '她死在他怀里，他痛苦得无法呼吸，绝望淹没了他，但他心里还留着一丝希望。',
        );
        expect(r.valence).toBe('negative');
        expect(r.dominantEmotion).toBe('悲伤');
    });

    it('纯悲剧仍是 negative / 悲伤', async () => {
        const r = await seg('她死在他怀里，他痛苦得无法呼吸，绝望像潮水一样淹没了他。悲伤，仇恨。');
        expect(r.valence).toBe('negative');
        expect(r.dominantEmotion).toBe('悲伤');
    });

    it('真喜悦仍判 positive / 喜悦', async () => {
        const r = await seg('他开心地笑了，心里充满幸福和满足，温暖的感觉涌上来。');
        expect(r.valence).toBe('positive');
        expect(r.dominantEmotion).toBe('喜悦');
    });

    it('纯张力判 negative / 紧张', async () => {
        const r = await seg('敌人追杀而来，厮杀声四起，危机逼近，对峙一触即发。');
        expect(r.valence).toBe('negative');
        expect(r.dominantEmotion).toBe('紧张');
    });

    it('平票时悲剧优先（不被单字翻盘）', async () => {
        // 1 个「希望」 vs 1 个「绝望」→ 应为 negative
        const r = await seg('绝望之中还剩一丝希望。');
        expect(r.valence).toBe('negative');
    });

    it('无情绪无张力 → neutral / 平静', async () => {
        const r = await seg('他推开门，走了进去，屋里很暗。');
        expect(r.valence).toBe('neutral');
        expect(r.dominantEmotion).toBe('平静');
    });

    it('张力不重复加分（intensity 不溢出）', async () => {
        const r = await seg('战斗，厮杀，追杀，逃亡，对峙，危机，危险。');
        expect(r.intensity).toBeLessThanOrEqual(100);
    });
});
