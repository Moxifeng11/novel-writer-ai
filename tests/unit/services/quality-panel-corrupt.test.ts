/**
 * 质量面板持久化损坏语义（AR44）。
 *
 * 回归的缺陷：QualityPanelService.load() 把「校验历史.json 解析失败/读不出」
 * 都当成空历史，record() 随后「读空 + 覆盖写」——一次写入中断或同步冲突就能
 * 静默清掉整份质量面板历史，原文件没有任何留档。
 *
 * 现在的语义：
 * - 解析失败：先把原文留档为 `校验历史.corrupt-<时间戳>.json`，再按空历史重建；
 * - 读取失败（文件存在但读不出）或留档失败：抛错中止写入，原文件保留；
 * - view() 展示路径仍降级为空面板（不阻断质量面板弹窗）。
 */
import { describe, expect, it } from 'vitest';
import { App, Vault } from 'obsidian';
import { QualityPanelService } from '@/services/quality-panel-service';
import { toQualityRecord } from '@/shared/quality-panel-model';
import { buildCheckReport } from '@/shared/post-generation-check-model';

const PROJECT = '长篇小说/甲';
const DIR = `${PROJECT}/04-项目总控/质量面板`;
const HISTORY = `${DIR}/校验历史.json`;

type MockVault = Vault & { _seedFile(path: string, content: string): unknown };

const make = () => {
    const vault = new Vault() as MockVault;
    const app = new App();
    app.vault = vault;
    vault._seedFile(`${PROJECT}/作品信息.md`, '# 作品');
    return { service: new QualityPanelService(app), vault };
};

const recordOf = (chapter: string) => toQualityRecord(
    buildCheckReport(PROJECT, chapter, [{ kind: 'rhythm', severity: 'warn', message: '节奏平' }]),
    0,
);

const corruptFiles = async (vault: Vault): Promise<string[]> =>
    (await vault.adapter.list(DIR)).files.filter((path) => path.includes('.corrupt-'));

describe('QualityPanelService 持久化损坏（AR44）', () => {
    it('历史 JSON 解析失败：先留档原文，再按新记录重建', async () => {
        const { service, vault } = make();
        vault._seedFile(HISTORY, '{坏掉');
        await service.record(PROJECT, recordOf('第1章'));
        expect((await service.view(PROJECT)).total).toBe(1);
        const backups = await corruptFiles(vault);
        expect(backups).toHaveLength(1);
        expect(await vault.adapter.read(backups[0])).toBe('{坏掉');
    });

    it('历史文件存在但读失败：抛错中止，原文件不被覆盖，也不留档', async () => {
        const { service, vault } = make();
        vault._seedFile(HISTORY, '{"version":1,"records":[{"chapterName":"第9章"}]}');
        const original = await vault.adapter.read(HISTORY);
        vault.read = async () => { throw new Error('EACCES: 文件被占用'); };
        await expect(service.record(PROJECT, recordOf('第1章'))).rejects.toThrow(/已中止写入/);
        expect(await vault.adapter.read(HISTORY)).toBe(original);
        expect(await corruptFiles(vault)).toHaveLength(0);
    });

    it('留档写失败：抛错中止，原损坏内容保持原样', async () => {
        const { service, vault } = make();
        vault._seedFile(HISTORY, '{坏掉');
        vault.adapter.write = async () => { throw new Error('EIO: 磁盘不可写'); };
        await expect(service.record(PROJECT, recordOf('第1章'))).rejects.toThrow(/已中止写入/);
        expect(await vault.adapter.read(HISTORY)).toBe('{坏掉');
    });

    it('records 字段不是数组：按损坏处理，留档后重建', async () => {
        const { service, vault } = make();
        vault._seedFile(HISTORY, '{"version":1,"records":"oops"}');
        await service.record(PROJECT, recordOf('第1章'));
        expect((await service.view(PROJECT)).total).toBe(1);
        const backups = await corruptFiles(vault);
        expect(backups).toHaveLength(1);
        expect(await vault.adapter.read(backups[0])).toBe('{"version":1,"records":"oops"}');
    });

    it('展示路径读坏历史：降级为空，不写盘、不留档', async () => {
        const { service, vault } = make();
        vault._seedFile(HISTORY, '{坏掉');
        const view = await service.view(PROJECT);
        expect(view.total).toBe(0);
        expect(await corruptFiles(vault)).toHaveLength(0);
        expect(await vault.adapter.read(HISTORY)).toBe('{坏掉');
    });

    it('正常写入不产生损坏留档', async () => {
        const { service, vault } = make();
        await service.record(PROJECT, recordOf('第1章'));
        await service.record(PROJECT, recordOf('第2章'));
        expect((await service.view(PROJECT)).total).toBe(2);
        expect(await corruptFiles(vault)).toHaveLength(0);
    });
});
