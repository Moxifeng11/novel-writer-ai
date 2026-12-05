/**
 * AR48 缺陷 64：规划画布读坏/读失败被当空画布，一次写入静默覆盖整张画布。
 *
 * 复现（用户在 Obsidian 里的真实操作）：
 * 1. 协同写作 →「记为事件」→ `addChapterEventNode`：`store.load()` 读 `画布.json`，
 *    损坏时返回 `emptyCanvas()` → `store.save({空画布 + 新节点})` 整份覆盖，
 *    用户此前所有节点/连线/备注永久丢失且无留档。
 * 2. 规划画布视图里拖动/改状态 → `PlanningCanvasView.persist()` → 同样基于
 *    `store.load()` 的空画布覆盖写。
 *
 * `PlanningStore.load()` 的「损坏返回空画布」对**只读展示**是合理降级（视图可以空态），
 * 但写入口必须先区分「不存在 / 读失败 / 解析失败 / 结构非法」，否则降级值会被当成
 * 真实快照写回去。修复口径与 AR42–AR46 一致：解析失败先留档 `.corrupt-<ts>.json`
 * 再重建；文件存在但读不出、或留档失败时抛错中止写入，原文件不动。
 */
import { describe, expect, it } from 'vitest';
import { App, Vault } from 'obsidian';
import { PlanningStore } from '@/services/planning-store';
import { FileTxService } from '@/services/file-tx';
import { PLANNING_CANVAS_VERSION, type PlanningCanvas, type PlanningNode } from '@/domains/planning/model';
import { pjPlanningCanvasFile } from '@/shared/paths';
import { addChapterEventNode } from '@/ui/planning/canvas-link';

const PROJECT = '长篇小说/画布测试';
const CANVAS_PATH = pjPlanningCanvasFile(PROJECT);

/** 测试辅助接口：mock Vault 暴露的种子/读取方法（与 file-tx 测试同口径） */
interface MockVault extends Vault {
    _seedFile(path: string, content: string): unknown;
    readByPath(path: string): Promise<string>;
    _store: Map<string, string>;
}

function makeApp(): { app: App; vault: MockVault } {
    const vault = new Vault() as MockVault;
    const app = new App();
    app.vault = vault;
    return { app, vault };
}

/** 已落盘文件路径（含留档 .corrupt-*） */
function listPaths(vault: MockVault): string[] {
    return Array.from(vault._store.keys());
}

function node(id: string, chapterNum: number): PlanningNode {
    return {
        id,
        title: `第${chapterNum}章`,
        summary: '',
        kind: 'event',
        status: 'idea',
        parentId: null,
        position: { x: 0, y: chapterNum * 100 },
        chapterNum,
    };
}

/** 用户已有的一张完整画布：3 个节点 + 1 条连线 + 1 条备注 */
function existingCanvas(): PlanningCanvas {
    return {
        version: PLANNING_CANVAS_VERSION,
        updatedAt: 1_700_000_000_000,
        nodes: [node('n1', 1), node('n2', 2), node('n3', 3)],
        edges: [{ id: 'e1', from: 'n1', to: 'n2', type: 'next' }],
        notes: [{ id: 'note1', text: '第二卷要提速', position: { x: 10, y: 20 } }],
    };
}

const makeStore = (app: App): PlanningStore => new PlanningStore(app, new FileTxService(app));

