/**
 * memory-context.test.ts — 「本章优先」偏好排序
 *
 * 偏好本身是项目级数据，章级上下文只做排序：近期使用置顶，
 * 同窗口内按更新时间/使用次数/置信度降序；不删除任何项目偏好。
 */
import { describe, expect, it } from 'vitest';
import {
    isRecentlyUsed,
    RECENT_MEMORY_WINDOW_MS,
    sortPreferencesForChapter,
} from '@/ui/cowrite/memory-context';

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

describe('isRecentlyUsed', () => {
    it('窗口内为近期，超窗为历史', () => {
        expect(isRecentlyUsed({ lastUpdated: NOW - DAY }, NOW)).toBe(true);
        expect(isRecentlyUsed({ lastUpdated: NOW - RECENT_MEMORY_WINDOW_MS }, NOW)).toBe(true);
        expect(isRecentlyUsed({ lastUpdated: NOW - RECENT_MEMORY_WINDOW_MS - 1 }, NOW)).toBe(false);
    });

    it('缺失/零时间戳不算近期', () => {
        expect(isRecentlyUsed({}, NOW)).toBe(false);
        expect(isRecentlyUsed({ lastUpdated: 0 }, NOW)).toBe(false);
    });

    it('窗口可配置：0 表示不启用，自定义天数按传入窗口判断', () => {
        expect(isRecentlyUsed({ lastUpdated: NOW - 1000 }, NOW, 0)).toBe(false);
        expect(isRecentlyUsed({ lastUpdated: NOW - 2 * DAY }, NOW, DAY)).toBe(false);
        expect(isRecentlyUsed({ lastUpdated: NOW - 1000 }, NOW, DAY)).toBe(true);
    });
});

describe('sortPreferencesForChapter', () => {
    it('近期使用置顶，即使置信度更低', () => {
        const sorted = sortPreferencesForChapter([
            { key: 'old-high', confidence: 0.99, lastUpdated: NOW - 30 * DAY },
            { key: 'recent-low', confidence: 0.4, lastUpdated: NOW - DAY },
        ], NOW);
        expect(sorted.map(p => p.key)).toEqual(['recent-low', 'old-high']);
    });

    it('同窗口内按更新时间、使用次数、置信度依次降序', () => {
        const sorted = sortPreferencesForChapter([
            { key: 'a', lastUpdated: NOW - 2 * DAY, usageCount: 1, confidence: 0.9 },
            { key: 'b', lastUpdated: NOW - DAY, usageCount: 1, confidence: 0.5 },
            { key: 'c', lastUpdated: NOW - 2 * DAY, usageCount: 5, confidence: 0.5 },
            { key: 'd', lastUpdated: NOW - 2 * DAY, usageCount: 1, confidence: 0.95 },
        ], NOW);
        expect(sorted.map(p => p.key)).toEqual(['b', 'c', 'd', 'a']);
    });

    it('返回新数组，不修改入参', () => {
        const input = [{ key: 'a', lastUpdated: NOW - 30 * DAY }];
        const sorted = sortPreferencesForChapter(input, NOW);
        expect(sorted).not.toBe(input);
        expect(input.map(p => p.key)).toEqual(['a']);
    });

    it('窗口为 0 时不置顶近期项，纯按更新时间排序', () => {
        const sorted = sortPreferencesForChapter([
            { key: 'older-recent', confidence: 0.9, lastUpdated: NOW - DAY },
            { key: 'newer-old', confidence: 0.1, lastUpdated: NOW - 2 * DAY },
        ], NOW, 0);
        expect(sorted.map(p => p.key)).toEqual(['older-recent', 'newer-old']);
    });
});
