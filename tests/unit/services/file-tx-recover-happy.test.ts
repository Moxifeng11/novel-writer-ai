/**
 * FileTxService.recover 启动恢复（快乐路径）
 *
 * 背景：`file-tx-nonmd` 只覆盖「run 中途失败回滚」；如果 Obsidian 在
 * 写完日志、写完一部分文件后崩溃，下次启动靠 `recover()` 回滚。
 * 这条链路此前只有「日志损坏改名」测试，真正的 staged 回滚没有任何测试——
 * 一旦回归，用户会看到「写了一半的数据」且无人发现。
 */

import { describe, expect, it } from 'vitest';
import { App, Vault } from 'obsidian';
import { FileTxService } from '@/services/file-tx';
import { FILE_TX_VERSION, type FileTxJournal } from '@/shared/file-tx-model';
import { pjTxDir } from '@/shared/paths';

interface MockVault extends Vault {
    _seedFile(path: string, content: string): unknown;
    readByPath(path: string): Promise<string>;
}

const PROJECT = '长篇小说/恢复测试';

const makeApp = (): { app: App; vault: MockVault } => {
    const vault = new Vault() as MockVault;
    const app = new App();
    app.vault = vault;
    return { app, vault };
};

/** 落一份事务日志（模拟崩溃后残留） */
const seedJournal = (vault: MockVault, journal: FileTxJournal): string => {
    const path = `${pjTxDir(PROJECT)}/${journal.id}.json`;
    vault._seedFile(path, JSON.stringify({ version: FILE_TX_VERSION, journal }, null, 2) + '\n');
    return path;
};

const stagedJournal = (overrides: Partial<FileTxJournal> = {}): FileTxJournal => ({
    id: 'tx-20260101-0000-abcd',
    createdAt: 1_700_000_000_000,
    state: 'staged',
    ops: [],
    ...overrides,
});

