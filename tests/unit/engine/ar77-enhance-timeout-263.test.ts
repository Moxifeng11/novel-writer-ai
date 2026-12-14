/**
 * ar77-enhance-timeout-263.test.ts — LLM 增强各环节都要有超时（AR77 缺陷 263）
 *
 * ## 现象（2026-12-14，连续三次）
 *
 * 全本重拆都卡在 95% 不再前进，每次超过 20 分钟。95% 是
 * `onEnhanceProgress` 的区间，但 `verifyCombinedCharacters`
 *（含 `verifyCharactersWithLLM` 与 `verifyAliasPairs`）在
 * `enhanceWithLLMIfNeeded` **之前**执行 —— 它有 try/catch 但没有超时。
 *
 * 一旦某个 LLM 请求挂住（网络层不超时），整个维度无限等待，
 * `ENHANCE_TIMEOUT_MS`（10 分钟）根本管不到。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const src = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');

describe('AR77-263 LLM 增强超时保护', () => {
    it('verifyAliasPairs 有超时竞速', () => {
        expect(src).toContain('AR77 缺陷 263');
        expect(src).toContain('ALIAS_PAIR_TIMEOUT_MS');
        expect(src).toContain('别名对判定超时');
    });

    it('批次池有总超时（单批 try/catch 不够）', () => {
        expect(src).toContain('verifyBudgetMs');
        expect(src).toContain('角色校验总超时');
    });

    it('超时按并发轮次缩放（缺陷 270 修正：原公式上限 600s 在 25 批时不够）', () => {
        // 263 初版是 min(600_000, max(180_000, batches * 60_000))，
        // 25 批（499 候选）→ 截到 600s → 总超时 → 全部候选未校验。
        // 270 改为 rounds × 90_000，上限 30 分钟。
        expect(src).toContain('rounds * 90_000');
        expect(src).not.toContain('batches.length * 60_000');
    });

    it('超时后清理定时器（不留悬挂 handle）', () => {
        expect(src).toContain('window.clearTimeout(verifyTimeoutHandle)');
    });
});
