/**
 * ar77-worker-disk-cross-origin.test.ts — 磁盘 Worker 跨源失败时回退内联 Blob（AR77 缺陷 148）
 *
 * ## 真实运行时证据（2026-12-08，写作 vault / Obsidian 桌面端）
 *
 * ```
 * p.deconstructionScheduler.workerManager.workerManager.options.workerUrl
 *   = app://fa55f60d…/D:/%E5%B0%8F%E8%AF%B4%E5%B7%A5%E5%9D%8A/…/workers/deconstruction-worker.js?1796673420617
 * new Worker(url)
 *   → Failed to construct 'Worker': Script at 'app://fa55f60d…' cannot be
 *     accessed from origin 'app://obsidian.md'
 * ```
 *
 * 去掉 `?cache-bust` 同样失败 → 不是查询串问题，是**页面 origin（app://obsidian.md）
 * 与资源 origin（app://<vault-hash>）不同源**，Chromium 禁止用它构造 Worker。
 *
 * 同一份产物源码经 `URL.createObjectURL(new Blob([raw]))` 建 Worker → 握手成功，
 * 发 `{type:'ping'}` 有回包。所以修复方向是「磁盘优先 + 失败回退内联 Blob」。
 *
 * ## 顺带发现的第二个缺陷
 *
 * `warmInlineWorkerUrls()` 在生产代码里**从未被调用**（只有测试调），
 * 因此 `resolveInlineWorkerUrl()` 永远返回 null —— 内联兜底形同不存在。
 * 本测试锁住「按需解压」的新入口 `ensureInlineWorkerUrl()`。
 */
import { describe, expect, it, vi, afterEach, beforeAll, afterAll } from 'vitest';
import {
    disposeInlineWorkerUrls,
    ensureInlineWorkerUrl,
    isDiskWorkerMarkedUnavailable,
    markDiskWorkerUnavailable,
    resolveInlineWorkerUrl,
    resetWorkerDiskProbe,
} from '@/shared/plugin-worker-url';
import { WorkerManager } from '../../../services/worker-manager';

/** 复刻 Chromium 的跨源拒绝：磁盘 app:// URL 一律构造失败，Blob URL 放行。 */
class CrossOriginStrictWorker {
    static instances: CrossOriginStrictWorker[] = [];
    listeners = new Map<string, Set<(event: any) => void>>();
    terminated = false;
    /** 握手是否已安排（只在真正有 message 监听者后才发，避免丢事件后干等 5s 超时） */
    private handshakeScheduled = false;

    constructor(readonly url: string) {
        if (url.startsWith('app://')) {
            throw new Error(
                `Failed to construct 'Worker': Script at '${url}' cannot be accessed from origin 'app://obsidian.md'`
            );
        }
        if (!url.startsWith('blob:')) {
            throw new Error(`Unexpected worker url: ${url}`);
        }
        CrossOriginStrictWorker.instances.push(this);
    }

    addEventListener(type: string, listener: (event: any) => void): void {
        const set = this.listeners.get(type) ?? new Set();
        set.add(listener);
        this.listeners.set(type, set);
        // 真实 Worker 在脚本执行后才发 worker:ready；这里等监听者挂上再发，
        // 否则事件丢失会让 manager 空等 5s 超时，测试 teardown 时仍有悬着的 timer。
        if (type === 'message' && !this.handshakeScheduled && !this.terminated) {
            this.handshakeScheduled = true;
            queueMicrotask(() => {
                if (!this.terminated) this.emit('message', { type: 'worker:ready' });
            });
        }
    }

    removeEventListener(type: string, listener: (event: any) => void): void {
        this.listeners.get(type)?.delete(listener);
    }

    postMessage(): void {}

    terminate(): void {
        this.terminated = true;
    }

    emit(type: string, data?: unknown): void {
        const event = { data } as MessageEvent<unknown>;
        for (const listener of this.listeners.get(type) ?? []) listener(event);
    }
}

const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0));

