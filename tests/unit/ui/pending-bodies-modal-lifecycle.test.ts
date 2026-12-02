import { describe, expect, it, vi } from 'vitest';
import { PendingBodiesModal } from '@/ui/pending-bodies-modal';
import type { PendingBodyItem } from '@/engine/pending-body-service';
import { FakeEl } from './support/fake-dom';

const service = vi.hoisted(() => ({
    listPendingBodies: vi.fn(),
    adoptPendingBody: vi.fn(),
    discardPendingBody: vi.fn(),
}));

vi.mock('@/engine/pending-body-service', () => service);

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

interface TestModal {
    listEl: FakeEl | null;
    detailEl: FakeEl | null;
    selected: PendingBodyItem | null;
    contentEl: FakeEl;
    load(): Promise<void>;
    resolve(action: 'adopt' | 'discard'): Promise<void>;
    onClose(): void;
}

const item: PendingBodyItem = {
    path: '长篇小说/项目甲/.pending/第1章.md',
    chapterName: '第1章',
    chapterNum: 1,
    volumeNum: 0,
    wordCount: 1200,
    targetPath: '长篇小说/项目甲/正文/第1章.md',
    preview: '正文预览',
    updatedAt: 0,
};

function makeModal(): TestModal {
    return Object.assign(Object.create(PendingBodiesModal.prototype), {
        app: {},
        project: '长篇小说/项目甲',
        listEl: new FakeEl(),
        detailEl: new FakeEl(),
        contentEl: new FakeEl(),
        selected: null,
        loadSeq: 0,
        resolving: false,
    }) as unknown as TestModal;
}

describe('PendingBodiesModal 加载与操作防重', () => {
    it('关闭后迟到的扫描结果不写入已分离的列表', async () => {
        const gate = deferred<PendingBodyItem[]>();
        service.listPendingBodies.mockReturnValue(gate.promise);
        const modal = makeModal();
        const oldList = modal.listEl;

        const loading = modal.load();
        modal.onClose();
        gate.resolve([item]);
        await loading;

        expect(oldList?.allText()).not.toContain('第1章');
        expect(modal.listEl).toBeNull();
    });

    it('双击采用只执行一次写入', async () => {
        const gate = deferred<string>();
        service.listPendingBodies.mockResolvedValue([]);
        service.adoptPendingBody.mockReturnValue(gate.promise);
        const modal = makeModal();
        modal.selected = item;

        const first = modal.resolve('adopt');
        const second = modal.resolve('adopt');
        expect(service.adoptPendingBody).toHaveBeenCalledTimes(1);

        gate.resolve('长篇小说/项目甲/正文/第1章.md');
        await Promise.all([first, second]);
        expect(service.adoptPendingBody).toHaveBeenCalledTimes(1);
    });
});