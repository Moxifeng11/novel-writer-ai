import { describe, it, expect } from 'vitest';
import {
    isChapterTitleLine,
    splitParagraphs,
    splitParagraphsWithoutTitles,
} from '../../../shared/text-utils';
import { ReadabilityDeconstructor } from '../../../engine/deconstructors/readability-deconstructor';
import { StructureDeconstructor } from '../../../engine/deconstructors/structure-deconstructor';

/**
 * AR77 缺陷 224：章节标题段混进正文。
 *
 * 真实《莽荒纪》517 万字：`splitParagraphs` 切出 114,001 段，
 * 其中 1,569 段是纯章节标题（1.38%），全部被当正文送去分析。
 */

describe('AR77-224 isChapterTitleLine', () => {
    it('识别「章节目录 第X章 标题」', () => {
        expect(isChapterTitleLine('章节目录 第一章 地府')).toBe(true);
        expect(isChapterTitleLine('章节目录 第八卷 第二十二章 小蛇蛇，你不认识我了？')).toBe(true);
        expect(isChapterTitleLine('章节目录 第九章 翼蛇湖纪宁 第三章 黑白学宫中的闭关（求月票！）')).toBe(true);
    });

    it('标题里带 ？！ 也算标题（章节目录前缀优先）', () => {
        expect(isChapterTitleLine('章节目录 第一章 杀！杀！杀！')).toBe(true);
        expect(isChapterTitleLine('章节目录 第七章 一对七？')).toBe(true);
    });

    it('识别纯「第X章 标题」形态', () => {
        expect(isChapterTitleLine('第一章 地府')).toBe(true);
        expect(isChapterTitleLine('第十二回 风波')).toBe(true);
        expect(isChapterTitleLine('Chapter 12')).toBe(true);
    });

    it('正文句子不是标题', () => {
        expect(isChapterTitleLine('纪宁点头。')).toBe(false);
        expect(isChapterTitleLine('第一章的内容讲的是主角穿越到了异世界，他醒来时发现')).toBe(false);
        expect(isChapterTitleLine('')).toBe(false);
    });

    it('含句末标点的普通句子不是标题', () => {
        expect(isChapterTitleLine('他走了。')).toBe(false);
        expect(isChapterTitleLine('第二章真好看！')).toBe(false);
    });

    it('超长行不是标题', () => {
        const long = '第一章 ' + '很长的标题'.repeat(20);
        expect(isChapterTitleLine(long)).toBe(false);
    });
});

describe('AR77-224 splitParagraphsWithoutTitles', () => {
    it('跳过纯标题段，保留正文段', () => {
        const text = [
            '章节目录 第一章 地府',
            '纪宁点头。',
            '章节目录 第二章 投胎',
            '他转身离开。',
        ].join('\n\n');
        const withTitles = splitParagraphs(text);
        const withoutTitles = splitParagraphsWithoutTitles(text);
        expect(withTitles).toHaveLength(4);
        expect(withoutTitles).toEqual(['纪宁点头。', '他转身离开。']);
    });

    it('标题与正文同段时保留该段（不拆散上下文）', () => {
        const text = '第一章 地府\n纪宁点头。\n\n他转身离开。';
        const out = splitParagraphsWithoutTitles(text);
        expect(out).toHaveLength(2);
        expect(out[0]).toContain('第一章 地府');
        expect(out[0]).toContain('纪宁点头。');
    });

    it('空文本返回空数组', () => {
        expect(splitParagraphsWithoutTitles('')).toEqual([]);
        expect(splitParagraphsWithoutTitles('\n\n\n')).toEqual([]);
    });
});

describe('AR77-224 拆解器不再把标题当正文', () => {
    const TEXT_WITH_TITLES = [
        '章节目录 第一章 地府',
        '纪宁点头。',
        '章节目录 第二章 投胎',
        '他转身离开。',
        '章节目录 第三章 降生',
        '剑芒太快，孛子善勉强才碰到剑芒。',
    ].join('\n\n');

    it('可读性：段落数不含标题段', () => {
        const d = new ReadabilityDeconstructor();
        const r = d.calculateShowTellRatio(TEXT_WITH_TITLES);
        expect(r.segments).toHaveLength(3);
        for (const seg of r.segments) {
            expect(seg.excerpt).not.toContain('章节目录');
        }
    });

    it('结构：闪回候选不含标题段', async () => {
        const d = new StructureDeconstructor();
        const r = await d.analyze(TEXT_WITH_TITLES);
        const order = r.narrativeTemporality!.order;
        for (const fb of order.flashbacks) {
            expect(fb.description).not.toContain('章节目录');
        }
    });
});
