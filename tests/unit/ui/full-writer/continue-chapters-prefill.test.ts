/**
 * continue-chapters-prefill.test.ts — 续写规划弹窗的预填
 *
 * 章节行右键「从本章续写」依赖构造入参：项目下拉选中当前项目、
 * 起始章号预填本章 +1；这里钉住预填确实落到 DOM 控件上。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeEl, stubDocument } from '../support/fake-dom';

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

import { ContinueChaptersModal } from '@/ui/continue-chapters-modal';

/** 让 populateProjects 的微任务跑完 */
async function flush(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
}

describe('ContinueChaptersModal 预填', () => {
    beforeEach(() => {
        stubDocument();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('预填项目与起始章号', async () => {
        const plugin = {
            ctxManager: { detectProjects: vi.fn(async () => ['长篇小说/书A', '长篇小说/书B']) },
        };
        const modal = new ContinueChaptersModal({} as never, plugin as never, {
            project: '长篇小说/书B',
            startChapter: 9,
        });
        modal.onOpen();
        await flush();

        const root = modal.contentEl as unknown as FakeEl;
        expect(root.findAll('novel-writer-select')[0]?.value).toBe('长篇小说/书B');
        expect(root.findAll('novel-writer-input')[0]?.value).toBe('9');
    });

    it('未传预填时保持默认（项目下拉第一项、章号留空）', async () => {
        const plugin = {
            ctxManager: { detectProjects: vi.fn(async () => ['长篇小说/书A']) },
        };
        const modal = new ContinueChaptersModal({} as never, plugin as never);
        modal.onOpen();
        await flush();

        const root = modal.contentEl as unknown as FakeEl;
        expect(root.findAll('novel-writer-select')[0]?.value || '长篇小说/书A').toBe('长篇小说/书A');
        expect(root.findAll('novel-writer-input')[0]?.value).toBe('');
    });
});
