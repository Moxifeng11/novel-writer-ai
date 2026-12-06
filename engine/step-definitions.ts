/**
 * step-definitions.ts — 步骤定义与类型
 *
 * 职责：步骤元数据定义、索引迁移映射、运行时上下文类型导出。
 *
 * 从 step-runner.ts 拆分而来。
 *
 * ============================================================
 * 架构说明：StepRunner 与 CoWriterEngine 的关系
 * ============================================================
 *
 * 本插件存在两条正文生成路径，共享同一套数据存储格式与落盘入口：
 *
 * 【路径 A：StepRunner 驱动的整章生成
 *   - 入口：full-writer-view.ts 步骤 7（bodyGeneration）
 *   - 引擎：StepRunner.executeCurrentStep() → AIEngine
 *   - 特点：一次生成整章草稿，有角色灵魂 / Scene 规划时自动使用 V2 模板
 *
 * 【路径 B：CoWriterEngine 驱动的句级协同写作
 *   - 入口：full-writer-view.ts 步骤 7 的「进入句级协同写作」按钮
 *   - 引擎：CoWriterEngine（co-writer-engine.ts）
 *   - 特点：逐句生成候选，用户接受/编辑/验证后写入
 *
 * 两条路径的契约一致性（v4.11.0 起）：
 *   - 正文文件路径：完全一致，均写入同一正文 .md 文件
 *   - 落盘入口：统一为 engine/body-writer.ts（frontmatter 保留、标题统一、按契约规整）
 *   - 格式契约：统一来自项目「写作规则.md」（shared/body-format.ts）
 *   - 步骤状态：StepRunner 写 stepResults['bodyGeneration'] + stepCompleted；CoWriter 只落盘正文，
 *     内存槽由 chapter-state-manager 加载章节时从磁盘回填（2026-11-20 更正，审计 B1）
 *   - 后续步骤：qualityControl / analysisReport / settlement 均基于同一正文
 *   - 结论：两条路径可随时切换，不存在「新旧模式」之分
 * ============================================================
 */

import { STEP_KEYS } from '@/shared/step-keys';
import { validateStepResult } from './step-validator';
import { resolveUiMessage, uiMessage, withParams } from '@/shared/ui-message';
import { getBusinessThreshold, bodyMinWordsForWrite } from '@/shared/thresholds';

/**
 * A7: 正文/修正被改写后必须失效的下游步骤。
 * 所有写正文入口（工作台保存、润色自动保存、消痕/精修/逐轮选择）共用此列表，
 * 避免各写各的导致 stepLevels / staleSteps 不同步。
 */

/**
 * 步骤前置/后置校验的用户可见消息（i18n engine 分层②）。
 *
 * 这些 `error` / `warning` 会直接显示在步骤面板上（用户手动执行时的主要反馈），
 * 原先散在 6 个 return 里；集中后既能静态校验，也能一次读完全部校验话术。
 */
const STEP_MSG = {
    needQualityControl: uiMessage('engineMsg.step.needQualityControl', '请先执行「质量控制」再执行此步骤'),
    needBodyGeneration: uiMessage('engineMsg.step.needBodyGeneration', '请先执行「正文生成」步骤'),
    qcIncomplete: uiMessage('engineMsg.step.qcIncomplete', '⚠️ 质量控制内容不完整（{missing}），结果可能不准确。如确认无误可继续。'),
    bodyIncomplete: uiMessage('engineMsg.step.bodyIncomplete', '⚠️ 正文内容未达完整标准（{missing}），分析结果可能有偏差。'),
    bodyEmpty: uiMessage('engineMsg.step.bodyEmpty', '⚠️ 正文为空：自由写作模式不再要求字数，但必须真的写出内容。'),
    wordCountLow: uiMessage('engineMsg.step.wordCountLow', '⚠️ 字数不足：输出 {output} 字，低于最低要求 {min} 字（目标 {target} 字）。建议重新生成或使用迭代精修扩充。'),
    wordCountSlightlyLow: uiMessage('engineMsg.step.wordCountSlightlyLow', '⚠️ 字数略低：输出 {output} 字，目标 {target} 字。如果内容完整可以接受。'),
} as const;

// 步骤键单一真源在 shared/step-keys.ts（shared/ 不能 import engine/，分层规则见
// tests/unit/architecture/ui-internal-boundaries.test.ts）；这里 re-export 保持旧导入路径可用。
export { STEP_KEYS, type StepKey } from '@/shared/step-keys';

/**
 * 正文变更后需要失效的后续步骤（改正文 → 这些结果不再可信）。
 */
