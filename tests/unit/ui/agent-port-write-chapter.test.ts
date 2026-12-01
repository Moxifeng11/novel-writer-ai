/**
 * agent-port-write-chapter.test.ts — 短篇/剧本 Agent 章节写入端到端口径（第 162 轮）
 *
 * 背景：`list_chapters` / `read_chapter` / `write_chapter` 已改为共用
 * `resolveProjectChapters`（按 `.project` 模式分流），但只有长篇路径有测试。
 * 本文件在端口层对拍短篇「节」/剧本「集」：
 *  - 写入必须把单元号、单元标签、标题、原文件路径交给 BodyWriter（备份与标题行都由它保证）
 *  - 读取必须按同一套单元名命中，且不会把「第3集」错配到短篇的「第3节」
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    readProjectMeta: vi.fn(),
    getChaptersForProject: vi.fn(),
    listModeUnits: vi.fn(),
    bodyWrite: vi.fn(),
    vaultRead: vi.fn(),
}));

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

vi.mock('@/shared/paths', async importOriginal => ({
    ...(await importOriginal<typeof import('@/shared/paths')>()),
    readProjectMeta: mocks.readProjectMeta,
}));

vi.mock('@/ui/project-utils', async importOriginal => ({
    ...(await importOriginal<typeof import('@/ui/project-utils')>()),
    getChaptersForProject: mocks.getChaptersForProject,
}));

vi.mock('@/shared/mode-content', async importOriginal => ({
    ...(await importOriginal<typeof import('@/shared/mode-content')>()),
    listModeUnits: mocks.listModeUnits,
}));

vi.mock('@/engine/body-writer', () => ({
    BodyWriter: class {
        write = mocks.bodyWrite;
    },
}));

const { createAgentPort } = await import('@/ui/services/agent-port');

const SHORT_META = ['## 创作模式', '短篇小说', ''].join('\n');
const SCRIPT_META = ['## 创作模式', '短剧剧本', ''].join('\n');

type Unit = {
    unitName: string;
    number: number;
    title: string;
    status: string;
    words: number;
    file: { path: string; stat: { size: number } };
    legacy: boolean;
};

function unit(number: number, label: '节' | '集', title: string, path: string, status = 'written'): Unit {
    return {
        unitName: `第${number}${label}`,
        number,
        title,
        status,
        words: 2000,
        file: { path, stat: { size: 2000 } },
        legacy: false,
    };
}

function makePort() {
    const app = { vault: { read: mocks.vaultRead } };
    const plugin = { getActiveProject: () => '', settings: { defaultWordCount: 3000 } };
    return createAgentPort(app as never, plugin as never);
}

describe('AgentPort.writeChapter — 短篇「节」', () => {
    const path = '短篇小说/书A/短篇创作/03-正文/第3节 开端.md';

    beforeEach(() => {
        mocks.readProjectMeta.mockReset().mockResolvedValue(SHORT_META);
        mocks.getChaptersForProject.mockReset();
        mocks.listModeUnits.mockReset().mockReturnValue([unit(3, '节', '开端', path)]);
        mocks.bodyWrite.mockReset().mockResolvedValue({ path, created: false, body: '正文', wordCount: 1200, title: '开端' });
        mocks.vaultRead.mockReset().mockResolvedValue('# 第3节 开端\n\n正文');
    });

    it('把单元号/标签/标题/原路径交给 BodyWriter（不再直接覆盖）', async () => {
        const result = await makePort().writeChapter!('短篇小说/书A', '第3节', '# 第3节 开端\n\n新正文');

        expect(result).toEqual({ path, ok: true });
        expect(mocks.bodyWrite).toHaveBeenCalledTimes(1);
        expect(mocks.bodyWrite).toHaveBeenCalledWith(expect.objectContaining({
            path,
            chapterNum: 3,
            chapterLabel: '节',
            title: '开端',
            project: '短篇小说/书A',
            writingMode: 'manual',
        }));
    });

    it('readChapter 用单元名能命中同一文件', async () => {
        const read = await makePort().readChapter!('短篇小说/书A', '第3节');
        expect(read).toEqual({ path, content: '# 第3节 开端\n\n正文' });
    });

    it('短篇项目里用「第3集」不会误命中「第3节」', async () => {
        const read = await makePort().readChapter!('短篇小说/书A', '第3集');
        expect(read).toBeNull();
        const write = await makePort().writeChapter!('短篇小说/书A', '第3集', 'x');
        expect(write.ok).toBe(false);
        expect(mocks.bodyWrite).not.toHaveBeenCalled();
    });
});

describe('AgentPort.writeChapter — 剧本「集」', () => {
    const path = '剧本/书B/剧本创作/03-剧本/第2集 开局.md';

    beforeEach(() => {
        mocks.readProjectMeta.mockReset().mockResolvedValue(SCRIPT_META);
        mocks.getChaptersForProject.mockReset();
        mocks.listModeUnits.mockReset().mockReturnValue([unit(2, '集', '开局', path, 'draft')]);
        mocks.bodyWrite.mockReset().mockResolvedValue({ path, created: false, body: '正文', wordCount: 1500, title: '开局' });
        mocks.vaultRead.mockReset().mockResolvedValue('# 第2集 开局\n\n正文');
    });

    it('分派 chapterLabel=集 并保留标题', async () => {
        const result = await makePort().writeChapter!('剧本/书B', '第2集', '# 第2集 开局\n\n新剧本');

        expect(result.ok).toBe(true);
        expect(mocks.bodyWrite).toHaveBeenCalledWith(expect.objectContaining({
            path,
            chapterNum: 2,
            chapterLabel: '集',
            title: '开局',
            project: '剧本/书B',
        }));
    });

    it('readChapter 用「第2集」命中，用「第2节」不命中', async () => {
        await expect(makePort().readChapter!('剧本/书B', '第2集'))
            .resolves.toEqual({ path, content: '# 第2集 开局\n\n正文' });
        await expect(makePort().readChapter!('剧本/书B', '第2节'))
            .resolves.toBeNull();
    });
});
