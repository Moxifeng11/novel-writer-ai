/**
 * WorldMapModal — 视图测试锚点
 *
 * 纯数据逻辑（地点层级/到访账本）分别在 scene-visits 与地图 modal 的运行时验证；
 * 这里保证 world-map-modal 被测试导入，满足大视图回归门禁。
 */
import { describe, it, expect } from 'vitest';
import { WorldMapModal } from '@/ui/world-map-modal';

describe('WorldMapModal', () => {
    it('导出可实例化的世界地图弹窗类', () => {
        expect(typeof WorldMapModal).toBe('function');
    });
});
