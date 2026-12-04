/**
 * foreshadow-plan-table.test.ts — 分卷大纲「伏笔布局规划」表解析（AR9）
 *
 * 旧实现（ui/full-writer/template-vars-builder.ts）用裸 split + filter(Boolean)
 * 固定下标取列，中间空单元格会让列整体左移；章节单元格用 parseInt 直读，
 * 模板/示例项目惯用的「第N章」写法一律 NaN，本章计划伏笔提示几乎永不出现。
 */
import { describe, expect, it } from 'vitest';

import { parseForeshadowPlanTable, parseHintChapters } from '@/shared/foreshadow-plan-table';

const TABLE = [
    '| 伏笔名 | 伏笔简述 | 埋入章 | 暗示章 | 揭示章 | 关联人物 | 关联主线 |',
    '|--------|---------|--------|--------|--------|----------|----------|',
    '| 断剑铭文 | 铭文指向身世 | 第1章 | 第2章 | 第3章 | 林昭 | 身世主线 |',
    '| 旧信 | | 第3章 | 第4章、第5章 | 第1章 |  |  |',
].join('\n');

describe('parseForeshadowPlanTable', () => {
    it('按表头取列，兼容「第N章」写法', () => {
        const rows = parseForeshadowPlanTable(TABLE);
        expect(rows).toEqual([
            { name: '断剑铭文', plantChapter: 1, hintChapters: [2], revealChapter: 3 },
            { name: '旧信', plantChapter: 3, hintChapters: [4, 5], revealChapter: 1 },
        ]);
    });

    it('中间单元格为空不会让列左移（AR9 修复的核心）', () => {
        const rows = parseForeshadowPlanTable(TABLE);
        // 旧实现把空「伏笔简述」过滤掉后，埋入章会被读成暗示章的值
        expect(rows[1].plantChapter).toBe(3);
        expect(rows[1].hintChapters).toEqual([4, 5]);
        expect(rows[1].revealChapter).toBe(1);
    });

    it('兼容埋设章/名称等历史表头与纯数字写法', () => {
        const rows = parseForeshadowPlanTable([
            '| 名称 | 说明 | 埋设章 | 暗示章 | 揭示章 |',
            '|---|---|---|---|---|',
            '| 月牙疤 | 身世 | 1 | 2,3 | 5 |',
        ].join('\n'));
        expect(rows).toEqual([{ name: '月牙疤', plantChapter: 1, hintChapters: [2, 3], revealChapter: 5 }]);
    });

    it('缺列/空名/分隔行不产生数据行', () => {
        const rows = parseForeshadowPlanTable([
            '| 伏笔名 | 埋入章 |',
            '|---|---|',
            '|  | 第1章 |',
            '| 断剑 | 第2章 |',
            '',
            '## 分卷大纲',
            '| 章号 | 核心冲突 |',
            '|---|---|',
            '| 1 | 开局 |',
        ].join('\n'));
        expect(rows).toEqual([{ name: '断剑', plantChapter: 2, hintChapters: [], revealChapter: null }]);
    });

    it('无表格/空文本返回空数组', () => {
        expect(parseForeshadowPlanTable('')).toEqual([]);
        expect(parseForeshadowPlanTable('## 分卷大纲\n正文')).toEqual([]);
    });
});

describe('parseHintChapters', () => {
    it('支持逗号/顿号/斜杠/分号分隔并去重', () => {
        expect(parseHintChapters('第2章、第3章')).toEqual([2, 3]);
        expect(parseHintChapters('2,3/4；5')).toEqual([2, 3, 4, 5]);
        expect(parseHintChapters('第2章，第2章')).toEqual([2]);
    });

    it('无法解析的值不产生章号', () => {
        expect(parseHintChapters('待定')).toEqual([]);
        expect(parseHintChapters('1-3')).toEqual([]);
    });
});
