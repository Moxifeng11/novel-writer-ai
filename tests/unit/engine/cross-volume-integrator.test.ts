/**
 * 跨卷状态集成器解析回归测试（AR12）
 *
 * 缺陷：engine/cross-volume-integration.ts 是跨卷快照的**第二套实现**
 * （与 engine/cross-volume-snapshot-service.ts 同类能力，R-A8 分裂族），
 * 它自写的解析器与共享真源不一致：
 *  - parseYamlFrontmatter 只认 `---\n`，CRLF/BOM 人物卡与势力卡解析不出字段，
 *    但仍 push 一条全空条目，快照人物表变成一行行空单元格；
 *  - scanForeshadows 只跳过表头/分隔行，伏笔库模板的占位行
 *    `| | | | | | | | 待回收 |` 被当成一条空名伏笔写进快照与提示词。
 *
 * 修复后：frontmatter 走 shared/frontmatter（兼容 CRLF/BOM + 无 frontmatter 不产空行），
 * 伏笔表走 shared/foreshadow-table（按表头映射列、空名行丢弃、按分节/状态判未回收）。
 */
import { describe, expect, it } from 'vitest';
import { App, Vault } from 'obsidian';
import { CrossVolumeIntegrator } from '@/engine/cross-volume-integration';

const PROJECT = '长篇小说/测试书';
const CONTROL_DIR = `${PROJECT}/04-项目总控`;
const CHARS_DIR = `${PROJECT}/01-世界架构/人物`;
const FACTIONS_DIR = `${PROJECT}/01-世界架构/势力`;

const make = (files: Record<string, string>) => {
    const vault = new Vault() as Vault & { _seedFile(path: string, content: string): unknown };
    const app = new App();
    app.vault = vault;
    for (const [path, content] of Object.entries(files)) vault._seedFile(path, content);
    return {
        app,
        integrator: new CrossVolumeIntegrator(app),
        read: (path: string) => (vault as unknown as { readByPath(p: string): Promise<string> }).readByPath(path),
    };
};

/** 标准伏笔库模板：8 列表头 + 一条真实未回收 + 模板自带的空占位行 */
const FORESHADOW_LIB = [
    '# 伏笔库',
    '',
    '## 未回收伏笔',
    '',
    '| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |',
    '|---|---|---|---|---|---|---|---|',
    '| 1 | 血玉来历 | 高 | 第3章 | 第20章 | 林渊 | 主线A | 未揭示 |',
    '| | | | | | | | 待回收 |',
    '',
    '## 已回收伏笔',
    '',
    '| # | 伏笔名称 | 重要程度 | 埋设章节 | 相关人物 | 关联主线 | 回收章节 | 回收方式 |',
    '|---|---|---|---|---|---|---|---|',
    '| 1 | 早前的谜 | 高 | 第1章 | 苏婉 | 主线B | 第5章 | 正文揭示 |',
    '',
].join('\n');

const CHARACTER_CARD_LF = [
    '---',
    'tags: [人物]',
    '姓名: 林渊',
    '身份: 剑修',
    '当前状态: 重伤',
    '当前情绪: 焦灼',
    '性格标签: 冷静/果决',
    '核心动机: 复仇',
    '所属势力: 青云宗',
    '---',
    '',
    '# 林渊',
    '',
].join('\n');

const CHARACTER_CARD_CRLF = CHARACTER_CARD_LF.replace(/\n/g, '\r\n');

const FACTION_CARD_CRLF = [
    '---',
    'tags: [势力]',
    '名称: 青云宗',
    '地位/排名: 一流',
    '---',
    '',
    '# 青云宗',
    '',
].join('\r\n');

const BASE_FILES: Record<string, string> = {
    [`${CONTROL_DIR}/索引.json`]: '{}',
    [`${PROJECT}/02-时间线与伏笔/伏笔库.md`]: FORESHADOW_LIB,
};

