/**
 * chapter-context-menu.test.ts — 工作台章节行右键「从本章逐场生成」
 *
 * 钉住菜单确实挂在长篇章行上，并把卷/章号转成标准步骤目录后交给共享入口；
 * 短篇/剧本行不挂该菜单（逐场确认是长篇能力）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeEl, stubCreateDiv, stubDocument } from '../support/fake-dom';

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

const openSpy = vi.hoisted(() => vi.fn(async () => {}));

vi.mock('@/ui/services/scene-confirm-entry', () => ({
    openSceneConfirmForChapter: openSpy,
}));

vi.mock('@/ui/project-utils', () => ({
    getProjectCover: vi.fn(),
    getProjectMeta: vi.fn(),
    getChaptersForProject: vi.fn(),
    scanProjectChapters: vi.fn(),
    sortChaptersByNumber: (list: unknown[]) => list,
    getNextChapter: vi.fn(),
    deleteProject: vi.fn(),
}));

import { Menu, Modal } from 'obsidian';
import { ProjectSelectorController } from '@/ui/full-writer/project-selector-controller';

function makeController(): ProjectSelectorController {
    return new ProjectSelectorController({} as never, {} as never, {
        onSelectChapter: vi.fn(async () => {}),
        onOpenWizard: vi.fn(async () => {}),
        onOpenCoWriting: vi.fn(async () => {}),
        executeCommand: vi.fn(),
    } as never);
}

function openPicker(chapter: Record<string, unknown>, unitLabel = '章'): FakeEl {
    const controller = makeController();
    let opened: Modal | null = null;
    const spy = vi.spyOn(Modal.prototype, 'open').mockImplementation(function (this: Modal) {
        opened = this;
    });
    controller.showAllChapters('长篇小说/书A', [chapter as never], unitLabel);
    spy.mockRestore();
    expect(opened).not.toBeNull();
    return (opened as unknown as Modal).contentEl as unknown as FakeEl;
}

describe('工作台章节行右键菜单', () => {
    beforeEach(() => {
        stubCreateDiv();
        stubDocument();
        openSpy.mockClear();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('长篇章行右键给出逐场生成，并换算标准步骤目录', () => {
        const root = openPicker({ chapter: '第3章', volume: '第2卷', title: '试炼', status: 'draft', file: null });
        const row = root.findAll('novel-writer-chapter-select-btn')[0];
        expect(row).toBeTruthy();

        const preventDefault = vi.fn();
        const stopPropagation = vi.fn();
        (row as unknown as { oncontextmenu: (ev: unknown) => void }).oncontextmenu({ preventDefault, stopPropagation });

        expect(preventDefault).toHaveBeenCalledTimes(1);
        expect(stopPropagation).toHaveBeenCalledTimes(1);
        const menu = (Menu as unknown as {
            lastInstance: { items: Array<{ title?: string; onClick?: () => void }> } | null;
        }).lastInstance;
        expect(menu).not.toBeNull();
        expect(menu?.items[0]?.title).toContain('从本章逐场生成');

        menu?.items[0]?.onClick?.();
        expect(openSpy).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({
            project: '长篇小说/书A',
            chapterName: '第3章',
            chapterNumber: 3,
            volumeName: '第2卷',
            chapDir: '长篇小说/书A/03-大纲与章节/步骤结果/第2卷/第3章',
        }));
    });

    it('短篇单元行不挂逐场生成菜单', () => {
        const root = openPicker({ chapter: '第3章', volume: '第2卷', title: '试炼', status: 'draft', file: null }, '节');
        const row = root.findAll('novel-writer-chapter-select-btn')[0];
        expect(row).toBeTruthy();
        expect((row as unknown as { oncontextmenu?: unknown }).oncontextmenu).toBeUndefined();
    });
});
