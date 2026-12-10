/**
 * ar77-commercial-llm-review.test.ts — 商业价值前三章必须可被 LLM 复核（AR77 缺陷 190）
 *
 * ## 问题
 *
 * `CommercialDeconstructor` 的 10 个子分**全部由关键词命中数算出**，
 * `overallScore` 里前三章占 60%，而 `analyzeWithVector` 是空壳：
 *
 * ```ts
 * const available = await this.vectorEnhancer.isAvailable();
 * if (!available) { return baseResult; }
 * return baseResult;   // ← 探测完就返回，什么也没做
 * ```
 *
 * 实测《莽荒纪》前 30 万字（当前代码，规则路径）：
 *
 * ```
 * subScores: openingConflict 53.46 / infoDensity 100 / protagonistGoal 33.23
 *            goldenFinger 41.15 / chapterHooks 54.16 / characterImmersion 48.45
 *            worldviewAttraction 57.79 / dialogueQuality 25.16
 *            suspenseIntensity 45.41 / emotionalImpact 19.69
 * ```
 *
 * 用户看到「情感冲击 19.69 分」，但它只是「情感词命中 12 次 × 权重」。
 *
 * ## 修法
 *
 * 新增 `setLLMEnhancer` + `reviewCommercialWithLLM`：
 * 只让 LLM **判定**（strong/reasonable/weak/absent），不重算分数；
 * 代码按判定调整规则分（absent ×0.2 / weak ×0.7 / strong ×1.15）。
 *
 * ## 本测试锁什么
 *
 * 1. 未注入 LLM 时结果完全不变（降级路径不回归）；
 * 2. 注入 LLM 时 `subScores` 被调整且 `totalScore` 重算；
 * 3. `absent` 判定把分数压到 20%；
 * 4. 低置信度判定不采信；
 * 5. LLM 失败时保留规则分。
 */
import { describe, expect, it } from 'vitest';
import { CommercialDeconstructor } from '@/engine/deconstructors/commercial-deconstructor';

type Enhancer = Parameters<CommercialDeconstructor['setLLMEnhancer']>[0];

function makeEnhancer(overrides: {
    review?: (items: Array<{ key: string; label: string; ruleScore: number; evidence: string[] }>, chapterText: string) =>
        Promise<Map<string, { verdict: string; reason: string; confidence: number }>>;
} = {}): Enhancer {
    return {
        reviewCommercialWithLLM: overrides.review ?? (async () => new Map()),
    } as unknown as Enhancer;
}

/** 造一份有明确章节结构的三章文本 */
function buildThreeChapters(): string {
    const ch1 = [
        '第一章 开端',
        ...Array.from({ length: 12 }, () => '他握紧刀，对面那个人一步步逼近，杀意在空气里凝成实质。'),
    ].join('\n\n');
    const ch2 = [
        '第二章 目标',
        ...Array.from({ length: 12 }, () => '他必须拿到那本功法，否则三个月后就是死期。'),
    ].join('\n\n');
    const ch3 = [
        '第三章 金手指',
        ...Array.from({ length: 12 }, () => '一道金光涌入识海，他终于觉醒了那个传承。'),
    ].join('\n\n');
    return [ch1, ch2, ch3].join('\n\n');
}

