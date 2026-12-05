/**
 * note-migration-agent.test.ts — 笔记级迁移的 Agent 入口（2026-12-03）
 *
 * 覆盖口径 A 第 10 批：
 * - `scan_note_migration`（read）：覆盖 MIGRATE_ENTITY_LINKS /
 *   MIGRATE_NAMESPACE_TAGS / COMPLETE_PROPERTIES 的只读预览；
 * - `apply_note_migration`（write-setting）：执行上述迁移；
 * - `generate_project_bases`（write-setting）：生成 Bases 看板。
 *
 * 核心语义：**两段式**——scan 只读、apply 写入。
 * 这是从弹窗「扫描 → 确认框 → 执行」的模式翻译过来的，Agent 必须先看再写。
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
    it('三个工具都注册了', () => {
        const { port } = makePort({
            scanNoteMigration: async () => ({ kind: 'entityLinks', scanned: 0, changes: 0, samples: [] }),
            applyNoteMigration: async () => ({ ok: true, kind: 'entityLinks', written: 0 }),
            generateProjectBases: async () => ({ ok: true, files: [] }),
        });
        const { find } = makeTools(port);
        for (const name of ['scan_note_migration', 'apply_note_migration', 'generate_project_bases']) {
            expect(find(name)).toBeTruthy();
        }
    });

    it('scan 只读、apply 写入（两段式，不合并）', () => {
        const { port } = makePort({
            scanNoteMigration: async () => ({ kind: 'entityLinks', scanned: 0, changes: 0, samples: [] }),
            applyNoteMigration: async () => ({ ok: true, kind: 'entityLinks', written: 0 }),
        });
        const { find } = makeTools(port);
        expect(find('scan_note_migration').kind).toBe('read');
        expect(find('scan_note_migration').sideEffect).toBe('none');
        expect(find('apply_note_migration').kind).toBe('write-setting');
        expect(find('apply_note_migration').sideEffect).toBe('write');
    });

    it('apply 的说明要求先 scan 并确认', () => {
        const { port } = makePort({ applyNoteMigration: async () => ({ ok: true, kind: 'entityLinks', written: 0 }) });
        const { find } = makeTools(port);
        const desc = find('apply_note_migration').description;
        expect(desc).toContain('scan_note_migration');
        expect(desc).toContain('确认');
    });

    it('apply 说明明确「会修改 frontmatter」', () => {
        const { port } = makePort({ applyNoteMigration: async () => ({ ok: true, kind: 'entityLinks', written: 0 }) });
        const { find } = makeTools(port);
        expect(find('apply_note_migration').description).toContain('frontmatter');
    });
});

describe('scan_note_migration', () => {
    it('无待改动时明确「无需迁移」', async () => {
        const { port } = makePort({
            scanNoteMigration: async () => ({ kind: 'namespaceTags', scanned: 40, changes: 0, samples: [] }),
        });
        const { find } = makeTools(port);
        const result = await find('scan_note_migration').execute({ kind: 'namespaceTags' }, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('无需迁移');
        expect(result.content).toContain('40');
    });

    it('有待改动时给出数量与示例，并指路 apply', async () => {
        const { port } = makePort({
            scanNoteMigration: async () => ({
                kind: 'entityLinks',
                scanned: 20,
                changes: 5,
                samples: ['角色A·所属势力: 青云宗 → [[青云宗]]'],
            }),
        });
        const { find } = makeTools(port);
        const result = await find('scan_note_migration').execute({ kind: 'entityLinks' }, {} as never);
        expect(result.content).toContain('待改动 5 处');
        expect(result.content).toContain('青云宗');
        expect(result.content).toContain('apply_note_migration');
    });

    it('kind 非法直接拒绝', async () => {
        const { port } = makePort({
            scanNoteMigration: async () => ({ kind: 'x', scanned: 0, changes: 0, samples: [] }),
        });
        const { find } = makeTools(port);
        const result = await find('scan_note_migration').execute({ kind: 'whatever' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('entityLinks');
    });
});

describe('apply_note_migration', () => {
    it('无改动时不谎报写入', async () => {
        const { port } = makePort({
            applyNoteMigration: async () => ({ ok: true, kind: 'entityLinks', written: 0, applied: 0 }),
        });
        const { find } = makeTools(port);
        const result = await find('apply_note_migration').execute({ kind: 'entityLinks' }, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('未改动任何文件');
    });

    it('有改动时报告文件数与改动处数', async () => {
        const { port } = makePort({
            applyNoteMigration: async () => ({ ok: true, kind: 'namespaceTags', written: 12, applied: 18 }),
        });
        const { find } = makeTools(port);
        const result = await find('apply_note_migration').execute({ kind: 'namespaceTags' }, {} as never);
        expect(result.content).toContain('12 个文件');
        expect(result.content).toContain('18 处');
    });

    it('全部文件写入失败：不再谎报「无需迁移」，返回失败并指向权限/YAML', async () => {
        const { port } = makePort({
            applyNoteMigration: async () => ({ ok: true, kind: 'namespaceTags', written: 0, applied: 0, failed: 3 }),
        });
        const { find } = makeTools(port);
        const result = await find('apply_note_migration').execute({ kind: 'namespaceTags' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).not.toContain('无需迁移');
        expect(result.content).toContain('失败');
        expect(result.content).toContain('3');
    });

    it('部分文件写入失败：ok:false 并说明其余已生效', async () => {
        const { port } = makePort({
            applyNoteMigration: async () => ({ ok: true, kind: 'entityLinks', written: 1, applied: 3, failed: 2 }),
        });
        const { find } = makeTools(port);
        const result = await find('apply_note_migration').execute({ kind: 'entityLinks' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('部分完成');
        expect(result.content).toContain('2 个文件写入失败');
        expect(result.content).toContain('1 个文件');
    });

    it('失败时把原因给模型', async () => {
        const { port } = makePort({
            applyNoteMigration: async () => ({ ok: false, kind: 'completeProperties', written: 0, error: '磁盘只读' }),
        });
        const { find } = makeTools(port);
        const result = await find('apply_note_migration').execute({ kind: 'completeProperties' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('磁盘只读');
    });
});

describe('generate_project_bases', () => {
    it('成功时列出生成的文件', async () => {
        const { port } = makePort({
            generateProjectBases: async () => ({
                ok: true,
                files: ['长篇小说/书/.base/章节进度.base', '长篇小说/书/.base/人物状态.base'],
            }),
        });
        const { find } = makeTools(port);
        const result = await find('generate_project_bases').execute({}, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('2 个看板');
        expect(result.content).toContain('章节进度');
    });

    it('说明里明确「会覆盖已有看板」', () => {
        const { port } = makePort({ generateProjectBases: async () => ({ ok: true, files: [] }) });
        const { find } = makeTools(port);
        expect(find('generate_project_bases').description).toContain('覆盖');
    });
});
