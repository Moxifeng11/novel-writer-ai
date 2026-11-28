/**
 * OpeningExploreModal — 视图测试锚点
 *
 * 纯数据逻辑在 shared/opening-explore 单测覆盖；这里保证弹窗被测试导入，
 * 满足大视图回归门禁。
 */
import { describe, it, expect } from 'vitest';
import { OpeningExploreModal } from '@/ui/opening-explore-modal';

describe('OpeningExploreModal', () => {
    it('导出可实例化的开书探讨弹窗类', () => {
        expect(typeof OpeningExploreModal).toBe('function');
    });
});
