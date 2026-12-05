/**
 * AR51 缺陷 68：场景覆盖账本「读 → 合并 → 覆盖写」没有串行化，并发两次记录丢一条。
 *
 * 复现（真实操作）：逐场生成（`generateChapterBySceneLoop`）与批量/多窗口场景下，
 * 两次 `recordCoverage()` 可能同时在途（例如批量逐场生成两章，或用户在两个窗口同时跑）。
 * 旧实现每次都是：
 *   1. `loadLedgerForWrite()` 读磁盘（得到同一份旧快照）
 *   2. `{ ...existing, [本章]: record }` 在内存合并
 *   3. 整份覆盖写
 * 两次并发读到的 `existing` 相同，后写者覆盖先写者 —— 第一章的记录静默消失。
 *
 * 仓库已有 `shared/write-lock.ts` 的 `withWriteLock`（AR45 的 ID 登记表、语料库、
 * 读者互动、质量面板等「读改写」存储都靠它串行化），这里漏了。
 */
import { describe, expect, it } from 'vitest';
import { App, Vault } from 'obsidian';
import { SceneRetrievalService } from '@/services/scene-retrieval-service';
import type { SceneInjectionStat } from '@/services/scene-retrieval-service';

const PROJECT = '长篇小说/并发测试';
const LEDGER_PATH = `${PROJECT}/04-项目总控/注入账本/场景覆盖.json`;

function make(): { service: SceneRetrievalService; vault: Vault } {
    const vault = new Vault();
    const app = new App();
    app.vault = vault;
    const service = new SceneRetrievalService(app, async (name) => `CHR-${name}`);
    return { service, vault };
}

function stat(scene: number): SceneInjectionStat {
    return { scene, chars: 300, resolvedCount: 1, missing: [], hinted: false };
}

describe('AR51 场景覆盖账本并发写入必须串行化（缺陷 68）', () => {
    it('并发记录两章：两条都要保留（旧实现丢一条）', async () => {
        const { service } = make();
        await Promise.all([
            service.recordCoverage(PROJECT, '第1章', [stat(1)]),
            service.recordCoverage(PROJECT, '第2章', [stat(1)]),
        ]);
        const ledger = await service.readCoverage(PROJECT);
        expect(Object.keys(ledger).sort()).toEqual(['第1章', '第2章']);
    });

    it('并发记录五章：五条都要保留', async () => {
        const { service } = make();
        const chapters = ['第1章', '第2章', '第3章', '第4章', '第5章'];
        await Promise.all(chapters.map(name => service.recordCoverage(PROJECT, name, [stat(1)])));
        const ledger = await service.readCoverage(PROJECT);
        expect(Object.keys(ledger).sort()).toEqual([...chapters].sort());
    });

    it('并发写入同一章：不产生损坏、最后一条完整可读', async () => {
        const { service } = make();
        await Promise.all([
            service.recordCoverage(PROJECT, '第1章', [stat(1), stat(2)]),
            service.recordCoverage(PROJECT, '第1章', [stat(1), stat(2), stat(3)]),
        ]);
        const ledger = await service.readCoverage(PROJECT);
        expect(ledger['第1章']).toBeTruthy();
        expect(ledger['第1章'].scenes.length).toBeGreaterThanOrEqual(2);
    });

    it('串行写入仍正常（回归）', async () => {
        const { service } = make();
        await service.recordCoverage(PROJECT, '第1章', [stat(1)]);
        await service.recordCoverage(PROJECT, '第2章', [stat(1)]);
        const ledger = await service.readCoverage(PROJECT);
        expect(Object.keys(ledger)).toHaveLength(2);
    });
});
