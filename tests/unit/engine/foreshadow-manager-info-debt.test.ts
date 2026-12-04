/**
 * foreshadow-manager — 信息债看板 / 未揭示伏笔（AR18）
 *
 * 回归背景：ForeshadowManager 的表格解析不识别「未回收 / 已回收 / 已废弃」分节，
 * 从第一张表头开始把所有表格行都当数据行，并对每行固定取最后一列当状态。
 * 标准三节模板下：已回收表的最后一列是「回收方式」（碰巧判已揭示），
 * 已废弃表只有 4 列（取不到状态 → 空串 → 按未揭示），于是已废弃伏笔与
 * 空占位行被算进「未揭示」，信息债看板与写作提示词里的伏笔列表因此失真。
 */

import { describe, expect, it } from 'vitest';
import { TFile } from '../../__mocks__/obsidian';
import { ForeshadowManager } from '../../../engine/foreshadow-manager';
import { pjControlDir, pjForeshadowDB, pjInfoDebtBoard } from '../../../shared/paths';
import type { FileSystemPort, VaultMetaPort } from '../../../shared/file-system-port';

const PROJECT = '长篇小说/伏笔看板测试';

const FORESHADOW_DB = [
    '# 伏笔库',
    '',
    '## 未回收伏笔',
    '',
    '| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    '| 1 | 血玉来历 | 高 | 第1章 | 第10章 | 林渊 | 身世线 | 待回收 |',
    '|  |  |  |  |  |  |  | 待回收 |',
    '',
    '## 已回收伏笔',
    '',
    '| # | 伏笔名称 | 重要程度 | 埋设章节 | 相关人物 | 关联主线 | 回收章节 | 回收方式 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    '| 1 | 早前的谜 | 中 | 第2章 | 苏婉 | 感情线 | 第5章 | 对话揭示 |',
    '|  |  |  |  |  |  |  |  |',
    '',
    '## 已废弃伏笔',
    '',
    '| # | 伏笔名称 | 原因 | 废弃章节 |',
    '| --- | --- | --- | --- |',
    '| 1 | 断线 | 设定冲突 | 第4章 |',
    '|  |  |  |  |',
].join('\n');

const CHAR_CARD = '---\r\n姓名: 林渊\r\n当前状态: 重伤\r\n---\r\n';

/**
 * 最小 harness：内存文件系统 + vault 元数据。
 *
 * @param seed - 路径 → 内容
 * @returns 文件表与已接线的管理器
 */
function harness(seed: Record<string, string>) {
    const files = new Map<string, string>(Object.entries(seed));
    const fileObjs = new Map<string, TFile>();
    const ensureFile = (path: string): TFile => {
        let file = fileObjs.get(path);
        if (!file) {
            file = new TFile();
            file.path = path;
            file.name = path.split('/').pop() || path;
            file.basename = file.name.replace(/\.md$/, '');
            fileObjs.set(path, file);
        }
        return file;
    };
    for (const path of files.keys()) ensureFile(path);
    const fs: FileSystemPort = {
        read: async (path) => {
            if (!files.has(path)) throw new Error(`ENOENT: ${path}`);
            return files.get(path) as string;
        },
        write: async (path, content) => { files.set(path, content); ensureFile(path); },
        exists: async (path) => files.has(path),
        getFile: async (path) => fileObjs.get(path) ?? null,
        getFolder: async () => null,
        listFiles: async () => [],
        listFolders: async () => [],
        mkdir: async () => {},
        delete: async (path) => { files.delete(path); fileObjs.delete(path); },
        listAll: async () => [],
        rename: async () => {},
    };
    const vaultMeta: VaultMetaPort = {
        getFiles: () => Array.from(fileObjs.values()),
        getFolders: () => [],
        getAbstractFileByPath: (path) => fileObjs.get(path) ?? null,
    };
    const app = { metadataCache: { getFileCache: () => null } };
    const manager = new ForeshadowManager({ app } as never);
    (manager as unknown as { fs: FileSystemPort }).fs = fs;
    (manager as unknown as { vaultMeta: VaultMetaPort }).vaultMeta = vaultMeta;
    return { files, manager };
}

describe('generateInfoDebtBoard — 标准三节伏笔库与人物卡状态（AR18）', () => {
    it('未揭示/已揭示/已废弃按分节统计，不含空占位行', async () => {
        const { files, manager } = harness({
            [pjForeshadowDB(PROJECT)]: FORESHADOW_DB,
        });

        await manager.generateInfoDebtBoard(PROJECT);

        const board = files.get(pjInfoDebtBoard(PROJECT)) || '';
        expect(board).toContain('- 未揭示伏笔：1 ');
        expect(board).toContain('- 已揭示伏笔：1');
        expect(board).toContain('- 已废弃：1');
    });

    it('CRLF 人物卡计入「已填写当前状态」', async () => {
        const charPath = `${PROJECT}/01-世界架构/人物/林渊.md`;
        const { files, manager } = harness({
            [pjForeshadowDB(PROJECT)]: FORESHADOW_DB,
            [charPath]: CHAR_CARD,
        });

        await manager.generateInfoDebtBoard(PROJECT);

        const board = files.get(pjInfoDebtBoard(PROJECT)) || '';
        expect(board).toContain('- 已填写当前状态：1');
        expect(board).toContain('- 状态待更新：0');
        expect(pjControlDir(PROJECT)).toBe(`${PROJECT}/04-项目总控`);
    });
});

describe('getUnrevealedForeshadows — 只返回未揭示条目（AR18）', () => {
    it('三节模板下漏掉已废弃与空占位行', async () => {
        const { manager } = harness({ [pjForeshadowDB(PROJECT)]: FORESHADOW_DB });

        const { items, count } = await manager.getUnrevealedForeshadows(PROJECT);

        expect(items.map(item => item.name)).toEqual(['血玉来历']);
        expect(count).toBe(1);
    });

    it('历史平表按状态列判定，「待回收」算未揭示', async () => {
        const flat = [
            '| # | 伏笔 | 埋设章节 | 计划回收 | 相关人物 | 状态 |',
            '| --- | --- | --- | --- | --- | --- |',
            '| 1 | 玉佩裂纹 | 第1章 | 第6章 | 林渊 | 未揭示 |',
            '| 2 | 断剑来处 | 第2章 | 第7章 | 苏婉 | 待回收 |',
            '| 3 | 旧案 | 第1章 | 第3章 |  | 已回收 |',
        ].join('\n');
        const { manager } = harness({ [pjForeshadowDB(PROJECT)]: flat });

        const { items } = await manager.getUnrevealedForeshadows(PROJECT);

        expect(items.map(item => item.name)).toEqual(['玉佩裂纹', '断剑来处']);
    });
});
