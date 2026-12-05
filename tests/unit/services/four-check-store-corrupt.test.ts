/**
 * 四项校验结果持久化损坏语义（AR44）。
 *
 * 回归的缺陷：FourCheckStore.load() 把「四项校验.json 解析失败/读不出」都当成
 * 空结果，record() 随后「读空 + 覆盖写」——一次写入中断、同步冲突就能静默清掉
 * 全部章节的四项校验快照，原文件没有任何留档。
 *
 * 现在的语义：
 * - 解析失败：先把原文留档为 `四项校验.corrupt-<时间戳>.json`，再按空结果重建；
 * - 读取失败（文件存在但读不出）或留档失败：抛错中止写入，原文件保留；
 * - view() 展示路径仍降级为空（不阻断质量面板的软视图）。
 */
import { describe, expect, it } from 'vitest';
import { App, Vault } from 'obsidian';
import { FourCheckStore } from '@/services/four-check-store';
import type { FourCheckReport } from '@/shared/chapter-four-checks-model';

const PROJECT = '长篇小说/甲';
const DIR = `${PROJECT}/04-项目总控/质量面板`;
const STORE = `${DIR}/四项校验.json`;

type MockVault = Vault & { _seedFile(path: string, content: string): unknown };

const report = (chapterName: string): FourCheckReport => ({
    chapterName,
    checkedAt: 1,
    items: [],
    warnCount: 0,
    summary: `四项校验：${chapterName}`,
});

const make = () => {
    const vault = new Vault() as MockVault;
    const app = new App();
    app.vault = vault;
    vault._seedFile(`${PROJECT}/作品信息.md`, '# 作品');
    return { store: new FourCheckStore(app), vault };
};

const corruptFiles = async (vault: Vault): Promise<string[]> =>
    (await vault.adapter.list(DIR)).files.filter((path) => path.includes('.corrupt-'));

describe('FourCheckStore 持久化损坏（AR44）', () => {
    it('结果 JSON 解析失败：先留档原文，再按新章节重建', async () => {
        const { store, vault } = make();
        vault._seedFile(STORE, '{ broken');
        await store.record(PROJECT, report('第1章'));
        expect(Object.keys(await store.view(PROJECT))).toEqual(['第1章']);
        const backups = await corruptFiles(vault);
        expect(backups).toHaveLength(1);
        expect(await vault.adapter.read(backups[0])).toBe('{ broken');
    });

    it('结果文件存在但读失败：抛错中止，原文件不被覆盖，也不留档', async () => {
        const { store, vault } = make();
        const original = JSON.stringify({ version: 1, chapters: { 第9章: report('第9章') } });
        vault._seedFile(STORE, original);
        vault.read = async () => { throw new Error('EBUSY: 文件被占用'); };
        await expect(store.record(PROJECT, report('第1章'))).rejects.toThrow(/已中止写入/);
        expect(await vault.adapter.read(STORE)).toBe(original);
        expect(await corruptFiles(vault)).toHaveLength(0);
    });

    it('留档写失败：抛错中止，原损坏内容保持原样', async () => {
        const { store, vault } = make();
        vault._seedFile(STORE, '{ broken');
        vault.adapter.write = async () => { throw new Error('EROFS: 只读文件系统'); };
        await expect(store.record(PROJECT, report('第1章'))).rejects.toThrow(/已中止写入/);
        expect(await vault.adapter.read(STORE)).toBe('{ broken');
    });

    it('chapters 不是对象：按损坏处理，留档后重建', async () => {
        const { store, vault } = make();
        const raw = JSON.stringify({ version: 1, chapters: [] });
        vault._seedFile(STORE, raw);
        await store.record(PROJECT, report('第1章'));
        expect(Object.keys(await store.view(PROJECT))).toEqual(['第1章']);
        const backups = await corruptFiles(vault);
        expect(backups).toHaveLength(1);
        expect(await vault.adapter.read(backups[0])).toBe(raw);
    });

    it('展示路径读坏结果：降级为空，不写盘、不留档', async () => {
        const { store, vault } = make();
        vault._seedFile(STORE, '{ broken');
        await expect(store.view(PROJECT)).resolves.toEqual({});
        expect(await corruptFiles(vault)).toHaveLength(0);
        expect(await vault.adapter.read(STORE)).toBe('{ broken');
    });

    it('正常写入不产生损坏留档', async () => {
        const { store, vault } = make();
        await store.record(PROJECT, report('第1章'));
        await store.record(PROJECT, report('第2章'));
        expect(Object.keys(await store.view(PROJECT))).toEqual(['第1章', '第2章']);
        expect(await corruptFiles(vault)).toHaveLength(0);
    });
});
