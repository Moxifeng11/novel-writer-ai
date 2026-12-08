/**
 * ar77-llm-worker-phase.test.ts — LLM 开启时分块统计仍走 Worker（AR77 缺陷 156）
 *
 * ## 真实现象（517 万字《莽荒纪》全本拆解，llmEnabled: true）
 *
 * ```
 * stats = { totalWorkers: 1, activeWorkers: 0, idleWorkers: 1, queuedTasks: 0 }
 * ```
 * Worker 建好就绪却一个任务都没派给；卡在 technique 维度 **77 分钟**。
 *
 * ## 根因（比最初判断更严重）
 *
 * ```ts
 * const needsEnhancement = Boolean(this.llmEnhancer)
 *     || (taskType.endsWith(':vector') && Boolean(this.vectorEnhancer));
 * ```
 * 只要 `llmEnhancer` 非空，**全部 8 个维度**都判「需要增强」→ 全走主线程。
 *
 * 但实际：
 * 1. Worker bundle 里根本没有 `llmEnhancer`（独立打包），`deconstruct:*` 一直是纯统计。
 * 2. LLM 增强真正发生在两处：非分段路径的 `deconstructor.analyze()` 内部，
 *    和分块路径的 `enhanceWithLLMIfNeeded`（**combine 之后**）。
 * 3. 卡死的 technique 那 101 块全是纯统计 —— Worker 完全干得了。
 *
 * ## 修复
 *
 * `DeconstructionWorkerManager` 增加分块统计阶段开关
 * （`beginSegmentStatsPhase` / `endSegmentStatsPhase`，计数器语义）。
 * 分块路径在逐段扫描期间开启：此时即使注入了 llmEnhancer 也走 Worker，
 * 因为 LLM 增强由调用方在 combine 之后单独做。
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { DeconstructionWorkerManager } from '@/engine/deconstruction-worker-manager';
import type { LLMEnhancer } from '@/engine/llm-enhancer';

/** 让 manager 认为 Worker 可用：注入一个假的 WorkerManager。 */
function withFakeWorkerPool(manager: DeconstructionWorkerManager): { calls: string[] } {
    const calls: string[] = [];
    const fakeWorkerManager = {
        executeTask: vi.fn(async (taskType: string) => {
            calls.push(taskType);
            return { viaWorker: true };
        }),
        isWorkerAvailable: () => true,
        registerFallbackHandler: () => undefined,
        cancelAll: () => undefined,
        destroy: () => undefined,
    };
    // 私有字段：测试需要替换成假池
    (manager as unknown as { workerManager: unknown }).workerManager = fakeWorkerManager;
    (manager as unknown as { useWorkerMode: boolean }).useWorkerMode = true;
    return { calls };
}

const fakeLlmEnhancer = { enhanceResult: vi.fn() } as unknown as LLMEnhancer;

describe('AR77 缺陷 156：LLM 开启时分块统计仍走 Worker', () => {
    let manager: DeconstructionWorkerManager;

    beforeEach(() => {
        manager = new DeconstructionWorkerManager(undefined, { useWorker: true, workerUrl: 'blob:fake' });
    });
    afterEach(() => {
        manager.destroy();
    });

    it('未开分块阶段 + 有 LLM → 走主线程（旧行为，非分段小文本仍需要）', async () => {
        const { calls } = withFakeWorkerPool(manager);
        manager.setLlmEnhancer(fakeLlmEnhancer);

        await manager.analyzeTechnique('测试文本');
        expect(calls).toEqual([]); // 没走 Worker
    });

    it('开启分块阶段后 + 有 LLM → 走 Worker（缺陷 156 的核心）', async () => {
        const { calls } = withFakeWorkerPool(manager);
        manager.setLlmEnhancer(fakeLlmEnhancer);

        manager.beginSegmentStatsPhase();
        try {
            await manager.analyzeTechnique('测试文本');
        } finally {
            manager.endSegmentStatsPhase();
        }

        expect(calls).toEqual(['deconstruct:technique']);
    });

    it('退出分块阶段后恢复原判定（LLM 又要回主线程）', async () => {
        const { calls } = withFakeWorkerPool(manager);
        manager.setLlmEnhancer(fakeLlmEnhancer);

        manager.beginSegmentStatsPhase();
        manager.endSegmentStatsPhase();

        await manager.analyzeTechnique('测试文本');
        expect(calls).toEqual([]);
    });

    it('阶段计数是嵌套安全的（并发维度不会互相覆盖）', async () => {
        const { calls } = withFakeWorkerPool(manager);
        manager.setLlmEnhancer(fakeLlmEnhancer);

        manager.beginSegmentStatsPhase(); // depth=1
        manager.beginSegmentStatsPhase(); // depth=2
        manager.endSegmentStatsPhase();   // depth=1 —— 仍在阶段内

        expect(manager.isInSegmentStatsPhase()).toBe(true);
        await manager.analyzeTechnique('测试文本');
        expect(calls).toEqual(['deconstruct:technique']);

        manager.endSegmentStatsPhase();   // depth=0
        expect(manager.isInSegmentStatsPhase()).toBe(false);
    });

    it('向量维度即使在分块阶段也不进 Worker（需要主线程 VectorEnhancer）', async () => {
        const { calls } = withFakeWorkerPool(manager);
        const fakeVector = { isAvailable: async () => true } as never;
        manager.setVectorEnhancer(fakeVector);
        manager.setLlmEnhancer(fakeLlmEnhancer);

        manager.beginSegmentStatsPhase();
        try {
            await manager.analyzeTechniqueWithVector('测试文本');
        } finally {
            manager.endSegmentStatsPhase();
        }

        // 向量任务需要主线程增强器 → 不进 Worker
        expect(calls).toEqual([]);
    });

    it('没有 LLM 时行为不变（一直走 Worker，不受阶段开关影响）', async () => {
        const { calls } = withFakeWorkerPool(manager);
        await manager.analyzeTechnique('测试文本');
        expect(calls).toEqual(['deconstruct:technique']);
    });
});