export const BODY_CHANGE_INVALIDATED_STEPS = [
    'selfCheck',
    'continuityCheck',
    STEP_KEYS.QUALITY_CONTROL,
    STEP_KEYS.ANALYSIS_REPORT,
    STEP_KEYS.SETTLEMENT,
] as const;

// ============================================================
// 策略类型
// ============================================================

/**
 * 模型选择策略。
 */
export type ModelStrategy = 'pro' | 'flash' | 'default';

/**
 * 前置校验结果。
 */
export type PreValidationResult = { passed: boolean; error?: string; warning?: string };
/**
 * 后置校验结果。
 */
export type PostValidationResult = { passed: boolean; error?: string; warning?: string };

/**
 * 前置校验函数。
 */
export type PreValidationFn = (ctx: StepRunCtx) => PreValidationResult;
/**
 * 后置校验函数。
 */
export type PostValidationFn = (content: string, ctx: StepRunCtx) => PostValidationResult;

// ============================================================
// 前置校验函数
// ============================================================

/**
 * 质控前置检查。
 */
export const preCheckQualityControl: PreValidationFn = (ctx) => {
    const qcContent = ctx.stepResults[STEP_KEYS.QUALITY_CONTROL];
    if (!qcContent) {
        return { passed: false, error: resolveUiMessage(STEP_MSG.needQualityControl) };
    }
    const qcValidation = validateStepResult(STEP_KEYS.QUALITY_CONTROL, qcContent);
    if (qcValidation.level !== 'complete') {
        return { passed: true, warning: resolveUiMessage(withParams(STEP_MSG.qcIncomplete, { missing: qcValidation.missing.join('、') })) };
    }
    return { passed: true };
};

const preCheckBodyGeneration: PreValidationFn = (ctx) => {
    if (!ctx.stepCompleted.has(STEP_KEYS.BODY_GENERATION)) {
        return { passed: false, error: resolveUiMessage(STEP_MSG.needBodyGeneration) };
    }
    const bodyContent = ctx.stepResults[STEP_KEYS.BODY_GENERATION];
    if (bodyContent) {
        // 2026-12-03：自由写作模式不按字数判「不完整」，否则分析报告会误报字数不足
        const minWords = bodyMinWordsForWrite(ctx.defaultWordCount, ctx.freeWrite);
        const bodyValidation = validateStepResult(
            STEP_KEYS.BODY_GENERATION,
            bodyContent,
            minWords === undefined ? undefined : { minWords },
        );
        if (bodyValidation.level !== 'complete') {
            return { passed: true, warning: resolveUiMessage(withParams(STEP_MSG.bodyIncomplete, { missing: bodyValidation.missing.join('、') })) };
        }
    }
    return { passed: true };
};

// ============================================================
// 后置校验函数
// ============================================================

const postCheckWordCount: PostValidationFn = (content, ctx) => {
    // 2026-12-03 自由写作模式：以事件完整性为准，不按目标字数判失败。
    // 但空产出仍要拦——否则「什么都没写」也会被当通过。
    if (ctx.freeWrite === true) {
        return content.trim()
            ? { passed: true }
            : { passed: false, error: resolveUiMessage(STEP_MSG.bodyEmpty) };
    }
    const baseWords = ctx.defaultWordCount || 3000;
    const outputLen = content.length;
    const minWords = Math.floor(baseWords * getBusinessThreshold('wordMinRatio'));
    if (outputLen < minWords) {
        return { passed: false, error: resolveUiMessage(withParams(STEP_MSG.wordCountLow, { output: outputLen, min: minWords, target: baseWords })) };
    }
    if (outputLen < baseWords) {
        return { passed: true, warning: resolveUiMessage(withParams(STEP_MSG.wordCountSlightlyLow, { output: outputLen, target: baseWords })) };
    }
    return { passed: true };
};

// ============================================================
// 步骤定义
// ============================================================

/** 完整步骤描述（含步骤0和步骤10） */
export type FullStep = {
    index: number;
    key: string;          // 对应 ALL_STEPS 的 key，步骤0和10为空
    /** 步骤名（中文兜底值；i18n engine 分层② 后展示请走 labelKey 求值） */
    label: string;
    /** 步骤名 i18n 键（engineMsg.stepName.<slug>） */
    labelKey?: string;
    required: boolean;
    canSkip: boolean;
    auto: boolean;        // 自动执行
    deprecated?: boolean; // 已由新路径替代的步骤
    modelStrategy: ModelStrategy;
    preValidation: PreValidationFn | null;
    postValidation: PostValidationFn | null;
};

/**
 * 全流程步骤定义。
 */
