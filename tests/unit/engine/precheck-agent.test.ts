/**
 * precheck-agent.test.ts — 文面体检的 Agent 入口（2026-12-03）
 *
 * 背景：`TEXT_PRECHECK` 命令原本只开弹窗，Agent 无法直接拿到结果。
 * 按用户口径 A（只读功能应返回结构化结果而非开窗），本测试锁定：
 *
 * 1. 工具真的注册且是只读（不弹确认）；
 * 2. 无问题时给出明确「通过」结论；
 * 3. 有问题时给出总数 / 严重度 / 规则分布 / 前若干条；
 * 4. 项目不存在时明确失败，不静默返回空报告；
 * 5. 工具与服务共用同一入口（弹窗行为不变由既有测试保证）。
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../main', () => ({
    default: class NovelWriterPlugin {},
}));

import { createHostTools } from '../../../engine/agent/harness/host-tools';
import type { AgentContext, AgentPrecheckSummary, GuideAgentPort } from '../../../engine/agent/agent-types';
import type { HarnessMemoryState } from '../../../engine/agent/harness/harness-types';

const CTX: AgentContext = { projects: ['长篇小说/测试书'], activeProject: '长篇小说/测试书' };

function makePort(precheck: AgentPrecheckSummary | null, overrides: Partial<GuideAgentPort> = {}) {
    const calls: string[] = [];
    const port: GuideAgentPort = {
        createProject: async () => ({ created: false, projectId: '', fileCount: 0 }),
        openWizard: async () => true,
        openStorySettings: () => true,
        openFullWriter: () => true,
        openPreResearch: () => true,
        precheckManuscript: async (project) => {
            calls.push(`precheck:${project}`);
            return precheck;
        },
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

const CLEAN: AgentPrecheckSummary = {
    total: 0,
    bySeverity: { error: 0, warning: 0, info: 0 },
    byRule: { typo: 0, repeat: 0 },
    chaptersWithIssues: 0,
    chaptersScanned: 12,
    topIssues: [],
};

const DIRTY: AgentPrecheckSummary = {
    total: 5,
    bySeverity: { error: 3, warning: 2, info: 0 },
    byRule: { typo: 3, punctMix: 2 },
    chaptersWithIssues: 2,
    chaptersScanned: 12,
    topIssues: [
        { chapter: '第1章 风起', rule: 'typo', severity: 'error', message: '「的的」重复', line: 8 },
        { chapter: '第2章 云涌', rule: 'punctMix', severity: 'warning', message: '中英标点混用', line: 15 },
    ],
};

describe('工具注册与权限分级', () => {
    it('precheck_manuscript 真的注册进工具集', () => {
        const { port } = makePort(CLEAN);
        const { tools } = makeTools(port);
        expect(tools.map(t => t.name)).toContain('precheck_manuscript');
    });

    it('只读工具：kind=read 且 sideEffect=none（不弹确认）', () => {
        const { port } = makePort(CLEAN);
        const { find } = makeTools(port);
        const tool = find('precheck_manuscript');
        expect(tool.kind).toBe('read');
        expect(tool.sideEffect).toBe('none');
    });
});

describe('无问题', () => {
    it('给出明确「通过」结论并带扫描章数', async () => {
        const { port } = makePort(CLEAN);
        const { find } = makeTools(port);
        const result = await find('precheck_manuscript').execute({}, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('通过');
        expect(result.content).toContain('12');
    });
});

describe('有问题', () => {
    it('给出总数、严重度分布、规则分布与前若干条', async () => {
        const { port } = makePort(DIRTY);
        const { find } = makeTools(port);
        const result = await find('precheck_manuscript').execute({}, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('共 5 处');
        expect(result.content).toContain('error 3');
        expect(result.content).toContain('typo: 3');
        expect(result.content).toContain('第1章 风起');
        expect(result.content).toContain('第8行');
    });

    it('提示「完整列表在弹窗」，不假装自己给全了', async () => {
        const { port } = makePort(DIRTY);
        const { find } = makeTools(port);
        const result = await find('precheck_manuscript').execute({}, {} as never);
        expect(result.content).toContain('文面体检');
    });
});

describe('项目不存在', () => {
    it('明确失败并提示用 list_projects，不返回空报告冒充通过', async () => {
        const { port } = makePort(null);
        const { find } = makeTools(port);
        const result = await find('precheck_manuscript').execute({ project: '不存在的书' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('未找到项目');
        expect(result.content).toContain('list_projects');
    });
});

describe('项目参数传递', () => {
    it('显式 project 透传给端口（省略时传空串让端口回落当前项目）', async () => {
        const { port, calls } = makePort(CLEAN);
        const { find } = makeTools(port);
        await find('precheck_manuscript').execute({ project: '长篇小说/测试书' }, {} as never);
        expect(calls).toEqual(['precheck:长篇小说/测试书']);
    });
});
