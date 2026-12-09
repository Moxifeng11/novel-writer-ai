/**
 * report-content-saturation.test.ts — 分数饱和判据的单测（AR77 缺陷 168 防线）
 *
 * ## 为什么需要「饱和」这个判据
 *
 * 2026-12-09 连续发现两类分数饱和：
 *
 * | 位置 | 表现 | 根因 |
 * |---|---|---|
 * | 伏笔重要程度 | 前 16 / 20 条**全是 100%** | 旧公式连乘 `base × 2.0 × 1.2` 被 clamp 到 1.0 |
 * | 角色剧情推动 | 主角与配角**都是 100** | `Math.min(hitCount / 50, 1)` 硬编码饱和 |
 *
 * 两者的字段值都「在 0–100 范围内」——只查范围的判据完全抓不到。
 * 必须看**分布形态**：有没有区分度。
 *
 * ## 判据设计（宁可漏报不误报）
 *
 * - 饱和率：等于上限的条目占比 > 70%（且上限确实等于理论最大值）才拦；
 * - 零方差：≥10 条完全相同 → 该字段没信息；
 * - 离散度：≥10 条但只有 <2 种取值。
 *
 * 真实分布天然有高低，所以这些阈值不会误报正常报告；
 * 而「16/20 满分」这种形态一定不是真实分布。
 */
import { describe, expect, it } from 'vitest';
import {
    describeDistribution,
    checkSaturation,
    parseNumericColumn,
} from '../../../scripts/lib/report-content-saturation.mjs';

describe('describeDistribution — 分布统计', () => {
    it('正常分布：最大最小与去重计数正确', () => {
        const dist = describeDistribution([100, 81, 74, 73, 70, 64, 62]);
        expect(dist.count).toBe(7);
        expect(dist.max).toBe(100);
        expect(dist.min).toBe(62);
        expect(dist.distinct).toBe(7);
        expect(dist.atMax).toBe(1);
    });

    it('饱和分布：满分占比高', () => {
        const dist = describeDistribution([100, 100, 100, 100, 100, 100, 87]);
        expect(dist.atMax).toBe(6);
        expect(dist.atMaxRatio).toBeCloseTo(6 / 7, 5);
        expect(dist.distinct).toBe(2);
    });

    it('空数组与非法值安全处理', () => {
        expect(describeDistribution([])).toEqual({ count: 0, max: 0, min: 0, distinct: 0, atMax: 0, atMaxRatio: 0 });
        expect(describeDistribution([NaN, 0 / 0] as number[]).count).toBe(0);
    });
});

describe('checkSaturation — 饱和判据', () => {
    it('缺陷 168 的真实错误形态被拦下（6/7 满分）', () => {
        const values = [100, 100, 100, 100, 100, 100, 87];
        const problems = checkSaturation(values, { label: '重要程度' });
        expect(problems.length).toBeGreaterThan(0);
        expect(problems[0]).toContain('饱和');
        expect(problems[0]).toContain('失去区分度');
    });

    it('修复后的真实形态通过（1/20 满分，17 种取值）', () => {
        const values = [100, 81, 74, 73, 72, 70, 70, 64, 64, 62, 60, 56, 55, 53, 51, 49, 48, 44, 44, 41];
        expect(checkSaturation(values, { label: '重要程度' })).toEqual([]);
    });

    it('全部满分被拦下（零方差 + 饱和）', () => {
        const values = Array.from({ length: 12 }, () => 100);
        const problems = checkSaturation(values, { label: '剧情推动' });
        expect(problems.some(p => p.includes('饱和'))).toBe(true);
        expect(problems.some(p => p.includes('零方差'))).toBe(true);
    });

    it('样本量 < 5 时不判定（任何分布都可能）', () => {
        expect(checkSaturation([100, 100, 100], { label: 'x' })).toEqual([]);
    });

    it('max 不等于理论上限时不算饱和（即使取值集中）', () => {
        // 例如满分是 90 但字段上限是 100 → 不是「饱和到上限」
        const values = [90, 90, 90, 90, 90, 85];
        expect(checkSaturation(values, { label: 'x', maxValue: 100 })).toEqual([]);
    });

    it('离散度过低被拦下（≥10 条只有 1 种取值）', () => {
        const values = [50, 50, 50, 50, 50, 50, 50, 50, 50, 50];
        const problems = checkSaturation(values, { label: 'x', maxValue: 100 });
        expect(problems.some(p => p.includes('零方差') || p.includes('离散度'))).toBe(true);
    });
});

describe('parseNumericColumn — 按列名解析（不依赖列序）', () => {
    const md = [
        '## 伏笔列表',
        '',
        '| 序号 | 名称 | 类型 | 出场次数 | 重要程度 | 状态 |',
        '|------|------|------|----------|----------|------|',
        '| 1 | 女娲图 | 物品伏笔 | 23 | 100% | 已回收 |',
        '| 2 | 滴水经 | 功法伏笔 | 41 | 88% | 已回收 |',
        '| 3 | 剑法 | 功法伏笔 | 35 | 79% | 未回收 |',
        '',
        '## 下一节',
        '| 1 | 不该读到 | x | 1 | 5% | y |',
    ].join('\n');

    it('按表头文字定位「重要程度」列', () => {
        const values = parseNumericColumn(md, { sectionPattern: '^##\\s*伏笔列表', columnLabel: '重要程度' });
        expect(values).toEqual([100, 88, 79]);
    });

    it('列序变化不影响（按列名而非位置）', () => {
        const reordered = [
            '## 伏笔列表',
            '',
            '| 序号 | 名称 | 重要程度 | 出场次数 |',
            '|------|------|----------|----------|',
            '| 1 | 女娲图 | 92% | 23 |',
            '| 2 | 滴水经 | 65% | 41 |',
        ].join('\n');
        expect(parseNumericColumn(reordered, { sectionPattern: '^##\\s*伏笔列表', columnLabel: '重要程度' }))
            .toEqual([92, 65]);
    });

    it('不越界到下一节', () => {
        const values = parseNumericColumn(md, { sectionPattern: '^##\\s*伏笔列表', columnLabel: '重要程度' });
        expect(values).not.toContain(5);
    });

    it('找不到命名列时返回空数组', () => {
        expect(parseNumericColumn(md, { sectionPattern: '^##\\s*伏笔列表', columnLabel: '不存在的列' })).toEqual([]);
    });
});
