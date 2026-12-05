/**
 * 章节树点按上移/下移必须标记未保存（AR41）。
 *
 * 触屏设备没有 HTML5 drag，▲▼ 是唯一的排序入口；拖拽路径会 dirtyGuard.markDirty()，
 * 点按路径旧实现只改内存 + 弹「已移动」成功提示，关闭弹窗时 dirtyGuard 认为无改动，
 * 顺序静默丢失。这里直接调用实例方法（不渲染 DOM），断言 dirty 标记语义。
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../main', () => ({
    default: class NovelWriterPlugin {},
}));

import { ChapterOutlineTreeModal } from '../../../ui/chapter-outline-tree-modal';

interface DirtyGuardStub {
    markDirty: () => void;
    markClean: () => void;
}

interface AnyModal {
    volumes: Array<{ chapters: Array<Record<string, unknown>> }>;
    render: () => void;
    dirtyGuard: DirtyGuardStub;
    [key: string]: unknown;
}

function chapterModal(volumes: AnyModal['volumes']): AnyModal {
    const modal = Object.create(ChapterOutlineTreeModal.prototype) as AnyModal;
    modal.volumes = volumes;
    modal.render = () => undefined;
    modal.dirtyGuard = { markDirty: vi.fn(), markClean: vi.fn() };
    return modal;
}

function makeChapter(num: number, scenes: Array<Record<string, unknown>> = []) {
    return { chapNum: num, conflict: `冲突${num}`, scenes, sourceIdx: 0, rowLine: num, volIndex: 0 };
}

describe('章节树 — 点按排序必须标记未保存（AR41）', () => {
    it('章节下移后标记 dirty，关闭弹窗才会触发未保存确认', () => {
        const modal = chapterModal([{ chapters: [makeChapter(1), makeChapter(2)] }]);

        (modal as unknown as { moveChapter: (v: number, i: number, d: -1 | 1) => void }).moveChapter(0, 0, 1);

        expect(modal.volumes[0].chapters.map(c => c.conflict)).toEqual(['冲突2', '冲突1']);
        expect(modal.dirtyGuard.markDirty).toHaveBeenCalledTimes(1);
    });

    it('场景下移后标记 dirty', () => {
        const scenes = [
            { sceneNum: 1, sceneName: '开场' },
            { sceneNum: 2, sceneName: '转折' },
        ];
        const modal = chapterModal([{ chapters: [makeChapter(1, scenes)] }]);
        const chap = modal.volumes[0].chapters[0];

        (modal as unknown as { moveScene: (c: unknown, i: number, d: -1 | 1) => void }).moveScene(chap, 0, 1);

        expect(scenes.map(s => s.sceneName)).toEqual(['转折', '开场']);
        expect(modal.dirtyGuard.markDirty).toHaveBeenCalledTimes(1);
    });

    it('边界上移（第一项）不改变顺序，也不应把弹窗标脏', () => {
        const modal = chapterModal([{ chapters: [makeChapter(1), makeChapter(2)] }]);

        (modal as unknown as { moveChapter: (v: number, i: number, d: -1 | 1) => void }).moveChapter(0, 0, -1);

        expect(modal.volumes[0].chapters.map(c => c.conflict)).toEqual(['冲突1', '冲突2']);
        expect(modal.dirtyGuard.markDirty).not.toHaveBeenCalled();
    });

    it('场景边界上移同样不标脏', () => {
        const scenes = [{ sceneNum: 1, sceneName: '开场' }, { sceneNum: 2, sceneName: '转折' }];
        const modal = chapterModal([{ chapters: [makeChapter(1, scenes)] }]);
        const chap = modal.volumes[0].chapters[0];

        (modal as unknown as { moveScene: (c: unknown, i: number, d: -1 | 1) => void }).moveScene(chap, 0, -1);

        expect(modal.dirtyGuard.markDirty).not.toHaveBeenCalled();
    });
});
