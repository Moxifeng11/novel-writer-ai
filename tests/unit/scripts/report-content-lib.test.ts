/**
 * report-content-lib.test.ts — 报告内容合理性判据的单测（门禁 `check:report-content` 的核心）
 *
 * ## 这组测试要防什么
 *
 * AR77 第九阶段的四个缺陷（162/163/164/165）全部满足「任务 completed、
 * 报告写出来了、但内容是错的」。当时的测试只看 `toBeDefined` / `length > 0`，
 * 一个都没拦住。
 *
 * 本测试锁住**判据本身**：
 * - 正例必须通过（不误报）；
 * - 每个缺陷的真实错误形态必须被拦下（不漏报）；
 * - 边界情况（空表、格式变化）不能崩溃。
 *
 * 门禁 `check-report-content` 用同一套库函数校验 fixture；
 * 这里测的是「判据正确」，那边测的是「fixture 上真的生效」。
 */
import { describe, expect, it } from 'vitest';
import {
    parseQcchTable,
    parsePercent,
    parseChapterRange,
    validateQcchTable,
    parseWorldbuildingNames,
    validateWorldbuildingNames,
    parseForeshadowNames,
    validateForeshadowNames,
    validateReport,
} from '../../../scripts/lib/report-content-lib.mjs';

describe('report-content-lib — 基础解析', () => {
    it('parsePercent 支持 35% / 0.35 不误读 / 35', () => {
        expect(parsePercent('35%')).toBe(35);
        expect(parsePercent('0%')).toBe(0);
        expect(parsePercent('100%')).toBe(100);
        expect(parsePercent('35')).toBe(35);
        expect(parsePercent('abc')).toBeNull();
    });

    it('parseChapterRange 支持 第1-539章 / 第 5 - 1577 章 / 单章', () => {
        expect(parseChapterRange('第1-539章')).toEqual([1, 539]);
        expect(parseChapterRange('第 5 - 1577 章')).toEqual([5, 1577]);
        expect(parseChapterRange('第541章')).toEqual([541, 541]);
        expect(parseChapterRange('—')).toBeNull();
    });

    it('parseQcchTable 只取起承转合四行，跳过表头与分隔线', () => {
        const md = [
            '## 起承转合结构',
            '',
            '| 段落 | 起始位置 | 结束位置 | 章节范围 | 描述 |',
            '|------|----------|----------|----------|------|',
            '| 起 | 0% | 35% | 第1-539章 | 铺垫 |',
            '| 承 | 35% | 40% | 第541-621章 | 推进 |',
            '| 转 | 40% | 45% | 第623-671章 | 高潮 |',
            '| 合 | 45% | 100% | 第673-1580章 | 收尾 |',
            '',
            '## 下一节',
            '| 起 | 假的 | 不该被读到 | 第1-9章 | x |',
        ].join('\n');

        const rows = parseQcchTable(md);
        expect(rows).toHaveLength(4);
        expect(rows.map(r => r.type)).toEqual(['起', '承', '转', '合']);
        expect(rows[0].chapterEnd).toBe(539);
        expect(rows[3].endPercent).toBe(100);
    });
});

describe('report-content-lib — 起承转合判据（缺陷 164 防线）', () => {
    const goodRows = [
        { type: '起', startPercent: 0, endPercent: 35, chapterStart: 1, chapterEnd: 539 },
        { type: '承', startPercent: 35, endPercent: 40, chapterStart: 541, chapterEnd: 621 },
        { type: '转', startPercent: 40, endPercent: 45, chapterStart: 623, chapterEnd: 671 },
        { type: '合', startPercent: 45, endPercent: 100, chapterStart: 673, chapterEnd: 1580 },
    ];

    it('真实产出的正确形态通过', () => {
        expect(validateQcchTable(goodRows)).toEqual([]);
    });

    it('缺陷 164 的真实错误形态被拦下（起 0–20% 却到第1574章）', () => {
        const broken = [
            { type: '起', startPercent: 0, endPercent: 20, chapterStart: 1, chapterEnd: 1574 },
            { type: '承', startPercent: 20, endPercent: 39, chapterStart: 5, chapterEnd: 1577 },
            { type: '转', startPercent: 39, endPercent: 64, chapterStart: 9, chapterEnd: 1578 },
            { type: '合', startPercent: 64, endPercent: 100, chapterStart: 13, chapterEnd: 1580 },
        ];
        const problems = validateQcchTable(broken);
        expect(problems.length).toBeGreaterThan(0);
        expect(problems.some(p => p.includes('疑似分块位置未换算'))).toBe(true);
    });

    it('缺段（只有 3 段）被拦下', () => {
        expect(validateQcchTable(goodRows.slice(0, 3)).length).toBeGreaterThan(0);
    });

    it('段落顺序错乱被拦下', () => {
        const swapped = [goodRows[1], goodRows[0], goodRows[2], goodRows[3]];
        const problems = validateQcchTable(swapped);
        expect(problems.some(p => p.includes('应为「起」'))).toBe(true);
    });

    it('区间不连续被拦下', () => {
        const gapped = [...goodRows];
        gapped[1] = { ...gapped[1], startPercent: 37 };
        const problems = validateQcchTable(gapped);
        expect(problems.some(p => p.includes('不连续'))).toBe(true);
    });

    it('末段未到 100% 被拦下', () => {
        const short = [...goodRows];
        short[3] = { ...short[3], endPercent: 95 };
        expect(validateQcchTable(short).some(p => p.includes('应为 100%'))).toBe(true);
    });

    it('空表返回明确问题（不是静默通过）', () => {
        expect(validateQcchTable([]).length).toBeGreaterThan(0);
    });
});

