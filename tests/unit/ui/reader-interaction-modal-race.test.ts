/**
 * reader-interaction-modal — 保存与列表渲染的并发保护
 *
 * 双击保存会为同一条新互动点生成两个随机 id；连续保存/删除时旧列表结果迟到
 * 会把上一批数据追加到新列表。这里锁住「保存中忽略重复点击」和「只认最后一次列表渲染」。
 */
import { describe, expect, it, vi } from 'vitest';
import { FakeEl } from './support/fake-dom';
import { ReaderInteractionModal } from '@/ui/reader-interaction-modal';
import type { ReaderInteractionPoint } from '@/shared/reader-interaction';

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
}

function point(id: string, prompt: string): ReaderInteractionPoint {
    return {
        id,
        chapter: '第1章',
        sceneIndex: 1,
        type: 'comment',
        prompt,
        options: [],
    };
}

interface TestView extends Record<string, unknown> {
    save(): Promise<void>;
    refreshList(): Promise<void>;
}

function makeView(store: Record<string, unknown>): TestView {
    const view = Object.create(ReaderInteractionModal.prototype) as unknown as TestView;
    Object.assign(view, {
        store,
        project: '长篇小说/测试书',
        chapter: '第1章',
        sceneIndex: 1,
        editingId: '',
        saving: false,
        listSeq: 0,
        listEl: null,
        typeSelect: { value: 'comment' },
        promptInput: { value: '你觉得主角该走哪边？' },
        optionsInput: { value: '' },
        revealInput: { value: '' },
    });
    return view;
}

describe('ReaderInteractionModal — 并发保护', () => {
    it('保存中重复点击只写入一条互动点', async () => {
        const pending = deferred<void>();
        const store = { upsert: vi.fn(() => pending.promise), list: vi.fn().mockResolvedValue([]) };
        const view = makeView(store);

        const first = (view as unknown as { save(): Promise<void> }).save();
        const second = (view as unknown as { save(): Promise<void> }).save();

        expect(store.upsert).toHaveBeenCalledTimes(1);
        pending.resolve();
        await Promise.all([first, second]);
    });

    it('旧列表请求迟到时不覆盖新列表', async () => {
        const first = deferred<ReaderInteractionPoint[]>();
        const second = deferred<ReaderInteractionPoint[]>();
        const store = {
            list: vi.fn()
                .mockReturnValueOnce(first.promise)
                .mockReturnValueOnce(second.promise),
        };
        const view = makeView(store);
        const list = new FakeEl('div');
        view.listEl = list as unknown as HTMLElement;

        const oldRequest = (view as unknown as { refreshList(): Promise<void> }).refreshList();
        const newRequest = (view as unknown as { refreshList(): Promise<void> }).refreshList();

        second.resolve([point('new', '新互动点')]);
        await newRequest;
        first.resolve([point('old', '旧互动点')]);
        await oldRequest;

        expect(list.allText()).toContain('新互动点');
        expect(list.allText()).not.toContain('旧互动点');
    });
});
