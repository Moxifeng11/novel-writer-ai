import { FileTxService } from '@/services/file-tx';
import { decideStepGate, buildStepGatePrompt } from '@/shared/step-gate';
import { App, TFile } from 'obsidian';
import { buildAssertionConstraintPack, renderAssertionConstraintSection } from '@/services/assertion-context-service';
import { parseAssertions } from '@/shared/assertion-source-model';
import { parseEmotionIntensities } from '@/shared/emotion-plan-parse';
import { detectRhythmDeviations, renderRhythmReport } from '@/shared/rhythm-baseline-model';
import { renderVoiceSampleSection, selectVoiceSamples } from '@/shared/voice-sample-model';
import { isChapterSettledText } from '@/shared/chapter-status';
import { parseChapterNumberFromName, parseVolumeNumberFromText } from '@/shared/mode-content';
import { CommandIds } from '@/shared/command-ids';
import { AIEngine, APIResponse } from './ai-engine';
import './prompt-templates';
import { findChapterFile, findBodyFileByChapterNum, getChapterFileName, CHAPTER_FILE_TYPES } from './chapter-utils';
import { stripFrontmatter } from '@/utils/helpers';
import { SettlementEngine } from './settlement-engine';
import { ENGINE_NAMES } from '@/shared/engine-names';
import { getDegradationNotifier } from '@/shared/degradation-notifier';
import { LINKAGE_PROMPT_LIMIT } from './story-linkage';
import { NOTICE_WARNING, NOTICE_CRITICAL, getBusinessThreshold, bodyMinWordsForWrite } from '@/shared/thresholds';
import { fitPromptToContext } from '@/shared/prompt-budget';
import { resolveTaskForStep, resolveTaskModelConfig, type ThinkingMode } from '@/shared/task-model';
import { auditEmotions } from './emotion-auditor';
import './knowledge-injector';
import { buildInjectionLedger, formatInjectionLedger, type InjectionLedgerEntry } from '@/shared/injection-ledger';
import './writing-profile';
import { pjBodyFile, pjBodyDir, pluginRootDirPath, distillRecordPathForBody, distillStatePathForBody } from '@/shared/paths';
import { runAutoDistillOnce } from './distill-auto';
import { parseDistillRecord } from '@/shared/distill-records';
import { distillBodyHash, isDistillFresh, isDistillProcessingExpired, parseDistillState, type DistillState } from '@/shared/distill-state';
import { applyDistillBackflow } from './distill-apply-service';
import { t } from '@/i18n';
import { StepRunnerCallbacks, NOOP_CALLBACKS } from './step-runner-callbacks';
import { StepResultSaver, type StepSaveMeta } from './step-result-saver';
import { StepModalController } from './step-modal-controller';
import { AnalysisSessionManager } from './analysis-session-manager';
import { StyleFingerprintLibrary } from './style-fingerprint-library';
import { selectBodyStyleSamples, formatStyleSamplesForPrompt } from './style/style-sample-service';
import { parseContrastLibrary, selectContrastPair, formatContrastPairForPrompt } from '@/shared/contrast-library';
import { writeChapterStateSnapshot } from './chapter-state-snapshot-service';
import { settlementArtifactNotice, writeSettlementArtifacts } from './settlement/settlement-coordinator';
import { writeSettlementTableFile } from './settlement/settlement-table-writer';
import { pjNarrativeOverview } from '@/shared/paths';
import { parseQualityControlReport } from './revision/quality-issue-parser';
import { evaluateRevision, extractCharacterNames, recheckRevision } from './revision/revision-guard';
import { ChapterVersionService } from '@/services/chapter-version-service';
import { LongNovelSingleCallTasks } from './harness/long-novel-tasks';
import { pjContrastLibrary } from '@/shared/paths';
import { FileSystemPort, VaultMetaPort, ObsidianFileSystem, ObsidianVaultMeta } from '@/shared/file-system-port';
import { runCharacterSoulStep, runEmotionPlanStep, runSceneExpandStep, type StepSpecialsHost } from './step-specials';
import { executeSettlement as executeSettlementPrimitive, type StepSettlementHost } from './step-settlement';
import { executeStepsSequential as executeStepsSequentialPrimitive } from './step-sequential';
import { resolveStepPrompt } from './prompt-resolver';
import { applyPromptExperiments, ensureTailL0Confirmation } from '@/shared/prompt-experiments';
import { RulesService } from '@/services/rules-service';
import { hashContent } from '@/shared/versioned-registry';
import { assembleStepPrompt, type StepPromptAssemblyHost } from './step-prompt-assembly';
import { resolveAssociations } from './context/association-resolver';
import type { NovelWriterPluginAPI } from '@/plugin-api';

// ============================================================
// 步骤定义（从 step-definitions.ts 重新导出，保持外部零修改）
// ============================================================
export { ALL_FULL_STEPS, STEP_INDEX_MIGRATION_MAP, migrateStepIndex, preCheckQualityControl } from './step-definitions';
export type { FullStep, StepRunCtx, ModelStrategy, PreValidationFn, PostValidationFn } from './step-definitions';
import type { StepRunCtx, StepRunMeta } from './step-definitions';
import { formatRagSources, pushRagSource, type RagSource } from '@/shared/rag-sources';
import { ALL_FULL_STEPS, preCheckQualityControl } from './step-definitions';
import { calcStepIndexAfterPlanning, downstreamStepsAfterPlanningChange } from './planning-step-advance';
import {
    callAIWithRetry as callAIWithRetryPrimitive,
    callAIStreamWithRetry as callAIStreamWithRetryPrimitive,
    warnIfTruncated as warnIfTruncatedPrimitive,
    type StepRunnerRetryHost,
} from './step-runner-retry';
import {
    COMBINED_PLANNING_STEP_KEYS,
    buildCombinedPlanningPrompts,
    evaluateCombinedPlanning,
    parseCombinedPlanning,
} from './planning-combined';
import { createLogger } from '@/shared/logger';
import { getExecutionLedger, summarizeSettlement } from '@/services/execution-ledger';
import { pushUsageScope } from '@/services/usage-ledger';
import { QualityGate } from './quality-gate';
import { BodyWriter } from './body-writer';
import { analyzeBodyFormat } from '@/shared/body-format';
import { detectPerspectiveMix } from './consistency/extended-rules';
import {
    buildFourCheckReport,
    renderFourCheckReport,
    type FourCheckReport,
} from '@/shared/chapter-four-checks-model';
import { parseInfoPlanFields } from '@/shared/info-plan-fields';
import { FourCheckStore } from '@/services/four-check-store';
import { buildGateBeatsFromVars, buildGateSnapshotFromVars } from './quality/gate-snapshot';
import { runProjectCharacterConsistency, writeConsistencyReport, loadProjectCharacterFrontmatter } from './character-consistency-service';
import { checkSettingConsistency, hasBlockingConsistencyIssue } from './setting-consistency';
import { createStepFailure, type StepFailureKind } from '@/shared/execution-events';
import { validateStepResult } from './step-validator';
import { promptVariantOf } from './prompts/prompt-registry';


const log = createLogger('StepRunner');
/**
 * 正文/修正类步骤的输出预算上限。
 *
 * 目标字数 2500–5000 字按 1.5 字符/token 约 1700–3300 token；12000 给足 3 倍余量。
 * 不沿用供应商 maxOutput（可配到 131072）是刻意的：巨大的输出预留既拖慢慢模型，
 * 又会把输入预算压小（缺陷 91，真实 8 分钟超时）。
 */
const BODY_STEP_MAX_OUTPUT_TOKENS = 12_000;
/**
 * 审查/分析类步骤的输出预算上限。
 *
 * 真实事故（缺陷 106）：`质量控制`/`分析报告` 沿用全局 maxOutput（实测被配成 131072），
 * 供应商 deepseek-flash 小请求 377ms 就返回，但这两步单次请求持续 8 分钟以上被看门狗中止，
 * 用户看到的却是「质量控制」永久未完成。质量报告 6 个观察项、分析报告含指令清单，
 * 各 8192 token 已足够（约 5–6 千字），不应申请 13 万输出预留。
 */
const REVIEW_STEP_MAX_OUTPUT_TOKENS = 8_192;
/**
 * 步骤级输出预算上限表（未列出的步骤沿用共享预算契约）。
 */
const STEP_OUTPUT_CAP: Partial<Record<string, number>> = {
    bodyGeneration: BODY_STEP_MAX_OUTPUT_TOKENS,
    fix: BODY_STEP_MAX_OUTPUT_TOKENS,
    finalFix: BODY_STEP_MAX_OUTPUT_TOKENS,
    qualityControl: REVIEW_STEP_MAX_OUTPUT_TOKENS,
    analysisReport: REVIEW_STEP_MAX_OUTPUT_TOKENS,
};
/**
 * step-runner.ts — 步骤执行引擎
 *
 * 职责：步骤编排、AI 调用、结果保存、步骤推进、章节结算
 *
 * 架构说明（v4.1.1 重构）：
 * - engine 层纯逻辑：通过 callbacks 与 UI 层解耦
 * - Notice / 进度通知 → 通过 StepRunnerCallbacks 回调
 * - DOM 渲染方法（renderErrorResult / showDeaiTwoPhaseModal 等）→ 保留在 engine 层供 UI 层调用
 *
 * @see step-runner-callbacks.ts — 回调接口定义
 * @see step-definitions.ts — 步骤元数据与废弃说明
 *
 * 关于正文生成（bodyGeneration）的重要说明：
 * - Step 7（bodyGeneration）已接入新流程：有角色灵魂 / Scene 规划时自动使用 V2 小说家模板
 * - 与 CoWriterEngine（句级协同写作）共享同一正文文件、同一格式契约与同一落盘入口（BodyWriter）
 * - 两条路径可随时切换，不再区分「新旧模式」
 */
export class StepRunner {
    private aiEngine: AIEngine;
    private settlementEngine: SettlementEngine;
    private callbacks: StepRunnerCallbacks;
    private resultSaver: StepResultSaver;
    private modalController: StepModalController;
    private fs: FileSystemPort | null = null;
    private vaultMeta: VaultMetaPort | null = null;
    /** 在途结算（按 项目+章节目录 合并并发触发） */
    private settlementInFlight = new Map<string, Promise<void>>();
    /** 最近一次实际渲染的模板归因（由 resolver 写入，保存步骤结果时消费） */
    private promptMetaByStep = new Map<string, { templateId: string; templateVersion: string; templateHash: string }>();
    /** 结算原语（测试可注入） */
    private settlementPrimitive: typeof executeSettlementPrimitive;

    /**
     * 业务级重试与流式续写已迁至 step-runner-retry.ts：
     * 本类保留同名委托方法，调用方与既有测试无需改动。
     */
    private retryHost(): StepRunnerRetryHost {
        return {
            aiEngine: this.aiEngine,
            showProgress: (message: string) => this.callbacks.showProgress(message),
            showNotice: (message: string, duration?: number) => this.callbacks.showNotice(message, duration),
        };
    }

    /** 特例步骤（characterSoul / emotionPlan / sceneExpand）的宿主能力 */
    private specialHost(): StepSpecialsHost {
        return {
            aiEngine: this.aiEngine,
            app: this.app,
            showError: (message: string, duration?: number) =>
                duration === undefined ? this.callbacks.showError(message) : this.callbacks.showError(message, duration),
            showSuccess: (message: string, duration?: number) =>
                duration === undefined ? this.callbacks.showSuccess(message) : this.callbacks.showSuccess(message, duration),
            showNotice: (message: string, duration?: number) =>
                duration === undefined ? this.callbacks.showNotice(message) : this.callbacks.showNotice(message, duration),
            hideProgress: () => this.callbacks.hideProgress(),
            saveStepResult: (key, content, chapDir, chapterName, volume) =>
                this.saveStepResult(key, content, chapDir, chapterName, volume),
            resolveStepBudgetLimits: (model: string) => this.resolveStepBudgetLimits(model),
            injectEmotionPlanKnowledge: (ctx: StepRunCtx) => this.injectEmotionPlanKnowledge(ctx),
            injectSceneExpandKnowledge: (ctx: StepRunCtx) => this.injectSceneExpandKnowledge(ctx),
            getSceneExpandCustomPrompt: async (vars) => {
                try {
                    // 与普通步骤同一 resolver：vault 自定义 > 用户覆盖 > 内置。
                    const resolved = await resolveStepPrompt(this.app, 'sceneExpand', vars);
                    if (!resolved || resolved.source === 'builtin') return null;
                    return { systemPrompt: resolved.systemPrompt, userPrompt: resolved.userPrompt };
                } catch (e) { // silent-ok: 读取失败回退内置模板
                    log.warn('[StepRunner] 读取自定义 sceneExpand prompt 失败，使用内置模板:', e); // silent-ok: 读取失败回退内置模板
                    return null;
                }
            },
        };
    }

    /** 情绪规划知识注入：画像读取 / 强度判断 / 失败降级集中在本类，避免特例模块反向依赖 engine-registry */
    private async injectEmotionPlanKnowledge(ctx: StepRunCtx): Promise<string> {
        try {
            // 通过 EngineRegistry 获取共享实例，避免多实例状态不同步
            const profileManager = this.plugin.engineRegistry.get(ENGINE_NAMES.WRITING_PROFILE_MANAGER);
            const injector = this.plugin.engineRegistry.get(ENGINE_NAMES.KNOWLEDGE_INJECTOR);
            const profile = await profileManager.load(ctx.project);
            if (profile && profile.fingerprint.injectionStrength > 0) {
                const injection = await injector.injectForEmotionPlan(profile, {
                    projectPath: ctx.project,
                    chapterIndex: ctx.chapterNum,
                    outline: ctx.vars.outlineContent || ctx.stepResults['outline'] || '',
                    ragSink: this.ragSinkFor(ctx),
                });
                return injection || '';
            }
        } catch (e) {
            log.warn('[StepRunner] 情绪规划知识注入失败，跳过:', e);
        }
        return '';
    }

    /** 知识来源收集器：注入器每命中一条就回调，保存步骤结果时写入 rag_sources */
    private ragSinkFor(ctx: StepRunCtx): (source: RagSource) => void {
        return (source: RagSource) => {
            if (!ctx.ragSources) ctx.ragSources = [];
            pushRagSource(ctx.ragSources, source);
        };
    }

    /** Scene 展开知识注入：与情绪规划同一套降级语义 */
    private async injectSceneExpandKnowledge(ctx: StepRunCtx): Promise<string> {
        try {
            // 通过 EngineRegistry 获取共享实例，避免多实例状态不同步
            const profileManager = this.plugin.engineRegistry.get(ENGINE_NAMES.WRITING_PROFILE_MANAGER);
            const injector = this.plugin.engineRegistry.get(ENGINE_NAMES.KNOWLEDGE_INJECTOR);
            const profile = await profileManager.load(ctx.project);
            if (profile && profile.fingerprint.injectionStrength > 0) {
                const injection = await injector.injectForSceneExpand(profile, {
                    projectPath: ctx.project,
                    chapterIndex: ctx.chapterNum,
                    outline: ctx.vars.outlineContent || ctx.stepResults['outline'] || '',
                    emotionPlan: ctx.vars.emotionPlan || ctx.stepResults['emotionPlan'] || '',
                    ragSink: this.ragSinkFor(ctx),
                });
                return injection || '';
            }
        } catch (e) {
            log.warn('[StepRunner] Scene展开知识注入失败，跳过:', e);
        }
        return '';
    }

    /** 章节结算链路的宿主能力（懒加载文件系统，避免无结算时创建实例） */
    private settlementHost(plugin: NovelWriterPluginAPI): StepSettlementHost {
        return {
            settlementEngine: this.settlementEngine,
            readTextFile: async (path: string) => {
                const file = this.getVaultMeta().getAbstractFileByPath(path);
                if (!(file instanceof TFile)) return null;
                return this.getFS().read(path);
            },
            writeTextFile: (path: string, content: string) => this.getFS().write(path, content),
            hideProgress: () => this.callbacks.hideProgress(),
            showProgress: (message: string) => this.callbacks.showProgress(message),
            showError: (message: string, duration?: number) =>
                duration === undefined ? this.callbacks.showError(message) : this.callbacks.showError(message, duration),
            showSuccess: (message: string, duration?: number) =>
                duration === undefined ? this.callbacks.showSuccess(message) : this.callbacks.showSuccess(message, duration),
            showNotice: (message: string, duration?: number) =>
                duration === undefined ? this.callbacks.showNotice(message) : this.callbacks.showNotice(message, duration),
            triggerContextRefresh: () => plugin.app.workspace.trigger('novel-writer:refresh-context-panel', {}),
            strictWrites: plugin.settings?.settlementStrictWrites === true,
        };
    }

