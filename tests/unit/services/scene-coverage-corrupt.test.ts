/**
 * AR49 缺陷 66：场景覆盖账本读坏被当空账本，逐场生成一次覆盖全部历史章节记录。
 *
 * 复现（真实操作）：工作台的「逐场生成」每章结束都会 `recordCoverage()` 落一页统计
 * （每场注入了谁、缺口在哪），账本是**跨章节累积**的单文件
 * `04-项目总控/注入账本/场景覆盖.json`。旧 `loadLedger()` 把「读不出 / JSON 解析失败 /
 * chapters 非对象」一律返回 `{}`，`recordCoverage()` 随后 `{...existing, [本章]: record}`
 * 整份覆盖写：一次写盘中断 / 同步冲突后，用户写下一章就静默抹掉此前所有章节的覆盖记录，
 * 且目录里没有任何留档。
 *
 * `readCoverage()` 是只读展示/诊断路径，损坏时降级为空是刻意的（面板要能打开）；
 * 真正的保护点放在写入口 `recordCoverage()`。
 */
import { describe, expect, it } from 'vitest';
import { App, Vault } from 'obsidian';
import { SceneRetrievalService } from '@/services/scene-retrieval-service';
import type { SceneInjectionStat } from '@/services/scene-retrieval-service';

const PROJECT = '长篇小说/账本测试';
const LEDGER_PATH = `${PROJECT}/04-项目总控/注入账本/场景覆盖.json`;

interface MockVault extends Vault {
    _seedFile(path: string, content: string): unknown;
    readByPath(path: string): Promise<string>;
    _store: Map<string, string>;
}

function make(): { service: SceneRetrievalService; vault: MockVault; app: App } {
    const vault = new Vault() as MockVault;
    const app = new App();
    app.vault = vault;
    const service = new SceneRetrievalService(app, async (name) => `CHR-${name}`);
    return { service, vault, app };
}

function stat(scene: number, missing: string[] = []): SceneInjectionStat {
    return { scene, chars: 300, resolvedCount: 1, missing, hinted: missing.length > 0 };
}

/** 已有账本：8 章历史记录 */
function existingLedger(): string {
    const chapters: Record<string, unknown> = {};
    for (let i = 1; i <= 8; i++) {
        chapters[`第${i}章`] = {
            chapterName: `第${i}章`,
            recordedAt: 1_700_000_000_000 + i,
            scenes: [stat(1), stat(2, ['路人甲'])],
            scenesWithGaps: 1,
        };
    }
    return JSON.stringify({ version: 1, chapters }, null, 2);
}

function listPaths(vault: MockVault): string[] {
    return Array.from(vault._store.keys());
}

