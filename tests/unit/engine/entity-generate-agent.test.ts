/**
 * entity-generate-agent.test.ts — 实体生成的 Agent 入口（2026-12-03）
 *
 * 覆盖口径 A 第 7 批：
 * - `generate_worldview`（write-setting）：生成并覆盖世界观总览；
 * - `generate_entities`（write-setting）：批量生成势力/地点/物品并落盘。
 *
 * 重点：
 * 1. 缺世界观时**明确拦住**并指路 generate_worldview（不能报「生成 0 个」糊弄）；
 * 2. 同名实体跳过（不覆盖）的语义要如实回报；
 * 3. 落盘失败项要列出来（不能只报总数）；
 * 4. 角色卡不在本工具内（有独立解析流程）——说明里必须写清。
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

const OK_SAVED = { created: 3, renamed: 0, skipped: 0, failed: 0, failures: [] };

describe('工具注册与分级', () => {
    it('两个工具都注册了', () => {
        const { port } = makePort({
            generateEntities: async () => ({ ok: true }),
            generateWorldview: async () => ({ ok: true }),
        });
        const { find } = makeTools(port);
        expect(find('generate_entities')).toBeTruthy();
        expect(find('generate_worldview')).toBeTruthy();
    });

    it('都是 write-setting + write（写数据但不升级 dangerous）', () => {
        const { port } = makePort({
            generateEntities: async () => ({ ok: true }),
            generateWorldview: async () => ({ ok: true }),
        });
        const { find } = makeTools(port);
        for (const name of ['generate_entities', 'generate_worldview']) {
            expect(find(name).kind).toBe('write-setting');
            expect(find(name).sideEffect).toBe('write');
        }
    });

    it('generate_entities 说明明确「角色卡不在本工具内」', () => {
        const { port } = makePort({ generateEntities: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        expect(find('generate_entities').description).toContain('角色卡');
    });

    it('generate_worldview 说明明确「会覆盖已有文件」', () => {
        const { port } = makePort({ generateWorldview: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        expect(find('generate_worldview').description).toContain('覆盖');
    });
});

describe('generate_entities', () => {
    it('缺世界观时拦住并指路 generate_worldview', async () => {
        const { port } = makePort({
            generateEntities: async () => ({ ok: false, error: 'no-worldview' }),
        });
        const { find } = makeTools(port);
        const result = await find('generate_entities').execute({ kind: 'factions' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('没有世界观');
        expect(result.content).toContain('generate_worldview');
    });

    it('AI 空结果时明确说明可能被策略拦截', async () => {
        const { port } = makePort({
            generateEntities: async () => ({ ok: false, error: 'empty-result' }),
        });
        const { find } = makeTools(port);
        const result = await find('generate_entities').execute({ kind: 'locations' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('内容策略');
    });

    it('成功时如实报 新建/跳过/失败 四项计数（跳过≠失败）', async () => {
        const { port } = makePort({
            generateEntities: async () => ({
                ok: true,
                generated: 5,
                saved: { created: 3, renamed: 1, skipped: 1, failed: 0, failures: [] },
            }),
        });
        const { find } = makeTools(port);
        const result = await find('generate_entities').execute({ kind: 'items' }, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('新建 3');
        expect(result.content).toContain('跳过（已存在）1');
        expect(result.content).toContain('失败 0');
    });

    it('有落盘失败时 ok=false 并列出失败项', async () => {
        const { port } = makePort({
            generateEntities: async () => ({
                ok: false,
                generated: 3,
                saved: {
                    created: 1, renamed: 0, skipped: 0, failed: 2,
                    failures: [{ name: '青云宗', error: '路径冲突' }, { name: '血刀门', error: '磁盘只读' }],
                },
            }),
        });
        const { find } = makeTools(port);
        const result = await find('generate_entities').execute({ kind: 'factions' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('青云宗');
        expect(result.content).toContain('路径冲突');
    });

    it('kind 非法时拒绝执行', async () => {
        const { port } = makePort({ generateEntities: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const result = await find('generate_entities').execute({ kind: 'characters' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('factions');
    });

    it('count 夹到 1..20', async () => {
        const received: Array<{ count?: number }> = [];
        const { port } = makePort({
            generateEntities: async (_p, _k, options) => {
                received.push({ count: options?.count });
                return { ok: true, generated: 1, saved: OK_SAVED };
            },
        });
        const { find } = makeTools(port);
        await find('generate_entities').execute({ kind: 'factions', count: 999 }, {} as never);
        expect(received[0].count).toBe(20);
    });
});

describe('generate_worldview', () => {
    it('成功时报字符数并提示下一步', async () => {
        const { port } = makePort({ generateWorldview: async () => ({ ok: true, chars: 5200 }) });
        const { find } = makeTools(port);
        const result = await find('generate_worldview').execute({ genre: '玄幻' }, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('5200');
        expect(result.content).toContain('generate_entities');
    });

    it('空结果时明确失败', async () => {
        const { port } = makePort({ generateWorldview: async () => ({ ok: false, error: 'empty-result' }) });
        const { find } = makeTools(port);
        const result = await find('generate_worldview').execute({}, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('未返回世界观内容');
    });
});
