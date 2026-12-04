/**
 * scene-confirm-modal.ts — 场景确认式生成向导（故事质量闭环 Task 10）
 *
 * 逐场景生成，每个场景生成后停留，用户确认 / 修正 / 停止后再进下一场景：
 * - AI 生成内容与用户决策入口视觉分离（AI 建议区 vs 决策按钮区，TR-10.2）
 * - 场景生成后停留，需用户确认才继续（TR-10.1）
 * - 失败场景列表 + 重试（TR-10.3 断点恢复入口；vault 落盘见 GenerationCheckpointStore）
 *
 * generateSceneBody 由调用方注入（真实链路由 KnowledgeInjector + AIEngine 组装）。
 */

import { App, Modal, Notice } from 'obsidian';
import { SceneGenerationLoop } from '@/engine/scene-generation-loop';
import type {
    SceneLoopOptions,
    SceneLoopItem,
    SceneLoopResult,
    SceneTask,
} from '@/engine/scene-generation-loop';
import { GenerationCheckpointStore } from '@/engine/generation-checkpoint';
import type { GenerationCheckpoint } from '@/engine/generation-checkpoint';
import { ChapterSnapshotBuilder } from '@/engine/chapter-snapshot-builder';
import { StoryBeatExtractor } from '@/engine/story-beat-extractor';
import { createSceneBodyGenerator } from '@/engine/scene-body-generator';
import { RulesService } from '@/services/rules-service';
import { projectIdFromPath } from '@/shared/paths';
import { BodyWriter, defaultBodyPath } from '@/engine/body-writer';
import { findProtagonistName } from '@/shared/protagonist';
import { findBodyFileV4 } from '@/engine/chapter-utils';
import { mergeSceneBodies } from '@/shared/scene-body-merge';
import { OperationConfirmModal } from './components/progress/operation-confirm-modal';
import { SceneExpander } from '@/engine/ai-scene-expander';
import { AIApiClient } from '@/engine/ai-api-client';
import { resolveTaskModelConfig } from '@/shared/task-model';
import { ContextManager } from '@/engine/context-manager';
import type { SceneNode } from '@/shared/types';
import { computePromptHash } from '@/engine/prompt-hash';
import { ENGINE_NAMES } from '@/shared/engine-names';
import type NovelWriterPlugin from '@/main';
import { t } from '@/i18n';
import { parseVolumeNumberFromText } from '@/shared/mode-content';
import { buildContextPrompt, buildPresetSelection } from '@/shared/write-context-modules';
import {
    buildGenerationOptionsPrompt,
    normalizeContentFocus,
    normalizeContinuationMode,
    normalizePacing,
} from '@/shared/write-generation-options';

/** 断点恢复配置（可选注入；提供后失败场景保存断点，重试时展示恢复选项） */
export interface SceneConfirmCheckpointConfig {
    store: GenerationCheckpointStore;
    projectId: string;
    chapter: string;
    promptHash: string;
}

/** 场景确认式生成向导的编排入参（Task 10 完整业务接线） */
export interface SceneConfirmWizardOptions {
    plugin: NovelWriterPlugin;
    project: string;
    chapterName: string;
    chapterNumber: number;
    /** sceneExpand 步骤产出的场景规划文本 */
    expansionText: string;
    /** 章节规划文本（outline/plotDistill），供 StoryBeatExtractor 提取任务卡 */
    chapterPlan: string;
    /** 形如 `第1卷`；缺省按第 1 卷处理 */
    volumeName?: string;
}

/** 场景确认向导的外部落盘钩子（由调用方注入，避免 UI 直接拼路径） */
export interface SceneConfirmHooks {
    /** 把整章正文写入 vault，返回实际路径与字数 */
    writeBody?: (body: string) => Promise<{ path: string; wordCount: number }>;
}

/**
 * 组装逐场生成用的写作上下文片段（专注模式 / 视角 / 衔接 / 侧重 / 节奏）。
 *
 * 与主链路（unit-writer-controller / co-writer-engine / continue-chapters-modal）
 * 共用 `shared/write-context-modules` 与 `shared/write-generation-options`；
 * 逐场生成此前完全绕过这些设置，用户在设置页改的选项在这里不生效。
 *
 * @param settings - 插件设置中的写作偏好子集（均可选，缺省走默认值）
 * @returns 追加到 system prompt 末尾的片段；组装失败或无内容时返回空串
 */
