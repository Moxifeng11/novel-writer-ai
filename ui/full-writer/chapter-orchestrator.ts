/**
 * chapter-orchestrator.ts — 单章一键编排
 *
 * 只负责“下一步该跑什么、什么时候停”，不重写 StepRunner。
 * 所有步骤仍走 StepRunner.executeCurrentStep / executeStepsSequential，
 * 因此步骤文件、校验、截断标记、失效传播、手动重生成全部保留。
 */
import { ALL_FULL_STEPS } from '@/engine/step-definitions';
import { t } from '@/i18n';
import type { StepRunCtx } from '@/engine/step-definitions';
import { isBodySettled } from './batch-targets';
import type { ChapterRunMode } from '@/shared/chapter-run';
import { STEP_KEYS } from '@/shared/step-keys';

export type { ChapterRunMode } from '@/shared/chapter-run';

/** 仅描述编排器实际用到的 StepRunner 能力，避免 UI -> engine 的运行时/类型环。 */
interface ChapterStepRunner {
    executePlanningCombined(ctx: StepRunCtx, options?: { signal?: AbortSignal; force?: boolean }): Promise<{ success: boolean; error?: string }>;
    executeStepsSequential(stepKeys: string[], ctx: StepRunCtx): Promise<unknown>;
}

interface ChapterRunState {
    stepCompleted: Set<string>;
    stepResults: Record<string, string>;
    currentStepIndex: number;
    /**
     * 各步骤缺失的必做项（ChapterStateManager 提供）。
     *
     * 仅用于「上下文未就绪」时的可操作错误文案：缺什么必须直接告诉用户，
     * 否则「上下文加载 🟡」只是一个图标，用户不知道去补人物还是补大纲（缺陷 104）。
     */
    stepMissing?: Record<string, string[]>;
}

/**
 * 章节规划步骤键。
 */
export const CHAPTER_PLANNING_KEYS = [
    'infoPlan',
    'plotDistill',
    'outline',
    'emotionPlan',
    'sceneExpand',
] as const;

/**
 * 单章执行选项。
 */
export interface ChapterRunOptions {
    mode?: ChapterRunMode;
    includeQuality?: boolean;
    includeAnalysis?: boolean;
    includeSettlement?: boolean;
    /** 每个逻辑动作结束后暂停，等待 resume()。 */
    pauseBetweenSteps?: boolean;
}

/**
 * 执行进度。
 */
export interface ChapterRunProgress {
    phase: string;
    current: number;
    total: number;
    message: string;
    aiCalls: number;
}

/**
 * 执行结果。
 */
export interface ChapterRunResult {
    status: 'completed' | 'paused' | 'cancelled' | 'failed' | 'nothing';
    failedStep?: string;
    message?: string;
    aiCalls: number;
}

/**
 * 编排器依赖。
 */
export interface ChapterOrchestratorDeps {
    stepRunner: ChapterStepRunner;
    state: ChapterRunState;
    makeCtx: () => StepRunCtx;
    loadContext: () => Promise<void>;
    render: (container: HTMLElement) => Promise<void>;
    getTabContent: () => HTMLElement;
    settle: () => Promise<void>;
    showNotice: (message: string, duration?: number) => void;
    showError: (message: string, duration?: number) => void;
    /** 可选；缺省回落 showError（v4.25 修订闭环新增的软警告出口） */
    showWarning?: (message: string, duration?: number) => void;
    showSuccess: (message: string, duration?: number) => void;
    onProgress?: (progress: ChapterRunProgress) => void;
    /** 可重试错误的等待时长（毫秒）；缺省 3000。测试注入 0 用。 */
    retryDelayMs?: number;
    /** 单步硬超时（毫秒）；缺省 8 分钟。超时会中止请求并给出可重试错误，避免流程无限滞留。 */
    stepTimeoutMs?: number;
    /**
     * 一次运行结束（成功/失败/取消）后回调。
     *
     * 缺陷 92：旧实现 finish() 只重置编排器内部状态，宿主的状态栏仍显示
     * 「进度 5/8 | 当前步骤：正文生成」，用户误以为还在跑。宿主在这里刷新 UI。
     */
    onRunFinished?: (result: { status: string; failedStep?: string }) => void;
}

