import { describe, it, expect } from 'vitest';
import {
    ReadabilityDeconstructor,
    reviewShowTellWithLLM,
    type ReadabilityAnalysisResult,
} from '../../../engine/deconstructors/readability-deconstructor';
import type { LLMEnhancer } from '../../../engine/llm-enhancer';

/**
 * AR77 缺陷 221–223：可读性拆解器的量纲修复 + LLM 展示/讲述复核。
 *
 * 回归目标：
 * 1. tellScore 不再饱和（缺陷 221）
 * 2. highRiskTellSegments 在短段落文本里不再恒为 0（缺陷 222）
 * 3. LLM 判 show/tell 后 type 与百分比同步重算（缺陷 223）
 * 4. 未注入 enhancer / 空判定 / 异常时保留规则结果
 */

/** 真实《莽荒纪》片段：短段落、动作+对话密集 */
const REAL_ACTION_TEXT = [
    '“死！”舟船上的孛子善也正摇动手中的血红布幡。',
    '周围天地尽皆暗了，只见一个个肉眼可见的凶厉鬼魂呼啸飞出，这些厉鬼都是之前大量厉鬼彼此厮杀吞吃剩下的强者。',
    '可即便如此，仗此半成品法宝，孛子善也足以傲视绝大多数紫府修士了。',
    '剑芒太快，孛子善勉强才碰到剑芒。',
    '“幸好挡下，差点就刺穿了我身体要了我的命。”孛子善也是吓得一跳。',
    '孛子善很自信，即便是他被这些厉鬼撕咬也是必死。',
    '其实纪宁的魂魄本就相当于万象真人层次，即便不观想出女娲娘娘，以他魂魄的强度，这些厉鬼也无法灭杀他。',
    '纪宁点头。',
    '说来缓慢，实则一瞬。',
    '纪宁也回忆起之前那兽皮信，上面草写一些回到黑牙部落的琐事。',
].join('\n\n');

function fakeEnhancer(
    verdicts: Map<number, { type: 'show' | 'tell' | 'mixed'; reason: string }>,
): LLMEnhancer {
    return {
        reviewShowTellWithLLM: async () => verdicts,
    } as unknown as LLMEnhancer;
}

describe('AR77-221 readability 量纲', () => {
    it('tellScore 不再因单个单字命中而饱和', () => {
        const d = new ReadabilityDeconstructor();
        const r = d.calculateShowTellRatio(REAL_ACTION_TEXT);
        const saturated = r.segments.filter(s => s.tellScore >= 0.999).length;
        // 旧实现：41 字段落命中 1 个「是」就满分，实测 82.9% 饱和。
        // 现在按 p95 归一，饱和率必须显著低于 50%。
        expect(saturated / Math.max(r.segments.length, 1)).toBeLessThan(0.5);
    });

    it('showScore 与 tellScore 都在 0-1 且不同时为 1', () => {
        const d = new ReadabilityDeconstructor();
        const r = d.calculateShowTellRatio(REAL_ACTION_TEXT);
        for (const s of r.segments) {
            expect(s.showScore).toBeGreaterThanOrEqual(0);
            expect(s.showScore).toBeLessThanOrEqual(1);
            expect(s.tellScore).toBeGreaterThanOrEqual(0);
            expect(s.tellScore).toBeLessThanOrEqual(1);
            expect(s.showScore === 1 && s.tellScore === 1).toBe(false);
        }
    });

    it('三种类型都能出现（不再全是 mixed）', () => {
        const d = new ReadabilityDeconstructor();
        const r = d.calculateShowTellRatio(REAL_ACTION_TEXT);
        const types = new Set(r.segments.map(s => s.type));
        expect(types.size).toBeGreaterThan(1);
    });
});

describe('AR77-222 readability 高风险段落阈值', () => {
    it('短段落文本里 highRiskTellSegments 不再恒为 0', () => {
        const d = new ReadabilityDeconstructor();
        // 构造 20 段，其中几段明显是讲述且比其它段更长
        const parts: string[] = [];
        for (let i = 0; i < 16; i += 1) parts.push('纪宁点头。');
        parts.push('他很自信，即便是被这些厉鬼撕咬也是必死，毕竟紫府修士厮杀本就是生死一线，一不小心就会丢了性命，这一点毋庸置疑。');
        parts.push('其实纪宁的魂魄本就相当于万象真人层次，即便不观想出女娲娘娘，以他魂魄的强度，这些厉鬼也无法灭杀他，这是必然的。');
        parts.push('显然孛子善完全不是对手，他一定很清楚这一点，所以他必须立刻离开这里，否则必定会死在这里，毫无疑问。');
        parts.push('纪宁转身。');
        const r = d.calculateShowTellRatio(parts.join('\n\n'));
        const tellSegs = r.segments.filter(s => s.type === 'tell');
        // 至少存在 tell 段；highRisk 用 p90 门槛，比 90% 段落长的 tell 段应被纳入
        expect(tellSegs.length).toBeGreaterThan(0);
        const lengths = r.segments.map(s => s.endIndex - s.startIndex).sort((a, b) => a - b);
        const pos = (lengths.length - 1) * 0.9;
        const lo = Math.floor(pos), hi = Math.ceil(pos);
        const p90 = lo === hi ? lengths[lo] : lengths[lo] + (lengths[hi] - lengths[lo]) * (pos - lo);
        const expected = tellSegs.filter(
            s => s.confidence > 0.7 && (s.endIndex - s.startIndex) >= Math.max(p90, 1),
        ).length;
        expect(r.highRiskTellSegments.length).toBe(expected);
    });
});

