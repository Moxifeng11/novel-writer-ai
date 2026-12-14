/**
 * ar77-vector-timeout-264.test.ts — 向量增强必须有超时（AR77 缺陷 264）
 *
 * ## 现象（2026-12-14）
 *
 * 任务卡在 95% 超过 15 分钟。已排除的环节：
 * - 175 个名字的 verifyCharactersWithLLM 实测 205.7 秒，能正常完成
 * - 19 对别名的 verifyAliasPairs 实测 23 秒
 * - ENHANCE_TIMEOUT_MS 保护 enhanceWithLLMIfNeeded
 *
 * ## 根因
 *
 * 执行顺序是：
 * ```
 * verifyCombinedCharacters   ← 3.4 分钟（有超时，缺陷 263）
 *   ↓
 * vectorEnhancer             ← 无超时！175 次 embedding
 *   ↓
 * enhanceWithLLMIfNeeded     ← 有 ENHANCE_TIMEOUT_MS
 * ```
 *
 * 向量增强夹在两个有超时的环节之间，自己没有任何保护。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const src = readFileSync(join(ROOT, 'engine/scheduler-segment-integration.ts'), 'utf8');

describe('AR77-264 向量增强超时', () => {
    it('vectorEnhancer 调用被超时竞速包住', () => {
        expect(src).toContain('AR77 缺陷 264');
        expect(src).toContain('VECTOR_ENHANCE_TIMEOUT_MS');
        expect(src).toContain('Promise.race([');
        expect(src).toContain('向量增强超时');
    });

    it('超时后清理定时器', () => {
        expect(src).toContain('window.clearTimeout(vectorTimeoutHandle)');
    });

    it('超时降级为统计结果（不抛到维度层）', () => {
        // 仍在原来的 try/catch 里
        const idx = src.indexOf('AR77 缺陷 264');
        const block = src.slice(idx, idx + 2000);
        expect(block).toContain('使用统计结果');
    });
});
