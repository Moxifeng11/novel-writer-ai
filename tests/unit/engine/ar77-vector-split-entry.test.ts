/**
 * ar77-vector-split-entry.test.ts — 分块纯统计走 Worker + 向量合并后一次（AR77 缺陷 156）
 *
 * ## 修复前后对比（517 万字《莽荒纪》真实运行时）
 *
 * | 指标 | 修复前 | 修复后 |
 * |---|---|---|
 * | `workerCalls` | 0 | **46+** |
 * | `totalWorkers` | 0 | **2** |
 * | 40 秒进度 | 卡在 27%「technique 向量增强中」 | **25.4%，第 24/74 块正常推进** |
 *
 * ## 架构改动
 *
 * 旧：`analyzeWithVector(text)` = `analyze(text)` + 向量增强，两者耦合。
 * 分块路径每块都调它 → 每块统计 + 每块向量 → 101 块 × 每块数十条示例
 * → 数千次 embedding 串行等待（实测 technique 卡 77 分钟）。
 *
 * 新：每个 deconstructor 拆出 `enhanceWithVector(baseResult, text)`。
 * 分块路径：块级纯统计（Worker）→ combine → **向量增强只做一次**。
 * 向量请求量从「块数 × 每块示例数」降到「合并后示例数」。
 *
 * ## 本测试锁什么
 *
 * 1. 6 个有向量逻辑的维度都暴露了 `enhanceWithVector`；
 * 2. `analyzeWithVector` 仍是 `analyze + enhanceWithVector` 的薄包装（向后兼容）；
 * 3. `getVectorEnhancer` 返回可调用闭包，commercial/readability 返回 null；
 * 4. `enhanceWithVector` 在无向量增强器时原样返回（降级安全）。
 */
import { describe, expect, it, vi } from 'vitest';
import { DeconstructionWorkerManager } from '@/engine/deconstruction-worker-manager';

describe('AR77 缺陷 156：向量入口拆分', () => {
    const manager = new DeconstructionWorkerManager(undefined, { useWorker: false });

    it('6 个有向量逻辑的维度都暴露 enhanceWithVector', () => {
        const pairs: Array<[string, unknown]> = [
            ['style', manager['styleDeconstructor']],
            ['rhythm', manager['rhythmDeconstructor']],
            ['technique', manager['techniqueDeconstructor']],
            ['structure', manager['structureDeconstructor']],
            ['character', manager['characterDeconstructor']],
            ['foreshadow', manager['foreshadowDeconstructor']],
        ];
        for (const [name, deconstructor] of pairs) {
            expect(deconstructor, `${name} 拆解器应存在`).toBeTruthy();
            expect(
                typeof (deconstructor as { enhanceWithVector?: unknown }).enhanceWithVector,
                `${name}.enhanceWithVector 应为函数`,
            ).toBe('function');
        }
    });

    it('getVectorEnhancer 对 6 个维度返回闭包', () => {
        for (const dimension of ['style', 'rhythm', 'technique', 'structure', 'character', 'foreshadow'] as const) {
            const enhancer = manager.getVectorEnhancer(dimension);
            expect(typeof enhancer, `${dimension} 应返回闭包`).toBe('function');
        }
    });

    it('getVectorEnhancer 对无向量逻辑的维度返回 null', () => {
        expect(manager.getVectorEnhancer('commercial')).toBeNull();
        expect(manager.getVectorEnhancer('readability')).toBeNull();
    });

    it('无向量增强器时 enhanceWithVector 原样返回（降级安全）', async () => {
        // 未注入 VectorEnhancer：所有 enhanceWithVector 应直接返回 baseResult
        const technique = manager['techniqueDeconstructor']!;
        const baseResult = { techniques: [], stats: {} } as never;
        const out = await technique.enhanceWithVector(baseResult, '样例文本');
        expect(out).toBe(baseResult);
    });

    it('analyzeWithVector 仍是 analyze + enhanceWithVector 的薄包装（向后兼容）', async () => {
        // 未注入向量时，analyzeWithVector 结果应与 analyze 完全一致
        const sample = '林玄推门而入，雨水顺着剑鞘滴落。苏晚抬头看他一眼，没有说话。';
        const technique = manager['techniqueDeconstructor']!;

        const viaVector = await technique.analyzeWithVector(sample);
        const viaPlain = await technique.analyze(sample);

        expect(viaVector.stats).toEqual(viaPlain.stats);
        expect(viaVector.techniques.length).toBe(viaPlain.techniques.length);
    });

    it('getVectorEnhancer 返回的闭包在无向量增强器时也不抛错', async () => {
        const enhancer = manager.getVectorEnhancer<{ techniques: unknown[] }>('technique');
        expect(enhancer).not.toBeNull();
        const baseResult = { techniques: [] };
        const out = await enhancer!(baseResult, '样例文本');
        expect(out).toBe(baseResult);
    });
});