describe('CrossVolumeIntegrator 伏笔表解析', () => {
    it('标准模板占位行不算伏笔，已回收分节不混入未回收', async () => {
        const { integrator } = make(BASE_FILES);
        const data = await integrator.getSnapshotData(PROJECT);

        expect(data.foreshadows.map(f => f.name)).toEqual(['血玉来历']);
        expect(data.foreshadows[0]).toMatchObject({
            importance: '高',
            buryChapter: '第3章',
            plannedReveal: '第20章',
        });
    });

    it('旧格式无分节平表按表头映射列（不被裸下标错位）', async () => {
        const legacy = [
            '# 伏笔库',
            '',
            '| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 当前状态 |',
            '|---|---|---|---|---|---|',
            '| 1 | 玉佩裂纹 | 中 | 第2章 | 第9章 | 未揭示 |',
            '',
        ].join('\n');
        const { integrator } = make({ ...BASE_FILES, [`${PROJECT}/02-时间线与伏笔/伏笔库.md`]: legacy });
        const data = await integrator.getSnapshotData(PROJECT);
        expect(data.foreshadows).toEqual([{
            name: '玉佩裂纹',
            importance: '中',
            buryChapter: '第2章',
            plannedReveal: '第9章',
        }]);
    });
});

describe('CrossVolumeIntegrator 实体卡 frontmatter 解析', () => {
    it('CRLF 人物卡可解析出状态字段', async () => {
        const { integrator } = make({ ...BASE_FILES, [`${CHARS_DIR}/林渊.md`]: CHARACTER_CARD_CRLF });
        const data = await integrator.getSnapshotData(PROJECT);
        expect(data.characters).toEqual([{
            姓名: '林渊',
            当前状态: '重伤',
            当前情绪: '焦灼',
            性格标签: '冷静/果决',
            核心动机: '复仇',
            所属势力: '青云宗',
        }]);
    });

    it('BOM + CRLF 势力卡可解析出名称与地位', async () => {
        const bom = '\uFEFF' + FACTION_CARD_CRLF;
        const { integrator } = make({ ...BASE_FILES, [`${FACTIONS_DIR}/青云宗.md`]: bom });
        const data = await integrator.getSnapshotData(PROJECT);
        expect(data.factions).toEqual([{ 名称: '青云宗', 地位或排名: '一流' }]);
    });

    it('没有 frontmatter 的说明文件不产生全空人物行', async () => {
        const note = '# 人物备注\n\n随手记，不是人物卡。\n';
        const { integrator } = make({
            ...BASE_FILES,
            [`${CHARS_DIR}/林渊.md`]: CHARACTER_CARD_LF,
            [`${CHARS_DIR}/人物备注.md`]: note,
        });
        const data = await integrator.getSnapshotData(PROJECT);
        expect(data.characters.map(c => c.姓名)).toEqual(['林渊']);
    });
});

describe('CrossVolumeIntegrator 快照 Markdown', () => {
    it('生成的快照里没有空名伏笔行/空白人物行，真实条目完整', async () => {
        const { integrator, read } = make({
            ...BASE_FILES,
            [`${CHARS_DIR}/林渊.md`]: CHARACTER_CARD_CRLF,
            [`${FACTIONS_DIR}/青云宗.md`]: FACTION_CARD_CRLF,
        });
        const snapshot = await integrator.generateSnapshot(PROJECT, '第1卷', CONTROL_DIR);

        expect(snapshot).toContain('| 林渊 | 重伤 | 焦灼 | 冷静/果决 | 复仇 | 青云宗 |');
        expect(snapshot).toContain('| 血玉来历 | 高 | 第3章 | 第20章 |');
        expect(snapshot).not.toMatch(/\|\s*\|\s*\|\s*\|\s*\|/);
        expect(snapshot).not.toContain('早前的谜');

        const persisted = await read(`${CONTROL_DIR}/第1卷_状态快照.md`);
        expect(persisted).toBe(snapshot);
    });
});
