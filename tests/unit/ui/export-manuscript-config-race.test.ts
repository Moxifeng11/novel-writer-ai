/**
 * 成稿导出弹窗的异步/配置一致性回归。
 *
 * 1. 切换项目后，旧项目的 getProjectMeta 迟到结果不能覆盖新项目的创作模式；
 * 2. 点击导出时冻结配置快照，导出期间改项目/格式不会影响已启动的任务。
 */
import { describe, expect, it, vi } from 'vitest';
import type { App } from 'obsidian';
import { getProjectMeta } from '@/ui/project-utils';
import { ExportManuscriptModal } from '@/ui/export-manuscript-modal';

vi.mock('@/ui/project-utils', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/ui/project-utils')>();
    return { ...actual, getProjectMeta: vi.fn() };
});

type Meta = Awaited<ReturnType<typeof getProjectMeta>>;

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => { resolve = done; });
    return { promise, resolve };
}

function makeModal(project: string): ExportManuscriptModal {
    const modal = Object.create(ExportManuscriptModal.prototype) as ExportManuscriptModal;
    const summaryEl = { setText: vi.fn() };
    const hintEl = { setText: vi.fn() };
    Object.assign(modal as unknown as Record<string, unknown>, {
        app: {
            vault: { getFiles: () => [] },
            metadataCache: { getFileCache: () => null },
        } as unknown as App,
        project,
        format: 'markdown',
        creationMode: 'long',
        unitLabel: '章',
        includeVolumeHeadings: true,
        includeChapterTitles: true,
        author: '作者甲',
        textBom: false,
        includeCover: true,
        publicationLevel: 'finished',
        publicationScope: 'full',
        textPrecheck: true,
        summarySeq: 0,
        summaryEl,
        hintEl,
        contentEl: { querySelectorAll: () => [] },
        authorRowEl: null,
        bomRowEl: null,
        coverRowEl: null,
        coverSettingRef: null,
    });
    return modal;
}

describe('ExportManuscriptModal 配置一致性', () => {
    it('切换项目后旧元数据迟到不覆盖新项目', async () => {
        const oldMeta = deferred<Meta>();
        const newMeta = deferred<Meta>();
        const mocked = vi.mocked(getProjectMeta);
        mocked.mockReset();
        mocked.mockReturnValueOnce(oldMeta.promise).mockReturnValueOnce(newMeta.promise);

        const modal = makeModal('项目甲');
        const refresh = (modal as unknown as { refreshSummary(): Promise<void> }).refreshSummary.bind(modal);

        const first = refresh();
        Object.assign(modal as unknown as Record<string, unknown>, { project: '项目乙' });
        const second = refresh();

        newMeta.resolve({
            creationMode: 'long',
            unitLabel: '章',
        } as Meta);
        await second;
        oldMeta.resolve({
            creationMode: 'short',
            unitLabel: '节',
        } as Meta);
        await first;

        const state = modal as unknown as { creationMode: string; unitLabel: string };
        expect(state.creationMode).toBe('long');
        expect(state.unitLabel).toBe('章');
    });

    it('导出开始时冻结配置，后续改选项不影响快照', () => {
        const modal = makeModal('项目甲');
        const snapshot = (modal as unknown as {
            createExportRequest(): {
                project: string;
                format: string;
                author: string;
                publicationScope: string;
            };
        }).createExportRequest();
        Object.assign(modal as unknown as Record<string, unknown>, {
            project: '项目乙',
            format: 'epub',
            author: '作者乙',
            publicationScope: 'written-only',
        });
        expect(snapshot.project).toBe('项目甲');
        expect(snapshot.format).toBe('markdown');
        expect(snapshot.author).toBe('作者甲');
        expect(snapshot.publicationScope).toBe('full');
    });
});
