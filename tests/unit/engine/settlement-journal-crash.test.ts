/**
 * settlement-journal-crash.test.ts — 结算崩溃注入（日志已写 / 目标半写 / 回滚中断）
 *
 * 结算的恢复链是「先落日志，再写目标」：
 * 1. 日志已写、目标未写 → 恢复应把目标写回原值（幂等），日志清理；
 * 2. 目标写到一半崩溃 → 恢复应补齐其余目标，已回滚的条目不重复破坏；
 * 3. 回滚过程中崩溃 → 日志仍为全量条目，下次恢复必须可重入；
 * 4. 日志持久化失败 → ensureDurable 必须阻止目标写入（写前屏障）。
 *
 * 这里直接驱动 SettlementEngine.recoverInterruptedSettlement 与 SettlementJournal，
 * 用可控失败的 fs 端口模拟进程在任意时点被杀死。
 */
import { describe, expect, it } from 'vitest';
import { App, TFile, TFolder, Vault } from 'obsidian';
import { SettlementEngine } from '@/engine/settlement-engine';
import {
    SettlementJournal,
    type JournalEntry,
} from '@/engine/settlement/settlement-journal';
import type { FileSystemPort, FrontmatterPort, VaultMetaPort } from '@/shared/file-system-port';

const PROJECT = '长篇小说/崩溃注入';
const TX_DIR = `${PROJECT}/04-项目总控/事务`;
const CHAR_PATH = `${PROJECT}/02-人物/甲.md`;
const FM_PATH = `${PROJECT}/02-人物/乙.md`;
const LEDGER_PATH = `${PROJECT}/04-项目总控/伏笔库.md`;
const CREATED_PATH = `${PROJECT}/02-人物/新角色.md`;

interface MockVault extends Vault {
    _seedFile(path: string, content: string): void;
    readByPath(path: string): Promise<string>;
    write(path: string, content: string): Promise<void>;
    exists(path: string): boolean;
}