/**
 * 执行计划。
 */
export interface ChapterRunPlan {
    missingPlanning: string[];
    useCombinedPlanning: boolean;
    runBody: boolean;
    runQuality: boolean;
    runAnalysis: boolean;
    runSettlement: boolean;
    aiCalls: number;
    plannedActions: number;
}

new Set<string>(CHAPTER_PLANNING_KEYS);
const SETTLEMENT_DIRECTIVE_RE = /(UPDATE_|NEW_|RELATION:|GROWTH:|EMOTION:|PROMISE_|ARC:)/;

/**
 * 纯函数：根据当前完成态推导本次要跑的动作。
 *
 * @param completed - 完成状态
 * @param bodyText - 正文文本
 * @param analysisReport - 分析报告
 * @param options - 配置项
  * @returns ChapterRunPlan 实例
 */
export function buildChapterRunPlan(
    completed: Set<string>,
    bodyText: string,
    analysisReport: string,
    options: ChapterRunOptions = {},
): ChapterRunPlan {
    const mode = options.mode ?? 'recommended';
    const missingPlanning = CHAPTER_PLANNING_KEYS.filter(k => !completed.has(k));
    const useCombinedPlanning = mode === 'recommended'
        && missingPlanning.length === CHAPTER_PLANNING_KEYS.length;
    const runBody = !completed.has(STEP_KEYS.BODY_GENERATION);
    const runQuality = options.includeQuality !== false && !completed.has(STEP_KEYS.QUALITY_CONTROL);
    const runAnalysis = options.includeAnalysis !== false && !completed.has(STEP_KEYS.ANALYSIS_REPORT);
    const analysisHasDirectives = SETTLEMENT_DIRECTIVE_RE.test(analysisReport || '');
    const runSettlement = options.includeSettlement !== false
        && !isBodySettled(bodyText || '')
        && analysisHasDirectives;

    const planningCalls = useCombinedPlanning
        ? 1
        : missingPlanning.length;
    const aiCalls = planningCalls
        + (runBody ? 1 : 0)
        + (runQuality ? 1 : 0)
        + (runAnalysis ? 1 : 0);
    const plannedActions = (missingPlanning.length > 0 ? 1 : 0)
        + (runBody ? 1 : 0)
        + (runQuality ? 1 : 0)
        + (runAnalysis ? 1 : 0)
        + (runSettlement ? 1 : 0);

    return {
        missingPlanning,
        useCombinedPlanning,
        runBody,
        runQuality,
        runAnalysis,
        runSettlement,
        aiCalls,
        plannedActions,
    };
}

/**
 * countRemainingChapterActions 函数。
 * @param completed - 完成状态
 * @param bodyText - 正文文本
 * @param analysisReport - 分析报告
 * @returns 数值结果
 */
export function countRemainingChapterActions(
    completed: Set<string>,
    bodyText: string,
    analysisReport: string,
): number {
    const plan = buildChapterRunPlan(completed, bodyText, analysisReport, {
        includeQuality: true,
        includeAnalysis: true,
        includeSettlement: true,
    });
    return plan.plannedActions;
}

/** 单步看门狗超时（与用户取消区分） */
class ChapterStepTimeoutError extends Error {
    constructor(readonly stepKey: string, message: string) {
        super(message);
        this.name = 'ChapterStepTimeoutError';
    }
}

/**
 * 单章执行编排器。
 */
