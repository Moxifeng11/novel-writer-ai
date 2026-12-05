/**
 * meta-backup-service-scan-failure.test.ts — 元文件备份扫描失败语义（AR34）
 *
 * 真实缺陷：`scanDir` 把 `adapter.list()` 的失败 catch 成「该目录没有文件」，
 * `backupMetaFiles` 只统计「逐文件复制」失败，因此某棵子树整体读不出来时
 * 仍返回 `ok: true`，UI/Agent 报「备份完成」——用户会以为拿到完整备份。
 *
 * 这里锁定：
 * - 子目录读取失败 → ok=false 且 scanFailures 列出目录；
 * - 顶层目录读取失败 → 不能误报为 meta-empty；
 * - 扫描成功路径行为不变（ok=true、copied 正确）。
 */
import { describe, expect, it } from 'vitest';
import type { App } from 'obsidian';
import { backupMetaFiles } from '../../../engine/meta-backup-service';

interface TreeNode {
    files: string[];
    folders: string[];
}

interface FakeAdapter {
    exists(p: string): Promise<boolean>;
    mkdir(p: string): Promise<void>;
    list(p: string): Promise<{ files: string[]; folders: string[] }>;
    read(p: string): Promise<string>;
    write(p: string, content: string): Promise<void>;
}

interface FakeVault {
    adapter: FakeAdapter;
    /** 已写入的目标路径 → 内容（验证复制落点，不依赖 Obsidian 索引） */
    writes: Map<string, string>;
}

function makeVault(
    tree: Record<string, TreeNode>,
    failDirs: string[] = [],
    failReads: string[] = [],
): FakeVault {
    const writes = new Map<string, string>();
    const adapter: FakeAdapter = {
        exists: async (p) => p in tree || Object.keys(tree).some(key => key.startsWith(`${p}/`)),
        mkdir: async () => { /* 目录树由 fake 固定，无需真实创建 */ },
        list: async (p) => {
            if (failDirs.includes(p)) throw new Error(`EPERM: cannot list ${p}`);
            const node = tree[p];
            if (!node) throw new Error(`ENOENT: ${p}`);
            return { files: node.files, folders: node.folders };
        },
        read: async (p) => {
            if (failReads.includes(p)) throw new Error(`EACCES: cannot read ${p}`);
            return `content-of:${p}`;
        },
        write: async (p, text) => { writes.set(p, text); },
    };
    return { adapter, writes };
}

function makeApp(vault: FakeVault): App {
    // 只提供 adapter：writeVaultText 会走「无索引能力」适配分支（adapter.write）
    return { vault: { adapter: vault.adapter } } as unknown as App;
}

describe('backupMetaFiles — 扫描失败不能被吞（AR34）', () => {
    it('子目录读取失败时 ok=false 并列出失败目录，已复制文件仍如实计数', async () => {
        const vault = makeVault(
            {
                '元文件': { files: ['元文件/人物库.md'], folders: ['元文件/项目A/元文件'] },
                '元文件/项目A/元文件': {
                    files: ['元文件/项目A/元文件/设定.md', '元文件/项目A/元文件/大纲.md'],
                    folders: [],
                },
            },
            ['元文件/项目A/元文件'],
        );
        const outcome = await backupMetaFiles({ app: makeApp(vault), now: new Date(2026, 11, 5, 10, 30) });

        expect(outcome.ok).toBe(false);
        expect(outcome.scanFailures).toContain('元文件/项目A/元文件');
        expect(outcome.copied).toBe(1);
        // 已复制的文件照常写进备份目录（扫描失败不应阻止能读到的部分）
        expect(vault.writes.has('元文件_备份_20261205_1030/人物库.md')).toBe(true);
    });

    it('顶层目录读取失败时明确报 scan-failed，而不是 meta-empty', async () => {
        const vault = makeVault({}, ['元文件']);
        const outcome = await backupMetaFiles({ app: makeApp(vault), now: new Date(2026, 11, 5, 10, 30) });

        expect(outcome.ok).toBe(false);
        expect(outcome.error).toBe('scan-failed');
        expect(outcome.error).not.toBe('meta-empty');
        expect(outcome.scanFailures).toContain('元文件');
    });

    it('深层子目录读取失败同样被记录（递归不漏）', async () => {
        const vault = makeVault(
            {
                '元文件': { files: [], folders: ['元文件/A'] },
                '元文件/A': { files: [], folders: ['元文件/A/B'] },
                '元文件/A/B': { files: ['元文件/A/B/c.md'], folders: [] },
            },
            ['元文件/A/B'],
        );
        const outcome = await backupMetaFiles({ app: makeApp(vault), now: new Date(2026, 11, 5, 10, 30) });

        expect(outcome.ok).toBe(false);
        expect(outcome.scanFailures).toContain('元文件/A/B');
    });

    it('全部扫描成功时 ok=true，scanFailures 为空且不出现 meta-empty/scan-failed', async () => {
        const vault = makeVault({
            '元文件': { files: ['元文件/人物库.md'], folders: ['元文件/项目A'] },
            '元文件/项目A': { files: ['元文件/项目A/设定.md'], folders: [] },
        });
        const outcome = await backupMetaFiles({ app: makeApp(vault), now: new Date(2026, 11, 5, 10, 30) });

        expect(outcome.ok).toBe(true);
        expect(outcome.error).toBeUndefined();
        expect(outcome.copied).toBe(2);
        expect(outcome.failed).toBe(0);
        expect(outcome.scanFailures ?? []).toHaveLength(0);
    });
});
