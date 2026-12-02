import { describe, expect, it, vi } from 'vitest';
import { ReaderPreviewView } from '@/ui/reader-preview-view';
import type { ReaderInteractionPoint } from '@/shared/reader-interaction';
import type { ChapterListEntry } from '@/ui/project-utils';
import { FakeEl } from './support/fake-dom';

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => { resolve = done; });
    return { promise, resolve };
}

/** 等微任务把 cachedRead 之后的连续性推进到 store.list */
async function flush(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
}

describe('ReaderPreviewView 分章渲染代际', () => {
    it('旧章的迟到读取不覆盖新章的 activePoints（切章导出不会串章）', async () => {
        const pending: Array<ReturnType<typeof deferred<ReaderInteractionPoint[]>>> = [];
        const view = Object.create(ReaderPreviewView.prototype) as ReaderPreviewView;

        Object.assign(view as unknown as Record<string, unknown>, {
            project: '项目甲',
            activeChapter: null,
            activePoints: [],
            activeResponses: [],
            renderSeq: 0,
            store: {
                list: vi.fn(() => {
                    const item = deferred<ReaderInteractionPoint[]>();
                    pending.push(item);
                    return item.promise;
                }),
                listResponses: vi.fn(async () => []),
            },
            app: {
                vault: {
                    cachedRead: vi.fn(async (file: { path: string }) => (
                        file.path === 'a.md' ? '甲章正文' : '乙章正文'
                    )),
                },
            },
        });

        const chapterA = { chapter: '第1章', title: '甲', file: { path: 'a.md' } } as unknown as ChapterListEntry;
        const chapterB = { chapter: '第2章', title: '乙', file: { path: 'b.md' } } as unknown as ChapterListEntry;
        const renderChapter = (view as unknown as {
            renderChapter(container: HTMLElement, chapter: ChapterListEntry, seq: number): Promise<void>;
        }).renderChapter.bind(view);

        (view as unknown as { renderSeq: number }).renderSeq = 1;
        const oldRender = renderChapter(new FakeEl() as unknown as HTMLElement, chapterA, 1);
        await flush();
        (view as unknown as { renderSeq: number }).renderSeq = 2;
        const newRender = renderChapter(new FakeEl() as unknown as HTMLElement, chapterB, 2);
        await flush();

        expect(pending).toHaveLength(2);
        const point = (id: string): ReaderInteractionPoint => ({
            id,
            chapter: id === 'a' ? '第1章' : '第2章',
            prompt: `${id}? `,
            type: 'choice',
            options: ['是', '否'],
            sceneIndex: 0,
        });

        pending[1].resolve([point('b')]);
        await newRender;
        pending[0].resolve([point('a')]);
        await oldRender;

        const activePoints = (view as unknown as { activePoints: ReaderInteractionPoint[] }).activePoints;
        expect(activePoints.map((item) => item.id)).toEqual(['b']);
    });

    it('双击互动选项只写一条回应', async () => {
        const pending = deferred<void>();
        const recordResponse = vi.fn(() => pending.promise);
        const view = Object.create(ReaderPreviewView.prototype) as ReaderPreviewView;
        Object.assign(view as unknown as Record<string, unknown>, {
            project: '项目甲',
            store: { recordResponse },
            render: vi.fn(),
        });
        const point: ReaderInteractionPoint = {
            id: 'ri-1',
            chapter: '第1章',
            prompt: '走哪边？',
            type: 'choice',
            options: ['左', '右'],
            sceneIndex: 1,
        };
        const container = new FakeEl('div');
        (view as unknown as {
            renderInteraction(
                container: HTMLElement,
                point: ReaderInteractionPoint,
                responses: Array<{ interactionId: string; choice: string }>,
            ): void;
        }).renderInteraction(container as unknown as HTMLElement, point, []);

        const button = container.querySelectorAll<FakeEl>('button')[0];
        button.dispatch('click');
        button.dispatch('click');

        expect(recordResponse).toHaveBeenCalledTimes(1);
        expect((button as unknown as { disabled?: boolean }).disabled).toBe(true);
        pending.resolve();
        await Promise.resolve();
        await Promise.resolve();
    });

    it('切章开始时立即清空上一章互动点，加载窗口内导出不会串章', async () => {
        const view = Object.create(ReaderPreviewView.prototype) as ReaderPreviewView;
        const oldPoint: ReaderInteractionPoint = {
            id: 'old',
            chapter: '第1章',
            prompt: '旧章问题？',
            type: 'choice',
            options: ['是', '否'],
            sceneIndex: 0,
        };
        Object.assign(view as unknown as Record<string, unknown>, {
            project: '项目甲',
            activeChapter: null,
            activePoints: [oldPoint],
            activeResponses: [{ interactionId: 'old', choice: '是' }],
            renderSeq: 1,
            store: {
                list: vi.fn(async () => []),
                listResponses: vi.fn(async () => []),
            },
            app: {
                vault: {
                    cachedRead: vi.fn(async () => '乙章正文'),
                },
            },
        });

        const chapterB = { chapter: '第2章', title: '乙', file: { path: 'b.md' } } as unknown as ChapterListEntry;
        const renderChapter = (view as unknown as {
            renderChapter(container: HTMLElement, chapter: ChapterListEntry, seq: number): Promise<void>;
        }).renderChapter.bind(view);

        const rendering = renderChapter(new FakeEl() as unknown as HTMLElement, chapterB, 1);
        const state = view as unknown as { activePoints: ReaderInteractionPoint[]; activeResponses: unknown[] };
        expect(state.activePoints).toEqual([]);
        expect(state.activeResponses).toEqual([]);

        await rendering;
    });
});
