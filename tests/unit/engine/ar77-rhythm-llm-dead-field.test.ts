/**
 * ar77-rhythm-llm-dead-field.test.ts — 节奏维度的 LLM 输出必须有消费方（AR77 缺陷 192，R-T8）
 *
 * ## 问题：调了 LLM 但没人读
 *
 * `analyze` 末尾确实调了：
 *
 * ```ts
 * const enhanced = await this.llmEnhancer.enhanceResult(result, contextText, 'rhythm', ...);
 * ```
 *
 * 但 `buildRhythmPrompt` 只输出：
 *
 * ```json
 * {"events": [{"description": "...", "type": "冲突"}], "pacing": "紧凑"}
 * ```
 *
 * 这两个字段在 `RhythmAnalysisResult` 里**不存在**（接口里只有
 * emotionCurve / emotionPoints / plotStages / structureMatches / coolPoints /
 * mainThreadSwitches / hooks / hookAnalysis / tensionCurve / emotionArc /
 * nrcEmotion / rhythmCurve / stats），全仓也**没有消费者**。
 *
 * 等于：节奏维度调了 LLM、付了 token、然后把结论扔掉。
 * 所有「判断用」名单（钩子类型 / 爽点类型 / 张力类型 / NRC 主导情绪）
 * 一个都没被复核 —— 这是 R-T8「LLM 输出必须有消费方」的典型违反。
 *
 * ## 修法
 *
 * 新增 `reviewRhythmTypes`：让 LLM 复核钩子与爽点的**类型**，
 * 结果**原地写回** `hookAnalysis.hooks[].type` 与 `coolPoints[].type`，
 * 并重算 `hookAnalysis` 的派生字段（typeDistribution / hookRate / avgIntensity）。
 *
 * 判定档位：
 * - `absent`：关键词误命中 → 剔除该项
 * - `reclassified`：类型判错 → 改用 `newType`
 * - `confirmed`：保持
 *
 * ## 本测试锁什么
 *
 * 1. 未注入 LLM 时结果完全不变（降级路径不回归）；
 * 2. `absent` 判定剔除钩子/爽点；
 * 3. `reclassified` 改写类型；
 * 4. 低置信度不采信；
 * 5. 剔除后 `hookAnalysis` 派生字段被重算（不留旧值）。
 */
import { describe, expect, it } from 'vitest';
import { RhythmDeconstructor } from '@/engine/deconstructors/rhythm-deconstructor';

type Enhancer = Parameters<RhythmDeconstructor['setLLMEnhancer']>[0];

type Verdict = {
    kind: 'hook' | 'coolPoint';
    index: number;
    verdict: 'confirmed' | 'reclassified' | 'absent';
    newType: string;
    reason: string;
    confidence: number;
};

function makeEnhancer(verdicts: Verdict[]): Enhancer {
    return {
        reviewRhythmWithLLM: async () => verdicts,
        enhanceResult: async (result: unknown) => result,
    } as unknown as Enhancer;
}

/** 造出有钩子有爽点的文本（必须带章节标记 + 章末悬念词） */
function buildTextWithHooks(): string {
    const body = '他握紧刀，对面那个人一步步逼近，杀意在空气里凝成实质。';
    const tail = '就在这时，门外传来一声冷笑。他突然停住，谜团更重了。';
    const chapters = Array.from({ length: 6 }, (_, i) => [
        `第${['一', '二', '三', '四', '五', '六'][i]}章 试炼`,
        ...Array.from({ length: 8 }, () => body),
        tail,
    ].join('\n\n'));
    return chapters.join('\n\n');
}

