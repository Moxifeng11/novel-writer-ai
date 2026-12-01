import { describe, expect, it } from 'vitest';
import { applyCorpusEdit, mergeCorpusEntries } from '../../../engine/corpus/corpus-merge';
import type { CorpusEntry } from '../../../engine/corpus/corpus-types';

function entry(overrides: Partial<CorpusEntry>): CorpusEntry {
    return {
        id: 'c1',
        kind: 'trope',
        title: '雪夜追凶',
        summary: '风雪里沿着脚印追人。',
        tags: ['technique', '雪夜'],
        genreIds: ['wuxia'],
        sourceBookIds: ['b1'],
        sourceVectorIds: ['s1'],
        sample: '风雪里沿着脚印追人。',
        quality: 50,
        usageCount: 2,
        createdAt: 100,
        ...overrides,
    };
}

describe('corpus-merge — 人工编辑', () => {
    it('只覆盖显式传入的字段，空标题保留原值', () => {
        const edited = applyCorpusEdit(entry({}), { title: '  雪夜缉凶 ', summary: '', tags: [' 追凶 ', '', '追凶'] });
        expect(edited.title).toBe('雪夜缉凶');
        expect(edited.summary).toBe('');
        expect(edited.tags).toEqual(['追凶']);
        expect(edited.id).toBe('c1');
    });

    it('不修改入参', () => {
        const source = entry({});
        applyCorpusEdit(source, { title: '新标题' });
        expect(source.title).toBe('雪夜追凶');
    });
});

describe('corpus-merge — 合并', () => {
    it('以最早条目为基准，文本/标签/来源取并集，质量取最高', () => {
        const merged = mergeCorpusEntries([
            entry({ id: 'late', createdAt: 200, quality: 80, tags: ['雪夜', '追凶'], sourceBookIds: ['b2'], usageCount: 3 }),
            entry({ id: 'early', createdAt: 100, quality: 50 }),
        ]);
        expect(merged?.id).toBe('early');
        expect(merged?.title).toBe('雪夜追凶');
        expect(merged?.tags).toEqual(['technique', '雪夜', '追凶']);
        expect(merged?.sourceBookIds).toEqual(['b1', 'b2']);
        expect(merged?.quality).toBe(80);
        expect(merged?.usageCount).toBe(5);
        expect(merged?.summary).toContain('风雪里沿着脚印追人。');
        expect(merged?.summary.split('\n\n')).toHaveLength(1);
    });

    it('全部条目维度一致时向量取质心，否则丢弃向量', () => {
        const sameDim = mergeCorpusEntries([
            entry({ id: 'a', createdAt: 1, vector: [1, 0] }),
            entry({ id: 'b', createdAt: 2, vector: [0, 1] }),
        ]);
        expect(sameDim?.vector).toEqual([0.5, 0.5]);
        const mixed = mergeCorpusEntries([
            entry({ id: 'a', createdAt: 1, vector: [1, 0] }),
            entry({ id: 'b', createdAt: 2, vector: [1, 0, 0] }),
        ]);
        expect(mixed?.vector).toBeUndefined();
    });

    it('空数组返回 null；单条返回克隆', () => {
        expect(mergeCorpusEntries([])).toBeNull();
        const only = entry({});
        const clone = mergeCorpusEntries([only]);
        expect(clone).not.toBe(only);
        expect(clone?.tags).toEqual(only.tags);
        expect(only.tags).not.toBe(clone?.tags);
    });

    it('全部停用才保持停用；部分停用视为启用', () => {
        expect(mergeCorpusEntries([entry({ id: 'a', disabled: true }), entry({ id: 'b', createdAt: 2, disabled: true })])?.disabled).toBe(true);
        expect(mergeCorpusEntries([entry({ id: 'a', disabled: true }), entry({ id: 'b', createdAt: 2 })])?.disabled).toBeUndefined();
    });
});