export function buildSceneConfirmContextModules(settings: {
    writeContextPreset?: 'normal' | 'focus' | 'minimal';
    writingPerspective?: string;
    continuationMode?: 'bodyText' | 'outlineSummary';
    contentFocus?: string[];
    writingPace?: 'fast' | 'medium' | 'slow';
}): string {
    try {
        const preset = settings.writeContextPreset || 'focus';
        const view = settings.writingPerspective || 'thirdLimited';
        const contextBlock = buildContextPrompt(buildPresetSelection(preset), view);
        const optionsBlock = buildGenerationOptionsPrompt({
            continuationMode: normalizeContinuationMode(settings.continuationMode),
            contentFocus: normalizeContentFocus(settings.contentFocus),
            pacing: normalizePacing(settings.writingPace),
        });
        return [contextBlock, optionsBlock].filter(part => part.trim().length > 0).join('\n\n');
    } catch { // silent-ok: 上下文模块组装失败不应阻断写作，退化为不注入
        return '';
    }
}

/**
 * 打开场景确认式生成向导（组装 KnowledgeInjector + AIEngine 真实链路）。
 *
 * 组装顺序：gatherAll → ChapterSnapshotBuilder 快照 → StoryBeatExtractor 任务卡
 * → createSceneBodyGenerator 正文回调 → 获取 loop/store → 实例化 SceneConfirmModal。
 * 任一依赖缺失时静默降级（注入返回空、任务卡为空数组），不阻塞向导打开。
 * @param opts - 选项
 */
