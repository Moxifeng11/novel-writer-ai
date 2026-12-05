/**
 * step-specials.ts — 步骤流水线特例
 *
 * 从 step-runner.ts 拆分而来：characterSoul / emotionPlan / sceneExpand 三个
 * 不经过通用 callAI 流程的步骤。编排保持原顺序，宿主只注入引擎、回调与保存能力。
 */

import type { App } from 'obsidian';
import type { AIEngine } from './ai-engine';
import { generateEmotionPlan, validateEmotionPlan } from './emotion-planner';
import { resolveStepPrompt } from './prompt-resolver';
import { generateSceneExpansion, validateSceneExpansion } from './scene-expander';
import { NOTICE_CRITICAL, NOTICE_WARNING } from '@/shared/thresholds';
import { t } from '@/i18n';
import { createLogger } from '@/shared/logger';
import type { StepRunCtx } from './step-definitions';
import { ensureProtagonistMemoryShards } from './memory/memory-shard-writer';

const log = createLogger('StepSpecials');

/**
 * StepSpecialsHost 类型定义。
 */
export interface StepSpecialsHost {
    aiEngine: AIEngine;
    app: App;
    showError(message: string, duration?: number): void;
    showSuccess(message: string, duration?: number): void;
    showNotice(message: string, duration?: number): void;
    hideProgress(): void;
    saveStepResult(
        stepKey: string,
        content: string,
        chapDir: string,
        chapterName: string,
        volume: string
    ): Promise<boolean>;
    /**
     * 本步实际模型的窗口/输出上限（sceneExpand 的 prompt 预算闸门）
     *
     * @param model - 模型标识
      * @returns number } 结果
     */
    resolveStepBudgetLimits(model: string): { maxContext: number; maxOutput: number };
    /**
     * 情绪规划知识注入（宿主内部完成画像读取、强度判断与失败降级）
     *
     * @param ctx - 上下文
     * @returns 文本结果
     */
    injectEmotionPlanKnowledge(ctx: StepRunCtx): Promise<string>;
    /**
     * Scene 展开知识注入（宿主内部完成画像读取、强度判断与失败降级）
     *
     * @param ctx - 上下文
     * @returns 文本结果
     */
    injectSceneExpandKnowledge(ctx: StepRunCtx): Promise<string>;
    /** 项目自定义 sceneExpand prompt；不存在时返回 null */
    getSceneExpandCustomPrompt?(vars: Record<string, string>): Promise<{ systemPrompt: string; userPrompt: string } | null>;
}

/** 恢复发送按钮的 UI 动作（由 StepRunner 提供的闭包） */
export type RestoreButtons = () => void;

/**
 * 执行角色灵魂步骤。
 * @param host - 宿主元素
 * @param ctx - 上下文
 * @param restoreButtons - 恢复按钮集合
 */
export async function runCharacterSoulStep(
    host: StepSpecialsHost,
    ctx: StepRunCtx,
    restoreButtons: RestoreButtons
): Promise<void> {
    ctx.setIsLoading(false);
    host.hideProgress();
    restoreButtons();

    const coresData = (ctx.vars.characterCores || '').trim();
    if (!coresData) {
        // 未拿到角色灵魂层时不能写空文件并标记完成，否则流程会卡在后续规划
        log.warn('[StepRunner] characterSoul 缺少角色灵魂层数据，跳过写入');
        host.showError('❌ 未找到角色灵魂层数据：请先在「实体生成」中完善角色核心，或跳过此步骤');
        await ctx.renderInContainer(ctx.tabContent);
        return;
    }

    ctx.stepResults['characterSoul'] = coresData;
    const saved = await host.saveStepResult('characterSoul', coresData, ctx.chapDir, ctx.chapterName, ctx.volume);
    if (saved) {
        ctx.stepCompleted.add('characterSoul');
        if (ctx.onStepComplete) {
            try {
                await ctx.onStepComplete('characterSoul', coresData);
            // silent-ok: onStepComplete 回调异常不影响步骤结果写入
            } catch (e) {
                log.warn('[StepRunner] onStepComplete 回调异常:', e);
            }
        }
        host.showSuccess('🫀 角色灵魂提取完成');
        // v4.25：记忆碎片自动生成（fire-and-forget）。读侧/提示词早已存在但无调用方，
        // ${triggeredMemories} 一直为空；失败只记日志，不阻塞章节流程。
        void ensureProtagonistMemoryShards(host.app, {
            project: ctx.project,
            characterName: ctx.vars.protagonistName || '',
            soulDetail: ctx.vars.protagonistSoulDetail || '',
            relationships: ctx.vars.allChars || '',
            callAI: async (system, user) => {
                const res = await host.aiEngine.callAI(system, user, undefined, 0.7, 4096);
                return String(res?.content || '');
            },
        }).catch((e) => log.warn('[StepSpecials] 记忆碎片自动生成失败:', e));
    } else {
        log.warn('[StepRunner] characterSoul 文件写入失败，stepCompleted 未标记');
        host.showError('❌ 角色灵魂提取保存失败，请重试');
    }
    await ctx.renderInContainer(ctx.tabContent);
}

