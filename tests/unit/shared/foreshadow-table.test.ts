/**
 * foreshadow-table — 伏笔库表格解析（AR8）
 *
 * 回归背景：8 列标准模板下裸 split('|') 的下标整体偏移 1，
 * 曾导致「高重要度未回收伏笔」与「计划回收逾期」两条业务永远拿不到数据。
 */

import { describe, expect, it } from 'vitest';
import { parseForeshadowRows } from '@/shared/foreshadow-table';

const UNREVEALED = [
    '## 未回收伏笔',
    '',
    '| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    '| 1 | 血玉来历 | 高 | 第3章 | 第8章 | 林渊 | 身世线 | 未揭示 |',
    '| 2 | 旧信 | 低 | 第1章 | 第12章 | 苏婉 | 感情线 | 待回收 |',
    '|  |  |  |  |  |  |  |  |',
];

const REVEALED = [
    '## 已回收伏笔',
    '',
    '| # | 伏笔名称 | 重要程度 | 埋设章节 | 相关人物 | 关联主线 | 回收章节 | 回收方式 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    '| 1 | 早前的谜 | 高 | 第1章 | 林渊 | 身世线 | 第10章 | 对话揭示 |',
];

const ABANDONED = [
    '## 已废弃伏笔',
    '',
    '| # | 伏笔名称 | 原因 | 废弃章节 |',
    '| --- | --- | --- | --- |',
    '| 1 | 断线 | 设定冲突 | 第5章 |',
];

describe('parseForeshadowRows — 标准三节模板', () => {
    const rows = parseForeshadowRows([...UNREVEALED, '', ...REVEALED, '', ...ABANDONED].join('\n'));

    it('按表头映射取名称/重要程度/计划回收，不再偏移', () => {
        const blood = rows.find(row => row.name === '血玉来历');
        expect(blood).toBeDefined();
        expect(blood?.importance).toBe('高');
        expect(blood?.plannedReveal).toBe('第8章');
        expect(blood?.buryChapter).toBe('第3章');
        expect(blood?.state).toBe('unrevealed');
    });

    it('已回收表按分节判定 revealed，不误当未回收', () => {
        const old = rows.find(row => row.name === '早前的谜');
        expect(old?.state).toBe('revealed');
        expect(old?.importance).toBe('高');
        expect(old?.plannedReveal).toBe('');
    });

    it('已废弃表按分节给废弃状态', () => {
        const dead = rows.find(row => row.name === '断线');
        expect(dead?.status).toBe('已废弃');
        expect(dead?.state).toBe('unknown');
    });

    it('模板空占位行不产生空名条目', () => {
        expect(rows.every(row => row.name.trim().length > 0)).toBe(true);
    });
});

describe('parseForeshadowRows — 历史格式兼容', () => {
    it('无 ## 分节的平表带状态列：state 由状态列判定', () => {
        const rows = parseForeshadowRows('| # | 名称 | 埋设章 | 状态 |\n| --- | --- | --- | --- |\n| 1 | 玉佩裂纹 | 第3章 | 未揭示 |\n| 2 | 断剑来处 | 第5章 | 已回收 |');
        expect(rows[0]).toMatchObject({ name: '玉佩裂纹', status: '未揭示', state: 'unrevealed' });
        expect(rows[1]).toMatchObject({ name: '断剑来处', status: '已回收', state: 'revealed' });
    });

    it('4 列旧平表：按表头定位名称/计划回收', () => {
        const rows = parseForeshadowRows('| 伏笔 | 埋设章节 | 计划回收 | 重要程度 |\n|---|---|---|---|\n| 断剑来历 | 第1章 | 第8章 | 高 |');
        expect(rows[0]).toMatchObject({ name: '断剑来历', plannedReveal: '第8章', importance: '高' });
    });

    it('无表头时退回第二列', () => {
        const rows = parseForeshadowRows('| 1 | 玉佩裂纹 | 第3章 |\n| 2 | 断剑 | 第5章 |');
        expect(rows.map(row => row.name)).toEqual(['玉佩裂纹', '断剑']);
    });

    it('空内容返回空数组', () => {
        expect(parseForeshadowRows('')).toEqual([]);
    });
});
