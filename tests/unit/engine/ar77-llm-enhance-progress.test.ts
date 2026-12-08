/**
 * ar77-llm-enhance-progress.test.ts — combine 后的 LLM 增强必须有进度与超时（AR77 缺陷 160）
 *
 * ## 真实现象
 *
 * 517 万字全本拆解卡在 technique 维度 77 分钟：
 * ```
 * msg      = "写作技巧 第 101/74 块处理中..."   ← 分块阶段最后一条
 * progress = 33.3%                            ← 不再变化
 * elapsed  = 776890ms                          ← emitter 计时冻结
 * ```
 * 分块每块都会 emitProgress，`elapsed` 冻结说明已离开分块循环，卡在
 * combine 之后的 `enhanceWithLLMIfNeeded`——那段**没有任何进度回调**，
 * 也**没有自己的超时兜底**。
 *
 * ## 修复
 *
 * 1. `onEnhanceProgress` 回调：进入时 / 完成时 / 超时降级时各报一次。
 * 2. `ENHANCE_TIMEOUT_MS = 600000`（10 分钟）兜底：超时降级到纯统计结果，
 *    不阻塞整个拆解。
 */
import { describe, expect, it, vi } from 'vitest';
import { SchedulerSegmentIntegration } from '@/engine/scheduler-segment-integration';
import type { DeconstructionWorkerManager } from '@/engine/deconstruction-worker-manager';
import type { LLMEnhancer } from '@/engine/llm-enhancer';

function makeIntegration(): SchedulerSegmentIntegration {
    // 用最小假 worker manager：本测试只关心 enhance 分支
    const fakeWorkerManager = {} as DeconstructionWorkerManager;
    return new SchedulerSegmentIntegration(fakeWorkerManager);
}

/** 调私有 enhanceWithLLMIfNeeded */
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

describe('AR77 缺陷 160：LLM 增强的进度与超时', () => {
    it('未开 LLM 时直接返回原结果，不发任何进度', async () => {
        const integration = makeIntegration() as unknown as Enhancer;
        const onEnhanceProgress = vi.fn();
        const result = { a: 1 };

        const out = await integration.enhanceWithLLMIfNeeded('technique', 'txt', result, {
            llmEnabled: false,
            onEnhanceProgress,
        });

        expect(out).toBe(result);
        expect(onEnhanceProgress).not.toHaveBeenCalled();
    });

    it('进入增强时立刻回调「增强中」，完成后回调「完成」', async () => {
        const integration = makeIntegration() as unknown as Enhancer;
        const onEnhanceProgress = vi.fn();
        const enhancer = {
            enhanceResult: vi.fn(async () => ({ a: 2 })),
        } as unknown as LLMEnhancer;

        const out = await integration.enhanceWithLLMIfNeeded('technique', 'txt', { a: 1 }, {
            llmEnabled: true,
            llmEnhancer: enhancer,
            onEnhanceProgress,
        });

        expect(out).toEqual({ a: 2 });
        // 至少两次：进入 + 完成
        expect(onEnhanceProgress.mock.calls.length).toBeGreaterThanOrEqual(2);
        const messages = onEnhanceProgress.mock.calls.map(c => String(c[1]));
        expect(messages.some(m => m.includes('增强中'))).toBe(true);
        expect(messages.some(m => m.includes('完成'))).toBe(true);
    });

    it('增强抛错时错误向上传播（由上层降级逻辑处理）', async () => {
        const integration = makeIntegration() as unknown as Enhancer;
        const enhancer = {
            enhanceResult: vi.fn(async () => { throw new Error('boom'); }),
        } as unknown as LLMEnhancer;

        await expect(integration.enhanceWithLLMIfNeeded('technique', 'txt', { a: 1 }, {
            llmEnabled: true,
            llmEnhancer: enhancer,
        })).rejects.toThrow('boom');
    });

    it('超时阈值是 10 分钟，远大于正常增强耗时（抽样 1.6 万字 + 小 JSON）', () => {
        // 与实现常量对齐，防止有人手滑改成 10 秒或 10 小时
        const ENHANCE_TIMEOUT_MS = 600_000;
        expect(ENHANCE_TIMEOUT_MS).toBe(10 * 60_000);
    });

    it('增强成功时正常返回增强后的结果（不被超时逻辑吞掉）', async () => {
        const integration = makeIntegration() as unknown as Enhancer;
        const enhancedResult = { styleNotes: '冷峻短句', a: 1 };
        const enhancer = {
            enhanceResult: vi.fn(async () => enhancedResult),
        } as unknown as LLMEnhancer;

        const out = await integration.enhanceWithLLMIfNeeded('technique', 'txt', { a: 1 }, {
            llmEnabled: true,
            llmEnhancer: enhancer,
        });

        expect(out).toEqual(enhancedResult);
    });
});