describe('AR49 场景覆盖账本损坏时写入口不得整份覆盖（缺陷 66）', () => {
    it('正常账本：新增一章后 8 章历史仍在（基准）', async () => {
        const { service, vault } = make();
        vault._seedFile(LEDGER_PATH, existingLedger());

        await service.recordCoverage(PROJECT, '第9章', [stat(1)]);
        const ledger = await service.readCoverage(PROJECT);
        expect(Object.keys(ledger)).toHaveLength(9);
        expect(ledger['第9章'].scenesWithGaps).toBe(0);
        expect(ledger['第8章']).toBeTruthy();
    });

    it('截断 JSON：写入新章后原 8 章不得被洗掉（先留档再重建）', async () => {
        const { service, vault } = make();
        const raw = existingLedger().slice(0, 200);
        vault._seedFile(LEDGER_PATH, raw);

        await service.recordCoverage(PROJECT, '第9章', [stat(1)]);

        const archive = listPaths(vault).find(p => p.startsWith(`${LEDGER_PATH}.corrupt-`));
        expect(archive).toBeTruthy();
        expect(await vault.readByPath(archive!)).toBe(raw);
        // 重建后的账本含新章；历史章节已随原文留档（可人工抢救）
        const ledger = await service.readCoverage(PROJECT);
        expect(ledger['第9章']).toBeTruthy();
    });

    it('chapters 非对象（结构非法）：留档后重建，而不是静默覆盖', async () => {
        const { service, vault } = make();
        const raw = JSON.stringify({ version: 1, chapters: '不是对象' }, null, 2);
        vault._seedFile(LEDGER_PATH, raw);

        await service.recordCoverage(PROJECT, '第1章', [stat(1)]);
        const archive = listPaths(vault).find(p => p.startsWith(`${LEDGER_PATH}.corrupt-`));
        expect(archive).toBeTruthy();
        expect(await vault.readByPath(archive!)).toBe(raw);
    });

    it('顶层不是对象（例如被写成数组）：留档后重建', async () => {
        const { service, vault } = make();
        const raw = '[1,2,3]';
        vault._seedFile(LEDGER_PATH, raw);

        await service.recordCoverage(PROJECT, '第1章', [stat(1)]);
        expect(listPaths(vault).some(p => p.startsWith(`${LEDGER_PATH}.corrupt-`))).toBe(true);
    });

    it('文件存在但读不出：抛错中止写入，原文件逐字节不变', async () => {
        const { service, vault } = make();
        const raw = existingLedger();
        vault._seedFile(LEDGER_PATH, raw);
        const originalRead = vault.read;
        (vault as unknown as { read: (f: unknown) => Promise<string> }).read = async () => {
            throw new Error('EBUSY 被占用');
        };
        try {
            await expect(service.recordCoverage(PROJECT, '第9章', [stat(1)])).rejects.toThrow();
            expect(await vault.readByPath(LEDGER_PATH)).toBe(raw);
        } finally {
            (vault as unknown as { read: typeof originalRead }).read = originalRead;
        }
    });

    it('留档失败：抛错中止，不覆盖可抢救数据', async () => {
        const { service, vault } = make();
        const raw = '{ 坏 JSON';
        vault._seedFile(LEDGER_PATH, raw);
        const adapter = vault.adapter as unknown as { write: (p: string, c: string) => Promise<void> };
        const originalWrite = adapter.write;
        adapter.write = async (path: string, content: string) => {
            if (path.includes('.corrupt-')) throw new Error('留档写失败');
            return originalWrite.call(adapter, path, content);
        };
        try {
            await expect(service.recordCoverage(PROJECT, '第1章', [stat(1)])).rejects.toThrow();
            expect(await vault.readByPath(LEDGER_PATH)).toBe(raw);
        } finally {
            adapter.write = originalWrite;
        }
    });

    it('readCoverage 展示路径仍降级为空（不抛错），不阻断面板打开', async () => {
        const { service, vault } = make();
        vault._seedFile(LEDGER_PATH, '{ 截断');
        await expect(service.readCoverage(PROJECT)).resolves.toEqual({});
    });

    it('账本不存在（首次使用）正常创建，不产生留档', async () => {
        const { service, vault } = make();
        await service.recordCoverage(PROJECT, '第1章', [stat(1)]);
        expect(listPaths(vault).some(p => p.includes('.corrupt-'))).toBe(false);
        const ledger = await service.readCoverage(PROJECT);
        expect(ledger['第1章']).toBeTruthy();
    });
});

describe('AR49 调用点语义（main.ts generateChapterBySceneLoop）', () => {
    it('账本写入失败时抛错，由调用点降级为警告（正文已落盘，不能报整章失败）', async () => {
        const { service, vault } = make();
        vault._seedFile(LEDGER_PATH, existingLedger());
        const originalRead = vault.read;
        (vault as unknown as { read: (f: unknown) => Promise<string> }).read = async () => {
            throw new Error('EBUSY');
        };
        try {
            let ledgerError: unknown = null;
            try {
                await service.recordCoverage(PROJECT, '第9章', [stat(1)]);
            } catch (e) {
                ledgerError = e;
            }
            expect(ledgerError).toBeInstanceOf(Error);
            expect(String((ledgerError as Error).message)).toContain('write aborted');
        } finally {
            (vault as unknown as { read: typeof originalRead }).read = originalRead;
        }
    });
});
