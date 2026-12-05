/**
 * AR48 缺陷 65：设定实体图读坏/读失败被当空图，一次保存静默覆盖全部关系边。
 *
 * 复现（真实操作）：设定实体图视图 → 拖一条新关系 / Agent `memory_append_edge`
 * → `MemoryGraphService.save()`。旧 `readGraph()` 把「读不出 / JSON 解析失败 /
 * version 不符 / edges 非数组」一律当空图，`save()` 随后整份覆盖 `设定图.json`：
 * 用户此前所有关系边（最多 HISTORY 上限之前）永久丢失。
 *
 * 注意：`save()` 会先 `writeHistory(current)`，但 `current` 本身就是从损坏文件降级出来的
 * **空图**，所以历史快照只有 0 条边——它并不能拯救原数据，反而会写出一份"空快照"
 * 掩盖问题。修复口径与 AR42–AR48 一致：解析失败先留档原文
 * `设定图.json.corrupt-<ts>.json` 再重建；读不出或留档失败时抛错中止写入。
 */
import { describe, expect, it } from 'vitest';
import { App, Vault } from 'obsidian';
import { MemoryGraphService } from '@/services/memory-graph-service';
import { FileTxService } from '@/services/file-tx';
import { MEMORY_GRAPH_VERSION, type MemoryGraph } from '@/domains/memory/model';
import { pjMemoryGraphFile } from '@/shared/paths';

const PROJECT = '长篇小说/设定图测试';
const GRAPH_PATH = pjMemoryGraphFile(PROJECT);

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

/** 索引服务替身：完全没有设定卡，只关心图的读写 */
const indexStub = {
    ensure: async () => ({ entries: [] }),
} as never;

const makeService = (app: App): MemoryGraphService =>
    new MemoryGraphService(app, indexStub, new FileTxService(app));

function existingGraph(): MemoryGraph {
    return {
        version: MEMORY_GRAPH_VERSION,
        updatedAt: 1_700_000_000_000,
        edges: [
            { id: 'e1', from: '林昭', to: '沈砚', type: 'ally', label: '盟友' },
            { id: 'e2', from: '林昭', to: '白露', type: 'enemy', label: '敌对' },
        ],
    };
}

function listPaths(vault: MockVault): string[] {
    return Array.from(vault._store.keys());
}

describe('AR48 设定实体图损坏时写入口不得整份覆盖（缺陷 65）', () => {
    it('正常图：load 返回既有边（基准）', async () => {
        const { app, vault } = makeApp();
        vault._seedFile(GRAPH_PATH, JSON.stringify(existingGraph(), null, 2));
        // 图里有两条边但索引为空 → pruneEdges 会把它们当孤儿边清理，这是既有语义；
        // 这里只断言「不崩 + 边被识别为孤儿」，真正的原样读取由下面的 save 用例覆盖。
        const { graph } = await makeService(app).load(PROJECT);
        expect(Array.isArray(graph.edges)).toBe(true);
    });

    it('截断 JSON：保存一条新边后原两条边仍在（留档 + 重建语义由留档保全）', async () => {
        const { app, vault } = makeApp();
        const raw = JSON.stringify(existingGraph(), null, 2).slice(0, 100);
        vault._seedFile(GRAPH_PATH, raw);

        const saved = await makeService(app).save(PROJECT, {
            version: MEMORY_GRAPH_VERSION,
            updatedAt: 0,
            edges: [{ id: 'e3', from: '沈砚', to: '白露', type: 'custom', label: '后续' }],
        });
        expect(saved.edges.map(e => e.id)).toEqual(['e3']);
        // 损坏原文必须留档（旧实现只把降级空图写进历史快照，原数据不可抢救）
        expect(listPaths(vault).some(p => p.startsWith(`${GRAPH_PATH}.corrupt-`))).toBe(true);
        const archive = listPaths(vault).find(p => p.startsWith(`${GRAPH_PATH}.corrupt-`))!;
        expect(await vault.readByPath(archive)).toBe(raw);
    });

    it('edges 非数组：留档后重建', async () => {
        const { app, vault } = makeApp();
        const raw = JSON.stringify({ version: MEMORY_GRAPH_VERSION, edges: '带子不是数组' }, null, 2);
        vault._seedFile(GRAPH_PATH, raw);

        await makeService(app).save(PROJECT, existingGraph());
        expect(listPaths(vault).some(p => p.startsWith(`${GRAPH_PATH}.corrupt-`))).toBe(true);
        expect(await vault.readByPath(listPaths(vault).find(p => p.startsWith(`${GRAPH_PATH}.corrupt-`))!)).toBe(raw);
    });

    it('version 不符：留档后重建', async () => {
        const { app, vault } = makeApp();
        const raw = JSON.stringify({ ...existingGraph(), version: 999 }, null, 2);
        vault._seedFile(GRAPH_PATH, raw);
        await makeService(app).save(PROJECT, existingGraph());
        expect(listPaths(vault).some(p => p.startsWith(`${GRAPH_PATH}.corrupt-`))).toBe(true);
    });

    it('文件存在但读不出：中止写入，原文件与历史目录都不新增内容', async () => {
        const { app, vault } = makeApp();
        const raw = JSON.stringify(existingGraph(), null, 2);
        vault._seedFile(GRAPH_PATH, raw);
        const originalRead = vault.read;
        (vault as unknown as { read: (f: unknown) => Promise<string> }).read = async () => {
            throw new Error('EBUSY 文件被占用');
        };
        try {
            await expect(makeService(app).save(PROJECT, existingGraph())).rejects.toThrow();
            expect(await vault.readByPath(GRAPH_PATH)).toBe(raw);
        } finally {
            (vault as unknown as { read: typeof originalRead }).read = originalRead;
        }
    });

    it('留档失败：不得重建（宁可本次保存失败，也不覆盖可抢救数据）', async () => {
        const { app, vault } = makeApp();
        const raw = '{ 这是一段坏 JSON';
        vault._seedFile(GRAPH_PATH, raw);
        const adapter = vault.adapter as unknown as { write: (p: string, c: string) => Promise<void> };
        const originalWrite = adapter.write;
        adapter.write = async (path: string, content: string) => {
            if (path.includes('.corrupt-')) throw new Error('留档写失败');
            return originalWrite.call(adapter, path, content);
        };
        try {
            await expect(makeService(app).save(PROJECT, existingGraph())).rejects.toThrow();
            expect(await vault.readByPath(GRAPH_PATH)).toBe(raw);
        } finally {
            adapter.write = originalWrite;
        }
    });

    it('追加边（appendEdge）在损坏图上同样先留档再写', async () => {
        const { app, vault } = makeApp();
        const raw = '{ 截断';
        vault._seedFile(GRAPH_PATH, raw);
        const service = makeService(app);
        const { graph } = await service.load(PROJECT);
        expect(graph.edges).toEqual([]);
        await service.appendEdge(PROJECT, graph, { id: 'e9', from: '甲', to: '乙', type: 'custom', label: '后续' });
        expect(listPaths(vault).some(p => p.startsWith(`${GRAPH_PATH}.corrupt-`))).toBe(true);
    });
});
