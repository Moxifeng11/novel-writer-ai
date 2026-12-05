/**
 * AR50 缺陷 67：设定实体图「恢复历史快照」与「重新扫描」失败时无任何反馈。
 *
 * 复现（真实操作）：
 * 1. 设定实体图视图 →「历史」→ 点某条快照的「恢复」→ `restoreSnapshot()` →
 *    `service.restoreHistory()` → `save()`。AR48 起写入口会在「设定图损坏 + 读不出/留档失败」
 *    时抛错，而 `restoreSnapshot()` **没有 try/catch**：Promise 拒绝无人处理
 *    （unhandled rejection），界面既没提示失败、列表也不刷新——用户以为点了没反应。
 * 2. 工具栏「重新扫描」→ `void this.reload().then(() => new Notice('✅ 已重新扫描设定卡片'))`：
 *    `reload()` 里 `service.load()` → `ProjectIndexService.ensure()` → `save(index)` 会写盘，
 *    一旦写盘失败（磁盘满/占用/权限）就抛错 → `.then` 不执行，既没有成功提示也没有失败提示。
 *
 * 修复后：两条路径都必须把失败变成用户可见的错误提示，且不产生未处理拒绝。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';

/** 捕获所有 Notice 文案（视图在模块加载时绑定 obsidian 的 Notice，只能 mock 模块） */
const notices: string[] = [];
vi.mock('obsidian', async (importOriginal) => {
    const actual = await importOriginal<typeof import('obsidian')>();
    class NoticeStub {
        constructor(message: string) { notices.push(String(message)); }
        setMessage(message: string): this { notices.push(String(message)); return this; }
        hide(): void { /* no-op */ }
    }
    return { ...actual, Notice: NoticeStub };
});

import { MemoryGraphView } from '@/ui/views/memory-graph-view';

type ViewInternals = {
    service: unknown;
    project: string;
    loadSeq: number;
    graph: unknown;
    history: unknown[];
    contentEl: unknown;
    render(): void;
    reload(): Promise<void>;
    rescan(): Promise<void>;
    restoreSnapshot(id: string): Promise<void>;
};

/** 造一个只带被测字段的视图实例（跳过 ItemView 构造与 DOM） */
function makeView(service: unknown, project = '长篇小说/测试'): ViewInternals {
    const view = Object.create(MemoryGraphView.prototype) as ViewInternals;
    view.service = service;
    view.project = project;
    view.loadSeq = 0;
    view.graph = null;
    view.history = [];
    view.contentEl = {
        empty() { /* no-op */ },
        createEl() { return { addClass() { /* no-op */ }, createEl() { return {}; } }; },
    };
    view.render = () => undefined;
    return view;
}

beforeEach(() => { notices.length = 0; });

describe('AR50 设定实体图失败必须有用户可见反馈（缺陷 67）', () => {
    it('恢复快照时 save 抛错 → 有错误提示，不产生 unhandled rejection', async () => {
        const service = {
            restoreHistory: vi.fn(async () => { throw new Error('Setting graph is corrupt and archiving failed'); }),
            listHistory: vi.fn(async () => []),
        };
        const view = makeView(service);
        await expect(view.restoreSnapshot('snap-1')).resolves.toBeUndefined();
        expect(notices.length).toBeGreaterThan(0);
        expect(notices.join('\n')).toContain('恢复');
    });

    it('恢复快照成功时仍提示已恢复（回归：不要把所有情况都报失败）', async () => {
        const service = {
            restoreHistory: vi.fn(async () => ({ version: 1, updatedAt: 1, edges: [] })),
            listHistory: vi.fn(async () => []),
        };
        const view = makeView(service);
        await view.restoreSnapshot('snap-1');
        expect(notices.join('\n')).toContain('恢复');
        expect(notices.join('\n')).not.toContain('失败');
    });

    it('刷新历史列表失败也有提示且不泄漏拒绝', async () => {
        const service = {
            restoreHistory: vi.fn(async () => ({ version: 1, updatedAt: 1, edges: [] })),
            listHistory: vi.fn(async () => { throw new Error('list boom'); }),
        };
        const view = makeView(service);
        await expect(view.restoreSnapshot('snap-1')).resolves.toBeUndefined();
        expect(notices.join('\n')).toContain('失败');
    });

    it('重新扫描时 service.load 抛错 → 有错误提示，不是静默 .then 不执行', async () => {
        const service = {
            load: vi.fn(async () => { throw new Error('索引写入失败：磁盘已满'); }),
            listHistory: vi.fn(async () => []),
        };
        const view = makeView(service);
        await expect(view.rescan()).resolves.toBeUndefined();
        expect(notices.length).toBeGreaterThan(0);
        expect(notices.join('\n')).toContain('扫描');
    });

    it('重新扫描成功时提示已扫描（回归）', async () => {
        const service = {
            load: vi.fn(async () => ({ cards: [], graph: { version: 1, updatedAt: 1, edges: [] } })),
            listHistory: vi.fn(async () => []),
        };
        const view = makeView(service);
        await view.rescan();
        expect(notices.join('\n')).toContain('已重新扫描');
    });
});