export class ChapterOrchestrator {
    /** run 级取消器：用户取消/切章，abort 后整轮停止 */
    private abortController: AbortController | null = null;
    /** 当前步骤级取消器：看门狗只 abort 这一步，不污染后续可选步骤 */
    private stepAbortController: AbortController | null = null;
    /** 本轮已超时的步骤（可选步骤继续跑完后仍以 failed 收尾） */
    private timedOutSteps: Array<{ stepKey: string; message: string }> = [];
    private pauseRequested = false;
    private resumeResolver: (() => void) | null = null;
    private resumeTimer: number | null = null;
    private running = false;
    private _retriedThisRun = false;
    /** 本轮中止原因：用户取消 vs 单步看门狗超时（两者都会 abort，但语义不同） */
    private abortReason: 'user' | 'timeout' | null = null;

    constructor(private readonly deps: ChapterOrchestratorDeps) {}

    get isRunning(): boolean {
        return this.running;
    }

    /**
     * 暂停执行。
     */
    pause(): void {
        if (this.running) this.pauseRequested = true;
    }

    /**
     * 恢复执行。
     */
    resume(): void {
        this.pauseRequested = false;
        if (this.resumeTimer !== null) {
            window.clearTimeout(this.resumeTimer);
            this.resumeTimer = null;
        }
        const resolver = this.resumeResolver;
        this.resumeResolver = null;
        resolver?.();
    }

    /**
     * 取消执行。
     */
    cancel(): void {
        this.abortReason = 'user';
        this.abortController?.abort();
        this.stepAbortController?.abort();
        this.resume();
    }

