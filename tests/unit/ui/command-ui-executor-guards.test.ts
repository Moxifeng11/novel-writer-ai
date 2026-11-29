/**
 * command-ui-executor-guards.test.ts — 执行器级守卫单测
 *
 * pure-helpers-coverage.test.ts 已覆盖命令路由与「无项目」短路；
 * 这里只补一条此前无执行的用户可见行为：
 *   - isBlockedByMode：模式不匹配时在开弹窗之前拦下，并给出可读提示
 *
 * 只 mock 会被实例化的 Modal 模块，其余依赖走 tests/__mocks__/obsidian.ts。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const noticeCalls = vi.hoisted(() => [] as Array<{ message: unknown; timeout?: number | undefined }>);

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

vi.mock('obsidian', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    class RecordingNotice {
        message: unknown;
        timeout?: number;
        constructor(message: unknown, timeout?: number) {
            this.message = message;
            this.timeout = timeout;
            noticeCalls.push({ message, timeout });
        }
        setMessage(message: unknown): this {
            this.message = message;
            return this;
        }
        hide(): void {}
    }
    return { ...actual, Notice: RecordingNotice };
});

const openSpies = vi.hoisted(() => ({ planBook: vi.fn(), sceneConfirm: vi.fn(async () => {}), outlineTree: vi.fn(), storyStructure: vi.fn(), memoryManager: vi.fn(async () => {}) }));

vi.mock('../../../ui/plan-book-modal', () => ({
    PlanBookModal: class {
        constructor() {}
        open(): void { openSpies.planBook(); }
    },
}));

vi.mock('../../../ui/scene-confirm-modal', () => ({
    openSceneConfirmWizard: openSpies.sceneConfirm,
}));

vi.mock('../../../ui/chapter-outline-tree-modal', () => ({
    ChapterOutlineTreeModal: class {
        constructor(_app: unknown, _plugin: unknown, private readonly project: string) {}
        open(): void { openSpies.outlineTree(this.project); }
    },
}));

vi.mock('../../../ui/story-settings-modal', () => ({
    StorySettingsModal: class {
        constructor(_app: unknown, _plugin: unknown, private readonly project: string) {}
        open(): void { openSpies.storyStructure(this.project); }
    },
}));

vi.mock('../../../ui/services/memory-manager-host', () => ({
    openProjectMemoryManager: openSpies.memoryManager,
}));

import { CommandUiExecutor } from '@/ui/command-ui-executor';
import { CommandIds } from '@/shared/command-ids';
import { forgetProjectMode } from '@/shared/project-mode';

/** 只提供守卫路径需要的 plugin 成员 */
function makeExecutor(
    project: string,
    target: Record<string, unknown> | null = null,
    vault: Record<string, unknown> = {},
) {
    const plugin = {
        getWorkbenchContext: () => undefined,
        getActiveProject: () => project,
        getActiveChapterTarget: () => target,
    };
    const executor = new CommandUiExecutor({
        app: { vault },
        plugin,
        getVersionService: () => null,
    } as never);
    return { executor, plugin };
}

describe('command-ui-executor 守卫（模式拦截）', () => {
    beforeEach(() => {
        noticeCalls.length = 0;
        openSpies.planBook.mockClear();
        openSpies.sceneConfirm.mockClear();
        openSpies.outlineTree.mockClear();
        openSpies.storyStructure.mockClear();
        openSpies.memoryManager.mockClear();
        forgetProjectMode('短篇创作/书B');
        forgetProjectMode('长篇小说/书A');
        forgetProjectMode('剧本创作/书C');
    });

    afterEach(() => {
        noticeCalls.length = 0;
    });

    it('长篇专属命令在短篇项目下被拦截：不开弹窗，提示命令名与当前模式', async () => {
        const { executor } = makeExecutor('短篇创作/书B');

        await expect(executor.executeCommand(CommandIds.PLAN_BOOK)).resolves.toBe(true);

        expect(openSpies.planBook).not.toHaveBeenCalled();
        const guard = noticeCalls.filter(c => typeof c.message === 'string' && c.message.includes('仅适用于'));
        expect(guard).toHaveLength(1);
        expect(guard[0].message).toContain('AI全书规划');
        expect(guard[0].message).toContain('当前项目是');
    });

    it('模式匹配时放行：长篇项目下同一命令正常打开弹窗', async () => {
        const { executor } = makeExecutor('长篇小说/书A');

        await expect(executor.executeCommand(CommandIds.PLAN_BOOK)).resolves.toBe(true);

        expect(openSpies.planBook).toHaveBeenCalledTimes(1);
        expect(noticeCalls.some(c => typeof c.message === 'string' && c.message.includes('仅适用于'))).toBe(false);
    });
});

