import { describe, expect, it } from 'vitest';
import type { App } from 'obsidian';
import { ReaderInteractionStore } from '../../../services/reader-interaction-store';

class MemoryAdapter {
    files = new Map<string, string>();
    async read(path: string): Promise<string> {
        const value = this.files.get(path);
        if (value === undefined) throw new Error('not found');
        return value;
    }
    async write(path: string, content: string): Promise<void> {
        this.files.set(path, content);
    }
    exists(path: string): boolean {
        return this.files.has(path);
    }
    async mkdir(): Promise<void> {
        // no-op
    }
}

function makeStore(): { store: ReaderInteractionStore; adapter: MemoryAdapter } {
    const adapter = new MemoryAdapter();
    const app = { vault: { adapter } } as unknown as App;
    return { store: new ReaderInteractionStore(app), adapter };
}

describe('reader-interaction-store — 互动点与选择记录', () => {
    it('upsert 后可按项目读回，重复 id 覆盖', async () => {
        const { store } = makeStore();
        await store.upsert('书A', {
            id: 'ri-1', chapter: '第1章', sceneIndex: 1, type: 'choice',
            prompt: '先救谁？', options: ['师父', '师妹'],
        });
        await store.upsert('书A', {
            id: 'ri-1', chapter: '第1章', sceneIndex: 1, type: 'choice',
            prompt: '先救谁？（改）', options: ['师父', '师妹'],
        });
        const points = await store.list('书A');
        expect(points).toHaveLength(1);
        expect(points[0].prompt).toContain('改');
    });

    it('选择记录按章落盘并可读回', async () => {
        const { store } = makeStore();
        await store.recordResponse('书A', '第1章', { interactionId: 'ri-1', choice: '师父', at: 1 });
        await store.recordResponse('书A', '第1章', { interactionId: 'ri-1', choice: '师妹', at: 2 });
        const responses = await store.listResponses('书A', '第1章');
        expect(responses.map((item) => item.choice)).toEqual(['师父', '师妹']);
    });

    it('导出报告写入 05-读者互动/导出/，不动正文', async () => {
        const { store, adapter } = makeStore();
        const rel = await store.exportReport('书A', '第1章', '# 报告\n');
        expect(rel).toBe('书A/05-读者互动/导出/第1章-互动结果.md');
        expect(adapter.files.get(rel)).toBe('# 报告\n');
    });

    it('删除互动点后不再返回', async () => {
        const { store } = makeStore();
        await store.upsert('书A', {
            id: 'ri-1', chapter: '第1章', sceneIndex: 1, type: 'comment',
            prompt: '感想', options: [],
        });
        await store.remove('书A', 'ri-1');
        expect(await store.list('书A')).toEqual([]);
    });
});
