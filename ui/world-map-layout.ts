/**
 * world-map-layout.ts — 世界地图网络布局（纯函数）
 *
 * 云笔故事地图支持「层级布局 / 网络布局」。本仓的层级视图是 DOM 树，
 * 网络视图用 SVG：这里只算坐标，不碰 DOM，便于单测。
 *
 * 布局规则：按父子关系做径向层级——
 * - 单根：根在圆心，子节点按子树叶子数分配扇区；
 * - 多根：根分布在内圈，子节点落在各自扇区；
 * - 断链/环：当作根处理，保证每个节点都有坐标。
 */

/** 布局输入节点 */
export interface MapGraphNodeInput {
    /** 唯一 ID（用地点名） */
    id: string;
    /** 显示名 */
    name: string;
    /** 父节点 ID；null/找不到 = 根 */
    parentId: string | null;
}

/** 布局输出点 */
export interface MapGraphPoint {
    id: string;
    name: string;
    x: number;
    y: number;
    /** 层级深度（根=0） */
    depth: number;
    parentId: string | null;
}

/** 布局结果 */
export interface MapGraphLayout {
    width: number;
    height: number;
    points: MapGraphPoint[];
    edges: Array<{ from: string; to: string }>;
    maxDepth: number;
}

/** 画布默认宽度（SVG viewBox 坐标系） */
export const MAP_GRAPH_WIDTH = 1000;

/** 画布默认高度（SVG viewBox 坐标系） */
export const MAP_GRAPH_HEIGHT = 680;

/**
 * 计算径向层级布局。
 *
 * @param nodes - 节点（父子关系）
 * @param width - 画布宽
 * @param height - 画布高
 * @returns 坐标、边与最大深度
 * @example
 * const layout = layoutMapGraph([{ id: '山门', name: '山门', parentId: null }]);
 * layout.points[0].x // 500
 */
export function layoutMapGraph(
    nodes: readonly MapGraphNodeInput[],
    width = MAP_GRAPH_WIDTH,
    height = MAP_GRAPH_HEIGHT,
): MapGraphLayout {
    const byId = new Map<string, MapGraphNodeInput>();
    for (const node of nodes) {
        if (node && node.id) byId.set(node.id, node);
    }
    const children = new Map<string, MapGraphNodeInput[]>();
    const roots: MapGraphNodeInput[] = [];
    for (const node of byId.values()) {
        const parent = node.parentId && node.parentId !== node.id ? byId.get(node.parentId) : undefined;
        if (parent) {
            const list = children.get(parent.id) ?? [];
            list.push(node);
            children.set(parent.id, list);
        } else {
            roots.push(node);
        }
    }
    for (const list of children.values()) list.sort((a, b) => a.name.localeCompare(b.name));
    roots.sort((a, b) => a.name.localeCompare(b.name));

    // 环检测：顺着 parent 往上走，遇到已访问节点则把该节点当根
    const rootSet = new Set(roots.map((node) => node.id));
    for (const node of byId.values()) {
        if (rootSet.has(node.id)) continue;
        const seen = new Set<string>();
        let cursor: MapGraphNodeInput | undefined = node;
        while (cursor) {
            if (seen.has(cursor.id)) {
                roots.push(node);
                rootSet.add(node.id);
                break;
            }
            seen.add(cursor.id);
            cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
        }
    }

    const leafMemo = new Map<string, number>();
    const leafCount = (node: MapGraphNodeInput, guard = new Set<string>()): number => {
        const cached = leafMemo.get(node.id);
        if (cached !== undefined) return cached;
        if (guard.has(node.id)) return 1;
        guard.add(node.id);
        const kids = (children.get(node.id) ?? []).filter((kid) => !guard.has(kid.id));
        const count = kids.length === 0 ? 1 : kids.reduce((sum, kid) => sum + leafCount(kid, guard), 0);
        leafMemo.set(node.id, count);
        return count;
    };

    const centerX = width / 2;
    const centerY = height / 2;
    const inner = roots.length > 1 ? 92 : 0;
    const maxDepth = computeMaxDepth(roots, children);
    const ring = maxDepth > 0 ? (Math.min(width, height) / 2 - 72 - inner) / maxDepth : 0;
    const points: MapGraphPoint[] = [];
    const placed = new Set<string>();

    const place = (node: MapGraphNodeInput, depth: number, start: number, end: number): void => {
        if (placed.has(node.id)) return;
        placed.add(node.id);
        const angle = (start + end) / 2;
        const radius = depth === 0 ? (roots.length === 1 ? 0 : inner) : inner + depth * ring;
        points.push({
            id: node.id,
            name: node.name,
            x: centerX + Math.cos(angle) * radius,
            y: centerY + Math.sin(angle) * radius,
            depth,
            parentId: node.parentId,
        });
        const kids = (children.get(node.id) ?? []).filter((kid) => !placed.has(kid.id));
        if (kids.length === 0) return;
        const total = kids.reduce((sum, kid) => sum + leafCount(kid), 0) || 1;
        let cursor = start;
        for (const kid of kids) {
            const span = ((end - start) * leafCount(kid)) / total;
            place(kid, depth + 1, cursor, cursor + span);
            cursor += span;
        }
    };

    const totalLeaf = roots.reduce((sum, root) => sum + leafCount(root), 0) || 1;
    let rootCursor = -Math.PI / 2;
    for (const root of roots) {
        const span = (Math.PI * 2 * leafCount(root)) / totalLeaf;
        place(root, 0, rootCursor, rootCursor + span);
        rootCursor += span;
    }
    // 环内节点可能因 placed 被跳过；兜底放到内圈
    for (const node of byId.values()) {
        if (placed.has(node.id)) continue;
        const angle = (placed.size / Math.max(1, byId.size)) * Math.PI * 2;
        points.push({
            id: node.id,
            name: node.name,
            x: centerX + Math.cos(angle) * inner,
            y: centerY + Math.sin(angle) * inner,
            depth: 1,
            parentId: node.parentId,
        });
        placed.add(node.id);
    }

    const edges: Array<{ from: string; to: string }> = [];
    for (const node of byId.values()) {
        if (node.parentId && byId.has(node.parentId) && node.parentId !== node.id) {
            edges.push({ from: node.parentId, to: node.id });
        }
    }
    return { width, height, points, edges, maxDepth };
}

/** 最大深度（环安全） */
function computeMaxDepth(
    roots: readonly MapGraphNodeInput[],
    children: Map<string, MapGraphNodeInput[]>,
): number {
    let max = 0;
    const walk = (node: MapGraphNodeInput, depth: number, seen: Set<string>): void => {
        if (seen.has(node.id)) return;
        seen.add(node.id);
        max = Math.max(max, depth);
        for (const kid of children.get(node.id) ?? []) walk(kid, depth + 1, seen);
    };
    for (const root of roots) walk(root, 0, new Set<string>());
    return max;
}