export async function openSceneConfirmWizard(opts: SceneConfirmWizardOptions): Promise<void> {
    const { plugin, project, chapterName, chapterNumber, expansionText, chapterPlan } = opts;

    const gathered = await plugin.ctxManager.gatherAll(project, chapterName);
    const snapshot = new ChapterSnapshotBuilder().buildFromContext(
        chapterNumber,
        gathered,
        { chapterPlan },
    );
    const beats = new StoryBeatExtractor().extract(chapterPlan);

    // 场景正文属于 body 任务：本地/云端路由、输出上限、思考参数都按 body 解析，
    // 不再误用 flash 模型。
    const bodyConfig = resolveTaskModelConfig(
        plugin.settings,
        'body',
        (modelName, endpoint) => plugin.resolveModelLimits(modelName, endpoint),
    );
    const model = bodyConfig.model;
    const bodyCallOptions = {
        endpoint: bodyConfig.endpoint,
        apiKey: bodyConfig.apiKey,
        disableFallback: bodyConfig.sourceType === 'local',
        thinkingMode: bodyConfig.thinkingMode,
        thinkingBudget: bodyConfig.thinkingBudget,
    };
    const injector = plugin.knowledgeInjector;
    const bodyWriter = new BodyWriter({ app: plugin.app });
    const bodyFormat = await bodyWriter.resolveContract(project);
    // 2026-12-04：逐场生成此前绕过专注模式/视角/衔接/侧重/节奏——用户在设置页
    // 改的选项在这里不生效（与续写弹窗/单元写作是同一类分裂）。
    // engine 的 system prompt 只拼格式/规则/注入层，故在 callAI 包装层把
    // 上下文片段补在末尾；组装失败时为空串，行为与修复前一致。
    const contextModules = buildSceneConfirmContextModules(plugin.settings);
    const withContextModules = (systemPrompt: string): string =>
        contextModules ? `${systemPrompt}\n\n${contextModules}` : systemPrompt;
    const primaryGenerator = createSceneBodyGenerator({
        projectPath: project,
        model,
        injectForSceneBody: (ctx, o) => injector ? injector.injectForSceneBody(ctx, o) : Promise.resolve(''),
        injectForSceneBodyLayers: (ctx, o) => injector
            ? injector.injectForSceneBodyLayers(ctx, o)
            : Promise.resolve({ system: '', user: '' }),
        // 逐场生成的 system prompt 由 engine 拼装，上下文模块在这里补在末尾；
        // 注入为空时原样透传（行为不变）。
        callAI: (sys, usr, m) => plugin.aiEngine.callAI(
            withContextModules(sys), usr, m, 0.7, Math.min(bodyConfig.maxOutput, 8192), bodyCallOptions),
        // 2026-11-28：逐场生成此前不带写作规则（主链路每章都注入），同一份单一来源补齐
        getWritingRules: () => RulesService.getInstance(plugin.app).getWritingRules(projectIdFromPath(project) || project),
        snapshot,
        beats,
        bodyFormat,
    });

    // 兜底：主生成链路失败/空结果时，回退到 SceneExpander 的经典扩写提示词
    const expander = new SceneExpander(plugin, new AIApiClient(plugin));
    const data = gathered.data;
    const generateSceneBody = async (
        task: SceneTask,
        prevEnding: string,
        directive?: string,
    ): Promise<{ content: string; error?: string | null }> => {
        const result = await primaryGenerator(task, prevEnding, directive);
        if (!result.error && result.content.trim()) return result;

        const sceneNode: SceneNode = {
            id: `scene-${task.num}`,
            order: task.num,
            title: task.name,
            type: 'action',
            status: 'not_started',
            summary: task.objective,
            characters: [],
            locations: [],
            factions: [],
            items: [],
            foreshadowRefs: [],
            wordCountPlan: 300,
            wordCountActual: 0,
            objective: task.objective,
            obstacle: task.conflict,
            outcome: task.cliffhanger,
            emotionArc: task.emotionArc,
            keyDialogues: [],
        };
        const fallback = await expander.expandScene(sceneNode, {
            projectId: project,
            // 向导入参不含卷号，扩写提示词中的卷号仅作展示，固定为 1
            volumeNumber: 1,
            chapterNumber,
            chapterConflict: chapterPlan,
            chapterSummary: chapterPlan,
            worldview: data.world_view?.raw ?? '',
            characters: ContextManager.formatCharacters(data.character_state ?? []),
            locations: ContextManager.formatEntities(
                data.locations ?? [], 'location'),
            factions: ContextManager.formatEntities(
                data.factions ?? [], 'faction'),
            items: ContextManager.formatEntities(
                data.items ?? [], 'item'),
            powerSystem: data.setting_lib?.raw ?? '',
            // 主角名只从人物列表解析（frontmatter「身份」字段），
            // 不要再读 `_workbenchState`：该字段无写入方，只会退化成「主角」占位
            protagonistName: findProtagonistName(data.character_state)
                || '主角',
            emotionPlan: data.emotion_plan?.raw ?? '',
        });
        if (fallback.error) return result;
        return { content: fallback.content };
    };

    const loop = plugin.engineRegistry.get(ENGINE_NAMES.SCENE_GENERATION_LOOP);
    const store = plugin.engineRegistry.get(ENGINE_NAMES.GENERATION_CHECKPOINT_STORE);

    // 卷号解析走唯一真源（D2 序号解析族收敛）；解析失败仍按原兜底取第 1 卷。
    const volumeNum = parseVolumeNumberFromText(opts.volumeName || '') || 1;
    const volumeName = opts.volumeName || `第${volumeNum}卷`;
    const bodyPath = findBodyFileV4(plugin.app, project, volumeNum, chapterNumber)?.path
        ?? defaultBodyPath(project, volumeNum, chapterNumber, chapterName);

    new SceneConfirmModal(plugin.app, loop, {
        expansionText,
        snapshot,
        beats,
        generateSceneBody,
    }, {
        store,
        projectId: project,
        chapter: chapterName,
        promptHash: computePromptHash('scene-confirm', expansionText, model, 0.7, 4096),
    }, {
        writeBody: async (body: string) => {
            const written = await bodyWriter.write({
                path: bodyPath,
                raw: body,
                chapterNum: chapterNumber,
                chapterName,
                volume: volumeName,
                project,
                writingMode: 'scene',
                naturalize: plugin.settings.naturalParagraphMode !== false,
            });
            return { path: written.path, wordCount: written.wordCount };
        },
    }).open();
}

/**
 * SceneConfirmModal 类。
 */
export class SceneConfirmModal extends Modal {
    private loop: SceneGenerationLoop;
    private options: SceneLoopOptions;
    private checkpoint: SceneConfirmCheckpointConfig | null;
    private hooks: SceneConfirmHooks;
    /** 恢复模式：sceneNum → scene_done 断点（从断点继续时填充） */
    private resumeMap: Map<number, GenerationCheckpoint> | null = null;
    /** 关闭时中止在途逐场循环，并 resolve 挂起的决策 Promise */
    private abortController: AbortController | null = null;
    private decisionResolve: ((value: boolean | string | void) => void) | null = null;
    private closed = false;

