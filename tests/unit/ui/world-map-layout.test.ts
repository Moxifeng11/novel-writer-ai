/**
 * world-map-layout — 世界地图网络布局纯函数
 *
 * 验收：单根居中、子节点按深度成环、断链/环不丢节点、边与父关系一致。
 */
import { describe, it, expect } from 'vitest';
import { layoutMapGraph, MAP_GRAPH_HEIGHT, MAP_GRAPH_WIDTH } from '../../../ui/world-map-layout';

describe('world-map-layout', () => {
    it('单根居中，子节点按深度向外展开', () => {
        const layout = layoutMapGraph([
            { id: '世界', name: '世界', parentId: null },
            { id: '山门', name: '山门', parentId: '世界' },
            { id: '藏经阁', name: '藏经阁', parentId: '山门' },
        ]);
        const root = layout.points.find((point) => point.id === '世界');
        const door = layout.points.find((point) => point.id === '山门');
        const library = layout.points.find((point) => point.id === '藏经阁');
        expect(root).toMatchObject({ x: MAP_GRAPH_WIDTH / 2, y: MAP_GRAPH_HEIGHT / 2, depth: 0 });
        expect(door?.depth).toBe(1);
        expect(library?.depth).toBe(2);
        const rootDistance = Math.hypot((door?.x ?? 0) - (root?.x ?? 0), (door?.y ?? 0) - (root?.y ?? 0));
        const childDistance = Math.hypot((library?.x ?? 0) - (root?.x ?? 0), (library?.y ?? 0) - (root?.y ?? 0));
        expect(rootDistance).toBeGreaterThan(0);
        expect(childDistance).toBeGreaterThan(rootDistance);
    });

    it('断链父节点当作根，边只连真实父节点', () => {
        const layout = layoutMapGraph([
            { id: '孤儿', name: '孤儿', parentId: '不存在' },
            { id: '子', name: '子', parentId: '孤儿' },
        ]);
        expect(layout.points).toHaveLength(2);
        expect(layout.points.find((point) => point.id === '孤儿')?.depth).toBe(0);
        expect(layout.edges).toEqual([{ from: '孤儿', to: '子' }]);
    });

    it('环不导致丢节点或死循环', () => {
        const layout = layoutMapGraph([
            { id: 'A', name: 'A', parentId: 'B' },
            { id: 'B', name: 'B', parentId: 'A' },
            { id: 'C', name: 'C', parentId: null },
        ]);
        expect(layout.points).toHaveLength(3);
        expect(new Set(layout.points.map((point) => point.id)).size).toBe(3);
    });

    it('多根分布在内圈且都在画布内', () => {
        const layout = layoutMapGraph([
            { id: '东', name: '东', parentId: null },
            { id: '西', name: '西', parentId: null },
        ]);
        for (const point of layout.points) {
            expect(point.x).toBeGreaterThanOrEqual(0);
            expect(point.x).toBeLessThanOrEqual(MAP_GRAPH_WIDTH);
            expect(point.y).toBeGreaterThanOrEqual(0);
            expect(point.y).toBeLessThanOrEqual(MAP_GRAPH_HEIGHT);
        }
        expect(layout.points[0].x).not.toBe(layout.points[1].x);
    });
});
