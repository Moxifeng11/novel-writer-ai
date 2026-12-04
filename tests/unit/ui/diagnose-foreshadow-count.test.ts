/**
 * 诊断报告「信息债状态」段的未揭示伏笔统计。
 *
 * 缺陷背景（AR14）：ui/diagnose-writer-modal.ts 旧实现用固定列下标
 * `cols.length >= 6 ? cols[5] : cols[1]` 读状态，当前 8 列伏笔模板下 cols[5] 是
 * 「相关人物」/「关联主线」，导致：已回收伏笔（关联主线为空）被算成未揭示、
 * 真正的未回收伏笔（相关人物已填）被漏掉、模板空占位行被算成空名伏笔。
 * 本测试锁定「按表头映射状态列」的正确口径。
 */
import { describe, expect, it } from 'vitest';
import { summarizeUnrevealedForeshadows } from '@/ui/diagnose-writer-modal';

const UNREVEALED_8 = [
    '## 未回收伏笔',
    '| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    '| 1 | 血玉来历 | 高 | 第3章 | 第12章 | 林渊 | 主线-寻亲 | 未回收 |',
    '| 2 | 断剑铭文 | 中 | 第5章 | 待定 | | 主线-复仇 | 未回收 |',
    '| | | | | | | | 待回收 |',
].join('\n');

const REVEALED_8 = [
    '## 已回收伏笔',
    '| # | 伏笔名称 | 重要程度 | 埋设章节 | 相关人物 | 关联主线 | 回收章节 | 回收方式 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    '| 1 | 早前的谜 | 高 | 第1章 | 林渊 | | 第6章 | 对话揭示 |',
].join('\n');

const FLAT_6 = [
    '| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 当前状态 |',
    '| --- | --- | --- | --- | --- | --- |',
    '| 1 | 玉佩裂纹 | 高 | 第2章 | 第9章 | 未揭示 |',
    '| 2 | 旧信 | 中 | 第1章 | 第5章 | 已揭示 |',
    '| 3 | 山门旧誓 | 低 | 第1章 | 第6章 | 待揭示 |',
].join('\n');

const ABANDONED_4 = [
    '## 已废弃伏笔',
    '| # | 伏笔名称 | 原因 | 废弃章节 |',
    '| --- | --- | --- | --- |',
    '| 1 | 旧誓约 | 设定冲突 | 第2章 |',
].join('\n');

describe('diagnose writer modal · 未揭示伏笔统计', () => {
    it('8 列模板按「当前状态」列判定，不把相关人物当状态', () => {
        const r = summarizeUnrevealedForeshadows(UNREVEALED_8);
        expect(r.count).toBe(2);
        expect(r.names).toEqual(['血玉来历', '断剑铭文']);
    });

    it('已回收表（关联主线为空）不计入未揭示', () => {
        const r = summarizeUnrevealedForeshadows(UNREVEALED_8 + '\n' + REVEALED_8);
        expect(r.count).toBe(2);
        expect(r.names).not.toContain('早前的谜');
    });

    it('模板空占位行不产生空名伏笔', () => {
        const r = summarizeUnrevealedForeshadows(UNREVEALED_8);
        expect(r.names.every(name => name.length > 0)).toBe(true);
    });

    it('历史 6 列平表按状态列判定（未揭示/待揭示计入，已揭示不计）', () => {
        const r = summarizeUnrevealedForeshadows(FLAT_6);
        expect(r.count).toBe(2);
        expect(r.names).toEqual(['玉佩裂纹', '山门旧誓']);
    });

    it('已废弃伏笔不计入未揭示', () => {
        const r = summarizeUnrevealedForeshadows(ABANDONED_4);
        expect(r.count).toBe(0);
    });

    it('空内容返回 0', () => {
        expect(summarizeUnrevealedForeshadows('')).toEqual({ count: 0, names: [] });
    });
});