export const ALL_FULL_STEPS: FullStep[] = [
    { index: 0,  key: '',               label: '📦 上下文加载',   labelKey: 'engineMsg.stepName.contextLoad',     required: true,  canSkip: false, auto: true,  modelStrategy: 'default', preValidation: null, postValidation: null },
    { index: 1,  key: 'infoPlan',       label: '📋 信息规划',   labelKey: 'engineMsg.stepName.infoPlan',       required: true,  canSkip: false, auto: false, modelStrategy: 'flash',   preValidation: null, postValidation: null },
    { index: 2,  key: 'plotDistill',    label: '🔥 情节蒸馏',   labelKey: 'engineMsg.stepName.plotDistill',       required: false, canSkip: true,  auto: false, modelStrategy: 'flash',   preValidation: null, postValidation: null },
    { index: 3,  key: 'characterSoul',  label: '🫀 角色灵魂提取',   labelKey: 'engineMsg.stepName.characterSoul',   required: false, canSkip: true,  auto: true,  modelStrategy: 'default', preValidation: null, postValidation: null },
    { index: 4,  key: 'outline',        label: '📝 大纲摘要',   labelKey: 'engineMsg.stepName.outline',       required: false, canSkip: true,  auto: false, modelStrategy: 'flash',   preValidation: null, postValidation: null },
    { index: 5,  key: 'emotionPlan',    label: '🎭 情绪规划',   labelKey: 'engineMsg.stepName.emotionPlan',       required: false, canSkip: true,  auto: false, modelStrategy: 'flash',   preValidation: null, postValidation: null },
    { index: 6,  key: 'sceneExpand',    label: '🎬 Scene展开',   labelKey: 'engineMsg.stepName.sceneExpand',      required: false, canSkip: true,  auto: false, modelStrategy: 'flash',   preValidation: null, postValidation: null },
    /**
     * 正文生成：与句级协同写作共享同一正文文件与 `bodyGeneration` 结果键。
     * - 有角色灵魂/Scene 规划时自动使用 V2 小说家模板（见 getStepTemplateAuto）
     * - 落盘统一走 engine/body-writer.ts，格式契约来自项目「写作规则.md」
     */
    { index: 7,  key: STEP_KEYS.BODY_GENERATION, label: '✍️ 正文生成',   labelKey: 'engineMsg.stepName.bodyGeneration',       required: true,  canSkip: false, auto: false, modelStrategy: 'pro',     preValidation: null, postValidation: postCheckWordCount },
    { index: 8,  key: STEP_KEYS.QUALITY_CONTROL, label: '🎯 质量控制',   labelKey: 'engineMsg.stepName.qualityControl',       required: false, canSkip: true,  auto: false, modelStrategy: 'pro',     preValidation: null, postValidation: null },
    { index: 9,  key: STEP_KEYS.ANALYSIS_REPORT, label: '📊 分析报告',   labelKey: 'engineMsg.stepName.analysisReport',       required: false, canSkip: true,  auto: false, modelStrategy: 'flash',   preValidation: preCheckBodyGeneration, postValidation: null },
    { index: 10, key: '',               label: '💾 章节结算',   labelKey: 'engineMsg.stepName.settlement',       required: true,  canSkip: false, auto: true,  modelStrategy: 'default', preValidation: null, postValidation: null },
];

/**
 * P2-5: 旧 index → 新 index 迁移映射表（已保存的 frontmatter 兼容）
 *
 * 历史索引序列（V2 灵魂驱动插入时为兼容已落盘数据沿用）：
 *   0, 1, 2, 12, 3, 13, 14, 4, 5, 6, 7, 8, 9, 10, 11
 *
 * 本表用于 chapter-state-manager 启动时一次性升级老数据到最新 0-10 索引体系。
 */
export const STEP_INDEX_MIGRATION_MAP: Readonly<Record<number, number>> = Object.freeze({
    0: 0,    // 上下文加载
    1: 1,    // infoPlan
    2: 2,    // plotDistill
    12: 3,   // characterSoul（V2 插入）
    3: 4,    // outline
    13: 5,   // emotionPlan（V2 插入）
    14: 6,   // sceneExpand（V2 插入）
    4: 7,    // bodyGeneration
    5: 8,    // selfCheck → 合并入 qualityControl
    6: 8,    // continuityCheck → 合并入 qualityControl
    7: 8,    // fix（deprecated，不再在导航中，跳到质量控制）
    8: 8,    // qualityControl → 新位置 8
    9: 8,    // finalFix（deprecated，不再在导航中，跳到质量控制）
    10: 9,   // analysisReport → 新位置 9
    11: 10,  // 章节结算 → 新位置 10
});

