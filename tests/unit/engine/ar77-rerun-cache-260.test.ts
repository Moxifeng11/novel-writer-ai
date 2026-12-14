/**
 * ar77-rerun-cache-260.test.ts — 重跑必须先清缓存（AR77 缺陷 260）
 *
 * ## 真实事故（2026-12-14）
 *
 * 修完缺陷 251–259 后连续三次 `rerunBook(bookId, ['character'])`：
 * - 任务都显示「完成 100%」
 * - 报告文件时间戳不变
 * - 日志里没有任何维度小节
 *
 * 根因：`dimensionCache` 键是 `bookId:dimension` + 内容哈希。
 * 用户点「重新拆解」时期望按当前代码重算，而内容哈希没变 → 命中缓存 →
 * `saveDimensionResult` 把余额耗尽那轮留下的 202 个角色垃圾结果再写一遍。
 *
 * 三次「重跑」全都没跑。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const src = readFileSync(join(ROOT, 'engine/deconstruction-scheduler.ts'), 'utf8');

describe('AR77-260 重跑必须清缓存', () => {
    it('rerunBook 清除本书维度缓存', () => {
        expect(src).toContain('AR77 缺陷 260');
        const idx = src.indexOf('async rerunBook(');
        expect(idx).toBeGreaterThan(0);
        const block = src.slice(idx, idx + 1800);
        expect(block).toContain('this.dimensionCache.delete(key)');
        expect(block).toContain('key.startsWith(`${bookId}:`)');
    });

    it('清缓存发生在 addTask 之前', () => {
        const idx = src.indexOf('async rerunBook(');
        const block = src.slice(idx, idx + 1800);
        const clearIdx = block.indexOf('this.dimensionCache.delete(key)');
        const addIdx = block.indexOf('return await this.addTask(');
        expect(clearIdx).toBeGreaterThan(0);
        expect(addIdx).toBeGreaterThan(clearIdx);
    });

    it('记录重跑日志（便于用户/开发者确认缓存已清）', () => {
        const idx = src.indexOf('async rerunBook(');
        const block = src.slice(idx, idx + 1800);
        expect(block).toContain('已清除维度缓存');
    });

    it('不传 dimensions 时也清全部（不留旧缓存骗人）', () => {
        const idx = src.indexOf('async rerunBook(');
        const block = src.slice(idx, idx + 1800);
        // 清缓存循环不能带 dimensions 过滤
        expect(block).toContain('for (const key of Array.from(this.dimensionCache.keys()))');
    });
});