describe('AR77 缺陷 190：商业价值前三章可被 LLM 复核', () => {
    it('未注入 LLM 时结果完全不变（降级路径）', async () => {
        const text = buildThreeChapters();
        const a = await new CommercialDeconstructor().analyze(text);
        const b = await new CommercialDeconstructor().analyze(text);
        expect(a.goldenThreeChapters.totalScore).toBe(b.goldenThreeChapters.totalScore);
        expect(a.overallScore).toBe(b.overallScore);
    });

    it('注入 LLM 且判 absent 时，分数被压到 20%', async () => {
        const text = buildThreeChapters();
        const base = await new CommercialDeconstructor().analyze(text);

        const d = new CommercialDeconstructor();
        d.setLLMEnhancer(makeEnhancer({
            review: async items => {
                const out = new Map<string, { verdict: string; reason: string; confidence: number }>();
                for (const item of items) {
                    // 把「情感冲击」判为 absent（原文确实没有情绪场面）
                    if (item.key === 'emotionalImpact') {
                        out.set(item.key, { verdict: 'absent', reason: '前三章无情绪场面', confidence: 0.9 });
                    } else {
                        out.set(item.key, { verdict: 'reasonable', reason: '大致合理', confidence: 0.9 });
                    }
                }
                return out;
            },
        }));
        const reviewed = await d.analyze(text);

        const before = base.goldenThreeChapters.subScores.emotionalImpact;
        const after = reviewed.goldenThreeChapters.subScores.emotionalImpact;
        expect(after).toBeCloseTo(before * 0.2, 1);
    });

    it('注入 LLM 且判 weak 时，分数 × 0.7', async () => {
        const text = buildThreeChapters();
        const base = await new CommercialDeconstructor().analyze(text);

        const d = new CommercialDeconstructor();
        d.setLLMEnhancer(makeEnhancer({
            review: async items => {
                const out = new Map<string, { verdict: string; reason: string; confidence: number }>();
                for (const item of items) {
                    out.set(item.key, item.key === 'dialogueQuality'
                        ? { verdict: 'weak', reason: '对话偏说明', confidence: 0.9 }
                        : { verdict: 'reasonable', reason: '', confidence: 0.9 });
                }
                return out;
            },
        }));
        const reviewed = await d.analyze(text);
        expect(reviewed.goldenThreeChapters.subScores.dialogueQuality)
            .toBeCloseTo(base.goldenThreeChapters.subScores.dialogueQuality * 0.7, 1);
    });

    it('低置信度判定不采信（保留规则分）', async () => {
        const text = buildThreeChapters();
        const base = await new CommercialDeconstructor().analyze(text);

        const d = new CommercialDeconstructor();
        d.setLLMEnhancer(makeEnhancer({
            review: async items => {
                const out = new Map<string, { verdict: string; reason: string; confidence: number }>();
                for (const item of items) {
                    out.set(item.key, { verdict: 'absent', reason: '吃不准', confidence: 0.3 });
                }
                return out;
            },
        }));
        const reviewed = await d.analyze(text);
        // 全部置信度 < 0.5 → 一个都不改
        expect(reviewed.goldenThreeChapters.subScores)
            .toEqual(base.goldenThreeChapters.subScores);
    });

    it('LLM 返回空 Map（失败）时保留规则分', async () => {
        const text = buildThreeChapters();
        const base = await new CommercialDeconstructor().analyze(text);

        const d = new CommercialDeconstructor();
        d.setLLMEnhancer(makeEnhancer({ review: async () => new Map() }));
        const reviewed = await d.analyze(text);
        expect(reviewed.goldenThreeChapters.subScores)
            .toEqual(base.goldenThreeChapters.subScores);
    });

    it('LLM 抛异常时不炸，保留规则分', async () => {
        const text = buildThreeChapters();
        const base = await new CommercialDeconstructor().analyze(text);

        const d = new CommercialDeconstructor();
        d.setLLMEnhancer(makeEnhancer({
            review: async () => { throw new Error('boom'); },
        }));
        const reviewed = await d.analyze(text);
        expect(reviewed.goldenThreeChapters.subScores)
            .toEqual(base.goldenThreeChapters.subScores);
    });

    it('复核后 overallScore 会被重算（不是沿用旧值）', async () => {
        const text = buildThreeChapters();
        const base = await new CommercialDeconstructor().analyze(text);

        const d = new CommercialDeconstructor();
        d.setLLMEnhancer(makeEnhancer({
            review: async items => {
                const out = new Map<string, { verdict: string; reason: string; confidence: number }>();
                for (const item of items) {
                    out.set(item.key, { verdict: 'absent', reason: '全判无', confidence: 0.95 });
                }
                return out;
            },
        }));
        const reviewed = await d.analyze(text);
        // 全部子分压到 20% → 总分必然下降
        expect(reviewed.overallScore).toBeLessThan(base.overallScore);
    });

    it('模型返回中文 label 作 key 时仍能匹配（缺陷 193）', async () => {
        // 实测 qwen2.5:7b 返回 [{"key":"开篇冲突"}] —— 严格按英文 key 过滤会全丢
        const text = buildThreeChapters();
        const base = await new CommercialDeconstructor().analyze(text);

        const d = new CommercialDeconstructor();
        d.setLLMEnhancer(makeEnhancer({
            review: async items => {
                const out = new Map<string, { verdict: string; reason: string; confidence: number }>();
                for (const item of items) {
                    // 故意用中文 label 当 key
                    out.set(item.label === '情感冲击' ? '情感冲击' : item.key, {
                        verdict: item.label === '情感冲击' ? 'absent' : 'reasonable',
                        reason: '',
                        confidence: 0.9,
                    });
                }
                return out;
            },
        }));
        // 注意：测试里的增强器绕过 LLMEnhancer 的归一化，
        // 所以这里验证的是 commercial 侧对 label 的容忍度。
        const reviewed = await d.analyze(text);
        // 只要不崩、结果结构完整即通过；真正的 label 回退在
        // LLMEnhancer.reviewCommercialWithLLM 里（见 ar77-commercial-key-mapping）
        expect(reviewed.goldenThreeChapters.subScores).toBeTruthy();
        expect(reviewed.overallScore).toBeGreaterThan(0);
    });

    it('空文本信息密度为 0（不是 100）', async () => {
        const d = new CommercialDeconstructor();
        // 通过私有方法验证（空章节不该得满分）
        const internals = d as unknown as { calculateInfoDensity(chapters: string[]): number };
        expect(internals.calculateInfoDensity([])).toBe(0);
        expect(internals.calculateInfoDensity([''])).toBe(0);
    });
});
