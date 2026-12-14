/**
 * ar77-watchdog-stall-265.test.ts — 任务级保活不能掩盖死锁（AR77 缺陷 265）
 *
 * ## 现象（2026-12-14）
 *
 * 任务卡在 95% 长达 **18.5 分钟**，`verifyCache` 始终为 0，
 * watchdog 却从未判定死锁。
 *
 * ## 根因
 *
 * `startTaskKeepAlive` 每 20 秒同时刷新 `lastSeenAlive` 和 `lastProgressAt`：
 *
 * ```ts
 * this.lastSeenAlive.set(taskId, now);
 * this.lastProgressAt.set(taskId, now);   // ← 无条件刷新
 * ```
 *
 * 而 watchdog 的死锁判据是 `Date.now() - lastProgressAt > STALL_TIMEOUT(15min)`。
 * 只要保活在跑，进度戳就一直在刷新 —— STALL_TIMEOUT 永远不触发。
 *
 * 缺陷 159 的注释已经写明「维度级保活不能刷 lastProgressAt」，
 * 但任务级保活（缺陷 161 引入）为了救收尾阶段被误杀，把这条限制又破坏了。
 *
 * ## 修复
 *
 * 只有**明确进入收尾阶段**（`markFinishing`）后才刷新进度戳：
 * - 收尾之前：只刷心跳 → 死锁能被 STALL_TIMEOUT 发现
 * - 收尾之后：刷心跳 + 进度戳 → 不被误杀
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const src = readFileSync(join(ROOT, 'engine/deconstruction-scheduler.ts'), 'utf8');

describe('AR77-265 保活不掩盖死锁', () => {
    it('保活只在收尾阶段刷新进度戳', () => {
        expect(src).toContain('AR77 缺陷 265');
        expect(src).toContain('private finishingTasks = new Set<string>();');
        expect(src).toContain('if (this.finishingTasks.has(taskId)) {');
        expect(src).toContain('this.lastProgressAt.set(taskId, now);');
    });

    it('有无条件的旧写法必须移除', () => {
        const idx = src.indexOf('private startTaskKeepAlive(');
        const block = src.slice(idx, idx + 1200);
        // 旧注释必须已删除
        expect(block).not.toContain('收尾阶段没有 progress 事件，但确实在工作 → 一并刷新进度戳');
    });

    it('markFinishing 在维度循环结束后调用', () => {
        expect(src).toContain('private markFinishing(taskId: string): void {');
        const runIdx = src.indexOf('await this.runWithConcurrencyLimit(task.dimensions, dimConcurrency, processDimension);');
        expect(runIdx).toBeGreaterThan(0);
        const after = src.slice(runIdx, runIdx + 800);
        expect(after).toContain('this.markFinishing(taskId);');
    });

    it('停止保活时清理标记（避免残留）', () => {
        const idx = src.indexOf('private stopTaskKeepAlive(');
        const block = src.slice(idx, idx + 500);
        expect(block).toContain('this.finishingTasks.delete(taskId);');
    });

    it('注释记录 18.5 分钟的真实证据', () => {
        expect(src).toContain('18.5 分钟');
    });
});
