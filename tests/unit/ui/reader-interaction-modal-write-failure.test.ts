/**
 * reader-interaction-modal — 写入失败必须让用户看到（AR43）
 *
 * 存储层在互动数据文件损坏且留档失败/读不出时会抛错中止写入；
 * 弹窗旧实现 save() 只有 try/finally、删除只有 .then()，失败变成
 * unhandled rejection，用户以为保存/删除成功。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';

const noticeLog = vi.hoisted(() => [] as Array<{ message: string; timeout?: number }>);

vi.mock('obsidian', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    class Notice {
        message: string;
        timeout?: number;
        constructor(message: string, timeout?: number) {
            this.message = message;
            this.timeout = timeout;
            noticeLog.push({ message, timeout });
        }
        setMessage(): this {
            return this;
        }
        hide(): void {}
    }
    return { ...actual, Notice };
});

import { FakeEl } from './support/fake-dom';
import { ReaderInteractionModal } from '@/ui/reader-interaction-modal';
import type { ReaderInteractionPoint } from '@/shared/reader-interaction';

interface TestView extends Record<string, unknown> {
    save(): Promise<void>;
    refreshList(): Promise<void>;
}

function point(): ReaderInteractionPoint {
    return {
        id: 'ri-1',
        chapter: '第1章',
        sceneIndex: 1,
        type: 'comment',
        prompt: '你觉得主角该走哪边？',
        options: [],
    };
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

function flush(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
    noticeLog.length = 0;
});

describe('ReaderInteractionModal — 写入失败提示', () => {
    it('保存失败：提示用户并恢复 saving 锁', async () => {
        const store = { upsert: vi.fn().mockRejectedValue(new Error('disk busy')), list: vi.fn().mockResolvedValue([]) };
        const view = makeView(store);

        await (view as unknown as { save(): Promise<void> }).save();

        expect(noticeLog).toHaveLength(1);
        expect(noticeLog[0].message).toContain('保存互动点失败');
        expect(view.saving).toBe(false);
    });

    it('删除失败：提示用户且不误刷新列表', async () => {
        const store = {
            list: vi.fn().mockResolvedValue([point()]),
            remove: vi.fn().mockRejectedValue(new Error('disk busy')),
        };
        const view = makeView(store);
        const list = new FakeEl('div');
        view.listEl = list as unknown as HTMLElement;

        await (view as unknown as { refreshList(): Promise<void> }).refreshList();
        const row = list.findAll('nw-ri-item')[0];
        const deleteBtn = row.children.filter((child) => child.tagName === 'button').pop();
        deleteBtn?.dispatch('click');
        await flush();

        expect(store.remove).toHaveBeenCalledWith('长篇小说/测试书', 'ri-1');
        expect(noticeLog).toHaveLength(1);
        expect(noticeLog[0].message).toContain('删除互动点失败');
        expect(store.list).toHaveBeenCalledTimes(1);
    });
});
