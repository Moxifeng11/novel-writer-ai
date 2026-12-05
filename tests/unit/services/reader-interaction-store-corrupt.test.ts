/**
 * reader-interaction-store — 数据文件损坏时的写入口安全（AR43）
 *
 * 旧实现：list/listResponses 把「文件存在但解析失败/读不出」与「文件不存在」
 * 都降级成空数组，upsert/remove/recordResponse 随后按空集合覆盖写 ——
 * 一次保存/删除就静默洗掉全部互动点或整章选择记录，且不留档。
 *
 * 新语义：
 * - 解析失败：原始内容先留档为 `*.corrupt-<时间戳>.json`，再按空集合重建；
 * - 读不出（存在但 read 失败）或留档失败：抛错中止写入，保留原文件；
 * - 展示路径（list/listResponses）仍降级为空数组，且不写盘、不留档。
 */
import { describe, expect, it } from 'vitest';
import type { App } from 'obsidian';
import { ReaderInteractionStore } from '../../../services/reader-interaction-store';

class FaultyAdapter {
    files = new Map<string, string>();
    writes: string[] = [];
    /** true 时，存在的文件 read 抛错（模拟占用/权限） */
    failRead = false;
    /** true 时，写 `.corrupt-` 留档抛错（模拟磁盘满） */
    failCorruptWrite = false;

    async exists(path: string): Promise<boolean> {
        return this.files.has(path);
    }

    async read(path: string): Promise<string> {
        const value = this.files.get(path);
        if (value === undefined) throw new Error('not found');
        if (this.failRead) throw new Error('EBUSY');
        return value;
    }

    async write(path: string, content: string): Promise<void> {
        if (this.failCorruptWrite && path.includes('.corrupt-')) throw new Error('disk full');
        this.writes.push(path);
        this.files.set(path, content);
    }

    async mkdir(): Promise<void> {
        // no-op
    }
}

const INTERACTIONS = '书A/05-读者互动/interactions.json';
const RESPONSES = '书A/05-读者互动/responses/第1章.json';

function makeStore(): { store: ReaderInteractionStore; adapter: FaultyAdapter } {
    const adapter = new FaultyAdapter();
    const app = { vault: { adapter } } as unknown as App;
    return { store: new ReaderInteractionStore(app), adapter };
}

function corruptArchiveKeys(adapter: FaultyAdapter, prefix: string): string[] {
    return [...adapter.files.keys()].filter((key) => key.startsWith(prefix) && key.includes('.corrupt-'));
}

