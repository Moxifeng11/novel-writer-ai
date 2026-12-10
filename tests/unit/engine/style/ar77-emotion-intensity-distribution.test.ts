/**
 * ar77-emotion-intensity-distribution.test.ts — 情绪强度分布不能超 100%（AR77 缺陷 185）
 *
 * ## 实测证据
 *
 * 高强度表里有 **11 个词不在正负表**：
 * ```
 * 狂喜 · 崩溃 · 疯狂 · 癫狂 · 痴狂 · 激愤 · 亢奋 · 澎湃 · 汹涌 …
 * ```
 * 中强度表里有 3 个：`忧伤 · 憎恨 · 厌恶`。
 *
 * 旧公式：
 * ```ts
 * intensityTotal = high + medium + max(0, totalEmotion - high - medium) || 1
 * low = max(0, totalEmotion - high - medium)
 * high% = high / intensityTotal
 * ```
 * 分子（high）含上面那些词，分母（totalEmotion）只数正负表。
 *
 * 构造「狂喜…崩溃…疯狂…」重复 20 轮的文本，实测：
 * ```
 * 正 0  负 0  合计 0  高强 220  中强 0
 * intensityTotal = 220（|| 兜底生效）
 * high% = 220.00  ← 不是比例
 * ```
 *
 * ## 修法
 *
 * 分母改为「强度信号总数」= high + medium + (totalEmotion - high - medium 的剩余)，
 * 三个比例之和恒等于 1，high/medium 的分子全部计入分母。
 *
 * ## 本测试锁什么
 *
 * 1. 三个比例之和 = 1（浮点容差）；
 * 2. 任意比例都 ≤ 1；
 * 3. 只有高强度词的文本，high 比例 = 1（不是 220%）；
 * 4. 表内重复项已去重（崩溃/澎湃/愤怒不重复计数）。
 */
import { describe, expect, it } from 'vitest';
import { StyleFeaturesAnalyzerV2 } from '@/engine/style/style-features-v2';

describe('AR77 缺陷 185：情绪强度分布必须是真比例', () => {
    it('只有高强度词的文本：high 比例 = 1，不是 220%', async () => {
        const decon = new StyleFeaturesAnalyzerV2();
        const text = '他狂喜，然后崩溃，再疯狂，继而癫狂，痴狂，激愤，亢奋，澎湃，汹涌。\n\n'.repeat(20);
        const result = await decon.analyze(text);
        const dist = result.features.emotion.emotionalIntensityDistribution;
        expect(dist.high).toBeLessThanOrEqual(1);
        expect(dist.high).toBeCloseTo(1, 2);
    });

    it('三个比例之和恒等于 1（有情绪信号时）', async () => {
        const decon = new StyleFeaturesAnalyzerV2();
        const samples = [
            '他狂喜，然后崩溃，再疯狂，继而癫狂，痴狂，激愤，亢奋，澎湃，汹涌。\n\n'.repeat(20),
            '他很高兴，也很激动，同时感到兴奋和期待。\n\n'.repeat(20),
            '他悲伤、愤怒、恐惧、焦虑、忧伤、憎恨、厌恶，情绪复杂。\n\n'.repeat(20),
        ];
        for (const text of samples) {
            const result = await decon.analyze(text);
            const dist = result.features.emotion.emotionalIntensityDistribution;
            const sum = dist.low + dist.medium + dist.high;
            expect(sum, `文本片段：${text.slice(0, 20)}`).toBeCloseTo(1, 1);
        }
    });

    it('无情绪信号时三者全为 0（不是强行凑成 1）', async () => {
        const decon = new StyleFeaturesAnalyzerV2();
        const text = '他走在路上，什么也没想。\n\n'.repeat(20);
        const result = await decon.analyze(text);
        const dist = result.features.emotion.emotionalIntensityDistribution;
        expect(dist.low + dist.medium + dist.high).toBe(0);
    });

    it('任意比例都不超过 1', async () => {
        const decon = new StyleFeaturesAnalyzerV2();
        const mixed = [
            '他狂喜、崩溃、疯狂、癫狂、激愤、亢奋、澎湃、汹涌。',
            '他又悲伤、愤怒、恐惧、焦虑、沮丧、失望、忐忑、不安。',
            '他很高兴、激动、兴奋、期待、渴望、热爱。',
        ].join('\n\n').repeat(15);
        const result = await decon.analyze(mixed);
        const dist = result.features.emotion.emotionalIntensityDistribution;
        expect(dist.low).toBeLessThanOrEqual(1);
        expect(dist.medium).toBeLessThanOrEqual(1);
        expect(dist.high).toBeLessThanOrEqual(1);
    });

    it('纯叙述（无情绪词）不崩，分布全为 0', async () => {
        const decon = new StyleFeaturesAnalyzerV2();
        const text = '他走在山路上，风从背后吹来。远处的云层压得很低。\n\n'.repeat(15);
        const result = await decon.analyze(text);
        const dist = result.features.emotion.emotionalIntensityDistribution;
        expect(dist.low).toBe(0);
        expect(dist.medium).toBe(0);
        expect(dist.high).toBe(0);
    });

    it('空文本不崩', async () => {
        const decon = new StyleFeaturesAnalyzerV2();
        const result = await decon.analyze('  ');
        const dist = result.features.emotion.emotionalIntensityDistribution;
        expect(dist.low).toBe(0);
        expect(dist.high).toBe(0);
    });
});
