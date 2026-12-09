/**
 * report-content-lib-extended.test.ts — 四类新报告判据的单测（2026-12-09 门禁扩展）
 *
 * 覆盖 `character` / `technique` / `readability` / `commercial` 四类报告的
 * 内容自洽性判据。每个用例都包含：
 * - 真实产出的合规形态（不误报）；
 * - 该类型已知坏数据的错误形态（不漏报）；
 * - 解析为空时的假绿防线（不能静默通过）。
 *
 * 其中 `commercial` 的坏样本来自真实产物：73 万字书稿的
 * `商业价值.md` 里「各章详情」三章字数全为 0 —— 章节统计根本没执行
 * （缺陷 166 暴露）。
 */
import { describe, expect, it } from 'vitest';
import {
    parseSectionNumber,
    parseCharacterRanking,
    validateCharacterReport,
    parseCategoryDistribution,
    parseTechniqueRanking,
    validateTechniqueReport,
    parseChapterDetails,
    validateCommercialReport,
    parseReadabilityDimensions,
    validateReadabilityReport,
} from '../../../scripts/lib/report-content-lib.mjs';

describe('人设提取报告 — 数字自洽', () => {
    const okMd = [
        '## 人物统计',
        '',
        '- 总人物数：**3**',
        '- 主角数量：**1**',
        '',
        '## 角色重要度排行',
        '',
        '| 排名 | 姓名 | 分级 | 综合得分 |',
        '|------|------|------|----------|',
        '| 1 | 甲 | 主角 | 100 |',
        '| 2 | 乙 | 次要配角 | 20 |',
        '| 3 | 丙 | 路人角色 | 10 |',
    ].join('\n');

    it('真实产出的合规形态通过', () => {
        expect(validateCharacterReport(okMd)).toEqual([]);
    });

    it('排行表能正确解析出字段', () => {
        const rows = parseCharacterRanking(okMd);
        expect(rows).toHaveLength(3);
        expect(rows[0]).toEqual({ rank: 1, name: '甲', grade: '主角', score: 100 });
    });

    it('「人物统计」的数值字段能读出来', () => {
        expect(parseSectionNumber(okMd, '## 人物统计', '总人物数')).toBe(3);
        expect(parseSectionNumber(okMd, '## 人物统计', '主角数量')).toBe(1);
    });

    it('得分随排名递增（排序失效）被拦下', () => {
        const bad = okMd.replace('| 3 | 丙 | 路人角色 | 10 |', '| 3 | 丙 | 路人角色 | 999 |');
        const problems = validateCharacterReport(bad);
        expect(problems.some(p => p.includes('排序失效'))).toBe(true);
    });

    it('姓名重复被拦下', () => {
        const bad = okMd.replace('| 2 | 乙 | 次要配角 | 20 |', '| 2 | 甲 | 次要配角 | 20 |');
        expect(validateCharacterReport(bad).some(p => p.includes('姓名重复'))).toBe(true);
    });

    it('主角数量与统计不一致被拦下', () => {
        const bad = okMd.replace('| 2 | 乙 | 次要配角 | 20 |', '| 2 | 乙 | 主角 | 20 |');
        expect(validateCharacterReport(bad).some(p => p.includes('主角'))).toBe(true);
    });

    it('总人物数小于排行表行数被拦下', () => {
        const bad = okMd.replace('总人物数：**3**', '总人物数：**2**');
        expect(validateCharacterReport(bad).some(p => p.includes('总人物数'))).toBe(true);
    });

    it('排行表解析为空判失败（假绿防线）', () => {
        expect(validateCharacterReport('# 没有人设表').length).toBeGreaterThan(0);
    });
});