describe('FileTxService.recover · 启动恢复中断事务', () => {
    it('staged：覆盖过的文件恢复旧内容，新建的文件被删除，日志清理', async () => {
        const { app, vault } = makeApp();
        vault._seedFile(`${PROJECT}/02-人物/甲.md`, '---\n状态: 走火入魔\n---\n甲');
        vault._seedFile(`${PROJECT}/04-项目总控/最新.json`, '{"new":true}');
        const journalPath = seedJournal(vault, stagedJournal({
            ops: [
                { path: `${PROJECT}/02-人物/甲.md`, content: '---\n状态: 健康\n---\n甲', before: '---\n状态: 走火入魔\n---\n甲' },
                { path: `${PROJECT}/04-项目总控/最新.json`, content: '{"new":true}', before: null },
            ],
        }));
        // 模拟崩溃前已写入的状态
        await vault.modify(vault.getAbstractFileByPath(`${PROJECT}/02-人物/甲.md`) as never, '---\n状态: 健康\n---\n甲');

        const service = new FileTxService(app);
        const recovered = await service.recover(PROJECT);
        expect(recovered).toBe(1);
        expect(await vault.readByPath(`${PROJECT}/02-人物/甲.md`)).toBe('---\n状态: 走火入魔\n---\n甲');
        expect(await vault.adapter.exists(`${PROJECT}/04-项目总控/最新.json`)).toBe(false);
        expect(await vault.adapter.exists(journalPath)).toBe(false);
    });

    it('committed：不回滚内容，只清理日志', async () => {
        const { app, vault } = makeApp();
        vault._seedFile(`${PROJECT}/笔记.md`, '新内容');
        const journalPath = seedJournal(vault, stagedJournal({
            state: 'committed',
            ops: [{ path: `${PROJECT}/笔记.md`, content: '新内容', before: '旧内容' }],
        }));

        const service = new FileTxService(app);
        const recovered = await service.recover(PROJECT);
        expect(recovered).toBe(0);
        expect(await vault.readByPath(`${PROJECT}/笔记.md`)).toBe('新内容');
        expect(await vault.adapter.exists(journalPath)).toBe(false);
    });

    it('多份日志：只回滚 staged，committed 只清理', async () => {
        const { app, vault } = makeApp();
        vault._seedFile(`${PROJECT}/a.md`, 'a2');
        vault._seedFile(`${PROJECT}/b.md`, 'b2');
        seedJournal(vault, stagedJournal({
            id: 'tx-1',
            ops: [{ path: `${PROJECT}/a.md`, content: 'a2', before: 'a1' }],
        }));
        seedJournal(vault, stagedJournal({
            id: 'tx-2',
            state: 'committed',
            ops: [{ path: `${PROJECT}/b.md`, content: 'b2', before: 'b1' }],
        }));

        const service = new FileTxService(app);
        expect(await service.recover(PROJECT)).toBe(1);
        expect(await vault.readByPath(`${PROJECT}/a.md`)).toBe('a1');
        expect(await vault.readByPath(`${PROJECT}/b.md`)).toBe('b2');
    });

    it('没有事务目录时返回 0（不抛错）', async () => {
        const { app } = makeApp();
        const service = new FileTxService(app);
        expect(await service.recover('长篇小说/空项目')).toBe(0);
    });

    it('事务日志只在磁盘、vault 索引无 TFile 时仍能恢复（生产真实形态）', async () => {
        const store = new Map<string, string>();
        const journalPath = `${pjTxDir(PROJECT)}/tx-adapter-1.json`;
        const dataPath = `${PROJECT}/04-项目总控/数据.json`;
        store.set(pjTxDir(PROJECT), '');
        store.set(dataPath, '{"state":"new"}');
        store.set(journalPath, JSON.stringify({
            version: FILE_TX_VERSION,
            journal: stagedJournal({
                id: 'tx-adapter-1',
                ops: [{ path: dataPath, content: '{"state":"new"}', before: '{"state":"old"}' }],
            }),
        }));
        const adapter = {
            exists: async (p: string) => store.has(p),
            read: async (p: string) => {
                const value = store.get(p);
                if (value === undefined) throw new Error(`ENOENT: ${p}`);
                return value;
            },
            write: async (p: string, c: string) => { store.set(p, c); },
            remove: async (p: string) => { store.delete(p); },
            rename: async (from: string, to: string) => {
                const value = store.get(from);
                if (value === undefined) throw new Error(`ENOENT: ${from}`);
                store.delete(from);
                store.set(to, value);
            },
            list: async (path: string) => {
                const prefix = path.endsWith('/') ? path : `${path}/`;
                return {
                    files: [...store.keys()].filter(p => p.startsWith(prefix) && !p.slice(prefix.length).includes('/')),
                    folders: [],
                };
            },
        };
        const app = {
            vault: {
                adapter,
                // 模拟生产：vault 索引里的事务目录存在，但 .json 不在 children
                getAbstractFileByPath: (path: string) => path === pjTxDir(PROJECT) ? { path, children: [] } : null,
                createFolder: async () => undefined,
                create: async () => undefined,
                modify: async () => undefined,
                read: async () => '',
            },
        } as never;

        const service = new FileTxService(app);
        expect(await service.recover(PROJECT)).toBe(1);
        expect(store.get(dataPath)).toBe('{"state":"old"}');
        expect(store.has(journalPath)).toBe(false);
    });

    it('崩溃后文件被外部改过：整单跳过回滚，保留用户内容并留 .conflict 日志', async () => {
        const store = new Map<string, string>();
        const journalPath = `${pjTxDir(PROJECT)}/tx-conflict-1.json`;
        const editedPath = `${PROJECT}/02-人物/甲.md`;
        const createdPath = `${PROJECT}/04-项目总控/新建.json`;
        store.set(pjTxDir(PROJECT), '');
        // 模拟崩溃后用户/同步工具又改了同一文件
        store.set(editedPath, '用户在崩溃后写的新内容');
        store.set(createdPath, '{"user":"edited"}');
        store.set(journalPath, JSON.stringify({
            version: FILE_TX_VERSION,
            journal: stagedJournal({
                id: 'tx-conflict-1',
                ops: [
                    { path: editedPath, content: '事务写入的内容', before: '事务前的内容' },
                    { path: createdPath, content: '{"new":true}', before: null },
                ],
            }),
        }));
        const adapter = {
            exists: async (p: string) => store.has(p),
            read: async (p: string) => {
                const value = store.get(p);
                if (value === undefined) throw new Error(`ENOENT: ${p}`);
                return value;
            },
            write: async (p: string, c: string) => { store.set(p, c); },
            remove: async (p: string) => { store.delete(p); },
            rename: async (from: string, to: string) => {
                const value = store.get(from);
                if (value === undefined) throw new Error(`ENOENT: ${from}`);
                store.delete(from);
                store.set(to, value);
            },
            list: async (path: string) => {
                const prefix = path.endsWith('/') ? path : `${path}/`;
                return {
                    files: [...store.keys()].filter(p => p.startsWith(prefix) && !p.slice(prefix.length).includes('/')),
                    folders: [],
                };
            },
        };
        const app = {
            vault: {
                adapter,
                getAbstractFileByPath: (path: string) => path === pjTxDir(PROJECT) ? { path, children: [] } : null,
                createFolder: async () => undefined,
                create: async () => undefined,
                modify: async () => undefined,
                read: async () => '',
            },
        } as never;

        const service = new FileTxService(app);
        expect(await service.recover(PROJECT)).toBe(0);
        expect(store.get(editedPath)).toBe('用户在崩溃后写的新内容');
        expect(store.get(createdPath)).toBe('{"user":"edited"}');
        expect(store.has(journalPath)).toBe(false);
        expect(store.has(`${journalPath}.conflict`)).toBe(true);
    });

    it('伪造事务日志路径越界：只改名留档，不回滚/删除项目外文件', async () => {
        const store = new Map<string, string>();
        const journalPath = `${pjTxDir(PROJECT)}/tx-20260101-0000-abcd.json`;
        const outsidePath = '../../../外部文件.txt';
        store.set(pjTxDir(PROJECT), '');
        store.set(outsidePath, 'keep me');
        store.set(journalPath, JSON.stringify({
            version: FILE_TX_VERSION,
            journal: stagedJournal({
                id: 'tx-20260101-0000-abcd',
                ops: [{ path: outsidePath, content: 'new', before: null }],
            }),
        }));
        const adapter = {
            exists: async (p: string) => store.has(p),
            read: async (p: string) => store.get(p) ?? '',
            write: async (p: string, c: string) => { store.set(p, c); },
            remove: async (p: string) => { store.delete(p); },
            rename: async (from: string, to: string) => {
                const value = store.get(from);
                if (value === undefined) throw new Error(`ENOENT: ${from}`);
                store.delete(from);
                store.set(to, value);
            },
            list: async (path: string) => {
                const prefix = path.endsWith('/') ? path : `${path}/`;
                return {
                    files: [...store.keys()].filter(p => p.startsWith(prefix) && !p.slice(prefix.length).includes('/')),
                    folders: [],
                };
            },
        };
        const app = {
            vault: {
                adapter,
                getAbstractFileByPath: (path: string) => path === pjTxDir(PROJECT) ? { path, children: [] } : null,
                createFolder: async () => undefined,
                create: async () => undefined,
                modify: async () => undefined,
                read: async () => '',
            },
        } as never;

        const service = new FileTxService(app);
        expect(await service.recover(PROJECT)).toBe(0);
        expect(store.get(outsidePath)).toBe('keep me');
        expect(store.has(journalPath)).toBe(false);
        expect(store.has(`${journalPath}.invalid`)).toBe(true);
    });
});
