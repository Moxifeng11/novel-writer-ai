/**
 * step-runner-callbacks.ts — StepRunner 回调接口定义
 *
 * 目的：将 engine/step-runner.ts 中的 UI 渲染逻辑与 Notice 调用分离
 * 让 engine 层保持"纯逻辑、无 DOM、无 Obsidian UI 依赖"
 *
 * 使用方式：
 *   1. UI 层（如 StepRenderController）实现此接口
 *   2. 将实现实例传给 StepRunner 构造函数
 *   3. StepRunner 内部通过回调通知 UI 层，而非直接操作 DOM
 *
 * v4.1.1: 从 step-runner.ts 外迁 DOM/Notice 逻辑
 */
import type { DiagnosticInput, ExecutionEventInput, StepFailure } from '@/shared/execution-events';

/** DEAI 消痕改写弹窗参数 */
export interface DeaiModalParams {
    bodyText: string;
    stepResults: Record<string, string>;
    chapDir: string;
    chapterName: string;
    volume: string;
    stepCompleted: Set<string>;
    onAccept: (finalText: string) => Promise<void>;
    onReject: () => void;
}

/** 自动迭代精修弹窗参数 */
export interface RefineModalParams {
    bodyText: string;
    contextPrompt: string;
    chapNum: string;
    stepResults: Record<string, string>;
    chapDir?: string;
    chapterName?: string;
    volume?: string;
    stepCompleted?: Set<string>;
    onAccept: (finalBody: string) => Promise<void>;
    onReject: () => void;
}

/** 逐轮选择弹窗参数 */
export interface RoundSelectModalParams {
    result: {
        finalBody: string;
        rounds: number;
        diffs: string[];
        roundBodies: string[];
    };
    stepResults: Record<string, string>;
    chapDir?: string;
    chapterName?: string;
    volume?: string;
    stepCompleted?: Set<string>;
    onSelect: (roundBody: string, label: string) => Promise<void>;
    onCancel: () => void;
}

/** StepRunner 回调接口 — UI 层实现 */
export interface StepRunnerCallbacks {
    // ── 通知类 ──────────────────────────────────────────────
    /**
     * 显示通知（默认5秒）
     *
     * @param message - 消息
     * @param duration - 耗时
     */
    /**
     * 步骤执行门禁确认（可选）。未注入时视为「总是确认」。
     *
     * 为什么走回调：engine 层不能 import ui/（架构门禁），
     * 确认弹窗的实现在 ui/，由宿主注入到这里。
     *
     * @param gate - 门禁提示数据（标题/说明/步骤）
     * @returns 用户是否确认执行
     * @example
     * // 宿主侧
     * confirmStepGate: (gate) => OperationConfirmModal.confirm(app, gate),
     */
    confirmStepGate?(gate: import('@/shared/step-gate').StepGatePromptSpec): Promise<boolean>;

    /**
     * 运行时正文确认模式覆盖（缺陷 112）。
     *
     * 「一键完成」运行期间返回 `'overwrite'`（只保护已有实稿、跳过占位骨架），
     * 其余时刻返回 null/undefined，让 StepResultSaver 按用户设置走。
     * 这样用户把 `bodyConfirmMode` 设成 `always` 也不会让一键完成每章卡在待确认区。
     *
     * @returns 覆盖值或 null
     * @example
     * getBodyConfirmModeOverride: () => this.oneClickRunActive ? 'overwrite' : null,
     */
    getBodyConfirmModeOverride?(): 'off' | 'overwrite' | 'always' | null;

    /**
     * 正文落盘后回写规划画布（AR76 第二阶段）。
     *
     * engine 层不能 import ui/（架构门禁），画布读写实现在 `ui/planning/canvas-link.ts`，
     * 由宿主注入。返回被标记「已落文」的节点数；未注入时跳过。
     *
     * @param project - 项目
     * @param chapterNum - 章节号
     * @param chapterName - 章节名
     * @returns 回写结果
     * @example
     * markPlanningChapterWritten: (p, n, name) => markChapterWritten(app, p, n, name),
     */
    markPlanningChapterWritten?(
        project: string,
        chapterNum: number,
        chapterName: string,
    ): Promise<{ updated: number; reason?: string }>;

    showNotice(message: string, duration?: number): void;
    /**
     * 显示成功通知
     *
     * @param message - 消息
     * @param duration - 耗时
     */
    showSuccess(message: string, duration?: number): void;
    /**
     * 显示错误通知
     *
     * @param message - 消息
     * @param duration - 耗时
     */
    showError(message: string, duration?: number): void;
    /**
     * 显示警告通知
     *
     * @param message - 消息
     * @param duration - 耗时
     */
    showWarning(message: string, duration?: number): void;

    // ── 进度类 ──────────────────────────────────────────────
    /**
     * 显示进度（持续显示，可更新）
     *
     * @param message - 消息
     */
    showProgress(message: string): void;
    /** 隐藏进度通知 */
    hideProgress(): void;

    // ── 结构化执行事件（可选；未提供时保持旧 Notice 行为） ──
    /** 步骤开始/完成/取消等流程节点，供主区域时间线展示 */
    onExecutionEvent?(event: ExecutionEventInput): void;
    /** 结构化的步骤失败：包含节点、原因、缺失项与处理建议 */
    onStepFailure?(failure: StepFailure): void;
    /** 调试日志（模型、prompt 长度、耗时、堆栈），只进固定日志窗口 */
    onDiagnostic?(entry: DiagnosticInput): void;

    // ── 弹窗类 ──────────────────────────────────────────────
    /**
     * 显示 DEAI 消痕改写两阶段弹窗
     *
     * @param params - 参数集合
     */
    showDeaiTwoPhaseModal(params: DeaiModalParams): void;
    /**
     * 显示自动迭代精修两阶段弹窗
     *
     * @param params - 参数集合
     */
    showRefineTwoPhaseModal(params: RefineModalParams): void;
    /**
     * 显示逐轮版本选择弹窗
     *
     * @param params - 参数集合
     */
    showRoundSelectModal(params: RoundSelectModalParams): void;

    // ── 状态类 ──────────────────────────────────────────────
    /** A7: 统一失效传播（下游审查/分析/结算）；未提供时回退为调用方自行清理 */
    invalidateSteps?(stepKeys: string[], markStale?: boolean): void;
}

/** 默认空实现 — 用于测试或不关心某些回调的场景 */
export const NOOP_CALLBACKS: StepRunnerCallbacks = {
    showNotice: () => {},
    showSuccess: () => {},
    showError: () => {},
    showWarning: () => {},
    showProgress: () => {},
    hideProgress: () => {},
    showDeaiTwoPhaseModal: () => {},
    showRefineTwoPhaseModal: () => {},
    showRoundSelectModal: () => {},
};
