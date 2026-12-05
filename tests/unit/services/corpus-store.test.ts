import { describe, expect, it } from 'vitest';
import type { App } from 'obsidian';
import { CorpusStore } from '../../../services/corpus-store';
import type { CorpusEntry } from '../../../engine/corpus/corpus-types';

class MemoryAdapter {
    files = new Map<string, string>();
    async read(path: string): Promise<string> {
        const value = this.files.get(path);
        if (value === undefined) throw new Error('not found');
        return value;
    }
    async exists(path: string): Promise<boolean> {
        return this.files.has(path);
    }
    async write(path: string, content: string): Promise<void> {
        this.files.set(path, content);
    }
    async mkdir(): Promise<void> {
        // no-op
    }
}

function entry(overrides: Partial<CorpusEntry>): CorpusEntry {
    return {
        id: 'c1', kind: 'trope', title: '废柴逆袭', summary: '摘要', tags: ['technique'],
        genreIds: [], sourceBookIds: ['b1'], sourceVectorIds: ['s1'], sample: '样本',
        quality: 50, usageCount: 0, createdAt: 1, ...overrides,
    };
}

function makeStore(): CorpusStore {
    const adapter = new MemoryAdapter();
    const app = { vault: { adapter } } as unknown as App;
    return new CorpusStore(app);
}

describe('corpus-store — 语料库持久化', () => {
    it('落盘到插件数据目录，不写 vault 根 data/', async () => {
        const adapter = new MemoryAdapter();
        const app = { vault: { adapter } } as unknown as App;
        const store = new CorpusStore(app);
        await store.upsertMany([entry({})]);
        const paths = Array.from(adapter.files.keys());
        expect(paths).toEqual(['.obsidian/plugins/novel-writer-ai/data/knowledge-corpus/index.json']);
        // 与 data/knowledge-vectors 同层：任何 vault 相对 data/ 前缀都算回归
        expect(paths.some((item) => item.startsWith('data/'))).toBe(false);
    });

    it('upsert 合并并按 id 去重', async () => {
        const store = makeStore();
        await store.upsertMany([entry({})]);
        await store.upsertMany([entry({ title: '废柴逆袭（改）' })]);
        const all = await store.listAll();
        expect(all).toHaveLength(1);
        expect(all[0].title).toContain('改');
    });

    it('停用后不出现在 listEnabled，但仍在 listAll', async () => {
        const store = makeStore();
        await store.upsertMany([entry({})]);
        await store.setDisabled('c1', true);
        expect(await store.listEnabled()).toHaveLength(0);
        expect(await store.listAll()).toHaveLength(1);
    });

    it('删除后不再返回', async () => {
        const store = makeStore();
        await store.upsertMany([entry({})]);
        await store.remove('c1');
        expect(await store.listAll()).toEqual([]);
    });
});
