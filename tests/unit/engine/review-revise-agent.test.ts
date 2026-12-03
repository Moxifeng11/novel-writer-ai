/**
 * review-revise-agent.test.ts — 审查与定向修订的 Agent 入口（2026-12-03）
 *
 * 口径 A 的两类落地：
 * - `review_chapter`（read）：AI 审查但只读，报告落盘不改正文；
 * - `revise_chapter`（write-prose）：改正文，按 harness 分级走 write 审批。
 *
 * 重点锁定：
 * 1. 权限分级正确——审查不弹确认、修订走 write（不是 dangerous）；
 * 2. 修订被守卫拦截时明确告知「正文未变更」，不能让模型以为改了；
 * 3. 复检未通过时标记待人工，不假装成功；
 * 4. 参数边界（maxRounds/maxTasks 夹取）。
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../main', () => ({
    default: class NovelWriterPlugin {},
}));

import { createHostTools } from '../../../engine/agent/harness/host-tools';
import type { AgentContext, GuideAgentPort } from '../../../engine/agent/agent-types';
import type { HarnessMemoryState } from '../../../engine/agent/harness/harness-types';

const CTX: AgentContext = { projects: ['长篇小说/测试书'], activeProject: '长篇小说/测试书' };

function makePort(overrides: Partial<GuideAgentPort> = {}) {
    const port: GuideAgentPort = {
        createProject: async () => ({ created: false, projectId: '', fileCount: 0 }),
        openWizard: async () => true,
        openStorySettings: () => true,
        openFullWriter: () => true,
        openPreResearch: () => true,
        ...overrides,
    };
    return { port };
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

describe('工具注册与权限分级', () => {
    it('review_chapter 与 revise_chapter 都注册了', () => {
        const { port } = makePort({
            reviewChapter: async () => ({ ok: true, content: '', path: '' }),
            reviseChapter: async () => ({ ok: true }),
        });
        const { tools } = makeTools(port);
        const names = tools.map(t => t.name);
        expect(names).toContain('review_chapter');
        expect(names).toContain('revise_chapter');
    });

    it('审查是 read + sideEffect=none（AI 调用但不改数据，不弹确认）', () => {
        const { port } = makePort({ reviewChapter: async () => ({ ok: true, content: '', path: '' }) });
        const { find } = makeTools(port);
        const tool = find('review_chapter');
        expect(tool.kind).toBe('read');
        expect(tool.sideEffect).toBe('none');
    });

    it('修订是 write-prose + sideEffect=write（改正文，走会话审批策略）', () => {
        const { port } = makePort({ reviseChapter: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const tool = find('revise_chapter');
        expect(tool.kind).toBe('write-prose');
        expect(tool.sideEffect).toBe('write');
    });
});

describe('审查', () => {
    it('成功时返回报告内容与落盘路径', async () => {
        const { port } = makePort({
            reviewChapter: async () => ({
                ok: true,
                path: 'A/步骤/第1章_连贯性审查.md',
                content: '# 第1章 连贯性审查报告\n\n发现 2 处衔接问题',
            }),
        });
        const { find } = makeTools(port);
        const result = await find('review_chapter').execute({ chapter: '第1章' }, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('审查完成');
        expect(result.content).toContain('衔接问题');
        expect(result.content).toContain('连贯性审查.md');
    });

    it('章节不存在时给出可执行的下一步（list_chapters）', async () => {
        const { port } = makePort({ reviewChapter: async () => ({ ok: false, error: 'chapter-not-found' }) });
        const { find } = makeTools(port);
        const result = await find('review_chapter').execute({ chapter: '第99章' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('未找到章节');
        expect(result.content).toContain('list_chapters');
    });

    it('报告缺失时提示检查模型配置，不静默成功', async () => {
        const { port } = makePort({ reviewChapter: async () => ({ ok: false, error: 'report-missing' }) });
        const { find } = makeTools(port);
        const result = await find('review_chapter').execute({ chapter: '第1章' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('报告');
        expect(result.content).toContain('模型配置');
    });
});

describe('定向修订', () => {
    it('通过时报告「正文已更新」', async () => {
        const { port } = makePort({
            reviseChapter: async () => ({ ok: true, passed: true, wrote: true, rounds: [5, 0] }),
        });
        const { find } = makeTools(port);
        const result = await find('revise_chapter').execute({ chapter: '第1章' }, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('复检通过');
        expect(result.content).toContain('正文已更新');
        expect(result.content).toContain('5 → 0');
    });

    it('守卫拦截时明确「正文未变更」——不能让模型以为改了', async () => {
        const { port } = makePort({
            reviseChapter: async () => ({ ok: true, passed: true, wrote: false, rounds: [0] }),
        });
        const { find } = makeTools(port);
        const result = await find('revise_chapter').execute({ chapter: '第1章' }, {} as never);
        expect(result.content).toContain('正文未变更');
    });

    it('复检未通过时标记待人工，并建议列给用户', async () => {
        const { port } = makePort({
            reviseChapter: async () => ({ ok: true, passed: false, wrote: true, rounds: [5, 3], pendingHuman: true }),
        });
        const { find } = makeTools(port);
        const result = await find('revise_chapter').execute({ chapter: '第1章' }, {} as never);
        expect(result.content).toContain('待人工');
        expect(result.content).toContain('未强行改坏原稿');
        expect(result.content).toContain('建议');
    });

    it('maxRounds 夹到 1..5，maxTasks 夹到 1..20', async () => {
        const received: Array<{ maxRounds?: number; maxTasks?: number }> = [];
        const { port } = makePort({
            reviseChapter: async (_p, _c, options) => {
                received.push(options ?? {});
                return { ok: true };
            },
        });
        const { find } = makeTools(port);
        await find('revise_chapter').execute({ chapter: '第1章', maxRounds: 99, maxTasks: 0 }, {} as never);
        expect(received[0].maxRounds).toBe(5);
        expect(received[0].maxTasks).toBe(1);
    });

    it('端口抛错时转成可读失败，不把异常打进 loop', async () => {
        const { port } = makePort({
            reviseChapter: async () => ({ ok: false, error: '找不到第1章的正文文件' }),
        });
        const { find } = makeTools(port);
        const result = await find('revise_chapter').execute({ chapter: '第1章' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('修订失败');
        expect(result.content).toContain('正文文件');
    });
});