describe('AR77 缺陷 192：节奏 LLM 输出必须写回结果', () => {
    it('未注入 LLM 时结果不变（降级路径）', async () => {
        const text = buildTextWithHooks();
        const a = await new RhythmDeconstructor().analyze(text);
        const b = await new RhythmDeconstructor().analyze(text);
        expect(a.hookAnalysis?.hookRate).toBe(b.hookAnalysis?.hookRate);
        expect(a.coolPoints.length).toBe(b.coolPoints.length);
    });

    it('absent 判定剔除钩子，并重算 hookAnalysis 派生字段', async () => {
        const text = buildTextWithHooks();
        // 先拿到规则结果的钩子数，再构造「全部剔除」的判定
        const base = await new RhythmDeconstructor().analyze(text);
        const hookCount = base.hookAnalysis?.hooks.length ?? 0;
        expect(hookCount).toBeGreaterThan(0);

        const d = new RhythmDeconstructor();
        const verdicts: Verdict[] = Array.from({ length: hookCount }, (_, i) => ({
            kind: 'hook' as const,
            index: i,
            verdict: 'absent' as const,
            newType: '',
            reason: '误命中',
            confidence: 0.9,
        }));
        d.setLLMEnhancer(makeEnhancer(verdicts));
        const reviewed = await d.analyze(text);

        expect(reviewed.hookAnalysis?.hooks.length).toBe(0);
        // 派生字段必须同步（否则内部不一致）
        expect(reviewed.hookAnalysis?.hookRate).toBe(0);
        expect(reviewed.hookAnalysis?.avgIntensity).toBe(0);
    });

    it('reclassified 判定改写类型', async () => {
        const text = buildTextWithHooks();
        const base = await new RhythmDeconstructor().analyze(text);
        const hookCount = base.hookAnalysis?.hooks.length ?? 0;
        if (hookCount === 0) return; // 无钩子则跳过（该文本理论上必有）

        const d = new RhythmDeconstructor();
        d.setLLMEnhancer(makeEnhancer([{
            kind: 'hook',
            index: 0,
            verdict: 'reclassified',
            newType: 'foreshadow',
            reason: '是伏笔不是悬念',
            confidence: 0.9,
        }]));
        const reviewed = await d.analyze(text);
        expect(reviewed.hookAnalysis?.hooks[0]?.type).toBe('foreshadow');
    });

    it('低置信度判定不采信（保留规则结论）', async () => {
        const text = buildTextWithHooks();
        const base = await new RhythmDeconstructor().analyze(text);
        const hookCount = base.hookAnalysis?.hooks.length ?? 0;
        if (hookCount === 0) return;

        const d = new RhythmDeconstructor();
        d.setLLMEnhancer(makeEnhancer(Array.from({ length: hookCount }, (_, i) => ({
            kind: 'hook' as const,
            index: i,
            verdict: 'absent' as const,
            newType: '',
            reason: '吃不准',
            confidence: 0.3,
        }))));
        const reviewed = await d.analyze(text);
        expect(reviewed.hookAnalysis?.hooks.length).toBe(hookCount);
    });

    it('LLM 返回空数组（失败）时保留规则结果', async () => {
        const text = buildTextWithHooks();
        const base = await new RhythmDeconstructor().analyze(text);
        const d = new RhythmDeconstructor();
        d.setLLMEnhancer(makeEnhancer([]));
        const reviewed = await d.analyze(text);
        expect(reviewed.hookAnalysis?.hooks.length).toBe(base.hookAnalysis?.hooks.length ?? 0);
    });

    it('爽点也能被 absent 剔除', async () => {
        const text = buildTextWithHooks();
        const base = await new RhythmDeconstructor().analyze(text);
        const coolCount = base.coolPoints.length;
        if (coolCount === 0) return;

        const d = new RhythmDeconstructor();
        d.setLLMEnhancer(makeEnhancer(Array.from({ length: coolCount }, (_, i) => ({
            kind: 'coolPoint' as const,
            index: i,
            verdict: 'absent' as const,
            newType: '',
            reason: '误命中',
            confidence: 0.9,
        }))));
        const reviewed = await d.analyze(text);
        expect(reviewed.coolPoints.length).toBe(0);
    });
});
