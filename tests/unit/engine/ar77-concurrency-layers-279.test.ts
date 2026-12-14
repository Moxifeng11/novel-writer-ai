/**
 * ar77-concurrency-layers-279.test.ts — 两层并发限制必须一致（AR77 缺陷 279）
 *
 * ## 现象（2026-12-14）
 *
 * 把 `VERIFY_CONCURRENCY` 从 4 提到 8 后重跑，全量 1159 个候选仍花 18 分钟
 * （预算 12 分钟），`verifyCache` 始终为 0。
 *
 * ## 根因：上下两层并发限制不一致
 *
 * | 层 | 常量 | 值 |
 * |---|---|---|
 * | 上层（worker 数） | `LLMEnhancer.VERIFY_CONCURRENCY` | 8 |
 * | 底层（请求配额） | `AIApiClient.MAX_CONCURRENT_LIGHT` | **4** |
 *
 * `sensenova-6.8-flash-lite` 含 `flash` → 命中 LIGHT 档。
 * 上层 8 个 worker 中，后 4 个全卡在 `acquireCallSlot` 排队，
 * **实际并发仍是 4** —— 提高 `VERIFY_CONCURRENCY` 等于白设。
 *
 * ## 修复
 *
 * `MAX_CONCURRENT_LIGHT` 4 → 8。依据是实测：8 个并发请求全部成功、
 * 总耗时 15.4 秒（串行应约 16 秒），服务端不拒绝。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const apiSrc = readFileSync(join(ROOT, 'engine/ai-api-client.ts'), 'utf8');
const enhSrc = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');

describe('AR77-279 两层并发限制一致', () => {
    it('MAX_CONCURRENT_LIGHT 提到 8', () => {
        expect(apiSrc).toContain('AR77 缺陷 279');
        expect(apiSrc).toContain('private static readonly MAX_CONCURRENT_LIGHT = 8;');
    });

    it('VERIFY_CONCURRENCY 也是 8（两层相同）', () => {
        expect(enhSrc).toContain('const VERIFY_CONCURRENCY = 8;');
    });

    it('注释说明两层的关系（上层设 8 底层只放 4 会排队）', () => {
        expect(apiSrc).toContain('多出的 4 个 worker 全卡在 `acquireCallSlot` 排队');
    });

    it('flash 模型命中 LIGHT 档（确认匹配逻辑）', () => {
        expect(apiSrc).toContain("m.includes('flash')");
    });
});
