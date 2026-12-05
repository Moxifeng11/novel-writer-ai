/**
 * quality-distill-agent.test.ts — 校验与蒸馏的 Agent 入口（2026-12-03）
 *
 * 覆盖口径 A 第 6 批：
 * - `check_chapter`（read）：B1 四项检查，只读；
 * - `scan_distill`（read）：扫描蒸馏候选；
 * - `run_distill_batch`（write-setting）：批量蒸馏，幂等。
 *
 * 重点：
 * 1. 权限分级（check/scan 只读；distill 写但仍按会话策略，不升级 dangerous）；
 * 2. 全部已完成时不重复跑 AI；
 * 3. 部分失败时把失败清单给模型；
 * 4. 校验未通过时给出可执行的下一步（revise_chapter）。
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
            checkChapter: async () => ({ ok: true }),
            scanDistill: async () => ({ total: 0, missing: 0, stale: 0, failed: 0, done: 0, pending: 0 }),
            runDistillBatch: async () => ({ ok: true }),
        });
        const { find } = makeTools(port);
        for (const name of ['check_chapter', 'scan_distill', 'run_distill_batch']) {
            expect(find(name)).toBeTruthy();
        }
    });

    it('check_chapter 与 scan_distill 是只读', () => {
        const { port } = makePort({
            checkChapter: async () => ({ ok: true }),
            scanDistill: async () => ({ total: 0, missing: 0, stale: 0, failed: 0, done: 0, pending: 0 }),
        });
        const { find } = makeTools(port);
        for (const name of ['check_chapter', 'scan_distill']) {
            expect(find(name).kind).toBe('read');
            expect(find(name).sideEffect).toBe('none');
        }
    });

    it('run_distill_batch 是 write + write-setting（写记忆，不升级 dangerous）', () => {
        const { port } = makePort({ runDistillBatch: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const tool = find('run_distill_batch');
        expect(tool.kind).toBe('write-setting');
        expect(tool.sideEffect).toBe('write');
    });
});

describe('校验', () => {
    it('通过时给「通过」结论', async () => {
        const { port } = makePort({
            checkChapter: async () => ({ ok: true, passed: true, counts: { error: 0, warning: 0, info: 0 } }),
        });
        const { find } = makeTools(port);
        const result = await find('check_chapter').execute({ chapter: '第1章' }, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('校验通过');
    });

    it('未通过时列出问题并指路 revise_chapter', async () => {
        const { port } = makePort({
            checkChapter: async () => ({
                ok: true,
                passed: false,
                counts: { error: 2, warning: 1, info: 0 },
                issues: [
                    { kind: 'timeline', severity: 'error', message: '时间线倒流', suggestion: '把场景挪到次日' },
                    { kind: 'character', severity: 'warning', message: '角色状态不一致' },
                ],
            }),
        });
        const { find } = makeTools(port);
        const result = await find('check_chapter').execute({ chapter: '第1章' }, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('校验未通过');
        expect(result.content).toContain('时间线倒流');
        expect(result.content).toContain('revise_chapter');
    });
});

describe('蒸馏扫描', () => {
    it('全部完成时明确「无需处理」', async () => {
        const { port } = makePort({
            scanDistill: async () => ({ total: 20, missing: 0, stale: 0, failed: 0, done: 20, pending: 0 }),
        });
        const { find } = makeTools(port);
        const result = await find('scan_distill').execute({}, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('无需处理');
    });

    it('有待处理时给出分项计数与下一步', async () => {
        const { port } = makePort({
            scanDistill: async () => ({ total: 20, missing: 5, stale: 3, failed: 1, done: 11, pending: 9 }),
        });
        const { find } = makeTools(port);
        const result = await find('scan_distill').execute({}, {} as never);
        expect(result.content).toContain('待处理 9 章');
        expect(result.content).toContain('缺失 5');
        expect(result.content).toContain('run_distill_batch');
    });
});

describe('批量蒸馏', () => {
    it('无待处理时不跑（避免无意义 AI 调用）', async () => {
        const { port } = makePort({
            runDistillBatch: async () => ({ ok: true, pending: 0, saved: 0, failed: 0 }),
        });
        const { find } = makeTools(port);
        const result = await find('run_distill_batch').execute({}, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('没有待蒸馏');
    });

    it('全成功时 ok=true', async () => {
        const { port } = makePort({
            runDistillBatch: async () => ({ ok: true, pending: 5, saved: 5, failed: 0, errors: [] }),
        });
        const { find } = makeTools(port);
        const result = await find('run_distill_batch').execute({}, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('成功 5');
    });

    it('有失败时 ok=false 并列出失败详情', async () => {
        const { port } = makePort({
            runDistillBatch: async () => ({
                ok: true, pending: 5, saved: 3, failed: 2,
                errors: ['第2章：模型返回空', '第4章：解析失败'],
            }),
        });
        const { find } = makeTools(port);
        const result = await find('run_distill_batch').execute({}, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('失败 2');
        expect(result.content).toContain('第2章');
    });

    it('writeback 模式标注已回写', async () => {
        const { port } = makePort({
            runDistillBatch: async () => ({ ok: true, pending: 2, saved: 2, failed: 0, writebackApplied: true }),
        });
        const { find } = makeTools(port);
        const result = await find('run_distill_batch').execute({}, {} as never);
        expect(result.content).toContain('回写权威数据');
    });

    it('writeback 回写失败时 ok=false 并列出失败章与原因（AR39）', async () => {
        const { port } = makePort({
            runDistillBatch: async () => ({
                ok: true, pending: 3, saved: 3, failed: 0, errors: [],
                writebackApplied: true, writebackAppliedCount: 1, writebackFailed: 2,
                writebackErrors: ['第2章: 摘要写入失败', '第3章: 人物卡写入失败'],
            }),
        });
        const { find } = makeTools(port);
        const result = await find('run_distill_batch').execute({}, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('回写权威数据未全部成功');
        expect(result.content).toContain('第2章: 摘要写入失败');
        expect(result.content).toContain('人物卡写入失败');
        expect(result.content).not.toContain('已按 writeback 模式回写权威数据。');
    });
});