const parseFields = (raw: string): Record<string, string> => {
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!match) return {};
    const fields: Record<string, string> = {};
    for (const line of match[1].split(/\r?\n/)) {
        const idx = line.indexOf(':');
        if (idx > 0) fields[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
    return fields;
};

const serializeFields = (raw: string, fields: Record<string, unknown>): string => {
    let next = raw;
    for (const [key, value] of Object.entries(fields)) {
        const line = `${key}: ${value == null ? '' : String(value)}`;
        if (new RegExp(`^${key}:`, 'm').test(next)) next = next.replace(new RegExp(`^${key}:.*$`, 'm'), line);
        else next = next.replace(/^---\n/, `---\n${line}\n`);
    }
    return next;
};

const makeHarness = (seed: Record<string, string>) => {
    const vault = new Vault() as MockVault;
    for (const [path, content] of Object.entries(seed)) vault._seedFile(path, content);
    const app = new App();
    app.vault = vault;
    const state = { failWrites: null as RegExp | null, failFrontmatter: null as RegExp | null };

    const fs: FileSystemPort = {
        read: async (path: string) => vault.readByPath(path),
        write: async (path: string, content: string) => {
            if (state.failWrites?.test(path)) throw new Error(`模拟写入失败: ${path}`);
            await vault.write(path, content);
        },
        exists: async (path: string) => vault.exists(path),
        getFile: async () => null,
        getFolder: async () => null,
        listFiles: async () => [],
        listFolders: async () => [],
        mkdir: async () => undefined,
        delete: async (path: string) => { await vault.adapter.remove(path); },
        listAll: async () => [],
        rename: async (from: string, to: string) => {
            await vault.write(to, await vault.readByPath(from));
            await vault.adapter.remove(from);
        },
    };

    const frontmatter: FrontmatterPort = {
        processFrontmatter: async (file: TFile, updater: (fm: Record<string, unknown>) => void) => {
            if (state.failFrontmatter?.test(file.path)) throw new Error(`模拟 frontmatter 写入失败: ${file.path}`);
            const raw = await vault.readByPath(file.path);
            const fields: Record<string, unknown> = { ...parseFields(raw) };
            updater(fields);
            await vault.write(file.path, serializeFields(raw, fields));
        },
    };

    const vaultMeta: VaultMetaPort = {
        getFiles: () => [],
        getFolders: () => [],
        getAbstractFileByPath: (path: string) => vault.getAbstractFileByPath(path) as TFile | TFolder | null,
    };

    const engine = new SettlementEngine(app as never, {
        fs,
        frontmatter,
        vaultMeta,
        notifier: { showNotice: () => undefined } as never,
    });

    return { engine, vault, state };
};

const seedJournal = (vault: MockVault, chapterName: string, entries: JournalEntry[]): string => {
    const path = `${TX_DIR}/结算回滚-${chapterName}.json`;
    vault._seedFile(path, JSON.stringify({ version: 1, chapterName, startedAt: 1_700_000_000_000, entries }, null, 2));
    return path;
};

const seedBase = (): Record<string, string> => ({
    [CHAR_PATH]: '# 甲\n\n状态：健康\n',
    [FM_PATH]: '---\n当前状态: 健康\n---\n# 乙\n',
    [LEDGER_PATH]: '# 伏笔库\n\n- 旧线索\n',
});

const entries = (): JournalEntry[] => [
    { kind: 'whole-file-before', path: CHAR_PATH, before: '# 甲\n\n状态：健康\n' },
    { kind: 'frontmatter-field', path: FM_PATH, field: '当前状态', before: '健康' },
    { kind: 'append-marker', path: LEDGER_PATH, marker: '第3章：新增线索' },
    { kind: 'created-file', path: CREATED_PATH },
];

describe('崩溃点 1：日志已写，目标尚未写入', () => {
    it('恢复是幂等的：目标原值不变，残留日志清理', async () => {
        const h = makeHarness(seedBase());
        const journalPath = seedJournal(h.vault, '第1章', entries());

        const result = await h.engine.recoverInterruptedSettlement(PROJECT);

        expect(result.chapters[0]).toMatchObject({ reverted: 4, failed: 0, cleared: true });
        expect(await h.vault.readByPath(CHAR_PATH)).toBe('# 甲\n\n状态：健康\n');
        expect(await h.vault.readByPath(LEDGER_PATH)).toBe('# 伏笔库\n\n- 旧线索\n');
        expect(h.vault.exists(CREATED_PATH)).toBe(false);
        expect(h.vault.exists(journalPath)).toBe(false);
    });
});

describe('崩溃点 2：目标写到一半，进程被杀', () => {
    it('补齐半写目标：整文件/frontmatter/追加/新建文件全部回到崩溃前', async () => {
        const h = makeHarness(seedBase());
        // 模拟结算已写出的半套状态
        await h.vault.write(CHAR_PATH, '# 甲\n\n状态：走火入魔\n');
        await h.vault.write(FM_PATH, '---\n当前状态: 走火入魔\n---\n# 乙\n');
        await h.vault.write(LEDGER_PATH, '# 伏笔库\n\n- 旧线索\n第3章：新增线索\n');
        await h.vault.write(CREATED_PATH, '---\n名称: 新角色\n---\n');
        const journalPath = seedJournal(h.vault, '第1章', entries());

        const result = await h.engine.recoverInterruptedSettlement(PROJECT);

        expect(result.chapters[0]).toMatchObject({ reverted: 4, failed: 0, cleared: true });
        expect(await h.vault.readByPath(CHAR_PATH)).toBe('# 甲\n\n状态：健康\n');
        expect(await h.vault.readByPath(FM_PATH)).toContain('当前状态: 健康');
        expect(await h.vault.readByPath(LEDGER_PATH)).toBe('# 伏笔库\n\n- 旧线索\n');
        expect(h.vault.exists(CREATED_PATH)).toBe(false);
        expect(h.vault.exists(journalPath)).toBe(false);
    });

    it('半写目标是追加片段时只删本次标记，不误伤其它内容', async () => {
        const h = makeHarness(seedBase());
        await h.vault.write(
            LEDGER_PATH,
            '# 伏笔库\n\n- 旧线索\n第3章：新增线索\n- 结算期间人工补充\n',
        );
        seedJournal(h.vault, '第1章', entries());

        await h.engine.recoverInterruptedSettlement(PROJECT);

        const content = await h.vault.readByPath(LEDGER_PATH);
        expect(content).not.toContain('第3章：新增线索');
        expect(content).toContain('- 旧线索');
        expect(content).toContain('- 结算期间人工补充');
    });
});

describe('崩溃点 3：回滚进行到一半，进程被杀', () => {
    it('已回滚的条目再次执行不破坏数据，未回滚条目被补齐，日志最终清理', async () => {
        const h = makeHarness(seedBase());
        // 状态：甲已恢复、乙仍是脏值、伏笔库已追加、新文件已删
        await h.vault.write(CHAR_PATH, '# 甲\n\n状态：健康\n');
        await h.vault.write(FM_PATH, '---\n当前状态: 走火入魔\n---\n# 乙\n');
        await h.vault.write(LEDGER_PATH, '# 伏笔库\n\n- 旧线索\n第3章：新增线索\n');
        await h.vault.adapter.remove(CREATED_PATH);
        const journalPath = seedJournal(h.vault, '第1章', entries());

        const first = await h.engine.recoverInterruptedSettlement(PROJECT);
        expect(first.chapters[0]).toMatchObject({ reverted: 4, failed: 0, cleared: true });

        const second = await h.engine.recoverInterruptedSettlement(PROJECT);
        expect(second.chapters).toEqual([]);
        expect(await h.vault.readByPath(CHAR_PATH)).toBe('# 甲\n\n状态：健康\n');
        expect(await h.vault.readByPath(FM_PATH)).toContain('当前状态: 健康');
        expect(h.vault.exists(journalPath)).toBe(false);
    });

    it('回滚中再次崩溃：日志保留全量条目，下一次恢复仍能完成', async () => {
        const h = makeHarness(seedBase());
        h.state.failFrontmatter = /乙\.md$/;
        await h.vault.write(CHAR_PATH, '# 甲\n\n状态：走火入魔\n');
        const journalPath = seedJournal(h.vault, '第1章', entries());

        const crashed = await h.engine.recoverInterruptedSettlement(PROJECT);
        expect(crashed.chapters[0].failed).toBe(1);
        expect(crashed.chapters[0].cleared).toBe(false);
        expect(h.vault.exists(journalPath)).toBe(true);

        // 故障修复后重试：之前已恢复的条目（甲/伏笔/新文件）必须幂等
        h.state.failFrontmatter = null;
        const retry = await h.engine.recoverInterruptedSettlement(PROJECT);
        expect(retry.chapters[0]).toMatchObject({ failed: 0, cleared: true });
        expect(await h.vault.readByPath(CHAR_PATH)).toBe('# 甲\n\n状态：健康\n');
        expect(await h.vault.readByPath(FM_PATH)).toContain('当前状态: 健康');
        expect(h.vault.exists(journalPath)).toBe(false);
    });
});

describe('写前屏障：日志未持久化时禁止目标写入', () => {
    it('ensureDurable 失败 → 目标写入不执行（宁可不结算，不留半套数据）', async () => {
        const journal = new SettlementJournal();
        journal.setChangeSink(async () => { throw new Error('disk full'); });
        journal.recordWholeFile(CHAR_PATH, '# 甲\n\n状态：健康\n');

        const writes: string[] = [];
        const writeTargets = async (): Promise<void> => {
            await journal.ensureDurable();
            writes.push(CHAR_PATH);
        };

        await expect(writeTargets()).rejects.toThrow('disk full');
        expect(writes).toEqual([]);
        expect(journal.size).toBe(1);
        expect(journal.persistenceFailed).toBe(true);
    });

    it('日志先落盘再写目标：sink 完成顺序可观测', async () => {
        const order: string[] = [];
        const journal = new SettlementJournal();
        journal.setChangeSink(async () => { order.push('journal'); });
        journal.recordCreatedFile(CREATED_PATH);
        await journal.ensureDurable();
        order.push('target');
        expect(order).toEqual(['journal', 'target']);
    });

    it('回滚后日志更新失败：报告 persistenceFailed 且保留失败条目', async () => {
        const journal = new SettlementJournal();
        let saves = 0;
        journal.setChangeSink(async () => {
            saves += 1;
            if (saves > 1) throw new Error('journal rewrite failed');
        });
        journal.recordCreatedFile(CREATED_PATH);

        const fs = {
            read: async () => '',
            write: async () => undefined,
            exists: async () => true,
            delete: async () => { throw new Error('delete failed'); },
        };
        const fm = {
            readField: async () => '',
            restoreField: async () => undefined,
        };

        const report = await journal.rollback(fs, fm);
        expect(report.failed).toBe(1);
        expect(report.persistenceFailed).toBe(true);
        expect(journal.snapshot()).toHaveLength(1);
        expect(journal.persistenceError).toContain('journal rewrite failed');
    });
});

describe('日志文件损坏/缺失时的崩溃恢复边界', () => {
    it('日志为空文件：按无残留处理，不抛错', async () => {
        const h = makeHarness(seedBase());
        h.vault._seedFile(`${TX_DIR}/结算回滚-空章.json`, '');
        const result = await h.engine.recoverInterruptedSettlement(PROJECT);
        expect(result.chapters).toEqual([]);
    });

    it('新建文件已被外部删除：恢复不报失败', async () => {
        const h = makeHarness(seedBase());
        await h.vault.adapter.remove(CREATED_PATH);
        seedJournal(h.vault, '第1章', [{ kind: 'created-file', path: CREATED_PATH }]);
        const result = await h.engine.recoverInterruptedSettlement(PROJECT);
        expect(result.chapters[0]).toMatchObject({ reverted: 1, failed: 0, cleared: true });
    });
});
