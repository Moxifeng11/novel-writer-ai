/**
 * 跨卷状态快照：未揭示伏笔段回归测试
 *
 * 缺陷（AR6）：engine/cross-volume-snapshot-service.ts 手写表格解析时把
 * cols[5]（8 列未回收表的「相关人物」）当成「当前状态」读，导致：
 *  - 相关人物已填的未回收伏笔被漏掉（快照「未揭示伏笔」段几乎为空）；
 *  - 已回收表里「关联主线」为空的行被误算成未揭示。
 * 修复后统一走 engine/ledger/ledger-parse 的唯一解析器（按表头映射 + 分节归属）。
 */
import { describe, expect, it } from 'vitest';
import { App, Vault } from 'obsidian';
import { generateCrossVolumeSnapshot } from '@/engine/cross-volume-snapshot-service';

const PROJECT = '长篇小说/测试书';

const FORESHADOW_LIB = `# 伏笔库

> 所有伏笔总览，追踪状态，避免遗漏。

## 未回收伏笔

| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |
|---|---|---|---|---|---|---|---|
| 1 | 血玉来历 | 高 | 第3章 | 第20章 | 林渊 | 主线A | 未揭示 |
| 2 | 旧信 | 中 | 第5章 | 第9章 |  | 主线B | 待回收 |

## 已回收伏笔

| # | 伏笔名称 | 重要程度 | 埋设章节 | 相关人物 | 关联主线 | 回收章节 | 回收方式 |
|---|---|---|---|---|---|---|---|
| 1 | 早前的谜 | 高 | 第1章 | 苏婉 |  | 第5章 | 正文揭示 |
`;

const CHARACTER_CARD = `---
tags: [人物]
当前状态: 重伤
核心动机: 复仇
金手指/特殊能力: 无
身份: 剑修
---

# 林渊
`;

const make = (files: Record<string, string>) => {
    const vault = new Vault() as Vault & { _seedFile(path: string, content: string): unknown };
    const app = new App();
    app.vault = vault;
    for (const [path, content] of Object.entries(files)) vault._seedFile(path, content);
    return { app, vault: vault as unknown as Vault & { readByPath(path: string): Promise<string> } };
};

const BASE_FILES: Record<string, string> = {
    [`${PROJECT}/03-大纲与章节/正文/第1卷/第3章_正文.md`]: '第三章正文',
    [`${PROJECT}/03-大纲与章节/正文/第1卷/第12章_正文.md`]: '第十二章正文',
    [`${PROJECT}/01-世界架构/人物/林渊.md`]: CHARACTER_CARD,
    [`${PROJECT}/02-时间线与伏笔/伏笔库.md`]: FORESHADOW_LIB,
};

const SNAPSHOT_PATH = `${PROJECT}/04-项目总控/第1卷_状态快照.md`;

describe('generateCrossVolumeSnapshot 未揭示伏笔', () => {
    it('按表头/分节取状态：未回收行全部计入，已回收行不混入', async () => {
        const { app, vault } = make(BASE_FILES);
        const result = await generateCrossVolumeSnapshot({ app, now: new Date('2026-12-05T00:00:00Z') }, PROJECT, '第1卷');

        expect(result.ok).toBe(true);
        expect(result.lastChapter).toBe(12);
        expect(result.characterCount).toBe(1);
        expect(result.foreshadowCount).toBe(2);

        const snapshot = await vault.readByPath(SNAPSHOT_PATH);
        expect(snapshot).toContain('- 血玉来历');
        expect(snapshot).toContain('- 旧信');
        expect(snapshot).not.toContain('早前的谜');
        expect(snapshot).not.toContain('（无活跃伏笔）');
    });

    it('模板占位空行不算未揭示伏笔，空库显示无活跃伏笔', async () => {
        const template = `# 伏笔库

## 未回收伏笔

| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |
|---|---|---|---|---|---|---|---|
|  |  |  |  |  |  |  |  |

## 已回收伏笔

| # | 伏笔名称 | 重要程度 | 埋设章节 | 相关人物 | 关联主线 | 回收章节 | 回收方式 |
|---|---|---|---|---|---|---|---|
|  |  |  |  |  |  |  |  |
`;
        const { app, vault } = make({
            '长篇小说/测试书/03-大纲与章节/正文/第1卷/第1章_正文.md': '第一章正文',
            '长篇小说/测试书/02-时间线与伏笔/伏笔库.md': template,
        });
        const result = await generateCrossVolumeSnapshot({ app }, '长篇小说/测试书', '第1卷');

        expect(result.ok).toBe(true);
        expect(result.foreshadowCount).toBe(0);
        const snapshot = await vault.readByPath(SNAPSHOT_PATH);
        expect(snapshot).toContain('（无活跃伏笔）');
    });

    it('CRLF 行尾的人物卡也能聚合（Windows 外部编辑器保存）', async () => {
        const crlfCard = CHARACTER_CARD.replace(/\n/g, '\r\n');
        const { app, vault } = make({
            [`${PROJECT}/03-大纲与章节/正文/第1卷/第1章_正文.md`]: '第一章正文',
            [`${PROJECT}/01-世界架构/人物/林渊.md`]: crlfCard,
        });
        const result = await generateCrossVolumeSnapshot({ app }, PROJECT, '第1卷');
        expect(result.characterCount).toBe(1);
        const snapshot = await vault.readByPath(SNAPSHOT_PATH);
        expect(snapshot).toContain('林渊：状态=重伤，动机=复仇，金手指=无，身份=剑修');
    });
    it('人物卡 frontmatter 的当前状态被聚合进快照', async () => {
        const { app, vault } = make(BASE_FILES);
        await generateCrossVolumeSnapshot({ app }, PROJECT, '第1卷');
        const snapshot = await vault.readByPath(SNAPSHOT_PATH);
        expect(snapshot).toContain('林渊：状态=重伤，动机=复仇，金手指=无，身份=剑修');
    });
});
