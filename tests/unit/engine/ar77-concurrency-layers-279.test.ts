/**
 * ar77-concurrency-layers-279.test.ts — 并发上限的实测边界（AR77 缺陷 279–280）
 *
 * ## 279：两层并发限制要一致（曾经不一致，上层 8 底层 4）
 *
 * 279 把 `MAX_CONCURRENT_LIGHT` 提到 8，让两层一致。
 *
 * ## 280：实测推翻 8 并发
 *
 * 8 并发下的逐请求延迟（sensenova-6.8-flash-lite，同一小 prompt）：
 *
 * | 请求 | 耗时 |
 * |---|---|
 * | 1, 3, 4, 5 | 2.5–2.7 秒 |
 * | 6, 7 | 5.6–5.9 秒 |
 * | 2 | **64.6 秒** |
 * | 8 | 9.9 秒后**失败** |
 *
 * 服务端在 8 并发时严重排队，单请求延迟恶化 25 倍，且出现失败。
 * **提高并发不会缩短总时间**——只会把延迟堆到个别请求上。
 *
 * ## 结论
 *
 * 两层都回到 4（实测稳定上限）。要减少总耗时只能减少批数，
 * 不能提高并发（单批也不能加大：50/批实测输出被截断）。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const apiSrc = readFileSync(join(ROOT, 'engine/ai-api-client.ts'), 'utf8');
const enhSrc = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');

describe('AR77-279/280 并发上限', () => {
    it('两层并发都回到 4（实测稳定上限）', () => {
        expect(apiSrc).toContain('private static readonly MAX_CONCURRENT_LIGHT = 4;');
        expect(enhSrc).toContain('const VERIFY_CONCURRENCY = 4;');
    });

    it('注释记录 8 并发的实测延迟（2.5s → 64.6s + 失败）', () => {
        expect(apiSrc).toContain('64.6 秒');
        expect(apiSrc).toContain('AR77 缺陷 279 / 280');
    });

    it('注释说明「提高并发不会缩短总时间」', () => {
        expect(apiSrc).toContain('提高并发**不会缩短总时间**');
    });

    it('flash 模型命中 LIGHT 档（确认匹配逻辑）', () => {
        expect(apiSrc).toContain("m.includes('flash')");
    });
});
