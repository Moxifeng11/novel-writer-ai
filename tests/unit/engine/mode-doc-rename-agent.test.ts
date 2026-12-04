/**
 * mode-doc-rename-agent.test.ts — 短篇/剧本文档与项目管理工具（2026-12-03）
 *
 * 覆盖口径 A 第 8 批：
 * - `generate_mode_doc`（write-setting）：覆盖 SHORT_STORY_CORE / SHORT_OUTLINE /
 *   SCRIPT_SCENE_BIBLE / SCRIPT_OUTLINE / SCRIPT_STORYBOARD 五条命令；
 * - `rename_project`（admin + dangerous）：移动整个项目目录；
 * - `import_example_project`（write-setting）：幂等导入示例。
 *
 * 重点锁定：
 * 1. 已有内容默认拒绝覆盖（already-exists）——防止 Agent 一生成就冲掉手写内容；
 * 2. 模式不匹配时拦住并说明实际模式（防写错目录）；
 * 3. 重命名是 dangerous（harness 会强制确认）；
 * 4. 示例导入的三态（新建 / 补齐 / 已完整）如实回报。
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../main', () => ({
    default: class NovelWriterPlugin {},
}));

import { createHostTools } from '../../../engine/agent/harness/host-tools';
import type { AgentContext, GuideAgentPort } from '../../../engine/agent/agent-types';
import type { HarnessMemoryState } from '../../../engine/agent/harness/harness-types';

const CTX: AgentContext = { projects: ['短篇小说/测试书'], activeProject: '短篇小说/测试书' };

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

describe('generate_mode_doc', () => {
    it('注册且为 write-setting + write', () => {
        const { port } = makePort({ generateModeDoc: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const tool = find('generate_mode_doc');
        expect(tool.kind).toBe('write-setting');
        expect(tool.sideEffect).toBe('write');
    });

    it('已有内容时拒绝覆盖并指路 patch_file', async () => {
        const { port } = makePort({
            generateModeDoc: async () => ({ ok: false, error: 'already-exists', path: '短篇小说/书/短篇创作/故事核.md' }),
        });
        const { find } = makeTools(port);
        const result = await find('generate_mode_doc').execute({ mode: 'short', kind: 'storyCore' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('拒绝覆盖');
        expect(result.content).toContain('patch_file');
    });

    it('模式不匹配时说明项目实际模式', async () => {
        const { port } = makePort({
            generateModeDoc: async () => ({ ok: false, error: 'mode-mismatch:script' }),
        });
        const { find } = makeTools(port);
        const result = await find('generate_mode_doc').execute({ mode: 'short', kind: 'storyCore' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('script');
    });

    it('kind/mode 组合不合法时说明适用模式', async () => {
        const { port } = makePort({
            generateModeDoc: async () => ({ ok: false, error: 'kind-mismatch:bible:script' }),
        });
        const { find } = makeTools(port);
        const result = await find('generate_mode_doc').execute({ mode: 'short', kind: 'bible' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('script');
    });

    it('成功时返回落盘路径与字符数', async () => {
        const { port } = makePort({
            generateModeDoc: async () => ({ ok: true, path: '短篇小说/书/短篇创作/分节大纲.md', chars: 3200 }),
        });
        const { find } = makeTools(port);
        const result = await find('generate_mode_doc').execute({ mode: 'short', kind: 'outline' }, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('3200');
        expect(result.content).toContain('分节大纲');
    });

    it('mode 非法值直接拒绝，不透传', async () => {
        const { port } = makePort({ generateModeDoc: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const result = await find('generate_mode_doc').execute({ mode: 'long', kind: 'storyCore' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('short / script');
    });

    it('kind 非法值直接拒绝', async () => {
        const { port } = makePort({ generateModeDoc: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const result = await find('generate_mode_doc').execute({ mode: 'short', kind: 'whatever' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('storyCore');
    });
});

describe('rename_project', () => {
    it('是 admin + dangerous（harness 强制确认）', () => {
        const { port } = makePort({ renameProject: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const tool = find('rename_project');
        expect(tool.kind).toBe('admin');
        expect(tool.sideEffect).toBe('dangerous');
    });

    it('说明里明确「高风险」与需要用户确认', () => {
        const { port } = makePort({ renameProject: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const desc = find('rename_project').description;
        expect(desc).toContain('高风险');
        expect(desc).toContain('确认');
    });

    it('成功时报告 newProject，状态不完整时告警', async () => {
        const { port } = makePort({
            renameProject: async () => ({
                ok: true,
                oldProject: '长篇小说/旧名',
                newProject: '长篇小说/新名',
                warnings: ['版本索引未迁移'],
                stateComplete: false,
            }),
        });
        const { find } = makeTools(port);
        const result = await find('rename_project').execute({ newName: '新名' }, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('新名');
        expect(result.content).toContain('迁移不完整');
        expect(result.content).toContain('版本索引未迁移');
    });

    it('失败时把原因给模型', async () => {
        const { port } = makePort({
            renameProject: async () => ({ ok: false, error: '项目名称不合法："../x"' }),
        });
        const { find } = makeTools(port);
        const result = await find('rename_project').execute({ newName: '../x' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('项目名称不合法');
    });

    it('缺 newName 时拒绝', async () => {
        const { port } = makePort({ renameProject: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const result = await find('rename_project').execute({}, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('newName');
    });
});

describe('import_example_project', () => {
    it('新建时说明项目名', async () => {
        const { port } = makePort({
            importExampleProject: async () => ({ ok: true, project: '示例项目', created: true, repaired: 0 }),
        });
        const { find } = makeTools(port);
        const result = await find('import_example_project').execute({}, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('已创建');
    });

    it('已存在但补齐了文件时如实说明「未覆盖」', async () => {
        const { port } = makePort({
            importExampleProject: async () => ({ ok: true, project: '示例项目', created: false, repaired: 3 }),
        });
        const { find } = makeTools(port);
        const result = await find('import_example_project').execute({}, {} as never);
        expect(result.content).toContain('补齐 3');
        expect(result.content).toContain('未覆盖');
    });

    it('已完整存在时不谎报改动', async () => {
        const { port } = makePort({
            importExampleProject: async () => ({ ok: true, project: '示例项目', created: false, repaired: 0 }),
        });
        const { find } = makeTools(port);
        const result = await find('import_example_project').execute({}, {} as never);
        expect(result.content).toContain('未做改动');
    });
});
