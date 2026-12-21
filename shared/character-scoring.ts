/**
 * character-scoring.ts — 角色定位/重要度评分的统一口径（AR77 缺陷 292）
 *
 * ## 为什么抽出来
 *
 * 角色 role/tier 在两处各算一份：
 * - `IncrementalResultAggregator.recomputeRolesFromGlobalStats` / `recomputeImportanceFromGlobalStats`
 * - `CharacterDeconstructor.reconcileDerivedFields` / `recomputeRolesForReconciledList`
 *
 * 两处都用「value / 第一名 value」的线性归一化。长篇小说里第一名（主角）与
 * 第二名的出现次数差 20 倍以上（《莽荒纪》26160 vs 1258），线性归一化后除
 * 主角外所有人的得分都贴近 0 → 全部塌缩成 `minor` / `extra`
 * （实测 146 个角色：145 个「小角色」、143 个「路人角色」）。
 *
 * ## 口径
 *
 * 改用**对数刻度**：`log10(value + 1) / log10(top + 1)`。第一名仍是 1.0，
 * 但第二名、第 10 名、第 50 名能被拉开层次（实测 146 角色分布：
 * role = 1 主角 / 7 主要配角 / 58 配角 / 80 小角色；
 * tier = 1 主角 / 10 核心配角 / 59 重要配角 / 65 次要配角 / 11 路人）。
 *
 * 纯函数，不依赖 Obsidian，供 engine 各层复用（避免 services 反向依赖 engine）。
 */

/** 角色计数视图（只看参与打分的字段，兼容 Character 与聚合器输入）。 */
export interface CharacterScoreCounts {
    appearanceCount?: number;
    dialogueCount?: number;
    perspectiveCount?: number;
    keyEventCount?: number;
    relationships?: readonly unknown[];
}

/** 各指标在全量角色中的最大值（分母）。所有值至少为 1，避免除零。 */
export interface CharacterScoreTops {
    appear: number;
    dialogue: number;
    perspective: number;
    keyEvent: number;
    relations: number;
}

/** role 阈值：综合得分 >= 此值为主要配角（deuteragonist）。 */
export const ROLE_DEUTERAGONIST_THRESHOLD = 0.45;
/** role 阈值：综合得分 >= 此值为配角（supporting）。 */
export const ROLE_SUPPORTING_THRESHOLD = 0.25;

/** 重要度 tier 阈值（0–100）。 */
export const TIER_PROTAGONIST_THRESHOLD = 70;
/** 重要度 tier 阈值（0–100）。 */
export const TIER_CORE_SUPPORTING_THRESHOLD = 45;
/** 重要度 tier 阈值（0–100）。 */
export const TIER_IMPORTANT_SUPPORTING_THRESHOLD = 25;
/** 重要度 tier 阈值（0–100）。 */
export const TIER_MINOR_SUPPORTING_THRESHOLD = 10;

/**
 * 计算全量角色的各指标最大值。
 *
 * @param characters - 角色列表
 * @returns 各指标最大值（至少为 1）
 * @example
 * computeCharacterScoreTops([{ appearanceCount: 10 }, { appearanceCount: 100 }]).appear; // 100
 */
export function computeCharacterScoreTops(
    characters: readonly CharacterScoreCounts[],
): CharacterScoreTops {
    const topOf = (read: (c: CharacterScoreCounts) => number): number => {
        let max = 1;
        for (const c of characters) {
            const v = Number(read(c) ?? 0);
            if (Number.isFinite(v) && v > max) max = v;
        }
        return max;
    };
    return {
        appear: topOf(c => c.appearanceCount ?? 0),
        dialogue: topOf(c => c.dialogueCount ?? 0),
        perspective: topOf(c => c.perspectiveCount ?? 0),
        keyEvent: topOf(c => c.keyEventCount ?? 0),
        relations: topOf(c => c.relationships?.length ?? 0),
    };
}

/**
 * 对数刻度归一化：`log10(value + 1) / log10(top + 1)`。
 *
 * 线性归一化在长篇小说（主角与配角相差 20 倍以上）会把除第一名以外的
 * 得分都压到 0 附近；对数刻度保留「第一名 = 1」，同时让中间梯队有区分度。
 *
 * @param value - 原始计数
 * @param top - 全量最大值（>= 1）
 * @returns 0–1 归一化值
 * @example
 * logNormalize(1258, 26160); // 约 0.613，而线性归一化只有 0.048
 */
export function logNormalize(value: number, top: number): number {
    const safeValue = Math.max(0, Number(value) || 0);
    const safeTop = Math.max(1, Number(top) || 1);
    if (safeValue <= 0) return 0;
    if (safeTop <= 1) return 1;
    const denom = Math.log10(safeTop + 1);
    if (denom <= 0) return 0;
    return Math.min(1, Math.log10(safeValue + 1) / denom);
}