describe('写作技巧报告 — 统计自洽', () => {
    const okMd = [
        '## 分类分布',
        '',
        '| 分类 | 数量 |',
        '|------|------|',
        '| 结构类 | 2 |',
        '| 爽点类 | 2 |',
        '',
        '## Top 10 最常用技巧',
        '',
        '| 排名 | 技巧名称 | 分类 | 出现次数 | 置信度 | 质量分 |',
        '|------|----------|------|----------|--------|--------|',
        '| 1 | 升级 | 爽点类 | 1766 | 57% | 83% |',
        '| 2 | 打脸 | 爽点类 | 814 | 57% | 82% |',
        '| 3 | 反转 | 结构类 | 2893 | 46% | 75% |',
        '| 4 | 伏笔 | 结构类 | 969 | 41% | 74% |',
    ].join('\n');

    it('真实产出的合规形态通过', () => {
        expect(validateTechniqueReport(okMd)).toEqual([]);
    });

    it('Top 表与分类分布都能解析', () => {
        expect(parseTechniqueRanking(okMd)).toHaveLength(4);
        expect(parseCategoryDistribution(okMd).reduce((a, r) => a + r.count, 0)).toBe(4);
    });

    it('出现次数为 0 被拦下（统计没跑）', () => {
        const bad = okMd.replace('| 1 | 升级 | 爽点类 | 1766 |', '| 1 | 升级 | 爽点类 | 0 |');
        expect(validateTechniqueReport(bad).some(p => p.includes('出现次数'))).toBe(true);
    });

    it('置信度越界被拦下', () => {
        const bad = okMd.replace('| 1 | 升级 | 爽点类 | 1766 | 57% |', '| 1 | 升级 | 爽点类 | 1766 | 570% |');
        expect(validateTechniqueReport(bad).some(p => p.includes('置信度'))).toBe(true);
    });

    it('分类分布之和小于 Top 条数被拦下（汇总脱节）', () => {
        const bad = okMd.replace('| 结构类 | 2 |', '| 结构类 | 1 |').replace('| 爽点类 | 2 |', '| 爽点类 | 1 |');
        expect(validateTechniqueReport(bad).some(p => p.includes('脱节'))).toBe(true);
    });

    it('Top 表解析为空判失败（假绿防线）', () => {
        expect(validateTechniqueReport('# 没有技巧表').length).toBeGreaterThan(0);
    });
});

describe('可读性报告 — 六维自洽', () => {
    const okMd = [
        '## AI 痕迹检测',
        '',
        '- AI 痕迹率：**29.64 分**',
        '',
        '### 六维检测',
        '',
        '- **句式雷同度**：12 分 - 变化丰富',
        '- **连接词密度**：56.11 分 - 合理',
        '- **词汇重复率**：96.69 分 - 过高',
    ].join('\n');

    it('真实产出的合规形态通过', () => {
        expect(validateReadabilityReport(okMd)).toEqual([]);
    });

    it('六维分数能解析出来', () => {
        const dims = parseReadabilityDimensions(okMd);
        expect(dims).toHaveLength(3);
        expect(dims[1]).toEqual({ name: '连接词密度', score: 56.11 });
    });

    it('六维全 0 被拦下（检测没跑）', () => {
        const bad = okMd
            .replace('：12 分', '：0 分')
            .replace('：56.11 分', '：0 分')
            .replace('：96.69 分', '：0 分');
        expect(validateReadabilityReport(bad).some(p => p.includes('全为 0'))).toBe(true);
    });

    it('维度少于 3 个被拦下（报告残缺）', () => {
        expect(validateReadabilityReport('# 只有标题').length).toBeGreaterThan(0);
    });

    it('AI 痕迹率越界被拦下', () => {
        const bad = okMd.replace('AI 痕迹率：**29.64 分**', 'AI 痕迹率：**129.64 分**');
        expect(validateReadabilityReport(bad).some(p => p.includes('AI 痕迹率'))).toBe(true);
    });
});

describe('商业价值报告 — 章节统计', () => {
    const okMd = [
        '### 各章详情',
        '',
        '| 章节 | 字数 | 冲突密度 |',
        '|------|------|----------|',
        '| 第一章 | 24500 | 0.72 |',
        '| 第二章 | 23800 | 0.65 |',
    ].join('\n');

    it('真实产出的合规形态通过', () => {
        expect(validateCommercialReport(okMd)).toEqual([]);
    });

    it('章节表能解析出字数', () => {
        const rows = parseChapterDetails(okMd);
        expect(rows).toHaveLength(2);
        expect(rows[0]).toEqual({ chapter: '第一章', wordCount: 24500 });
    });

    it('缺陷 166 的真实错误形态被拦下（各章字数全 0）', () => {
        const bad = okMd
            .replace('| 第一章 | 24500 |', '| 第一章 | 0 |')
            .replace('| 第二章 | 23800 |', '| 第二章 | 0 |');
        const problems = validateCommercialReport(bad);
        expect(problems.some(p => p.includes('全为 0'))).toBe(true);
        expect(problems.some(p => p.includes('统计没有真正执行'))).toBe(true);
    });

    it('字数为负被拦下', () => {
        const bad = okMd.replace('| 第一章 | 24500 |', '| 第一章 | -1 |');
        expect(validateCommercialReport(bad).some(p => p.includes('为负'))).toBe(true);
    });

    it('各章详情解析为空判失败（假绿防线）', () => {
        expect(validateCommercialReport('# 没有章节表').length).toBeGreaterThan(0);
    });
});
