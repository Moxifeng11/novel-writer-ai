/**
 * agent-port-status.test.ts — B2 端口状态投影的正常路径与降级契约
 *
 * 背景：v5 B2 要求 `AgentPort.getProjectStatus` 用 `collectCreationFlowState`
 * 填充 `flow`，并在采集失败时省略该字段而不阻断基础进度（见 v5 计划 §七
 * 「collectCreationFlowState 读盘失败」）。
 * 第 89 轮补测（ZCode 派工）：短篇/剧本的模式推断与单元统计、`runCommand`
 * 的命令 id 校验与失败登记（未注册 → false 而非抛错）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveCreationFlow } from '../../../shared/creation-flow';
import type { AgentProjectStatus } from '@/engine/agent/agent-types';

const mocks = vi.hoisted(() => ({
    readProjectMeta: vi.fn(),
    resolveProjectChapters: vi.fn(),
    collectCreationFlowState: vi.fn(),
    listModeUnits: vi.fn(),
    registryHas: vi.fn(),
    executeCommandAsync: vi.fn(),
    recordFailed: vi.fn(),
    listCommands: vi.fn(),
}));

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

vi.mock('@/shared/paths', async importOriginal => ({
    ...(await importOriginal<typeof import('@/shared/paths')>()),
    readProjectMeta: mocks.readProjectMeta,
}));

vi.mock('@/ui/project-utils', async importOriginal => ({
    ...(await importOriginal<typeof import('@/ui/project-utils')>()),
    resolveProjectChapters: mocks.resolveProjectChapters,
}));

vi.mock('@/ui/full-writer/creation-flow-state', async importOriginal => ({
    ...(await importOriginal<typeof import('@/ui/full-writer/creation-flow-state')>()),
    collectCreationFlowState: mocks.collectCreationFlowState,
}));

vi.mock('@/shared/mode-content', async importOriginal => ({
    ...(await importOriginal<typeof import('@/shared/mode-content')>()),
    listModeUnits: mocks.listModeUnits,
}));

vi.mock('@/services/execution-ledger', () => ({
    getExecutionLedger: () => ({ recordFailed: mocks.recordFailed, getRecent: () => [] }),
}));

const { createAgentPort } = await import('@/ui/services/agent-port');

const PROJECT_META = ['## 创作模式', '长篇小说', ''].join('\n');
const SHORT_META = ['## 创作模式', '短篇小说', ''].join('\n');
const SCRIPT_META = ['## 创作模式', '短剧剧本', ''].join('\n');

const BASE_FACTS = {
    preResearchDone: false,
    docs: {},
    unitTotal: 0,
    unitTarget: 0,
    unitWritten: 0,
    nextUnitNumber: null,
    exportExists: false,
};

const FLOW_SNAPSHOT = resolveCreationFlow('long', '长篇小说/示例', {
    ...BASE_FACTS,
    wizardDone: true,
    unitTotal: 2,
    unitWritten: 1,
    unitSettled: 1,
    nextUnitNumber: 2,
});

function makePort(plugin: unknown = {}) {
    return createAgentPort({} as never, plugin as never);
}

function chapter(chapterName: string, written: boolean) {
    return {
        chapter: chapterName,
        volume: '',
        title: chapterName,
        status: written ? 'written' : 'planned',
        file: null,
        hasBody: written,
        written,
        size: written ? 2000 : 0,
    };
}

describe('AgentPort.getProjectStatus — 阶段投影 flow 降级契约', () => {
    beforeEach(() => {
        mocks.readProjectMeta.mockReset().mockResolvedValue(PROJECT_META);
        mocks.resolveProjectChapters.mockReset().mockResolvedValue([
            chapter('第1章', true),
            chapter('第2章', false),
        ]);
        mocks.collectCreationFlowState.mockReset();
        mocks.listModeUnits.mockReset();
        mocks.registryHas.mockReset();
        mocks.executeCommandAsync.mockReset();
        mocks.recordFailed.mockReset();
    });

    it('采集成功时返回完整 flow 快照', async () => {
        mocks.collectCreationFlowState.mockResolvedValue({
            mode: 'long',
            facts: {},
            snapshot: FLOW_SNAPSHOT,
        });

        const status = await makePort().getProjectStatus!('长篇小说/示例');

        expect(status).not.toBeNull();
        const typed = status as AgentProjectStatus;
        expect(typed.mode).toBe('long');
        expect(typed.flow).toEqual(FLOW_SNAPSHOT);
        expect(typed.totalChapters).toBe(2);
        expect(typed.writtenChapters).toBe(1);
        // P2-4：刚算好的章节要传给流程采集，避免内部再跑全库遍历
        expect(mocks.collectCreationFlowState).toHaveBeenCalledWith(
            expect.anything(),
            '长篇小说/示例',
            expect.objectContaining({ mode: 'long', longChapters: expect.any(Array) }),
        );
    });

    it('采集抛错时省略 flow，但章节统计仍可用（不阻断旧行为）', async () => {
        mocks.collectCreationFlowState.mockRejectedValue(new Error('read failed'));

        const status = await makePort().getProjectStatus!('长篇小说/示例');

        expect(status).not.toBeNull();
        const typed = status as AgentProjectStatus;
        expect(typed.flow).toBeUndefined();
        expect(typed.mode).toBe('long');
        expect(typed.totalChapters).toBe(2);
        expect(typed.writtenChapters).toBe(1);
    });

    it('项目元信息读取失败时整体返回 null（外层兜底不变）', async () => {
        mocks.readProjectMeta.mockRejectedValue(new Error('meta missing'));

        const status = await makePort().getProjectStatus!('长篇小说/示例');

        expect(status).toBeNull();
        expect(mocks.collectCreationFlowState).not.toHaveBeenCalled();
    });
});

describe('AgentPort.getProjectStatus — 短篇/剧本模式推断', () => {
    beforeEach(() => {
        mocks.readProjectMeta.mockReset();
        mocks.resolveProjectChapters.mockReset();
        mocks.collectCreationFlowState.mockReset();
        mocks.listModeUnits.mockReset();
    });

    it.each([
        { mode: 'short' as const, meta: SHORT_META, unitLabel: '节' },
        { mode: 'script' as const, meta: SCRIPT_META, unitLabel: '集' },
    ])('$mode 模式：按$unitLabel统计单元并把 mode 透传给阶段采集', async ({ mode, meta, unitLabel }) => {
        mocks.readProjectMeta.mockResolvedValue(meta);
        mocks.resolveProjectChapters.mockResolvedValue([
            { chapter: `第1${unitLabel}`, volume: '', title: '开篇', status: 'written', file: null, hasBody: true, written: true, size: 2400 },
            { chapter: `第2${unitLabel}`, volume: '', title: '反转', status: 'planned', file: null, hasBody: false, written: false, size: 0 },
        ]);
        mocks.collectCreationFlowState.mockResolvedValue({
            mode,
            facts: {},
            snapshot: resolveCreationFlow(mode, `${mode}/示例`, BASE_FACTS),
        });

        const status = await makePort().getProjectStatus!('示例/项目') as AgentProjectStatus;

        expect(mocks.resolveProjectChapters).toHaveBeenCalledWith({}, '示例/项目');
        expect(mocks.listModeUnits).not.toHaveBeenCalled();
        expect(mocks.collectCreationFlowState).toHaveBeenCalledWith({}, '示例/项目', { mode });
        expect(status.mode).toBe(mode);
        expect(status.totalChapters).toBe(2);
        expect(status.writtenChapters).toBe(1);
        expect(status.nextChapterToWrite).toBe(`第2${unitLabel}`);
        expect(status.flow).toBeDefined();
    });
});

describe('AgentPort.runCommand — 命令 id 校验与失败登记', () => {
    function runPlugin() {
        return {
            getActiveProject: () => '短篇小说/示例',
            registry: { has: mocks.registryHas },
            executeCommandAsync: mocks.executeCommandAsync,
        };
    }

    beforeEach(() => {
        mocks.registryHas.mockReset();
        mocks.executeCommandAsync.mockReset();
        mocks.recordFailed.mockReset();
    });

    it('未注册的命令 id 返回 false，不进入执行且登记失败', async () => {
        mocks.registryHas.mockReturnValue(false);

        const ok = await makePort(runPlugin()).runCommand!('novel-writer:typo');

        expect(ok).toBe(false);
        expect(mocks.executeCommandAsync).not.toHaveBeenCalled();
        expect(mocks.recordFailed).toHaveBeenCalledTimes(1);
        expect(mocks.recordFailed).toHaveBeenCalledWith(expect.objectContaining({
            commandId: 'novel-writer:typo',
            source: 'agent',
            failure: expect.stringContaining('未在插件注册表'),
        }));
    });

    it('已注册且执行成功时返回 true，不登记失败', async () => {
        mocks.registryHas.mockReturnValue(true);
        mocks.executeCommandAsync.mockResolvedValue(true);

        const ok = await makePort(runPlugin()).runCommand!('novel-writer:write-next');

        expect(ok).toBe(true);
        // S3-7：第二个参数是目标项目（活动项目）
        expect(mocks.executeCommandAsync).toHaveBeenCalledWith('novel-writer:write-next', '短篇小说/示例');
        expect(mocks.recordFailed).not.toHaveBeenCalled();
    });

    it('已注册但执行返回 false 时登记「命令执行抛错」', async () => {
        mocks.registryHas.mockReturnValue(true);
        mocks.executeCommandAsync.mockResolvedValue(false);

        const ok = await makePort(runPlugin()).runCommand!('novel-writer:write-next');

        expect(ok).toBe(false);
        expect(mocks.recordFailed).toHaveBeenCalledTimes(1);
        expect(mocks.recordFailed).toHaveBeenCalledWith(expect.objectContaining({
            commandId: 'novel-writer:write-next',
            failure: expect.stringContaining('命令执行抛错'),
        }));
    });

    it('执行抛错时吞掉异常、返回 false 并记录错误信息', async () => {
        mocks.registryHas.mockReturnValue(true);
        mocks.executeCommandAsync.mockRejectedValue(new Error('boom'));

        const ok = await makePort(runPlugin()).runCommand!('novel-writer:write-next');

        expect(ok).toBe(false);
        expect(mocks.recordFailed).toHaveBeenCalledTimes(1);
        expect(mocks.recordFailed).toHaveBeenCalledWith(expect.objectContaining({
            commandId: 'novel-writer:write-next',
            failure: 'boom',
        }));
    });
});

describe('AgentPort.listCommands — 可发现集合与可执行集合一致', () => {
    function listPort() {
        return createAgentPort(
            { commands: { listCommands: mocks.listCommands } } as never,
            { registry: { has: mocks.registryHas } } as never,
        );
    }

    beforeEach(() => {
        mocks.listCommands.mockReset();
        mocks.registryHas.mockReset();
    });

    it('只列出插件注册表可执行的命令：含无前缀 id，排除不可执行命令与第三方命令', () => {
        mocks.listCommands.mockReturnValue([
            { id: 'novel-writer-write-chapter', name: '小说工坊: 写章节' },
            { id: 'switch-provider', name: '快速切换 AI 提供商' },
            { id: 'novel-writer-rename-project', name: '小说工坊: 重命名当前项目' },
            { id: 'other-plugin:command', name: '其他插件的命令' },
        ]);
        mocks.registryHas.mockImplementation(
            (id: string) => id === 'novel-writer-write-chapter' || id === 'switch-provider',
        );

        expect(listPort().listCommands!()).toEqual([
            { id: 'novel-writer-write-chapter', name: '写章节', group: '写作' },
            { id: 'switch-provider', name: '快速切换 AI 提供商', group: '工具' },
        ]);
        expect(mocks.registryHas).toHaveBeenCalledWith('other-plugin:command');
    });

    it('命令列表读取抛错时返回空数组，不阻断 Agent', () => {
        mocks.listCommands.mockImplementation(() => {
            throw new Error('boom');
        });

        expect(listPort().listCommands!()).toEqual([]);
    });
});

describe('AgentPort.migrateLedgerAndKnowledge — 迁移失败明细透传（AR26）', () => {
    function migrationPlugin(
        ledger: Record<string, unknown>,
        knowledge: Record<string, unknown>,
    ) {
        return {
            getActiveProject: () => '长篇小说/测试书',
            migrateLedger: async () => ledger,
            migrateKnowledge: async () => knowledge,
        };
    }

    it('两部分都成功时 ok=true，并回报实际写入卡片数', async () => {
        const port = makePort(migrationPlugin(
            { dryRun: false, summary: '台账 1 条', cards: ['a'], backups: [], failures: [] },
            { dryRun: false, summary: '知识 2 条', cards: ['b', 'c'], backups: [], failures: [] },
        ));

        const result = await port.migrateLedgerAndKnowledge!('', false);

        expect(result.ok).toBe(true);
        expect(result.failures).toEqual([]);
        expect(result.ledgerCards).toBe(1);
        expect(result.knowledgeCards).toBe(2);
        expect(result.ledgerSummary).toBe('台账 1 条');
        expect(result.knowledgeSummary).toBe('知识 2 条');
    });

    it('任一服务返回 failures 时 ok=false，并按来源标注失败明细', async () => {
        const port = makePort(migrationPlugin(
            {
                dryRun: false, summary: '台账 1 条', cards: ['a'], backups: [],
                failures: [{ path: '台账/时间线看板.md', reason: '写入失败' }],
            },
            {
                dryRun: false, summary: '知识 2 条', cards: [], backups: [],
                failures: [{ path: '(事务)', reason: '批量写入回滚' }],
            },
        ));

        const result = await port.migrateLedgerAndKnowledge!('', false);

        expect(result.ok).toBe(false);
        expect(result.failures).toEqual([
            { part: 'ledger', path: '台账/时间线看板.md', reason: '写入失败' },
            { part: 'knowledge', path: '(事务)', reason: '批量写入回滚' },
        ]);
        // 只有实际写成的部分计入，不能被计划摘要掩盖
        expect(result.ledgerCards).toBe(1);
        expect(result.knowledgeCards).toBe(0);
    });
});

describe('AgentPort.rebuildUnitOutline — 失败明细透传（AR36）', () => {
    const derived = {
        dryRun: false,
        units: 2,
        scenes: 0,
        derivedPath: '短篇小说/测试/短篇创作/04-设定与大纲/分节大纲.md',
        backups: [],
        summary: '单元 2 个',
        failures: [{ path: '短篇小说/测试/短篇创作/03-正文/第02节.md', reason: 'EBUSY: locked' }],
    };
    it('服务 failures 原样透传，ok=false', async () => {
        const port = makePort({
            getActiveProject: () => '短篇小说/测试',
            generateUnitDerivedViews: async () => derived,
        });
        const result = await port.rebuildUnitOutline!('', 'short', false);
        expect(result.ok).toBe(false);
        expect(result.failures).toEqual(derived.failures);
        expect(result.summary).toContain('单元 2 个');
    });
    it('无失败时 ok=true 且 failures 为空数组', async () => {
        const port = makePort({
            getActiveProject: () => '短篇小说/测试',
            generateUnitDerivedViews: async () => ({ ...derived, failures: [] }),
        });
        const result = await port.rebuildUnitOutline!('', 'short', false);
        expect(result.ok).toBe(true);
        expect(result.failures).toEqual([]);
    });
});