import { describe, expect, it } from 'vitest';
import { App, TFile, Vault } from 'obsidian';
import { FileTxService } from '@/services/file-tx';
import { IdRegistryService } from '@/services/id-registry-service';
import { LedgerMigrationService } from '@/services/ledger-migration-service';
import { pjIdRegistryFile } from '@/shared/paths';

type MockVault = Vault & {
    _seedFile(path: string, content: string): TFile;
    readByPath(path: string): Promise<string>;
    exists(path: string): boolean;
};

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

const CORRUPT_REGISTRY = '{ "entries": [ { "id": "WLD-0001", ';

const make = (registryContent?: string) => {
    const vault = new Vault() as MockVault;
    const app = new App();
    app.vault = vault;
    const project = '长篇小说/书A';
    const timelinePath = `${project}/02-时间线与伏笔/时间线看板.md`;
    const foreshadowPath = `${project}/02-时间线与伏笔/伏笔库.md`;
    const registryPath = pjIdRegistryFile(project);
    vault._seedFile(timelinePath, TIMELINE);
    vault._seedFile(foreshadowPath, FORESHADOW);
    if (registryContent !== undefined) vault._seedFile(registryPath, registryContent);
    const fileTx = new FileTxService(app);
    const registry = new IdRegistryService(app, fileTx);
    let allocations = 0;
    // 与 main.ts#migrateLedger 完全一致的接线：临时路径占号 → 正式路径改名
    const service = new LedgerMigrationService(app, async (type, pathFor) => {
        allocations += 1;
        const provisional = pathFor(type === 'timeline' ? 'EVT-0000' : 'FSH-0000');
        const id = await registry.ensureId(project, type, provisional);
        await registry.renamePath(project, id, pathFor(id));
        return id;
    }, fileTx);
    return { app, vault, project, timelinePath, foreshadowPath, registryPath, registry, service, allocations: () => allocations };
};

describe('LedgerMigrationService — 登记表损坏时整单中止', () => {
    it('损坏的 ID登记表：迁移报失败、零写入、原看板与登记表都不动', async () => {
        const { vault, project, timelinePath, foreshadowPath, registryPath, service } = make(CORRUPT_REGISTRY);
        const beforeTimeline = await vault.readByPath(timelinePath);
        const beforeForeshadow = await vault.readByPath(foreshadowPath);

        const result = await service.migrate(project, false);

        expect(result.cards).toEqual([]);
        expect(result.backups).toEqual([]);
        expect(result.failures).toHaveLength(1);
        expect(result.failures[0].reason).toContain('已中止写入');
        expect(await vault.readByPath(timelinePath)).toBe(beforeTimeline);
        expect(await vault.readByPath(foreshadowPath)).toBe(beforeForeshadow);
        expect(await vault.readByPath(registryPath)).toBe(CORRUPT_REGISTRY);
        // 没有生成任何条目卡
        expect(vault.getFiles().filter(file => file.path.includes('/时间线事件/') || file.path.includes('/伏笔/'))).toHaveLength(0);
    });
});

describe('LedgerMigrationService — ID 分配闭环', () => {
    it('正常迁移：登记表保存卡片真实路径，重迁移不新增分配', async () => {
        const { vault, project, registryPath, service, allocations } = make(JSON.stringify({ version: 1, entries: [], counters: {} }));

        const result = await service.migrate(project, false);
        expect(result.failures).toEqual([]);
        expect(result.cards).toHaveLength(3);

        const written = JSON.parse(await vault.readByPath(registryPath));
        expect(written.entries).toHaveLength(3);
        for (const entry of written.entries) {
            expect(entry.path).not.toContain('TMP');
            expect(entry.path).not.toContain('0000');
            expect(result.cards).toContain(entry.path);
            expect(vault.exists(entry.path)).toBe(true);
        }
        expect(allocations()).toBe(3);

        const entriesBefore = written.entries;
        const again = await service.migrate(project, false);

        expect(again.failures).toEqual([]);
        expect(again.cards).toHaveLength(3);
        expect(allocations()).toBe(3);
        expect(JSON.parse(await vault.readByPath(registryPath)).entries).toEqual(entriesBefore);
    });

    it('混合看板：已有正式 ID 的卡片不重复分配，临时卡拿到自己的 ID', async () => {
        const vault = new Vault() as MockVault;
        const app = new App();
        app.vault = vault;
        const project = '长篇小说/混合书';
        const timelinePath = `${project}/02-时间线与伏笔/时间线看板.md`;
        vault._seedFile(timelinePath, `| ID | 时间 | 事件 | 章节 |
|---|---|---|---|
| EVT-0050 | 0012-03-05 | 入门大典 | 第3章 |
|  | 0012-03-06 | 断剑异动 | 第4章 |
`);
        const registryPath = pjIdRegistryFile(project);
        const fileTx = new FileTxService(app);
        const registry = new IdRegistryService(app, fileTx);
        const service = new LedgerMigrationService(app, async (type, pathFor) => {
            const provisional = pathFor(type === 'timeline' ? 'EVT-0000' : 'FSH-0000');
            const id = await registry.ensureId(project, type, provisional);
            await registry.renamePath(project, id, pathFor(id));
            return id;
        }, fileTx);

        const result = await service.migrate(project, false);

        expect(result.failures).toEqual([]);
        expect(result.cards).toHaveLength(2);
        const existingCard = result.cards.find(path => path.includes('EVT-0050_'));
        const allocatedCard = result.cards.find(path => path.includes('EVT-0001_'));
        expect(existingCard).toBeDefined();
        expect(allocatedCard).toBeDefined();
        const entries = JSON.parse(await vault.readByPath(registryPath)).entries;
        expect(entries).toHaveLength(1);
        expect(entries[0].path).toBe(allocatedCard);
        const board = await vault.readByPath(timelinePath);
        expect(board).toContain('EVT-0050');
        expect(board).toContain('EVT-0001');
    });
});
