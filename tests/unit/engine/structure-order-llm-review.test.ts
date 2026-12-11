import { describe, it, expect } from 'vitest';
import {
    StructureDeconstructor,
    reviewStructureOrderWithLLM,
    type StructureAnalysisResult,
} from '../../../engine/deconstructors/structure-deconstructor';
import type { LLMEnhancer } from '../../../engine/llm-enhancer';

/**
 * AR77 缺陷 220：结构拆解器接入 LLM 复核叙事顺序。
 *
 * 回归目标：
 * 1. 未注入 enhancer → 行为与纯统计完全一致（不引入回归）
 * 2. LLM 判 rejected → 候选被剔除且 order.type / confidence 重算
 * 3. LLM 判 confirmed → 结果原样返回
 * 4. LLM 抛异常 / 返回空 Map → 保留规则结果
 * 5. 候选超上限 → 按位置均匀采样，未采样者保留规则判定
 */

function buildOrderText(): string {
    const parts: string[] = [];
    parts.push('第1章 开端\n\n回忆起往昔的岁月，当年他还是个孩子。');
    parts.push('第2章 继续\n\n多年后，主角终于回到了故乡。');
    parts.push('第3章 平静\n\n远处的山一如往昔，平静得很。');
    parts.push('第4章 日常\n\n他想起要买菜，便转身去了集市。');
    parts.push('第5章 收束\n\n最终他还是走了。');
    return parts.join('\n\n');
}

function fakeEnhancer(
    verdicts: Map<number, { verdict: 'confirmed' | 'rejected'; reason: string }>,
): { enhancer: LLMEnhancer; calls: number } {
    const state = { calls: 0 };
    const enhancer = {
        reviewStructureOrderWithLLM: async () => {
            state.calls += 1;
            return verdicts;
        },
    } as unknown as LLMEnhancer;
    return {
        enhancer,
        get calls() {
            return state.calls;
        },
    } as unknown as { enhancer: LLMEnhancer; calls: number };
}

async function analyzeWith(
    text: string,
    enhancer?: LLMEnhancer,
): Promise<StructureAnalysisResult> {
    const d = new StructureDeconstructor();
    if (enhancer) d.setLLMEnhancer(enhancer);
    return d.analyze(text);
}

