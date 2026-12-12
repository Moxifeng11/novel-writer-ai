import { describe, it, expect } from 'vitest';
import {
    toScalarFrontmatter,
    guardFrontmatterSize,
    buildGuardedReport,
    MAX_FRONTMATTER_BYTES,
} from '../../../shared/report-size-guard';

/**
 * AR77 缺陷 235 / 237：拆解报告 frontmatter 体积失控。
 *
 * ## 实测（《莽荒纪》366 万字，2026-12-12）
 *
 * | 报告 | 修复前 | 只截断数组（235） | 标量化（237） |
 * |---|---|---|---|
 * | 节奏分析.md | 3,764,603 | 207,180 | 待验证 |
 * | 结构拆解.md | 867,801 | 146,032 | 待验证 |
 * | 人设提取.md | 854,970 | 232,073 | 待验证 |
 *
 * 只截断数组不够：frontmatter 仍占 1,931 行，用户要滚 1,900 行 JSON
 * 才看到第一行正文。而 body 本来就是完整可读报告，frontmatter 的数组是冗余的。
 */

describe('AR77-237 toScalarFrontmatter：只保留标量', () => {
    it('数字/布尔原样保留', () => {
        const out = toScalarFrontmatter({ score: 90, passed: true, level: 'high' });
        expect(out).toEqual({ score: 90, passed: true, level: 'high' });
    });

    it('数组只留计数', () => {
        const out = toScalarFrontmatter({ emotionPoints: new Array(10076).fill({}) });
        expect(out.emotionPointsCount).toBe(10076);
        expect(out.emotionPoints).toBeUndefined();
    });

    it('对象只留标量字段（展开一层）+ 键计数', () => {
        const out = toScalarFrontmatter({
            stats: { avgRhythm: 0.16, variance: 0, dominant: 'scene', nested: { deep: 1 } },
        });
        expect(out.stats_avgRhythm).toBe(0.16);
        expect(out.stats_variance).toBe(0);
        expect(out.stats_dominant).toBe('scene');
        expect(out.statsKeys).toBe(4);
        // 嵌套对象不展开
        expect(out.stats_nested).toBeUndefined();
    });

    it('长字符串只留长度（不把整段描述塞进 frontmatter）', () => {
        const long = 'x'.repeat(500);
        const out = toScalarFrontmatter({ description: long });
        expect(out.description).toBeUndefined();
        expect(out.descriptionLength).toBe(500);
    });

    it('null / undefined 被跳过', () => {
        const out = toScalarFrontmatter({ a: null, b: undefined, c: 1 });
        expect(out).toEqual({ c: 1 });
    });

    it('实测场景：9 万情绪点的 frontmatter 从 MB 级降到百字节', () => {
        const data = {
            emotionPoints: Array.from({ length: 90000 }, (_, i) => ({ i, v: 'x'.repeat(10) })),
            rhythmCurve: { chapterScores: new Array(5000).fill(0.5), avgScore: 0.4 },
            stats: { avgRhythm: 0.16, climaxCount: 3968 },
            overallScore: 89,
        };
        const before = JSON.stringify(data, null, 2).length;
        const out = toScalarFrontmatter(data);
        const after = JSON.stringify(out, null, 2).length;

        expect(before).toBeGreaterThan(1_000_000);
        // 标量化后应小于 1KB
        expect(after).toBeLessThan(1024);
        expect(out.emotionPointsCount).toBe(90000);
        expect(out.overallScore).toBe(89);
        expect(out.stats_avgRhythm).toBe(0.16);
    });
});

describe('AR77-237 guardFrontmatterSize 与 buildGuardedReport', () => {
    it('标量化后体积恒在上限内', () => {
        const data = { arr: new Array(90000).fill({}), s: 'y'.repeat(500) };
        const out = guardFrontmatterSize(data);
        expect(JSON.stringify(out, null, 2).length).toBeLessThan(MAX_FRONTMATTER_BYTES);
    });

    it('极端兜底：大量长字符串仍超限时只留数字/布尔', () => {
        // 构造 500 个恰好 200 字符的字符串字段 → 标量化后仍可能超 32KB
        const data: Record<string, unknown> = {};
        for (let i = 0; i < 500; i += 1) data[`f${i}`] = 'z'.repeat(200);
        data.score = 90;
        const out = guardFrontmatterSize(data);
        const size = JSON.stringify(out, null, 2).length;
        expect(size).toBeLessThan(MAX_FRONTMATTER_BYTES);
        expect(out.__oversize).toBe(true);
        expect(out.score).toBe(90);
    });

    it('buildGuardedReport 生成合法 Markdown 且 frontmatter 极短', () => {
        const data = { emotionPoints: new Array(90000).fill({}), overallScore: 89 };
        const md = buildGuardedReport(data, '# 报告\n\n正文');
        expect(md.startsWith('---\n')).toBe(true);
        const fmEnd = md.indexOf('\n---\n', 4);
        const fm = md.slice(4, fmEnd);
        // frontmatter 应少于 20 行（标量化后只有 2 个字段）
        expect(fm.split('\n').length).toBeLessThan(20);
        expect(fm).toContain('"overallScore": 89');
        expect(fm).toContain('"emotionPointsCount": 90000');
    });

    it('body 完整保留', () => {
        const body = '# 完整正文\n\n'.repeat(1000);
        const md = buildGuardedReport({ arr: new Array(90000).fill({}) }, body);
        expect(md).toContain(body);
    });
});

describe('AR77-237 拆解器已接入', () => {
    it('8 个拆解器都用 buildGuardedReport', async () => {
        const { readFileSync, readdirSync } = await import('node:fs');
        const { join } = await import('node:path');
        const dir = join(process.cwd(), 'engine/deconstructors');
        const files = readdirSync(dir).filter(f => f.endsWith('-deconstructor.ts'));
        expect(files.length).toBeGreaterThanOrEqual(8);

        const missing: string[] = [];
        for (const f of files) {
            const src = readFileSync(join(dir, f), 'utf8');
            if (!src.includes('frontmatter')) continue;
            if (!src.includes('buildGuardedReport')) missing.push(f);
        }
        expect(missing).toEqual([]);
    });
});
