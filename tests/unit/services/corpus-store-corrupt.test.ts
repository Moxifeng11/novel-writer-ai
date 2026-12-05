/**
 * CorpusStore 损坏/读失败语义（AR42）。
 *
 * 回归的缺陷：`listAll()` 把「索引解析失败/读不出」一并当成空库，写入口
 * `upsertMany/setDisabled/remove` 照常「合并空数组 + 覆盖写」——一次同步冲突或
 * 写入中断就能把最多 5000 条用户语料静默洗掉，且原文件没有任何留档。
 *
 * 现在的语义：
 * - 解析失败：先把原始内容留档为 `index.corrupt-<时间戳>.json`，再按空库重建（可人工抢救）；
 * - 读取失败（文件存在但读不出）：无法留档，抛错中止写入，原文件保留；
 * - 文件不存在：等同空库，正常写入；
 * - `listAll()` 展示路径仍降级为空数组（不阻断知识库视图）。
 */
import { describe, expect, it } from 'vitest';
import type { App } from 'obsidian';
import { CorpusStore } from '../../../services/corpus-store';
import type { CorpusEntry } from '../../../engine/corpus/corpus-types';

const DATA_DIR = '.obsidian/plugins/novel-writer-ai/data/knowledge-corpus';
const INDEX = `${DATA_DIR}/index.json`;
const CORRUPT_PREFIX = `${DATA_DIR}/index.corrupt-`;

class FaultyAdapter {
    files = new Map<string, string>();
    failRead = new Set<string>();
    failWrite = new Set<string>();
    writes: string[] = [];

    async exists(path: string): Promise<boolean> {
        return this.files.has(path);
    }
    async read(path: string): Promise<string> {
        if (this.failRead.has(path)) throw new Error('EBUSY: resource busy or locked');
        const value = this.files.get(path);
        if (value === undefined) throw new Error('not found');
        return value;
    }
    async write(path: string, content: string): Promise<void> {
        if (this.failWrite.has(path)) throw new Error('EROFS: read-only file system');
        this.writes.push(path);
        this.files.set(path, content);
    }
    async mkdir(): Promise<void> {
        // no-op
    }
}

function entry(overrides: Partial<CorpusEntry> = {}): CorpusEntry {
    return {
        id: 'c1', kind: 'trope', title: '废柴逆袭', summary: '摘要', tags: ['technique'],
        genreIds: [], sourceBookIds: ['b1'], sourceVectorIds: ['s1'], sample: '样本',
        quality: 50, usageCount: 0, createdAt: 1, ...overrides,
    };
}

function makeStore(adapter: FaultyAdapter): CorpusStore {
    return new CorpusStore({ vault: { adapter } } as unknown as App);
}

function corruptPaths(adapter: FaultyAdapter): string[] {
    return Array.from(adapter.files.keys()).filter((path) => path.startsWith(CORRUPT_PREFIX));
}

describe('CorpusStore 索引损坏/读失败（AR42）', () => {
    it('索引解析失败：先留档原始内容，再按空库重建', async () => {
        const adapter = new FaultyAdapter();
        const raw = '{"version":1,"updatedAt":1,"entries":[{"id":"c1"';
        adapter.files.set(INDEX, raw);
        const store = makeStore(adapter);

        await store.upsertMany([entry({ id: 'c-new' })]);

        const backups = corruptPaths(adapter);
        expect(backups).toHaveLength(1);
        expect(adapter.files.get(backups[0])).toBe(raw);

        const saved = JSON.parse(adapter.files.get(INDEX) ?? '{}') as { entries: CorpusEntry[] };
        expect(saved.entries.map((item) => item.id)).toEqual(['c-new']);
    });

    it('留档失败：中止写入，损坏原文与索引都不被覆盖', async () => {
        const adapter = new FaultyAdapter();
        const raw = '{"version":1,"entries":';
        adapter.files.set(INDEX, raw);
        adapter.failWrite = new Set([`${DATA_DIR}/index.corrupt-1.json`]);
        // 留档文件名带运行时时间戳：用前缀匹配拦截所有留档写入
        adapter.write = async (path: string, content: string) => {
            if (path.startsWith(CORRUPT_PREFIX)) throw new Error('EROFS: read-only file system');
            adapter.writes.push(path);
            adapter.files.set(path, content);
        };
        const store = makeStore(adapter);

        await expect(store.upsertMany([entry()])).rejects.toThrow('中止写入');
        expect(adapter.files.get(INDEX)).toBe(raw);
        expect(adapter.writes).not.toContain(INDEX);
        expect(corruptPaths(adapter)).toHaveLength(0);
    });

    it('索引存在但读不出（占用/权限）：中止写入，原文件保留', async () => {
        const adapter = new FaultyAdapter();
        const original = JSON.stringify({ version: 1, updatedAt: 1, entries: [entry({ id: 'old' })] });
        adapter.files.set(INDEX, original);
        adapter.failRead.add(INDEX);
        const store = makeStore(adapter);

        await expect(store.upsertMany([entry({ id: 'new' })])).rejects.toThrow('中止写入');
        expect(adapter.files.get(INDEX)).toBe(original);
        expect(adapter.writes).not.toContain(INDEX);
        // 读不出时不能凭空造一份空索引写盘
        expect(adapter.writes).toHaveLength(0);
    });

    it('entries 不是数组也按损坏处理（留档后重建）', async () => {
        const adapter = new FaultyAdapter();
        adapter.files.set(INDEX, JSON.stringify({ version: 1, updatedAt: 1, entries: {} }));
        const store = makeStore(adapter);

        await store.upsertMany([entry({ id: 'c2' })]);
        expect(corruptPaths(adapter)).toHaveLength(1);
        const saved = JSON.parse(adapter.files.get(INDEX) ?? '{}') as { entries: CorpusEntry[] };
        expect(saved.entries.map((item) => item.id)).toEqual(['c2']);
    });

    it('索引不存在：等同空库正常写入，不产生留档文件', async () => {
        const adapter = new FaultyAdapter();
        const store = makeStore(adapter);

        await store.upsertMany([entry()]);
        expect(corruptPaths(adapter)).toHaveLength(0);
        const saved = JSON.parse(adapter.files.get(INDEX) ?? '{}') as { entries: CorpusEntry[] };
        expect(saved.entries).toHaveLength(1);
    });

    it('listAll 展示路径仍降级为空数组，不向视图抛错', async () => {
        const adapter = new FaultyAdapter();
        adapter.files.set(INDEX, '{broken');
        const store = makeStore(adapter);

        await expect(store.listAll()).resolves.toEqual([]);
        // 展示不写入、不留档；真正留档发生在写入口
        expect(adapter.writes).toHaveLength(0);
    });
});
