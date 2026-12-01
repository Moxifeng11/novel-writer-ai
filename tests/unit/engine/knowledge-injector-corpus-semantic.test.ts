import { describe, expect, it, vi } from 'vitest';
import { KnowledgeInjector, type InjectionContext } from '../../../engine/knowledge-injector';
import type { CorpusEntry } from '../../../engine/corpus/corpus-types';

const entry: CorpusEntry = {
    id: 'c1',
    kind: 'scene-pattern',
    title: '雪夜追逐',
    summary: '风雪里沿着脚印追人。',
    tags: [],
    genreIds: [],
    sourceBookIds: ['b1'],
    sourceVectorIds: ['s1'],
    sample: '风雪里沿着脚印追人。',
    quality: 50,
    usageCount: 0,
    createdAt: 1,
    vector: [1, 0, 0],
};

function makeInjector(embedQueryText: (text: string) => Promise<number[] | null>) {
    const injector = new KnowledgeInjector({} as never, {
        corpusStore: { listEnabled: async () => [entry] } as never,
    });
    injector.setKnowledgeBase(
        undefined,
        { embedQueryText: vi.fn(embedQueryText) } as never,
    );
    return injector;
}

describe('KnowledgeInjector — 语料库语义检索', () => {
    it('查询文本经向量库编码后作为检索条件，关键词不重合也能命中', async () => {
        const embed = vi.fn(async (_text: string) => [1, 0, 0]);
        const injector = makeInjector(embed);
        const context: InjectionContext = {
            projectPath: '书A',
            sceneObjective: '毫不相干的查询词',
        };
        const content = await (injector as unknown as {
            buildCorpusInjection: (ctx: InjectionContext) => Promise<string>;
        }).buildCorpusInjection(context);

        expect(embed).toHaveBeenCalledTimes(1);
        expect(embed.mock.calls[0][0]).toContain('毫不相干的查询词');
        expect(content).toContain('雪夜追逐');
    });

    it('嵌入不可用时退化到关键词检索，不因向量为 null 抛错', async () => {
        const embed = vi.fn(async () => null);
        const injector = makeInjector(embed);
        const content = await (injector as unknown as {
            buildCorpusInjection: (ctx: InjectionContext) => Promise<string>;
        }).buildCorpusInjection({ projectPath: '书A', sceneObjective: '雪夜 足迹' });

        expect(content).toContain('雪夜追逐');
    });

    it('词表和语义都不命中时不注入，避免无关素材污染 prompt', async () => {
        const injector = makeInjector(async () => [0, 1, 0]);
        const content = await (injector as unknown as {
            buildCorpusInjection: (ctx: InjectionContext) => Promise<string>;
        }).buildCorpusInjection({ projectPath: '书A', sceneObjective: '现代都市 办公室' });

        expect(content).toBe('');
    });
});