describe('AR77-223 readability LLM 展示/讲述复核', () => {
    it('未注入 enhancer 时行为不变', async () => {
        const d = new ReadabilityDeconstructor();
        const r = await d.analyze(REAL_ACTION_TEXT);
        expect(r.showTell.stats.totalSegments).toBeGreaterThan(0);
    });

    it('LLM 判 show 后 type 与百分比同步重算', async () => {
        const d = new ReadabilityDeconstructor();
        const baseline = await d.analyze(REAL_ACTION_TEXT);
        const total = baseline.showTell.stats.totalSegments;

        // 全部判 show
        const all = new Map<number, { type: 'show' | 'tell' | 'mixed'; reason: string }>();
        for (let i = 0; i < total; i += 1) all.set(i, { type: 'show', reason: '动作描写' });

        d.setLLMEnhancer(fakeEnhancer(all));
        const reviewed = await d.analyze(REAL_ACTION_TEXT);

        expect(reviewed.showTell.stats.showCount).toBe(total);
        expect(reviewed.showTell.stats.tellCount).toBe(0);
        expect(reviewed.showTell.showPercentage).toBe(100);
        expect(reviewed.showTell.overallRatio).toBe(1);
    });

    it('LLM 判 tell 后 highRisk 与 overallScore 跟着变', async () => {
        const d = new ReadabilityDeconstructor();
        const baseline = await d.analyze(REAL_ACTION_TEXT);
        const total = baseline.showTell.stats.totalSegments;

        const all = new Map<number, { type: 'show' | 'tell' | 'mixed'; reason: string }>();
        for (let i = 0; i < total; i += 1) all.set(i, { type: 'tell', reason: '直接陈述' });

        d.setLLMEnhancer(fakeEnhancer(all));
        const reviewed = await d.analyze(REAL_ACTION_TEXT);

        expect(reviewed.showTell.stats.tellCount).toBe(total);
        expect(reviewed.showTell.tellPercentage).toBe(100);
        // show 全变 tell，ratio 归零 → overallScore 必须显著低于基线
        expect(reviewed.overallScore).toBeLessThan(baseline.overallScore);
    });

    it('空判定（解析失败）时保留规则结果', async () => {
        const d = new ReadabilityDeconstructor();
        const baseline = await d.analyze(REAL_ACTION_TEXT);
        d.setLLMEnhancer(fakeEnhancer(new Map()));
        const reviewed = await d.analyze(REAL_ACTION_TEXT);
        expect(reviewed.showTell.stats.showCount).toBe(baseline.showTell.stats.showCount);
        expect(reviewed.showTell.stats.tellCount).toBe(baseline.showTell.stats.tellCount);
    });

    it('LLM 抛异常时保留规则结果', async () => {
        const d = new ReadabilityDeconstructor();
        const baseline = await d.analyze(REAL_ACTION_TEXT);
        d.setLLMEnhancer({
            reviewShowTellWithLLM: async () => { throw new Error('boom'); },
        } as unknown as LLMEnhancer);
        const reviewed = await d.analyze(REAL_ACTION_TEXT);
        expect(reviewed.showTell.stats.showCount).toBe(baseline.showTell.stats.showCount);
    });

    it('判定与规则一致时不做无谓改写', async () => {
        const d = new ReadabilityDeconstructor();
        const baseline = await d.analyze(REAL_ACTION_TEXT);
        const same = new Map<number, { type: 'show' | 'tell' | 'mixed'; reason: string }>();
        baseline.showTell.segments.forEach((s, i) => {
            same.set(i, { type: s.type, reason: '与规则一致' });
        });
        d.setLLMEnhancer(fakeEnhancer(same));
        const reviewed = await d.analyze(REAL_ACTION_TEXT);
        expect(reviewed.showTell.stats.showCount).toBe(baseline.showTell.stats.showCount);
        expect(reviewed.showTell.stats.tellCount).toBe(baseline.showTell.stats.tellCount);
    });

    it('导出的复核函数在无段落时直接返回原对象', async () => {
        const empty: ReadabilityAnalysisResult = {
            showTell: {
                overallRatio: 0,
                showPercentage: 0,
                tellPercentage: 0,
                segments: [],
                highRiskTellSegments: [],
                stats: { totalSegments: 0, showCount: 0, tellCount: 0, mixedCount: 0, avgShowScore: 0 },
                suggestions: [],
            },
            aiTrace: {
                overallScore: 0,
                level: 'low',
                dimensions: {
                    sentenceSimilarity: { score: 0, description: '', details: {} },
                    connectorDensity: { score: 0, description: '', details: {} },
                    explanatoryEnding: { score: 0, description: '', details: {} },
                    parallelismAbuse: { score: 0, description: '', details: {} },
                    wordRepetition: { score: 0, description: '', details: {} },
                    emotionUniformity: { score: 0, description: '', details: {} },
                },
                highRiskParagraphs: [],
            },
            overallScore: 0,
        };
        const out = await reviewShowTellWithLLM(fakeEnhancer(new Map()), empty, '文本');
        expect(out).toBe(empty);
    });
});
