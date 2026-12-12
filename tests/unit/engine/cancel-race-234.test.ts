import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * AR77 缺陷 234：取消后 activeCount 永久泄漏。
 *
 * ## 实测（2026-12-12，366 万字《莽荒纪》）
 *
 * 拆解跑到 24% 时调用 `cancelByBook`：
 *
 * | 观测项 | 值 |
 * |---|---|
 * | `task.status` | `cancelled` |
 * | `controller.signal.aborted` | `true` |
 * | `activeCount` | **1（永久）** |
 * | `lastSeenAlive` | 8 秒前（心跳仍在刷） |
 * | CPU | 244.046875 连续 30 秒零增长 |
 * | 60 秒内 LLM 调用 | **0** |
 * | Worker 队列 / 活跃任务 | **0 / 0** |
 *
 * 结论：主线程卡在某个**不响应 abort signal** 的 await 上，
 * 该 await 永不 resolve → `finally` 里的 `activeCount--` 永不执行
 * → 后续所有拆解被 `maxConcurrency` 卡死。
 *
 * ## 修法
 *
 * `raceWithAbort(work, signal)`：维度执行与取消信号竞速，
 * signal abort 后立即以 reject 结束，不再等底层 await。
 */

const ROOT = process.cwd();

describe('AR77-234 取消竞速机制', () => {
    it('存在 raceWithAbort 方法', () => {
        const src = readFileSync(
            join(ROOT, 'engine/deconstruction-scheduler.ts'),
            'utf8',
        );
        expect(src).toContain('private async raceWithAbort<T>(');
        // 必须用 Promise.race
        expect(src).toContain('return await Promise.race([work, abortPromise]);');
        // 必须在 finally 里解绑监听（否则每次维度执行泄漏一个 listener）
        expect(src).toContain('signal.removeEventListener(\'abort\', onAbort);');
    });

    it('维度执行已接入竞速', () => {
        const src = readFileSync(
            join(ROOT, 'engine/deconstruction-scheduler.ts'),
            'utf8',
        );
        // 关键：breakdownDimension 必须被 raceWithAbort 包住
        expect(src).toContain('await this.raceWithAbort(');
        expect(src).toContain('this.breakdownDimension(task, dimension, (dimProgress, message) => {');
        // 竞速调用必须传 controller.signal
        const raceIdx = src.indexOf('await this.raceWithAbort(');
        const after = src.slice(raceIdx, raceIdx + 3000);
        expect(after).toContain('controller.signal,');
    });

    it('取消竞速的行为契约（模拟）', async () => {
        // 复现 raceWithAbort 的语义
        const raceWithAbort = async <T>(work: Promise<T>, signal: AbortSignal): Promise<T> => {
            if (signal.aborted) throw new Error('任务已取消');
            let onAbort: (() => void) | null = null;
            const abortPromise = new Promise<never>((_, reject) => {
                onAbort = () => reject(new Error('任务已取消'));
                signal.addEventListener('abort', onAbort, { once: true });
            });
            try {
                return await Promise.race([work, abortPromise]);
            } finally {
                if (onAbort) signal.removeEventListener('abort', onAbort);
            }
        };

        const ac = new AbortController();
        // 永不 resolve 的 work（模拟卡死的 await）
        const stuck = new Promise<never>(() => { /* never */ });
        const p = raceWithAbort(stuck, ac.signal);
        // 100ms 后取消
        setTimeout(() => ac.abort(), 100);
        await expect(p).rejects.toThrow('任务已取消');
    });

    it('已 abort 的信号立即抛错（不启动 work）', async () => {
        const raceWithAbort = async <T>(work: Promise<T>, signal: AbortSignal): Promise<T> => {
            if (signal.aborted) throw new Error('任务已取消');
            return work;
        };
        const ac = new AbortController();
        ac.abort();
        await expect(raceWithAbort(Promise.resolve(1), ac.signal)).rejects.toThrow('任务已取消');
    });
});
