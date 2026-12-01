import { describe, expect, it } from 'vitest';
import { buildCorpusEntries } from '../../../engine/corpus/corpus-builder';
import type { KnowledgeVectorSample } from '../../../engine/knowledge-vector-store';

function sample(overrides: Partial<KnowledgeVectorSample>): KnowledgeVectorSample {
    return {
        id: 's1',
        bookId: 'b1',
        bookName: '样本',
        dimension: 'technique',
        category: '伏笔',
        sample: '开篇埋下玉佩的来路，第三次出现才回收。',
        vector: [],
        ...overrides,
    };
}

describe('corpus-builder — 从拆解样本构建语料', () => {
    it('按维度映射为梗/场景模式/钩子', () => {
        const entries = buildCorpusEntries([
            sample({ id: 's1', dimension: 'technique' }),
            sample({ id: 's2', dimension: 'structure', sample: '三幕式：目标—阻碍—反转。' }),
            sample({ id: 's3', dimension: 'foreshadow', sample: '玉佩第一次出现时无人注意。' }),
        ], 1000);
        expect(entries.map((entry) => entry.kind)).toEqual(['trope', 'scene-pattern', 'hook']);
    });

    it('style/rhythm 不进入梗库', () => {
        const entries = buildCorpusEntries([
            sample({ id: 's1', dimension: 'style' }),
            sample({ id: 's2', dimension: 'rhythm' }),
        ]);
        expect(entries).toHaveLength(0);
    });

    it('重复样本按 id 去重，构建幂等', () => {
        const first = buildCorpusEntries([sample({ id: 's1' })], 1000);
        const second = buildCorpusEntries([sample({ id: 's1' }), sample({ id: 's1' })], 1000);
        expect(first).toHaveLength(1);
        expect(second).toHaveLength(1);
        expect(second[0].id).toBe(first[0].id);
        expect(second[0].createdAt).toBe(1000);
    });
});