describe('AR77-220 StructureDeconstructor LLM 叙事顺序复核', () => {
    it('未注入 enhancer 时结果与纯统计一致', async () => {
        const text = buildOrderText();
        const a = await analyzeWith(text);
        const b = await analyzeWith(text);
        expect(a.narrativeTemporality?.order.type).toBe(b.narrativeTemporality?.order.type);
        expect(a.narrativeTemporality?.order.flashbacks.length)
            .toBe(b.narrativeTemporality?.order.flashbacks.length);
    });

    it('规则确实会把比喻/日常念头误判成闪回（缺陷前提成立）', async () => {
        const result = await analyzeWith(buildOrderText());
        const order = result.narrativeTemporality!.order;
        // 「一如往昔」「他想起要买菜」都在段首 8 字窗口内，会被计入闪回
        const total = order.flashbacks.length + order.flashforwards.length;
        expect(total).toBeGreaterThan(0);
    });

    it('LLM 判 rejected 时剔除候选并重算 order.type 与 confidence', async () => {
        const text = buildOrderText();
        const baseline = await analyzeWith(text);
        const baseOrder = baseline.narrativeTemporality!.order;
        const total = baseOrder.flashbacks.length + baseOrder.flashforwards.length;
        expect(total).toBeGreaterThan(0);

        // 全部判掉
        const all = new Map<number, { verdict: 'confirmed' | 'rejected'; reason: string }>();
        for (let i = 0; i < total; i += 1) all.set(i, { verdict: 'rejected', reason: '非叙事跳转' });

        const fake = fakeEnhancer(all);
        const reviewed = await analyzeWith(text, fake.enhancer);
        const order = reviewed.narrativeTemporality!.order;

        expect(order.type).toBe('chronological');
        expect(order.flashbacks).toHaveLength(0);
        expect(order.flashforwards).toHaveLength(0);
        expect(order.confidence).toBe(0.5);
    });

    it('LLM 全部 confirmed 时结果保持不变', async () => {
        const text = buildOrderText();
        const baseline = await analyzeWith(text);
        const baseOrder = baseline.narrativeTemporality!.order;
        const total = baseOrder.flashbacks.length + baseOrder.flashforwards.length;

        const all = new Map<number, { verdict: 'confirmed' | 'rejected'; reason: string }>();
        for (let i = 0; i < total; i += 1) all.set(i, { verdict: 'confirmed', reason: '真实跳转' });

        const reviewed = await analyzeWith(text, fakeEnhancer(all).enhancer);
        expect(reviewed.narrativeTemporality!.order.type).toBe(baseOrder.type);
        expect(reviewed.narrativeTemporality!.order.flashbacks.length).toBe(baseOrder.flashbacks.length);
        expect(reviewed.narrativeTemporality!.order.flashforwards.length).toBe(baseOrder.flashforwards.length);
    });

    it('LLM 抛异常时保留规则结果', async () => {
        const text = buildOrderText();
        const baseline = await analyzeWith(text);
        const throwing = {
            reviewStructureOrderWithLLM: async () => { throw new Error('boom'); },
        } as unknown as LLMEnhancer;

        const reviewed = await analyzeWith(text, throwing);
        expect(reviewed.narrativeTemporality!.order.type).toBe(baseline.narrativeTemporality!.order.type);
        expect(reviewed.narrativeTemporality!.order.flashbacks.length)
            .toBe(baseline.narrativeTemporality!.order.flashbacks.length);
    });

    it('返回空 Map（解析失败）时保留规则结果', async () => {
        const text = buildOrderText();
        const baseline = await analyzeWith(text);
        const reviewed = await analyzeWith(text, fakeEnhancer(new Map()).enhancer);
        expect(reviewed.narrativeTemporality!.order.type).toBe(baseline.narrativeTemporality!.order.type);
    });

    it('候选超上限时按位置均匀采样，未采样者保留规则判定', async () => {
        const parts: string[] = [];
        for (let i = 0; i < 120; i += 1) {
            parts.push(`第${i + 1}章\n\n回忆起当年的往事，那时他还年轻。`);
        }
        const text = parts.join('\n\n');
        const baseline = await analyzeWith(text);
        const total = baseline.narrativeTemporality!.order.flashbacks.length;
        expect(total).toBeGreaterThan(40);

        // 全部判 rejected —— 但只有被采样的 40 项会生效
        const all = new Map<number, { verdict: 'confirmed' | 'rejected'; reason: string }>();
        for (let i = 0; i < 40; i += 1) all.set(i, { verdict: 'rejected', reason: '非跳转' });

        const reviewed = await analyzeWith(text, fakeEnhancer(all).enhancer);
        const kept = reviewed.narrativeTemporality!.order.flashbacks.length;
        // 未采样者保留，所以不会清零
        expect(kept).toBeGreaterThan(0);
        expect(kept).toBeLessThan(total);
    });

    it('导出的复核函数在无候选时直接返回原对象', async () => {
        const enhancer = fakeEnhancer(new Map()).enhancer;
        const empty: StructureAnalysisResult = {
            qcchSegments: [],
            rhythmUnits: [],
            threeLineStructure: { mainLine: [], subLines: [], romanceLine: [] } as unknown as StructureAnalysisResult['threeLineStructure'],
            structureType: '短篇结构',
            stats: { volumeCount: 0, chapterCount: 0, avgChapterWordCount: 0, totalWordCount: 0 },
            narrativeTemporality: {
                order: { type: 'chronological', flashbacks: [], flashforwards: [], confidence: 0.5 },
                duration: { distribution: { scene: 1, summary: 0, pause: 0, ellipsis: 0, stretch: 0 }, dominantType: 'scene', description: '' },
                frequency: { type: 'singulative', repetitiveEvents: [], description: '' },
                description: '',
            },
        };
        const out = await reviewStructureOrderWithLLM(enhancer, empty, '文本');
        expect(out).toBe(empty);
    });
});
