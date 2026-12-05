/**
 * synopsis-maint-agent.test.ts — 简介生成与维护工具（2026-12-03）
 *
 * 覆盖口径 A 第 11 批：
 * - `generate_synopsis`（write-setting）：四版简介，不写文件
 * - `protect_meta_files`（admin + dangerous）：元文件只读保护
 * - `rebuild_unit_outline`（write-setting）：短篇/剧本派生大纲重建，支持 dryRun
 * - `migrate_ledger_and_knowledge`（write-setting）：台账迁移，默认 dryRun
 *
 * 重点：
 * 1. 简介工具必须明确「不写文件」，且建议用户挑选——不能自作主张覆盖；
 * 2. 台账迁移默认 dryRun=true（安全优先），要写必须显式 dryRun=false；
 * 3. 元文件保护在移动端/非文件系统 vault 要给明确原因，不能只说「失败」。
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

describe('generate_synopsis', () => {
    it('注册且说明含「不写文件」', () => {
        const { port } = makePort({ generateSynopsis: async () => ({ ok: true, variants: [] }) });
        const { find } = makeTools(port);
        expect(find('generate_synopsis').description).toContain('不写文件');
    });

    it('成功时列出每版风格与字数', async () => {
        const { port } = makePort({
            generateSynopsis: async () => ({
                ok: true,
                variants: [
                    { style: 'hook', title: '悬念式', text: '正文A', wordCount: 120 },
                    { style: 'conflict', title: '冲突式', text: '正文B', wordCount: 130 },
                    { style: 'emotion', title: '情绪式', text: '正文C', wordCount: 110 },
                    { style: 'summary', title: '概括式', text: '正文D', wordCount: 100 },
                ],
            }),
        });
        const { find } = makeTools(port);
        const result = await find('generate_synopsis').execute({}, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('4 版');
        expect(result.content).toContain('悬念式');
        expect(result.content).toContain('120');
        expect(result.content).toContain('write_file');
    });

    it('解析失败时明确说明格式不符', async () => {
        const { port } = makePort({ generateSynopsis: async () => ({ ok: false, error: 'parse-failed' }) });
        const { find } = makeTools(port);
        const result = await find('generate_synopsis').execute({}, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('无法解析');
    });

    it('length 非法直接拒绝', async () => {
        const { port } = makePort({ generateSynopsis: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const result = await find('generate_synopsis').execute({ length: 'huge' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('short');
    });
});

describe('protect_meta_files', () => {
    it('是 admin + dangerous', () => {
        const { port } = makePort({ protectMetaFiles: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const tool = find('protect_meta_files');
        expect(tool.kind).toBe('admin');
        expect(tool.sideEffect).toBe('dangerous');
    });

    it('移动端给明确原因', async () => {
        const { port } = makePort({ protectMetaFiles: async () => ({ ok: false, error: 'mobile-not-supported' }) });
        const { find } = makeTools(port);
        const result = await find('protect_meta_files').execute({}, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('移动端');
    });

    it('非文件系统 vault 给明确原因', async () => {
        const { port } = makePort({ protectMetaFiles: async () => ({ ok: false, error: 'not-desktop-fs' }) });
        const { find } = makeTools(port);
        const result = await find('protect_meta_files').execute({}, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('不是本地文件系统');
    });

    it('自动设置失败时给手动操作提示', async () => {
        const { port } = makePort({
            protectMetaFiles: async () => ({ ok: false, error: 'EACCES', manualHint: '右键属性 → 只读' }),
        });
        const { find } = makeTools(port);
        const result = await find('protect_meta_files').execute({}, {} as never);
        expect(result.content).toContain('右键属性');
    });
});

describe('rebuild_unit_outline', () => {
    it('dryRun 时标注「预览」', async () => {
        const { port } = makePort({
            rebuildUnitOutline: async () => ({ ok: true, summary: '将重建 12 节' }),
        });
        const { find } = makeTools(port);
        const result = await find('rebuild_unit_outline').execute({ mode: 'short', dryRun: true }, {} as never);
        expect(result.content).toContain('预览完成');
    });

    it('非 dryRun 时标注「重建」', async () => {
        const { port } = makePort({
            rebuildUnitOutline: async () => ({ ok: true, summary: '已重建 12 节' }),
        });
        const { find } = makeTools(port);
        const result = await find('rebuild_unit_outline').execute({ mode: 'script' }, {} as never);
        expect(result.content).toContain('重建完成');
    });

    it('读取/写入失败时列出失败项，不报重建完成（AR36）', async () => {
        const { port } = makePort({
            rebuildUnitOutline: async () => ({
                ok: false,
                summary: '单元 2 个',
                failures: [
                    { path: '短篇小说/测试/短篇创作/03-正文/第02节.md', reason: 'EBUSY: locked' },
                    { path: '短篇小说/测试/短篇创作/04-设定与大纲/分节大纲.md', reason: 'EACCES' },
                ],
            }),
        });
        const { find } = makeTools(port);
        const result = await find('rebuild_unit_outline').execute({ mode: 'short' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('2 项失败');
        expect(result.content).toContain('第02节.md');
        expect(result.content).toContain('EBUSY');
        expect(result.content).toContain('未完整生成');
        expect(result.content).not.toContain('重建完成');
    });

    it('无失败时仍报重建完成并带摘要（AR36 回归）', async () => {
        const { port } = makePort({
            rebuildUnitOutline: async () => ({ ok: true, summary: '已重建 12 节', failures: [] }),
        });
        const { find } = makeTools(port);
        const result = await find('rebuild_unit_outline').execute({ mode: 'script' }, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('重建完成');
        expect(result.content).toContain('已重建 12 节');
    });
    it('mode 非法拒绝', async () => {
        const { port } = makePort({ rebuildUnitOutline: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const result = await find('rebuild_unit_outline').execute({ mode: 'long' }, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('short');
    });
});

describe('migrate_ledger_and_knowledge', () => {
    it('默认 dryRun=true（安全优先）', async () => {
        const received: boolean[] = [];
        const { port } = makePort({
            migrateLedgerAndKnowledge: async (_p, dryRun) => {
                received.push(dryRun);
                return { ok: true, ledgerSummary: '预览 3 项', knowledgeSummary: '预览 5 项' };
            },
        });
        const { find } = makeTools(port);
        const result = await find('migrate_ledger_and_knowledge').execute({}, {} as never);
        expect(received[0]).toBe(true);
        expect(result.content).toContain('迁移预览');
        expect(result.content).toContain('dryRun=false');
    });

    it('显式 dryRun=false 才真正执行', async () => {
        const received: boolean[] = [];
        const { port } = makePort({
            migrateLedgerAndKnowledge: async (_p, dryRun) => {
                received.push(dryRun);
                return { ok: true, ledgerSummary: '迁移 3 项', knowledgeSummary: '迁移 5 项' };
            },
        });
        const { find } = makeTools(port);
        const result = await find('migrate_ledger_and_knowledge').execute({ dryRun: false }, {} as never);
        expect(received[0]).toBe(false);
        expect(result.content).toContain('迁移完成');
        expect(result.content).not.toContain('dryRun=false');
    });

    it('失败时给原因', async () => {
        const { port } = makePort({
            migrateLedgerAndKnowledge: async () => ({ ok: false, error: '账本格式不支持' }),
        });
        const { find } = makeTools(port);
        const result = await find('migrate_ledger_and_knowledge').execute({}, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('账本格式不支持');
    });

    it('部分失败/整批回滚时列出失败明细，不报迁移完成（AR26）', async () => {
        const { port } = makePort({
            migrateLedgerAndKnowledge: async () => ({
                ok: false,
                ledgerSummary: '计划迁移 3 项',
                knowledgeSummary: '计划迁移 5 项',
                ledgerCards: 0,
                knowledgeCards: 0,
                failures: [
                    { part: 'ledger', path: '长篇小说/测试书/01-台账/时间线看板.md', reason: 'Read failed: EBUSY' },
                    { part: 'knowledge', path: '长篇小说/测试书/02-设定/世界观总览.md', reason: 'YAML 解析失败' },
                ],
            }),
        });
        const { find } = makeTools(port);
        const result = await find('migrate_ledger_and_knowledge').execute({ dryRun: false }, {} as never);

        expect(result.ok).toBe(false);
        expect(result.content).toContain('2 项失败');
        expect(result.content).toContain('台账');
        expect(result.content).toContain('时间线看板.md');
        expect(result.content).toContain('Read failed: EBUSY');
        expect(result.content).toContain('知识库');
        expect(result.content).toContain('世界观总览.md');
        expect(result.content).toContain('未全部完成');
        // 旧实现会报「迁移完成」或「迁移失败：未知原因」，两者都不允许
        expect(result.content).not.toContain('迁移完成');
        expect(result.content).not.toContain('未知原因');
    });

    it('成功时报告实际写入卡片数，不把计划摘要当结果（AR26）', async () => {
        const { port } = makePort({
            migrateLedgerAndKnowledge: async () => ({
                ok: true,
                ledgerSummary: '迁移 3 项',
                knowledgeSummary: '迁移 5 项',
                ledgerCards: 2,
                knowledgeCards: 4,
                failures: [],
            }),
        });
        const { find } = makeTools(port);
        const result = await find('migrate_ledger_and_knowledge').execute({ dryRun: false }, {} as never);

        expect(result.ok).toBe(true);
        expect(result.content).toContain('迁移完成');
        expect(result.content).toContain('实际写入卡片：台账 2 张 / 知识库 4 张');
        expect(result.content).not.toContain('失败');
    });
});
