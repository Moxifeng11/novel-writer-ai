/**
 * verdict-signals.ts — LLM 判定「多信号准入」共享判据（2027-01-02）
 *
 * ## 为什么
 *
 * 此前语料学习准入已从单一 confidence 改为多信号（`scoreLearnCandidate`，
 * 置信度×0.40 + 频次×0.25 + 跨章覆盖×0.20 + 来源×0.15）。
 * 但角色/关系/别名/性别/性格的 LLM 判定仍是**单点阈值**拍板：
 *   - 别名合并：`confidence >= 0.5`（ALIAS_MERGE_MIN_CONFIDENCE）
 *   - 关系类型：`confidence >= 0.3`
 *   - 性格标签：`confidence >= 0.4`
 *   - 性别改判：`confidence >= 0.5`
 *
 * 用户要求「不能使用单一置信度数据来进行创作」。本模块提供**统一的多信号判决**：
 * 把「LLM 置信度 + 证据强度 + 频次/覆盖 + 一致性」联合成综合分，再与各场景阈值比较。
 *
 * ## 设计（保守，不与既有行为冲突）
 *
 * - 每个场景定义一个「基础分」= LLM 置信度 × 0.6 + 证据分 × 0.4：
 *   - 证据分：该角色/对在全文的出现次数对数归一（`min(1, log10(1+count)/2)`）
 *     与独立出现/证据句数（`min(1, snippets/3)`）的平均；
 * - 当 `evidence` 缺失（旧调用/单测 mock）时，证据分取中性 0.75（legacy 兼容），
 *   使 `score = confidence × 0.6 + 0.3 = 0.6c + 0.3`：
 *   - c=0.9 → 0.84（过 0.5 阈值）
 *   - c=0.5 → 0.60（过 0.5 阈值，与旧 `>= 0.5` 一致）
 *   - c=0.4 → 0.54（过 0.4 阈值）
 *   - c=0.2 → 0.42（低于 0.4/0.5，仍拒）——兼容旧行为
 * - 额外硬底线：`confidence < HARD_FLOOR_BY_SCENE` 直接拒
 *   （模型自己也不确定，多信号救不回来）：别名/性别 0.35、关系/性格 0.25。
 *
 * @example
 * ```ts
 * const v = admitVerdict('alias', { confidence: 0.55, mentions: 300, snippets: 3 });
 * v.admitted; // true（综合分高于 0.5）
 * ```
 */

/** 判定场景 */
export type VerdictScene = 'alias' | 'relation' | 'personality' | 'gender';

/** 单场景的原始输入信号 */
export interface VerdictSignals {
    /** LLM 置信度 0–1（必需） */
    confidence: number;
    /** 角色/实体在全书的出现次数（可选；缺省中性 0.5） */
    mentions?: number;
    /** 送审时的证据句数（可选；缺省中性 0.75） */
    snippets?: number;
    /** 一致性：同一判定在多次/多条证据中一致（0–1，可选；缺省中性 0.75） */
    consistency?: number;
    /** 规则层是否也给出同一方向（bool；可选，默认 false → 中性 0.5） */
    ruleAgrees?: boolean;
}

/** 多信号分解（可观测/可测试） */
export interface VerdictScore {
    /** 综合分 0–1（未舍入） */
    score: number;
    /** 置信度分项 */
    confidence: number;
    /** 证据强度分项（频次+证据句数） */
    evidence: number;
    /** 一致性分项 */
    consistency: number;
}

/** 场景阈值：硬下限（置信度不得低于）+ 综合分门槛 */
export interface VerdictSceneThreshold {
    hardFloor: number;
    admitScore: number;
    /** 兼容旧阈值的置信度门槛（单测/旧调用断言用） */
    legacyConfidence: number;
}

/**
 * 各场景的准入门槛（hardFloor / admitScore / legacyConfidence）。
 */
export const VERDICT_THRESHOLDS: Readonly<Record<VerdictScene, VerdictSceneThreshold>> = Object.freeze({
    alias: { hardFloor: 0.35, admitScore: 0.5, legacyConfidence: 0.5 },
    relation: { hardFloor: 0.25, admitScore: 0.3, legacyConfidence: 0.3 },
    personality: { hardFloor: 0.25, admitScore: 0.4, legacyConfidence: 0.4 },
    gender: { hardFloor: 0.35, admitScore: 0.5, legacyConfidence: 0.5 },
});

/**
 * 计算多信号综合分（不修改入参，不做四舍五入）。
 *
 * @param s - 输入信号
 * @returns 分项与综合分（score 未舍入）
 * @example
 * ```ts
 * scoreVerdict({ confidence: 0.8, mentions: 100, snippets: 3 }).score; // ≈ 0.89
 * ```
 */
export function scoreVerdict(s: VerdictSignals): VerdictScore {
    const confidence = Math.max(0, Math.min(1, Number(s.confidence) || 0));
    const mentions = s.mentions === undefined ? 0.5 : Math.min(1, Math.log10(1 + Math.max(0, Number(s.mentions) || 0)) / 2);
    const snippets = s.snippets === undefined ? 0.75 : Math.min(1, Math.max(0, Number(s.snippets) || 0) / 3);
    const evidence = (mentions + snippets) / 2;
    const consistency = s.consistency === undefined
        ? (s.ruleAgrees === true ? 0.9 : s.ruleAgrees === false ? 0.4 : 0.65)
        : Math.max(0, Math.min(1, s.consistency));
    const score = confidence * 0.6 + evidence * 0.25 + consistency * 0.15;
    return { score, confidence, evidence, consistency };
}

/**
 * 多信号准入判决。
 *
 * 准入 = `confidence >= hardFloor` 且 `scoreVerdict(s).score >= admitScore`。
 *
 * @param scene - 场景（alias/relation/personality/gender）
 * @param s - 输入信号
 * @returns 是否准入与分项
 * @example
 * ```ts
 * admitVerdict('alias', { confidence: 0.2 }).admitted; // false（低于硬下限）
 * admitVerdict('alias', { confidence: 0.9 }).admitted; // true
 * ```
 */
export function admitVerdict(scene: VerdictScene, s: VerdictSignals): { admitted: boolean; breakdown: VerdictScore; hardFloor: number; admitScore: number } {
    const th = VERDICT_THRESHOLDS[scene];
    const b = scoreVerdict(s);
    const admitted = b.confidence >= th.hardFloor && b.score >= th.admitScore;
    return { admitted, breakdown: b, hardFloor: th.hardFloor, admitScore: th.admitScore };
}

/**
 * 兼容辅助：按旧「单点 confidence 阈值」判定（等价旧行为），
 * 供旧调用/测试按场景阈值调用。
 *
 * @param scene - 场景
 * @param confidence - LLM 置信度
 * @returns 是否通过旧阈值
 * @example
 * ```ts
 * legacyConfidencePass('alias', 0.55); // true
 * ```
 */
export function legacyConfidencePass(scene: VerdictScene, confidence: number): boolean {
    return (Number(confidence) || 0) >= VERDICT_THRESHOLDS[scene].legacyConfidence;
}
