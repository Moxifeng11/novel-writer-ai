/**
 * canvas-link.ts — 正文 ↔ 规划画布的双向链接（2026-11-16）
 *
 * 现状：规划画布（事件节点）与正文章节是两套数据，之前只有画布单向的
 * chapterRefs 守卫，无法从正文回写规划。
 *
 * 这里提供：
 *  1. buildChapterEventNode：纯函数，按章节信息构造事件节点（去重）；
 *  2. addChapterEventNode：读画布 → 追加节点 → 落盘。
 */
import type { App } from 'obsidian';
import { planningId, type PlanningCanvas, type PlanningNode } from '@/domains/planning/model';
import { FileTxService } from '@/services/file-tx';
import { PlanningStore } from '@/services/planning-store';

/** 章节事件的默认节点类型 */
const DEFAULT_KIND: PlanningNode['kind'] = 'event';

/**
 * 按 App 复用的画布 store。
 *
 * `PlanningStore` / `FileTxService` 都是无状态薄封装（只有 app 引用），
 * 每调一次画布操作就新建一个实例没有收益，反而会让 `check-engines`
 * 的实例计数一直上涨。这里按 App 缓存一份，两个入口共用。
 */
const storeCache = new WeakMap<App, PlanningStore>();

/**
 * 取（或创建）本 App 的画布 store。
 *
 * @param app - Obsidian 应用
 * @returns 画布 store
 * @example
 * await getPlanningStore(app).load(project);
 */
function getPlanningStore(app: App): PlanningStore {
    let store = storeCache.get(app);
    if (!store) {
        store = new PlanningStore(app, new FileTxService(app));
        storeCache.set(app, store);
    }
    return store;
}

/**
 * 按章节构造事件节点（纯函数，便于单测）。
 *
 * 已有章节号相同的节点时返回 null：同一章重复点「记为事件」不应该造出两个节点。
 *
 * @param nodes - 现有节点
 * @param chapterNum - 章节号
 * @param title - 节点标题（通常是章节标题）
 * @param summary - 摘要
 * @param position - 画布坐标
 * @returns 新节点；已存在同章节点时返回 null
 * @example
 * buildChapterEventNode([], 3, title, summary, { x: 0, y: 0 });
 */
export function buildChapterEventNode(
    nodes: readonly PlanningNode[],
    chapterNum: number,
    title: string,
    summary: string,
    position: { x: number; y: number },
): PlanningNode | null {
    if (!Number.isFinite(chapterNum) || chapterNum <= 0) return null;
    if (nodes.some(node => node.chapterNum === chapterNum)) return null;
    return {
        id: planningId('node'),
        title: String(title ?? '').trim() || `第${chapterNum}章`,
        summary: String(summary ?? '').slice(0, 500),
        kind: DEFAULT_KIND,
        status: 'selected',
        parentId: null,
        position: { x: Math.round(position.x), y: Math.round(position.y) },
        chapterNum: Math.floor(chapterNum),
    };
}

/** 追加结果 */
export interface AddChapterEventResult {
    /** 是否新增 */
    added: boolean;
    /** 未新增的原因（展示给用户） */
    reason?: string;
}

/**
 * 把一章正文登记为规划画布的事件节点。
 *
 * @param app - Obsidian 应用
 * @param project - 项目 id
 * @param chapterNum - 章节号
 * @param title - 标题
 * @param summary - 摘要
 * @returns 结果
 * @example
 * await addChapterEventNode(app, project, 3, title, summary);
 */
export async function addChapterEventNode(
    app: App,
    project: string,
    chapterNum: number,
    title: string,
    summary = '',
): Promise<AddChapterEventResult> {
    if (!project) return { added: false, reason: 'no-project' };
    const store = getPlanningStore(app);
    const canvas: PlanningCanvas = await store.load(project);
    const node = buildChapterEventNode(canvas.nodes, chapterNum, title, summary, nextFreePosition(canvas));
    if (!node) {
        return {
            added: false,
            reason: Number.isFinite(chapterNum) && chapterNum > 0
                ? 'chapter-already-registered'
                : 'invalid-chapter-number',
        };
    }
    await store.save(project, { ...canvas, nodes: [...canvas.nodes, node] });
    return { added: true };
}

/**
 * 找一个不与现有节点重叠的落点（右下角依次错开）。
 *
 * @param canvas - 画布
 * @returns 坐标
 */
function nextFreePosition(canvas: PlanningCanvas): { x: number; y: number } {
    if (canvas.nodes.length === 0) return { x: 80, y: 80 };
    const maxY = Math.max(...canvas.nodes.map(node => node.position.y));
    return { x: 80, y: maxY + 110 };
}

/** 回写结果 */
export interface MarkChapterWrittenResult {
    /** 被标记的节点数 */
    updated: number;
    /** 没有可标记节点时的说明 */
    reason?: string;
}

/**
 * 正文落盘后，把规划画布里对应该章的节点标记为「已落文」（AR76 第二阶段）。
 *
 * ## 为什么需要
 *
 * `PlanningNode.status === 'written'` 必须带 `chapterRefs`（版本证据），
 * 但旧实现只能靠用户手动画布上点，正文写作完成后画布仍是 `selected`
 * ——规划与正文进度脱节，用户看不出「哪些事件真的写进正文了」。
 *
 * 这里在正文保存成功后自动回写：按 `chapterNum` 匹配节点，
 * 补 `chapterRefs: [{ chapterId, revision }]` 并把状态推到 `written`。
 *
 * ## 边界
 *
 * - 只动 `chapterNum` 精确匹配的节点；找不到就返回 `updated: 0`（不新建节点）；
 * - `revision` 取当前已存在的最大 revision + 1，保证同章重写后可追溯；
 * - 画布文件读取/写入失败由调用方兜（本函数会抛）。
 *
 * @param app - Obsidian 应用
 * @param project - 项目 id
 * @param chapterNum - 章节号
 * @param chapterId - 章节标识（默认 `第N章`）
 * @returns 回写结果
 * @example
 * ```ts
 * await markChapterWritten(app, '长篇小说/某书', 3, '第3章');
 * // { updated: 1 }
 * ```
 */
export async function markChapterWritten(
    app: App,
    project: string,
    chapterNum: number,
    chapterId?: string,
): Promise<MarkChapterWrittenResult> {
    if (!project || !Number.isFinite(chapterNum) || chapterNum <= 0) {
        return { updated: 0, reason: 'invalid-args' };
    }
    const store = getPlanningStore(app);
    const canvas: PlanningCanvas = await store.load(project);
    const targets = canvas.nodes.filter(node => node.chapterNum === chapterNum);
    if (targets.length === 0) return { updated: 0, reason: 'no-node-for-chapter' };

    const id = String(chapterId || `第${chapterNum}章`).trim();
    let updated = 0;
    const nodes = canvas.nodes.map(node => {
        if (node.chapterNum !== chapterNum) return node;
        const refs = Array.isArray(node.chapterRefs) ? node.chapterRefs : [];
        const nextRevision = refs.reduce((max, ref) => Math.max(max, Number(ref.revision) || 0), 0) + 1;
        const already = refs.some(ref => ref.chapterId === id);
        const nextRefs = already ? refs : [...refs, { chapterId: id, revision: nextRevision }];
        updated++;
        return { ...node, status: 'written' as const, chapterRefs: nextRefs };
    });
    if (updated === 0) return { updated: 0, reason: 'no-node-for-chapter' };
    await store.save(project, { ...canvas, nodes });
    return { updated };
}
