/**
 * inline-suggest.test.ts — 内联补全触发解析（2026-12-03）
 *
 * 用户要求：大纲/正文里输入 @角色名 补全设定卡、#伏笔 关联伏笔库、
 * // 触发 AI 续写。
 *
 * 触发解析是纯函数，最容易出错也最容易测——这里钉住三类触发的边界：
 * 中文名、URL 里的 // 不能误触发、markdown 标题 # 不能误触发。
 */
import { describe, expect, it } from 'vitest';
import { parseTrigger } from '@/ui/inline-suggest';
import { parseForeshadowRows } from '@/shared/foreshadow-table';

describe('parseTrigger', () => {
    it('@ 触发设定卡，支持中文名', () => {
        const hit = parseTrigger('她看向 @林昭');
        expect(hit?.kind).toBe('entity');
        expect(hit?.query).toBe('林昭');
        expect(hit?.start).toBe(4);
    });

    it('@ 在行首也能触发', () => {
        expect(parseTrigger('@萧队')?.kind).toBe('entity');
    });

    it('@ 已输入空格后不再触发（说明已选完）', () => {
        expect(parseTrigger('她看向 @林昭 说')).toBeNull();
    });

    it('# 触发伏笔', () => {
        const hit = parseTrigger('埋下 #玉佩裂纹');
        expect(hit?.kind).toBe('foreshadow');
        expect(hit?.query).toBe('玉佩裂纹');
    });

    it('markdown 标题 "# " 不触发伏笔', () => {
        expect(parseTrigger('# 第一章')).toBeNull();
    });

    it('// 触发 AI 续写，取后面的内容作为上下文', () => {
        const hit = parseTrigger('// 他推开门');
        expect(hit?.kind).toBe('ai');
        expect(hit?.query).toBe(' 他推开门');
    });

    it('URL 里的 // 不触发 AI（避免 https:// 误弹）', () => {
        const hit = parseTrigger('见 https://aixiaoshuojia.cn');
        // 命中的是 entity/foreshadow 之外的 ai? 不应是 ai
        expect(hit?.kind).not.toBe('ai');
    });

    it('普通文本不触发', () => {
        expect(parseTrigger('她推开门走了出去')).toBeNull();
    });
});

describe('parseForeshadowRows', () => {
    it('从伏笔库表格里取名称与状态', () => {
        const md = [
            '| # | 名称 | 埋设章 | 状态 |',
            '| --- | --- | --- | --- |',
            '| 1 | 玉佩裂纹 | 第3章 | 未揭示 |',
            '| 2 | 断剑来处 | 第5章 | 已回收 |',
        ].join('\n');
        const rows = parseForeshadowRows(md);
        expect(rows).toHaveLength(2);
        expect(rows[0]).toMatchObject({ name: '玉佩裂纹', status: '未揭示', state: 'unrevealed' });
        expect(rows[1]).toMatchObject({ name: '断剑来处', status: '已回收', state: 'revealed' });
    });

    it('没有表头时退回第二列（容错旧格式）', () => {
        const md = '| 1 | 玉佩裂纹 | 第3章 |\n| 2 | 断剑 | 第5章 |';
        const rows = parseForeshadowRows(md);
        expect(rows[0].name).toBe('玉佩裂纹');
    });

    it('空内容返回空数组', () => {
        expect(parseForeshadowRows('')).toEqual([]);
    });
});