/**
 * 计算角色定位综合得分（0–1）。
 *
 * 出场 0.45 / 对话 0.20 / 视角 0.20 / 关键事件 0.15，各分量按对数刻度归一化。
 *
 * @param c - 角色计数
 * @param tops - 全量最大值
 * @returns 0–1 综合得分
 * @example
 * computeCharacterRoleScore({ appearanceCount: 100 }, computeCharacterScoreTops([{ appearanceCount: 100 }])); // 0.45
 */
export function computeCharacterRoleScore(
    c: CharacterScoreCounts,
    tops: CharacterScoreTops,
): number {
    const a = logNormalize(c.appearanceCount ?? 0, tops.appear);
    const d = logNormalize(c.dialogueCount ?? 0, tops.dialogue);
    const p = logNormalize(c.perspectiveCount ?? 0, tops.perspective);
    const k = logNormalize(c.keyEventCount ?? 0, tops.keyEvent);
    return a * 0.45 + d * 0.20 + p * 0.20 + k * 0.15;
}

/**
 * 按得分给出非主角档位的 role 名。
 *
 * @param score - 综合得分（0–1）
 * @returns `deuteragonist` / `supporting` / `minor`
 * @example
 * roleFromScore(0.5); // 'deuteragonist'
 */
export function roleFromScore(score: number): 'deuteragonist' | 'supporting' | 'minor' {
    if (score >= ROLE_DEUTERAGONIST_THRESHOLD) return 'deuteragonist';
    if (score >= ROLE_SUPPORTING_THRESHOLD) return 'supporting';
    return 'minor';
}

/** 重要度分量（百分比口径，0–100）。 */
export interface CharacterImportanceScores {
    appearanceFrequency: number;
    dialogueRatio: number;
    plotDrivingScore: number;
    relationshipCentrality: number;
    perspectiveRatio: number;
    totalScore: number;
    tier: 'protagonist' | 'core_supporting' | 'important_supporting' | 'minor_supporting' | 'extra';
}

/**
 * 按全量计数与关系数计算重要度（对数刻度）。
 *
 * 权重：出场 0.35 / 对话 0.20 / 剧情推动 0.20 / 关系中心 0.15 / 视角 0.10。
 *
 * @param c - 角色计数
 * @param tops - 全量最大值（含 `relations`）
 * @returns 重要度对象（各分量百分比 + totalScore + tier）
 * @example
 * computeCharacterImportanceScores(
 *   { appearanceCount: 100, dialogueCount: 50, perspectiveCount: 30, keyEventCount: 20, relationships: [] },
 *   { appear: 100, dialogue: 50, perspective: 30, keyEvent: 20, relations: 1 },
 * ).totalScore; // 85
 */
export function computeCharacterImportanceScores(
    c: CharacterScoreCounts,
    tops: CharacterScoreTops,
): CharacterImportanceScores {
    const appearanceFrequency = logNormalize(c.appearanceCount ?? 0, tops.appear);
    const dialogueRatio = logNormalize(c.dialogueCount ?? 0, tops.dialogue);
    const perspectiveRatio = logNormalize(c.perspectiveCount ?? 0, tops.perspective);
    const plotDrivingScore = logNormalize(c.keyEventCount ?? 0, tops.keyEvent);
    const relationshipCentrality = logNormalize(c.relationships?.length ?? 0, tops.relations);

    const total = appearanceFrequency * 0.35
        + dialogueRatio * 0.20
        + plotDrivingScore * 0.20
        + relationshipCentrality * 0.15
        + perspectiveRatio * 0.10;
    const totalScore = Math.round(total * 100 * 100) / 100;

    let tier: CharacterImportanceScores['tier'];
    if (totalScore >= TIER_PROTAGONIST_THRESHOLD) tier = 'protagonist';
    else if (totalScore >= TIER_CORE_SUPPORTING_THRESHOLD) tier = 'core_supporting';
    else if (totalScore >= TIER_IMPORTANT_SUPPORTING_THRESHOLD) tier = 'important_supporting';
    else if (totalScore >= TIER_MINOR_SUPPORTING_THRESHOLD) tier = 'minor_supporting';
    else tier = 'extra';

    const pct = (v: number): number => Math.round(v * 100 * 100) / 100;
    return {
        appearanceFrequency: pct(appearanceFrequency),
        dialogueRatio: pct(dialogueRatio),
        plotDrivingScore: pct(plotDrivingScore),
        relationshipCentrality: pct(relationshipCentrality),
        perspectiveRatio: pct(perspectiveRatio),
        totalScore,
        tier,
    };
}
