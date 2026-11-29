/**
 * memory-context.ts — 记忆管理的「本章优先」排序
 *
 * 偏好记忆是项目级共享数据，没有章节归属字段；打开记忆管理时能拿到的
 * 章节上下文只能用于**排序**而非过滤（避免把项目偏好藏起来）：
 * 最近 14 天用过的偏好置顶，其余按 lastUpdated → usageCount → confidence 降序。
 */

/** 视为「近期使用」的时间窗：14 天 */
export const RECENT_MEMORY_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

/** 参与排序的偏好字段子集（engine UserPreference 与 UI 视图共用） */
export interface MemoryPreferenceLike {
    lastUpdated?: number;
    usageCount?: number;
    confidence?: number;
}

/**
 * 偏好是否在近期使用窗口内。
 *
 * @param pref - 偏好
 * @param now - 当前时间（毫秒）
 * @param windowMs - 近期窗口（毫秒）；<=0 表示不启用
 * @returns 近期使用返回 true
 */
export function isRecentlyUsed(
    pref: MemoryPreferenceLike,
    now: number = Date.now(),
    windowMs: number = RECENT_MEMORY_WINDOW_MS,
): boolean {
    if (windowMs <= 0) return false;
    const updated = Number(pref.lastUpdated || 0);
    return updated > 0 && now - updated <= windowMs;
}

/**
 * 按「本章优先」排序偏好：近期使用置顶，其余按更新时间/使用次数/置信度降序。
 *
 * 返回新数组，不修改入参。
 *
 * @param preferences - 偏好列表
 * @param now - 当前时间（毫秒）
 * @param windowMs - 近期窗口（毫秒）；<=0 表示不启用近期置顶
 * @returns 排序后的新数组
 */
export function sortPreferencesForChapter<T extends MemoryPreferenceLike>(
    preferences: readonly T[],
    now: number = Date.now(),
    windowMs: number = RECENT_MEMORY_WINDOW_MS,
): T[] {
    return [...preferences].sort((a, b) => {
        const recentDiff = Number(isRecentlyUsed(b, now, windowMs)) - Number(isRecentlyUsed(a, now, windowMs));
        if (recentDiff !== 0) return recentDiff;
        const timeDiff = Number(b.lastUpdated || 0) - Number(a.lastUpdated || 0);
        if (timeDiff !== 0) return timeDiff;
        const usageDiff = Number(b.usageCount || 0) - Number(a.usageCount || 0);
        if (usageDiff !== 0) return usageDiff;
        return Number(b.confidence || 0) - Number(a.confidence || 0);
    });
}
