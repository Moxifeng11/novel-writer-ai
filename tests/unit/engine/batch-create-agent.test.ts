/**
 * batch-create-agent.test.ts — 批量建章的 Agent 入口（2026-12-03）
 *
 * 背景：`BATCH_CREATE` 原本只开弹窗，逻辑埋在 Modal 私有方法里（含 Notice 进度条）。
 * 本批把它抽成 `engine/batch-create-service.ts`，UI 与 Agent 共用。
 *
 * 锁定：
 * 1. 工具注册且分级为 write-setting（写骨架文件，不是 dangerous）；
 * 2. 无分卷规划时明确失败并指路 PLAN_BOOK；
 * 3. 有失败/落盘异常时 ok=false 并把清单给模型；
 * 4. 全成功时 ok=true 且说明幂等（可重跑）。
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
    return { find };
}

describe('工具注册与分级', () => {
    it('batch_create_chapters 注册了', () => {
        const { port } = makePort({ batchCreateChapters: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        expect(find('batch_create_chapters')).toBeTruthy();
    });

    it('kind=write-setting、sideEffect=write（写骨架文件，不是 dangerous）', () => {
        const { port } = makePort({ batchCreateChapters: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const tool = find('batch_create_chapters');
        expect(tool.kind).toBe('write-setting');
        expect(tool.sideEffect).toBe('write');
    });

    it('说明里明确「不调 AI、只建骨架」与幂等', () => {
        const { port } = makePort({ batchCreateChapters: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const desc = find('batch_create_chapters').description;
        expect(desc).toContain('幂等');
        expect(desc).toContain('不调 AI');
    });
});

describe('失败路径', () => {
    it('无分卷规划时指路 PLAN_BOOK', async () => {
        const { port } = makePort({ batchCreateChapters: async () => ({ ok: false, error: 'no-volume-plan' }) });
        const { find } = makeTools(port);
        const result = await find('batch_create_chapters').execute({}, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('PLAN_BOOK');
    });

    it('项目不存在时指路 list_projects', async () => {
        const { port } = makePort({ batchCreateChapters: async () => ({ ok: false, error: 'project-not-found' }) });
        const { find } = makeTools(port);
        const result = await find('batch_create_chapters').execute({ project: '不存在' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('list_projects');
    });

    it('部分失败时 ok=false，并把失败清单给模型', async () => {
        const { port } = makePort({
            batchCreateChapters: async () => ({
                ok: true,
                volumes: 2,
                totalChapters: 20,
                createdChapters: 18,
                createdFiles: 160,
                failures: ['第1卷第5章：创建目录失败', '第2卷第9章：权限不足'],
                invalidFiles: [],
            }),
        });
        const { find } = makeTools(port);
        const result = await find('batch_create_chapters').execute({}, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('失败 2 章');
        expect(result.content).toContain('第1卷第5章');
        expect(result.content).toContain('重跑');
    });

    it('落盘异常时 ok=false 并列出异常项', async () => {
        const { port } = makePort({
            batchCreateChapters: async () => ({
                ok: true,
                volumes: 1,
                totalChapters: 10,
                createdChapters: 10,
                createdFiles: 90,
                failures: [],
                invalidFiles: ['第1卷第3章 正文 → x.md（不存在或为空）'],
            }),
        });
        const { find } = makeTools(port);
        const result = await find('batch_create_chapters').execute({}, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('落盘异常 1 项');
        expect(result.content).toContain('不存在或为空');
    });
});

describe('成功路径', () => {
    it('全成功时 ok=true 且报「落盘校验通过」', async () => {
        const { port } = makePort({
            batchCreateChapters: async () => ({
                ok: true,
                volumes: 3,
                totalChapters: 30,
                createdChapters: 30,
                createdFiles: 270,
                failures: [],
                invalidFiles: [],
            }),
        });
        const { find } = makeTools(port);
        const result = await find('batch_create_chapters').execute({}, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('3 卷 / 30/30 章');
        expect(result.content).toContain('落盘校验通过');
    });
});
