/**
 * AR53 缺陷 70：Agent `move_file` 不检查目标是否已存在，覆盖用户既有文件。
 *
 * 复现（真实路径）：
 * 用户在 Agent 工作台让模型「把第 3 章草稿整理进正文目录」。模型调用
 * `move_file({ from: '项目/草稿/第3章.md', to: '项目/03-大纲与章节/正文/第3章_正文.md' })`。
 * 目标文件**已经存在**（用户写好的正文）。旧实现只做路径净化与跨项目校验，随后直接
 * `app.fileManager.renameFile(file, target.path)` —— Obsidian 的 rename 在目标存在时
 * 覆盖目标：用户正文被草稿静默替换，工具仍返回「已移动」。
 *
 * 同类入口 `patchFile` 也有覆盖问题（用 oldText 定位，出错会拒绝，风险较低），
 * 但 `moveFile` 是「整文件替换」，必须先确认目标是否已存在。
 *
 * `shared/file-path-guard.ts` 的净化只保证「路径合法」，不保证「不撞已有文件」；
 * 仓库已有 `services/project-rename-service.ts` 的「目标已存在则报错」口径，
 * `moveFile` 应与之对齐。
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

import { TFile, TFolder } from 'obsidian';
import { createAgentPort } from '@/ui/services/agent-port';

/**
 * 造一个最小 vault：`files` 是路径→内容的表，`folders` 是已存在目录。
 * `renameFile` 按 Obsidian 语义**覆盖**目标（这正是危险点）。
 */
function makeEnv(seed: Record<string, string>, folders: string[] = []) {
    const files = new Map(Object.entries(seed));
    const dirs = new Set(folders);
    const renameCalls: Array<[string, string]> = [];

    // 必须用真实 TFile/TFolder 实例：agent-port 用 instanceof 区分文件与目录
    const toFile = (path: string): TFile => {
        const file = new TFile();
        file.path = path;
        file.name = path.split('/').pop() || '';
        file.basename = file.name.replace(/\.[^.]+$/, '');
        file.extension = 'md';
        return file;
    };
    const toFolder = (path: string): TFolder => {
        const folder = new TFolder();
        folder.path = path;
        folder.name = path.split('/').pop() || '';
        return folder;
    };

    const vault = {
        getAbstractFileByPath: (path: string) => {
            if (files.has(path)) return toFile(path);
            if (dirs.has(path)) return toFolder(path);
            return null;
        },
        read: async (file: { path: string }) => files.get(file.path) ?? '',
        getFiles: () => [...files.keys()].map(p => toFile(p)),
        adapter: {
            exists: async (path: string) => files.has(path) || dirs.has(path),
            read: async (path: string) => files.get(path) ?? '',
            rename: async (from: string, to: string) => {
                const content = files.get(from);
                files.delete(from);
                if (content !== undefined) files.set(to, content);
                renameCalls.push([from, to]);
            },
            mkdir: async (path: string) => { dirs.add(path); },
            append: async () => undefined,
            stat: async () => null,
        },
        modify: async (file: { path: string }, content: string) => { files.set(file.path, content); },
        create: async (path: string, content: string) => { files.set(path, content); },
        createFolder: async (path: string) => { dirs.add(path); },
    };
    const app = {
        vault,
        workspace: { getLeavesOfType: () => [], getActiveFile: () => null },
        fileManager: {
            renameFile: async (file: { path: string }, newPath: string) => {
                const content = files.get(file.path);
                files.delete(file.path);
                if (content !== undefined) files.set(newPath, content);
                renameCalls.push([file.path, newPath]);
            },
        },
    } as never;
    const plugin = {
        app,
        settings: {},
        aiEngine: { callAI: vi.fn(async () => ({ content: '', error: '' })) },
        getActiveProject: () => '',
        hasAiCredentials: true,
    } as never;
    return { app, plugin, files, dirs, renameCalls };
}

const FROM = '长篇小说/甲/草稿/第3章.md';
const TO = '长篇小说/甲/03-大纲与章节/正文/第3章_正文.md';

describe('AR53 move_file 不得覆盖既有目标文件（缺陷 70）', () => {
    it('目标已存在时拒绝移动：原目标内容保持，源文件不动', async () => {
        const { app, plugin, files, renameCalls } = makeEnv({
            [FROM]: '草稿内容',
            [TO]: '用户已写好的正文',
        });
        const port = createAgentPort(app, plugin);
        await expect(port.moveFile!(FROM, TO)).rejects.toThrow(/已存在|冲突|覆盖|already exists|refusing to overwrite/i);
        expect(files.get(TO)).toBe('用户已写好的正文');
        expect(files.get(FROM)).toBe('草稿内容');
        expect(renameCalls).toHaveLength(0);
    });

    it('目标不存在时正常移动（回归）', async () => {
        const { app, plugin, files } = makeEnv({ [FROM]: '草稿内容' });
        const port = createAgentPort(app, plugin);
        const result = await port.moveFile!(FROM, TO);
        expect(result.to).toBe(TO);
        expect(files.get(TO)).toBe('草稿内容');
        expect(files.has(FROM)).toBe(false);
    });

    it('源与目标同路径时不应报错或删文件', async () => {
        const { app, plugin, files } = makeEnv({ [FROM]: '内容' });
        const port = createAgentPort(app, plugin);
        // 同路径视为无操作：允许直接返回，或拒绝；但绝不能把文件弄丢
        await port.moveFile!(FROM, FROM).catch(() => undefined);
        expect(files.get(FROM)).toBe('内容');
    });

    it('目标路径是已存在目录时拒绝（不能把文件命名成目录）', async () => {
        const { app, plugin, files, dirs } = makeEnv({ [FROM]: '内容' }, ['长篇小说/甲/正文目录']);
        const port = createAgentPort(app, plugin);
        await expect(port.moveFile!(FROM, '长篇小说/甲/正文目录')).rejects.toThrow();
        expect(files.get(FROM)).toBe('内容');
        expect(dirs.has('长篇小说/甲/正文目录')).toBe(true);
    });

    it('跨项目移动仍被拒绝（既有守卫回归）', async () => {
        const { app, plugin, files } = makeEnv({ [FROM]: '内容' });
        const port = createAgentPort(app, plugin);
        await expect(port.moveFile!(FROM, '短篇小说/乙/第3章.md')).rejects.toThrow(/跨项目/);
        expect(files.get(FROM)).toBe('内容');
    });
});
