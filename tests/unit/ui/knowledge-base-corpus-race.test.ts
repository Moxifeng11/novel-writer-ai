/**
 * knowledge-base-view 语料列表渲染竞态
 *
 * 快速切换语料筛选（或连续勾选）时，renderCorpusList 会并发读取语料库；
 * 旧请求迟到时不能把上一筛选的条目追加到新列表，否则用户会看到重复/串筛选的卡片。
 */
import { describe, expect, it, vi } from 'vitest';
import { FakeEl } from './support/fake-dom';
import { KnowledgeBaseView } from '@/ui/views/knowledge-base-view';
import type { CorpusEntry } from '@/engine/corpus/corpus-types';

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
}

function entry(id: string, kind: CorpusEntry['kind'], title: string): CorpusEntry {
    return {
        id,
        kind,
        title,
        summary: '',
        tags: [],
        sourceBookIds: [],
        sourceVectorIds: [],
        createdAt: 0,
        usageCount: 0,
    } as unknown as CorpusEntry;
}

describe('KnowledgeBaseView.renderCorpusList — 并发渲染只认最后一次', () => {
    it('旧筛选结果迟到时不追加到新筛选列表', async () => {
        const first = deferred<CorpusEntry[]>();
        const second = deferred<CorpusEntry[]>();
        const store = {
            listAll: vi.fn()
                .mockReturnValueOnce(first.promise)
                .mockReturnValueOnce(second.promise),
        };

        const view = Object.create(KnowledgeBaseView.prototype) as unknown as {
            corpusRenderSeq: number;
            corpusKindFilter: string;
            corpusSelectedIds: Set<string>;
            corpusStore: unknown;
            getCorpusStore(): unknown;
            renderCorpusMergeBar: (list: HTMLElement) => void;
            renderCorpusEntry: (list: HTMLElement, item: CorpusEntry) => void;
            renderCorpusList: (list: HTMLElement) => Promise<void>;
        };
        view.corpusRenderSeq = 0;
        view.corpusKindFilter = 'all';
        view.corpusSelectedIds = new Set();
        view.corpusStore = store;
        view.renderCorpusMergeBar = () => { /* 本测试只关心条目 */ };
        view.renderCorpusEntry = (list, item) => {
            (list as unknown as FakeEl).createDiv({ cls: 'entry', text: item.title });
        };

        const list = new FakeEl('div');
        const oldRequest = view.renderCorpusList(list as unknown as HTMLElement);

        view.corpusKindFilter = 'hook';
        const newRequest = view.renderCorpusList(list as unknown as HTMLElement);

        second.resolve([entry('new', 'hook', '新筛选条目')]);
        await newRequest;
        first.resolve([entry('old', 'trope', '旧筛选条目')]);
        await oldRequest;

        expect(list.allText()).toContain('新筛选条目');
        expect(list.allText()).not.toContain('旧筛选条目');
        expect(list.findAll('entry')).toHaveLength(1);
    });
});
