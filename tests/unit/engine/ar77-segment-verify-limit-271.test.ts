/**
 * ar77-segment-verify-limit-271.test.ts — 分块路径的送审上限（AR77 缺陷 271–272）
 *
 * ## 现象（2026-12-14，sensenova-6.8-flash-lite）
 *
 * 499 个候选全量送审 → 25 批 → 实测总耗时 ~856 秒。
 * 任务卡 95% 达 23 分钟后以 `aborted` 失败，报告完全没有更新。
 *
 * ## 缺陷 271：两个路径策略不一致
 *
 * | 路径 | 送审上限 | 可疑度加权 |
 * |---|---|---|
 * | 单块 `analyze()` | **MAX_LLM_VERIFY = 120** | ✅ |
 * | 分块 `verifyCombinedCharacters` | **无上限** | ❌ |
 *
 * 大书必然走分块 → 送审量随候选数线性膨胀 → 超时/卡死。
 *
 * ## 缺陷 272：限流退避锁死并发
 *
 * `rateLimitHits` 每次成功只 -0.5，指数退避 `2^n` 被截到 60 秒，
 * 且 `rateLimitBackoffUntil` 从不清零 → 并发长期停在 1。
 * 实测 2 批请求串行跑了 68.5 秒（并发 4 时只需约 35 秒）。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const segSrc = readFileSync(join(ROOT, 'engine/scheduler-segment-integration.ts'), 'utf8');
const apiSrc = readFileSync(join(ROOT, 'engine/ai-api-client.ts'), 'utf8');

describe('AR77-271 分块路径也要限制送审数量', () => {
    it('分块路径有 MAX_LLM_VERIFY 上限', () => {
        expect(segSrc).toContain('AR77 缺陷 271');
        expect(segSrc).toContain('const MAX_LLM_VERIFY = 120;');
        expect(segSrc).toContain('const toVerify = ranked.slice(0, MAX_LLM_VERIFY);');
    });

    it('可疑度加权与单块路径一致（有更短前缀候选的优先送审）', () => {
        expect(segSrc).toContain('const suspectScore = (name: string): number => {');
        expect(segSrc).toContain('if (parent.length >= 2 && candidateNameSet.has(parent)) return 1000;');
    });

    it('未送审的长尾保留，只剔除「已送审且被判掉」的', () => {
        expect(segSrc).toContain('const verifiedNameSet = new Set(candidates.map(c => c.name));');
        expect(segSrc).toContain('return !verifiedNameSet.has(name) || keep.has(name);');
    });

    it('记录送审比例（可观测）', () => {
        expect(segSrc).toContain('角色校验送审 ${candidates.length}/${finalCharacters.length}');
        expect(segSrc).toContain('个低频长尾未送审，保留统计结果');
    });

    it('注释记录 499 候选 / 856 秒的真实数据', () => {
        expect(segSrc).toContain('499 个候选全量送审');
    });
});

describe('AR77-272 限流退避可恢复', () => {
    it('指数用 hits-1，退避上限降到 30 秒', () => {
        expect(apiSrc).toContain('AR77 缺陷 272');
        expect(apiSrc).toContain('const exponent = Math.min(4, Math.max(0, AIApiClient.rateLimitHits - 1));');
        expect(apiSrc).toContain('Math.min(2_000 * Math.pow(2, exponent), 30_000)');
    });

    it('成功时按 1 衰减（不是 0.5）', () => {
        expect(apiSrc).toContain('AIApiClient.rateLimitHits = Math.max(0, AIApiClient.rateLimitHits - 1);');
        expect(apiSrc).not.toContain('AIApiClient.rateLimitHits - 0.5');
    });

    it('归零时清空退避时间戳（避免错位）', () => {
        expect(apiSrc).toContain('AIApiClient.rateLimitBackoffUntil = 0;');
    });
});
