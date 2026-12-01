import { describe, expect, it } from 'vitest';
import {
    buildInteractionReport,
    layoutInteractions,
    splitReaderParagraphs,
    validateInteractionPoint,
    type ReaderInteractionPoint,
} from '../../../shared/reader-interaction';

const base = {
    id: 'ri-1',
    chapter: '第1章',
    sceneIndex: 1,
    type: 'choice' as const,
    prompt: '先救谁？',
    options: ['师父', '师妹'],
};

function point(id: string, revealAfter?: string): ReaderInteractionPoint {
    return { ...base, id, revealAfter };
}

describe('reader-interaction — 互动点校验', () => {
    it('合法互动点返回空串', () => {
        expect(validateInteractionPoint(base)).toBe('');
    });

    it('缺章节/场景/问题分别报错', () => {
        expect(validateInteractionPoint({ ...base, chapter: ' ' })).toBe('chapter-required');
        expect(validateInteractionPoint({ ...base, sceneIndex: 0 })).toBe('scene-required');
        expect(validateInteractionPoint({ ...base, prompt: '' })).toBe('prompt-required');
    });

    it('选择/投票至少两个选项，评论不要求选项', () => {
        expect(validateInteractionPoint({ ...base, options: ['只有一个'] })).toBe('options-required');
        expect(validateInteractionPoint({ ...base, type: 'comment', options: [] })).toBe('');
    });
});

describe('reader-interaction — 按段揭示', () => {
    const text = '第一段。\n还是第一段。\n\n第二段：他推开门。\n\n第三段：风雪扑面。';

    it('空行切段，段内单换行保留', () => {
        expect(splitReaderParagraphs(text)).toEqual([
            '第一段。\n还是第一段。',
            '第二段：他推开门。',
            '第三段：风雪扑面。',
        ]);
        expect(splitReaderParagraphs('  \n\n ')).toEqual([]);
    });

    it('锚点命中的互动点插到对应段落之后，保持原顺序', () => {
        const paragraphs = splitReaderParagraphs(text);
        const layout = layoutInteractions(paragraphs, [point('a', '推开门'), point('b', '推开门')]);
        expect(layout.inline.get(1)?.map((item) => item.id)).toEqual(['a', 'b']);
        expect(layout.trailing).toEqual([]);
    });

    it('无锚点或锚点未命中的留在末尾，不丢点', () => {
        const paragraphs = splitReaderParagraphs(text);
        const layout = layoutInteractions(paragraphs, [point('no-anchor'), point('miss', '不存在的句子')]);
        expect(layout.inline.size).toBe(0);
        expect(layout.trailing.map((item) => item.id)).toEqual(['no-anchor', 'miss']);
    });
});

describe('reader-interaction — 结果导出', () => {
    const points: ReaderInteractionPoint[] = [
        { ...base, id: 'choice-1', revealAfter: '推开门' },
        { ...base, id: 'comment-1', type: 'comment', prompt: '感想？', options: [] },
    ];

    it('选择票数与百分比、评论逐条落进报告', () => {
        const report = buildInteractionReport('长篇小说/书A', '第1章', points, [
            { interactionId: 'choice-1', choice: '师父', at: 1 },
            { interactionId: 'choice-1', choice: '师父', at: 2 },
            { interactionId: 'choice-1', choice: '师妹', at: 3 },
            { interactionId: 'comment-1', choice: '想看他俩和好', at: 4 },
        ], Date.UTC(2026, 11, 1, 12, 0, 0));
        expect(report).toContain('# 读者互动结果 · 第1章');
        expect(report).toContain('互动点：2 · 读者回应：4');
        expect(report).toContain('读到「推开门」后');
        expect(report).toContain('师父 2 · 师妹 1');
        expect(report).toContain('师父：2（67%）');
        expect(report).toContain('师妹：1（33%）');
        expect(report).toContain('- 评论数：1');
        expect(report).toContain('  - 想看他俩和好');
    });

    it('无回应时票数全 0，无互动点时给出空态说明', () => {
        const report = buildInteractionReport('长篇小说/书A', '第1章', points, []);
        expect(report).toContain('师父：0（0%）');
        const empty = buildInteractionReport('长篇小说/书A', '第1章', [], []);
        expect(empty).toContain('_本章还没有互动点。_');
    });
});
