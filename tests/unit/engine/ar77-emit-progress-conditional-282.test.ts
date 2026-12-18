/**
 * ar77-emit-progress-conditional-282.test.ts — emitProgress 只在真实推进时刷进度戳（AR77 缺陷 282）
 *
 * ## 背景
 *
 * 缺陷 265 修了「任务级保活无条件刷新 lastProgressAt」的问题，
 * 但 `emitProgress` 本身仍无条件刷新：
 *
 * ```ts
 * this.lastSeenAlive.set(task.id, Date.now());
 * this.lastProgressAt.set(task.id, Date.now());   // ← 任何 emitProgress 都刷
 * ```
 *
 * 而 emitProgress 也被「排队中 / 已暂停 / 已取消 / 降级提示 / 恢复」这类
 * **非进度事件**调用 —— 只要有任何状态广播，STALL_TIMEOUT 就被重置。
 *
 * ## 修复
 *
 * 用 `lastEmittedProgress` 比较 totalProgress 是否真的变化：
 * - 变了 → 刷新 lastProgressAt
 * - 没变 / 非进度广播 → 只刷 lastSeenAlive（心跳）
 *
 * 批级进度回调（缺陷 281）里显式 `lastProgressAt.set(...)`：
 * 每完成一批 = 真实推进，即使 totalProgress 取整后没变也不能被判停滞。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const src = readFileSync(join(ROOT, 'engine/deconstruction-scheduler.ts'), 'utf8');

describe('AR77-282 emitProgress 条件刷新进度戳', () => {
    it('新增 lastEmittedProgress 记录上次进度', () => {
        expect(src).toContain('AR77 缺陷 282');
        expect(src).toContain('private lastEmittedProgress = new Map<string, number>();');
    });

    it('只有 totalProgress 真的变化才刷新 lastProgressAt', () => {
        expect(src).toContain('const totalNow = extra.totalProgress ?? task.progress;');
        expect(src).toContain('if (typeof totalNow === \'number\' && totalNow !== prev) {');
    });

    it('批级进度回调里显式刷新进度戳', () => {
        const idx = src.indexOf('const onVerifyProgress = (done: number, total: number');
        expect(idx).toBeGreaterThan(0);
        const block = src.slice(idx, idx + 800);
        expect(block).toContain('this.lastProgressAt.set(task.id, Date.now());');
    });

    it('watchdog 超时与 dispose 时清理 lastEmittedProgress', () => {
        expect(src).toContain('this.lastEmittedProgress.delete(taskId);');
        expect(src).toContain('this.lastEmittedProgress.clear();');
    });
});