    /** 通用步骤 prompt 装配的宿主能力 */
    private promptAssemblyHost(): StepPromptAssemblyHost {
        return {
            loadOutlineKnowledge: (ctx: StepRunCtx) => this.loadOutlineKnowledge(ctx),
            loadBodyKnowledge: (ctx: StepRunCtx) => this.loadBodyKnowledge(ctx),
            loadBodyKnowledgeParts: (ctx: StepRunCtx) => this.loadBodyKnowledgeParts(ctx),
            loadAssociationContext: (ctx: StepRunCtx, stepKey: string) => this.loadAssociationContext(ctx, stepKey),
            loadStoryLinkageTail: (ctx: StepRunCtx, stepKey: string) => this.loadStoryLinkageTail(ctx, stepKey),
            loadSceneContextTail: (ctx: StepRunCtx, stepKey: string) => this.loadSceneContextTail(ctx, stepKey),
            loadAssertionConstraintTail: (ctx: StepRunCtx, stepKey: string) => this.loadAssertionConstraintTail(ctx, stepKey),
            loadRhythmTail: (ctx: StepRunCtx, stepKey: string) => this.loadRhythmTail(ctx, stepKey),
            compressionMode: this.plugin.settings.contextCompressionMode ?? 'extractive',
            retrieveOverflowContext: (ctx: StepRunCtx, deficit: number, focusTerms: string[]) =>
                this.retrieveOverflowContext(ctx, deficit, focusTerms),
            resolveStepBudgetLimits: (model: string) => this.resolveStepBudgetLimits(model),
        };
    }

    /**
     * 溢出补检：用关联查询只取能补缺口的事实（不重复已注入内容）。
     *
     * @param ctx - 上下文
     * @param deficit - 缺口 token
     * @param focusTerms - 在场人物/场景词
     * @returns 补检文本
     */
    private async retrieveOverflowContext(ctx: StepRunCtx, deficit: number, focusTerms: string[]): Promise<string> {
        try {
            const text = [
                ctx.stepResults['infoPlan'] || '',
                ctx.stepResults['sceneExpand'] || '',
                (ctx.stepResults[STEP_KEYS.BODY_GENERATION] || '').slice(-1200),
            ].filter(Boolean).join('\n').slice(0, 4000);
            const bundle = await resolveAssociations({
                app: this.app,
                project: ctx.project,
                task: 'body',
                text,
                presentEntities: focusTerms,
                chapter: ctx.chapterNum,
                budgetTokens: Math.max(150, Math.min(deficit, 1200)),
                alreadyInjected: Object.values(ctx.vars).filter(Boolean),
            });
            return bundle.text;
        } catch (e) {
            log.warn('[StepRunner] 溢出补检失败，继续压缩:', e);
            return '';
        }
    }

    /**
     * 关联查询：按当前场景/在场实体补人物、关系、到期伏笔、时间线与章节记忆。
     *
     * @param ctx - 上下文
     * @param stepKey - 当前步骤
     * @returns 注入文本与成本
     */
    /** 本章关联索引 memo（项目+章内一次构建；DSH-20261114-06） */
    private linkageMemo: { project: string; chapter: string; text: string } | null = null;
    /** 关联索引缺失已上报的项目（accept ③：每项目一次 info，不刷屏） */
    private linkageMissingNotified = new Set<string>();

    /**
     * 本章关联索引尾部（DSH-20261114-06，audit §四-4）。
     *
     * 旧单章弹窗一直把 linkage.promptText 注入正文 prompt，一键链路此前只拿
     * linkage 定伏笔到期——文本本体从不进 prompt。本项目/章内 memo 一次构建
     *（buildStoryLinkage 自带 ≤1800 截断，这里 slice 双保险）；缺失每项目只报
     * 一次 info（不弹 Notice，仅进降级事件池）——新项目没有关联索引是常态。
     *
     * @param ctx - 上下文
     * @param stepKey - 当前步骤
     * @returns 尾部文本与缺失标记
     */
    /**
     * 场景级精确上下文尾部（M5）：从 Scene 展开取当前场景，按在场 ID 装配。
     *
     * @param ctx - 步骤上下文
     * @param stepKey - 步骤键
     * @returns 段落（空表示无场景数据，不阻断）
     */
    /**
     * 一致性约束尾部（M6）：读断言.json → 按在场实体全量筛选 → 分批渲染。
     *
     * @param ctx - 步骤上下文
     * @param stepKey - 步骤键
     * @returns 段落（空表示无断言，不阻断）
     */
    /**
     * 节奏报告尾部（M10）：情绪规划 → 强度曲线 → 基准推导 → 偏离检测。
     *
     * @param ctx - 步骤上下文
     * @param stepKey - 步骤键
     * @returns 段落（空表示无情绪规划数据，不阻断）
     */
    private async loadRhythmTail(ctx: StepRunCtx, stepKey: string): Promise<{ text: string; missing?: boolean }> {
        void stepKey;
        const text = String(ctx.stepResults?.['emotionPlan'] ?? '');
        if (!text.trim()) return { text: '', missing: true };
        try {
            const scenes = parseEmotionIntensities(text);
            if (scenes.length < 2) return { text: '', missing: true };
            const deviations = detectRhythmDeviations(scenes);
            return { text: renderRhythmReport(scenes, deviations), missing: false };
        } catch { // silent-ok: 节奏报告是增强尾部，失败不阻断写作
            return { text: '', missing: true };
        }
    }

