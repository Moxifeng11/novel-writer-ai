/**
 * 结算派生看板（信息债看板 / 叙事总览）真实行为测试（AR15）
 *
 * 背景：这两份看板在每次结算后自动重写，是用户直接阅读的产物。
 * 旧实现用固定列下标/硬编码字段名读伏笔库与实体卡：
 *  - 伏笔库 8 列占位行被当成数据、已回收表的「回收方式」被当状态 → 已揭示数虚高；
 *  - 人物卡 frontmatter 只认 LF 且字段写成 `状态:`（模板实际是 `当前状态:`）→ 全员「状态待更新」；
 *  - 叙事总览实体表固定 3 列 + 只读「状态」→ 势力/地点/物品行与 2 列表头错位、状态恒为 `-`；
 *  - 伏笔/时间线段把台账原始行直接贴进另一套列数的表头 → 整体错列。
 * 本测试锁定「看板数字」与「表格列语义」两件事，保证派生展示不再骗人。
 */
import { describe, expect, it } from 'vitest';
import { TFile } from '../../__mocks__/obsidian';
import { SettlementEngine } from '../../../engine/settlement-engine';
import {
    pjCharFile,
    pjFactionFile,
    pjForeshadowDB,
    pjInfoDebtBoard,
    pjItemFile,
    pjLocFile,
    pjTimelineBoard,
} from '../../../shared/paths';
import type { FileSystemPort, FrontmatterPort, VaultMetaPort } from '../../../shared/file-system-port';

const PROJECT = '长篇小说/测试书';

const CHAR_CRLF = '---\r\n姓名: 林渊\r\n当前状态: 重伤\r\nentity_last_changed_at: 第3章\r\n---\r\n\r\n# 林渊\r\n';
const FACTION = '---\n名称: 青云宗\n地位/排名: 一流\n---\n\n# 青云宗\n';
const LOCATION = '---\n名称: 山门\n地理特征: 云雾缭绕\n---\n\n# 山门\n';
const ITEM = '---\n名称: 断剑\n所属/归属: 林渊\n---\n\n# 断剑\n';

const FORESHADOW = [
    '# 伏笔库',
    '',
    '## 未回收伏笔',
    '',
    '| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |',
    '|---|---|---|---|---|---|---|---|',
    '| 1 | 旧线 | 低 | 第1章 | 第5章 | 林渊 | 主线 | 未揭示 |',
    '| | | | | | | | 待回收 |',
    '',
    '## 已回收伏笔',
    '',
    '| # | 伏笔名称 | 重要程度 | 埋设章节 | 相关人物 | 关联主线 | 回收章节 | 回收方式 |',
    '|---|---|---|---|---|---|---|---|',
    '| 1 | 早前的谜 | 中 | 第1章 | 林渊 | 主线 | 第3章 | 决战中揭示 |',
    '',
].join('\n');

const TIMELINE = [
    '# 时间线看板',
    '',
    '## 纪元 / 时间轴',
    '',
    '### 背景纪元（故事开始前）',
    '',
    '| 时间 | 对应章节 | 事件 | 影响 |',
    '|------|---------|------|------|',
    '',
    '### 主线纪元（故事进行中）',
    '',
    '| 时间 | 对应章节 | 事件 | 影响 |',
    '|------|---------|------|------|',
    '| 深夜 | 第1章 | 码头遇袭 | 局势紧张 |',
    '',
].join('\n');

interface FolderNode {
    path: string;
    name: string;
    children: FolderNode[];
}

