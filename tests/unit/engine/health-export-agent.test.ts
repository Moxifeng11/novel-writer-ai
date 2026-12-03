/**
 * health-export-agent.test.ts — 项目体检与稿件编译的 Agent 入口（2026-12-03）
 *
 * 覆盖口径 A 的 P0/P1 两类：
 * - 项目体检（P1 只读展示）：返回结构化摘要，不再只开弹窗；
 * - 稿件编译（P0 长流程前置）：只编译不落盘，零写入风险。
 *
 * 重点锁定：
 * 1. 工具真的注册且是只读（不弹确认）；
 * 2. 空项目/空结果时明确失败，不冒充成功；
 * 3. 编译工具绝不写文件（sideEffect=none，端口方法本身无写入代码路径）。
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../main', () => ({
    default: class NovelWriterPlugin {},
}));

import { createHostTools } from '../../../engine/agent/harness/host-tools';
import type {
    AgentContext,
    AgentHealthSummary,
    AgentManuscriptCompileResult,
    GuideAgentPort,
} from '../../../engine/agent/agent-types';
import type { HarnessMemoryState } from '../../../engine/agent/harness/harness-types';

const CTX: AgentContext = { projects: ['长篇小说/测试书'], activeProject: '长篇小说/测试书' };

function makePort(overrides: Partial<GuideAgentPort> = {}) {
    const calls: string[] = [];
    const port: GuideAgentPort = {
        createProject: async () => ({ created: false, projectId: '', fileCount: 0 }),
        openWizard: async () => true,
        openStorySettings: () => true,
        openFullWriter: () => true,
        openPreResearch: () => true,
        ...overrides,
    };
    return { port, calls };
}

function makeTools(port: GuideAgentPort, memory: HarnessMemoryState = { slots: {} }) {
    const tools = createHostTools({ port, ctx: CTX, memory, plan: { steps: [] } });
    const find = (name: string) => {
        const tool = tools.find(t => t.name === name);
        if (!tool) throw new Error(`missing tool ${name}`);
        return tool;
    };
    return { tools, find };
}

const HEALTH_CLEAN: AgentHealthSummary = {
    project: '长篇小说/测试书',
    mode: 'long',
    checkedBodies: 20,
    total: 0,
    byKind: { duplicate: 0, unsettled: 0, frontmatter: 0, orphan: 0 },
    topIssues: [],
};

const HEALTH_DIRTY: AgentHealthSummary = {
    project: '长篇小说/测试书',
    mode: 'long',
    checkedBodies: 20,
    total: 3,
    byKind: { duplicate: 2, unsettled: 1, frontmatter: 0, orphan: 0 },
    topIssues: [
        { kind: 'duplicate', severity: 'error', path: 'A/第1章_正文.md', label: '第1章', detail: '同一章存在 2 份正文' },
        { kind: 'unsettled', severity: 'warning', path: 'A/第2章_正文.md', label: '第2章', detail: '未结算' },
    ],
};

const COMPILE_OK: AgentManuscriptCompileResult = {
    format: 'markdown',
    chapterCount: 30,
    volumeCount: 3,
    wordCount: 90000,
    emptyChapters: 0,
    contentChars: 120000,
};

describe('工具注册与权限分级', () => {
    it('check_project_health 与 compile_manuscript 都注册了', () => {
        const { port } = makePort({
            checkProjectHealth: async () => HEALTH_CLEAN,
            compileManuscript: async () => COMPILE_OK,
        });
        const { tools } = makeTools(port);
        const names = tools.map(t => t.name);
        expect(names).toContain('check_project_health');
        expect(names).toContain('compile_manuscript');
    });

    it('两个都是只读工具（kind=read, sideEffect=none）', () => {
        const { port } = makePort({
            checkProjectHealth: async () => HEALTH_CLEAN,
            compileManuscript: async () => COMPILE_OK,
        });
        const { find } = makeTools(port);
        for (const name of ['check_project_health', 'compile_manuscript']) {
            expect(find(name).kind).toBe('read');
            expect(find(name).sideEffect).toBe('none');
        }
    });
});

describe('项目体检', () => {
    it('无问题时给「通过」结论并带检查份数', async () => {
        const { port } = makePort({ checkProjectHealth: async () => HEALTH_CLEAN });
        const { find } = makeTools(port);
        const result = await find('check_project_health').execute({}, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('通过');
        expect(result.content).toContain('20');
    });

    it('有问题时给出类别分布与前若干条', async () => {
        const { port } = makePort({ checkProjectHealth: async () => HEALTH_DIRTY });
        const { find } = makeTools(port);
        const result = await find('check_project_health').execute({}, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('3 个问题');
        expect(result.content).toContain('duplicate: 2');
        expect(result.content).toContain('同一章存在 2 份正文');
    });

    it('项目不存在时明确失败', async () => {
        const { port } = makePort({ checkProjectHealth: async () => null });
        const { find } = makeTools(port);
        const result = await find('check_project_health').execute({ project: '不存在的书' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('未找到项目');
    });
});

describe('稿件编译', () => {
    it('返回章数/卷数/字数/空章数', async () => {
        const { port } = makePort({ compileManuscript: async () => COMPILE_OK });
        const { find } = makeTools(port);
        const result = await find('compile_manuscript').execute({}, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('3 卷');
        expect(result.content).toContain('30 章');
        expect(result.content).toContain('90000 字');
    });

    it('明确声明「未写文件」——不让模型以为已导出', async () => {
        const { port } = makePort({ compileManuscript: async () => COMPILE_OK });
        const { find } = makeTools(port);
        const result = await find('compile_manuscript').execute({}, {} as never);
        expect(result.content).toContain('未写文件');
    });

    it('有空格时提示先体检，并说明空章数', async () => {
        const { port } = makePort({
            compileManuscript: async () => ({ ...COMPILE_OK, emptyChapters: 4 }),
        });
        const { find } = makeTools(port);
        const result = await find('compile_manuscript').execute({}, {} as never);
        expect(result.content).toContain('4 个为空');
        expect(result.content).toContain('check_project_health');
    });

    it('没有可编译正文时明确失败', async () => {
        const { port } = makePort({ compileManuscript: async () => null });
        const { find } = makeTools(port);
        const result = await find('compile_manuscript').execute({}, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('没有可编译的正文');
    });

    it('格式参数透传给端口', async () => {
        const received: string[] = [];
        const { port } = makePort({
            compileManuscript: async (_project, options) => {
                received.push(String(options?.format));
                return COMPILE_OK;
            },
        });
        const { find } = makeTools(port);
        await find('compile_manuscript').execute({ format: 'text' }, {} as never);
        expect(received).toEqual(['text']);
    });
});
