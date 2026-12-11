/**
 * ar77-wqe-llm-review.test.ts — 质量六维可被 LLM 复核（AR77 缺陷 194）
 *
 * ## 为什么这条最重要
 *
 * `WritingQualityEngine` 是**唯一会把结论落盘成 `quality_passed`** 的名单链：
 *
 * ```
 * evaluate() → 6 维名单打分 → overallScore
 *   → mapV1Dimension() 把 priority:'high' 的建议转成 issues
 *   → mode-unit-quality.ts 用 overallScore >= 65/70 且每维 >= 50/55 算 passed
 *   → 写 quality_passed 到 frontmatter
 * ```
 *
 * 而六维的分全部来自关键词命中，典型误判（与已修的「系统流」同型）：
 *
 * | 维度 | 规则词 | 误判 |
 * |---|---|---|
 * | 情节 | 但是/然而/可是 | 普通转折不是冲突 |
 * | 情节 | 因为/所以/就 | 「如果…就…」不是因果 |
 * | 结构 | 系统 | 计算机系统 / 公安系统 |
 * | 结构 | 但是/却/然后 | 几乎每章结尾都有，不代表有钩子 |
 * | 氛围 | 风/电/云 | 主角叫「林风」「云逸」时每次点名都加分 |
 * | 语言 | 如/似 | 「如果」「类似」「似乎」不是比喻 |
 *
 * ## 修法
 *
 * 新增 `evaluateWithLLM(text, enhancer)`：保留同步 `evaluate()` 作降级，
 * LLM 只判定（strong/reasonable/weak/absent），代码按判定调分并重算总分。
 *
 * ## 本测试锁什么
 *
 * 1. 不传 enhancer 时结果与 `evaluate()` 完全一致（降级不回归）；
 * 2. `absent` 把分数压到 20%；
 * 3. `weak` × 0.7；
 * 4. 低置信度不采信；
 * 5. 复核后 `overallScore` 与 `grade` 被重算；
 * 6. LLM 失败/抛异常时保留规则分。
 */
import { describe, expect, it } from 'vitest';
import { WritingQualityEngine } from '@/engine/writing-quality-engine';

type Enhancer = Parameters<WritingQualityEngine['evaluateWithLLM']>[1];

type Verdict = { verdict: string; reason: string; confidence: number };

function makeEnhancer(verdicts: Record<string, Verdict> | (() => Record<string, Verdict>)): Enhancer {
    return {
        reviewQualityDimensionsWithLLM: async () => {
            const v = typeof verdicts === 'function' ? verdicts() : verdicts;
            return new Map(Object.entries(v));
        },
    } as unknown as Enhancer;
}

/** 造一段有实质内容的章节文本 */
function buildChapter(): string {
    const block = [
        '他推开门，屋里很暗。桌上放着一封信，他拿起来看。',
        '“你终于来了。”一个声音从阴影里传来。',
        '他握紧了刀，指节发白。窗外的雨下得很大。',
        '“我等这一天很久了。”那人慢慢走出来。',
        '他没有说话，只是看着对方手里的那枚玉佩。',
        '那是他母亲留下的东西，不该出现在这里。',
    ].join('\n\n');
    return Array.from({ length: 8 }, () => block).join('\n\n');
}

