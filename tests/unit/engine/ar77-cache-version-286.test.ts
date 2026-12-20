/**
 * ar77-cache-version-286.test.ts — 维度缓存必须带配置签名 + 只哈希全文（AR77 缺陷 286）
 *
 * ## 问题（用户提问：核验逻辑是否用了旧程序产生的数据）
 *
 * 1. `dimensionCache` 命中条件只有 `cached.hash === contentHash`；
 *    `computeContentHash` 只取 `text.slice(0, 100000)` 做 SHA-256——
 *    494 万字的《莽荒纪》后 480 万字怎么改，哈希都不变。
 * 2. 缓存条目不记录代码版本 / LLM 模型 / 供应商 / 档位 / 采样 / 分段参数。
 * 3. `addTask`（开始拆解 / 重试 / 补全 / 批量导入）**完全不清理缓存**，
 *    只有 `rerunBook` 清 → 上一轮旧结果会被 `saveDimensionResult` 原样再写盘。
 * 4. 缓存命中时把 `{ usedVector, result }` 包装对象写进 `dimensionResults`，
 *    而正常路径写的是裸结果 → `crossValidate` 按字段路径取值全部落空。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DeconstructionScheduler } from '../../../engine/deconstruction-scheduler';

const ROOT = process.cwd();
const src = readFileSync(join(ROOT, 'engine/deconstruction-scheduler.ts'), 'utf8');

describe('AR77-286 维度缓存签名与全文哈希', () => {
    it('缓存条目带 signature 字段且命中时比对', () => {
        expect(src).toContain('AR77 缺陷 286');
        expect(src).toContain('signature: string; result: unknown');
        expect(src).toContain('cached && cached.hash === contentHash && cached.signature === cacheSignature');
        expect(src).toContain('this.dimensionCache.set(cacheKey, { hash: contentHash, signature: cacheSignature, result: dimResult });');
    });

    it('内容哈希覆盖全文而非前 100000 字', () => {
        const fnStart = src.indexOf('private async computeContentHash(');
        const block = src.slice(fnStart, fnStart + 800);
        expect(block).toContain('encoder.encode(text)');
        expect(block).not.toContain('text.slice(0, 100000)');
        const simpleStart = src.indexOf('private simpleHash(text: string): string {');
        const simpleBlock = src.slice(simpleStart, simpleStart + 400);
        expect(simpleBlock).not.toContain('text.slice(0, 100000)');
    });

    it('配置签名覆盖版本/LLM 模型/档位/采样/分段', () => {
        const fnStart = src.indexOf('private buildDimensionCacheSignature(');
        const block = src.slice(fnStart, fnStart + 1800);
        expect(block).toContain('PLUGIN_VERSION');
        expect(block).toContain('de.llmModel');
        expect(block).toContain('de.llmProviderId');
        expect(block).toContain('ctx.qualityLevel');
        expect(block).toContain('ctx.sampleMode');
        expect(block).toContain('ctx.segmentThreshold');
    });

    it('addTask 清本书记忆缓存（开始拆解/重试/补全入口）', () => {
        const idx = src.indexOf('async addTask(');
        const nextFn = src.indexOf('async rerunBook(', idx);
        const block = src.slice(idx, nextFn > idx ? nextFn : idx + 2500);
        expect(block).toContain('key.startsWith(`${bookId}:`)');
        expect(block).toContain('this.dimensionCache.delete(key)');
    });

    it('缓存命中写入 dimensionResults 的是裸结果，不再包 usedVector', () => {
        const hit = src.indexOf('cached && cached.hash === contentHash');
        const block = src.slice(hit, hit + 2600);
        expect(block).toContain('dimensionResults.set(dimension, cached.result);');
        expect(block).not.toContain('const dimResult = { usedVector: false, result: cached.result };');
    });
});

describe('AR77-286 行为：签名随配置变化、addTask 清缓存', () => {
    function makeScheduler(model: string) {
        const settings = {
            deconstructionEngine: {
                defaultQualityLevel: 'fast' as const,
                enableAutoUpgrade: true,
                enabledDimensions: ['style'] as any[],
                includeCommercial: false,
                includeReadability: false,
                includeZhuque: false,
                zhuqueMaxChars: 20000,
                vectorEnabled: false,
                vectorModel: 'bge-m3',
                vectorCacheSize: 5000,
                vectorBatchSize: 32,
                llmEnabled: true,
                llmModel: model,
                maxConcurrency: 1,
                textSampleLimit: 10,
                dimensionConcurrency: 3,
            },
        };
        return new DeconstructionScheduler(
            {} as any,
            {
                getBook: async () => ({ id: 'book-1', name: '测试书籍' }),
                setBreakdownStatus: async () => {},
            } as any,
            undefined,
            undefined,
            undefined,
            () => settings,
        );
    }

    it('buildDimensionCacheSignature 随 LLM 模型变化', () => {
        const a = makeScheduler('model-a');
        const b = makeScheduler('model-b');
        try {
            const base = {
                qualityLevel: 'fast' as const,
                sampleMode: false,
                sampleLimit: 100000,
                vectorAvailable: false,
                segEnabled: true,
                segmentThreshold: 100000,
                maxSegmentWords: 50000,
            };
            const sigA = (a as any).buildDimensionCacheSignature(base);
            const sigB = (b as any).buildDimensionCacheSignature(base);
            expect(sigA).not.toBe(sigB);
            expect(sigA).toContain('model-a');
            expect(sigB).toContain('model-b');
        } finally {
            a.destroy();
            b.destroy();
        }
    });

    it('addTask 会清掉本书的旧维度缓存（其它书保留）', async () => {
        const scheduler = makeScheduler('model-a');
        try {
            (scheduler as any).dimensionCache.set('book-1:character', { hash: 'h', signature: 's', result: { characters: [] } });
            (scheduler as any).dimensionCache.set('book-2:character', { hash: 'h', signature: 's', result: { characters: [] } });
            await scheduler.addTask('book-1', '正文'.repeat(50), ['style']);
            expect((scheduler as any).dimensionCache.has('book-1:character')).toBe(false);
            expect((scheduler as any).dimensionCache.has('book-2:character')).toBe(true);
        } finally {
            scheduler.destroy();
        }
    });
});
