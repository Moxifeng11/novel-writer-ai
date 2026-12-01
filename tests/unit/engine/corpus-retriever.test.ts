import { describe, expect, it } from 'vitest';
import { buildCorpusQueryText, retrieveCorpus } from '../../../engine/corpus/corpus-retriever';
import type { CorpusEntry } from '../../../engine/corpus/corpus-types';

function entry(overrides: Partial<CorpusEntry>): CorpusEntry {
    return {
        id: 'c1',
        kind: 'trope',
        title: '废柴逆袭',
        summary: '被家族轻视的少年在宗门大比上一鸣惊人。',
        tags: ['technique', '爽点'],
        genreIds: [],
        sourceBookIds: ['b1'],
        sourceVectorIds: ['s1'],
        sample: '被家族轻视的少年在宗门大比上一鸣惊人。',
        quality: 50,
        usageCount: 0,
        createdAt: 1,
        ...overrides,
    };
}

describe('corpus-retriever — 按场景检索梗', () => {
    it('命中标题/摘要中的关键词', () => {
        const hits = retrieveCorpus([entry({})], { objective: '宗门大比 逆袭' });
        expect(hits).toHaveLength(1);
        expect(hits[0].entry.id).toBe('c1');
        expect(hits[0].citation.dimension).toBe('corpus:trope');
    });

    it('kind 与标签过滤生效', () => {
        const entries = [entry({}), entry({ id: 'c2', kind: 'hook', title: '玉佩伏笔', tags: ['foreshadow'] })];
        expect(retrieveCorpus(entries, { objective: '玉佩', kind: 'hook' }).map((h) => h.entry.id)).toEqual(['c2']);
    });

    it('无相关命中返回空数组，不做无关兜底', () => {
        expect(retrieveCorpus([entry({})], { objective: '现代都市 办公室' })).toEqual([]);
    });

    it('topN 限制返回数量', () => {
        const entries = [entry({}), entry({ id: 'c2' }), entry({ id: 'c3' })];
        expect(retrieveCorpus(entries, { objective: '宗门大比逆袭', topN: 2 })).toHaveLength(2);
    });

    it('query.vector 命中时即使关键词不重合也能召回', () => {
        const entries = [
            entry({ id: 'snow', title: '雪夜追凶', summary: '风雪里沿着脚印追人', tags: [], vector: [1, 0, 0] }),
            entry({ id: 'office', title: '办公室对话', summary: '工位上的寒暄', tags: [], vector: [0, 1, 0] }),
        ];
        const hits = retrieveCorpus(entries, { objective: '毫不相干的查询词', vector: [1, 0, 0] });
        expect(hits.map((hit) => hit.entry.id)).toEqual(['snow']);
    });

    it('余弦相似度过低或维度不一致时不加分', () => {
        const entries = [
            entry({ id: 'orthogonal', summary: '', title: '', tags: [], vector: [0, 1] }),
            entry({ id: 'wrong-dim', summary: '', title: '', tags: [], vector: [1, 0, 0] }),
        ];
        expect(retrieveCorpus(entries, { objective: '短', vector: [1, 0] })).toEqual([]);
    });

    it('查询文本按 场景类型/目标/大纲/正文 顺序拼装、去空并截断', () => {
        expect(buildCorpusQueryText({ sceneType: '战斗', objective: '反击', outline: '', text: '雨夜' }))
            .toBe('战斗\n反击\n雨夜');
        expect(buildCorpusQueryText({})).toBe('');
        expect(buildCorpusQueryText({ text: 'x'.repeat(1200) })).toHaveLength(800);
    });

    it('语义加分低于显式标签，标签命中仍排在前', () => {
        const entries = [
            entry({ id: 'tagged', title: '无关标题', summary: '无关摘要', tags: ['战斗'], vector: [0, 1] }),
            entry({ id: 'similar', title: '无关标题', summary: '无关摘要', tags: [], vector: [1, 0] }),
        ];
        const hits = retrieveCorpus(entries, { sceneType: '战斗', vector: [1, 0], text: '' });
        expect(hits[0].entry.id).toBe('tagged');
        expect(hits.map((hit) => hit.entry.id)).toContain('similar');
    });
});
