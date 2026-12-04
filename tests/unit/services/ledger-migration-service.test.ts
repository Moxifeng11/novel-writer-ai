import { describe, expect, it } from 'vitest';
import { App, Vault } from 'obsidian';
import { LedgerMigrationService } from '@/services/ledger-migration-service';

const TIMELINE = `| 时间 | 事件 | 章节 |
|---|---|---|
| 0012-03-05 | 入门大典 | 第3章 |
| 0012-03-06 | 断剑异动 | 第4章 |
`;
const FORESHADOW = `## 未回收
| 伏笔 | 埋设章节 |
|---|---|
| 断剑来历 | 第4章 |
`;

const make = () => {
    const vault = new Vault() as Vault & { _seedFile(path: string, content: string): unknown };
    const app = new App();
    app.vault = vault;
    const project = '长篇小说/书A';
    vault._seedFile(`${project}/02-时间线与伏笔/时间线看板.md`, TIMELINE);
    vault._seedFile(`${project}/02-时间线与伏笔/伏笔库.md`, FORESHADOW);
    let n = 0;
    let allocations = 0;
    const service = new LedgerMigrationService(app, async type => {
        allocations += 1;
        n += 1;
        return type === 'timeline' ? `EVT-000${n}` : `FSH-000${n}`;
    });
    return { app, vault, project, service, allocations: () => allocations };
};

describe('LedgerMigrationService', () => {
    it('dry-run 只返回计划不写盘，也不分配 ID', async () => {
        const { service, project, vault, allocations } = make();
        const result = await service.migrate(project, true);
        expect(result.dryRun).toBe(true);
        expect(result.cards).toEqual([]);
        // ID 分配会写 ID登记表：dry-run 必须零副作用
        expect(allocations()).toBe(0);
        // dry-run 不产生任何新文件（只应存在初始的两份台账）
        expect(vault.getFiles().filter(file => file.extension === 'md')).toHaveLength(2);
    });

    it('执行后写条目卡并替换为派生视图', async () => {
        const { service, project, vault } = make();
        const result = await service.migrate(project, false);
        expect(result.failures).toEqual([]);
        expect(result.cards.length).toBe(3);
        expect(result.backups.length).toBe(2);
        const timelineCard = result.cards.find(path => path.includes('时间线事件'));
        expect(timelineCard).toBeDefined();
        const content = await vault.read(vault.getAbstractFileByPath(timelineCard!) as never);
        expect(content).toContain('type: timeline');
        expect(content).toContain('id: EVT-0001');
        const board = await vault.read(vault.getAbstractFileByPath(`${project}/02-时间线与伏笔/时间线看板.md`) as never);
        expect(board).toContain('请勿手改');
        expect(board).toContain('EVT-0001');
    });

    it('备份保留原内容', async () => {
        const { service, project, vault } = make();
        const result = await service.migrate(project, false);
        const backup = result.backups.find(path => path.includes('时间线看板'));
        expect(backup).toBeDefined();
        const text = await vault.read(vault.getAbstractFileByPath(backup!) as never);
        expect(text).toContain('入门大典');
    });

    it('无看板时安全返回', async () => {
        const { service } = make();
        const result = await service.migrate('长篇小说/空项目', false);
        expect(result.cards).toEqual([]);
        expect(result.failures).toEqual([]);
    });
});

describe('LedgerMigrationService — ID 路径安全', () => {
    it('台账表格里的恶意 ID 会被重编号，不会拼出目录穿越路径', async () => {
        const vault = new Vault() as Vault & { _seedFile(path: string, content: string): unknown };
        const app = new App();
        app.vault = vault;
        const project = '长篇小说/书A';
        vault._seedFile(`${project}/02-时间线与伏笔/时间线看板.md`, `| ID | 时间 | 事件 | 章节 |
|---|---|---|---|
| ../../evil | 0012-03-05 | 入门大典 | 第3章 |
`);
        vault._seedFile(`${project}/02-时间线与伏笔/伏笔库.md`, FORESHADOW);
        let n = 0;
        const service = new LedgerMigrationService(app, async type => {
            n += 1;
            return type === 'timeline' ? `EVT-${n}` : `FSH-${n}`;
        });

        const result = await service.migrate(project, false);

        expect(result.failures).toEqual([]);
        expect(result.cards.some(path => path.includes('..'))).toBe(false);
        expect(result.cards.some(path => path.includes('/时间线事件/EVT-1_'))).toBe(true);
    });
});

