import { describe, expect, it } from 'vitest';
import { App, TFile, Vault } from 'obsidian';
import { FileTxService } from '@/services/file-tx';
import { IdRegistryService } from '@/services/id-registry-service';
import { parseRegistryDocument } from '@/shared/id-registry-model';
import { pjIdRegistryFile } from '@/shared/paths';

type MockVault = Vault & {
    _seedFile(path: string, content: string): TFile;
    readByPath(path: string): Promise<string>;
    exists(path: string): boolean;
};

const PROJECT = '长篇小说/书A';

const CORRUPT_JSON = '{ "entries": [ { "id": "WLD-0001", ';

const make = (registryContent?: string) => {
    const vault = new Vault() as MockVault;
    const app = new App();
    app.vault = vault;
    const registryPath = pjIdRegistryFile(PROJECT);
    if (registryContent !== undefined) vault._seedFile(registryPath, registryContent);
    const service = new IdRegistryService(app, new FileTxService(app));
    return { app, vault, registryPath, service };
};

describe('IdRegistryService — 损坏的登记表不得被空表覆盖', () => {
    it('JSON 解析失败：load / ensureId 抛错，原文件保持原样', async () => {
        const { vault, registryPath, service } = make(CORRUPT_JSON);
        await expect(service.load(PROJECT)).rejects.toThrow(/ID 登记表损坏，已中止写入/);
        await expect(service.ensureId(PROJECT, 'worldview', '项目/世界观/势力.md')).rejects.toThrow(/已中止写入/);
        expect(await vault.readByPath(registryPath)).toBe(CORRUPT_JSON);
    });

    it('结构损坏（entries 不是数组）判为不可信', async () => {
        const content = JSON.stringify({ version: 1, entries: 'oops', counters: {} });
        const { vault, registryPath, service } = make(content);
        await expect(service.ensureId(PROJECT, 'worldview', '项目/世界观/势力.md')).rejects.toThrow(/entries 不是数组/);
        expect(await vault.readByPath(registryPath)).toBe(content);
    });

    it('条目 ID 非法判为不可信（不静默丢弃后重写）', async () => {
        const content = JSON.stringify({
            version: 1,
            entries: [{ id: 'WLD-0001', type: 'worldview', path: 'a.md', createdAt: 1 }, { id: 'BAD-ID' }],
            counters: { WLD: 1 },
        });
        const { vault, registryPath, service } = make(content);
        await expect(service.ensureId(PROJECT, 'worldview', '项目/世界观/势力.md')).rejects.toThrow(/第 2 条登记的 ID 非法/);
        expect(await vault.readByPath(registryPath)).toBe(content);
    });

    it('counters 形状不对判为不可信', async () => {
        const content = JSON.stringify({ version: 1, entries: [], counters: 'oops' });
        const { vault, registryPath, service } = make(content);
        await expect(service.ensureId(PROJECT, 'worldview', '项目/世界观/势力.md')).rejects.toThrow(/counters 不是对象/);
        expect(await vault.readByPath(registryPath)).toBe(content);
    });

    it('读取失败：load 抛错且原文件不动', async () => {
        const { vault, registryPath, service } = make('{}');
        (vault as unknown as { read: (file: TFile) => Promise<string> }).read = async () => {
            throw new Error('EReadFail');
        };
        await expect(service.load(PROJECT)).rejects.toThrow(/读取失败：EReadFail/);
        expect(await vault.readByPath(registryPath)).toBe('{}');
    });

    it('validate 损坏时返回问题而不是抛错', async () => {
        const { service } = make(CORRUPT_JSON);
        const problems = await service.validate(PROJECT);
        expect(problems).toHaveLength(1);
        expect(problems[0]).toContain('ID 登记表损坏');
    });

    it('合法空登记表仍可正常分配并落盘', async () => {
        const empty = JSON.stringify({ version: 1, entries: [], counters: {} });
        const { vault, registryPath, service } = make(empty);
        const id = await service.ensureId(PROJECT, 'worldview', '项目/世界观/势力.md');
        expect(id).toBe('WLD-0001');
        const written = JSON.parse(await vault.readByPath(registryPath));
        expect(written.entries).toHaveLength(1);
        expect(written.entries[0]).toMatchObject({ id: 'WLD-0001', type: 'worldview', path: '项目/世界观/势力.md' });
    });

    it('parseRegistryDocument：正常登记表返回 ok，非法条目返回原因', () => {
        const ok = parseRegistryDocument({ version: 1, entries: [{ id: 'WLD-0001', path: 'a.md' }], counters: { WLD: 1 } });
        expect(ok.ok).toBe(true);
        expect(ok.registry.counters.WLD).toBe(1);
        const bad = parseRegistryDocument({ version: 1, entries: [{ id: 'WLD-0001' }, null] });
        expect(bad.ok).toBe(false);
        expect(bad.reason).toContain('第 2 条');
    });
});