describe('command-ui-executor 章节大纲树入口', () => {
    beforeEach(() => {
        noticeCalls.length = 0;
        openSpies.outlineTree.mockClear();
        openSpies.storyStructure.mockClear();
        openSpies.memoryManager.mockClear();
        forgetProjectMode('长篇小说/书A');
    });

    it('没有项目时只提示，不打开大纲树', async () => {
        const { executor } = makeExecutor('');

        await expect(executor.executeCommand(CommandIds.CHAPTER_OUTLINE_TREE)).resolves.toBe(true);

        expect(openSpies.outlineTree).not.toHaveBeenCalled();
        expect(noticeCalls.some(c => typeof c.message === 'string' && c.message.includes('请先打开一个长篇项目'))).toBe(true);
    });

    it('有项目时用当前项目打开大纲树', async () => {
        const { executor } = makeExecutor('长篇小说/书A');

        await expect(executor.executeCommand(CommandIds.CHAPTER_OUTLINE_TREE)).resolves.toBe(true);

        expect(openSpies.outlineTree).toHaveBeenCalledWith('长篇小说/书A');
    });
});

describe('command-ui-executor 故事结构入口', () => {
    beforeEach(() => {
        noticeCalls.length = 0;
        openSpies.storyStructure.mockClear();
        openSpies.memoryManager.mockClear();
        forgetProjectMode('长篇小说/书A');
    });

    it('没有项目时只提示，不打开故事结构', async () => {
        const { executor } = makeExecutor('');

        await expect(executor.executeCommand(CommandIds.STORY_STRUCTURE)).resolves.toBe(true);

        expect(openSpies.storyStructure).not.toHaveBeenCalled();
        expect(noticeCalls.some(c => typeof c.message === 'string' && c.message.includes('请先打开一个长篇项目'))).toBe(true);
    });

    it('有项目时用当前项目打开故事结构', async () => {
        const { executor } = makeExecutor('长篇小说/书A');

        await expect(executor.executeCommand(CommandIds.STORY_STRUCTURE)).resolves.toBe(true);

        expect(openSpies.storyStructure).toHaveBeenCalledWith('长篇小说/书A');
    });
});

describe('command-ui-executor 风格/偏好记忆入口', () => {
    beforeEach(() => {
        noticeCalls.length = 0;
        openSpies.memoryManager.mockClear();
        forgetProjectMode('长篇小说/书A');
    });

    it('没有项目时只提示，不打开记忆管理', async () => {
        const { executor } = makeExecutor('');

        await expect(executor.executeCommand(CommandIds.MEMORY_MANAGER)).resolves.toBe(true);

        expect(openSpies.memoryManager).not.toHaveBeenCalled();
        expect(noticeCalls.some(c => typeof c.message === 'string' && c.message.includes('请先打开一个项目'))).toBe(true);
    });

    it('有项目时用当前项目打开记忆管理', async () => {
        const { executor } = makeExecutor('长篇小说/书A');

        await expect(executor.executeCommand(CommandIds.MEMORY_MANAGER)).resolves.toBe(true);

        expect(openSpies.memoryManager).toHaveBeenCalledWith(expect.anything(), expect.anything(), '长篇小说/书A', undefined);
    });

    it('活动章节属于当前项目时把章节名交给记忆管理', async () => {
        const { executor } = makeExecutor('长篇小说/书A', {
            project: '长篇小说/书A',
            volume: '第1卷',
            chapterName: '第3章',
            chapterNum: 3,
            chapDir: '长篇小说/书A/03-大纲与章节/步骤结果/第1卷/第3章',
        });

        await expect(executor.executeCommand(CommandIds.MEMORY_MANAGER)).resolves.toBe(true);

        expect(openSpies.memoryManager).toHaveBeenCalledWith(
            expect.anything(), expect.anything(), '长篇小说/书A', '第3章',
        );
    });
});

