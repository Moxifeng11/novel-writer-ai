import { describe, it, expect } from 'vitest';
import {
    guardFrontmatterSize,
    buildGuardedReport,
    MAX_FRONTMATTER_BYTES,
    MAX_ARRAY_ITEMS_IN_FRONTMATTER,
} from '../../../shared/report-size-guard';

/**
 * AR77 缺陷 235：拆解报告 frontmatter 塞全量数据。
 *
 * ## 实测（《莽荒纪》366 万字，2026-12-12）
 *
 * | 报告 | 大小 | 主要来源 |
 * |---|---|---|
 * | 节奏分析.md | **3,764,603 字节**（97,304 行） | emotionPoints 9 万+ 条 |
 * | 结构拆解.md | 867,801 字节 | rhythmUnits 56 万字符 |
 * | 人设提取.md | 854,970 字节 | characters 40 万字符 |
 * | 可读性分析.md | 8,708 字节 | 数据量小 |
 *
 * 节奏分析耗时 2,872,051ms（47.9 分钟），大部分在序列化 + 写盘。
 */

describe('AR77-235 frontmatter 体积保护', () => {
    it('小数据原样返回（零改动）', () => {
        const small = { score: 90, level: 'high', tags: ['a', 'b'] };
        expect(guardFrontmatterSize(small)).toEqual(small);
    });

    it('超大数组被截断为前 N 项 + 计数', () => {
        const data = { emotionPoints: Array.from({ length: 90000 }, (_, i) => ({ i, v: 'x'.repeat(10) })) };
        const out = guardFrontmatterSize(data) as Record<string, unknown>;
        const ep = out.emotionPoints as Record<string, unknown>;
        expect(ep.__truncated).toBe(true);
        expect(ep.__total).toBe(90000);
        expect(ep.__kept).toBe(MAX_ARRAY_ITEMS_IN_FRONTMATTER);
        expect((ep.items as unknown[]).length).toBe(MAX_ARRAY_ITEMS_IN_FRONTMATTER);
    });

    it('截断后体积显著下降', () => {
        const data = { emotionPoints: Array.from({ length: 90000 }, (_, i) => ({ i, v: 'x'.repeat(10) })) };
        const before = JSON.stringify(data, null, 2).length;
        const after = JSON.stringify(guardFrontmatterSize(data), null, 2).length;
        expect(before).toBeGreaterThan(MAX_FRONTMATTER_BYTES);
        expect(after).toBeLessThan(MAX_FRONTMATTER_BYTES);
        // 至少降 10 倍
        expect(before / after).toBeGreaterThan(10);
    });

    it('嵌套对象里的超大数组也被截断（rhythmUnits / characters 场景）', () => {
        const data = {
            stats: { total: 100 },
            rhythmUnits: Array.from({ length: 5000 }, (_, i) => ({ index: i, title: '第' + i + '章' })),
            narrativeTemporality: { order: { type: 'chronological', flashbacks: [] } },
        };
        const out = guardFrontmatterSize(data) as Record<string, unknown>;
        const ru = out.rhythmUnits as Record<string, unknown>;
        expect(ru.__truncated).toBe(true);
        expect(ru.__total).toBe(5000);
        // 标量字段保留
        expect(out.stats).toEqual({ total: 100 });
    });

    it('有 __sizeGuard 说明截断原因', () => {
        const data = { arr: Array.from({ length: 90000 }, (_, i) => ({ i })) };
        const out = guardFrontmatterSize(data) as Record<string, unknown>;
        expect(typeof out.__sizeGuard).toBe('string');
        expect(String(out.__sizeGuard)).toContain('截断');
    });

    it('极小数组（< N）不被截断', () => {
        const data = { arr: Array.from({ length: 10 }, (_, i) => ({ i })) };
        const out = guardFrontmatterSize(data) as Record<string, unknown>;
        expect(Array.isArray(out.arr)).toBe(true);
        expect((out.arr as unknown[]).length).toBe(10);
    });
});

describe('AR77-235 buildGuardedReport', () => {
    it('生成合法 Markdown（--- 包裹 frontmatter）', () => {
        const md = buildGuardedReport({ score: 90 }, '# 报告\n\n正文');
        expect(md.startsWith('---\n')).toBe(true);
        expect(md).toContain('\n---\n\n# 报告');
        expect(md).toContain('"score": 90');
    });

    it('大数据时生成的报告体积可控', () => {
        const big = { emotionPoints: Array.from({ length: 90000 }, (_, i) => ({ i, v: 'x'.repeat(20) })) };
        const md = buildGuardedReport(big, '# 报告\n\n正文');
        // 原始数据约 2MB+，保护后应远小于
        expect(md.length).toBeLessThan(MAX_FRONTMATTER_BYTES + 10000);
    });

    it('body 不受影响（始终完整保留）', () => {
        const body = '# 完整正文\n\n'.repeat(1000);
        const md = buildGuardedReport({ arr: Array.from({ length: 90000 }, (_, i) => ({ i })) }, body);
        expect(md).toContain(body);
    });
});

describe('AR77-235 拆解器已接入', () => {
    it('8 个拆解器都用 buildGuardedReport', async () => {
        const { readFileSync, readdirSync } = await import('node:fs');
        const { join } = await import('node:path');
        const dir = join(process.cwd(), 'engine/deconstructors');
        const files = readdirSync(dir).filter(f => f.endsWith('-deconstructor.ts'));
        expect(files.length).toBeGreaterThanOrEqual(8);

        const missing: string[] = [];
        for (const f of files) {
            const src = readFileSync(join(dir, f), 'utf8');
            // 只检查有报告写入的文件
            if (!src.includes('frontmatter')) continue;
            if (!src.includes('buildGuardedReport')) missing.push(f);
        }
        expect(missing).toEqual([]);
    });
});