    /**
     * 执行计划。
     *
     * @param options - 配置项
     * @returns 结果
     */
    async run(options: ChapterRunOptions = {}): Promise<ChapterRunResult> {
        if (this.running) {
            return { status: 'failed', message: t('fullwriter.co.jobRunning'), aiCalls: 0 };
        }
        this.running = true;
        this.pauseRequested = false;
        this.abortReason = null;
        this.timedOutSteps = [];
        this.stepAbortController = null;
        this.abortController = new AbortController();
        const signal = this.abortController.signal;
        let aiCalls = 0;
        let currentStepKey = '';

        const state = this.deps.state;
        const ctx = this.deps.makeCtx();
        // 缺陷 110：每轮运行重建「待确认步骤」集合，避免上一轮的 pending 状态残留
        // 让本轮把正常的「未完成」误判成「等确认」。
        ctx.pendingConfirmSteps = new Set<string>();
        // 步骤优先用步骤级 controller；没有步骤时回退 run 级（上下文加载等）
        ctx.getAbortController = () => this.stepAbortController ?? this.abortController;
        const tabContent = this.deps.getTabContent();

        const report = (phase: string, current: number, total: number, message: string) => {
            this.deps.onProgress?.({ phase, current, total, message, aiCalls });
        };

        try {
            // 1) 上下文
            if (!state.stepCompleted.has('context')) {
                report('context', 1, 1, t('fullwriter.co.loadingContext'));
                await this.deps.loadContext();
                await this.render(tabContent);
                // 缺陷 104：上下文加载只是「尝试加载」，不足以便继续生成。
                // 真实事故：项目人物目录为空（0 张人物卡）时，加载后仍继续跑质量控制/正文，
                // 写出的正文完全没有人设约束（用户反馈「全是 AI 味道」）。
                // 必做输入缺失时立刻停止，并给出可操作指引；正文已写、只想补跑质量/结算的场景
                // 同样需要先补齐上下文，否则审查与结算都建立在残缺输入上。
                if (!state.stepCompleted.has('context')) {
                    const missing = state.stepMissing?.['context'] || [];
                    const detail = missing.length > 0 ? missing.join('、') : t('fullwriter.co.contextMissingFallback');
                    this.deps.showError(t('fullwriter.co.contextNotReady', { missing: detail }), 12000);
                    return this.finish('failed', aiCalls, 'context', t('fullwriter.co.contextNotReady', { missing: detail }));
                }
                // 上下文刚补齐、正文却是「零人物」时给出重写提示：
                // 真实事故（缺陷 104）：人物目录为空时写的 5,177 字正文 frontmatter `涉及人物: []`，
                // 全文没有任何人设约束（AI 味重）。不自动重写（避免覆盖用户手改），只提示。
                const existingBody = state.stepResults[STEP_KEYS.BODY_GENERATION] || '';
                if (state.stepCompleted.has(STEP_KEYS.BODY_GENERATION)
                    && /涉及人物:\s*\[\s*\]/.test(existingBody.slice(0, 2000))) {
                    this.deps.showWarning?.(t('fullwriter.co.bodyWithoutCharacters'), 12000);
                }
            }
            if (signal.aborted) return this.finish('cancelled', aiCalls);

            let plan = buildChapterRunPlan(
                state.stepCompleted,
                state.stepResults[STEP_KEYS.BODY_GENERATION] || '',
                state.stepResults[STEP_KEYS.ANALYSIS_REPORT] || '',
                options,
            );
            const total = 11;
            let cursor = 0;

            const beforeAction = async (phase: string, message: string) => {
                cursor++;
                report(phase, cursor, total, message);
                await this.waitIfPaused();
                if (signal.aborted) throw new Error('cancelled');
            };

            // 2) 规划
            if (plan.missingPlanning.length > 0) {
                if (plan.useCombinedPlanning) {
                    currentStepKey = 'infoPlan';
                    await this.activateStep('infoPlan', ctx);
                    await beforeAction('planning', t('fullwriter.co.mergedPlanning'));
                    aiCalls += 1;
                    const result = await this.deps.stepRunner.executePlanningCombined(ctx, { signal });
                    await this.render(tabContent);
                    await this.afterAction();
                    if (signal.aborted) return this.finish('cancelled', aiCalls);
                    // 合并成功但缺模块（输出被截断/结构校验未过）时同样要补：
                    // 旧实现只在 !success 时回退，但合并规划只要 infoPlan+outline 完整就返回 success，
                    // 于是「提示缺少 X 可继续」后紧接着在这里硬失败，缺失模块永远不会被补齐。
                    const missingAfterCombined = CHAPTER_PLANNING_KEYS.filter(k => !state.stepCompleted.has(k));
                    for (const key of missingAfterCombined) {
                        currentStepKey = key;
                        await beforeAction('planning', t('fullwriter.co.fillPlanning', { key }));
                        aiCalls += 1;
                        await this.runOneStep(key, ctx, tabContent);
                        await this.afterAction();
                        if (signal.aborted) return this.finish('cancelled', aiCalls);
                    }
                    if (!result.success && missingAfterCombined.length === 0) {
                        // 合并接口报失败但模块齐全（例如只是尾部解析告警）：继续后续流程
                        this.deps.showNotice?.(t('fullwriter.co.planningWarnContinue'));
                    }
                } else {
                    for (const key of [...plan.missingPlanning]) {
                        currentStepKey = key;
                        await beforeAction('planning', t('fullwriter.co.generateModule', { key }));
                        aiCalls += 1;
                        await this.runOneStep(key, ctx, tabContent);
                        await this.afterAction();
                        if (signal.aborted) return this.finish('cancelled', aiCalls);
                    }
                }
            }
            if (signal.aborted) return this.finish('cancelled', aiCalls);

            // 规划必须 5 步齐全才进入正文；缺任何一步都停在这里，避免正文基于残缺规划生成
            const missingPlanning = CHAPTER_PLANNING_KEYS.filter(k => !state.stepCompleted.has(k));
            if (missingPlanning.length > 0) {
                // 缺陷 113：只说「缺少 outline」用户不知道该补什么。把每个缺失模块
                // 自己的缺失小节一起带出来（stepMissing 由 StepRunner 的校验结果写入）。
                const detail = missingPlanning
                    .map(key => {
                        const fields = (state.stepMissing?.[key] || []).filter(Boolean);
                        return fields.length > 0
                            ? t('fullwriter.co.planningMissingField', { module: key, fields: fields.join('/') })
                            : key;
                    })
                    .join('、');
                this.deps.showError(t('fullwriter.co.planningIncomplete', { missing: detail }), 12000);
                return this.finish('failed', aiCalls, missingPlanning[0]);
            }

            plan = buildChapterRunPlan(
                state.stepCompleted,
                state.stepResults[STEP_KEYS.BODY_GENERATION] || '',
                state.stepResults[STEP_KEYS.ANALYSIS_REPORT] || '',
                options,
            );

            // 3) 正文
            if (plan.runBody) {
                currentStepKey = STEP_KEYS.BODY_GENERATION;
                await beforeAction('body', t('fullwriter.co.generateBody'));
                aiCalls += 1;
                await this.runOneStep(STEP_KEYS.BODY_GENERATION, ctx, tabContent);
                await this.afterAction();
                if (signal.aborted) return this.finish('cancelled', aiCalls);
            }

            plan = buildChapterRunPlan(
                state.stepCompleted,
                state.stepResults[STEP_KEYS.BODY_GENERATION] || '',
                state.stepResults[STEP_KEYS.ANALYSIS_REPORT] || '',
                options,
            );

            // 4) 质量控制
            if (plan.runQuality) {
                currentStepKey = STEP_KEYS.QUALITY_CONTROL;
                await beforeAction('quality', t('fullwriter.co.qualityControl'));
                aiCalls += 1;
                await this.runOneStep(STEP_KEYS.QUALITY_CONTROL, ctx, tabContent);
                await this.afterAction();
                if (signal.aborted) return this.finish('cancelled', aiCalls);
            }

            plan = buildChapterRunPlan(
                state.stepCompleted,
                state.stepResults[STEP_KEYS.BODY_GENERATION] || '',
                state.stepResults[STEP_KEYS.ANALYSIS_REPORT] || '',
                options,
            );

            // 5) 分析报告
            if (plan.runAnalysis) {
                currentStepKey = STEP_KEYS.ANALYSIS_REPORT;
                await beforeAction('analysis', t('fullwriter.co.analysisReport'));
                aiCalls += 1;
                await this.runOneStep(STEP_KEYS.ANALYSIS_REPORT, ctx, tabContent);
                await this.afterAction();
                if (signal.aborted) return this.finish('cancelled', aiCalls);
            }

            // 6) 结算（无 AI；守卫防重复追加）
            plan = buildChapterRunPlan(
                state.stepCompleted,
                state.stepResults[STEP_KEYS.BODY_GENERATION] || '',
                state.stepResults[STEP_KEYS.ANALYSIS_REPORT] || '',
                options,
            );
            if (plan.runSettlement) {
                currentStepKey = 'settlement';
                ctx.setCurrentStepIndex(10);
                state.currentStepIndex = 10;
                await this.render(tabContent);
                await beforeAction('settlement', t('fullwriter.co.settlement'));
                await this.deps.settle();
                await this.render(tabContent);
                await this.afterAction();
            } else if (!isBodySettled(state.stepResults[STEP_KEYS.BODY_GENERATION] || '')) {
                // 缺陷 105：分析报告没有可应用指令时 runSettlement=false，旧实现静默跳过——
                // 用户看到「章节结算」永远未完成，以为流程漏跑。正文已写却没有指令时
                // 必须显式提示「未结算」及两条补救路径（轻结算 / 重跑分析报告）。
                this.deps.showWarning?.(t('fullwriter.co.settlementSkipped'), 10000);
            }

            // 可选步骤超时后虽然继续跑完了后续步骤，但本轮仍必须如实报 failed
            if (this.timedOutSteps.length > 0) {
                const first = this.timedOutSteps[0];
                this.deps.showError(first.message, 8000);
                return this.finish('failed', aiCalls, first.stepKey, first.message);
            }
            this.deps.showSuccess(t('fullwriter.co.chapterDone', { settled: state.stepCompleted.has('settlement') ? t('fullwriter.co.withSettlement') : t('fullwriter.co.bodyReviewDone'), calls: aiCalls }), 6000);
            return this.finish('completed', aiCalls);
        } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            if (e instanceof ChapterStepTimeoutError) {
                this.deps.showError(message, 8000);
                return this.finish('failed', aiCalls, e.stepKey || currentStepKey || undefined, message);
            }
            if (signal.aborted) return this.finish('cancelled', aiCalls);
            // P0-3（v4.27）：对可重试错误自动重试一次（网络超时/5xx/空响应）
            const retryable = /timeout|ECONNREFUSED|5\d{2}|socket hang up|network|fetch failed|网络|服务端错误|请求失败|连接/i.test(message)
                && !this._retriedThisRun;
            if (retryable) {
                this._retriedThisRun = true;
                this.deps.showNotice?.(t('fullwriter.co.autoRetry', { msg: message }), 6000);
                await new Promise(resolve => window.setTimeout(resolve, this.deps.retryDelayMs ?? 3000));
                if (signal.aborted) return this.finish('cancelled', aiCalls);
                // 递归重跑前必须先释放运行锁：外层 finally 还没执行，running 仍为 true，
                // 不释放会让 run() 命中「已有任务在运行」守卫，重试必然瞬时失败。
                this.running = false;
                this.abortController = null;
                this.stepAbortController = null;
                try {
                    return await this.run(options);
                } catch (retryError) {
                    const retryMsg = retryError instanceof Error ? retryError.message : String(retryError);
                    this.deps.showError(t('fullwriter.co.retryStillFailed', { msg: retryMsg }), 8000);
                    return this.finish('failed', aiCalls, currentStepKey || undefined, retryMsg);
                }
            }
            this.deps.showError(t('fullwriter.co.genInterrupted', { reason: message }), 8000);
            return this.finish('failed', aiCalls, currentStepKey || undefined, message);
        } finally {
            this.running = false;
            this.abortStepController();
            this.abortController = null;
        }
    }

    /** 中止并清空当前步骤 controller（避免 TS 对字段赋 null 后的流分析误判） */
    private abortStepController(): void {
        const ctrl = this.stepAbortController;
        this.stepAbortController = null;
        if (ctrl) ctrl.abort();
    }

    private async activateStep(stepKey: string, ctx: StepRunCtx): Promise<void> {
        const step = ALL_FULL_STEPS.find(s => s.key === stepKey);
        if (!step) return;
        ctx.setCurrentStepIndex(step.index);
        this.deps.state.currentStepIndex = step.index;
        await this.deps.render(this.deps.getTabContent());
    }

    private async runOneStep(stepKey: string, ctx: StepRunCtx, tabContent: HTMLElement): Promise<void> {
        await this.activateStep(stepKey, ctx);
        if (this.abortController?.signal.aborted) throw new Error('cancelled');

        // 步骤级 controller：看门狗只中止当前步骤，不 abort 整轮；
        // 用户取消（run 级）仍会联动当前步骤。
        const stepCtrl = new AbortController();
        this.stepAbortController = stepCtrl;
        const runSignal = this.abortController?.signal;
        const onRunAbort = () => stepCtrl.abort();
        runSignal?.addEventListener('abort', onRunAbort, { once: true });

        const timeoutMs = this.deps.stepTimeoutMs ?? 8 * 60_000;
        let timer: number | null = null;
        const work = this.deps.stepRunner.executeStepsSequential([stepKey], ctx);
        const timeout = new Promise<never>((_, reject) => {
            timer = window.setTimeout(() => {
                stepCtrl.abort();
                reject(new ChapterStepTimeoutError(
                    stepKey,
                    t('fullwriter.co.stepTimeout', { step: stepKey, minutes: Math.round(timeoutMs / 60000) }),
                ));
            }, timeoutMs);
        });
        try {
            await Promise.race([work, timeout]);
        } catch (e) {
            if (e instanceof ChapterStepTimeoutError) {
                // 用户取消与超时同时发生：取消优先
                if (runSignal?.aborted) throw new Error('cancelled');
                const stepDef = ALL_FULL_STEPS.find(s => s.key === stepKey);
                if (stepDef?.required) throw e;
                // 可选步骤超时：记录并继续后续步骤（结算仍可跑），最终以 failed 收尾
                this.timedOutSteps.push({ stepKey, message: e.message });
                this.deps.showError(e.message, 8000);
                return;
            }
            throw e;
        } finally {
            if (timer) window.clearTimeout(timer);
            runSignal?.removeEventListener('abort', onRunAbort);
            if (this.stepAbortController === stepCtrl) this.stepAbortController = null;
        }
        await this.deps.render(tabContent);
        if (!this.deps.state.stepCompleted.has(stepKey)) {
            // 缺陷 110：正文进了待确认区（`.pending/`）就是在等用户采用/弃用，
            // 不是生成质量不达标。必须停下来并说清下一步，不能报「未达到完成标准」
            // ——那句文案会让用户去重跑生成（重复计费），而正确动作是去待确认区采用。
            if (ctx.pendingConfirmSteps?.has(stepKey)) {
                const message = t('fullwriter.co.awaitingConfirm', { step: stepKey });
                this.deps.showWarning?.(message, 12000) ?? this.deps.showNotice(message, 12000);
                throw new Error(message);
            }
            // v4.25 流程缺陷修复：只有「必须步骤」（正文）不完整才中止一键成文。
            // 实测 QC 少一个小节就把整条链打断，正文/结算全不落盘——
            // 可选步骤（质量控制/分析报告）保存 partial 内容后应继续，让结算与修订闭环照常走。
            const stepDef = ALL_FULL_STEPS.find(s => s.key === stepKey);
            if (stepDef?.required) {
                throw new Error(t('fullwriter.bp.belowStandard', { step: stepKey }));
            }
            // 缺陷 113：可选步骤未达标时把具体缺失小节带给用户（旧文案只有「部分小节缺失」）
            const stepFields = (this.deps.state.stepMissing?.[stepKey] || []).filter(Boolean);
            const warn = this.deps.showWarning ?? this.deps.showError;
            warn(t('fullwriter.co.savedBelowStandard', {
                step: stepKey,
                fields: stepFields.length > 0 ? stepFields.join('、') : t('fullwriter.co.fieldsUnknown'),
            }), 10000);
        }
    }

    private async render(container: HTMLElement): Promise<void> {
        await this.deps.render(container);
    }

    private async afterAction(): Promise<void> {
        await this.waitIfPaused();
    }

    private async waitIfPaused(): Promise<void> {
        if (!this.pauseRequested) return;
        this.deps.showNotice(t('fullwriter.co.pausedNotice'), 6000);
        await new Promise<void>(resolve => {
            this.resumeResolver = resolve;
            this.resumeTimer = window.setTimeout(() => {
                this.resumeTimer = null;
                this.pauseRequested = false;
                this.resumeResolver = null;
                this.deps.showNotice(t('fullwriter.co.pauseAutoResume'), 8000);
                resolve();
            }, 10 * 60_000);
        });
    }

    private finish(
        status: ChapterRunResult['status'],
        aiCalls: number,
        failedStep?: string,
        message?: string,
    ): ChapterRunResult {
        this.running = false;
        this.abortController = null;
        this._retriedThisRun = false;
        // 运行结束必须让宿主刷新状态栏/步骤区：否则取消或超时后界面仍停在旧进度（缺陷 92）。
        try {
            this.deps.onRunFinished?.({ status, failedStep });
        } catch {
            // silent-ok: 刷新回调失败不应影响运行结果返回
        }
        return { status, aiCalls, failedStep, message };
    }
}
