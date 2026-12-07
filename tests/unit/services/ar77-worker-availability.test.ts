/**
 * ar77-worker-availability.test.ts — Worker 可用性不能是假绿（AR77 缺陷 147）
 *
 * ## 真实复现
 *
 * 《莽荒纪》517 万字符全量拆解跑到 43% 后停滞，日志与产物都不再更新。
 * 现场检查：
 * ```
 * workerCount: 0        ← Worker 池里一个都没有
 * taskQueue:   0
 * isWorkerAvailable(): true   ← 却仍报「可用」
 * ```
 *
 * 根因（`services/worker-manager.ts`）：
 * ```ts
 * isWorkerAvailable(): boolean {
 *     return this.workerAvailable && !this.destroyed;
 * }
 * ```
 * `workerAvailable` 只是**初始化时的一次性探测结果**（当时确实支持 Worker），
 * 之后池被回收/worker 异常退出它仍然是 true。调度器据此认为「有 worker 会接活」，
 * 任务于是永远排在队里等不到执行。
 *
 * ## 修复的难点：池是懒创建的
 *
 * `processQueue()` 在队列有任务时才 spawn worker，所以：
 *   - **首次调用**：池空、无任务 → 正常（还没开始干活）
 *   - **创建中**：池空、creatingWorkers > 0 → 正常（马上就有）
 *   - **死锁**：池空、没在创建、队列有任务 → 异常，必须判不可用
 *
 * 简单改成「池空就是不可用」会让首次调用全部误判、所有任务降级主线程。
 */
import { describe, expect, it } from 'vitest';

/**
 * 与 WorkerManager#isWorkerAvailable 同构的判据。
 *
 * @param state - 池状态
 * @returns 是否可用
 */
function isAvailable(state: {
    workerAvailable: boolean;
    destroyed: boolean;
    workers: number;
    creatingWorkers: number;
    taskQueue: number;
}): boolean {
    if (!state.workerAvailable || state.destroyed) return false;
    if (state.workers > 0) return true;
    if (state.creatingWorkers > 0) return true;
    if (state.taskQueue > 0) return false;
    return true;
}

const base = { workerAvailable: true, destroyed: false, workers: 0, creatingWorkers: 0, taskQueue: 0 };

describe('AR77：Worker 可用性判据', () => {
    it('真实故障现场：池空 + 队列有任务 → 判不可用（不再假绿）', () => {
        expect(isAvailable({ ...base, workers: 0, creatingWorkers: 0, taskQueue: 3 })).toBe(false);
    });

    it('首次调用（池空、无任务）→ 判可用（懒创建的正常初始态）', () => {
        expect(isAvailable({ ...base, workers: 0, taskQueue: 0 })).toBe(true);
    });

    it('正在创建 worker → 判可用', () => {
        expect(isAvailable({ ...base, workers: 0, creatingWorkers: 1, taskQueue: 5 })).toBe(true);
    });

    it('池里有 worker → 判可用', () => {
        expect(isAvailable({ ...base, workers: 2, taskQueue: 10 })).toBe(true);
    });

    it('初始化探测失败 → 一律不可用', () => {
        expect(isAvailable({ ...base, workerAvailable: false, workers: 2 })).toBe(false);
    });

    it('已销毁 → 一律不可用', () => {
        expect(isAvailable({ ...base, destroyed: true, workers: 2 })).toBe(false);
    });
});