    constructor(
        app: App,
        loop: SceneGenerationLoop,
        options: SceneLoopOptions,
        checkpoint?: SceneConfirmCheckpointConfig,
        hooks: SceneConfirmHooks = {},
    ) {
        super(app);
        this.loop = loop;
        this.options = options;
        this.checkpoint = checkpoint ?? null;
        this.hooks = hooks;
    }

    /**
     * onOpen 方法。
     */
    async onOpen(): Promise<void> {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h2', { text: t('sceneConfirm.title') });

        // 断点恢复面板（checklist 待补：继续 / 断点续 / 放弃 / 使用已有结果）
        if (this.checkpoint) {
            const all = await this.checkpoint.store.listCheckpoints(this.checkpoint.projectId);
            const chapterCps = all.filter((c) => c.chapter === this.checkpoint!.chapter);
            if (chapterCps.length > 0) {
                this.renderResumePanel(contentEl, chapterCps);
                return;
            }
        }

        contentEl.createEl('p', { text: t('sceneConfirm.intro') });
        const startBtn = contentEl.createEl('button', { text: t('sceneConfirm.start'), cls: 'nw-btn nw-btn-primary novel-writer-primary-button' });
        startBtn.onclick = () => this.runGeneration(contentEl);
    }

    /** 断点恢复面板：从断点继续 / 使用已有结果 / 放弃断点 / 跳过正常生成 */
    private renderResumePanel(contentEl: HTMLElement, cps: GenerationCheckpoint[]): void {
        const doneCps = cps.filter((c) => c.finishReason === 'scene_done' && (c.content || '').trim() !== '');
        contentEl.createEl('p', {
            text: t('sceneConfirm.resumeHint', { total: cps.length, done: doneCps.length, pending: cps.length - doneCps.length }),
            cls: 'nw-sc-hint',
        });

        const resumeBtn = contentEl.createEl('button', { text: t('sceneConfirm.resume'), cls: 'nw-btn nw-btn-primary novel-writer-primary-button' });
        resumeBtn.onclick = () => {
            this.resumeMap = new Map(doneCps.map((c) => [c.sceneNum, c]));
            void this.runGeneration(contentEl);
        };

        const viewBtn = contentEl.createEl('button', { text: t('sceneConfirm.useExisting'), cls: 'nw-btn nw-btn-secondary novel-writer-button' });
        viewBtn.onclick = () => {
            contentEl.empty();
            contentEl.createEl('h3', { text: t('sceneConfirm.existingTitle') });
            for (const c of doneCps) {
                const sec = contentEl.createDiv();
                sec.createEl('strong', { text: t('sceneConfirm.sceneLabel', { n: c.sceneNum }) });
                sec.createEl('pre', { text: c.content, cls: 'nw-sc-body' });
            }
        };

        const discardBtn = contentEl.createEl('button', { text: t('sceneConfirm.discardAll'), cls: 'nw-btn novel-writer-button' });
        discardBtn.onclick = async () => {
            for (const c of cps) {
                await this.checkpoint!.store.discard({
                    projectId: this.checkpoint!.projectId,
                    chapter: this.checkpoint!.chapter,
                    sceneNum: c.sceneNum,
                    promptHash: c.promptHash,
                });
            }
            new Notice(t('sceneConfirm.discarded'));
            await this.onOpen();
        };

        const skipBtn = contentEl.createEl('button', { text: t('sceneConfirm.skipResume'), cls: 'nw-btn nw-btn-secondary novel-writer-button' });
        skipBtn.onclick = () => this.runGeneration(contentEl);
    }