    private async loadAssertionConstraintTail(ctx: StepRunCtx, stepKey: string): Promise<{ text: string; missing?: boolean }> {
        void stepKey;
        const path = `${ctx.project}/04-项目总控/一致性审核/断言.json`;
        const file = this.plugin.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) return { text: '', missing: true };
        try {
            const raw = JSON.parse(await this.plugin.app.vault.read(file));
            const sceneText = String(ctx.stepResults?.['sceneExpand'] ?? '');
            let anchorIds: string[] = [];
            if (sceneText.trim() && this.plugin.buildSceneContext) {
                const pack = await this.plugin.buildSceneContext(ctx.project, sceneText, 1);
                anchorIds = (pack.session as { anchorIds?: string[] } | null)?.anchorIds ?? [];
            }
            if (anchorIds.length === 0) return { text: '', missing: true };
            const pack = buildAssertionConstraintPack(parseAssertions(raw), anchorIds);
            const text = renderAssertionConstraintSection(pack);
            return { text, missing: pack.missing.length > 0 };
        } catch { // silent-ok: 一致性约束是增强尾部，失败不阻断写作
            return { text: '', missing: true };
        }
    }

    private async loadSceneContextTail(ctx: StepRunCtx, stepKey: string): Promise<{ text: string; missing?: boolean }> {
        void stepKey;
        const sceneText = String(ctx.stepResults?.['sceneExpand'] ?? '');
        if (!sceneText.trim()) return { text: '', missing: true };
        try {
            if (!this.plugin.buildSceneContext) return { text: '', missing: true };
            const pack = await this.plugin.buildSceneContext(ctx.project, sceneText, 1);
            if (!pack.section) return { text: '', missing: true };
            // M11：在场角色口吻样本（只注入在场角色，缺样本不阻断）
            let voiceSection = '';
            try {
                const anchorIds = (pack.session as { anchorIds?: string[] } | null)?.anchorIds ?? [];
                if (anchorIds.length > 0) {
                    const index = await this.plugin.getProjectIndex(ctx.project);
                    const frontmatters: Record<string, Record<string, unknown> | undefined> = {};
                    for (const entry of index.entries) {
                        const file = this.plugin.app.vault.getAbstractFileByPath(entry.path);
                        if (file instanceof TFile) {
                            frontmatters[entry.path] = this.plugin.app.metadataCache.getFileCache(file)?.frontmatter;
                        }
                    }
                    voiceSection = renderVoiceSampleSection(selectVoiceSamples(index.entries, frontmatters, anchorIds));
                }
            } catch { // silent-ok: 口吻样本是增强内容，失败不阻断写作
                voiceSection = '';
            }
            const text = [pack.section, voiceSection].filter(Boolean).join('\n\n');
            return { text, missing: pack.assembly.coverage.missing.length > 0 };
        } catch { // silent-ok: 场景上下文是增强尾部，失败不阻断写作
            return { text: '', missing: true };
        }
    }

    private async loadStoryLinkageTail(ctx: StepRunCtx, stepKey: string): Promise<{ text: string; missing?: boolean }> {
        void stepKey;
        try {
            if (this.linkageMemo && this.linkageMemo.project === ctx.project && this.linkageMemo.chapter === ctx.chapterName) {
                return { text: this.linkageMemo.text, missing: !this.linkageMemo.text };
            }
            const contextManager = this.plugin.engineRegistry.get(ENGINE_NAMES.CONTEXT_MANAGER);
            const linkage = await contextManager?.buildStoryLinkage(ctx.project, ctx.chapterName);
            // buildStoryLinkage 自带 LINKAGE_PROMPT_LIMIT（≤1800）截断；slice 双保险，
            // 防 linkage 来源改成旧版对象时超限
            const text = String(linkage?.promptText || '').slice(0, LINKAGE_PROMPT_LIMIT);
            this.linkageMemo = { project: ctx.project, chapter: ctx.chapterName, text };
            if (!text && !this.linkageMissingNotified.has(ctx.project)) {
                this.linkageMissingNotified.add(ctx.project);
                getDegradationNotifier().notify({
                    source: 'injection',
                    dimension: 'story-linkage',
                    from: 'story_linkage',
                    to: 'not_injected',
                    reason: '一键链路未注入本章关联索引（缺失或为空；新项目属常态）',
                    severity: 'info',
                    recoverable: true,
                });
            }
            return { text, missing: !text };
        } catch (e) {
            log.warn('[StepRunner] 关联索引构建失败，已跳过:', e);
            return { text: '', missing: true };
        }
    }

    private async loadAssociationContext(ctx: StepRunCtx, stepKey: string): Promise<{ text: string; tokens: number; skipped?: string }> {
        try {
            const task = stepKey === STEP_KEYS.ANALYSIS_REPORT ? 'analysis' : stepKey === STEP_KEYS.QUALITY_CONTROL ? 'quality' : 'body';
            const text = [
                ctx.stepResults['infoPlan'] || '',
                ctx.stepResults['sceneExpand'] || '',
                ctx.stepResults['outline'] || '',
                (ctx.stepResults[STEP_KEYS.BODY_GENERATION] || '').slice(-1600),
                ctx.vars['chapPlan'] || '',
            ].filter(Boolean).join('\n').slice(0, 6000);
            const alreadyInjected = [
                'worldView', 'settingLib', 'allChars', 'unrevealedForeshadow', 'timelineEvents',
                'longTermMemory', 'prevChaptersSummary', 'entityRelations', 'sceneCardDigest',
            ].map((key) => ctx.vars[key] || '').filter(Boolean);
            const bundle = await resolveAssociations({
                app: this.app,
                project: ctx.project,
                task,
                text,
                chapter: ctx.chapterNum,
                alreadyInjected,
            });
            return { text: bundle.text, tokens: bundle.tokens, skipped: bundle.skipped };
        } catch (e) {
            log.warn('[StepRunner] 关联查询失败，已跳过:', e);
            return { text: '', tokens: 0, skipped: 'error' };
        }
    }

    /**
     * 正文硬约束尾部：真实 prose 样章 + 弱/强对照。
     * 放在 system prompt，避免被 prompt-budget 的 extraTail 优先后裁掉。
     */
    private async loadBodyKnowledgeParts(ctx: StepRunCtx): Promise<{ extra: string; system: string }> {
        const extra = await this.loadBodyKnowledge(ctx);
        const blocks: string[] = [];
        try {
            const library = StyleFingerprintLibrary.get(this.app, ctx.project);
            await library.loadGlobal();
            await library.loadProject();
            await library.loadGlobalState(ctx.project);
            await library.loadIntensityConfigs();
            const enabled = await library.getEnabledFingerprints();
            const query = [
                (ctx.stepResults[STEP_KEYS.BODY_GENERATION] || '').slice(-800),
                ctx.stepResults['outline'] || '',
                (ctx.stepResults['sceneExpand'] || '').slice(0, 1200),
            ].filter(Boolean).join('\n');
            const selection = await selectBodyStyleSamples(
                this.app,
                ctx.project,
                enabled,
                query || ctx.vars.outlineContent || '',
                3,
            );
            const sampleBlock = formatStyleSamplesForPrompt(selection);
            if (sampleBlock) blocks.push(sampleBlock);

            // 弱/强对照：只注入一对，失败静默（用户没建对照库时不产生噪音）
            try {
                const contrastFile = this.app.vault.getAbstractFileByPath(pjContrastLibrary(ctx.project));
                if (contrastFile instanceof TFile) {
                    const raw = await this.app.vault.read(contrastFile);
                    const pair = selectContrastPair(parseContrastLibrary(raw), ctx.vars._sceneType);
                    const contrast = formatContrastPairForPrompt(pair);
                    if (contrast) blocks.push(contrast);
                }
            } catch (e) {
                log.debug('[StepRunner] 读取写作对照库失败，跳过:', e);
            }
        } catch (e) {
            log.warn('[StepRunner] 正文样章注入失败，跳过:', e);
        }
        return { extra, system: blocks.join('\n\n') };
    }

    /**
     * 正文生成知识注入：文笔指纹（风格/节奏/技巧/人物要点）。
     * 以前只有旧路径 AIEngine.generateChapter 调用 injectForBodyGeneration，
     * 11 步流水线的正文因此拿不到向导/指纹库生成的文笔信息。
     */
    private async loadBodyKnowledge(ctx: StepRunCtx): Promise<string> {
        const parts: string[] = [];
        try {
            const profileManager = this.plugin.engineRegistry.get(ENGINE_NAMES.WRITING_PROFILE_MANAGER);
            const injector = this.plugin.engineRegistry.get(ENGINE_NAMES.KNOWLEDGE_INJECTOR);
            const profile = await profileManager.load(ctx.project);
            if (profile && profile.fingerprint.injectionStrength > 0) {
                const injection = await injector.injectForBodyGeneration(profile, {
                    projectPath: ctx.project,
                    chapterIndex: ctx.chapterNum,
                    outline: ctx.vars.outlineContent || ctx.stepResults['outline'] || '',
                    emotionPlan: ctx.vars.emotionPlan || ctx.stepResults['emotionPlan'] || '',
                    sceneType: ctx.vars._sceneType || undefined,
                    ragSink: this.ragSinkFor(ctx),
                });
                if (injection) parts.push(injection);
            }
        } catch (e) {
            log.warn('[StepRunner] 正文知识注入失败，跳过:', e);
        }

        // 记忆碎片：此前 11 步正文恒为空（gatherAll 没传场景文本），V2 的「记忆触发」从未生效
        try {
            const sceneText = [ctx.stepResults['outline'], ctx.stepResults['sceneExpand']]
                .filter((s) => s && s.trim())
                .join('\n')
                .slice(0, 6000);
            const protagonistName = ctx.vars.protagonistName || '';
            const presentCharacters = (ctx.vars.allChars || '')
                .split('\n')
                .map((line) => line.match(/^-\s*([^：:]+)/)?.[1]?.trim())
                .filter((name): name is string => Boolean(name))
                .slice(0, 12);
            if (sceneText && protagonistName && presentCharacters.length > 0) {
                const memory = await this.plugin.ctxManager.gatherMemories(
                    ctx.project,
                    sceneText,
                    presentCharacters,
                    protagonistName,
                    ctx.chapterNum,
                );
                if (memory.triggered_memories_prompt) {
                    parts.push(memory.triggered_memories_prompt);
                }
            }
        } catch (e) {
            log.warn('[StepRunner] 记忆碎片匹配失败，跳过:', e);
        }

        return parts.join('\n\n');
    }

    /** 大纲摘要知识注入：画像读取 / 强度判断 / 失败降级集中在本类，避免装配模块反向依赖 engine-registry */
    private async loadOutlineKnowledge(ctx: StepRunCtx): Promise<string> {
        try {
            // 通过 EngineRegistry 获取共享实例，避免多实例状态不同步
            const profileManager = this.plugin.engineRegistry.get(ENGINE_NAMES.WRITING_PROFILE_MANAGER);
            const injector = this.plugin.engineRegistry.get(ENGINE_NAMES.KNOWLEDGE_INJECTOR);
            const profile = await profileManager.load(ctx.project);
            if (profile && profile.fingerprint.injectionStrength > 0) {
                const injection = await injector.injectForOutline(profile, {
                    projectPath: ctx.project,
                    chapterIndex: ctx.chapterNum,
                    outline: ctx.vars.outlineContent || '',
                });
                return injection || '';
            }
        } catch (e) {
            log.warn('[StepRunner] 大纲摘要知识注入失败，跳过:', e);
        }
        return '';
    }

    constructor(
        private app: App,
        private plugin: NovelWriterPluginAPI,
        callbacks?: Partial<StepRunnerCallbacks>,
        deps?: { settlementPrimitive?: typeof executeSettlementPrimitive },
    ) {
        this.aiEngine = plugin.aiEngine;
        this.settlementEngine = plugin.engineRegistry.get(ENGINE_NAMES.SETTLEMENT_ENGINE);
        // 允许测试注入结算原语（默认即真实实现）
        this.settlementPrimitive = deps?.settlementPrimitive ?? executeSettlementPrimitive;
        // 合并默认空实现与传入的回调
        this.callbacks = { ...NOOP_CALLBACKS, ...callbacks };
        // 初始化结果持久化模块
        this.resultSaver = new StepResultSaver({
            app,
            deps: {
                getPlugin: () => this.plugin,
                showNotice: (msg, dur) => this.callbacks.showNotice?.(msg, dur),
                // 缺陷 112：一键完成期间由宿主临时降级确认模式（用户仍可保留 always 设置）
                getBodyConfirmModeOverride: () => this.callbacks.getBodyConfirmModeOverride?.() ?? null,
            },
        });
        // 初始化弹窗控制器
        this.modalController = new StepModalController(app, {
            getAIEngine: () => this.aiEngine,
            getPlugin: () => this.plugin,
            saveStepResult: (k, c, d, n, v) => this.saveStepResult(k, c, d, n, v),
            callbacks: this.callbacks,
            invalidateSteps: (stepKeys: string[], markStale?: boolean) =>
                this.callbacks.invalidateSteps?.(stepKeys, markStale),
        });
    }

    private async callAIWithRetry(
        systemPrompt: string,
        userPrompt: string,
        model: string,
        temperature: number,
        maxTokens: number,
        stepLabel: string,
        signal?: AbortSignal,
        thinking?: { thinkingMode?: ThinkingMode; thinkingBudget?: number; endpoint?: string; apiKey?: string; disableFallback?: boolean },
    ): Promise<APIResponse> {
        return callAIWithRetryPrimitive(
            this.retryHost(),
            systemPrompt,
            userPrompt,
            model,
            temperature,
            maxTokens,
            stepLabel,
            signal,
            thinking,
        );
    }

    private async callAIStreamWithRetry(
        systemPrompt: string,
        userPrompt: string,
        model: string,
        temperature: number,
        maxTokens: number,
        stepLabel: string,
        onChunk: (text: string, done: boolean) => void,
        signal?: AbortSignal,
        thinking?: { thinkingMode?: ThinkingMode; thinkingBudget?: number; endpoint?: string; apiKey?: string; disableFallback?: boolean },
    ): Promise<APIResponse> {
        return callAIStreamWithRetryPrimitive(
            this.retryHost(),
            systemPrompt,
            userPrompt,
            model,
            temperature,
            maxTokens,
            stepLabel,
            onChunk,
            signal,
            thinking,
        );
    }

    /**
     * 输出仍被截断时给用户可见提示。
     * 只写日志会让「半章」被当成完整章节保存，用户无从判断结尾是否缺失。
     * @param result - 结果
     * @param label - 标签
     */
    warnIfTruncated(result: APIResponse, label: string): void {
        warnIfTruncatedPrimitive(this.retryHost(), result, label);
    }

    /**
     * 正文后自动蒸馏（`distillBackflowMode === 'auto'`）。
     *
     * 只在本章还没有蒸馏侧车时调用一次模型；产物与正文内嵌蒸馏行走同一套
     * 落盘逻辑（清单 + 侧车 + 时间轴账本），失败只提示，不影响正文。
     *
     * @param ctx - 步骤上下文
     * @param body - 已落盘的正文
     * @param stepModel - 本次正文使用的模型（沿用同一模型做蒸馏）
     * @param signal - 取消信号
     */
    private async runAutoDistill(
        ctx: StepRunCtx,
        body: string,
        stepModel: string,
        signal?: AbortSignal,
    ): Promise<void> {
        const bodyPath = this.resultSaver.getLastBodyPath();
        const text = String(body ?? '').trim();
        if (!bodyPath || !text) return;

        const fs = this.getFS();
        let bodyHash = distillBodyHash(text);
        try {
            // 以磁盘正文为准（BodyWriter 会规整段落/标题，模型原文哈希会与批量扫描不一致）
            bodyHash = distillBodyHash(await fs.read(bodyPath));
        } catch {
            // 读不到磁盘正文时退回本次输出哈希
        }
        const statePath = distillStatePathForBody(bodyPath);
        let state: DistillState | null = null;
        try {
            if (await fs.exists(statePath)) state = parseDistillState(await fs.read(statePath));
        } catch {
            state = null;
        }
        const recordPath = distillRecordPathForBody(bodyPath);
        const shouldRun = async (): Promise<boolean> => {
            if (isDistillFresh(state, bodyHash)) {
                try {
                    return !(await fs.exists(recordPath));
                } catch {
                    return false;
                }
            }
            if (state?.status === 'processing' && !isDistillProcessingExpired(state)) return false;
            // 状态缺失/过期时也要先看侧车：正文里已有的蒸馏块已经生成侧车，
            // 再调一次模型只会覆盖它（writeback 下还会二次回写权威数据）。
            try {
                if (await fs.exists(recordPath)) return false;
            } catch {
                return false;
            }
            return true;
        };

        this.callbacks.showProgress(t('distillApply.autoRunning'));
        try {
            if (!(await shouldRun())) return;
            await this.writeDistillStateSafe(bodyPath, {
                version: 1,
                chapterName: ctx.chapterName,
                chapterNum: ctx.chapterNum,
                bodyHash,
                status: 'processing',
                model: stepModel,
                protocolVersion: 2,
                startedAt: new Date().toISOString(),
            });
            const outcome = await runAutoDistillOnce({
                hasRecord: async () => fs.exists(recordPath).catch(() => false),
                shouldRun,
                callAI: async (systemPrompt, userPrompt) => {
                    const result = await this.callAIWithRetry(
                        systemPrompt,
                        userPrompt,
                        stepModel,
                        0.3,
                        8192,
                        t('distillApply.autoRunning'),
                        signal,
                    );
                    return result.content || '';
                },
                saveArtifacts: (raw, path, name, num) =>
                    this.resultSaver.saveDistillArtifacts(raw, path, name, num, { bodyHash, model: stepModel }),
            }, {
                bodyPath,
                body: text,
                chapterName: ctx.chapterName,
                chapterNum: ctx.chapterNum,
                projectBrief: [ctx.vars.worldView, ctx.vars.allChars].filter(Boolean).join('\n').slice(0, 300),
                characterRoster: String(ctx.vars.allChars || '').slice(0, 200),
            });
            if (outcome === 'saved') {
                this.callbacks.showNotice?.(t('distillApply.autoDone'), 5000);
                if (this.plugin.settings?.distillBackflowMode === 'writeback') {
                    await this.applyWritebackFromSidecar(ctx, bodyPath);
                }
            } else if (outcome === 'no-lines') {
                await this.writeDistillStateSafe(bodyPath, {
                    version: 1,
                    chapterName: ctx.chapterName,
                    chapterNum: ctx.chapterNum,
                    bodyHash,
                    status: 'failed',
                    model: stepModel,
                    protocolVersion: 2,
                    finishedAt: new Date().toISOString(),
                    error: '模型未产出 SC+EL（协议最低有效要求未满足）',
                });
                this.callbacks.showNotice?.(t('distillApply.autoEmpty'), 4000);
            }
        } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            await this.writeDistillStateSafe(bodyPath, {
                version: 1,
                chapterName: ctx.chapterName,
                chapterNum: ctx.chapterNum,
                bodyHash,
                status: 'failed',
                model: stepModel,
                protocolVersion: 2,
                finishedAt: new Date().toISOString(),
                error: message,
            });
            log.warn('[StepRunner] 正文后自动蒸馏失败（不影响正文）:', e);
            this.callbacks.showNotice?.(t('distillApply.autoFailed'), 5000);
        } finally {
            this.callbacks.hideProgress?.();
        }
    }

    /** 状态写失败不阻断自动蒸馏（状态只影响 UI/批量扫描） */
    private async writeDistillStateSafe(bodyPath: string, state: DistillState): Promise<void> {
        try {
            await this.resultSaver.writeDistillState(bodyPath, state);
        } catch (e) { // silent-ok: 状态文件是辅助数据，写失败不影响正文/侧车/回写
            log.warn('[StepRunner] 蒸馏状态写入失败（不影响正文）:', e);
        }
    }

    /**
     * writeback 模式：读取刚写出的侧车并回写权威数据。
     *
     * @param ctx - 步骤上下文
     * @param bodyPath - 正文路径
     */
    private async applyWritebackFromSidecar(ctx: StepRunCtx, bodyPath: string): Promise<void> {
        const recordPath = distillRecordPathForBody(bodyPath);
        try {
            const fs = this.getFS();
            if (!(await fs.exists(recordPath))) return;
            const record = parseDistillRecord(await fs.read(recordPath));
            if (!record) return;
            const result = await applyDistillBackflow(this.app, fs, ctx.project, record);
            // 部分权威数据写入失败时 backflowErrors 非空：必须先提示失败明细，
            // 不能只报「回写完成」（AR39；与 command-ui-executor 单章应用同口径）。
            const backflowErrors = result.backflowErrors ?? [];
            if (backflowErrors.length > 0) {
                this.callbacks.showNotice?.(t('distillApply.backflowPartial', {
                    error: backflowErrors.join('；'),
                }), 8000);
            } else if ((result.characterApplied ?? 0) + (result.promiseApplied ?? 0) + (result.timelineApplied ?? 0)
                + (result.sceneVisitsApplied ?? 0) + (result.relationshipApplied ?? 0) > 0) {
                this.callbacks.showNotice?.(t('distillApply.backflowDone', {
                    character: String(result.characterApplied ?? 0),
                    promise: String(result.promiseApplied ?? 0),
                    timeline: String(result.timelineApplied ?? 0),
                    map: String(result.sceneVisitsApplied ?? 0),
                    relationship: String(result.relationshipApplied ?? 0),
                }), 8000);
            }
        } catch (e) {
            log.warn('[StepRunner] 蒸馏回写权威数据失败（正文与摘要不受影响）:', e);
            this.callbacks.showNotice?.(t('distillApply.backflowPartial', {
                error: e instanceof Error ? e.message : String(e),
            }), 8000);
        }
    }

    /** 统一失效传播：优先走 ChapterStateManager 的同步实现 */
    private invalidateSteps(ctx: StepRunCtx, stepKeys: string[]): void {
        if (ctx.invalidateSteps) {
            ctx.invalidateSteps(stepKeys);
            return;
        }
        for (const key of stepKeys) ctx.stepCompleted.delete(key);
    }

    /** 获取 FileSystemPort 实例（懒加载） */
    private getFS(): FileSystemPort {
        if (!this.fs) {
            this.fs = new ObsidianFileSystem(this.app);
        }
        return this.fs;
    }

    /** 获取 VaultMetaPort 实例（懒加载） */
    private getVaultMeta(): VaultMetaPort {
        if (!this.vaultMeta) {
            this.vaultMeta = new ObsidianVaultMeta(this.app);
        }
        return this.vaultMeta;
    }

    /**
     * 正文保存后聚合「本章四项校验」（字数 / 格式 / 视角 / 钩子）。
     *
     * 不新增判定规则：四项输入分别来自既有链路——
     *  - 字数：与第 7 步硬门禁 postCheckWordCount 同口径（finalContent.length vs
     *    defaultWordCount × getBusinessThreshold('wordMinRatio')）；
     *  - 格式：落盘契约（BodyWriter#resolveContract）+ analyzeBodyFormat 的偏离统计；
     *  - 视角：一致性审核共用的 detectPerspectiveMix；
     *  - 钩子：QualityGate 结构层 endingHookPresent（章纲来自 parseInfoPlanFields）。
     *
     * 只发诊断事件 + 写四校验结果文件，不阻断、不触发修订。
     *
     * @param body - 已保存的正文
     * @param ctx - 步骤运行上下文
     * @param endingHookPresent - QualityGate 结尾钩子检测结果
     * @param stepKey - 步骤 key
     * @param stepLabel - 步骤名
     * @returns 聚合报告
     */
    private async runFourChecks(
        body: string,
        ctx: StepRunCtx,
        endingHookPresent: boolean,
        stepKey: string,
        stepLabel: string,
    ): Promise<FourCheckReport> {
        const contract = await new BodyWriter({ app: this.app, fs: this.getFS() }).resolveContract(ctx.project);
        const planFields = parseInfoPlanFields(ctx.vars.infoPlan || '');
        const hookDeclared = planFields.hookContent.trim();
        const report = buildFourCheckReport({
            chapterName: ctx.chapterName,
            wordCount: body.length,
            targetWords: ctx.defaultWordCount || 3000,
            wordMinRatio: getBusinessThreshold('wordMinRatio'),
            format: analyzeBodyFormat(body, contract),
            perspective: detectPerspectiveMix(body),
            hook: {
                required: hookDeclared ? 1 : 0,
                hookType: planFields.hookType.trim() || undefined,
                present: hookDeclared ? endingHookPresent : null,
            },
        });
        this.emitDiagnostic(
            report.warnCount > 0 ? 'warning' : 'info',
            'step',
            report.summary,
            stepKey,
            stepLabel,
            { detail: renderFourCheckReport(report) },
        );
        try {
            await new FourCheckStore(this.app).record(ctx.project, report);
        } catch (e) {
            log.warn('[StepRunner] 四项校验结果写入失败（不影响正文）:', e);
        }
        return report;
    }

    // ============================================================
    // 结构化执行事件 / 失败 / 调试日志
    // ============================================================
    private emitEvent(
        type: string,
        level: 'debug' | 'info' | 'success' | 'warning' | 'error',
        message: string,
        stepKey: string,
        stepLabel: string,
        detail?: string,
    ): void {
        this.callbacks.onExecutionEvent?.({ type, level, message, stepKey, stepLabel, detail });
    }

    private emitDiagnostic(
        level: 'debug' | 'info' | 'success' | 'warning' | 'error',
        scope: 'step' | 'run' | 'api' | 'save' | 'prompt' | 'ui',
        message: string,
        stepKey?: string,
        stepLabel?: string,
        extra?: { detail?: string; stack?: string },
    ): void {
        this.callbacks.onDiagnostic?.({
            level,
            scope,
            message,
            stepKey,
            stepLabel,
            detail: extra?.detail,
            stack: extra?.stack,
        });
    }

    /**
     * 两种执行模式共用的失败上报入口。
     * showError/showNotice 仍保留给旧调用方与测试；UI 层会把重复文本合并成一条。
     */
    private reportFailure(input: {
        stepKey: string;
        stepLabel: string;
        message: string;
        kind?: StepFailureKind;
        detail?: string;
        missing?: string[];
        retryable?: boolean;
        stack?: string;
    }): void {
        const failure = createStepFailure(input);
        this.callbacks.onStepFailure?.(failure);
        this.emitDiagnostic('error', 'step', input.message, input.stepKey, input.stepLabel, {
            detail: [input.detail, failure.suggestion].filter(Boolean).join('\n'),
            stack: input.stack,
        });
    }

    // ============================================================
    // 结果持久化（委托给 StepResultSaver）
    // ============================================================
    /**
     * 保存步骤结果。
     *
     * @param stepKey - 步骤键
     * @param content - 内容
     * @param chapDir - 章节目录
     * @param chapterName - 章节名
     * @param volume - 卷
     * @param meta - 参数
     * @returns 是否成功
     */
    async saveStepResult(
        stepKey: string,
        content: string,
        chapDir: string,
        chapterName: string,
        volume: string,
        meta?: StepSaveMeta,
    ): Promise<boolean> {
        // v4.23：所有保存路径统一带上版本归因（模板/规则/人味/实验组），
        // 否则事后无法判断「这段结果是用哪版规则生成的」。
        const enriched: StepSaveMeta = {
            ...meta,
            ...await this.versionMetaForStep(stepKey, chapDir),
        };
        return this.resultSaver.saveStepResult(stepKey, content, chapDir, chapterName, volume, enriched);
    }

    /** 当前生效的模板/规则/人味版本（保存与账本共用） */
    private async versionMetaForStep(stepKey: string, chapDir: string): Promise<StepSaveMeta> {
        const settings = this.plugin.settings;
        const captured = this.promptMetaByStep.get(stepKey);
        const variant = promptVariantOf(stepKey);
        let rulesVersion = String(settings.activeRulesVersion || '') || 'auto';
        let rulesHash = '';
        try {
            const project = projectIdFromPath(chapDir);
            const status = await RulesService.getInstance(this.app).checkRulesVersion(project);
            rulesVersion = status.version || rulesVersion;
            rulesHash = status.currentHash || '';
        } catch (e) {
            log.warn('[StepRunner] 读取规则版本归因失败:', e);
        }
        const voiceMode = settings.humanVoiceMode === 'quota' ? 'quota' : 'exemplar';
        return {
            templateId: captured?.templateId || variant?.id || '',
            templateVersion: captured?.templateVersion || variant?.version || '',
            templateHash: captured?.templateHash || '',
            rulesVersion,
            rulesHash,
            voiceMode: stepKey === STEP_KEYS.BODY_GENERATION ? voiceMode : '',
            experimentGroup: String(settings.experimentGroup || ''),
        };
    }

    /**
     * 把修正写回正文。
     *
     * @param fixContent - 修正内容
     * @param chapDir - 章节目录
     * @param chapterName - 章节名
     * @param volume - 卷
     * @returns 是否真正写入正文
     */
    async writeFixToBody(fixContent: string, chapDir: string, chapterName: string, volume: string): Promise<boolean> {
        return this.resultSaver.writeFixToBody(fixContent, chapDir, chapterName, volume);
    }

    /**
     * 提取实体名。
     *
     * @param project - 项目（路径或对象）
     * @returns 名称数组
     */
    async getEntityNames(project: string) {
        return this.resultSaver.getEntityNames(project);
    }

    /**
     * 提取实体名称（内部使用）
     */
    private async extractEntityNames(project: string) {
        return this.resultSaver.getEntityNames(project);
    }

    // ============================================================
    // 弹窗控制器（委托给 StepModalController）
    // ============================================================
    /**
     * 执行去 AI 味改写。
     *
     * @param stepResults - 步骤结果
     * @param renderInContainer - 渲染容器
     * @param tabContent - 页签内容
     * @param setIsLoading - 加载状态设置函数
     * @param chapDir - 章节目录
     * @param chapterName - 章节名
     * @param volume - 卷
     * @param stepCompleted - 步骤完成状态
     * @returns 结果
     */
    async executeDeaiRewrite(
        stepResults: Record<string, string>,
        renderInContainer: (container: HTMLElement) => Promise<void>,
        tabContent: HTMLElement,
        setIsLoading: (loading: boolean) => void,
        chapDir: string,
        chapterName: string,
        volume: string,
        stepCompleted: Set<string>,
    ): Promise<void> {
        return this.modalController.executeDeaiRewrite(stepResults, renderInContainer, tabContent, setIsLoading, chapDir, chapterName, volume, stepCompleted);
    }

    /**
     * 执行迭代精修。
     *
     * @param stepResults - 步骤结果
     * @param vars - 变量表
     * @param chapterNum - 章号
     * @param buildTemplateVars - 模板变量构建函数
     * @param renderInContainer - 渲染容器
     * @param tabContent - 页签内容
     * @param setIsLoading - 加载状态设置函数
     * @param chapDir - 章节目录
     * @param chapterName - 章节名
     * @param volume - 卷
     * @param stepCompleted - 步骤完成状态
     * @returns 结果
     */
    async executeIterativeRefine(
        stepResults: Record<string, string>,
        vars: Record<string, string>,
        chapterNum: number,
        buildTemplateVars: () => Promise<Record<string, string>>,
        renderInContainer: (container: HTMLElement) => Promise<void>,
        tabContent: HTMLElement,
        setIsLoading: (loading: boolean) => void,
        chapDir?: string,
        chapterName?: string,
        volume?: string,
        stepCompleted?: Set<string>,
    ): Promise<void> {
        return this.modalController.executeIterativeRefine(stepResults, vars, chapterNum, buildTemplateVars, renderInContainer, tabContent, setIsLoading, chapDir, chapterName, volume, stepCompleted);
    }

    /**
     * 创建步骤浮层。
     *
     * @param tabContent - 页签内容
     * @returns 元素
     */
    createStepOverlay(tabContent: HTMLElement): { overlay: HTMLElement; panel: HTMLElement } {
        return this.modalController.createStepOverlay(tabContent);
    }

    /**
     * 定向修订（闭环 v2）：
     * - 只取高/中优先级问题，最多 8 条，避免一次改太多；
     * - 把「锁定人物」写进 prompt，并要求不得删改；
     * - 修订稿必须通过 revision-guard（长度 ±10%、锁定人物不丢、对话占比不塌、非 JSON）才落盘；
     * - 采纳前先存一份章节版本，失败保留原稿。
     * @param stepResults - 步骤结果列表
     * @param chapDir - 章节目录
     * @param chapterName - 章节名
     * @param volume - 卷
     * @param stepCompleted - 步骤完成状态
     * @param lockedNames - 锁定名称
     */
    async executeTargetedRevision(
        stepResults: Record<string, string>,
        chapDir: string,
        chapterName: string,
        volume: string,
        stepCompleted: Set<string>,
        lockedNames?: string[],
    ): Promise<void> {
        const body = stepResults[STEP_KEYS.BODY_GENERATION] || '';
        if (!body.trim()) {
            this.callbacks.showError('没有正文可修订');
            return;
        }
        const allIssues = parseQualityControlReport(stepResults[STEP_KEYS.QUALITY_CONTROL] || '');
        if (allIssues.length === 0) {
            this.callbacks.showError('没有可执行的结构化质量问题：请先完成「质量控制」步骤');
            return;
        }
        const issues = [...allIssues]
            .sort((a, b) => (a.severity === 'high' ? 0 : 1) - (b.severity === 'high' ? 0 : 1))
            .slice(0, 8);
        if (allIssues.length > issues.length) {
            this.callbacks.showNotice(`定向修订只处理前 ${issues.length} 条（共 ${allIssues.length} 条，优先高优先级）`, NOTICE_WARNING);
        }

        const config = resolveTaskModelConfig(
            this.plugin.settings,
            'body',
            (model, endpoint) => this.plugin.resolveModelLimits(model, endpoint),
        );
        const tasks = new LongNovelSingleCallTasks(
            this.aiEngine,
            () => (this.plugin.settings.humanVoiceMode === 'quota' ? 'quota' : 'exemplar'),
        );
        const issueLines = issues.map(issue => [
            `维度: ${issue.dimension}`,
            `严重级: ${issue.severity}`,
            `证据: ${issue.evidence}`,
            issue.location ? `位置: ${issue.location}` : '',
            issue.suggestion ? `建议: ${issue.suggestion}` : '',
        ].filter(Boolean).join('；'));
        const locked = (lockedNames || []).filter(name => body.includes(name));
        // v4.25：修订期间给执行时间线一个可见状态（此前 40-60 秒无任何进度更新）
        this.callbacks.showProgress?.(`🎯 定向修订中：处理 ${issues.length} 条质控问题（1 次调用）...`);
        const result = await tasks.targetedRevision(body, issueLines, {
            projectId: chapDir ? projectIdFromPath(chapDir) : undefined,
            lockedFacts: locked.length > 0 ? [`以下人物必须保留且行为一致：${locked.join('、')}`] : [],
        });

        if (!result.ok) {
            const details = [
                result.error,
                ...result.violations.map(v => `${v.ruleId}: ${v.message}`),
            ].filter(Boolean).join('；');
            this.callbacks.showNotice(`定向修订失败：${details}`, NOTICE_WARNING);
            return;
        }

        const nextBody = result.value?.body || result.raw;
        const gate = evaluateRevision(body, nextBody, { lockedNames: locked });
        if (!gate.accept) {
            this.callbacks.showNotice(`定向修订未采纳（保留原稿）：${gate.reasons.join('；')}`, NOTICE_WARNING);
            return;
        }

        // 采纳前备份原稿，保证可回滚。
        // D-4（数据一致性二轮）：sourcePath 必须是真实正文文件——旧实现传 chapDir（目录），
        // 备份中心/rollbackToVersion 读到目录直接失败，这份「唯一备份」实际不可回滚。
        const project = chapDir ? projectIdFromPath(chapDir) : '';
        if (project) {
            const backupSource = this.resolveDiskBodyPath(project, chapDir, chapterName)
                ?? `${chapDir}/${getChapterFileName(chapterName, CHAPTER_FILE_TYPES.body)}`;
            let backupContent = body;
            try {
                // body 是剥离 frontmatter 的纯正文；版本回滚会原样写回，
                // 用它备份会把 status/tags/涉及人物等元数据清空。优先读磁盘原文。
                backupContent = await this.plugin.app.vault.adapter.read(backupSource);
            } catch (e) { // silent-ok: 读不到磁盘原文时退回纯正文，备份仍比没有好
                log.warn('[StepRunner] 定向修订前读取磁盘正文失败，备份内容退回纯正文:', e);
            }
            try {
                await new ChapterVersionService(this.plugin.app, new FileTxService(this.plugin.app)).saveVersion(
                    project, 'chapter', chapterName, backupSource, backupContent,
                    { type: 'manual', note: '定向修订前自动备份' },
                );
            } catch (e) { // silent-ok: 备份失败不阻断修订
                log.warn('[StepRunner] 定向修订前版本备份失败（继续修订）:', e); // silent-ok: 备份失败不阻断修订
            }
        }

        const changed = (result.value?.dimensions || [])
            .filter(item => item.changed)
            .map(item => item.dimension)
            .join('、');
        const previousBody = stepResults[STEP_KEYS.BODY_GENERATION] || '';
        stepResults[STEP_KEYS.BODY_GENERATION] = nextBody;
        let saved = false;
        try {
            saved = await this.saveStepResult(STEP_KEYS.BODY_GENERATION, nextBody, chapDir, chapterName, volume, {
                model: config.model,
                finishReason: 'stop',
                truncated: false,
            });
        } catch (e) { // silent-ok: 已通过 saved=false 走可见失败分支
            log.warn('[StepRunner] 修订稿写入失败:', e); // silent-ok: 已通过 saved=false 走可见失败分支
        }
        if (!saved) {
            // 保存失败/进入待确认区时磁盘正文仍是旧稿：内存也必须回滚，
            // 否则后续质控/结算会基于「只在内存里的新稿」继续，且 UI 误报修订完成。
            stepResults[STEP_KEYS.BODY_GENERATION] = previousBody;
            this.callbacks.showNotice(
                '⚠️ 修订稿未写入正文（可能已进入待确认区），本次不标记修订完成；请在待确认正文中采用。',
                NOTICE_WARNING,
            );
            return;
        }
        const invalidated = [STEP_KEYS.QUALITY_CONTROL, STEP_KEYS.ANALYSIS_REPORT, 'settlement'];
        for (const key of invalidated) stepCompleted.delete(key);
        this.callbacks.invalidateSteps?.(invalidated, true);

        // v4.25 修订复检：量化对照（AI味/对话占比/未消化问题线索），不耗额外调用
        let recheckSummary = '';
        if (this.plugin.settings.autoRecheckAfterRevision !== false) {
            const recheck = recheckRevision(body, nextBody, issues, { lockedNames: locked });
            recheckSummary = recheck.summary;
            this.callbacks.showNotice(`📊 修订复检：${recheck.summary}`, NOTICE_WARNING);
        }

        // v4.25 修订结果进执行登记表，Agent 经 get_execution_status 可读
        try {
            getExecutionLedger().recordCompleted({
                commandId: 'novel-writer-targeted-revision',
                project: project || chapDir,
                source: 'ui',
                detail: `${issues.length} 条问题；${changed || '已更新正文'}；${recheckSummary || '复检未开启'}`,
            });
        } catch (e) {
            log.warn('[StepRunner] 修订登记失败（不影响结果）:', e);
        }

        this.callbacks.showSuccess(`定向修订完成：${changed || '已更新正文'}（${issues.length} 条问题，单次调用，${result.durationMs}ms）`);
    }


    /**
     * 本步实际可用的窗口/输出上限。
     *
     * 不再从全局 maxContext/maxOutput 起算：全局值会被「最后选择的模型」覆盖，
     * 导致 Flash 的 4K 上限截断正文，或 Pro 的 131K 上限被规划步骤继承。
     * 这里直接取该模型自己的能力值（用户覆盖/本地探测/静态表由 resolveModelLimits 统一）。
     */
    private resolveStepBudgetLimits(
        model: string,
        budget?: { maxInput?: number; maxContext?: number; maxOutput?: number },
    ): { maxContext: number; maxOutput: number; maxInputTokens?: number } {
        try {
            // endpoint 必须传：不传就会按 settings.apiEndpoint 做严格匹配，
            // 设置里是 `.../v1`、供应商里是 `.../`，匹配失败后回退成 32768/8192，
            // 正文步骤的闸门因此只给 24K token（实测日志 ~24174t），与真实窗口差 40 倍。
            const resolved = this.plugin.resolveModelLimits(model, this.plugin.settings.apiEndpoint);
            const maxContext = budget?.maxContext ?? resolved.maxContext;
            const maxOutput = budget?.maxOutput ?? resolved.maxOutput;
            // 输入预算优先用任务层算好的 maxInput（已按窗口与输出预留分配）
            const rawInput = budget?.maxInput && budget.maxInput > 0
                ? budget.maxInput
                : Math.max(2048, maxContext - maxOutput - 1024);
            // 成本护栏：用户可设硬上限（0=不限），并统一夹到 200K，避免一次调用烧穿额度
            const userCap = Number(this.plugin.settings.contextTokenCap) || 0;
            const hardCap = 200_000;
            const maxInputTokens = Math.max(2048, Math.min(rawInput, userCap > 0 ? userCap : hardCap, hardCap));
            return { maxContext, maxOutput, maxInputTokens };
        } catch {
            return { maxContext: 32768, maxOutput: 8192, maxInputTokens: 24076 };
        }
    }

    /**
     * 步骤成功后的刷新入口（G6-5）。
     * 宿主提供 refreshAfterStep 时只重绘本步区域；否则退回整页重建。
     */
    private async afterStep(ctx: StepRunCtx): Promise<void> {
        if (ctx.refreshAfterStep) {
            ctx.refreshAfterStep();
            return;
        }
        await ctx.renderInContainer(ctx.tabContent);
    }

    /**
     * 执行当前步骤的 AI 请求（策略驱动分发）
     *
     * 用量归因：入口处 pushUsageScope 挂上 source=step + project + stepKey，
     * 本步所有 AI 调用写进用量账本时都会带上该归因（ai-api-client 读栈顶 scope）；
     * try/finally 覆盖执行体的全部提前 return 与异常，保证 scope 一定退出。
     * @param ctx - 上下文
     */
    async executeCurrentStep(ctx: StepRunCtx): Promise<void> {
        // D3：重试按钮依赖「最近一次执行的上下文」，必须在入口记录，
        // 且要在任何早退分支之前——否则请求失败后按钮拿到的永远是 null。
        this._lastCtx = ctx;

        if (ctx.isLoading) return;

        const currentStep = ALL_FULL_STEPS.find(s => s.index === ctx.currentStepIndex);
        if (!currentStep) return;
        const stepKey = currentStep.key;
        if (!stepKey) return;

        const exitUsage = pushUsageScope({ source: 'step', project: ctx.project, stepKey });
        try {
            await this.executeCurrentStepInner(ctx);
        } finally {
            exitUsage();
        }
    }

    /**
     * executeCurrentStep 的执行体（原逻辑不变；拆出以便用量 scope 包裹整个函数）。
     * @param ctx - 上下文
     */
    /**
     * 构造章节标签（用于门禁弹窗文案）。
     *
     * @param ctx - 步骤上下文
     * @returns 章节名或兜底文案
     */
    private buildChapterLabel(ctx: StepRunCtx): string {
        const name = ctx.vars?.['chapterName'] || ctx.vars?.['chapPosition'] || '';
        return String(name).trim() || '当前章节';
    }

    private async executeCurrentStepInner(ctx: StepRunCtx): Promise<void> {
        // D3：重试按钮依赖「最近一次执行的上下文」，必须在入口记录，
        // 且要在任何早退分支之前——否则请求失败后按钮拿到的永远是 null。
        this._lastCtx = ctx;

        if (ctx.isLoading) return;

        const currentStep = ALL_FULL_STEPS.find(s => s.index === ctx.currentStepIndex);
        if (!currentStep) return;
        const stepKey = currentStep.key;
        if (!stepKey) return;
        const stepLabel = currentStep.label;

        // 步骤执行门禁（2026-11-27，T8 最小可行子集）：高成本步骤执行前确认。
        // 云笔的完整三段式（草案→确认→写库验证）要改 step-runner 架构，
        // 本仓先实现「执行前告知」这一层，避免误触覆盖正文。
        const gateMode = this.plugin.settings.stepGateMode ?? 'costly';
        if (decideStepGate(currentStep, { mode: gateMode }) === 'needs-confirm') {
            const gate = buildStepGatePrompt(currentStep, this.buildChapterLabel(ctx));
            // 确认交互由宿主注入（engine 层不依赖 ui/，见 tests/unit/architecture）
            const confirmed = this.callbacks.confirmStepGate
                ? await this.callbacks.confirmStepGate(gate)
                : true;
            if (!confirmed) {
                this.emitEvent('step-skip', 'info', `已跳过：${stepLabel}`, stepKey, stepLabel);
                return;
            }
        }

        this.emitEvent('step-start', 'info', `开始执行：${stepLabel}`, stepKey, stepLabel);

        // 先占位再解析模板：resolveStepPrompt 是异步的，若等它结束才置 busy，
        // 用户在这段时间内二次点击会并行发起两次 AI 调用并竞写同一步骤文件。
        ctx.setIsLoading(true);
        this.callbacks.showProgress(`⏳ 执行中: ${currentStep.label}...`);

        const rawSystemPrompt = ctx.systemPromptEl?.value || '';
        const rawUserPrompt = ctx.userPromptEl?.value || '';
        // 正文提示词实验：在发送前再兜一次，保证用户没重绘页面时开关也生效；
        // 函数幂等，预览里已有的区块不会重复。
        const promptExperiments = applyPromptExperiments(
            rawSystemPrompt,
            rawUserPrompt,
            ctx.vars || {},
            { stepKey, settings: this.plugin.settings },
        );
        const systemPrompt = promptExperiments.systemPrompt;
        const userPrompt = promptExperiments.userPrompt;

        // 归因用「实际发送的文本」+ resolver 的模板来源/版本；用户手改 prompt 也能追溯。
        try {
            const resolved = await resolveStepPrompt(this.app, stepKey, ctx.vars || {});
            this.promptMetaByStep.set(stepKey, {
                templateId: resolved?.templateId || stepKey,
                templateVersion: resolved?.templateVersion || '',
                templateHash: hashContent(`${systemPrompt}
${userPrompt}`),
            });
        } catch (e) {
            log.warn('[StepRunner] 记录模板归因失败:', e);
        }

        if (!userPrompt.trim()) {
            const message = '用户提示词不能为空';
            this.reportFailure({ stepKey, stepLabel, message, kind: 'validation' });
            this.callbacks.showError(message);
            ctx.setIsLoading(false);
            this.callbacks.hideProgress();
            return;
        }

        const sendBtns = ctx.tabContent.querySelectorAll('.novel-writer-fw-btn-primary, .nw-step-action-primary');
        const originalTexts: string[] = [];
        sendBtns.forEach((b, i) => {
            const btn = b as HTMLButtonElement;
            originalTexts[i] = btn.textContent || '';
            btn.disabled = true;
            btn.classList.add('nw-btn-loading');
            btn.textContent = `⏳ 执行中：${currentStep.label}...`;
        });
        const restoreButtons = () => {
            sendBtns.forEach((b, i) => {
                const btn = b as HTMLButtonElement;
                btn.disabled = false;
                btn.classList.remove('nw-btn-loading');
                btn.textContent = originalTexts[i] || '';
            });
        };

        // 任务级模型/预算：正文用 pro 的输出上限，规划用 flash 的上限，
        // 不再让某一个模型的全局 maxOutput 决定所有步骤。
        const task = resolveTaskForStep(stepKey, currentStep.modelStrategy);
        // 温度按任务类型分档（2026-12-02）：用户手动滑杆 > 任务级覆盖 > 档位默认。
        // 默认值 1.4 是「自动」哨兵，表示用户没改过，不应真的发 1.4。
        const sliderRaw = ctx.temperatureSlider?.value;
        const sliderValue = parseFloat(sliderRaw || '');
        const userTouched = Number.isFinite(sliderValue) && Math.abs(sliderValue - 1.4) > 1e-6;
        const taskConfig = resolveTaskModelConfig(
            this.plugin.settings,
            task,
            (modelName, endpoint) => this.plugin.resolveModelLimits(modelName, endpoint),
            undefined,
            userTouched ? sliderValue : undefined,
        );
        const temperature = taskConfig.temperature;
        const stepModel = taskConfig.model;
        // 正文类步骤按目标字数收敛输出预算。
        // 真实事故（缺陷 91）：供应商 maxOutput 配 131072 时，正文步骤会申请 131072 token 输出，
        // 慢模型（SenseNova flash 类）单次请求 8 分钟仍未完成并被步骤超时中止，正文写不出来；
        // 同时 131072 的输出预留把输入预算反而压到 13 万，请求更慢。
        // 正文 2500–5000 字按 1.5 字符/token 约 1700–3300 token，12000 已给足 3 倍余量。
        // 缺陷 106：质量控制/分析报告同样需要收敛（8192）——实测在 131072 预留下
        // deepseek-flash 单步 8 分钟不返回（同一模型的小请求 377ms 即返回）。
        const stepCap = STEP_OUTPUT_CAP[stepKey];
        const stepMaxOutput = stepCap
            ? Math.min(taskConfig.maxOutput, stepCap)
            : taskConfig.maxOutput;
        const stepThinking = {
            thinkingMode: taskConfig.thinkingMode,
            thinkingBudget: taskConfig.thinkingBudget,
            endpoint: taskConfig.endpoint,
            apiKey: taskConfig.apiKey,
            disableFallback: taskConfig.sourceType === 'local',
        };

        // fix / finalFix 防御性前置校验（不在 ALL_FULL_STEPS 中，保留兼容）
        if (stepKey === 'fix' || stepKey === 'finalFix') {
            const preResult = preCheckQualityControl(ctx);
            if (!preResult.passed) {
                const message = preResult.error || '前置校验失败';
                this.reportFailure({ stepKey, stepLabel, message, kind: 'validation' });
                this.callbacks.showError(message);
                ctx.setIsLoading(false);
                this.callbacks.hideProgress();
                sendBtns.forEach((b, i) => {
                    const btn = b as HTMLButtonElement;
                    btn.disabled = false;
                    btn.classList.remove('nw-btn-loading');
                    btn.textContent = originalTexts[i] || '';
                });
                return;
            }
            if (preResult.warning) {
                this.callbacks.showNotice(preResult.warning, NOTICE_CRITICAL);
            }
        }

        try {
            // === 特例步骤：独立处理流程（不经过 callAI） ===

            if (stepKey === 'characterSoul') {
                await runCharacterSoulStep(this.specialHost(), ctx, restoreButtons);
                return;
            }

            if (stepKey === 'emotionPlan') {
                await runEmotionPlanStep(this.specialHost(), ctx, stepModel, restoreButtons);
                return;
            }

            if (stepKey === 'sceneExpand') {
                await runSceneExpandStep(this.specialHost(), ctx, stepModel, restoreButtons);
                return;
            }

            // === 策略驱动分发：通用步骤 ===

            // 前置校验
            if (currentStep.preValidation) {
                const preResult = currentStep.preValidation(ctx);
                if (!preResult.passed) {
                    const message = preResult.error || '前置校验失败';
                    this.reportFailure({ stepKey, stepLabel, message, kind: 'validation' });
                    this.callbacks.showError(message);
                    ctx.setIsLoading(false);
                    this.callbacks.hideProgress();
                    sendBtns.forEach((b, i) => {
                        const btn = b as HTMLButtonElement;
                        btn.disabled = false;
                        btn.classList.remove('nw-btn-loading');
                        btn.textContent = originalTexts[i] || '';
                    });
                    return;
                }
                if (preResult.warning) {
                    this.callbacks.showNotice(preResult.warning, NOTICE_CRITICAL);
                }
            }

            // analysisReport 特例：正文变动提示
            if (stepKey === STEP_KEYS.ANALYSIS_REPORT) {
                if (!ctx.stepCompleted.has(STEP_KEYS.ANALYSIS_REPORT) && ctx.stepResults[STEP_KEYS.ANALYSIS_REPORT]) {
                    this.callbacks.showNotice('⚠️ 正文内容已变动，分析报告将基于最新正文重新生成', NOTICE_CRITICAL);
                }
            }

            this.callbacks.showProgress(`⏳ AI 请求中: ${currentStep.label}（模型: ${stepModel}）...`);
            this.emitDiagnostic('debug', 'step', `模型=${stepModel}，输出上限=${stepMaxOutput}，温度=${temperature}`, stepKey, stepLabel, {
                detail: `systemPrompt=${systemPrompt.length} 字；userPrompt=${userPrompt.length} 字`
                    + (promptExperiments.applied.length > 0 ? `；实验=${promptExperiments.applied.join(',')}` : ''),
            });

            // 大纲知识注入 + prompt 预算闸门（装配逻辑见 step-prompt-assembly.ts）
            const promptAssembly = await assembleStepPrompt(
                this.promptAssemblyHost(),
                ctx,
                stepKey,
                systemPrompt,
                userPrompt,
                stepModel,
                { maxInput: taskConfig.maxInput, maxOutput: taskConfig.maxOutput },
            );
            let effectiveUserPrompt = promptAssembly.effectiveUserPrompt;
            const effectiveSystemPrompt = promptAssembly.effectiveSystemPrompt;
            // 尾部 L0 必须在知识注入/预算装配之后：否则它不是最后一段，实验假设不成立。
            // 约 170 字，允许轻微超出预算，不因此丢弃知识注入。
            if (promptExperiments.applied.includes('tailL0Confirmation')) {
                effectiveUserPrompt = ensureTailL0Confirmation(effectiveUserPrompt);
            }

            // v4.20 注入溯源账本：模板段（vars）+ 知识注入（injector meta）+ 组装期截断，一次性进执行时间线
            try {
                const baseLedger = ctx.vars['_injectionLedger']
                    ? (JSON.parse(ctx.vars['_injectionLedger']) as { entries: InjectionLedgerEntry[]; generatedAt: number })
                    : null;
                const extras: InjectionLedgerEntry[] = [];
                const injector = this.plugin.engineRegistry.get(ENGINE_NAMES.KNOWLEDGE_INJECTOR);
                const meta = injector?.lastInjectionMeta;
                // v4.21 成本观测：检索遥测在 if(meta) 之外也要用（本步成本行）
                const ragTelemetry = meta?.retrieval;
                if (meta) {
                    // v4.20 RAG 遥测并入账本：能看出检索了多少次、命中/邻块/去重/丢弃/缓存
                    const rag = meta.retrieval;
                    const ragText = rag && rag.calls > 0
                        ? `RAG ${rag.queries} 查询 · 命中 ${rag.hits} · 邻块 ${rag.neighborMerged} · 去重 ${rag.deduped} · 丢 ${rag.dropped} · 缓存 ${rag.cacheHits}/${rag.cacheHits + rag.cacheMisses}`
                        : '';
                    // DSH-20261114-03：失败/空置不吞行——chars=0 的注入行也要上账本，
                    // 「检索失败」与「本来没有」分开呈现（audit §三-1）
                    const failureNote = rag && rag.errors > 0 ? `；检索失败 ${rag.errors} 次` : '';
                    extras.push({
                        key: 'knowledgeTail', label: '知识注入（风格/节奏/技巧/伏笔）', category: '知识注入',
                        influence: '风格指引', source: 'KnowledgeInjector + RAG（多查询/邻块/MMR/预算）',
                        chars: meta.totalChars, estTokens: Math.ceil(meta.totalChars / 1.5),
                        truncated: promptAssembly.droppedExtra || Boolean(rag && rag.dropped > 0)
                            || promptAssembly.droppedSections.length > 0 || promptAssembly.trimmedSections.length > 0,
                        failed: Boolean(meta.failed),
                        empty: Boolean(meta.empty),
                        strength: [
                            meta.strength !== undefined ? `强度 ${meta.strength}` : '',
                            ragText,
                            failureNote,
                        ].filter(Boolean).join('；') || undefined,
                        placement: 'user',
                    });
                }
                if (promptAssembly.associationText) {
                    extras.push({
                        key: 'association', label: '关联查询（人物/关系/伏笔/时间线/记忆）', category: '实体',
                        influence: '事实记忆', source: 'StoryLedger + EntityIndex',
                        chars: promptAssembly.associationText.length,
                        estTokens: promptAssembly.associationTokens ?? Math.ceil(promptAssembly.associationText.length / 1.5),
                        truncated: false,
                        placement: 'user',
                    });
                }
                if (promptAssembly.storyLinkageText) {
                    extras.push({
                        key: 'storyLinkage', label: '本章关联索引（伏笔到期/时间线/设定命中）', category: '流程',
                        influence: '事实记忆', source: 'story-linkage',
                        chars: promptAssembly.storyLinkageText.length,
                        estTokens: Math.ceil(promptAssembly.storyLinkageText.length / 1.5),
                        truncated: false,
                        placement: 'user',
                    });
                }
                if (promptAssembly.contextBudgetReport) {
                    extras.push({
                        key: 'contextBudget', label: '上下文预算恢复', category: '流程',
                        influence: '流程约束', source: promptAssembly.contextBudgetReport,
                        chars: 0, estTokens: 0, truncated: true, placement: 'user',
                    });
                }
                if (promptAssembly.droppedExtra) {
                    extras.push({
                        key: 'droppedExtra', label: '知识注入被预算整段丢弃', category: '知识注入',
                        influence: '风格指引', source: 'prompt 预算闸门',
                        chars: 0, estTokens: 0, truncated: true, placement: 'user',
                    });
                }
                const ledger = buildInjectionLedger(ctx.vars, {
                    extra: [...(baseLedger?.entries || []), ...extras],
                });
                // 本步成本（v4.21 成本观测）：模型 1 次调用 + 实际发生的嵌入调用（缓存未命中数）
                // + 输入 token 估算。嵌入是长记忆维护之外的第二大隐性成本，必须可见。
                const embeddingCalls = ragTelemetry ? Math.max(0, ragTelemetry.cacheMisses) : 0;
                // 版本归因（v4.23）：这条账本用的是哪版规则、哪种人味块、哪个实验组
                const versions = ledger.versions;
                const versionLine = versions
                    ? [
                        versions.rulesVersion ? `规则 ${versions.rulesId || versions.rulesVersion}` : '',
                        versions.voiceVersion ? `人味 ${versions.voiceId || versions.voiceVersion}` : '',
                        versions.experimentGroup ? `实验组 ${versions.experimentGroup}` : '',
                    ].filter(Boolean).join(' · ')
                    : '';
                // 预算明细（v4.22）：把「实际发出多少 / 丢了哪些段」摆到账本里。
                // 旧账本统计的是 ctx.vars 原文，用户看到字符很多，实际发出去的却少了一半。
                const budgetLine = [
                    `输入 ~${promptAssembly.estimatedTokens}/${promptAssembly.maxInputTokens} token`,
                    promptAssembly.droppedSections.length > 0 ? `丢弃 ${promptAssembly.droppedSections.length} 段（${promptAssembly.droppedSections.join('、')}）` : '',
                    promptAssembly.trimmedSections.length > 0 ? `截断 ${promptAssembly.trimmedSections.length} 段（${promptAssembly.trimmedSections.join('、')}）` : '',
                ].filter(Boolean).join(' · ');
                const costLine = [
                    '模型调用 1 次（本步）',
                    ragTelemetry && ragTelemetry.calls > 0
                        ? `检索 ${ragTelemetry.queries} 次 · 嵌入 ${embeddingCalls} 次（缓存命中 ${ragTelemetry.cacheHits}/${ragTelemetry.cacheHits + ragTelemetry.cacheMisses}）`
                        : '未触发知识检索',
                    `输入 ~${ledger.totalEstTokens} token`,
                ].filter(Boolean).join(' · ');
                this.plugin.recordInjectionLedger?.(ctx.project, ctx.chapterName, ledger);
                this.callbacks.onExecutionEvent?.({
                    type: 'prompt-ledger',
                    level: ledger.truncatedCount > 0 ? 'warning' : 'info',
                    message: `${formatInjectionLedger(ledger)}\n【本步成本】${costLine}\n【本步预算】${budgetLine}${versionLine ? `\n【版本归因】${versionLine}` : ''}`,
                    stepKey,
                    stepLabel: currentStep.label,
                    debug: {
                        totalChars: ledger.totalChars,
                        totalEstTokens: ledger.totalEstTokens,
                        truncatedCount: ledger.truncatedCount,
                        assemblyTruncated: promptAssembly.truncated,
                        droppedExtra: promptAssembly.droppedExtra,
                        // 段落级丢弃/截断明细：执行时间线可列出具体段名
                        droppedSections: promptAssembly.droppedSections.join('、'),
                        trimmedSections: promptAssembly.trimmedSections.join('、'),
                        droppedSectionCount: promptAssembly.droppedSections.length,
                        trimmedSectionCount: promptAssembly.trimmedSections.length,
                        maxInputTokens: promptAssembly.maxInputTokens,
                        overBudget: promptAssembly.overBudget,
                        // 成本字段随事件走：时间线/日志可直接展示
                        embeddingCalls,
                        retrievalQueries: ragTelemetry?.queries ?? 0,
                        cacheHits: ragTelemetry?.cacheHits ?? 0,
                        cacheMisses: ragTelemetry?.cacheMisses ?? 0,
                        // 完整账本随事件走：时间线面板直接渲染表格
                        ledgerEntries: JSON.stringify(ledger.entries),
                    },
                });
            } catch (e) {
                log.warn('[StepRunner] 注入溯源账本失败:', e);
            }

            const abortCtrl = ctx.getAbortController?.() ?? null;
            const aiStartedAt = Date.now();
            let result: APIResponse | null = null;
            // A1：正文步逐场场景循环（开关默认关；失败/空结果自动回退整章单次）
            const useSceneLoop = stepKey === STEP_KEYS.BODY_GENERATION
                && this.plugin.settings?.sceneLoopBodyGeneration === true
                && String(ctx.stepResults['sceneExpand'] ?? '').trim().length > 0
                && typeof this.plugin.generateChapterBySceneLoop === 'function';
            if (useSceneLoop) {
                try {
                    const outcome = await this.plugin.generateChapterBySceneLoop(ctx.project, ctx.chapterName, false);
                    // 逐场未全部完成时不采用合并正文：服务层 allowPartial=false 已不写盘，
                    // 但旧实现仍把部分正文当整章结果保存，缺失场景会静默消失。
                    if (outcome.completedAll && outcome.body && outcome.body.trim().length > 0) {
                        result = { content: outcome.body, finishReason: 'stop' };
                        this.emitDiagnostic('info', 'api', `A1 逐场生成：${outcome.summary}`, stepKey, stepLabel);
                    } else if (!outcome.completedAll) {
                        this.emitDiagnostic(
                            'warning', 'api',
                            `A1 逐场生成未完成，回退整章单次：${outcome.summary}`,
                            stepKey, stepLabel,
                        );
                    }
                } catch (error) {
                    log.warn('[StepRunner] A1 逐场生成失败，回退整章单次:', error);
                }
            }
            if (!result && stepKey === STEP_KEYS.BODY_GENERATION) {
                result = await this.callAIStreamWithRetry(
                    effectiveSystemPrompt,
                    effectiveUserPrompt,
                    stepModel,
                    temperature,
                    stepMaxOutput,
                    currentStep.label,
                    (text, _done) => {
                        this.callbacks.showProgress(`✍️ ${currentStep.label} 实时生成中... (${text.length} 字)`);
                    },
                    abortCtrl?.signal ?? undefined,
                    stepThinking,
                );
            } else if (!result) {
                result = await this.callAIWithRetry(
                    effectiveSystemPrompt,
                    effectiveUserPrompt,
                    stepModel,
                    temperature,
                    stepMaxOutput,
                    currentStep.label,
                    abortCtrl?.signal ?? undefined,
                    stepThinking,
                );
            }
            if (!result) {
                throw new Error('[StepRunner] AI 未返回结果（场景循环与单次调用均未产出）');
            }

            this.emitDiagnostic('info', 'api', `AI 返回：finishReason=${result.finishReason || 'unknown'}，输出 ${(result.content || '').length} 字，耗时 ${Date.now() - aiStartedAt}ms`, stepKey, stepLabel, {
                detail: result.usage ? JSON.stringify(result.usage) : undefined,
            });

            if (promptAssembly.droppedSections.length > 0 || promptAssembly.trimmedSections.length > 0) {
                // 旧提示只说「已截断」并且建议「增加 maxContext」——闸门根本不读它，属于误导。
                // 现在列出具体段名与实际预算，用户能判断该精简什么。
                const dropped = promptAssembly.droppedSections;
                const trimmed = promptAssembly.trimmedSections;
                const detail = [
                    dropped.length > 0 ? `整段丢弃：${dropped.join('、')}` : '',
                    trimmed.length > 0 ? `段内截断：${trimmed.join('、')}` : '',
                ].filter(Boolean).join('；');
                this.emitEvent(
                    'step-warning',
                    'warning',
                    `prompt 超预算（~${promptAssembly.estimatedTokens} / ${promptAssembly.maxInputTokens} tokens）：${detail}`,
                    stepKey,
                    stepLabel,
                );
                this.callbacks.showNotice(
                    `⚠️ 本步输入超预算（~${promptAssembly.estimatedTokens} / ${promptAssembly.maxInputTokens} tokens）。${detail}。`
                    + '关键段（世界观/人物/本章规划/上一章结尾）不会被整段丢弃；如需完整保留，可在设置里调高「单步输入 token 上限」或精简该段内容。',
                    NOTICE_CRITICAL,
                );
            } else if (promptAssembly.droppedExtra) {
                // 仅丢增强尾部（不截断主体）时，旧实现只写日志/账本，用户看不到提示
                this.emitEvent('step-warning', 'warning', '上下文不足，知识注入（风格/节奏/技巧/伏笔）已整段跳过', stepKey, stepLabel);
                this.callbacks.showNotice(
                    '⚠️ 本步输入接近上限，知识注入（风格/节奏/技巧/伏笔）已整段跳过，以保住世界观/人物/大纲等关键段；'
                    + '如需保留，可在设置里调高「单步输入 token 上限」。',
                    NOTICE_WARNING,
                );
            } else if (promptAssembly.truncated) {
                this.emitEvent('step-warning', 'warning', `上下文过长，已按段截断（~${promptAssembly.estimatedTokens} tokens）`, stepKey, stepLabel);
            }

            ctx.setIsLoading(false);
            this.callbacks.hideProgress();
            sendBtns.forEach((b, i) => {
                const btn = b as HTMLButtonElement;
                btn.disabled = false;
                btn.classList.remove('nw-btn-loading');
                btn.textContent = originalTexts[i] || '';
            });

            // A6: 用户取消后不能把「半章」当成功结果落盘/标记完成
            if (result.finishReason === 'aborted' || abortCtrl?.signal.aborted) {
                this.emitEvent('step-cancelled', 'warning', `${currentStep.label} 已取消，结果未保存`, stepKey, stepLabel);
                this.callbacks.showNotice(`⏹️ ${currentStep.label} 已取消，结果未保存`, NOTICE_WARNING);
                return;
            }

            if (result.error) {
                const message = `${currentStep.label} 失败: ${result.error}`;
                this.reportFailure({
                    stepKey,
                    stepLabel,
                    message,
                    detail: result.error,
                });
                this.callbacks.showError(message);
                return;
            }

            this.warnIfTruncated(result, currentStep.label);

            const truncated = result.finishReason === 'length';
            const stepMeta: StepRunMeta = {
                model: stepModel,
                // DSH-20261114-08②：跨模型回退后实际落笔模型（保存时写 frontmatter step_actual_model）
                actualModel: result.actualModel,
                finishReason: result.finishReason,
                truncated,
                usage: result.usage,
                maxTokens: stepMaxOutput,
                // G2：本步骤实际注入的知识片段，保存时写进 rag_sources
                ragSources: formatRagSources(ctx.ragSources ?? []),
                contextBudget: promptAssembly.contextBudgetReport,
            };
            ctx.ragSources = [];
            if (!ctx.stepMeta) ctx.stepMeta = {};
            ctx.stepMeta[stepKey] = stepMeta;

            const pendingOutputLen = (result.content || '').length;
            let finalContent = result.content || '';
            let postValidationFailure: string | null = null;

            // 后置校验
            if (currentStep.postValidation) {
                const postResult = currentStep.postValidation(finalContent, ctx);
                if (!postResult.passed) {
                    const message = postResult.error || '后置校验失败';
                    postValidationFailure = message;
                    this.reportFailure({ stepKey, stepLabel, message, kind: 'validation' });
                    this.callbacks.showError(message);
                }
                if (postResult.warning) {
                    this.callbacks.showNotice(postResult.warning, NOTICE_WARNING);
                }
            }

            // qualityControl 情绪审计
            if (stepKey === STEP_KEYS.QUALITY_CONTROL && ctx.stepResults[STEP_KEYS.BODY_GENERATION]) {
                try {
                    const bodyText = stripFrontmatter(ctx.stepResults[STEP_KEYS.BODY_GENERATION]);
                    const audit = auditEmotions(bodyText);
                    const auditLines: string[] = [];
                    if (!audit.emotionChange.passed) auditLines.push(`⚠️ 情绪变化: ${audit.emotionChange.detail}`);
                    if (!audit.psychDensity.passed) auditLines.push(`⚠️ 心理密度: ${audit.psychDensity.detail}（连续${audit.psychDensity.consecutiveEmptyCount}段无心理活动）`);
                    if (!audit.relationshipShift.passed) auditLines.push(`⚠️ 关系变化: ${audit.relationshipShift.detail}`);
                    if (!audit.emotionHook.passed) auditLines.push(`⚠️ 情绪钩子: ${audit.emotionHook.detail}`);
                    if (auditLines.length > 0) {
                        finalContent += '\n\n---\n【V2 情绪审计（程序自动检测）】\n' + auditLines.join('\n');
                    }
                    log.info(`[V2] 情绪审计完成: 综合评分 ${audit.overallScore}/100, ${auditLines.length} 项警告`);
                } catch (e) {
                    log.warn('[V2] 情绪审计异常（不影响主流程）:', e);
                }
            }

            // 存储结果
            ctx.stepResults[stepKey] = finalContent;
            if (ctx.generatedThisSession) ctx.generatedThisSession.add(stepKey);

            // fix / finalFix 产出修正后的正文 → 同步更新 bodyGeneration
            // 截断的修正稿不能覆盖内存中的完整正文，否则后续质量/结算会基于半章继续。
            if (!truncated && (stepKey === 'fix' || stepKey === 'finalFix')) {
                ctx.stepResults[STEP_KEYS.BODY_GENERATION] = finalContent;
            }

            // 规划变更 → 已生成正文与下游全部失效（正文未生成时不标脏）
            const hasBody = ctx.stepCompleted.has(STEP_KEYS.BODY_GENERATION)
                || Boolean((ctx.stepResults[STEP_KEYS.BODY_GENERATION] || '').trim());
            this.invalidateSteps(ctx, downstreamStepsAfterPlanningChange(stepKey, hasBody));

            // 正文或修正变更 → 标记质量控制/分析/结算失效
            if (['fix', 'finalFix', STEP_KEYS.BODY_GENERATION].includes(stepKey)) {
                this.invalidateSteps(ctx, [STEP_KEYS.QUALITY_CONTROL, STEP_KEYS.ANALYSIS_REPORT, 'settlement']);
            }

            // qualityControl 完成 → 标脏 fix
            if (stepKey === STEP_KEYS.QUALITY_CONTROL) {
                this.invalidateSteps(ctx, ['fix']);
            }
            // analysisReport 完成 → 标脏 settlement
            if (stepKey === STEP_KEYS.ANALYSIS_REPORT) {
                this.invalidateSteps(ctx, ['settlement']);
            }

            // 自动保存文件
            this.callbacks.showProgress(`💾 保存 ${currentStep.label} 结果...`);
            const saved = await this.saveStepResult(stepKey, finalContent, ctx.chapDir, ctx.chapterName, ctx.volume, stepMeta);

            if (saved) {
                let fourCheckFailure: string | null = null;
                let consistencyBlockFailure: string | null = null;
                // Rev 185：保存成功 ≠ 结构完整。旧实现只要写盘成功就标完成，
                // 模板骨架/残缺输出也会让导航显示 ✅（情节蒸馏、大纲摘要尤甚）。
                // 2026-11-30：正文步骤按用户目标字数（defaultWordCount × wordMinRatio）
                // 校验，避免「2100 字就该算完成」与后置字数门禁口径分裂。
                // 2026-12-03 自由写作模式：跳过字数门禁（事件完整性优先），
                // 但空正文仍判失败——否则空产出会被标成 ✅（本轮复核补的护栏）。
                const freeWrite = stepKey === STEP_KEYS.BODY_GENERATION
                    && this.plugin.settings.bodyFreeWriteMode === true;
                const bodyMinWords = stepKey === STEP_KEYS.BODY_GENERATION
                    ? bodyMinWordsForWrite(ctx.defaultWordCount, freeWrite)
                    : undefined;
                const verdict = validateStepResult(
                    stepKey,
                    finalContent,
                    bodyMinWords === undefined ? undefined : { minWords: bodyMinWords },
                );
                if (freeWrite && !String(finalContent || '').trim()) {
                    verdict.level = 'partial';
                    verdict.valid = false;
                    if (!verdict.missing.includes('正文为空')) verdict.missing.push('正文为空');
                }
                if (truncated) {
                    // finish_reason=length 比内容校验更权威：正文可能恰好以句号结尾、
                    // 报告也可能包含“问题/总结”关键词，但结尾仍是被硬截断的。
                    verdict.level = 'partial';
                    verdict.valid = false;
                    if (!verdict.missing.includes('输出被截断')) verdict.missing.push('输出被截断');
                }
                // 后置校验失败（当前只有正文的字数门禁）必须落到完成判定上：
                // 旧实现只弹错误继续保存并标 ✅，用户看到「完成」但字数不达标。
                if (postValidationFailure && verdict.level === 'complete') {
                    verdict.level = 'partial';
                    verdict.valid = false;
                    verdict.missing.push(postValidationFailure);
                }
                // 切片2：auto 模式在正文完整落盘后另调一次蒸馏（模型没在正文末尾
                // 自带蒸馏行时才有意义；已有侧车则直接跳过，零重复消耗）。
                if (stepKey === STEP_KEYS.BODY_GENERATION && verdict.level === 'complete'
                    && ['auto', 'writeback'].includes(this.plugin.settings?.distillBackflowMode ?? '')) {
                    await this.runAutoDistill(ctx, finalContent, stepModel, abortCtrl?.signal ?? undefined);
                }
                // v4.25：正文保存后跑三层质量验收（第一/二层零 AI）。此前 QualityGate
                // 注册后全仓零调用；结果只进时间线与登记表，不阻断流程。
                if (stepKey === STEP_KEYS.BODY_GENERATION && verdict.level === 'complete') {
                    // 设定-正文一致性门禁（AR76 第二阶段）：真实事故是人物卡写「苏夜·主角」，
                    // 正文却通篇写「沈默」（19 处 vs 0 处），质控报告已标 ❌ 但结算照样跑完。
                    // 这里在正文落盘后立刻用「人物卡声明的主角名 vs 正文实际出现」做确定性检查，
                    // 不一致就上报失败卡（不阻断落盘，但用户与编排器都能看到）。
                    try {
                        const cards = loadProjectCharacterFrontmatter(this.app, ctx.project);
                        const consistencyIssues = checkSettingConsistency({
                            characters: cards,
                            bodyText: finalContent,
                        });
                        // 2027-01-02 §3.6：hasBlockingConsistencyIssue 接入（此前只单测）。
                        // high（主角声明了但正文 0 次出现）→ 阻断「step 标完成/进结算」，与四项校验 fail 同档；
                        // medium（无主角声明）仍只提示不阻断。
                        if (hasBlockingConsistencyIssue(consistencyIssues)) {
                            consistencyBlockFailure = consistencyIssues
                                .filter(i => i.severity === 'high')
                                .map(i => i.code)
                                .join(',');
                        }
                        for (const issue of consistencyIssues) {
                            // engine 层不持有界面文案：用稳定错误码 + 参数上报，
                            // 宿主（UI）按 code 翻译成中文提示。
                            this.reportFailure({
                                stepKey,
                                stepLabel: currentStep.label,
                                message: issue.message,
                                kind: 'validation',
                                retryable: false,
                                missing: [`consistency:${issue.code}`],
                            });
                            this.emitEvent(
                                'step',
                                issue.severity === 'high' ? 'warning' : 'info',
                                issue.message,
                                stepKey,
                                currentStep.label,
                            );
                        }
                    } catch (e) { // silent-ok: 一致性检查是增强项，自身失败不影响正文
                        log.warn('[StepRunner] setting/body consistency check failed (non-blocking):', e);
                    }
                    // 规划画布回写（AR76 第二阶段）：正文落盘后把该章节点标「已落文」。
                    // engine 不能 import ui/（架构门禁），由宿主通过回调注入。
                    try {
                        const marks = await this.callbacks.markPlanningChapterWritten?.(ctx.project, ctx.chapterNum, ctx.chapterName);
                        if (marks && marks.updated > 0) {
                            this.emitEvent(
                                'step',
                                'info',
                                `planning canvas: ${marks.updated} node(s) marked written`,
                                stepKey,
                                currentStep.label,
                            );
                        }
                    } catch (e) { // silent-ok: 画布回写是增强项，失败不影响正文
                        log.warn('[StepRunner] planning canvas write-back failed (non-blocking):', e);
                    }
                    try {
                        const gate = new QualityGate();
                        const beats = buildGateBeatsFromVars(ctx.vars);
                        let characterReport = undefined;
                        try {
                            characterReport = await runProjectCharacterConsistency(this.app, ctx.project, finalContent);
                            // 卷号解析走唯一真源（D2 收敛），失败时保留原兜底值 1
                            const volumeNum = parseVolumeNumberFromText(ctx.volume) || 1;
                            await writeConsistencyReport(
                                this.getFS(), ctx.project, volumeNum, ctx.chapterNum, ctx.chapterName, characterReport,
                            );
                        } catch (e) { // silent-ok: 一致性检查失败不阻断正文
                            log.warn('[StepRunner] 人物一致性检查失败（不影响正文）:', e); // silent-ok: 一致性检查失败不阻断正文
                        }
                        const report = await gate.run(finalContent, buildGateSnapshotFromVars({
                            chapterNum: ctx.chapterNum,
                            vars: ctx.vars,
                        }), { beats, characterReport });
                        const summary = report.summary || (report.passed ? '质量验收通过' : '质量验收未通过');
                        this.emitEvent('step', report.passed ? 'success' : 'warning', summary, stepKey, currentStep.label);
                        this.emitDiagnostic(report.passed ? 'info' : 'warning', 'step', summary, stepKey, currentStep.label);
                        getExecutionLedger().recordCompleted({
                            commandId: 'novel-writer-quality-gate',
                            project: ctx.project,
                            source: 'ui',
                            detail: summary.slice(0, 200),
                        });
                        // 四项校验：字数 fail 是硬门禁（与 postCheckWordCount 同口径），
                        // 格式/视角/钩子仍只提示；这里把 fail 升级为完成判定阻断。
                        try {
                            const fourReport = await this.runFourChecks(
                                finalContent, ctx, report.layers.structure.endingHookPresent, stepKey, currentStep.label,
                            );
                            const failedItems = fourReport.items.filter(item => item.status === 'fail');
                            if (failedItems.length > 0) {
                                fourCheckFailure = failedItems
                                    .map(item => `${item.label}：${item.message}`)
                                    .join('；');
                                const message = `四项校验未通过：${fourCheckFailure}`;
                                this.reportFailure({ stepKey, stepLabel, message, kind: 'validation' });
                                this.callbacks.showError(message);
                            }
                        } catch (e) {
                            log.warn('[StepRunner] 四项校验失败（不影响正文）:', e);
                        }
                        // 高严重度 OOC / 结构缺口：复用既有定向修订，不硬中断生成
                        if (!report.passed && this.plugin.settings.autoRevisionAfterQC) {
                            try {
                                await this.executeTargetedRevision(
                                    ctx.stepResults,
                                    ctx.chapDir,
                                    ctx.chapterName,
                                    ctx.volume,
                                    ctx.stepCompleted,
                                    extractCharacterNames(ctx.vars.allChars),
                                );
                            } catch (e) {
                                log.warn('[StepRunner] 质量门禁触发的定向修订失败:', e);
                            }
                        }
                    } catch (e) {
                        log.warn('[StepRunner] 质量门禁运行失败（不影响正文）:', e);
                    }
                }
                if (fourCheckFailure && verdict.level === 'complete') {
                    verdict.level = 'partial';
                    verdict.valid = false;
                    verdict.missing.push('四项校验未通过');
                }
                // 2027-01-02：设定-正文一致性 high 问题也阻断标完成（导向上报→阻断）。
                if (consistencyBlockFailure && verdict.level === 'complete') {
                    verdict.level = 'partial';
                    verdict.valid = false;
                    verdict.missing.push('设定与正文不一致（高严重度）');
                }
                if (verdict.level === 'complete') {
                    ctx.stepCompleted.add(stepKey);
                    // v4.25 记忆写侧自动化：分析报告完成后，把报告里的实体事实
                    // （[[人名]]/《地名》/【剧情节点】）程序性提取进待确认队列——
                    // 确认仍由用户在质量面板点击（读侧只读 confirmed，防污染不变）。
                    if (stepKey === STEP_KEYS.ANALYSIS_REPORT) {
                        try {
                            const registry = (this.plugin as unknown as {
                                engineRegistry?: {
                                    getFactIndexManager(project: string): Promise<{
                                        extractNewFacts(body: string, source?: string): unknown[];
                                        listPending(): Array<{ id: string }>;
                                        enqueue(facts: unknown[]): Promise<void>;
                                    }>;
                                };
                            }).engineRegistry;
                            if (registry) {
                                const manager = await registry.getFactIndexManager(ctx.project);
                                const existing = new Set(manager.listPending().map((f) => f.id));
                                const facts = (manager.extractNewFacts(finalContent, `analysis:${ctx.chapterName}`) as Array<{ id: string }>)
                                    .filter((fact) => !existing.has(fact.id));
                                await manager.enqueue(facts);
                                if (facts.length > 0) {
                                    log.info(`[StepRunner] 分析报告新增 ${facts.length} 条待确认事实`);
                                }
                            }
                        } catch (e) {
                            log.warn('[StepRunner] 事实入队失败（不影响分析报告）:', e);
                        }
                    }

                    // v4.25 修订闭环：质量控制完成后可按设置自动跑一次定向修订。
                    // 只有 QC 结构完整才触发；修订失败/未采纳会保留原稿，不影响后续步骤。
                    if (stepKey === STEP_KEYS.QUALITY_CONTROL && this.plugin.settings.autoRevisionAfterQC) {
                        try {
                            await this.executeTargetedRevision(
                                ctx.stepResults,
                                ctx.chapDir,
                                ctx.chapterName,
                                ctx.volume,
                                ctx.stepCompleted,
                                extractCharacterNames(ctx.vars.allChars),
                            );
                        } catch (e) {
                            // 缺陷 107：旧实现用 silent-ok 只写日志。真实事故：质量控制完成后自动定向修订
                            // 因「无法解析结构化输出」失败，界面只闪过一行 warning，用户以为正文已被修订，
                            // 实际原稿一字未改，后续分析/结算又基于未修订正文。这里必须显式告知。
                            const reason = e instanceof Error ? e.message : String(e);
                            this.callbacks.showNotice(
                                `⚠️ 自动定向修订未生效（正文保持原样，未做任何改动）：${reason}。`
                                + '可在质量控制页手动点「定向修订」重试，或直接继续分析/结算（不影响流程推进）',
                                NOTICE_WARNING,
                            );
                            this.reportFailure({
                                stepKey,
                                stepLabel: currentStep.label,
                                message: `自动定向修订未生效：${reason}`,
                                kind: 'validation',
                            });
                        }
                    }
                } else {
                    ctx.stepCompleted.delete(stepKey);
                    // 让工作台的 stepLevels 同步降级，避免导航仍显示“已完成”。
                    ctx.invalidateSteps?.([stepKey], true);
                    const missingHint = verdict.missing.length > 0 ? `：缺少 ${verdict.missing.join('、')}` : '';
                    const truncHint = truncated ? '（输出达到模型上限，已保存草稿）' : '';
                    const noticeMessage = `⚠️ ${currentStep.label} 已保存但内容不完整${missingHint}${truncHint}，可重新生成`;
                    if (truncated) {
                        const truncMessage = `⚠️ ${currentStep.label} 输出被截断（${stepModel} 上限 ${stepMaxOutput} tokens），已保存草稿；请提高该任务输出上限或续写`;
                        this.reportFailure({
                            stepKey,
                            stepLabel,
                            message: truncMessage,
                            kind: 'truncated',
                            missing: verdict.missing,
                            detail: `模型 ${stepModel} 的输出上限为 ${stepMaxOutput} tokens；已保存 ${finalContent.length} 字草稿。`,
                        });
                        this.callbacks.showError(truncMessage, 8000);
                    } else {
                        this.reportFailure({
                            stepKey,
                            stepLabel,
                            message: noticeMessage,
                            kind: 'incomplete',
                            missing: verdict.missing,
                            detail: `步骤 ${stepKey} 已保存 ${finalContent.length} 字，但结构校验未通过。`,
                        });
                        this.callbacks.showNotice(noticeMessage, NOTICE_WARNING);
                    }
                }
                if (ctx.onStepComplete && verdict.level === 'complete') {
                    try {
                        await ctx.onStepComplete(stepKey, finalContent);
                    } catch (e) {
                        log.warn('[StepRunner] onStepComplete 回调异常:', e);
                    }
                }
                if (verdict.level === 'complete') {
                    const successMessage = `${currentStep.label} 完成（输出 ${pendingOutputLen} 字）`;
                    this.emitEvent('step-complete', 'success', successMessage, stepKey, stepLabel);
                    this.emitDiagnostic('info', 'step', successMessage, stepKey, stepLabel);
                    this.callbacks.showSuccess(successMessage);
                }
            } else {
                const pendingPath = stepKey === STEP_KEYS.BODY_GENERATION
                    ? this.resultSaver.getLastPendingBodyPath()
                    : null;
                if (pendingPath) {
                    // 用户开启正文确认：不是写失败，而是生成结果停在待确认区。
                    // 不标记步骤完成，避免导航/结算把未采用的新稿当成正文。
                    const message = `⏳ ${currentStep.label} 已进入待确认区：${pendingPath}`;
                    log.info(`[StepRunner] ${stepKey} 已进入待确认区，正文未修改: ${pendingPath}`);
                    // 缺陷 110：把「待用户确认」与「生成失败」分开上报，
                    // 编排器据此暂停流程而不是抛「未达到完成标准」。
                    ctx.pendingConfirmSteps?.add(stepKey);
                    this.reportFailure({
                        stepKey,
                        stepLabel,
                        message,
                        kind: 'pending',
                        retryable: false,
                        detail: pendingPath,
                    });
                    this.callbacks.showNotice(message, 8000);
                } else {
                    log.warn(`[StepRunner] ${stepKey} 文件写入失败，stepCompleted 未标记`);
                    const message = `❌ ${currentStep.label} 保存失败，请重试`;
                    this.reportFailure({ stepKey, stepLabel, message, kind: 'save' });
                    this.callbacks.showError(message);
                }
            }

            // analysisReport 成功落盘后记录会话快照（供分析历史/对比）
            if (stepKey === STEP_KEYS.ANALYSIS_REPORT && saved) {
                await this.recordAnalysisSession(ctx, finalContent);
            }

            // fix / finalFix 修正后正文覆写 body
            if (!truncated && (stepKey === 'fix' || stepKey === 'finalFix') && ctx.chapDir && ctx.chapterName) {
                await this.writeFixToBody(finalContent, ctx.chapDir, ctx.chapterName, ctx.volume);
            }

            this.callbacks.hideProgress();
            await this.afterStep(ctx);

        } catch (e) {
            const errMsg = e instanceof Error ? e.message : String(e);
            const stack = e instanceof Error ? e.stack : undefined;
            log.error(`[小说工坊] ${currentStep.label} 异常:`, e);
            ctx.setIsLoading(false);
            this.callbacks.hideProgress();
            sendBtns.forEach((b, i) => {
                const btn = b as HTMLButtonElement;
                btn.disabled = false;
                btn.classList.remove('nw-btn-loading');
                btn.textContent = originalTexts[i] || '';
            });
            const message = `${currentStep.label} 异常: ${errMsg}`;
            this.reportFailure({ stepKey, stepLabel, message, detail: errMsg, stack });
            this.callbacks.showError(message);
        }
    }

    /**
     * 记录一次分析会话快照。
     * 快照写入插件数据目录 `.sessions/`，失败不阻断主流程。
     */
    private async recordAnalysisSession(ctx: StepRunCtx, content: string): Promise<void> {
        try {
            const pluginDir = pluginRootDirPath();
            const manager = new AnalysisSessionManager({
                app: { vault: this.app.vault },
                manifest: { dir: pluginDir },
            });
            await manager.loadFromDisk();
            const session = manager.createSession({
                file: `${ctx.chapDir}/${ctx.chapterName}`,
                title: `${ctx.chapterName} · 分析报告`,
                suggestions: [],
                otherResults: { analysisReport: content },
                metadata: {
                    wordCount: content.length,
                    characterCount: 0,
                    layersUsed: [STEP_KEYS.ANALYSIS_REPORT],
                    durationMs: 0,
                },
            });
            await manager.saveSession(session.id);
        } catch (e) { // silent-ok: 快照失败不影响主流程
            log.warn('[StepRunner] 分析会话快照保存失败（不影响主流程）:', e); // silent-ok: 快照失败不影响主流程
        }
    }

    /**
     * 渲染 AI 请求失败的错误信息
     * @param errorMsg - 错误消息
     * @param stepKey - 步骤键
     * @param tabContent - 页签内容
     */
    renderErrorResult(errorMsg: string, stepKey: string, tabContent: HTMLElement): void {
        const promptArea = tabContent.querySelector('.novel-writer-fw-prompt-area');
        if (!promptArea) return;

        // 移除旧的结果区
        const oldResult = promptArea.querySelector('.novel-writer-fw-result-section');
        if (oldResult) oldResult.remove();

        const errorContainer = promptArea.createDiv({ cls: 'novel-writer-fw-result-section' });
        errorContainer.createEl('h4', { text: '❌ AI 请求失败', cls: 'novel-writer-fw-error-title' });
        const errorCard = errorContainer.createDiv({ cls: 'novel-writer-fw-result-card novel-writer-fw-error-card' });
        errorCard.createDiv({ text: errorMsg });

        const retryBtn = errorCard.createEl('button', {
            text: '🔄 重试',
            cls: 'novel-writer-fw-btn novel-writer-fw-btn-danger'
        });
        const ctx = this._lastCtx;
        if (!ctx) {
            // 没有上下文时重试必然无反应，直接禁用并说明原因，避免「点了没反应」。
            retryBtn.disabled = true;
            retryBtn.setAttribute('title', '缺少步骤上下文，请重新执行该步骤');
            return;
        }
        retryBtn.onclick = () => {
            errorContainer.remove();
            void this.executeCurrentStep(ctx);
        };
    }

    private _lastCtx: StepRunCtx | null = null;

    /**
     * 移动到下一步骤
     * @param ctx - 上下文
     */
    async moveToNextStep(ctx: StepRunCtx): Promise<void> {
        // P2-5: 按 index 字段查找当前步骤，再从 ALL_FULL_STEPS 顺序中取下一个
        const orderIdx = ALL_FULL_STEPS.findIndex(s => s.index === ctx.currentStepIndex);
        const nextStep = orderIdx >= 0 ? ALL_FULL_STEPS[orderIdx + 1] : undefined;
        const nextIndex = nextStep?.index ?? -1;

        if (!nextStep) {
            this.callbacks.showSuccess('所有步骤已完成！');
            return;
        }

        // 回写 currentStepIndex 到实际状态（ctx 是值拷贝，需要回调写回）
        ctx.setCurrentStepIndex(nextIndex);
        ctx.setIsLoading(false);
        await ctx.renderInContainer(ctx.tabContent);
    }

    /**
     * 执行章节结算。
     *
     * 结算写入是追加语义（伏笔/关系/时间线），触发点却有两个：
     * ① 一键完成本章的编排器；② 步骤 10 渲染时的自动触发。
     * 旧实现两条路径各跑一次，重复追加；渲染路径失败后还会因为错误重渲染而无限重试。
     * 这里按「项目 + 章节目录」合并并发触发，并在落盘正文已是 settled 时直接跳过。
     * @param project - 项目（路径或对象）
     * @param chapDir - 章节目录
     * @param chapterName - 章节名
     * @param stepResults - 步骤结果列表
     * @param stepCompleted - 步骤完成状态
     * @param vars - 变量表
     * @param plugin - 插件实例
     * @param renderInContainer - 渲染容器
     * @param tabContent - 页签内容
     * @param options - 配置项
     */
    async executeSettlement(
        project: string,
        chapDir: string,
        chapterName: string,
        stepResults: Record<string, string>,
        stepCompleted: Set<string>,
        vars: Record<string, string>,
        plugin: NovelWriterPluginAPI,
        renderInContainer: (container: HTMLElement) => Promise<void>,
        tabContent: HTMLElement,
        options: { force?: boolean } = {},
    ): Promise<void> {
        const lockKey = `${project}|${chapDir}`;
        const running = this.settlementInFlight.get(lockKey);
        if (running) {
            await running;
            return;
        }
        const run = this.runSettlement(
            project, chapDir, chapterName, stepResults, stepCompleted,
            vars, plugin, renderInContainer, tabContent, options,
        );
        this.settlementInFlight.set(lockKey, run);
        try {
            await run;
        } finally {
            this.settlementInFlight.delete(lockKey);
        }
    }

    private async runSettlement(
        project: string,
        chapDir: string,
        chapterName: string,
        stepResults: Record<string, string>,
        stepCompleted: Set<string>,
        vars: Record<string, string>,
        plugin: NovelWriterPluginAPI,
        renderInContainer: (container: HTMLElement) => Promise<void>,
        tabContent: HTMLElement,
        options: { force?: boolean },
    ): Promise<void> {
        // 无章节目录是「未打开章节」的无效调用，保持静默返回；不能与「结算失败」混为一谈。
        if (!chapDir) return;
        // 内存里的 stepResults[STEP_KEYS.BODY_GENERATION] 是剥掉 frontmatter 的纯正文，
        // 因此 step-settlement 里那条「status: settled」守卫永远不成立。
        // 这里直接读磁盘正文的 frontmatter 判断，避免对已结算章节重复追加。
        const ledger = getExecutionLedger();
        const runId = ledger.begin({
            commandId: CommandIds.CHAPTER_SETTLEMENT,
            project,
            source: 'ui',
            label: `${chapterName} 结算`,
        });
        if (!options.force && await this.isChapterSettledOnDisk(project, chapDir, chapterName)) {
            // 幂等跳过也要留痕：Agent 问「结算跑了吗」时能答「已结算过、本次跳过」
            ledger.finish(runId, { status: 'done', detail: `${chapterName} 已是 settled，本次跳过` });
            stepCompleted.add('settlement');
            return;
        }
        let result: Awaited<ReturnType<StepRunner['settlementPrimitive']>> = null;
        try {
            result = await this.settlementPrimitive(
                this.settlementHost(plugin),
                project,
                chapDir,
                chapterName,
                stepResults,
                stepCompleted,
                vars,
                renderInContainer,
                tabContent,
                options,
            );
        } catch (e) {
            ledger.finish(runId, {
                status: 'failed',
                failure: e instanceof Error ? e.message : String(e),
            });
            throw e;
        }
        // 结算 null / empty 都意味着「没有任何写入成功」：旧实现只记 ledger failed
        // 就继续返回，编排器随后仍报 completed。这里必须上抛，让一键流程真实失败。
        if (!result || result.mode === 'empty') {
            const failure = `${chapterName} 结算未完成：${result?.mode === 'empty' ? '分析报告未解析出可应用指令' : '分析报告为空或结算过程异常'}`;
            ledger.finish(runId, { status: 'failed', failure });
            throw new Error(`${failure}；本章未标记完成`);
        }
        if (result && (result.rollback || result.settlementPartial || result.partialFailure?.length)) {
            const detail = result.rollback
                ? `恢复 ${result.rollback.reverted} 项${result.rollback.failed > 0 ? `，回滚失败 ${result.rollback.failed} 项` : ''}`
                : result.settlementPartial
                    ? '回滚不完整'
                    : `附加步骤失败：${result.partialFailure!.join('、')}`;
            const failure = `${chapterName} 结算失败${result.rollback ? '并已回滚' : ''}（${detail}），本章未完成`;
            ledger.finish(runId, { status: 'failed', failure });
            throw new Error(failure);
        }
        ledger.finish(runId, result
            ? { status: 'done', detail: `${chapterName} 回写完成`, settlement: summarizeSettlement(result) }
            : { status: 'failed', failure: `${chapterName} 结算未产出结果（缺分析报告或已中断）` });
        if (result) {
            // 章号解析走唯一真源（D2 收敛），解析失败按原兜底 0
            const chapterNum = parseChapterNumberFromName(chapterName);
            // 卷号解析走唯一真源（D2 收敛），再拼回「第N卷」标签（原实现取的是匹配文本）
            const volN = parseVolumeNumberFromText(chapDir);
            const volumeLabel = volN > 0 ? `第${volN}卷` : '';
            const artifactReport = await writeSettlementArtifacts({
                chapterName,
                volume: volumeLabel,
                mode: 'full',
                result,
            }, {
                // B 轮修复：步骤结算此前不写结算表（只有结算弹窗写），同一章两个入口产物不一致
                writeSettlementTable: async (text) => {
                    await writeSettlementTableFile(this.getFS(), {
                        project,
                        volume: volumeLabel,
                        chapterNum,
                        chapterName,
                        content: text,
                        chapDir,
                    });
                },
                writeSnapshot: async () => {
                    await writeChapterStateSnapshot(this.app, {
                        project,
                        chapterNum,
                        chapterName,
                        bodyText: stepResults[STEP_KEYS.BODY_GENERATION] || '',
                        sceneExpansion: stepResults['sceneExpand'] || '',
                        updatedChars: result.chars,
                    });
                },
                refreshNarrativeOverview: async () => {
                    const overview = await this.settlementEngine.generateNarrativeOverview(project);
                    if (overview.trim()) {
                        await this.getFS().write(pjNarrativeOverview(project), overview);
                    }
                },
            });
            for (const warning of artifactReport.warnings) {
                log.warn('[StepRunner] 结算产物未完全写入:', warning);
            }
            // 结算数据已写入，但结算表/章节快照/叙事总览缺失必须让用户看到：
            // 此前只写日志，用户以为章节已完整结算（AR28）。
            const artifactNotice = settlementArtifactNotice(artifactReport);
            if (artifactNotice) this.callbacks.showNotice(artifactNotice, NOTICE_WARNING);

            // 缺陷 117：结算刚写入了「关系状态.md」，但设定实体图读的是另一个
            // `04-项目总控/设定图/关系.json` —— 旧实现只有用户手动去「高级维护」
            // 点「同步关系设定图」才会派生，导致实体图长期 edges: []（实测真实项目）。
            // 这里在结算产物落盘后自动同步一次，失败只告警不阻断结算。
            try {
                await this.plugin.syncRelationGraph(project, false);
            } catch (e) {
                log.warn('[StepRunner] 结算后自动同步关系设定图失败（不影响结算结果）:', e);
            }
        }
    }

    /** 解析磁盘上真实的正文路径（优先带章名的现有文件；找不到返回 undefined） */
    private resolveDiskBodyPath(project: string, chapDir: string, chapterName: string): string | undefined {
        const v4 = chapDir.match(/\/03-大纲与章节\/步骤结果\/第(\d+)卷\/第(\d+)章$/);
        // 章号解析走唯一真源（D2 收敛）：路径优先，其次章节名
        const chapterNum = (v4 ? parseChapterNumberFromName(v4[0]) : parseChapterNumberFromName(chapterName)) || undefined;
        if (!chapterNum) return undefined;
        if (v4) {
            const volN = parseVolumeNumberFromText(v4[0]);
            const existing = findBodyFileByChapterNum(
                this.getVaultMeta().getFiles(),
                `${pjBodyDir(project, volN)}/`,
                chapterNum,
                chapterName,
            );
            return existing?.path ?? pjBodyFile(project, volN, chapterNum);
        }
        return findChapterFile(this.getVaultMeta().getFiles(), chapDir, '正文', this.app)?.path;
    }

    /** 磁盘正文是否已标记 settled（读失败按「未结算」处理，交给后续流程重试） */
    private async isChapterSettledOnDisk(project: string, chapDir: string, chapterName: string): Promise<boolean> {
        try {
            const bodyPath = this.resolveDiskBodyPath(project, chapDir, chapterName);
            if (!bodyPath) return false;
            const raw = await this.getFS().read(bodyPath);
            return isChapterSettledText(raw);
        } catch {
            return false;
        }
    }

    /**
     * 顺序执行步骤。
     *
     * @param stepKeys - 步骤键列表
     * @param baseCtx - 基础上下文
     * @param options - 参数
     * @param error - 错误
     * @returns 结果
     */
    async executeStepsSequential(
        stepKeys: string[],
        baseCtx: StepRunCtx,
        options?: {
            onStepStart?: (stepKey: string) => void;
            onStepComplete?: (stepKey: string, content: string) => void;
            onStepError?: (stepKey: string, error: string) => void;
        }
    ): Promise<{ successful: string[]; failed: string | null; failedAt: number }> {
        return executeStepsSequentialPrimitive(
            {
                executeStep: (ctx: StepRunCtx) => this.executeCurrentStep(ctx),
                prepareStepInputs: (stepKey, ctx) => this.prepareStepInputs(stepKey, ctx),
                createStepInputs: () => {
                    const systemPromptEl = createEl('textarea');
                    const userPromptEl = createEl('textarea');
                    const temperatureSlider = createEl('input');
                    temperatureSlider.type = 'range';
                    temperatureSlider.value = '1.4';
                    return { systemPromptEl, userPromptEl, temperatureSlider };
                },
            },
            stepKeys,
            baseCtx,
            options,
        );
    }

    /**
     * 为“继续生成剩余”装配真实 prompt。
     *
     * 旧实现只创建空 textarea，executeCurrentStep 在空 prompt 处早退，
     * 调用方却把这一步计入 successful。这里复用与批量/单步相同的模板变量。
     */
    private async prepareStepInputs(stepKey: string, ctx: StepRunCtx): Promise<void> {
        if (stepKey === 'characterSoul') {
            // 角色灵魂由 StepRunner 特例流程处理，不经过模板
            return;
        }
        const vars = await ctx.buildTemplateVars();
        Object.assign(ctx.vars, vars);
        // 唯一解析入口：vault 自定义 > 用户覆盖 > 内置；变量在此处统一渲染。
        const template = await resolveStepPrompt(this.app, stepKey, vars);
        if (!template) throw new Error(`缺少步骤模板: ${stepKey}`);
        if (template.unresolved.length > 0) {
            this.callbacks.showNotice(`⚠️ 模板存在未替换变量：${template.unresolved.join('、')}`, NOTICE_WARNING);
        }
        this.promptMetaByStep.set(stepKey, {
            templateId: template.templateId,
            templateVersion: template.templateVersion,
            templateHash: template.templateHash,
        });
        const promptExperiments = applyPromptExperiments(
            template.systemPrompt,
            template.userPrompt,
            vars,
            { stepKey, settings: this.plugin.settings },
        );
        ctx.systemPromptEl.value = promptExperiments.systemPrompt;
        ctx.userPromptEl.value = promptExperiments.userPrompt;
    }

    /**
     * 执行合并规划。
     *
     * @param ctx - 上下文
     * @param options - 配置项
     * @returns 结果
     */
    async executePlanningCombined(
        ctx: StepRunCtx,
        options: { signal?: AbortSignal; force?: boolean } = {},
    ): Promise<{ success: boolean; error?: string }> {
        const planningSteps = COMBINED_PLANNING_STEP_KEYS;
        const alreadyDone = planningSteps.filter(s => ctx.stepCompleted.has(s));
        if (alreadyDone.length === planningSteps.length && !options.force) {
            return { success: true };
        }
        if (options.signal?.aborted) return { success: false, error: 'aborted' };

        const vars = await ctx.buildTemplateVars();

        // 合并规划使用固定分隔符格式；若用户自定义了任一规划步骤模板，
        // 继续用合并常量会静默忽略自定义模板。此时改为分步执行（同一 resolver），
        // 保证“模板管理改了 → 一键流程也生效”，代价是 5 次调用而非 1 次。
        const customizedPlanning: string[] = [];
        for (const key of COMBINED_PLANNING_STEP_KEYS) {
            const resolved = await resolveStepPrompt(this.app, key, vars);
            if (resolved && resolved.source !== 'builtin') customizedPlanning.push(key);
        }
        if (customizedPlanning.length > 0) {
            this.callbacks.showNotice(
                `检测到自定义规划模板（${customizedPlanning.join('、')}），合并规划已切换为分步执行`,
                NOTICE_WARNING,
            );
            const result = await this.executeStepsSequential([...COMBINED_PLANNING_STEP_KEYS], ctx);
            return {
                success: !result.failed,
                error: result.failed ? `分步规划在 ${result.failed} 失败` : undefined,
            };
        }

        const { system: sysFilled, user: userFilled } = buildCombinedPlanningPrompts(vars);

        // 合一规划也要吃指纹知识：单步路径会分别注入大纲/情绪/Scene 知识，一键路径此前完全没有
        let knowledgeTail = '';
        try {
            const parts = await Promise.all([
                this.loadOutlineKnowledge(ctx),
                this.injectEmotionPlanKnowledge(ctx),
                this.injectSceneExpandKnowledge(ctx),
            ]);
            knowledgeTail = parts.filter((p) => p && p.trim()).join('\n\n');
        } catch (e) {
            log.warn('[PlanningCombined] 知识注入失败，跳过:', e);
        }

        // 合并规划同样要过预算闸门：模板现在带世界观/设定库/文笔，本地小窗口模型必须裁剪
        const planningConfig = resolveTaskModelConfig(
            this.plugin.settings,
            'planning',
            (modelName, endpoint) => this.plugin.resolveModelLimits(modelName, endpoint),
        );
        const flashModel = planningConfig.model;
        const flashLimits = {
            maxContext: planningConfig.maxContext,
            maxOutput: planningConfig.maxOutput,
        };
        const fit = fitPromptToContext({
            systemPrompt: sysFilled,
            userPrompt: userFilled,
            extraTail: knowledgeTail,
            maxContext: flashLimits.maxContext,
            maxOutput: flashLimits.maxOutput,
            modelId: flashModel,
            headRatio: getBusinessThreshold('promptSplitRatio'),
            sectionAware: true,
        });
        if (fit.truncated) {
            this.callbacks.showNotice('⚠️ 合并规划 prompt 过长，已按优先级省略部分段落', NOTICE_WARNING);
        }
        if (fit.droppedExtra) {
            this.callbacks.showNotice('⚠️ 上下文不足，已跳过合并规划的知识注入', NOTICE_WARNING);
        }
        const effectiveUserPrompt = fit.user;

        const sendBtns = ctx.tabContent.querySelectorAll('.novel-writer-fw-btn-primary, .nw-step-action-primary');
        const originalTexts: string[] = [];
        sendBtns.forEach((b, i) => {
            const btn = b as HTMLButtonElement;
            originalTexts[i] = btn.textContent || '';
            btn.disabled = true;
            btn.classList.add('nw-btn-loading');
            btn.textContent = '⏳ 生成全章规划中...';
        });

        ctx.setIsLoading(true);
        this.callbacks.showProgress('⏳ 生成全章规划（合并模式）...');

        try {
            const result: APIResponse = await this.callAIWithRetry(
                sysFilled,
                effectiveUserPrompt,
                flashModel,
                1.4,
                flashLimits.maxOutput,
                '章节规划（合并）',
                options.signal,
                {
                    thinkingMode: planningConfig.thinkingMode,
                    thinkingBudget: planningConfig.thinkingBudget,
                    endpoint: planningConfig.endpoint,
                    apiKey: planningConfig.apiKey,
                    disableFallback: planningConfig.sourceType === 'local',
                },
            );

            if (result.error) {
                this.callbacks.showError(`章节规划失败: ${result.error}`);
                return { success: false, error: result.error };
            }

            const content = result.content || '';
            const parsed = parseCombinedPlanning(content);
            // 完整性判定单独成纯函数：本次有效产出、仍缺失、是否满足继续写正文的最低条件
            // Rev 185：generated 必须再通过结构校验，否则「字符数够但缺模块」的残缺输出也会被标完成
            const evaluation = evaluateCombinedPlanning(
                parsed,
                options.force ? new Set<string>() : ctx.stepCompleted,
                undefined,
                (key, moduleContent) => validateStepResult(key, moduleContent).level === 'complete',
            );

            const combinedMeta: StepRunMeta = {
                model: flashModel,
                actualModel: result.actualModel,
                finishReason: result.finishReason,
                truncated: result.finishReason === 'length',
                usage: result.usage,
                maxTokens: flashLimits.maxOutput,
                ragSources: formatRagSources(ctx.ragSources ?? []),
            };
            ctx.ragSources = [];
            const failedSaves: string[] = [];
            for (const stepKey of evaluation.generated) {
                // 合并规划一次生成多个模块；保存循环期间切章/取消后不得继续写下一章。
                if (ctx.getAbortController?.()?.signal.aborted) {
                    log.warn(`[PlanningCombined] cancelled; stop saving remaining modules (failed: ${failedSaves.length})`);
                    break;
                }
                const stepContent = parsed[stepKey];
                ctx.stepResults[stepKey] = stepContent;
                if (!ctx.stepMeta) ctx.stepMeta = {};
                ctx.stepMeta[stepKey] = combinedMeta;
                try {
                    // saveStepResult 内部吞异常并返回 false：只 try/catch 捕不到写盘失败，
                    // 会导致「内存里已完成、磁盘上还是旧文件或没有文件」。
                    const saved = await ctx.saveStepResult(stepKey, stepContent, combinedMeta);
                    if (saved === false) {
                        failedSaves.push(stepKey);
                        delete ctx.stepResults[stepKey];
                    } else {
                        ctx.stepCompleted.add(stepKey);
                    }
                } catch (e) { // silent-ok: 已计入 failedSaves 并由调用方统一提示
                    failedSaves.push(stepKey);
                    delete ctx.stepResults[stepKey];
                    log.warn(`[PlanningCombined] 保存 ${stepKey} 失败:`, e); // silent-ok: 已计入 failedSaves 并由调用方统一提示
                }
                if (failedSaves.includes(stepKey)) continue;
                if (ctx.onStepComplete) {
                    try {
                        await ctx.onStepComplete(stepKey, stepContent);
                    } catch (e) {
                        log.warn(`[PlanningCombined] onStepComplete ${stepKey} 异常:`, e);
                    }
                }
            }
            if (failedSaves.length > 0) {
                this.callbacks.showError(`以下规划模块保存失败：${failedSaves.join('、')}。请检查磁盘权限后重试`);
            }

            if (result.finishReason === 'length') {
                this.callbacks.showNotice('⚠️ 合并规划输出被截断，缺失模块请单独生成', NOTICE_WARNING);
            }

            // 合并规划与单步路径共用同一条失效传播：规划内容变了，
            // 已生成的正文/质量/分析/结算都必须降级，避免旧正文被当成有效结果。
            const hasBody = ctx.stepCompleted.has(STEP_KEYS.BODY_GENERATION)
                || Boolean((ctx.stepResults[STEP_KEYS.BODY_GENERATION] || '').trim());
            for (const generatedKey of evaluation.generated) {
                this.invalidateSteps(ctx, downstreamStepsAfterPlanningChange(generatedKey, hasBody));
            }

            const { missing, requiredReady } = evaluation;
            if (requiredReady) {
                this.advanceAfterPlanning(ctx);
                if (missing.length > 0) {
                    this.callbacks.showNotice(`⚠️ 合并规划完成，但缺少：${missing.join('、')}。可点击「继续生成剩余」补齐`, NOTICE_WARNING);
                } else {
                    this.callbacks.showProgress('✅ 全章规划生成完成');
                }
                window.setTimeout(() => this.callbacks.hideProgress(), 1500);
                return { success: true };
            }

            const missingText = missing.length > 0 ? missing.join('、') : '信息规划或大纲';
            this.callbacks.showError(`⚠️ 规划生成不完整（缺少 ${missingText}）。请单独生成缺失步骤后再写正文`);
            return { success: false, error: 'incomplete' };

        } catch (e) {
            const errMsg = e instanceof Error ? e.message : String(e);
            this.callbacks.showError(`章节规划失败: ${errMsg}`);
            return { success: false, error: errMsg };
        } finally {
            ctx.setIsLoading(false);
            this.callbacks.hideProgress();
            sendBtns.forEach((b, i) => {
                const btn = b as HTMLButtonElement;
                btn.disabled = false;
                btn.classList.remove('nw-btn-loading');
                btn.textContent = originalTexts[i] || '';
            });
        }
    }

    /**
     * 规划阶段生成结束后推进步骤：
     * - 5 个规划步骤全部完成 → 直接进入正文写作（index 7）
     * - 仍有缺失 → 定位到第一个缺失的规划步骤，避免停留在旧步骤反复生成
     */
    private advanceAfterPlanning(ctx: StepRunCtx): void {
        const targetIndex = calcStepIndexAfterPlanning(ctx.stepCompleted);
        if (targetIndex >= 0) ctx.setCurrentStepIndex(targetIndex);
    }

}
import { projectIdFromPath } from '@/shared/paths';
import { STEP_KEYS } from '@/shared/step-keys';
