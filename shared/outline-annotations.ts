/**
 * 全书规划质量注释块（大纲生成端追加、界面提示端识别）的唯一真源。
 *
 * 生成端在「内容已保留但不完全达标」时会把这些 HTML 注释块追加到最终大纲正文；
 * 消费方必须逐类识别并提示用户，否则降级/遗留问题会被当成「规划成功」（AR38）。
 */

/** 大纲质量注释块标题（不含 HTML 注释符号） */
export const OUTLINE_ISSUE_MARKERS = {
    /** 全局蓝图多轮补全后仍未满足契约（转折点/伏笔/势力/角色时间线可能不完整） */
    blueprintDegraded: '蓝图质量提示',
    /** 某卷多轮内未完全达标，已保留最佳结果（可能有缺章） */
    volumeDegraded: '降级生成提示',
    /** 跨卷验证发现的警告级问题 */
    crossVolumeWarning: '跨卷验证警告',
    /** 跨卷验证的关键问题经定向修复后仍然存在 */
    crossVolumeCritical: '跨卷验证待完善问题',
    /** 全书章号连续性终检后仍有缺失/重叠/超章 */
    chapterNumberGaps: '全局章号待完善问题',
} as const;

/** 大纲质量问题类别 */
export type OutlineIssueKind =
    | 'blueprint-degraded'
    | 'volume-degraded'
    | 'cross-volume-warning'
    | 'cross-volume-critical'
    | 'chapter-number-gaps';

/** 大纲质量问题汇总 */
export interface OutlineIssueSummary {
    /** 是否存在任何质量注释 */
    hasIssues: boolean;
    /** 命中的问题类别（按固定顺序，便于界面稳定展示） */
    kinds: OutlineIssueKind[];
}

/** 类别与标记的固定对照表（顺序即界面展示顺序） */
const OUTLINE_ISSUE_CHECKS: ReadonlyArray<{ kind: OutlineIssueKind; marker: string }> = [
    { kind: 'blueprint-degraded', marker: OUTLINE_ISSUE_MARKERS.blueprintDegraded },
    { kind: 'volume-degraded', marker: OUTLINE_ISSUE_MARKERS.volumeDegraded },
    { kind: 'cross-volume-warning', marker: OUTLINE_ISSUE_MARKERS.crossVolumeWarning },
    { kind: 'cross-volume-critical', marker: OUTLINE_ISSUE_MARKERS.crossVolumeCritical },
    { kind: 'chapter-number-gaps', marker: OUTLINE_ISSUE_MARKERS.chapterNumberGaps },
];

/**
 * 汇总大纲正文中的质量注释块。
 *
 * 生成端共追加 5 类注释，旧实现只识别其中 2 类，导致蓝图降级、跨卷关键问题、
 * 全书章号缺口被静默忽略并报成「全书规划已生成」（AR38）。
 *
 * @param content - 大纲正文（生成端返回的完整内容）
 * @returns 命中类别汇总；无注释时 hasIssues 为 false、kinds 为空数组
 */
export function summarizeOutlineIssues(content: string): OutlineIssueSummary {
    const kinds = OUTLINE_ISSUE_CHECKS
        .filter(check => content.includes(check.marker))
        .map(check => check.kind);
    return { hasIssues: kinds.length > 0, kinds };
}
