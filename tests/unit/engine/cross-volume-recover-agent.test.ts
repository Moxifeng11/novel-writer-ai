/**
 * cross-volume-recover-agent.test.ts — 跨卷快照 / 结算恢复 / 维护动作（2026-12-03）
 *
 * 覆盖口径 A 第 12 批：
 * - `generate_cross_volume_snapshot`（write-setting）：聚合本卷状态写快照
 * - `recover_interrupted_settlement`（write-setting）：两段式，默认 dryRun
 * - `run_maintenance`（write-setting）：关系图同步 / 断言索引重建，默认 dryRun
 *
 * 共同语义：**默认不写**。这三个工具都能改数据，默认 dryRun=true，
 * 只有显式 dryRun=false 才执行——Agent 必须先给用户看预览。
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

describe('generate_cross_volume_snapshot', () => {
    it('注册且为 write-setting + write', () => {
        const { port } = makePort({ generateCrossVolumeSnapshot: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const tool = find('generate_cross_volume_snapshot');
        expect(tool.kind).toBe('write-setting');
        expect(tool.sideEffect).toBe('write');
    });

    it('成功时报告末章与聚合数量', async () => {
        const { port } = makePort({
            generateCrossVolumeSnapshot: async () => ({
                ok: true,
                path: '长篇小说/书/04-项目总控/第1卷_状态快照.md',
                lastChapter: 30,
                characterCount: 8,
                foreshadowCount: 5,
            }),
        });
        const { find } = makeTools(port);
        const result = await find('generate_cross_volume_snapshot').execute({ volume: '第1卷' }, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('第30章');
        expect(result.content).toContain('8 个人物');
        expect(result.content).toContain('5 条未揭示伏笔');
    });

    it('卷名无法解析时明确告警', async () => {
        const { port } = makePort({ generateCrossVolumeSnapshot: async () => ({ ok: false, error: 'invalid-volume' }) });
        const { find } = makeTools(port);
        const result = await find('generate_cross_volume_snapshot').execute({ volume: '最终卷' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('第1卷');
    });

    it('缺 volume 参数时拒绝', async () => {
        const { port } = makePort({ generateCrossVolumeSnapshot: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const result = await find('generate_cross_volume_snapshot').execute({}, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('volume');
    });
});

describe('recover_interrupted_settlement', () => {
    it('默认 dryRun（只预览）', async () => {
        const received: boolean[] = [];
        const { port } = makePort({
            recoverInterruptedSettlement: async (_p, _c, dryRun) => {
                received.push(dryRun);
                return { ok: true, rows: [{ chapterName: '第3章', entries: 12, reverted: 0, failed: 0 }] };
            },
        });
        const { find } = makeTools(port);
        const result = await find('recover_interrupted_settlement').execute({}, {} as never);
        expect(received[0]).toBe(true);
        expect(result.content).toContain('恢复预览');
        expect(result.content).toContain('待回滚 12 条');
        expect(result.content).toContain('dryRun=false');
    });

    it('显式 dryRun=false 才写，并报告回滚数', async () => {
        const { port } = makePort({
            recoverInterruptedSettlement: async () => ({
                ok: true,
                rows: [{ chapterName: '第3章', entries: 12, reverted: 12, failed: 0, cleaned: true }],
            }),
        });
        const { find } = makeTools(port);
        const result = await find('recover_interrupted_settlement').execute({ dryRun: false }, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('已回滚 12 条');
        expect(result.content).toContain('日志已清理');
    });

    it('有回滚失败时 ok=false 并提示手动处理', async () => {
        const { port } = makePort({
            recoverInterruptedSettlement: async () => ({
                ok: true,
                rows: [{ chapterName: '第3章', entries: 12, reverted: 10, failed: 2 }],
            }),
        });
        const { find } = makeTools(port);
        const result = await find('recover_interrupted_settlement').execute({ dryRun: false }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('回滚失败');
        expect(result.content).toContain('手动处理');
    });

    it('没有中断记录时明确「无需恢复」', async () => {
        const { port } = makePort({
            recoverInterruptedSettlement: async () => ({ ok: true, rows: [] }),
        });
        const { find } = makeTools(port);
        const result = await find('recover_interrupted_settlement').execute({}, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('无需恢复');
    });
});

describe('run_maintenance', () => {
    it('默认 dryRun=true', async () => {
        const received: boolean[] = [];
        const { port } = makePort({
            runMaintenance: async (_p, _a, dryRun) => {
                received.push(dryRun);
                return { ok: true, summary: '将派生 18 条边' };
            },
        });
        const { find } = makeTools(port);
        const result = await find('run_maintenance').execute({ action: 'sync' }, {} as never);
        expect(received[0]).toBe(true);
        expect(result.content).toContain('预览');
        expect(result.content).toContain('dryRun=false');
    });

    it('显式 dryRun=false 才执行', async () => {
        const { port } = makePort({
            runMaintenance: async () => ({ ok: true, summary: '已派生 18 条边' }),
        });
        const { find } = makeTools(port);
        const result = await find('run_maintenance').execute({ action: 'assertions', dryRun: false }, {} as never);
        expect(result.content).toContain('已执行');
    });

    it('action 非法拒绝', async () => {
        const { port } = makePort({ runMaintenance: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const result = await find('run_maintenance').execute({ action: 'rebuild' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('sync');
    });
});