/**
 * 执行情绪计划步骤。
 * @param host - 宿主元素
 * @param ctx - 上下文
 * @param stepModel - 步骤模型
 * @param restoreButtons - 恢复按钮集合
 */
export async function runEmotionPlanStep(
    host: StepSpecialsHost,
    ctx: StepRunCtx,
    stepModel: string,
    restoreButtons: RestoreButtons
): Promise<void> {
    const emotionKnowledgeInjection = await host.injectEmotionPlanKnowledge(ctx);

    const varsWithInjection = { ...ctx.vars };
    if (emotionKnowledgeInjection) {
        varsWithInjection.emotionKnowledge = emotionKnowledgeInjection;
    }

    const emotionLimits = host.resolveStepBudgetLimits(stepModel);
    // 情绪规划此前是特例：直接读内置常量，模板管理改了也不生效。
    // 现在与普通步骤走同一 resolver（vault > 用户覆盖 > 内置）。
    const resolvedEmotion = await resolveStepPrompt(host.app, 'emotionPlan', varsWithInjection);
    const emoContent = await generateEmotionPlan(
        host.aiEngine,
        host.app,
        varsWithInjection,
        stepModel,
        undefined,
        {
            maxTokens: emotionLimits.maxOutput,
            signal: ctx.getAbortController?.()?.signal,
            prompt: resolvedEmotion
                ? { system: resolvedEmotion.systemPrompt, user: resolvedEmotion.userPrompt }
                : undefined,
        },
    );
    const validation = validateEmotionPlan(emoContent);
    if (!validation.valid) {
        host.showNotice(`⚠️ 情绪规划校验异常：${validation.errors.join('；')}`, NOTICE_CRITICAL);
    }
    // 取消/失败时生成器返回空串：旧实现照样落盘并标记完成，
    // 既用空文件覆盖了原有规划，又让后续一键成文以为该步已完成而跳过。
    if (!emoContent.trim()) {
        ctx.setIsLoading(false);
        host.hideProgress();
        restoreButtons();
        const aborted = ctx.getAbortController?.()?.signal?.aborted;
        log.warn('[StepRunner] emotionPlan 产出为空，未落盘:', aborted ? '已取消' : '模型未返回内容');
        host.showError(aborted ? '情绪规划已取消，未写入文件' : '❌ 情绪规划未生成任何内容，请重试');
        await ctx.renderInContainer(ctx.tabContent);
        return;
    }
    ctx.stepResults['emotionPlan'] = emoContent;
    const saved = await host.saveStepResult('emotionPlan', emoContent, ctx.chapDir, ctx.chapterName, ctx.volume);
    ctx.vars.emotionPlan = emoContent;
    ctx.setIsLoading(false);
    host.hideProgress();
    restoreButtons();
    if (saved) {
        ctx.stepCompleted.add('emotionPlan');
        if (ctx.onStepComplete) {
            try {
                await ctx.onStepComplete('emotionPlan', emoContent);
            // silent-ok: onStepComplete 回调异常不影响步骤结果写入
            } catch (e) {
                log.warn('[StepRunner] onStepComplete 回调异常:', e);
            }
        }
        host.showSuccess('🎭 情绪规划完成');
    } else {
        log.warn('[StepRunner] emotionPlan 文件写入失败，stepCompleted 未标记');
        host.showError('❌ 情绪规划保存失败，请重试');
    }
    await ctx.renderInContainer(ctx.tabContent);
}

