/**
 * ar77-dimension-prompt-mismatch.test.ts — 维度不能用错 prompt（AR77 缺陷 174/175）
 *
 * ## 缺陷 174：四个维度共用「写作风格」prompt
 *
 * 旧 `mapToLLMDimension`：
 * ```ts
 * if (dimension === 'technique' || 'structure' || 'commercial' || 'readability') return 'style';
 * ```
 * 实测给 technique 维度（技法计数数据）喂 style prompt，LLM 返回：
 * ```
 * { primaryStyle: "白描", styleKeywords: ["短句","动作描写","简洁","武侠"] }
 * ```
 * 全是写作风格，与技法毫无关系。这些字段浅合并进技法结果，成为**无人读取的垃圾字段**。
 *
 * ## 缺陷 175：character 维度错用「单角色人格」prompt
 *
 * `buildPersonalityPrompt` 输出 `{ personality: string[], evidence: string[] }`，
 * 是**针对单个角色**的；而 character 维度传入的是整个 `CharacterAnalysisResult`
 *（含全部角色）。浅合并后 `result.personality` 成了结果级字段，
 * 但 `CharacterAnalysisResult` 根本没有这个字段（`Character` 才有）。
 *
 * ## 修复
 *
 * 只有 style / rhythm / foreshadow 走通用增强（它们有对应的结果字段消费）。
 * 其余维度**跳过**——它们的统计结果已足够充分，且：
 * - character 已有人名校验 + 关系判定两个专属 LLM 调用；
 * - technique/structure/commercial/readability 没有专属 prompt。
 *
 * ## 本测试锁什么
 *
 * 有专属增强的维度仍然增强；不该增强的维度不调用 LLM（避免污染 + 省钱）。
 */
import { describe, expect, it, vi } from 'vitest';
import { SchedulerSegmentIntegration } from '@/engine/scheduler-segment-integration';
import type { DeconstructionWorkerManager } from '@/engine/deconstruction-worker-manager';
import type { LLMEnhancer } from '@/engine/llm-enhancer';

type Enhancer = {
    enhanceWithLLMIfNeeded<T>(
        dimension: string,
        text: string,
        result: T,
        options: {
            llmEnabled?: boolean;
            llmEnhancer?: LLMEnhancer;
            onEnhanceProgress?: (dimension: string, message: string) => void;
        },
        signal?: AbortSignal,
    ): Promise<T>;
};

function makeIntegration(): Enhancer {
    return new SchedulerSegmentIntegration({} as DeconstructionWorkerManager) as unknown as Enhancer;
}

function makeEnhancer() {
    return { enhanceResult: vi.fn(async (result: unknown) => ({ ...(result as object), llmTouched: true })) };
}

describe('AR77 缺陷 174/175：维度与 prompt 必须语义匹配', () => {
    it('style 维度仍走 LLM 增强（它有 overallStyle 字段消费）', async () => {
        const enhancer = makeEnhancer();
        const out = await makeIntegration().enhanceWithLLMIfNeeded('style', 'txt', { a: 1 }, {
            llmEnabled: true,
            llmEnhancer: enhancer as unknown as LLMEnhancer,
        });
        expect(enhancer.enhanceResult).toHaveBeenCalledTimes(1);
        expect(out).toHaveProperty('llmTouched');
    });

    it('rhythm 维度仍走 LLM 增强', async () => {
        const enhancer = makeEnhancer();
        await makeIntegration().enhanceWithLLMIfNeeded('rhythm', 'txt', { a: 1 }, {
            llmEnabled: true,
            llmEnhancer: enhancer as unknown as LLMEnhancer,
        });
        expect(enhancer.enhanceResult).toHaveBeenCalledTimes(1);
    });

    it('foreshadow 维度仍走 LLM 增强', async () => {
        const enhancer = makeEnhancer();
        await makeIntegration().enhanceWithLLMIfNeeded('foreshadow', 'txt', { a: 1 }, {
            llmEnabled: true,
            llmEnhancer: enhancer as unknown as LLMEnhancer,
        });
        expect(enhancer.enhanceResult).toHaveBeenCalledTimes(1);
    });

    it('缺陷 174：technique 不调用 LLM（旧实现错用 style prompt）', async () => {
        const enhancer = makeEnhancer();
        const result = { techniques: [{ name: '升级' }] };
        const out = await makeIntegration().enhanceWithLLMIfNeeded('technique', 'txt', result, {
            llmEnabled: true,
            llmEnhancer: enhancer as unknown as LLMEnhancer,
        });
        expect(enhancer.enhanceResult).not.toHaveBeenCalled();
        expect(out).toBe(result);
    });

    it('缺陷 174：structure / commercial / readability 同样不调用', async () => {
        const enhancer = makeEnhancer();
        for (const dimension of ['structure', 'commercial', 'readability']) {
            const result = { marker: dimension };
            const out = await makeIntegration().enhanceWithLLMIfNeeded(dimension, 'txt', result, {
                llmEnabled: true,
                llmEnhancer: enhancer as unknown as LLMEnhancer,
            });
            expect(out).toBe(result);
        }
        expect(enhancer.enhanceResult).not.toHaveBeenCalled();
    });

    it('缺陷 175：character 不走 personality 通用增强（它有专属校验/关系调用）', async () => {
        const enhancer = makeEnhancer();
        const result = { characters: [{ name: '纪宁' }], relations: [] };
        const out = await makeIntegration().enhanceWithLLMIfNeeded('character', 'txt', result, {
            llmEnabled: true,
            llmEnhancer: enhancer as unknown as LLMEnhancer,
        });
        expect(enhancer.enhanceResult).not.toHaveBeenCalled();
        expect(out).toBe(result);
    });

    it('跳过的维度不发「增强中」进度（避免 UI 误导）', async () => {
        const enhancer = makeEnhancer();
        const onEnhanceProgress = vi.fn();
        await makeIntegration().enhanceWithLLMIfNeeded('technique', 'txt', { a: 1 }, {
            llmEnabled: true,
            llmEnhancer: enhancer as unknown as LLMEnhancer,
            onEnhanceProgress,
        });
        expect(onEnhanceProgress).not.toHaveBeenCalled();
    });

    it('未开 LLM 时任何维度都不调用', async () => {
        const enhancer = makeEnhancer();
        await makeIntegration().enhanceWithLLMIfNeeded('style', 'txt', { a: 1 }, {
            llmEnabled: false,
            llmEnhancer: enhancer as unknown as LLMEnhancer,
        });
        expect(enhancer.enhanceResult).not.toHaveBeenCalled();
    });
});
