/**
 * entity-state-notice.ts — 实体状态自动更新的用户提示（AR35）
 *
 * 检测阶段会产出六类变化，但自动写入当前只覆盖人物状态；
 * 提示必须按 applyStateChanges 的实际结果组装，不能按检测条数报「已更新 N 位角色」。
 */
import { t } from '@/i18n';
import type { EntityStateChangeOutcome } from '@/engine/entity-state-manager';

/**
 * 组装实体状态自动更新提示。
 * @param outcome - applyStateChanges 的实际写入结果
 * @param detected - 检测到的变化总数（仅用于一条都没写时的提示）
 * @returns message 提示文案；warning 为 true 时调用方应使用警告样式并延长停留时间
 */
export function buildEntityStateNotice(
    outcome: EntityStateChangeOutcome,
    detected: number,
): { message: string; warning: boolean } {
    const skipped = outcome.unmatchedCharacters.length + outcome.unsupported.length;
    if (outcome.applied.length > 0) {
        const base = t('fullwriter.entityState.updated', { count: outcome.applied.length });
        return {
            message: skipped > 0
                ? `${base}；${t('fullwriter.entityState.skippedSuffix', { count: skipped })}`
                : base,
            warning: false,
        };
    }
    return {
        message: t('fullwriter.entityState.noneApplied', { count: detected }),
        warning: true,
    };
}