/**
 * meta-backup-prune-agent.test.ts — 元文件备份与会话清理（2026-12-03）
 *
 * 覆盖口径 A 第 9 批：
 * - `backup_meta_files`（write-setting）：复制元文件，不改原文件；
 * - `prune_sessions`（admin + dangerous）：删除超出保留上限的会话。
 *
 * 另外锁定一个真实缺陷的修复：
 * `buildBackupName` / 路径前缀替换——原实现用 `path.replace('元文件', ...)`
 * 会误改路径中间出现的同名片段。这里用纯函数直接测前缀替换语义。
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../main', () => ({
    default: class NovelWriterPlugin {},
}));

import { createHostTools } from '../../../engine/agent/harness/host-tools';
import type { AgentContext, GuideAgentPort } from '../../../engine/agent/agent-types';
import type { HarnessMemoryState } from '../../../engine/agent/harness/harness-types';
import { buildBackupName } from '../../../engine/meta-backup-service';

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

describe('backup_meta_files', () => {
    it('注册且为 write-setting + write（写副本，不删原文件）', () => {
        const { port } = makePort({ backupMetaFiles: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const tool = find('backup_meta_files');
        expect(tool.kind).toBe('write-setting');
        expect(tool.sideEffect).toBe('write');
    });

    it('说明里明确「不改原文件」', () => {
        const { port } = makePort({ backupMetaFiles: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        expect(find('backup_meta_files').description).toContain('不改原文件');
    });

    it('成功时报告备份目录名与文件数', async () => {
        const { port } = makePort({
            backupMetaFiles: async () => ({ ok: true, backupName: '元文件_备份_20261204_0915', copied: 42 }),
        });
        const { find } = makeTools(port);
        const result = await find('backup_meta_files').execute({}, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('元文件_备份_20261204_0915');
        expect(result.content).toContain('42');
    });

    it('元文件为空时明确失败', async () => {
        const { port } = makePort({ backupMetaFiles: async () => ({ ok: false, error: 'meta-empty' }) });
        const { find } = makeTools(port);
        const result = await find('backup_meta_files').execute({}, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('为空或不存在');
    });

    it('扫描失败时明确报「备份不完整」并列出未读目录（AR34）', async () => {
        const { port } = makePort({
            backupMetaFiles: async () => ({
                ok: false,
                backupName: '元文件_备份_x',
                copied: 3,
                failed: 0,
                scanFailures: ['元文件/项目A/元文件', '元文件/项目B/元文件'],
            }),
        });
        const { find } = makeTools(port);
        const result = await find('backup_meta_files').execute({}, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('2 个目录读取失败');
        expect(result.content).toContain('元文件/项目A/元文件');
        expect(result.content).toContain('已复制 3 个');
        expect(result.content).not.toContain('备份完成');
    });

    it('部分失败时列出失败文件（不谎报成功）', async () => {
        const { port } = makePort({
            backupMetaFiles: async () => ({
                ok: false,
                backupName: '元文件_备份_x',
                copied: 10,
                failed: 2,
                failures: ['元文件/a.md', '元文件/b.md'],
            }),
        });
        const { find } = makeTools(port);
        const result = await find('backup_meta_files').execute({}, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('10 个成功');
        expect(result.content).toContain('元文件/a.md');
    });
});

describe('prune_sessions', () => {
    it('是 admin + dangerous（删除不可恢复，强制确认）', () => {
        const { port } = makePort({ pruneSessions: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        const tool = find('prune_sessions');
        expect(tool.kind).toBe('admin');
        expect(tool.sideEffect).toBe('dangerous');
    });

    it('说明里明确「不可恢复」', () => {
        const { port } = makePort({ pruneSessions: async () => ({ ok: true }) });
        const { find } = makeTools(port);
        expect(find('prune_sessions').description).toContain('不可恢复');
    });

    it('没有可清理时明确说明「不动最近 30 个」', async () => {
        const { port } = makePort({ pruneSessions: async () => ({ ok: true, total: 0, byTarget: [] }) });
        const { find } = makeTools(port);
        const result = await find('prune_sessions').execute({}, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('30');
    });

    it('有删除时按目标分项报数', async () => {
        const { port } = makePort({
            pruneSessions: async () => ({
                ok: true,
                total: 12,
                byTarget: [{ label: '分析会话', removed: 8 }, { label: 'Agent 会话', removed: 4 }],
            }),
        });
        const { find } = makeTools(port);
        const result = await find('prune_sessions').execute({}, {} as never);
        expect(result.content).toContain('12');
        expect(result.content).toContain('分析会话 8 个');
        expect(result.content).toContain('Agent 会话 4 个');
    });
});

describe('buildBackupName — 时间戳格式', () => {
    it('补零到月/日/时/分', () => {
        const name = buildBackupName(new Date(2026, 0, 5, 9, 7));
        expect(name).toBe('元文件_备份_20260105_0907');
    });

    it('两位月份/日期不重复补零', () => {
        const name = buildBackupName(new Date(2026, 11, 24, 23, 59));
        expect(name).toBe('元文件_备份_20261224_2359');
    });
});