describe('report-content-lib — 世界观设定判据（缺陷 165 防线）', () => {
    it('真实产出的正确形态通过', () => {
        const names = ['都城', '河流', '深渊', '山脉', '家族', '城池', '丛林', '大海', '岛屿', '城墙'];
        expect(validateWorldbuildingNames(names)).toEqual([]);
    });

    it('缺陷 165 的真实错误形态被拦下（草原×7 / 观单字 / 斜杠拼接）', () => {
        const names = ['草原', '草原', '草原', '草原', '草原', '草原', '草原', '观/草原', '草原/堡垒', '观', '覆灭', '观'];
        const problems = validateWorldbuildingNames(names);
        expect(problems.some(p => p.includes('重复'))).toBe(true);
        expect(problems.some(p => p.includes('斜杠拼接'))).toBe(true);
        expect(problems.some(p => p.includes('单字'))).toBe(true);
    });

    it('以结构助词结尾的条目被拦下（传说中的）', () => {
        const problems = validateWorldbuildingNames(['传说中的', '都城']);
        expect(problems.some(p => p.includes('结构助词'))).toBe(true);
    });

    it('解析出的条目名与报告行数一致', () => {
        const md = [
            '### 设定列表',
            '',
            '| 序号 | 名称 | 类别 |',
            '|------|------|------|',
            '| 1 | 都城 | 地理 |',
            '| 2 | 河流 | 地理 |',
        ].join('\n');
        expect(parseWorldbuildingNames(md)).toEqual(['都城', '河流']);
    });
});

describe('report-content-lib — 伏笔列表判据（缺陷 163 防线）', () => {
    it('真实产出的正确形态通过', () => {
        const names = ['饮血问剑', '一气元水珠', '伍宝剑术', '九角电蛇遁术', '自在祖神卷', '心印剑术'];
        expect(validateForeshadowNames(names)).toEqual([]);
    });

    it('缺陷 163 的真实错误形态被拦下（传说中的 / 两柄北冥剑 / 入阶的法宝）', () => {
        const names = ['传说中的', '两柄北冥剑', '入阶的法宝', '中的北冥剑', '女娲图'];
        const problems = validateForeshadowNames(names);
        expect(problems.some(p => p.includes('数量词开头'))).toBe(true);
        expect(problems.some(p => p.includes('结构助词'))).toBe(true);
    });

    it('录入重复被拦下', () => {
        expect(validateForeshadowNames(['女娲图', '女娲图']).some(p => p.includes('重复'))).toBe(true);
    });

    it('解析只认「序号 | 名称」行，跳过表头', () => {
        const md = [
            '## 伏笔列表',
            '',
            '| 序号 | 名称 | 类型 |',
            '|------|------|------|',
            '| 1 | 女娲图 | 物品伏笔 |',
            '| 2 | 滴水经 | 功法伏笔 |',
        ].join('\n');
        expect(parseForeshadowNames(md)).toEqual(['女娲图', '滴水经']);
    });
});

describe('report-content-lib — 假绿防线（解析器失效必须判失败）', () => {
    it('伏笔报告里两张表都解析为空时判失败（不是静默通过）', () => {
        const problems = validateReport({
            name: 'x.md',
            markdown: ['# 伏笔报告', '', '没有任何表格'].join('\n'),
            kind: 'foreshadow',
        });
        expect(problems.length).toBeGreaterThan(0);
        expect(problems[0]).toContain('都没解析到条目');
    });

    it('两张表都有数据时正常校验（不因假绿防线误报）', () => {
        const md = [
            '### 设定列表',
            '| 序号 | 名称 | 类别 |',
            '|------|------|------|',
            '| 1 | 都城 | 地理 |',
        ].join('\n');
        expect(validateReport({ name: 'x.md', markdown: md, kind: 'foreshadow' })).toEqual([]);
    });

    it('从「## 世界观设定」起读也能穿过 ### 子标题解析到表格（真实报告踩过的 bug）', () => {
        const md = [
            '## 世界观设定',
            '',
            '### 设定列表',
            '',
            '| 序号 | 名称 | 类别 |',
            '|------|------|------|',
            '| 1 | 都城 | 地理 |',
            '| 2 | 河流 | 地理 |',
            '',
            '## 下一节',
            '| 1 | 不该读到 | 地理 |',
        ].join('\n');
        expect(parseWorldbuildingNames(md)).toEqual(['都城', '河流']);
    });
});

describe('report-content-lib — 整体入口', () => {
    it('空报告明确报错（不静默通过）', () => {
        expect(validateReport({ name: 'x.md', markdown: '   ', kind: 'structure' }).length).toBeGreaterThan(0);
    });

    it('未知类型报错', () => {
        expect(validateReport({ name: 'x.md', markdown: 'x', kind: 'unknown' }).length).toBeGreaterThan(0);
    });

    it('结构报告缺起承转合节时明确报错', () => {
        const problems = validateReport({ name: 'x.md', markdown: '# 只有标题\n\n正文', kind: 'structure' });
        expect(problems.some(p => p.includes('起承转合表为空'))).toBe(true);
    });
});