describe('AR77 缺陷 148：磁盘 Worker 跨源 → 内联 Blob 回退', () => {
    /**
     * AR77 缺陷 148 测试收尾（二次修复）。
     *
     * 之前用 `await tick()` 三连试图 drain 在途微任务，仍偶发
     * `EnvironmentTeardownError: Closing rpc while "onUserConsoleLog" was pending`
     * —— 因为 `vi.resetModules()` 会重载模块，重载期间 manager 内部的
     * `setInterval`/`setTimeout` 回调仍在排队，teardown 后才打日志。
     *
     * 现在的做法（第三次修复，彻底版）：
     *
     * 1. **Worker 替身在整个 describe 生命周期内都存在**（beforeAll stub、
     *    afterAll 才清）——残留异步回调随时有 Worker 可用，不会抛
     *    "Worker is not defined"；
     * 2. afterEach 只清**实例列表与缓存**，不碰全局替身；
     * 3. 每个用例自己 `manager.destroy()`（terminate + 清队列）。
     *
     * 之前两版失败原因：切掉 `Worker` 替身时仍有异步链在跑。
     */
    beforeAll(() => {
        vi.stubGlobal('Worker', CrossOriginStrictWorker);
    });

    afterAll(() => {
        vi.unstubAllGlobals();
    });

    afterEach(async () => {
        await tick();
        await tick();
        CrossOriginStrictWorker.instances = [];
        // 注意：**不要** restoreAllMocks——它会连带清掉 Worker stub 与
        // 各用例 spyOn 的 createObjectURL，导致下一个用例建不出 worker。
        // 每个用例的 spy 由用例自身负责（同一 describe 内互不影响）。
        disposeInlineWorkerUrls();
        // 复位模块级探测状态（markDiskWorkerUnavailable 是模块级状态）
        resetWorkerDiskProbe();
        await tick();
    });

    it('ensureInlineWorkerUrl 未预热也能按需解压出 Blob URL（旧实现永远 null）', async () => {
        // 不调用 warmInlineWorkerUrls：模拟生产代码从未预热
        expect(resolveInlineWorkerUrl('deconstruction-worker.js')).toBeNull();

        const url = await ensureInlineWorkerUrl('deconstruction-worker.js');
        expect(url).toMatch(/^blob:/);
        // 二次调用命中缓存
        expect(await ensureInlineWorkerUrl('deconstruction-worker.js')).toBe(url);
    });

    it('未知 worker 名按需解压返回 null', async () => {
        expect(await ensureInlineWorkerUrl('not-exist.js')).toBeNull();
    });

    it('markDiskWorkerUnavailable 让后续解析跳过磁盘脚本', () => {
        expect(isDiskWorkerMarkedUnavailable()).toBe(false);
        markDiskWorkerUnavailable();
        expect(isDiskWorkerMarkedUnavailable()).toBe(true);
    });

    it('磁盘 URL 构造抛跨源错误时，WorkerManager 自动用内联 Blob 建池', async () => {
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:inline-deconstruction');

        const manager = new WorkerManager({
            maxWorkers: 1,
            fallbackToMain: false,
            workerUrl: 'app://vault-hash/D:/vault/workers/deconstruction-worker.js?1',
            workerFile: 'deconstruction-worker.js',
        });

        // 触发 spawn：executeTask 会把任务排进队列
        const task = manager.executeTask('deconstruct:style', { text: 'x' });
        const rejection = task.catch(() => undefined);

        // 回退链路是异步的：磁盘构造失败 → ensureInlineWorkerUrl() 解压 gzip →
        // 再用 Blob URL 建 Worker。gzip 解压比 3 个 tick 慢得多，必须显式等待
        // 「Blob worker 出现」，否则测试结束早于回退完成，afterEach 清掉全局替身后
        // 第二次 attemptCreateWorker 会抛 "Worker is not defined"。
        for (let i = 0; i < 50 && CrossOriginStrictWorker.instances.length === 0; i += 1) {
            await new Promise<void>(resolve => setTimeout(resolve, 20));
        }

        // 建出来的是 Blob worker，而不是全池为空
        expect(CrossOriginStrictWorker.instances.length).toBeGreaterThanOrEqual(1);
        expect(CrossOriginStrictWorker.instances.every(w => w.url.startsWith('blob:'))).toBe(true);
        expect(CrossOriginStrictWorker.instances[0].url).toBe('blob:inline-deconstruction');
        // 磁盘被标记不可用：后续 spawn 不再尝试 app://
        // （markDiskWorkerUnavailable 在回退前调用，但可能与 worker 创建有微任务时序差）
        for (let i = 0; i < 50 && !isDiskWorkerMarkedUnavailable(); i += 1) {
            await new Promise<void>(resolve => setTimeout(resolve, 20));
        }
        expect(isDiskWorkerMarkedUnavailable()).toBe(true);

        task.cancel();
        await rejection;
        // 等 worker 握手定时器清干净再销毁，避免 teardown 期还有异步日志
        await tick();
        manager.destroy();
    });

    it('workerUrl 缺失但给了 workerFile：直接解压内联，绝不建「无处理器的裸 Worker」', async () => {
        // 社区 3 文件安装下 resolvePluginWorkerUrl 可能返回 null（warm 未完成）：
        // 旧实现会退到 createInlineWorkerCode() 空壳 —— Worker 能在池里占位，
        // 但每个任务都收 Unknown task type，且池永远「可用」，比降级主线程更糟。
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:inline-from-file');

        const manager = new WorkerManager({
            maxWorkers: 1,
            fallbackToMain: false,
            workerUrl: undefined,
            workerFile: 'deconstruction-worker.js',
        });

        const task = manager.executeTask('deconstruct:style', { text: 'x' });
        const rejection = task.catch(() => undefined);
        // 内联解压是异步的，显式等待 Blob worker 出现
        for (let i = 0; i < 50 && CrossOriginStrictWorker.instances.length === 0; i += 1) {
            await new Promise<void>(resolve => setTimeout(resolve, 20));
        }

        // 关键：用的是内联产物源码，不是空壳运行时
        expect(CrossOriginStrictWorker.instances.length).toBeGreaterThanOrEqual(1);
        expect(CrossOriginStrictWorker.instances.every(w => w.url === 'blob:inline-from-file')).toBe(true);
        task.cancel();
        await rejection;
        manager.destroy();
    });

    it('磁盘不可用 + 有 workerFile：直接走内联，不再尝试 app://（少一次失败）', async () => {
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:inline-quality');
        markDiskWorkerUnavailable();

        const manager = new WorkerManager({
            maxWorkers: 1,
            fallbackToMain: false,
            workerUrl: 'app://vault-hash/D:/vault/workers/quality-worker.js',
            workerFile: 'quality-worker.js',
        });

        const task = manager.executeTask('deconstruct:style', { text: 'x' });
        const rejection = task.catch(() => undefined);
        // 内联解压是异步的，显式等待 Blob worker 出现
        for (let i = 0; i < 50 && CrossOriginStrictWorker.instances.length === 0; i += 1) {
            await new Promise<void>(resolve => setTimeout(resolve, 20));
        }

        expect(CrossOriginStrictWorker.instances.length).toBeGreaterThanOrEqual(1);
        expect(CrossOriginStrictWorker.instances.every(w => w.url === 'blob:inline-quality')).toBe(true);
        task.cancel();
        await rejection;
        manager.destroy();
    });
});