describe('command-ui-executor 逐场确认生成入口', () => {
    const chapDir = '长篇小说/书A/03-大纲与章节/正文/第1卷/第1章';
    const target = {
        project: '长篇小说/书A',
        volume: '第1卷',
        chapterName: '第1章',
        chapterNum: 1,
        chapDir,
        bodyPath: `${chapDir}/第1章_正文.md`,
    };

    beforeEach(() => {
        noticeCalls.length = 0;
        openSpies.sceneConfirm.mockClear();
        forgetProjectMode('长篇小说/书A');
    });

    it('没有活动章节时只提示，不打开向导', async () => {
        const { executor } = makeExecutor('长篇小说/书A');

        await expect(executor.executeCommand(CommandIds.SCENE_CONFIRM)).resolves.toBe(true);

        expect(openSpies.sceneConfirm).not.toHaveBeenCalled();
        expect(noticeCalls.some(c => typeof c.message === 'string' && c.message.includes('请先打开一个章节'))).toBe(true);
    });

    it('章节没有 Scene展开 时提示先做该步骤', async () => {
        const files = [
            { path: `${chapDir}/第1章_大纲摘要.md`, name: '第1章_大纲摘要.md', extension: 'md' },
        ];
        const vault = {
            getAbstractFileByPath: (path: string) => path === chapDir ? { path: chapDir, name: '第1章', children: files } : null,
            read: vi.fn(async () => '大纲内容'),
        };
        const { executor } = makeExecutor('长篇小说/书A', target, vault);

        await expect(executor.executeCommand(CommandIds.SCENE_CONFIRM)).resolves.toBe(true);

        expect(openSpies.sceneConfirm).not.toHaveBeenCalled();
        expect(noticeCalls.some(c => typeof c.message === 'string' && c.message.includes('Scene展开'))).toBe(true);
    });

    it('读取 Scene展开 失败时提示错误，不打开向导', async () => {
        const files = [
            { path: `${chapDir}/第1章_Scene展开.md`, name: '第1章_Scene展开.md', extension: 'md' },
        ];
        const vault = {
            getAbstractFileByPath: (path: string) => path === chapDir ? { path: chapDir, name: '第1章', children: files } : null,
            read: vi.fn(async () => { throw new Error('EACCES'); }),
        };
        const { executor } = makeExecutor('长篇小说/书A', target, vault);

        await expect(executor.executeCommand(CommandIds.SCENE_CONFIRM)).resolves.toBe(true);

        expect(openSpies.sceneConfirm).not.toHaveBeenCalled();
        expect(noticeCalls.some(c => typeof c.message === 'string' && c.message.includes('读取 Scene展开/章节规划失败'))).toBe(true);
    });

    it('有 Scene展开 时把展开文本与章节规划交给向导', async () => {
        const files = [
            { path: `${chapDir}/第1章_Scene展开.md`, name: '第1章_Scene展开.md', extension: 'md' },
            { path: `${chapDir}/第1章_大纲摘要.md`, name: '第1章_大纲摘要.md', extension: 'md' },
        ];
        const vault = {
            getAbstractFileByPath: (path: string) => path === chapDir ? { path: chapDir, name: '第1章', children: files } : null,
            read: vi.fn(async (file: { name: string }) => file.name.includes('Scene展开') ? '场景一：雨夜追车' : '本章大纲'),
        };
        const { executor } = makeExecutor('长篇小说/书A', target, vault);

        await expect(executor.executeCommand(CommandIds.SCENE_CONFIRM)).resolves.toBe(true);

        expect(openSpies.sceneConfirm).toHaveBeenCalledWith(expect.objectContaining({
            project: '长篇小说/书A',
            chapterName: '第1章',
            chapterNumber: 1,
            expansionText: '场景一：雨夜追车',
            chapterPlan: '本章大纲',
            volumeName: '第1卷',
        }));
    });
});