/**
 * runSceneExpandStep 函数。
 * @param host - 宿主元素
 * @param ctx - 上下文
 * @param stepModel - 步骤模型
 * @param restoreButtons - 恢复按钮集合
 */
export async function runSceneExpandStep(
    host: StepSpecialsHost,
    ctx: StepRunCtx,
    stepModel: string,
    restoreButtons: RestoreButtons
): Promise<void> {
    const sceneKnowledgeInjection = await host.injectSceneExpandKnowledge(ctx);

    const varsWithInjection = { ...ctx.vars };
    if (sceneKnowledgeInjection) {
        varsWithInjection.sceneKnowledge = sceneKnowledgeInjection;
    }

    // B6：sceneExpand 此前直接 return，完全绕过 prompt 预算闸门；
    // 这里按本步实际模型传入窗口，知识注入作为可丢弃的增强层。
    const customPrompt = await host.getSceneExpandCustomPrompt?.(varsWithInjection);
    const sceneContent = await generateSceneExpansion(
        host.aiEngine,
        varsWithInjection,
        stepModel,
        undefined,
        host.resolveStepBudgetLimits(stepModel),
        customPrompt ?? undefined,
        {
            maxTokens: host.resolveStepBudgetLimits(stepModel).maxOutput,
            signal: ctx.getAbortController?.()?.signal,
        },
    );
    const validation = validateSceneExpansion(sceneContent);
    if (!validation.valid) {
        host.showNotice(`⚠️ Scene展开校验异常：${validation.errors.join('；')}`, NOTICE_CRITICAL);
    }
    // 与情绪规划同源：空产出（取消/报错）不能落盘，也不能标记完成
    if (!sceneContent.trim()) {
        ctx.setIsLoading(false);
        host.hideProgress();
        restoreButtons();
        const aborted = ctx.getAbortController?.()?.signal?.aborted;
        log.warn('[StepRunner] sceneExpand 产出为空，未落盘:', aborted ? '已取消' : '模型未返回内容');
        host.showError(aborted ? 'Scene展开已取消，未写入文件' : '❌ Scene展开未生成任何内容，请重试');
        await ctx.renderInContainer(ctx.tabContent);
        return;
    }
    ctx.stepResults['sceneExpand'] = sceneContent;
    const saved = await host.saveStepResult('sceneExpand', sceneContent, ctx.chapDir, ctx.chapterName, ctx.volume);
    ctx.vars.sceneExpansion = sceneContent;
    ctx.setIsLoading(false);
    host.hideProgress();
    restoreButtons();
    if (saved) {
        ctx.stepCompleted.add('sceneExpand');
        if (ctx.onStepComplete) {
            try {
                await ctx.onStepComplete('sceneExpand', sceneContent);
            // silent-ok: onStepComplete 回调异常不影响步骤结果写入
            } catch (e) {
                log.warn('[StepRunner] onStepComplete 回调异常:', e);
            }
        }
        // AR30：validateSceneExpansion 的 warnings 是用户可直接操作的质量建议（缺对话骨架、
        // 缺名场面、场景无状态变化…），此前只报 errors、warnings 被丢弃；这里必须可见。
        // 文案走 i18n（引擎层只保留 key，中英资源在 i18n/messages），灰区中文字面量不增加。
        const warnings = validation.warnings;
        if (warnings.length > 0) {
            const detail = warnings.slice(0, 3).join('；') + (warnings.length > 3 ? '…' : '');
            host.showNotice(
                t('fullwriter.sr.sceneExpandWarnings', { count: warnings.length, detail }),
                NOTICE_WARNING,
            );
            log.warn('[StepRunner] sceneExpand warnings:', warnings.join(' | '));
        } else {
            host.showSuccess('🎬 Scene展开完成');
        }
    } else {
        log.warn('[StepRunner] sceneExpand 文件写入失败，stepCompleted 未标记');
        host.showError('❌ Scene展开保存失败，请重试');
    }
    await ctx.renderInContainer(ctx.tabContent);
}