function makeHarness(seed: Record<string, string>) {
    const files = new Map<string, string>(Object.entries(seed));
    const fileObjs = new Map<string, TFile>();
    const folders = new Map<string, FolderNode>();
    const root: FolderNode = { path: '', name: '', children: [] };

    const ensureFolder = (segments: string[]): FolderNode => {
        let node = root;
        for (let i = 0; i < segments.length; i++) {
            const p = segments.slice(0, i + 1).join('/');
            let child = folders.get(p);
            if (!child) {
                child = { path: p, name: segments[i], children: [] };
                folders.set(p, child);
                node.children.push(child);
            }
            node = child;
        }
        return node;
    };

    const ensureFile = (filePath: string): TFile => {
        let file = fileObjs.get(filePath);
        if (!file) {
            file = new TFile();
            file.path = filePath;
            file.name = filePath.split('/').pop() || filePath;
            file.basename = file.name.replace(/\.md$/, '');
            fileObjs.set(filePath, file);
            const segs = filePath.split('/');
            const parent = ensureFolder(segs.slice(0, -1));
            parent.children.push(file as unknown as FolderNode);
        }
        return file;
    };

    for (const p of Object.keys(seed)) ensureFile(p);

    const fs: FileSystemPort = {
        read: async (p: string) => {
            const content = files.get(p);
            if (content === undefined) throw new Error('ENOENT: ' + p);
            return content;
        },
        write: async (p: string, content: string) => {
            files.set(p, content);
            ensureFile(p);
        },
        exists: async (p: string) => files.has(p) || folders.has(p),
        getFile: async (p: string) => fileObjs.get(p) || null,
        getFolder: async () => null,
        listFiles: async () => Array.from(fileObjs.values()),
        listFolders: async () => [],
        mkdir: async (p: string) => {
            if (!folders.has(p)) {
                folders.set(p, { path: p, name: p.split('/').pop() || p, children: [] });
                ensureFolder(p.split('/').slice(0, -1)).children.push(folders.get(p)!);
            }
        },
        delete: async (p: string) => {
            files.delete(p);
            fileObjs.delete(p);
        },
        listAll: async () => [],
        rename: async (from: string, to: string) => {
            const content = files.get(from);
            if (content !== undefined) {
                files.delete(from);
                files.set(to, content);
                ensureFile(to);
            }
        },
    };

    const frontmatter: FrontmatterPort = {
        processFrontmatter: async () => undefined,
    };

    const vaultMeta: VaultMetaPort = {
        getFiles: () => Array.from(fileObjs.values()),
        getFolders: () => [],
        // 手工目录树节点没有 Obsidian TFolder 的 isRoot/vault/parent，仅供 listFolderFiles 读 children
        getAbstractFileByPath: ((p: string) => fileObjs.get(p) || folders.get(p) || null) as unknown as VaultMetaPort['getAbstractFileByPath'],
    };

    const app = {
        vault: {
            getFiles: () => Array.from(fileObjs.values()),
            // 手工目录树节点没有 Obsidian TFolder 的 isRoot/vault/parent，仅供 listFolderFiles 读 children
        getAbstractFileByPath: ((p: string) => fileObjs.get(p) || folders.get(p) || null) as unknown as VaultMetaPort['getAbstractFileByPath'],
            read: async (file: TFile) => files.get(file.path) || '',
            adapter: {
                read: async (p: string) => files.get(p),
                write: async (p: string, content: string) => { files.set(p, content); },
                exists: async (p: string) => files.has(p) || folders.has(p),
                mkdir: async (p: string) => { folders.set(p, { path: p, name: p, children: [] }); },
                list: async () => ({ files: [], folders: [] }),
                remove: async (p: string) => { files.delete(p); },
            },
        },
        metadataCache: { getFileCache: () => null },
    };

    const engine = new SettlementEngine(app as never, {
        fs,
        frontmatter,
        vaultMeta,
        notifier: { showNotice: () => undefined } as never,
    });

    return { engine, files };
}

function seedAll(): Record<string, string> {
    return {
        [pjCharFile(PROJECT, '林渊')]: CHAR_CRLF,
        [pjFactionFile(PROJECT, '青云宗')]: FACTION,
        [pjLocFile(PROJECT, '山门')]: LOCATION,
        [pjItemFile(PROJECT, '断剑')]: ITEM,
        [pjForeshadowDB(PROJECT)]: FORESHADOW,
        [pjTimelineBoard(PROJECT)]: TIMELINE,
    };
}

describe('SettlementEngine.generateNarrativeOverview — 派生展示列语义', () => {
    it('实体状态树按各类模板字段取值，CRLF 人物卡也能读到', async () => {
        const h = makeHarness(seedAll());
        const overview = await h.engine.generateNarrativeOverview(PROJECT);

        expect(overview).toContain('| 林渊 | 重伤 | 第3章 |');
        expect(overview).toContain('| 青云宗 | 一流 |');
        expect(overview).toContain('| 山门 | 云雾缭绕 |');
        expect(overview).toContain('| 断剑 | 林渊 |');
        expect(overview).toContain('### 人物');
        expect(overview).toContain('| 名称 | 状态 | 最近变更章 |');
        expect(overview).toContain('| 名称 | 状态/排名 |');
        expect(overview).toContain('| 名称 | 主要特征 |');
        expect(overview).toContain('| 名称 | 归属 |');
    });

    it('伏笔生命周期段按 4 列表头输出真源字段，不贴台账原始行', async () => {
        const h = makeHarness(seedAll());
        const overview = await h.engine.generateNarrativeOverview(PROJECT);

        expect(overview).toContain('| 旧线 | 未揭示 | 第1章 | 第5章 |');
        // 模板占位行（空名称）不进看板
        expect(overview).not.toContain('|  | 待回收');
        // 旧实现把伏笔库表头行当数据贴进来，列数完全对不上
        expect(overview).not.toContain('| # | 伏笔名称');
    });

    it('时间线事件流段按 3 列表头输出时间/事件/来源章', async () => {
        const h = makeHarness(seedAll());
        const overview = await h.engine.generateNarrativeOverview(PROJECT);

        expect(overview).toContain('| 深夜 | 码头遇袭 | 第1章 |');
        expect(overview).not.toContain('| 深夜 | 第1章 |');
    });
});

describe('SettlementEngine.refreshInfoDebt — 信息债看板统计口径', () => {
    it('伏笔计数走分节解析（占位行不计、已回收表算已揭示），人物卡 CRLF 也计入已填写', async () => {
        const h = makeHarness(seedAll());
        await (h.engine as unknown as { refreshInfoDebt(project: string): Promise<void> }).refreshInfoDebt(PROJECT);

        const board = h.files.get(pjInfoDebtBoard(PROJECT));
        expect(board).toBeTruthy();
        expect(board).toContain('未揭示伏笔：1');
        expect(board).toContain('已揭示伏笔：1');
        expect(board).toContain('已废弃：0');
        expect(board).toContain('已填写当前状态：1');
        expect(board).toContain('状态待更新：0');
    });
});
