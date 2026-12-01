/**
 * chapter-production-state.ts — 章节生产阶段（纯函数）
 *
 * 把「大纲 → 场景卡 → 正文 → 质量报告 → 结算」压缩成一个可显示、
 * 可断言的状态；全屏写作与协同写作共用，避免两处各算一套。
 */
import type { SceneCardAuditResult } from './scene-card-audit';

/** 章节生产阶段（只能向后推进，不跳级） */
export type ChapterStage = 'empty' | 'planned' | 'drafted' | 'checked' | 'settled';

/** 阶段 → i18n 键（两套写作面共用，避免各写一份） */
export const CHAPTER_STAGE_I18N_KEY: Record<ChapterStage, string> = {
    empty: 'common.productionStage.empty',
    planned: 'common.productionStage.planned',
    drafted: 'common.productionStage.drafted',
    checked: 'common.productionStage.checked',
    settled: 'common.productionStage.settled',
};

/** 计算输入：全部来自现有事实，不读盘 */
export interface ChapterProductionInput {
    hasOutline: boolean;
    sceneCards: SceneCardAuditResult;
    hasBody: boolean;
    hasQualityReport: boolean;
    isSettled: boolean;
}

/** 阶段 + 不阻断但需要提示的阻塞项 */
export interface ChapterProductionState {
    stage: ChapterStage;
    blockers: string[];
}

/**
 * 计算章节生产状态。
 *
 * 顺序固定：无大纲 → empty；有正文才可能进入 drafted；
 * 有质量报告进入 checked；已结算进入 settled。
 *
 * @param input - 章节事实
 * @returns 阶段与 blockers（场景卡不完整只进 blockers）
 * @example
 * computeChapterProductionState({ hasOutline: true, sceneCards: audit, hasBody: false, hasQualityReport: false, isSettled: false });
 */
export function computeChapterProductionState(input: ChapterProductionInput): ChapterProductionState {
    const blockers: string[] = [];
    if (input.sceneCards.empty || input.sceneCards.incomplete > 0) {
        blockers.push('scene-cards');
    }

    if (!input.hasOutline) return { stage: 'empty', blockers };
    if (!input.hasBody) return { stage: 'planned', blockers };
    if (!input.hasQualityReport) return { stage: 'drafted', blockers };
    if (!input.isSettled) return { stage: 'checked', blockers };
    return { stage: 'settled', blockers };
}
