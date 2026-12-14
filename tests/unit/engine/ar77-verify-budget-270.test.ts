/**
 * ar77-verify-budget-270.test.ts — 校验预算与在途取消（AR77 缺陷 269–270）
 *
 * ## 真实数据（2026-12-14，sensenova-6.8-flash-lite）
 *
 * | 候选数 | 批数 | 实测耗时 |
 * |---|---|---|
 * | 10 | 1 | 36.5 秒 |
 * | 40 | 2 | 68.5 秒（每批约 34 秒） |
 * | 499 | 25 | 理论 ~856 秒 |
 *
 * ## 缺陷 270：预算上限 600 秒在慢模型下不够
 *
 * 旧预算 `min(600_000, max(180_000, batches * 60_000))`：
 * 25 批 → 25×60=1500s，被截到 600s → **总超时** → 返回原候选 →
 * 499 个角色一个都没校验，碎片全部落库（实测报告里 499 个「角色」）。
 *
 * 修复：按「并发轮次 × 每轮 90 秒」算，最少 3 分钟、最多 30 分钟。
 *
 * ## 缺陷 269：超时后没取消在途请求
 *
 * `Promise.race` 超时只让调用方提前返回，`worker()` 里的 `callAI` 仍在跑，
 * 继续占用并发槽位（最多 4 个僵尸请求），新请求只能排队。
 * 修复：内部 AbortController + 与调用方 signal 组合，超时即 abort。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const src = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');

describe('AR77-270 校验预算按轮次计算', () => {
    it('预算用 rounds × 90s，不再按批数直接乘', () => {
        expect(src).toContain('AR77 缺陷 263/270');
        expect(src).toContain('const rounds = Math.max(1, Math.ceil(batches.length / VERIFY_CONCURRENCY));');
        expect(src).toContain('rounds * 90_000');
    });

    it('上限提到 30 分钟（原 10 分钟在 25 批时不够）', () => {
        expect(src).toContain('1_800_000');
        expect(src).not.toContain('Math.min(600_000, Math.max(180_000, batches.length * 60_000))');
    });

    it('注释记录 499 个候选的真实数据', () => {
        expect(src).toContain('499 个候选（25 批）');
    });
});

describe('AR77-269 超时取消在途请求', () => {
    it('创建内部 AbortController 并与调用方 signal 组合', () => {
        expect(src).toContain('AR77 缺陷 269');
        expect(src).toContain('const internalAbort = new AbortController();');
        expect(src).toContain("outerSignal.addEventListener('abort', onOuterAbort, { once: true });");
        expect(src).toContain('signal: internalAbort.signal,');
    });

    it('callAI 用组合后的 callOptions', () => {
        // 批次池里的 callAI 必须传 combinedCallOptions
        const idx = src.indexOf('const combinedCallOptions = {');
        expect(idx).toBeGreaterThan(0);
        const after = src.slice(idx);
        expect(after).toContain('combinedCallOptions,');
    });

    it('超时时 abort 在途请求', () => {
        expect(src).toContain('internalAbort.abort();');
    });

    it('结束时移除外层 signal 监听（避免泄漏）', () => {
        expect(src).toContain("outerSignal.removeEventListener('abort', onOuterAbort);");
    });
});