const CURRENT_TIMELINE = `---
tags:
  - 时间线
---

# 时间线看板

## 纪元 / 时间轴

### 背景纪元（故事开始前）

| 时间  | 对应章节 | 事件  | 影响  |
| --- | ---- | --- | --- |
| 上古 |  | 神魔大战 | 天地破碎 |

### 主线纪元（故事进行中）

| 时间  | 对应章节 | 事件  | 影响  |
| --- | ---- | --- | --- |
| 开元三年 | 第3章 | 入门大典 | 林渊拜入青云宗 |
| 开元三年 | 第4章 | 断剑异动 | 埋下断剑伏笔 |
`;

const CURRENT_FORESHADOW = `---
tags: [伏笔库]
---

# 伏笔库

## 未回收伏笔

| #   | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |
| --- | ---- | ---- | ---- | ---- | ---- | ---- | ---- |
| 1 | 血玉来历 | 高 | 第1章 | 第20章 | 林渊 | 主线·血玉 | 待回收 |

## 已回收伏笔

| # | 伏笔名称 | 重要程度 | 埋设章节 | 相关人物 | 关联主线 | 回收章节 | 回收方式 |
|---|---|---|---|---|---|---|---|
| 1 | 断剑秘密 | 高 | 第2章 | 林渊 | 主线·断剑 | 第12章 | 战斗中揭示 |

## 已废弃伏笔

| # | 伏笔名称 | 原因 | 废弃章节 |
|---|---|---|---|
| 1 | 旧城传说 | 设定冲突 | 第8章 |
`;

describe('LedgerMigrationService — 当前模板（AR13）', () => {
    const makeCurrent = async () => {
        const vault = new Vault() as Vault & { _seedFile(path: string, content: string): unknown };
        const app = new App();
        app.vault = vault;
        const project = '长篇小说/当前模板书';
        vault._seedFile(`${project}/02-时间线与伏笔/时间线看板.md`, CURRENT_TIMELINE);
        vault._seedFile(`${project}/02-时间线与伏笔/伏笔库.md`, CURRENT_FORESHADOW);
        let n = 0;
        const service = new LedgerMigrationService(app, async (type) => {
            n += 1;
            return type === 'timeline' ? `EVT-${String(n).padStart(4, '0')}` : `FSH-${String(n).padStart(4, '0')}`;
        });
        return { app, vault, project, service };
    };

    it('主线纪元事件 / 对应章节 / 影响不丢，伏笔名称列可识别', async () => {
        const { service, project, vault } = await makeCurrent();
        const result = await service.migrate(project, false);
        expect(result.failures).toEqual([]);
        // 3 条时间线事件 + 3 条伏笔
        expect(result.cards).toHaveLength(6);
        const read = async (path: string): Promise<string> => vault.read(vault.getAbstractFileByPath(path) as never);
        const board = await read(`${project}/02-时间线与伏笔/时间线看板.md`);
        expect(board).toContain('入门大典');
        expect(board).toContain('林渊拜入青云宗');
        expect(board).toContain('第3章');
        const foreshadow = await read(`${project}/02-时间线与伏笔/伏笔库.md`);
        expect(foreshadow).toContain('血玉来历');
        expect(foreshadow).toContain('主线·血玉');
        expect(foreshadow).toContain('断剑秘密');
        expect(foreshadow).toContain('旧城传说');
        const mainCardPath = result.cards.find(path => path.includes('入门大典'));
        expect(mainCardPath).toBeDefined();
        const cardText = await read(mainCardPath as string);
        expect(cardText).toContain('影响: 林渊拜入青云宗');
        expect(cardText).toContain('章节: 第3章');
    });
});