    private async runGeneration(contentEl: HTMLElement): Promise<void> {
        contentEl.empty();
        contentEl.createEl('p', {
            text: this.resumeMap
                ? t('sceneConfirm.restoring')
                : t('sceneConfirm.parsing'),
        });

        const controller = new AbortController();
        this.abortController = controller;
        const result = await this.loop.run({
            ...this.options,
            signal: controller.signal,
            resumeCheckpoints: this.resumeMap ?? undefined,
            onSceneComplete: async (_index, item) => {
                const feedback = await this.awaitDecision(contentEl, item);
                // 场景经用户处理（确认/修正/停止）后落盘 scene_done 断点：
                // 中断后重开向导可从该场景直接恢复，不重复生成（TR-7.2）
                if (this.checkpoint) {
                    await this.checkpoint.store.save({
                        projectId: this.checkpoint.projectId,
                        chapter: this.checkpoint.chapter,
                        sceneNum: item.task.num,
                        promptHash: this.checkpoint.promptHash,
                        content: item.body,
                        lastAcceptedParagraph: item.body.split(/\r?\n/).filter((l) => l.trim() !== '').pop() || '',
                        finishReason: 'scene_done',
                    });
                }
                return feedback;
            },
        });
        if (this.abortController === controller) this.abortController = null;
        if (this.closed) return;

        await this.renderFinal(contentEl, result);
    }

    /** 场景生成后停留，等待用户决策（返回 false 停止 / string 修正指令 / void 继续） */
    private awaitDecision(contentEl: HTMLElement, item: SceneLoopItem): Promise<boolean | string | void> {
        return new Promise((resolve) => {
            const finish = (value: boolean | string | void): void => {
                if (this.decisionResolve !== finish) return;
                this.decisionResolve = null;
                resolve(value);
            };
            this.decisionResolve = finish;
            contentEl.empty();

            // —— AI 生成内容区（AI 建议） ——
            const aiSection = contentEl.createDiv({ cls: 'nw-sc-ai' });
            aiSection.createEl('h3', { text: t('sceneConfirm.sceneHeading', { n: item.task.num, suffix: item.task.name ? t('sceneConfirm.sceneNameSuffix', { name: item.task.name }) : '' }) });
            aiSection.createEl('pre', { text: item.body, cls: 'nw-sc-body' });

            if (item.conflicts.length > 0) {
                aiSection.createDiv({
                    text: t('sceneConfirm.conflict', { list: item.conflicts.map((c) => c.message).join('；') }),
                    cls: 'nw-sc-warn',
                });
            }
            if (!item.beatVerify.passed) {
                aiSection.createDiv({
                    text: t('sceneConfirm.beatMissing', { list: item.beatVerify.missingRequired.join('、') || t('sceneConfirm.missingFallback') }),
                    cls: 'nw-sc-warn',
                });
            }

            // —— 用户决策区（视觉分离） ——
            const decision = contentEl.createDiv({ cls: 'nw-sc-decision' });
            decision.createEl('h4', { text: t('sceneConfirm.decisionTitle') });

            const confirmBtn = decision.createEl('button', { text: t('sceneConfirm.confirmNext'), cls: 'nw-btn nw-btn-primary novel-writer-primary-button' });
            confirmBtn.onclick = () => finish(undefined);

            const fixInput = decision.createEl('input', {
                type: 'text',
                placeholder: t('sceneConfirm.fixPlaceholder'),
                cls: 'nw-sc-input',
            });
            const fixBtn = decision.createEl('button', { text: t('sceneConfirm.fixContinue'), cls: 'nw-btn nw-btn-secondary novel-writer-button' });
            fixBtn.onclick = () => finish(fixInput.value.trim() || undefined);

            const stopBtn = decision.createEl('button', { text: t('sceneConfirm.stop'), cls: 'nw-btn nw-btn-secondary novel-writer-button' });
            stopBtn.onclick = () => finish(false);
        });
    }

