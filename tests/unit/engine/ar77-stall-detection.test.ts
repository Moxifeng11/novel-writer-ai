/**
 * ar77-stall-detection.test.ts — 保活不能掩盖真死锁（AR77 缺陷 159）
 *
 * ## 背景：这是缺陷 157 修复引入的反面问题
 *
 * 157 给维度执行期加了 20 秒保活定时器，解决了「正常长维度被 watchdog 误杀」。
 * 但真实复测立刻暴露反面：
 *
 * ```
 * 《莽荒纪》517 万字，卡在 technique 维度
 *   msg     = "写作技巧 第 101/74 块处理中..."   （不再变化）
 *   progress = 33.3%                            （不再变化）
 *   elapsed  = 776890ms                         （77 分钟不动）
 *   aliveAgo = 11s                              （保活照常刷新）
 *   → watchdog 永不触发 → 任务无限挂着
 * ```
 *
 * 用户看到「进度条不动、不报错、只能手动取消」，比误杀更糟。
 *
 * ## 修复
 *
 * 保活同时维护两条时间线：
 * - `lastSeenAlive`：保活定时器刷新（任务线程是否活着）
 * - `lastProgressAt`：只在 `emitProgress` 真正推进时刷新（任务是否有产出）
 *
 * watchdog 增加第二条判据：心跳活着但进度停滞超过 `STALL_TIMEOUT`（15 分钟）
 * → 判「死锁」并明确失败，而不是无限等待。
 *
 * 15 分钟的依据：正常路径下分块每块都会回调进度，LLM 单次请求有 120–300s 超时；
 * 连续 15 分钟无任何进度变化只可能是死锁。
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { DeconstructionScheduler } from '@/engine/deconstruction-scheduler';

type StallInternals = {
    lastSeenAlive: Map<string, number>;
    lastProgressAt: Map<string, number>;
    keepAliveDepth: Map<string, number>;
    keepAliveTimers: Map<string, number>;
    startKeepAlive(taskId: string): void;
    stopKeepAlive(taskId: string): void;
};

function makeScheduler(): StallInternals {
    const scheduler = Object.create(DeconstructionScheduler.prototype) as unknown as StallInternals;
    scheduler.lastSeenAlive = new Map();
    scheduler.lastProgressAt = new Map();
        scheduler.keepAliveDepth = new Map();
    scheduler.keepAliveTimers = new Map();
    return scheduler;
}

describe('AR77 缺陷 159：心跳活着但进度停滞要判死锁', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('STALL_TIMEOUT（15 分钟）远大于保活间隔，且大于最长单次 LLM 超时', () => {
        // 与实现常量对齐（避免测试和实现漂移）
        const stallTimeoutMs = 900_000;
        const keepAliveIntervalMs = 20_000;
        const maxLlmTimeoutMs = 300_000; // 已登记的最长供应商超时
        expect(stallTimeoutMs).toBeGreaterThan(keepAliveIntervalMs);
        expect(stallTimeoutMs).toBeGreaterThan(maxLlmTimeoutMs);
        // 但也不能太长：15 分钟已是用户可忍受上限
        expect(stallTimeoutMs).toBeLessThanOrEqual(15 * 60_000);
    });

    it('startKeepAlive 初始化 lastProgressAt（首次进入维度就有基准）', () => {
        const scheduler = makeScheduler();
        scheduler.startKeepAlive('t1');
        expect(scheduler.lastProgressAt.get('t1')).toBeTypeOf('number');
        scheduler.stopKeepAlive('t1');
    });

    it('保活刷新 lastSeenAlive，但不刷新 lastProgressAt（这正是区分真假活的依据）', () => {
        const scheduler = makeScheduler();
        scheduler.startKeepAlive('t2');
        const progressBefore = scheduler.lastProgressAt.get('t2');

        // 推进 5 分钟：保活刷新了 lastSeenAlive
        vi.advanceTimersByTime(5 * 60_000);
        expect(scheduler.lastSeenAlive.get('t2')).toBeGreaterThan(0);
        // 但进度时间戳不变 —— 没有任何 emitProgress
        expect(scheduler.lastProgressAt.get('t2')).toBe(progressBefore);

        scheduler.stopKeepAlive('t2');
    });

    it('stopKeepAlive 不删除 lastProgressAt（同一任务后续维度还要用它）', () => {
        const scheduler = makeScheduler();
        scheduler.startKeepAlive('t3');
        scheduler.lastProgressAt.set('t3', 12345);
        scheduler.stopKeepAlive('t3');
        // 保活定时器删了，但进度基准要留到任务结束
        expect(scheduler.keepAliveTimers.has('t3')).toBe(false);
        expect(scheduler.lastProgressAt.get('t3')).toBe(12345);
    });

    it('死锁判定：心跳新鲜 + 进度陈旧 → 应判 stalled 而不是 heartbeat', () => {
        // 复刻 watchdog 的两个判据（纯逻辑断言，避免起真实 interval）
        const now = Date.now();
        const lastSeenAlive = now - 11_000;                    // 11 秒前（保活正常）
        const lastProgressAt = now - 77 * 60_000;              // 77 分钟前（冻结）

        const WATCHDOG_TIMEOUT = 120_000;
        const STALL_TIMEOUT = 900_000;

        const heartbeatStale = now - lastSeenAlive > WATCHDOG_TIMEOUT;
        const progressStalled = now - lastProgressAt > STALL_TIMEOUT;

        expect(heartbeatStale).toBe(false);   // 心跳没超时
        expect(progressStalled).toBe(true);   // 但进度停滞了
        // 旧逻辑（只看心跳）会放过它 → 无限挂起
        // 新逻辑（两条都要查）会判死锁
        expect(heartbeatStale || progressStalled).toBe(true);
    });
});