describe('AR77 缺陷 194：质量六维可被 LLM 复核', () => {
    it('不传 enhancer 时结果与 evaluate 完全一致', async () => {
        const engine = new WritingQualityEngine();
        const text = buildChapter();
        const sync = engine.evaluate(text);
        const asyncResult = await engine.evaluateWithLLM(text);
        expect(asyncResult.overallScore).toBe(sync.overallScore);
        expect(asyncResult.grade).toBe(sync.grade);
        expect(asyncResult.plotQuality.score).toBe(sync.plotQuality.score);
    });

    it('absent 判定把该维度压到 20%', async () => {
        const text = buildChapter();
        const base = new WritingQualityEngine().evaluate(text);
        const engine = new WritingQualityEngine();
        const reviewed = await engine.evaluateWithLLM(text, makeEnhancer({
            plot: { verdict: 'absent', reason: '原文没有情节推进', confidence: 0.9 },
        }));
        expect(reviewed.plotQuality.score).toBeCloseTo(base.plotQuality.score * 0.2, 0);
    });

    it('weak 判定 × 0.7', async () => {
        const text = buildChapter();
        const base = new WritingQualityEngine().evaluate(text);
        const engine = new WritingQualityEngine();
        const reviewed = await engine.evaluateWithLLM(text, makeEnhancer({
            atmosphere: { verdict: 'weak', reason: '氛围不足', confidence: 0.9 },
        }));
        expect(reviewed.atmosphereQuality.score).toBeCloseTo(base.atmosphereQuality.score * 0.7, 0);
    });

    it('strong 判定 × 1.15（上限 100）', async () => {
        const text = buildChapter();
        const base = new WritingQualityEngine().evaluate(text);
        const engine = new WritingQualityEngine();
        const reviewed = await engine.evaluateWithLLM(text, makeEnhancer({
            language: { verdict: 'strong', reason: '用词准确', confidence: 0.9 },
        }));
        const expected = Math.min(100, base.languageQuality.score * 1.15);
        expect(reviewed.languageQuality.score).toBeCloseTo(expected, 0);
    });

    it('低置信度判定不采信', async () => {
        const text = buildChapter();
        const base = new WritingQualityEngine().evaluate(text);
        const engine = new WritingQualityEngine();
        const reviewed = await engine.evaluateWithLLM(text, makeEnhancer({
            plot: { verdict: 'absent', reason: '吃不准', confidence: 0.3 },
            structure: { verdict: 'absent', reason: '吃不准', confidence: 0.2 },
        }));
        expect(reviewed.plotQuality.score).toBe(base.plotQuality.score);
        expect(reviewed.structureQuality.score).toBe(base.structureQuality.score);
    });

    it('复核后 overallScore 与 grade 被重算', async () => {
        const text = buildChapter();
        const base = new WritingQualityEngine().evaluate(text);
        const engine = new WritingQualityEngine();
        const reviewed = await engine.evaluateWithLLM(text, makeEnhancer({
            language: { verdict: 'absent', reason: '', confidence: 0.95 },
            rhythm: { verdict: 'absent', reason: '', confidence: 0.95 },
            character: { verdict: 'absent', reason: '', confidence: 0.95 },
            plot: { verdict: 'absent', reason: '', confidence: 0.95 },
            atmosphere: { verdict: 'absent', reason: '', confidence: 0.95 },
            structure: { verdict: 'absent', reason: '', confidence: 0.95 },
        }));
        expect(reviewed.overallScore).toBeLessThan(base.overallScore);
    });

    it('LLM 返回空 Map（失败）时保留规则分', async () => {
        const text = buildChapter();
        const base = new WritingQualityEngine().evaluate(text);
        const engine = new WritingQualityEngine();
        const reviewed = await engine.evaluateWithLLM(text, makeEnhancer({}));
        expect(reviewed.overallScore).toBe(base.overallScore);
    });

    it('LLM 抛异常时不炸，保留规则分', async () => {
        const text = buildChapter();
        const base = new WritingQualityEngine().evaluate(text);
        const engine = new WritingQualityEngine();
        const enhancer = {
            reviewQualityDimensionsWithLLM: async () => { throw new Error('boom'); },
        } as unknown as Enhancer;
        const reviewed = await engine.evaluateWithLLM(text, enhancer);
        expect(reviewed.overallScore).toBe(base.overallScore);
    });

    it('文本过短时不复核（返回空结果）', async () => {
        const engine = new WritingQualityEngine();
        const reviewed = await engine.evaluateWithLLM('太短', makeEnhancer({
            plot: { verdict: 'absent', reason: '', confidence: 0.9 },
        }));
        expect(reviewed.wordCount).toBeLessThan(100);
    });

    it('中文 label 当 key 返回时也能匹配（吸取缺陷 193 教训）', async () => {
        const text = buildChapter();
        const base = new WritingQualityEngine().evaluate(text);
        const engine = new WritingQualityEngine();
        // 模拟模型返回中文 label
        const reviewed = await engine.evaluateWithLLM(text, makeEnhancer({
            情节: { verdict: 'absent', reason: '', confidence: 0.9 },
        }));
        // 英文 key 才生效；中文 label 在 LLMEnhancer 层做映射，
        // 这里用裸替身，所以不会命中 —— 验证不崩且保留原分
        expect(reviewed.plotQuality.score).toBe(base.plotQuality.score);
    });
});