    private async renderFinal(contentEl: HTMLElement, result: SceneLoopResult): Promise<void> {
        contentEl.empty();
        const title = result.completedAll
            ? t('sceneConfirm.doneAll')
            : result.aborted
                ? t('sceneConfirm.stopped')
                : t('sceneConfirm.ended');
        contentEl.createEl('h2', { text: title });

        contentEl.createEl('p', { text: t('sceneConfirm.completedCount', { count: result.scenes.length }) });

        if (result.failedScenes.length > 0) {
            const failSection = contentEl.createDiv({ cls: 'nw-sc-failed' });
            failSection.createEl('h3', { text: t('sceneConfirm.failedTitle', { count: result.failedScenes.length }) });

            // 断点落盘：记录失败现场，供恢复/放弃（TR-10.3）
            let checkpointSaved = false;
            if (this.checkpoint) {
                for (const f of result.failedScenes) {
                    await this.checkpoint.store.save({
                        projectId: this.checkpoint.projectId,
                        chapter: this.checkpoint.chapter,
                        sceneNum: f.task.num,
                        promptHash: this.checkpoint.promptHash,
                        content: '',
                        lastAcceptedParagraph: '',
                        finishReason: 'scene_failed',
                    });
                }
                checkpointSaved = true;
            }

            for (const f of result.failedScenes) {
                failSection.createDiv({ text: t('sceneConfirm.failedLine', { n: f.task.num, nameSuffix: f.task.name ? t('sceneConfirm.failedNameSuffix', { name: f.task.name }) : '', error: f.error }) });
            }

            if (checkpointSaved) {
                failSection.createEl('p', { text: t('sceneConfirm.checkpointSaved'), cls: 'nw-sc-hint' });
            }

            const retryBtn = failSection.createEl('button', { text: t('sceneConfirm.retryFailed'), cls: 'nw-btn nw-btn-secondary novel-writer-button' });
            retryBtn.onclick = () => this.runGeneration(contentEl);

            if (this.checkpoint) {
                const discardBtn = failSection.createEl('button', { text: t('sceneConfirm.discardCheckpoint'), cls: 'nw-btn novel-writer-button' });
                discardBtn.onclick = async () => {
                    for (const f of result.failedScenes) {
                        await this.checkpoint!.store.discard({
                            projectId: this.checkpoint!.projectId,
                            chapter: this.checkpoint!.chapter,
                            sceneNum: f.task.num,
                            promptHash: this.checkpoint!.promptHash,
                        });
                    }
                    failSection.createEl('p', { text: t('sceneConfirm.discardedCheckpoint'), cls: 'nw-sc-hint' });
                    discardBtn.remove();
                };
            }
        }

        const mergedBody = mergeSceneBodies(result.scenes);
        const incomplete = !result.completedAll || result.failedScenes.length > 0
            || result.aborted === true;
        if (mergedBody && this.hooks.writeBody) {
            const writeBtn = contentEl.createEl('button', {
                text: incomplete
                    ? t('sceneConfirm.partialWrite', { done: String(result.scenes.length - result.failedScenes.length) })
                    : t('sceneConfirm.writeBody'),
                cls: incomplete
                    ? 'nw-btn novel-writer-button'
                    : 'nw-btn nw-btn-primary novel-writer-primary-button',
            });
            writeBtn.onclick = async () => {
                // 逐场失败/用户停止后仍可写已生成部分，但必须显式确认：
                // 旧实现只要 mergedBody 非空就直接覆盖整章，缺失场景会静默消失。
                if (incomplete) {
                    const confirmed = await OperationConfirmModal.confirm(this.app, {
                        title: t('sceneConfirm.partialWriteTitle'),
                        description: t('sceneConfirm.partialWriteDesc', {
                            done: String(result.scenes.length - result.failedScenes.length),
                        }),
                        warning: t('sceneConfirm.partialWriteWarning'),
                        confirmText: t('sceneConfirm.partialWriteConfirm'),
                        cancelText: t('common.cancel'),
                    });
                    if (!confirmed) return;
                }
                writeBtn.disabled = true;
                writeBtn.setText(t('sceneConfirm.writing'));
                try {
                    const written = await this.hooks.writeBody!(mergedBody);
                    writeBtn.setText(t('sceneConfirm.written'));
                    new Notice(t('sceneConfirm.writtenNotice', { path: written.path, words: written.wordCount }));
                } catch (e) {
                    writeBtn.disabled = false;
                    writeBtn.setText(t('sceneConfirm.retryWrite'));
                    new Notice(t('sceneConfirm.writeFailed', { error: (e as Error).message }));
                }
            };
        }

        const closeBtn = contentEl.createEl('button', { text: t('sceneConfirm.close'), cls: 'nw-btn novel-writer-button' });
        closeBtn.onclick = () => this.close();
    }

    /**
     * onClose 方法。
     */
    onClose(): void {
        // 关闭必须同时中止在途生成 + resolve 挂起的决策 Promise，
        // 否则循环继续调 AI（用户看不到、仍计费），或 await 永久挂起。
        this.closed = true;
        this.abortController?.abort();
        this.abortController = null;
        this.decisionResolve?.(false);
        this.contentEl.empty();
    }
}