describe('reader-interaction-store — 损坏文件不得被一次写入覆盖', () => {
    it('互动点解析失败：先留档原始内容，再用新点重建', async () => {
        const { store, adapter } = makeStore();
        adapter.files.set(INTERACTIONS, '{ 这不是 JSON');

        await store.upsert('书A', {
            id: 'ri-new', chapter: '第1章', sceneIndex: 1, type: 'comment',
            prompt: '新互动点', options: [],
        });

        const archives = corruptArchiveKeys(adapter, '书A/05-读者互动/interactions');
        expect(archives).toHaveLength(1);
        expect(adapter.files.get(archives[0])).toBe('{ 这不是 JSON');
        const rebuilt = JSON.parse(adapter.files.get(INTERACTIONS) || '{}') as { points: Array<{ id: string }> };
        expect(rebuilt.points.map((point) => point.id)).toEqual(['ri-new']);
    });

    it('互动点读不出（存在但 read 失败）：抛错中止，原文件不变', async () => {
        const { store, adapter } = makeStore();
        adapter.files.set(INTERACTIONS, '{"version":1,"points":[]}');
        adapter.failRead = true;

        await expect(store.upsert('书A', {
            id: 'ri-new', chapter: '第1章', sceneIndex: 1, type: 'comment',
            prompt: '新互动点', options: [],
        })).rejects.toThrow('已中止写入');

        expect(adapter.files.get(INTERACTIONS)).toBe('{"version":1,"points":[]}');
        expect(corruptArchiveKeys(adapter, '书A/05-读者互动/interactions')).toHaveLength(0);
    });

    it('互动点留档失败：抛错中止，不用空集合覆盖', async () => {
        const { store, adapter } = makeStore();
        adapter.files.set(INTERACTIONS, '{ 坏数据');
        adapter.failCorruptWrite = true;

        await expect(store.upsert('书A', {
            id: 'ri-new', chapter: '第1章', sceneIndex: 1, type: 'comment',
            prompt: '新互动点', options: [],
        })).rejects.toThrow('已中止写入');

        expect(adapter.files.get(INTERACTIONS)).toBe('{ 坏数据');
        expect(adapter.writes).toHaveLength(0);
    });

    it('互动点解析失败时删除：留档后重建为空列表，不再静默清空', async () => {
        const { store, adapter } = makeStore();
        adapter.files.set(INTERACTIONS, '{ 坏数据');

        await store.remove('书A', 'ri-1');

        const archives = corruptArchiveKeys(adapter, '书A/05-读者互动/interactions');
        expect(archives).toHaveLength(1);
        expect(adapter.files.get(archives[0])).toBe('{ 坏数据');
        const rebuilt = JSON.parse(adapter.files.get(INTERACTIONS) || '{}') as { points: unknown[] };
        expect(rebuilt.points).toEqual([]);
    });

    it('选择记录解析失败：先留档旧记录，再写入新记录', async () => {
        const { store, adapter } = makeStore();
        adapter.files.set(RESPONSES, '{ 坏记录');

        await store.recordResponse('书A', '第1章', { interactionId: 'ri-1', choice: '师父', at: 1 });

        const archives = corruptArchiveKeys(adapter, '书A/05-读者互动/responses/第1章');
        expect(archives).toHaveLength(1);
        expect(adapter.files.get(archives[0])).toBe('{ 坏记录');
        const rebuilt = JSON.parse(adapter.files.get(RESPONSES) || '{}') as {
            version: number; chapter: string; responses: Array<{ choice: string }>;
        };
        expect(rebuilt.version).toBe(1);
        expect(rebuilt.chapter).toBe('第1章');
        expect(rebuilt.responses.map((item) => item.choice)).toEqual(['师父']);
    });

    it('选择记录读不出：抛错中止，原文件不变', async () => {
        const { store, adapter } = makeStore();
        adapter.files.set(RESPONSES, '{"version":1,"chapter":"第1章","responses":[]}');
        adapter.failRead = true;

        await expect(store.recordResponse('书A', '第1章', {
            interactionId: 'ri-1', choice: '师父', at: 1,
        })).rejects.toThrow('已中止写入');

        expect(adapter.files.get(RESPONSES)).toBe('{"version":1,"chapter":"第1章","responses":[]}');
        expect(corruptArchiveKeys(adapter, '书A/05-读者互动/responses/第1章')).toHaveLength(0);
    });

    it('展示路径遇到损坏只降级为空列表，不写盘也不留档', async () => {
        const { store, adapter } = makeStore();
        adapter.files.set(INTERACTIONS, '{ 坏数据');
        adapter.files.set(RESPONSES, '{ 坏记录');

        expect(await store.list('书A')).toEqual([]);
        expect(await store.listResponses('书A', '第1章')).toEqual([]);

        expect(adapter.writes).toHaveLength(0);
        expect(adapter.files.get(INTERACTIONS)).toBe('{ 坏数据');
        expect(adapter.files.get(RESPONSES)).toBe('{ 坏记录');
    });

    it('正常文件写入不产生损坏留档', async () => {
        const { store, adapter } = makeStore();
        adapter.files.set(INTERACTIONS, '{"version":1,"points":[]}');

        await store.upsert('书A', {
            id: 'ri-1', chapter: '第1章', sceneIndex: 1, type: 'comment',
            prompt: '正常互动点', options: [],
        });

        expect(corruptArchiveKeys(adapter, '书A/05-读者互动/interactions')).toHaveLength(0);
        const rebuilt = JSON.parse(adapter.files.get(INTERACTIONS) || '{}') as { points: Array<{ id: string }> };
        expect(rebuilt.points.map((point) => point.id)).toEqual(['ri-1']);
    });
});
