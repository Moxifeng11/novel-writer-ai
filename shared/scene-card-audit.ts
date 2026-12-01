/**
 * scene-card-audit.ts — 场景分镜卡完整度审计（纯函数）
 *
 * 只判断「场景卡字段是否齐」，不读盘、不写盘。
 * 空场景列表必须显式标记 `empty`，不得被当成「全部完整」。
 */
import type { ParsedSceneCard } from './scene-card-parser';

/** 必填字段（缺失为 error）：场景要能支撑正文，至少需要这些 */
export const SCENE_CARD_REQUIRED_FIELDS = [
    'pov',
    'time',
    'location',
    'objective',
    'conflict',
    'turn',
    'exit_state',
] as const;

/** 建议字段（缺失为 warn，不阻断） */
export const SCENE_CARD_OPTIONAL_FIELDS = [
    'entry_state',
    'emotion_arc',
    'foreshadow_plant',
    'foreshadow_recover',
    'craft_notes',
] as const;

/** 单条字段问题 */
export interface SceneCardIssue {
    sceneIndex: number;
    sceneName: string;
    field: string;
    severity: 'error' | 'warn';
    /** i18n 键：由 UI 翻译，shared 层不直接产出文案 */
    messageKey: string;
}

/** 整章审计结果 */
export interface SceneCardAuditResult {
    total: number;
    complete: number;
    incomplete: number;
    /** 没有任何场景卡；此时 coverage 为 0，不得视为通过 */
    empty: boolean;
    /** 完整率 0–100（整数） */
    coverage: number;
    issues: SceneCardIssue[];
}

/**
 * 审计一章的场景卡。
 *
 * @param scenes - `parseSceneCards` 的结果
 * @returns 计数、完整率与逐字段问题
 * @example
 * auditSceneCards(parseSceneCards(text));
 */
export function auditSceneCards(scenes: readonly ParsedSceneCard[]): SceneCardAuditResult {
    const total = scenes.length;
    if (total === 0) {
        return { total: 0, complete: 0, incomplete: 0, empty: true, coverage: 0, issues: [] };
    }

    let complete = 0;
    const issues: SceneCardIssue[] = [];

    for (const scene of scenes) {
        let sceneComplete = true;
        for (const field of SCENE_CARD_REQUIRED_FIELDS) {
            if (!String(scene.fields[field] || '').trim()) {
                sceneComplete = false;
                issues.push({
                    sceneIndex: scene.index,
                    sceneName: scene.name,
                    field,
                    severity: 'error',
                    messageKey: `sceneAudit.missing.${field}`,
                });
            }
        }
        for (const field of SCENE_CARD_OPTIONAL_FIELDS) {
            if (!String(scene.fields[field] || '').trim()) {
                issues.push({
                    sceneIndex: scene.index,
                    sceneName: scene.name,
                    field,
                    severity: 'warn',
                    messageKey: `sceneAudit.optional.${field}`,
                });
            }
        }
        if (sceneComplete) complete += 1;
    }

    return {
        total,
        complete,
        incomplete: total - complete,
        empty: false,
        coverage: Math.round((complete / total) * 100),
        issues,
    };
}