/**
 * 将历史 logicalIndex 升级到新的连续索引。
 * 已是新值（≥0 且 <=14 且不在旧映射范围内）→ 原样返回。
 * 旧值（包含 12/13/14 这种 V2 插槽）→ 映射到新值。
 * @param oldIndex - 旧索引
 * @returns 数值结果
 */
export function migrateStepIndex(oldIndex: number): number {
    if (typeof oldIndex !== 'number' || !Number.isFinite(oldIndex)) return 0;
    // 注意：旧索引和新索引在 0-11 区间存在重叠语义（如旧 4=bodyGeneration / 新 4=outline），
    // 因此调用方必须在「首次读取已落盘 frontmatter」时调一次，结果落盘后下次直接用新值即可。
    return STEP_INDEX_MIGRATION_MAP[oldIndex] ?? oldIndex;
}

/** 步骤执行需要的运行时上下文（由 FullWriterView 提供） */
/** 单步执行的落盘元数据（模型/截断/token），用于状态机与诊断。 */
export interface StepRunMeta {
    model?: string;
    /** DSH-20261114-08②：跨模型回退后实际落笔模型（写入 frontmatter step_actual_model） */
    actualModel?: string;
    providerId?: string;
    finishReason?: string;
    truncated?: boolean;
    usage?: { prompt: number; completion: number; total: number };
    maxTokens?: number;
    /** G2 可追溯：本步骤实际注入的知识库片段（写入 rag_sources） */
    ragSources?: Array<{ book: string; dimension: string; score: number; excerpt: string }>;
    /** 上下文预算恢复报告（压缩/补检/token；写入 context_budget） */
    contextBudget?: string;
}

/**
 * 步骤执行上下文。
 */
export type StepRunCtx = {
    stepResults: Record<string, string>;
    stepCompleted: Set<string>;
    /** 最近一次执行各步骤的元数据；截断判定不依赖内容长度猜测。 */
    stepMeta?: Record<string, StepRunMeta>;
    currentStepIndex: number;
    setCurrentStepIndex: (v: number) => void;
    tabContent: HTMLElement;
    systemPromptEl: HTMLTextAreaElement;
    userPromptEl: HTMLTextAreaElement;
    temperatureSlider: HTMLInputElement;
    chapDir: string;
    chapterName: string;
    volume: string;
    chapterNum: number;
    project: string;
    vars: Record<string, string>;
    /** 本次步骤执行期间，知识注入上报的来源（每步保存后清空） */
    ragSources?: Array<{ book: string; dimension: string; score: number; excerpt: string }>;
    isLoading: boolean;
    buildTemplateVars: () => Promise<Record<string, string>>;
    /** 返回 false 表示根本没落盘（chapDir 为空 / 无文件映射 / 写盘失败） */
    saveStepResult: (stepKey: string, content: string, meta?: StepRunMeta) => Promise<boolean | void>;
    renderInContainer: (container: HTMLElement) => Promise<void>;
    /**
     * 步骤完成后的轻量刷新（G6-5）：只重绘本步相关区域。
     * 未提供时调用方退回 renderInContainer（整页重建）。
     */
    refreshAfterStep?: () => void;
    setIsLoading: (loading: boolean) => void;
    refreshWorkspace: () => void;
    /** 统一失效传播：同时维护 stepCompleted / stepLevels / staleSteps */
    invalidateSteps?: (stepKeys: string[], markStale?: boolean) => void;
    // ✅ v1.6.0 实体状态追踪：步骤完成后回调
    onStepComplete?: (stepKey: string, content: string) => Promise<void>;
    /** 标记哪些 stepKey 在本会话中由 AI 生成（非磁盘恢复） */
    generatedThisSession?: Set<string>;
    /** 后置字数校验用的目标字数（默认 3000） */
    getAbortController?: () => AbortController | null;
    defaultWordCount?: number;
    /** 自由写作模式：不按目标字数判完成（2026-12-03） */
    freeWrite?: boolean;
    /**
     * 本轮运行中「已进入待确认区」的步骤键（缺陷 110）。
     *
     * 正文确认开关打开时，生成结果先落到 `.pending/`，等用户在「待确认正文」里
     * 采用或弃用。这**不是失败**，但步骤也不会被标记完成。旧实现里编排器只会看到
     * 「必做步骤未完成」，于是抛出「bodyGeneration 未达到完成标准」并中断整条链，
     * 文案还把「等你确认」误导成「生成质量不达标」。
     *
     * 由 StepRunner 在待确认分支写入，编排器据此改成「暂停并提示去采用/弃用」。
     */
    pendingConfirmSteps?: Set<string>;
};