describe('AR48 规划画布损坏时写入口不得整份覆盖（缺陷 64）', () => {
    it('正常画布：load 返回原样（基准）', async () => {
        const { app, vault } = makeApp();
        vault._seedFile(CANVAS_PATH, JSON.stringify(existingCanvas(), null, 2));
        const canvas = await makeStore(app).load(PROJECT);
        expect(canvas.nodes.map(n => n.id)).toEqual(['n1', 'n2', 'n3']);
        expect(canvas.edges).toHaveLength(1);
        expect(canvas.notes).toHaveLength(1);
    });

    it('截断 JSON：一次写入不得把 3 个节点洗成 1 个（留档后重建）', async () => {
        const { app, vault } = makeApp();
        const raw = JSON.stringify(existingCanvas(), null, 2).slice(0, 120);
        vault._seedFile(CANVAS_PATH, raw);

        const result = await addChapterEventNode(app, PROJECT, 9, '第九章', '');
        expect(result.added).toBe(true);

        const written = JSON.parse(await vault.readByPath(CANVAS_PATH)) as PlanningCanvas;
        // 新节点写进去了，且原损坏原文留档可抢救
        expect(written.nodes.map(n => n.chapterNum)).toContain(9);
        const files = listPaths(vault);
        const archive = files.find(p => p.startsWith(`${CANVAS_PATH}.corrupt-`));
        expect(archive).toBeTruthy();
        expect(await vault.readByPath(archive!)).toBe(raw);
    });

    it('version 不符（旧/新格式）：留档后重建，不是在原文件上直接洗掉', async () => {
        const { app, vault } = makeApp();
        const raw = JSON.stringify({ ...existingCanvas(), version: 999 }, null, 2);
        vault._seedFile(CANVAS_PATH, raw);

        const result = await addChapterEventNode(app, PROJECT, 9, '第九章', '');
        expect(result.added).toBe(true);

        const files = listPaths(vault);
        expect(files.some(p => p.startsWith(`${CANVAS_PATH}.corrupt-`))).toBe(true);
        const written = JSON.parse(await vault.readByPath(CANVAS_PATH)) as PlanningCanvas;
        expect(written.version).toBe(PLANNING_CANVAS_VERSION);
    });

    it('nodes 非数组（结构非法）：留档后重建', async () => {
        const { app, vault } = makeApp();
        const raw = JSON.stringify({ version: PLANNING_CANVAS_VERSION, nodes: '不是数组' }, null, 2);
        vault._seedFile(CANVAS_PATH, raw);

        await expect(makeStore(app).save(PROJECT, existingCanvas())).resolves.toBeTruthy();

        const files = listPaths(vault);
        expect(files.some(p => p.startsWith(`${CANVAS_PATH}.corrupt-`))).toBe(true);
        expect(await vault.readByPath(files.find(p => p.startsWith(`${CANVAS_PATH}.corrupt-`))!)).toBe(raw);
    });

    it('文件存在但读不出：中止写入、原文件保持原样、不产生新节点', async () => {
        const { app, vault } = makeApp();
        const raw = JSON.stringify(existingCanvas(), null, 2);
        vault._seedFile(CANVAS_PATH, raw);
        const originalRead = vault.read;
        (vault as unknown as { read: (f: unknown) => Promise<string> }).read = async () => {
            throw new Error('EACCES 权限不足');
        };
        try {
            // 读不出 ≠ 空画布：必须抛错中止，由调用方提示失败（视图/协同写作已有 try/catch）
            await expect(addChapterEventNode(app, PROJECT, 9, '第九章', '')).rejects.toThrow();
            expect(await vault.readByPath(CANVAS_PATH)).toBe(raw);
        } finally {
            (vault as unknown as { read: typeof originalRead }).read = originalRead;
        }
    });

    it('留档失败时不得重建（宁可本次保存失败，也不覆盖可抢救数据）', async () => {
        const { app, vault } = makeApp();
        const raw = '{ 截断的 JSON';
        vault._seedFile(CANVAS_PATH, raw);
        const fileTx = {
            run: async () => { throw new Error('不应被调用'); },
        } as unknown as FileTxService;
        const adapter = vault.adapter as unknown as { write: (p: string, c: string) => Promise<void> };
        const originalWrite = adapter.write;
        adapter.write = async (path: string, content: string) => {
            if (path.includes('.corrupt-')) throw new Error('留档写失败');
            return originalWrite.call(adapter, path, content);
        };
        try {
            await expect(makeStore(app).save(PROJECT, existingCanvas())).rejects.toThrow();
            expect(await vault.readByPath(CANVAS_PATH)).toBe(raw);
        } finally {
            adapter.write = originalWrite;
            expect(fileTx).toBeTruthy();
        }
    });

    it('视图 persist 路径：损坏画布上拖一次节点不得洗掉原节点（通过 store.save 同口径）', async () => {
        const { app, vault } = makeApp();
        const raw = JSON.stringify({ version: PLANNING_CANVAS_VERSION, nodes: '不是数组' }, null, 2);
        vault._seedFile(CANVAS_PATH, raw);
        // 视图从 load 拿到的是「结构非法→空画布」，随后 persist 会 save
        const canvas = await makeStore(app).load(PROJECT);
        expect(canvas.nodes).toEqual([]);
        await makeStore(app).save(PROJECT, { ...canvas, nodes: [node('n1', 1)] });
        const files = listPaths(vault);
        expect(files.some(p => p.startsWith(`${CANVAS_PATH}.corrupt-`))).toBe(true);
    });
});
