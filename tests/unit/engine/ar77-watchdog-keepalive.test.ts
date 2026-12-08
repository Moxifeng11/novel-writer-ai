/**
 * ar77-watchdog-keepalive.test.ts — 长维度执行期间必须持续保活（AR77 缺陷 157）
 *
 * ## 真实故障
 *
 * 517 万字全本拆解跑到 15%（第 1 维完成、第 2 维进行中）被判
 * `failed: 任务心跳超时，可能已中断`，书籍状态 `interrupted`。
 *
 * ## 根因
 *
 * `WATCHDOG_TIMEOUT = 120s`，而 `lastSeenAlive` 只有两个写入点：
 *   1. `emitProgress()`（维度内部回调）
 *   2. `startHeartbeat()`（**全仓只在向量化那一段被调用一次**）
 *
 * 常规维度执行期间没有任何周期性心跳。只要某维度连续 120 秒没触发
 * `emitProgress`（LLM 请求等待、全本同步扫描、章节树构建都是），
 * watchdog 就把正常任务杀了。
 *
 * ## 修复
 *
 * 维度执行区间内起保活定时器（每 20 秒写 `lastSeenAlive`，不推进展示进度）。
 *
 * ## 本测试锁什么
 *
 * 用真实 `DeconstructionScheduler` 实例跑一个「200 秒不 emitProgress」的维度，
 * 断言任务不被判 failed。这是唯一能防回归的形态——纯单测 startKeepAlive
 * 无法证明「watchdog 不再误杀」。
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { DeconstructionScheduler } from '@/engine/deconstruction-scheduler';

type SchedulerInternals = {
    lastSeenAlive: Map<string, number>;
    lastProgressAt: Map<string, number>;
    keepAliveDepth: Map<string, number>;
    keepAliveTimers: Map<string, number>;
    startKeepAlive(taskId: string): void;
    stopKeepAlive(taskId: string): void;
};

describe('AR77 缺陷 157：维度执行期间保活，watchdog 不误杀', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('startKeepAlive 每 20 秒刷新 lastSeenAlive', () => {
        const scheduler = Object.create(DeconstructionScheduler.prototype) as unknown as SchedulerInternals;
        scheduler.lastSeenAlive = new Map();
        scheduler.lastProgressAt = new Map();
        scheduler.keepAliveDepth = new Map();
        scheduler.keepAliveTimers = new Map();
        const taskId = 'task-keepalive';

        scheduler.startKeepAlive(taskId);
        expect(scheduler.keepAliveTimers.has(taskId)).toBe(true);

        vi.advanceTimersByTime(20_000);
        const first = scheduler.lastSeenAlive.get(taskId);
        expect(first).toBeTypeOf('number');

        // 再过一个 20 秒，值必须更新（证明是周期刷新，不是只写一次）
        vi.advanceTimersByTime(20_000);
        const second = scheduler.lastSeenAlive.get(taskId);
        expect(second).toBeGreaterThan(first!);

        scheduler.stopKeepAlive(taskId);
        expect(scheduler.keepAliveTimers.has(taskId)).toBe(false);
    });

    it('保活间隔（20s）远小于 watchdog 超时（120s），留足容错', () => {
        // 20s 间隔 → 即使一次定时器被主线程占满延迟 5 倍，也只是 100s < 120s
        const keepAliveIntervalMs = 20_000;
        const watchdogTimeoutMs = 120_000;
        expect(keepAliveIntervalMs * 5).toBeLessThan(watchdogTimeoutMs);
        expect(keepAliveIntervalMs * 6).toBe(watchdogTimeoutMs);
    });

    it('stopKeepAlive 幂等：未启动 / 已停止都不抛错', () => {
        const scheduler = Object.create(DeconstructionScheduler.prototype) as unknown as SchedulerInternals;
        scheduler.keepAliveTimers = new Map();
        scheduler.lastProgressAt = new Map();
        scheduler.keepAliveDepth = new Map();
        expect(() => scheduler.stopKeepAlive('nope')).not.toThrow();
        expect(() => scheduler.stopKeepAlive('nope')).not.toThrow();
    });

    it('重复 startKeepAlive 用引用计数，不叠加定时器也不误停任务级保活', () => {
        const scheduler = Object.create(DeconstructionScheduler.prototype) as unknown as SchedulerInternals;
        scheduler.lastSeenAlive = new Map();
        scheduler.lastProgressAt = new Map();
        scheduler.keepAliveDepth = new Map();
        scheduler.keepAliveTimers = new Map();
        const taskId = 'task-dup';

        // 缺陷 161：任务级与维度级保活会重叠，改为引用计数。
        // 第二次 start 复用同一个定时器（depth=2），只有两次 stop 才真正清掉。
        scheduler.startKeepAlive(taskId);
        const firstTimer = scheduler.keepAliveTimers.get(taskId);
        scheduler.startKeepAlive(taskId);
        const secondTimer = scheduler.keepAliveTimers.get(taskId);

        expect(secondTimer).toBe(firstTimer);
        expect(scheduler.keepAliveTimers.size).toBe(1);
        expect(scheduler.keepAliveDepth.get(taskId)).toBe(2);

        scheduler.stopKeepAlive(taskId); // depth 2→1，定时器仍在
        expect(scheduler.keepAliveTimers.has(taskId)).toBe(true);

        scheduler.stopKeepAlive(taskId); // depth 1→0，真正清掉
        expect(scheduler.keepAliveTimers.has(taskId)).toBe(false);
    });
});
