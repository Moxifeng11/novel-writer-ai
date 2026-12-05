/**
 * agent-port.ts — 对话 Agent 的宿主端口工厂
 *
 * 从 agent-guide-modal 抽出并扩展：除创建/打开界面外，新增
 * 章节读取、项目状态、协同写作与「执行任意插件命令」能力，
 * 让 Agent 能覆盖从新建项目到导出成稿的全部插件功能。
 */
import { App, FileSystemAdapter, Notice, Platform, TFile, TFolder } from 'obsidian';
import { listObsidianCommands } from '@/shared/obsidian-internal-bridge';
import NovelWriterPlugin from '@/main';
import type { AgentChapterSummary, AgentCommandRunRecord, AgentContext, AgentSlots, AgentFileReadResult, AgentHealthSummary, AgentManuscriptCompileResult, AgentPrecheckSummary, AgentProjectStatus, AgentVaultSearchHit, AgentWriteOptions, GuideAgentPort } from '@/engine/agent/agent-types';
import { checkChapterSources } from '@/services/manuscript-precheck-service';
import { analyzeProjectHealth } from '@/services/project-health-service';
import { collectModeManuscript } from '@/shared/mode-content';
import { collectChapters } from '@/ui/export-manuscript-modal';
import { getProjectMeta } from '@/ui/project-utils';
import { compileManuscript } from '@/engine/export/manuscript-compiler';
import { ReviewAgent } from '@/engine/review-agent';
import { NOOP_NOTIFIER } from '@/shared/types';
import { pjStepFile, PJ_META_DIR } from '@/shared/paths';
import { CHAPTER_FILE_TYPES } from '@/engine/chapter-utils';
import { STEP_KEYS } from '@/shared/step-keys';
import { parseVolumePlan } from '@/shared/volume-plan';
import { readMergedVolumeOutline } from '@/utils/helpers';
import { ENGINE_NAMES } from '@/shared/engine-names';
import { batchCreateChapters } from '@/engine/batch-create-service';
import { settleChapter as runSettlement, allowSettlementConfirm } from '@/engine/settlement-service';
import { scanDistill, runDistill } from '@/engine/distill-run-service';
import {
    generateEntities as generateEntitiesService,
    generateWorldviewFile,
} from '@/engine/entity-generate-service';
import { generateModeDoc as generateModeDocService } from '@/engine/mode-doc-service';
import { ProjectRenameService } from '@/services/project-rename-service';
import { importExampleProject } from '@/core/example-project-service';
import { backupMetaFiles } from '@/engine/meta-backup-service';
import { readOnlyManualHint, setPathReadOnly } from '@/shared/desktop-shell';
import { generateSynopsis as generateSynopsisService } from '@/engine/synopsis-service';
import { generateCrossVolumeSnapshot as generateCrossVolumeSnapshotService } from '@/engine/cross-volume-snapshot-service';
import { summarizeMaintenanceResult } from '@/shared/maintenance-model';
import {
    scanNoteMigration as scanNoteMigrationService,
    applyNoteMigration as applyNoteMigrationService,
    generateProjectBases as generateProjectBasesService,
} from '@/engine/note-migration-service';
import {
    normalizeContentFocus,
    normalizeContinuationMode,
    normalizePacing,
    normalizeWriteOptionsPatch,
} from '@/shared/write-generation-options';
import { extractLineWindow, sanitizeVaultPath, summarizeHitLine } from '@/shared/file-path-guard';
import { withWriteLock } from '@/shared/write-lock';
import { getExecutionLedger } from '@/services/execution-ledger';
import { createLongNovelProject } from './project-create-service';
import { StorySettingsModal } from '@/ui/story-settings-modal';
import { OperationConfirmModal } from '@/ui/components/progress';
import { DomainProjectFactory } from '@/domains/kernel/domain-project-factory';
import { createDefaultPreResearch, writePreResearchFiles, type ScriptPreResearch, type ShortPreResearch } from '@/shared/pre-research';
import { PreResearchModal } from '@/ui/pre-research-modal';
import { CREATION_MODE_SPECS, getCreationModeLabel, parseCreationModeMeta, type CreationMode, type CreationModeMeta } from '@/shared/creation-mode';
import { collectCreationFlowState } from '@/ui/full-writer/creation-flow-state';
import type { CreationFlowSnapshot } from '@/shared/creation-flow';
import { getProjectModeSync, resolveProjectMode } from '@/shared/project-mode';
import { ModeDocumentModal } from '@/ui/mode-document-modal';
import { getStoryStructure } from '@/shared/story-structure';
import { createLogger } from '@/shared/logger';
import { spillFolderFor } from './agent-spill-store';
import { FullWriterView } from '@/ui/full-writer-view';
import { getChaptersForProject, resolveProjectChapters, sortChaptersByNumber, type ChapterListEntry } from '@/ui/project-utils';
import { summarizeChapterProgress } from '@/shared/chapter-progress';
import { modeUnitLabel, parseModeUnitPath } from '@/shared/mode-content';
import { readProjectMeta, pjStepDir } from '@/shared/paths';
import { CoWritingView } from '@/ui/co-writing-view';
import { listProjectIds, PROJECT_IDENTITY_MARKERS } from '@/shared/project-catalog';
import { ProjectScopedStateService } from '@/services/project-scoped-state-service';
import { MODE_LIBRARY_ROOT_LIST } from '@/shared/creation-mode';
import { writeVaultText } from '@/shared/file-system-port';
import { resolveUiMessage, uiMessage } from '@/shared/ui-message';
import { t } from '@/i18n';
import { BodyWriter } from '@/engine/body-writer';
import { ALL_FULL_STEPS } from '@/engine/step-definitions';
import { isChapterBodyPath } from '@/shared/body-path';
import { bodyMinWordsForWrite } from '@/shared/thresholds';
import { projectIdFromPath } from '@/shared/paths';
import { applyTextPatch } from '@/shared/text-patch';
import { MemoryGraphService } from '@/services/memory-graph-service';
import { ProjectIndexService } from '@/services/project-index-service';
import { FileTxService } from '@/services/file-tx';
import { hardDeleteVaultPath, trashVaultEntry } from '@/shared/file-removal';
const log = createLogger('AgentPort');

/**
 * 建章时要写的步骤骨架清单。
 *
 * 与 `ui/batch-create-modal.ts::STEP_FILE_TYPES` 同源。这里是 Agent 侧的副本，
 * 两边都改了才一致——后续应下沉到 shared 由双方共用一个常量（已记入 MODULE-MAP 待办）。
 */
const CHAPTER_SKELETONS: ReadonlyArray<{ type: string; templateKey: string }> = [
    { type: CHAPTER_FILE_TYPES.infoPlan, templateKey: 'infoPlan' },
    { type: CHAPTER_FILE_TYPES.plotDistill, templateKey: 'plotDistill' },
    { type: CHAPTER_FILE_TYPES.outline, templateKey: 'outline' },
    { type: CHAPTER_FILE_TYPES.emotionPlan, templateKey: 'emotionPlan' },
    { type: CHAPTER_FILE_TYPES.sceneExpand, templateKey: 'sceneExpand' },
    { type: CHAPTER_FILE_TYPES.characterSoul, templateKey: 'characterSoul' },
    { type: CHAPTER_FILE_TYPES.qualityControl, templateKey: STEP_KEYS.QUALITY_CONTROL },
    { type: CHAPTER_FILE_TYPES.analysisReport, templateKey: STEP_KEYS.ANALYSIS_REPORT },
];

/** 步骤操作目标：定位到具体章节 + 步骤结果目录 */
interface StepTarget {
    project: string;
    chapter: string;
    volume: string;
    bodyPath: string;
    stepDir: string;
    /** 卷号（数字，供需要结构化参数的调用方使用，避免再自写正则） */
    volumeNumber: number;
    /** 章号（数字） */
    chapterNumber: number;
}

/**
 * 把 project + chapter 解析成步骤操作目标。
 * 章节枚举复用与界面一致的逻辑，避免 Agent 用另一套规则。
 *
 * @param app - Obsidian 应用
 * @param project - 项目路径
 * @param chapter - 章节名或标题
 * @returns 目标；找不到返回 null
 */
async function resolveStepTarget(app: App, project: string, chapter: string): Promise<StepTarget | null> {
    const targetProject = String(project || '').trim();
    const name = String(chapter || '').trim();
    if (!targetProject || !name) return null;
    const chapters = await resolveProjectChapters(app, targetProject);
    const hit = chapters.find(e => e.chapter === name || e.title === name);
    if (!hit?.file) return null;
    const volumeMatch = hit.volume || hit.file.path.match(/正文\/(第\d+卷)\//)?.[1] || '';
    const volN = Number.parseInt(String(volumeMatch).match(/\d+/)?.[0] || '', 10);
    const chapN = Number.parseInt(String(hit.chapter || '').match(/\d+/)?.[0] || '', 10);
    if (!Number.isFinite(volN) || !Number.isFinite(chapN)) return null;
    return {
        project: targetProject,
        chapter: hit.chapter,
        volume: volumeMatch,
        bodyPath: hit.file.path,
        stepDir: pjStepDir(targetProject, volN, chapN),
        volumeNumber: volN,
        chapterNumber: chapN,
    };
}

/**
 * 在工作台里定位到目标章节（供 `runWriteStep` 使用）。
 *
 * 必须核验最终位置：工作台走「当前活动项目/章节」语义，定位失败时
 * 后续步骤会跑在旧章节上，比直接报错更危险。
 *
 * @param app - Obsidian 应用
 * @param plugin - 插件实例
 * @param target - 步骤目标
 * @returns 是否定位成功
 */
async function openTargetChapterInFullWriter(
    app: App,
    plugin: NovelWriterPlugin,
    target: StepTarget,
): Promise<boolean> {
    try {
        await plugin.openFullWriterView();
        const leaf = app.workspace.getLeavesOfType('novel-writer-full-writer')[0];
        const view = leaf?.view;
        if (!(view instanceof FullWriterView)) return false;
        await view.openChapterByPath(target.project, target.bodyPath);
        return true;
    } catch (e) {
        log.warn('[AgentPort] failed to locate chapter:', e);
        return false;
    }
}

/**
 * getAgentContext 函数。
 * @param app - Obsidian 应用实例
 * @param plugin - 插件实例
  * @returns AgentContext 实例
 */
export function getAgentContext(app: App, plugin: NovelWriterPlugin): AgentContext {
    return { projects: listProjectIds(app), activeProject: plugin.getActiveProject() };
}

void CoWritingView;

/**
 * 章节条目 → Agent 摘要（截断字段，控制 token）
 *
 * @param entry - 条目
  * @returns AgentChapterSummary 实例
 */
function toChapterSummary(entry: ChapterListEntry): AgentChapterSummary {
    return {
        chapter: entry.chapter,
        volume: entry.volume || '',
        title: (entry.title || '').slice(0, 40),
        status: entry.status || 'pending',
        hasBody: entry.hasBody,
        written: entry.written,
        size: entry.size,
    };
}

/**
 * Agent 文件端口可选配置。
 */
export interface AgentPortOptions {
    /**
     * spill 作用域解析器（S3-18）。
     *
     * 必须与 spill 写入方（`createVaultSpillSink` 的 scope）用同一个解析函数，
     * 否则会话写进 A 项目的 spill、端口却按 B 项目放行，模型读不回自己落盘的原文。
     */
    spillScope?: () => string;
}

/** 正文路径对应的写作身份（长篇/短篇/剧本三种布局） */
interface AgentBodyIdentity {
    chapterNum?: number;
    chapterName?: string;
    chapterLabel?: string;
    title?: string;
    volume?: string;
}

/**
 * 从正文路径解析 BodyWriter 需要的章节身份。
 * 统一走 shared/mode-content 的 `parseModeUnitPath`：
 * Agent 写入、正文判定、单元扫描共用同一套命名变体（空格/下划线分隔、第0节、带标题），
 * 避免「列表里有这一节、写却写不进去」。
 *
 * @param path - vault 相对路径
 * @returns 章节身份；无法识别返回 null
 */
function resolveAgentBodyIdentity(path: string): AgentBodyIdentity | null {
    const normalized = String(path || '').replace(/\\/g, '/');
    // 长篇/短篇/剧本的目录形态可区分模式，逐个尝试（顺序：长篇 → 短篇 → 剧本）
    const candidates: Array<{ mode: 'long' | 'short' | 'script'; label: string }> = [
        { mode: 'long', label: t('creationMode.unit.long') },
        { mode: 'short', label: t('creationMode.unit.short') },
        { mode: 'script', label: t('creationMode.unit.script') },
    ];
    for (const candidate of candidates) {
        const parsed = parseModeUnitPath(normalized, candidate.mode);
        if (!parsed) continue;
        if (candidate.mode === 'long') {
            const volume = normalized.match(/\/03-大纲与章节\/正文\/(第\d+卷)\//);
            return {
                chapterNum: parsed.number,
                chapterLabel: candidate.label,
                ...(volume ? { volume: volume[1] } : {}),
                ...(parsed.title ? { title: parsed.title } : {}),
            };
        }
        return {
            chapterNum: parsed.number,
            chapterLabel: candidate.label,
            ...(parsed.title ? { title: parsed.title } : {}),
        };
    }
    return null;
}

/**
 * 从模型输出里取出槽位 JSON。
 *
 * 模型常见两种形态：纯 JSON，或 ```json 围栏包裹。解析失败返回 null，
 * 由调用方回退到 chips 匹配（不是错误路径）。
 *
 * @param content - 模型输出
 * @returns 解析后的对象；无法解析时 null
 */
function parseSlotJson(content: string): Record<string, unknown> | null {
    let text = String(content || '').trim();
    if (!text) return null;
    const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) text = fence[1].trim();
    // 模型可能前后带说明文字：取第一个 { 到最后一个 }
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    try {
        const parsed: unknown = JSON.parse(text.slice(start, end + 1));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        return parsed as Record<string, unknown>;
    } catch { // silent-ok: 模型输出不是合法 JSON 时返回 null，由 conversation-engine 回退 chips 匹配
        return null;
    }
}

/**
 * createAgentPort 函数。
 * @param app - Obsidian 应用实例
 * @param plugin - 插件实例
 * @param options - 可选配置（spill 作用域 resolver）
 * @returns GuideAgentPort 实例
 */
export function createAgentPort(app: App, plugin: NovelWriterPlugin, options?: AgentPortOptions): GuideAgentPort {
    // 只允许访问当前项目自己的 spill 溢出目录；会话存档 `.sessions/agent/*.jsonl`
    // 与其它项目 spill 一律不可读写删移（安全审计 SEC-8）。
    //
    // S3-18（安全 r3）：spill 的**写入**（agent-spill-store 的 sink）用工作台的
    // `resolveActiveProject()`，而这里原本只用 `plugin.getActiveProject()`。
    // 用户在工作台内切换项目后两者会分叉：spill 写进 A 的目录，端口却只认 B，
    // 于是模型读不回自己落盘的原文，残留清理也会删错项目。统一走同一个 resolver。
    const sessionSpillPrefix = (): string => {
        const scoped = options?.spillScope?.();
        const project = (typeof scoped === 'string' ? scoped : '') || plugin.getActiveProject?.() || '';
        return `${spillFolderFor(project || 'default')}/`;
    };

    /**
     * 解析项目参数：完整路径 / 路径后缀 / 省略时回落当前项目。
     *
     * 未命中返回空串（绝不把原始字符串透传成路径，沿用 list_chapters 的安全口径）。
     *
     * @param project - 用户/模型给的项目名
     * @returns 规范化项目路径；无效返回空串
     */
    const resolveProjectArg = (project: string): string => {
        const explicit = String(project || '').trim();
        if (explicit) {
            return listProjectIds(app).find(p => p === explicit || p.endsWith(`/${explicit}`)) || '';
        }
        return plugin.getActiveProject?.() || '';
    };

    /**
     * 读取当前写作生成选项（设置字段的只读投影）。
     *
     * 三个字段都要经规整函数过一遍：data.json 可能被手改成非法值，
     * 直接透传会让 Agent 看到设置页看不到的值。
     *
     * @returns 规整后的选项
     */
    const readWriteOptions = (): AgentWriteOptions => {
        const settings = plugin.settings;
        return {
            continuationMode: normalizeContinuationMode(settings.continuationMode),
            contentFocus: normalizeContentFocus(settings.contentFocus),
            pacing: normalizePacing(settings.writingPace) ?? null,
        };
    };

    /** 打开短篇/剧本的单元写作页签（异步落位，失败时提示） */
    const openUnitTab = async (project: string, unitNumber: number): Promise<boolean> => {        try {
            await plugin.openFullWriterView();
            const leaf = app.workspace.getLeavesOfType('novel-writer-full-writer')[0];
            const view = leaf?.view;
            if (view instanceof FullWriterView) {
                await view.openUnitTab(project, unitNumber);
                return true;
            }
            return false;
        } catch (e) {
            log.warn('[AgentPort] 打开单元写作失败:', e);
            return false;
        }
    };

    return {
        createProject: async (params) => {
            const creationMeta: CreationModeMeta = {
                mode: 'long',
                shortCategory: '',
                scriptGenre: '',
                targetWords: CREATION_MODE_SPECS.long.targetWords.default,
                targetUnits: CREATION_MODE_SPECS.long.targetUnits.default,
                storyStructure: params.storySettings.structureId,
                storySettings: params.storySettings,
            };
            const result = await createLongNovelProject(app, plugin, {
                projectName: params.projectName,
                genre: params.genre,
                projectType: params.projectType,
                sourceWork: params.sourceWork,
                fanficSettingPath: undefined,
                creationMeta,
                // Agent 永远不覆盖已有项目：同名时返回失败，让模型换名或先问用户。
                // 旧实现恒返回 true，模型重试一次就会递归删除刚建好的项目（含已写正文）。
                confirmOverwrite: async () => false,
            });
            return {
                created: result.created,
                projectId: result.projectId,
                fileCount: result.fileCount,
                reason: result.reason,
            };
        },
        openWizard: async (project) => {
            try {
                const mode = await resolveProjectMode(app, project);
                if (mode !== 'long') {
                    // 初始化向导是长篇的 9 步流程；短篇/剧本的对应入口是创作流程页
                    await plugin.openCreationFlow(project);
                    new Notice(
                        `「${project}」是${getCreationModeLabel(mode)}项目，初始化向导仅适用于长篇；已为你打开创作流程。`,
                        6000,
                    );
                    return true;
                }
                await plugin.openFullWriterView();
                const leaf = app.workspace.getLeavesOfType('novel-writer-full-writer')[0];
                const view = leaf?.view;
                if (view instanceof FullWriterView) {
                    await view.openWizardForProjectById(project);
                    return true;
                }
                return false;
            } catch (e) {
                log.warn('[AgentPort] 打开向导失败:', e);
                return false;
            }
        },
        openFlow: async (project?: string) => {
            try {
                await plugin.openCreationFlow(project);
                return true;
            } catch (e) {
                log.warn('[AgentPort] 打开创作流程失败:', e);
                return false;
            }
        },
        // Free-text slot parsing for the creation wizard (GuideAgentPort.aiParse).
        // Before AR52 this port member was never implemented, so conversation-engine#tryAiParse
        // always bailed out and natural-language answers could only match chips by substring.
        aiParse: async (text: string, ctx: AgentContext, missing: string[]) => {
            const raw = String(text || '').trim();
            if (!raw || missing.length === 0) return null;
            if (!plugin.hasAiCredentials) return null;
            const systemPrompt = [
                'You are a slot extractor for a novel-writing setup wizard.',
                'Read the user text and fill ONLY the requested slots from it.',
                'Slots: ' + missing.join(', ') + '.',
                'Reply with a single JSON object mapping slot names to short string values.',
                'Omit any slot the text does not clearly provide. Never invent values. No prose, no code fence.',
            ].join('\n');
            const userPrompt = [
                'Requested slots: ' + missing.join(', '),
                'User text: ' + raw,
            ].join('\n');
            try {
                const result = await plugin.aiEngine.callAI(systemPrompt, userPrompt, undefined, 0.1, 400, { isWritingTask: false });
                if (result?.error) return null;
                const parsed = parseSlotJson(String(result?.content || ''));
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
                const wanted = new Set(missing);
                const out: Partial<AgentSlots> = {};
                for (const [key, value] of Object.entries(parsed)) {
                    if (!wanted.has(key)) continue;
                    if (typeof value !== 'string') continue;
                    const trimmed = value.trim();
                    if (!trimmed) continue;
                    (out as Record<string, string>)[key] = trimmed;
                }
                return Object.keys(out).length > 0 ? out : null;
            } catch (e) {
                // Let the engine fall back to chips/ordinal matching; never break the wizard.
                log.warn('[AgentPort] aiParse failed; falling back to chip matching:', e);
                return null;
            }
        },
        openStorySettings: (project) => {
            const mode = getProjectModeSync(project);
            if (mode === 'short') {
                new ModeDocumentModal(app, plugin, 'short', 'storyCore', project).open();
                return true;
            }
            if (mode === 'script') {
                new ModeDocumentModal(app, plugin, 'script', 'bible', project).open();
                return true;
            }
            new StorySettingsModal(app, plugin, project).open();
            return true;
        },
        openFullWriter: async (project?: string) => {
            try {
                await plugin.openFullWriterView();
                // 传了项目就定位到该项目（旧实现丢弃参数，打开的永远是当前活动项目）
                if (project) {
                    const leaf = app.workspace.getLeavesOfType('novel-writer-full-writer')[0];
                    const view = leaf?.view;
                    if (view instanceof FullWriterView) {
                        await view.openFirstUnwrittenChapter(project);
                    }
                }
                return true;
            } catch (e) {
                log.warn('[AgentPort] 打开工作台失败:', e);
                return false;
            }
        },
        openCoWriting: () => {
            try {
                const active = plugin.getActiveProject();
                const activeMode = getProjectModeSync(active);
                if (active && activeMode !== 'long') {
                    new Notice(
                        `句级协同写作只绑定长篇章节路径；当前是${getCreationModeLabel(activeMode)}项目，请用「创作流程」进入单元写作。`,
                        6000,
                    );
                    return false;
                }
                void plugin.openCoWritingFromActiveContext().catch(e => log.warn('[AgentPort] 打开协同写作失败:', e));
                return true;
            } catch (e) {
                log.warn('[AgentPort] 打开协同写作失败:', e);
                return false;
            }
        },
        createShortProject: async (params) => {
            const data: ShortPreResearch = {
                ...(createDefaultPreResearch('short', params.projectName) as ShortPreResearch),
                primaryCategory: params.preResearch.primaryCategory,
                targetWords: params.targetWords,
                targetSections: params.targetSections,
                premise: params.preResearch.premise,
                coreConflict: params.preResearch.coreConflict,
                emotionalPromise: params.preResearch.emotionalPromise,
                reversals: params.preResearch.reversals,
                endingPayoff: params.preResearch.endingPayoff,
                characterCore: params.preResearch.characterCore,
            };
            try {
                const factory = new DomainProjectFactory(app, plugin, app.vault.adapter);
                const projectId = await factory.create({
                    name: params.projectName,
                    mode: 'short',
                    genre: data.primaryCategory || '短篇',
                    description: data.premise,
                    targetWords: data.targetWords,
                    targetUnits: data.targetSections,
                    shortCategory: data.primaryCategory,
                    projectType: 'original',
                    onCreated: async (pid: string) => {
                        await writePreResearchFiles(app.vault.adapter, pid, data, app);
                        // 导航失败不能让「项目已创建」变成失败
                        await plugin.openCreationFlow(pid).catch(e => log.warn('[AgentPort] 打开创作流程失败:', e));
                    },
                });
                return { created: true, projectId, fileCount: 0 };
            } catch (e) {
                log.warn('[AgentPort] 创建短篇失败:', e);
                return { created: false, projectId: '', fileCount: 0, reason: e instanceof Error ? e.message : String(e) };
            }
        },
        createScriptProject: async (params) => {
            const data: ScriptPreResearch = {
                ...(createDefaultPreResearch('script', params.projectName) as ScriptPreResearch),
                genre: params.preResearch.scriptGenre,
                targetEpisodes: params.preResearch.targetEpisodes,
                logline: params.preResearch.logline,
                hook3s: params.preResearch.hook3s,
                coreConflict: params.preResearch.coreConflict,
                payoff: params.preResearch.payoff,
                paywallEpisode: params.preResearch.paywallEpisode,
                characters: params.preResearch.characters,
                scenes: params.preResearch.scenes,
            };
            try {
                const factory = new DomainProjectFactory(app, plugin, app.vault.adapter);
                const projectId = await factory.create({
                    name: params.projectName,
                    mode: 'script',
                    genre: data.genre,
                    description: data.logline,
                    targetWords: data.targetWords,
                    targetUnits: data.targetEpisodes,
                    scriptGenre: data.genre,
                    projectType: 'original',
                    onCreated: async (pid: string) => {
                        await writePreResearchFiles(app.vault.adapter, pid, data, app);
                        // 导航失败不能让「项目已创建」变成失败
                        await plugin.openCreationFlow(pid).catch(e => log.warn('[AgentPort] 打开创作流程失败:', e));
                    },
                });
                return { created: true, projectId, fileCount: 0 };
            } catch (e) {
                log.warn('[AgentPort] 创建剧本失败:', e);
                return { created: false, projectId: '', fileCount: 0, reason: e instanceof Error ? e.message : String(e) };
            }
        },
        openPreResearch: (mode, project) => {
            new PreResearchModal(app, plugin, mode, project ? { project } : {}).open();
            return true;
        },
        listChapters: async (project) => {
            try {
                return (await resolveProjectChapters(app, project)).map(toChapterSummary);
            } catch (e) {
                log.warn('[AgentPort] 读取章节失败:', e);
                // 读失败 ≠ 项目为空：返回空数组会被工具当成「还没有任何章节」，
                // 模型据此继续批量建章/生成。抛出让工具层返回明确的失败。
                throw new Error(`读取章节失败：${e instanceof Error ? e.message : String(e)}`);
            }
        },
        openChapter: (project, chapterName) => {
            const mode = getProjectModeSync(project);
            if (mode !== 'long') {
                const unitNumber = parseInt(chapterName.match(/第\s*(\d+)/)?.[1] || '0', 10);
                if (unitNumber > 0) {
                    void openUnitTab(project, unitNumber);
                    return true;
                }
                new Notice(`未找到「${chapterName}」对应的${modeUnitLabel(mode)}号`, 4000);
                return false;
            }
            const chapters = getChaptersForProject(app, project);
            const match = sortChaptersByNumber(chapters).find(entry => entry.chapter === chapterName)
                || chapters.find(entry => entry.chapter.includes(chapterName));
            if (match?.file instanceof TFile) {
                void app.workspace.getLeaf(false).openFile(match.file);
                if (!match.written) {
                    new Notice(`「${match.chapter}」目前只是骨架（未写正文），打开后可直接生成`, 5000);
                }
                return true;
            }
            new Notice(`未找到「${chapterName}」的正文文件`, 4000);
            return false;
        },
        getProjectStatus: async (project) => {
            try {
                const rawMeta = await readProjectMeta(app, project) || '';
                const meta = parseCreationModeMeta(rawMeta);
                const mode = meta.mode;
                const chapters = await resolveProjectChapters(app, project);
                const progress = summarizeChapterProgress(chapters.map(chapter => ({
                    chapter: chapter.chapter,
                    status: chapter.status,
                    hasBody: chapter.hasBody,
                    size: chapter.size,
                })), { unitLabel: modeUnitLabel(mode) });
                let flow: CreationFlowSnapshot | undefined;
                try {
                    // P2-4：刚算完的章节直接传给流程采集，避免内部再跑两次全库遍历
                    flow = (await collectCreationFlowState(app, project, {
                        mode,
                        longChapters: mode === 'long' ? chapters : undefined,
                    })).snapshot;
                } catch (e) {
                    // 阶段采集失败不影响基础进度：老项目/异常项目仍能看到章节统计
                    log.warn('[AgentPort] 采集创作阶段失败:', e);
                }
                const status: AgentProjectStatus = {
                    project,
                    mode,
                    structureId: meta.storySettings ? getStoryStructure(meta.storySettings.structureId).id : '',
                    totalChapters: progress.total,
                    plannedChapters: progress.plannedChapters,
                    writtenChapters: progress.written,
                    skeletonChapters: progress.skeletons,
                    byStatus: progress.byStatus,
                    latestWrittenChapter: progress.latestWrittenChapter,
                    nextChapterToWrite: progress.nextChapterToWrite,
                    flow,
                };
                return status;
            } catch (e) {
                log.warn('[AgentPort] 读取项目状态失败:', e);
                return null;
            }
        },
        confirmDangerousAction: async (request) => {
            // 吸收 dsh user-approval：Agent 请求批量生成/结算/导出等高成本命令时，
            // 由用户看到具体命令与原因后决定，而不是直接执行。
            try {
                return await OperationConfirmModal.confirm(app, {
                    title: request.title,
                    description: request.detail,
                    warning: /删除|delete/i.test(`${request.title} ${request.detail}`)
                        ? '该操作会永久删除文件/项目，且不可恢复'
                        : '该操作会在后台写入文件或消耗较多 API 额度',
                    confirmText: '允许执行',
                    cancelText: '拒绝',
                });
            } catch (e) { // silent-ok: 确认弹窗异常按「拒绝执行」处理，属安全兜底
                log.warn('[AgentPort] 危险命令确认弹窗失败:', e);
                return false;
            }
        },
        runCommand: async (commandId, targetProject) => {
            const ledger = getExecutionLedger();
            const project = String(targetProject || '').trim() || plugin.getActiveProject() || '';
            try {
                // 只走插件自己的注册表：plugin.executeCommand 在未命中时会回退到
                // Obsidian 命令系统，等于允许 Agent 执行任意第三方命令。
                if (!plugin.registry.has(commandId)) {
                    log.warn('[AgentPort] 命令未在插件注册表:', commandId);
                    ledger.recordFailed({
                        commandId, project, source: 'agent', label: 'Agent 派发',
                        failure: '命令未在插件注册表（可能 id 写错）',
                    });
                    return false;
                }
                // 可等待版本：长流程命令的真实完成点会自己登记结果，
                // 这里只捕获「派发即抛错」的情况。
                // S3-7：把 Agent 显式目标项目传给命令层，执行期间作为工作台上下文
                const ok = await plugin.executeCommandAsync(commandId, project || undefined);
                if (!ok) {
                    ledger.recordFailed({
                        commandId, project, source: 'agent', label: 'Agent 派发',
                        failure: '命令执行抛错，详见开发者控制台',
                    });
                }
                return ok;
            } catch (e) {
                log.warn('[AgentPort] 执行命令失败:', commandId, e);
                ledger.recordFailed({
                    commandId, project, source: 'agent', label: 'Agent 派发',
                    failure: e instanceof Error ? e.message : String(e),
                });
                new Notice(`执行命令 ${commandId} 失败`, 4000);
                return false;
            }
        },
        listCommands: () => {
            try {
                const commands = listObsidianCommands(app);
                return commands
                    // 只列 run_command 真正可执行的命令：两者都以 registry 为准，
                    // 避免「列表能看到、执行必失败」或反之。
                    .filter(cmd => plugin.registry.has(cmd.id))
                    .map(cmd => ({
                        id: cmd.id,
                        name: cmd.name.replace(/^小说工坊[·:]?\s*/, ''),
                        group: cmd.id.includes('chapter') || cmd.id.includes('write') || cmd.id.includes('batch')
                            ? '写作'
                            : cmd.id.includes('knowledge') || cmd.id.includes('fingerprint') || cmd.id.includes('entity')
                                ? '资料'
                                : '工具',
                    }));
            } catch (e) {
                log.warn('[AgentPort] 列出命令失败:', e);
                return [];
            }
        },
        readFile: async (path, options): Promise<AgentFileReadResult | null> => {
            // 吸收 dsh context/file-reference：模型按需读物，路径先过守卫。
            // `.sessions/` 是插件自己落的 spill 大结果，必须允许回读。
            const guard = sanitizeVaultPath(path, { allowHiddenPrefixes: [sessionSpillPrefix()] });
            if (!guard.ok) throw new Error(guard.reason);
            if (!isTextPath(guard.path)) {
                throw new Error(`只支持读取文本文件（md/txt/json/yaml 等）：${guard.path}`);
            }
            const file = app.vault.getAbstractFileByPath(guard.path);
            if (!(file instanceof TFile)) return null;
            if (file.stat.size > MAX_READ_FILE_BYTES) {
                throw new Error(`文件过大（${Math.round(file.stat.size / 1024)}KB）；请改用 search_vault 定位，或读大纲/摘要类文件`);
            }
            const raw = await app.vault.cachedRead(file);
            const window = extractLineWindow(raw, { offset: options?.offset, limit: options?.limit });
            return {
                path: guard.path,
                content: window.text,
                startLine: window.startLine,
                endLine: window.endLine,
                totalLines: window.totalLines,
                truncated: window.truncated,
                size: file.stat.size,
            };
        },
        getExecutionLedger: (limit): AgentCommandRunRecord[] => {
            try {
                return getExecutionLedger().getRecent(limit).map(record => ({
                    commandId: record.commandId,
                    label: record.label,
                    project: record.project,
                    source: record.source,
                    status: record.status,
                    startedAt: record.startedAt,
                    finishedAt: record.finishedAt,
                    detail: record.detail,
                    failure: record.failure,
                    settlement: record.settlement,
                }));
            } catch (e) {
                log.warn('[AgentPort] 读取执行登记表失败:', e);
                return [];
            }
        },
        // 写作生成选项（2026-12-03 第二批控件的 Agent 入口）。
        // 读写都走 shared/write-generation-options 的规整函数——设置页与 Agent 同一口径，
        // 避免两处各写一套校验（本仓反复出现的分裂模式）。
        getWriteOptions: (): AgentWriteOptions => readWriteOptions(),
        setWriteOptions: async (patch) => {
            const { updates, rejected } = normalizeWriteOptionsPatch(patch);
            const settings = plugin.settings;
            if (updates.continuationMode !== undefined) settings.continuationMode = updates.continuationMode;
            if (updates.contentFocus !== undefined) settings.contentFocus = updates.contentFocus;
            if ('writingPace' in updates) settings.writingPace = updates.writingPace;
            if (Object.keys(updates).length > 0) await plugin.saveSettings();
            return { options: readWriteOptions(), rejected };
        },
        // 文面体检（只读，纯本地规则）。与 ManuscriptPrecheckModal 共用同一个 service，
        // 不在这里重写「读章节」逻辑；章节枚举复用 resolveProjectChapters（与 list_chapters 同口径）。
        precheckManuscript: async (project: string): Promise<AgentPrecheckSummary | null> => {
            // 项目解析口径与 list_chapters 一致：先按完整路径/后缀匹配，
            // 未命中返回 null（绝不把原始字符串透传成路径）。
            const target = resolveProjectArg(project);
            if (!target) return null;
            const entries = await resolveProjectChapters(app, target);
            const sources = entries
                .filter((entry): entry is typeof entry & { file: TFile } => entry.file instanceof TFile)
                .map(entry => ({
                    name: [entry.chapter, entry.title].filter(Boolean).join(' ') || entry.file.basename,
                    file: entry.file,
                }));
            const report = await checkChapterSources(app, sources);
            const chaptersWithIssues = report.chapters.filter(chapter => chapter.issues.length > 0);
            const topIssues: AgentPrecheckSummary['topIssues'] = [];
            for (const chapter of chaptersWithIssues) {
                for (const issue of chapter.issues) {
                    topIssues.push({
                        chapter: chapter.name,
                        rule: issue.ruleId,
                        severity: issue.severity,
                        message: issue.snippet,
                        line: issue.line,
                    });
                    if (topIssues.length >= 20) break;
                }
                if (topIssues.length >= 20) break;
            }
            return {
                total: report.total,
                bySeverity: { ...report.bySeverity },
                byRule: { ...report.byRule },
                chaptersWithIssues: chaptersWithIssues.length,
                chaptersScanned: report.chapters.length,
                topIssues,
            };
        },
        // 批量建章（写文件，幂等）：复用 engine/batch-create-service，
        // 与 BatchCreateModal 同一实现；进度回调不传（Agent 场景静默）。
        batchCreateChapters: async (project) => {
            const target = resolveProjectArg(project);
            if (!target) return { ok: false, error: 'project-not-found' };
            // 全书规划从分卷大纲解析（与弹窗同一口径）
            const planRaw = await readMergedVolumeOutline(app, target).catch(() => '');
            if (!String(planRaw || '').trim()) {
                return { ok: false, error: 'no-volume-plan' };
            }
            const parsed = parseVolumePlan(planRaw);
            if (!parsed.volumes || parsed.volumes.length === 0) {
                return { ok: false, error: 'no-volume-plan' };
            }
            const templateService = plugin.engineRegistry.get(ENGINE_NAMES.TEMPLATE_SERVICE);
            const outcome = await batchCreateChapters(
                {
                    app,
                    template: templateService,
                    skeletons: CHAPTER_SKELETONS,
                },
                target,
                parsed.volumes,
            );
            return { ok: true, ...outcome };
        },
        // 实体生成（写数据）：复用 engine/entity-generate-service，
        // 与 Generate{Faction,Location,Item}Modal 同一引擎入口（generateXxxBatch + saveEntities）。
        generateEntities: async (project, kind, options) => {
            const target = resolveProjectArg(project);
            if (!target) return { ok: false, error: 'project-not-found' };
            const outcome = await generateEntitiesService(
                { app, aiEngine: plugin.aiEngine },
                target,
                kind,
                options ?? {},
            );
            return { ...outcome };
        },
        generateWorldview: async (project, options) => {
            const target = resolveProjectArg(project);
            if (!target) return { ok: false, error: 'project-not-found' };
            return generateWorldviewFile({ app, aiEngine: plugin.aiEngine }, target, options ?? {});
        },
        // 高级维护（sync 关系图 / assertions 断言索引）：复用 plugin 的公开方法，
        // 两者都支持 dryRun；返回摘要用 shared/maintenance-model 统一格式化。
        runMaintenance: async (project, action, dryRun) => {
            const target = resolveProjectArg(project);
            if (!target) return { ok: false, error: 'project-not-found' };
            try {
                const raw = action === 'sync'
                    ? await plugin.syncRelationGraph(target, dryRun)
                    : await plugin.rebuildAssertions(target, dryRun);
                return { ok: true, summary: summarizeMaintenanceResult(raw).join('\n') };
            } catch (error) {
                return { ok: false, error: error instanceof Error ? error.message : String(error) };
            }
        },
        // 跨卷状态快照（写文件，无 AI）：复用 engine/cross-volume-snapshot-service
        generateCrossVolumeSnapshot: async (project, volumeName) => {
            const target = resolveProjectArg(project);
            if (!target) return { ok: false, error: 'project-not-found' };
            return generateCrossVolumeSnapshotService({ app }, target, String(volumeName || '').trim());
        },
        // 恢复中断结算（复用 plugin.recoverInterruptedSettlement，支持 dryRun）
        recoverInterruptedSettlement: async (project, chapter, dryRun) => {
            const target = resolveProjectArg(project);
            if (!target) return { ok: false, error: 'project-not-found' };
            try {
                const result = await plugin.recoverInterruptedSettlement(target, chapter, dryRun);
                return {
                    ok: true,
                    rows: result.chapters.map(row => ({
                        chapterName: row.chapterName,
                        entries: row.entries,
                        reverted: row.reverted,
                        failed: row.failed,
                        cleaned: row.cleared,
                    })),
                };
            } catch (error) {
                return { ok: false, error: error instanceof Error ? error.message : String(error) };
            }
        },
        // 全书简介（只生成不落盘）：复用 engine/synopsis-service
        // 版本落盘由 UI 的 SynopsisStore 负责，Agent 拿到文本后可让用户决定采用哪版
        generateSynopsis: async (project, length) => {
            const target = resolveProjectArg(project);
            if (!target) return { ok: false, error: 'project-not-found' };
            const result = await generateSynopsisService(
                {
                    app,
                    aiEngine: plugin.aiEngine,
                    model: plugin.settings.proModel || plugin.settings.defaultModel || '',
                    maxOutput: plugin.settings.maxOutput || 4096,
                },
                target,
                length ?? 'standard',
            );
            return {
                ok: result.ok,
                variants: result.variants?.map(variant => ({
                    style: variant.style,
                    title: variant.title,
                    text: variant.text,
                    wordCount: variant.wordCount,
                })),
                error: result.error,
            };
        },
        // 元文件只读保护（仅桌面端）：复用 shared/desktop-shell::setPathReadOnly
        protectMetaFiles: async () => {
            if (Platform.isMobile) return { ok: false, error: 'mobile-not-supported' };
            const adapter = app.vault.adapter;
            if (!(adapter instanceof FileSystemAdapter)) return { ok: false, error: 'not-desktop-fs' };
            const yuanPath = `${adapter.getBasePath()}/${PJ_META_DIR}`;
            try {
                const result = await setPathReadOnly(yuanPath);
                if (!result.ok) {
                    return { ok: false, error: result.error || 'set-readonly-failed', manualHint: readOnlyManualHint() };
                }
                return { ok: true };
            } catch (error) {
                return {
                    ok: false,
                    error: error instanceof Error ? error.message : String(error),
                    manualHint: readOnlyManualHint(),
                };
            }
        },
        // 派生视图与数据迁移（复用 plugin 的公开方法，均支持 dryRun）
        rebuildUnitOutline: async (project, mode, dryRun) => {
            const target = resolveProjectArg(project);
            if (!target) return { ok: false, error: 'project-not-found' };
            try {
                const result = await plugin.generateUnitDerivedViews(target, mode, dryRun);
                // 单元读取/派生文件写入失败都在 failures 里：端口必须透传，否则上层只能看到 summary（AR36）。
                return { ok: result.failures.length === 0, summary: result.summary, failures: result.failures };
            } catch (error) {
                return { ok: false, error: error instanceof Error ? error.message : String(error) };
            }
        },
        migrateLedgerAndKnowledge: async (project, dryRun) => {
            const target = resolveProjectArg(project);
            if (!target) return { ok: false, error: 'project-not-found' };
            try {
                const ledger = await plugin.migrateLedger(target, dryRun);
                const knowledge = await plugin.migrateKnowledge(target, dryRun);
                // 服务在失败时已把明细收进 failures（整批事务回滚时 path 为「(事务)」）。
                // 端口必须原样透传：丢弃后 Agent 工具只能看到计划摘要，会把失败报成迁移完成（AR26）。
                const failures = [
                    ...ledger.failures.map(f => ({ part: 'ledger' as const, path: f.path, reason: f.reason })),
                    ...knowledge.failures.map(f => ({ part: 'knowledge' as const, path: f.path, reason: f.reason })),
                ];
                return {
                    ok: failures.length === 0,
                    ledgerSummary: ledger.summary,
                    knowledgeSummary: knowledge.summary,
                    ledgerCards: ledger.cards.length,
                    knowledgeCards: knowledge.cards.length,
                    failures,
                };
            } catch (error) {
                return { ok: false, error: error instanceof Error ? error.message : String(error) };
            }
        },
        // 笔记级迁移（scan 只读 / apply 写入）：复用 engine/note-migration-service，
        // 与 MIGRATE_* / COMPLETE_PROPERTIES 命令同一 scan/apply 实现。
        scanNoteMigration: async (project, kind) => {
            const target = resolveProjectArg(project);
            if (!target) return { kind, scanned: 0, changes: 0, samples: [], error: 'project-not-found' };
            try {
                return { ...scanNoteMigrationService({ app }, target, kind) };
            } catch (error) {
                return { kind, scanned: 0, changes: 0, samples: [], error: error instanceof Error ? error.message : String(error) };
            }
        },
        applyNoteMigration: async (project, kind) => {
            const target = resolveProjectArg(project);
            if (!target) return { ok: false, kind, written: 0, error: 'project-not-found' };
            return applyNoteMigrationService({ app }, target, kind);
        },
        generateProjectBases: async (project) => {
            const target = resolveProjectArg(project);
            if (!target) return { ok: false, error: 'project-not-found' };
            return generateProjectBasesService({ app }, target);
        },
        // 元文件备份（只读原文件，写备份副本）：复用 engine/meta-backup-service
        backupMetaFiles: async () => {
            return backupMetaFiles({ app });
        },
        // 清理旧会话（admin 级删除）：复用 plugin.pruneSessionsWithResult（不弹 Notice）
        pruneSessions: async () => {
            try {
                const results = await plugin.pruneSessionsWithResult(true);
                const byTarget = results
                    .filter(result => result.removed.length > 0)
                    .map(result => ({ label: result.label, removed: result.removed.length }));
                return {
                    ok: true,
                    total: byTarget.reduce((sum, item) => sum + item.removed, 0),
                    byTarget,
                };
            } catch (error) {
                return { ok: false, error: error instanceof Error ? error.message : String(error) };
            }
        },
        // 导入示例项目（幂等：已存在只补缺失文件）：复用 core/example-project-service。
        importExampleProject: async () => {
            try {
                const result = await importExampleProject(app);
                return { ok: true, project: result.project, created: result.created, repaired: result.repaired };
            } catch (error) {
                return { ok: false, error: error instanceof Error ? error.message : String(error) };
            }
        },
        // 项目重命名（admin 级）：复用 services/project-rename-service。
        renameProject: async (project, newName) => {
            const target = resolveProjectArg(project);
            if (!target) return { ok: false, error: 'project-not-found' };
            const name = String(newName || '').trim();
            if (!name) return { ok: false, error: 'missing-name' };
            try {
                const service = new ProjectRenameService(app);
                const result = await service.rename(target, name);
                return {
                    ok: result.success,
                    oldProject: result.oldProject,
                    newProject: result.newProject,
                    warnings: result.warnings,
                    stateComplete: result.stateComplete,
                };
            } catch (error) {
                return { ok: false, error: error instanceof Error ? error.message : String(error) };
            }
        },
        // 短篇/剧本专属文档（故事核/大纲/场景圣经/分镜）：复用 engine/mode-doc-service，
        // 与 ModeDocumentModal 同一生成入口（generateModeDocument）。
        generateModeDoc: async (project, mode, kind, options) => {
            const target = resolveProjectArg(project);
            if (!target) return { ok: false, error: 'project-not-found' };
            return generateModeDocService({ app, plugin }, target, mode, kind, options ?? {});
        },
        // 生成后校验（只读）：复用 plugin.runPostGenerationCheck，与 QualityLoopModal::runCheck 同一入口。
        checkChapter: async (project, chapter) => {
            const target = resolveProjectArg(project);
            if (!target) return { ok: false, error: 'project-not-found' };
            const chapterName = String(chapter || '').trim();
            if (!chapterName) return { ok: false, error: 'missing-chapter' };
            try {
                const report = await plugin.runPostGenerationCheck(target, chapterName);
                return {
                    ok: true,
                    passed: report.passed,
                    counts: { ...report.counts },
                    // 只回前 20 条，避免长报告把上下文撑爆
                    issues: report.items.slice(0, 20).map(item => ({
                        kind: item.kind,
                        severity: item.severity,
                        message: item.message,
                        suggestion: item.suggestion,
                    })),
                };
            } catch (error) {
                return { ok: false, error: error instanceof Error ? error.message : String(error) };
            }
        },
        // 蒸馏（写数据，幂等）：复用 engine/distill-run-service，与 RUN_DISTILL_BATCH 命令同源。
        scanDistill: async (project) => {
            const target = resolveProjectArg(project);
            if (!target) return null;
            const { summary, pending } = await scanDistill({ app, plugin }, target);
            return { ...summary, pending: pending.length };
        },
        runDistillBatch: async (project) => {
            const target = resolveProjectArg(project);
            if (!target) return { ok: false, error: 'project-not-found' };
            const { pending } = await scanDistill({ app, plugin }, target);
            if (pending.length === 0) {
                return { ok: true, pending: 0, saved: 0, failed: 0, cancelled: false, errors: [] };
            }
            const outcome = await runDistill({ app, plugin }, target, pending);
            return { ...outcome };
        },
        // 章节结算（写数据）：复用 engine/settlement-service，与 ChapterSettlementModal 同源。
        // 需确认的分支（已结算重跑 / 无报告转轻结算）按调用方选项**分别**授权：
        // already-settled 只认 allowRerun，light-settlement 只认 allowLight（见 allowSettlementConfirm）。
        // Agent 默认 fail-closed（false），由工具层显式传 allowRerun/allowLight。
        settleChapter: async (project, chapter, options) => {
            const target = resolveProjectArg(project);
            if (!target) return { ok: false, error: 'project-not-found' };
            const chapterName = String(chapter || '').trim();
            if (!chapterName) return { ok: false, error: 'missing-chapter' };
            const targetInfo = await resolveStepTarget(app, target, chapterName);
            if (!targetInfo) return { ok: false, error: 'chapter-not-found' };
            const engine = plugin.engineRegistry.get(ENGINE_NAMES.SETTLEMENT_ENGINE);
            try {
                const outcome = await runSettlement(
                    {
                        app,
                        engine,
                        confirm: async request => allowSettlementConfirm(request.kind, options),
                    },
                    {
                        project: target,
                        chapDir: targetInfo.stepDir,
                        chapName: targetInfo.chapter,
                        bodyPath: targetInfo.bodyPath,
                        volumeNumber: targetInfo.volumeNumber,
                        chapterNumber: targetInfo.chapterNumber,
                    },
                );
                return { ...outcome };
            } catch (error) {
                return { ok: false, error: error instanceof Error ? error.message : String(error) };
            }
        },
        // 定向修订（改正文）：直接复用 plugin.autoReviseChapter，
        // 校验/守卫/轮次上限/质量记录全部沿用既有实现，不在此重写。
        reviseChapter: async (project, chapter, options) => {
            const target = resolveProjectArg(project);
            if (!target) return { ok: false, error: 'project-not-found' };
            const chapterName = String(chapter || '').trim();
            if (!chapterName) return { ok: false, error: 'missing-chapter' };
            try {
                const outcome = await plugin.autoReviseChapter(target, chapterName, options ?? {});
                return {
                    ok: true,
                    passed: outcome.passed,
                    wrote: outcome.wrote,
                    rounds: outcome.rounds,
                    abortedReason: outcome.abortedReason,
                    pendingHuman: !outcome.passed,
                };
            } catch (error) {
                return { ok: false, error: error instanceof Error ? error.message : String(error) };
            }
        },
        // 单章连贯性审查（只读报告，不改正文）。        // 复用 ReviewAgent.reviewChapter；传 NOOP_NOTIFIER 让它静默（不弹 Notice/进度条）。
        reviewChapter: async (project: string, chapter: string): Promise<{ ok: boolean; path?: string; content?: string; error?: string }> => {
            const target = resolveProjectArg(project);
            if (!target) return { ok: false, error: 'project-not-found' };
            const chapterName = String(chapter || '').trim();
            if (!chapterName) return { ok: false, error: 'missing-chapter' };
            // 章节定位复用 resolveStepTarget（与步骤工具同口径），不在此自写路径正则（R-A5）
            const targetInfo = await resolveStepTarget(app, target, chapterName);
            if (!targetInfo) return { ok: false, error: 'chapter-not-found' };
            // 静默实例：工作台内不应弹出「正在收集上下文」等进度提示
            const silentAgent = new ReviewAgent(plugin, NOOP_NOTIFIER);
            await silentAgent.reviewChapter(target, targetInfo.bodyPath);
            // reviewChapter 返回 void，结果落盘在步骤目录；读回报告作为返回值
            const reportPath = pjStepFile(targetInfo.project, Number.parseInt(String(targetInfo.volume).match(/\d+/)?.[0] || '', 10), Number.parseInt(String(targetInfo.chapter).match(/\d+/)?.[0] || '', 10), CHAPTER_FILE_TYPES.continuityReview);
            const reportFile = app.vault.getAbstractFileByPath(reportPath);
            if (!(reportFile instanceof TFile)) {
                return { ok: false, error: 'report-missing', path: reportPath };
            }
            const content = await app.vault.cachedRead(reportFile);
            return { ok: true, path: reportPath, content };
        },
        // 不在工具里写文件——先让 Agent 看篇幅/空章，导出仍由用户或 run_command 触发。
        compileManuscript: async (project, options): Promise<AgentManuscriptCompileResult | null> => {
            const target = resolveProjectArg(project);
            if (!target) return null;
            const meta = await getProjectMeta(app, target).catch(() => ({
                creationMode: 'long' as CreationMode,
                // 兜底单位从 CREATION_MODE_SPECS 取，不在本文件新增中文字面量（UI 棘轮）
                unitLabel: CREATION_MODE_SPECS.long.unitLabel,
            }));
            const creationMode = meta.creationMode;
            const chapters = creationMode === 'long'
                ? await collectChapters(app, target)
                : await collectModeManuscript(app, target, creationMode);
            if (chapters.length === 0) return null;
            const compiled = compileManuscript(chapters, {
                format: options?.format ?? 'markdown',
                includeVolumeHeadings: options?.includeVolumeHeadings !== false,
                includeChapterTitles: options?.includeChapterTitles !== false,
                bookTitle: target.split('/').pop() || '',
                unitLabel: meta.unitLabel,
            });
            return {
                format: options?.format ?? 'markdown',
                chapterCount: compiled.chapterCount,
                volumeCount: compiled.volumeCount,
                wordCount: compiled.wordCount,
                emptyChapters: compiled.emptyChapters,
                contentChars: compiled.content.length,
            };
        },
        // 与 ProjectHealthModal 同一入口。
        // 项目体检（只读）：直接复用 services/project-health-service 的 analyzeProjectHealth，
        checkProjectHealth: async (project: string): Promise<AgentHealthSummary | null> => {
            const target = resolveProjectArg(project);
            if (!target) return null;
            const report = await analyzeProjectHealth(app, target);
            return {
                project: report.project,
                mode: report.mode,
                checkedBodies: report.checkedBodies,
                total: report.issues.length,
                byKind: { ...report.summary },
                topIssues: report.issues.slice(0, 20).map(issue => ({
                    kind: issue.kind,
                    severity: issue.severity,
                    path: issue.path,
                    label: issue.label,
                    detail: issue.detail,
                })),
            };
        },
        searchVault: async (query, options): Promise<AgentVaultSearchHit[]> => {
            const needle = String(query || '').trim().toLowerCase();
            if (!needle) return [];
            const limit = Math.max(1, Math.min(50, Math.round(options?.limit ?? SEARCH_DEFAULT_LIMIT)));
            const folderGuard = options?.folder ? sanitizeVaultPath(options.folder) : null;
            if (folderGuard && !folderGuard.ok) throw new Error(folderGuard.reason);
            const folder = folderGuard && folderGuard.ok ? folderGuard.path : '';
            const hits: AgentVaultSearchHit[] = [];
            let scanned = 0;
            for (const file of app.vault.getFiles()) {
                if (hits.length >= limit || scanned >= SEARCH_MAX_FILES) break;
                if (!isTextPath(file.path)) continue;
                if (file.path.split('/').some(segment => segment.startsWith('.'))) continue;
                if (folder && file.path !== folder && !file.path.startsWith(`${folder}/`)) continue;
                if (file.stat.size > SEARCH_MAX_FILE_BYTES) continue;
                scanned++;
                let content: string;
                try {
                    content = await app.vault.cachedRead(file);
                } catch {
                    continue;
                }
                if (!content.toLowerCase().includes(needle)) continue;
                const lines = content.split(/\r?\n/);
                for (let i = 0; i < lines.length && hits.length < limit; i++) {
                    if (!lines[i].toLowerCase().includes(needle)) continue;
                    hits.push({ path: file.path, line: i + 1, text: summarizeHitLine(lines[i]) });
                }
            }
            return hits;
        },
        listProjects: () => listProjectIds(app),
        writeFile: async (path, content, options) => {
            const guard = sanitizeVaultPath(path, { allowHiddenPrefixes: [sessionSpillPrefix()] });
            if (!guard.ok) throw new Error(guard.reason);
            if (!isTextPath(guard.path)) {
                throw new Error(`只支持写入文本文件（md/txt/json/yaml 等）：${guard.path}`);
            }
            if (new TextEncoder().encode(content).length > MAX_WRITE_FILE_BYTES) {
                throw new Error(`单次写入超过 ${Math.round(MAX_WRITE_FILE_BYTES / 1024)}KB，请拆分或改用命令生成`);
            }
            // 所有正文（长篇/短篇/剧本）必须走 BodyWriter：保留 frontmatter、标题、格式契约，
            // 并在覆盖已有正文前生成版本备份；不能只限制长篇路径。
            if (isChapterBodyPath(guard.path)) {
                if (options?.append) throw new Error('正文不支持追加写入；请整篇提交或使用写作命令');
                const identity = resolveAgentBodyIdentity(guard.path);
                if (!identity) throw new Error(resolveUiMessage(uiMessage('engineMsg.agent.bodyPathUnrecognized', 'Unrecognized chapter body path', { path: guard.path })));
                await new BodyWriter({ app }).write({
                    path: guard.path,
                    raw: content,
                    ...identity,
                    project: projectIdFromPath(guard.path),
                    minWords: bodyMinWordsForWrite(plugin.settings.defaultWordCount, plugin.settings.bodyFreeWriteMode === true),
                    writingMode: 'manual',
                });
                return { path: guard.path, created: false, bytes: new TextEncoder().encode(content).length };
            }
            const existed = await app.vault.adapter.exists(guard.path);
            // S2-8：端口层兜底——新文件只能落在当前项目或本会话 spill；
            // 即使上层审批被提示注入绕过，也不能在库根/其它项目新建文件。
            if (!existed && !guard.path.startsWith(sessionSpillPrefix())) {
                const activeProject = plugin.getActiveProject?.() || '';
                if (!activeProject || !(guard.path === activeProject || guard.path.startsWith(`${activeProject}/`))) {
                    throw new Error('新文件只能写入当前项目目录；跨项目/库根新建请手动操作');
                }
            }
            let next = content;
            // D3-14（维度② r3）：追加是读—改—写，必须与结算/分析/自动保存共用路径锁；
            // S3-6（安全 r3）：锁内重查存在性——审批探测与写入之间若出现新文件，
            // 旧实现按「新文件」自动放行并覆盖，这里直接要求重新确认。
            await withWriteLock(guard.path, async () => {
                const existsNow = await app.vault.adapter.exists(guard.path);
                if (!existed && existsNow) {
                    throw new Error('文件在审批后出现，请重新确认是否覆盖');
                }
                if (options?.append && existsNow) {
                    next = `${await app.vault.adapter.read(guard.path)}${content}`;
                }
                await writeVaultText(app, guard.path, next);
            });
            return { path: guard.path, created: !existed, bytes: new TextEncoder().encode(next).length };
        },
        deleteFile: async (path, options) => {
            const guard = sanitizeVaultPath(path, { allowHiddenPrefixes: [sessionSpillPrefix()] });
            if (!guard.ok) throw new Error(guard.reason);
            const file = app.vault.getAbstractFileByPath(guard.path);
            if (file instanceof TFile) {
                if (options?.permanent) await hardDeleteVaultPath(app, file.path);
                else await trashVaultEntry(app, file);
                return { path: guard.path, deleted: true, trashed: !options?.permanent };
            }
            if (await app.vault.adapter.exists(guard.path)) {
                // 非索引文件无法进回收站；默认不删除，必须显式 permanent=true。
                if (options?.permanent !== true) {
                    throw new Error('该文件未进入 vault 索引，无法移入回收站；如确认永久删除请设置 permanent=true');
                }
                await app.vault.adapter.remove(guard.path);
                return { path: guard.path, deleted: true, trashed: false };
            }
            return { path: guard.path, deleted: false, trashed: false };
        },
        moveFile: async (from, to) => {
            const source = sanitizeVaultPath(from, { allowHiddenPrefixes: [sessionSpillPrefix()] });
            const target = sanitizeVaultPath(to, { allowHiddenPrefixes: [sessionSpillPrefix()] });
            if (!source.ok) throw new Error(source.reason);
            if (!target.ok) throw new Error(target.reason);
            // S3-17（安全 r3）：源与目标必须落在同一项目作用域。此前只做写级路径净化，
            // allow 模式下可把一个项目的身份文件（作品信息/模板/总控）搬到另一个项目，
            // 导致原项目「凭空消失」且目标项目被污染。spill 树内的移动不受此限。
            const sourceProject = projectIdFromPath(source.path);
            const targetProject = projectIdFromPath(target.path);
            if (sourceProject !== targetProject) {
                throw new Error(
                    `move_file 不允许跨项目移动：「${source.path}」属于「${sourceProject || '库根'}」，`
                    + `目标是「${targetProject || '库根'}」。跨项目整理请手动操作`,
                );
            }
            // Same-path is a no-op; renaming onto itself would delete the file on some adapters.
            if (source.path === target.path) return { from: source.path, to: target.path };
            // Source must be a file: reject folders first so the error names the real problem.
            const file = app.vault.getAbstractFileByPath(source.path);
            if (file instanceof TFolder) {
                throw new Error('move_file 只支持文件，不支持目录；整理目录请用命令或手动操作');
            }
            // Never overwrite an existing target: renameFile replaces it, silently destroying the
            // user's file (AR53 #70). Classify via the vault index first; only fall back to
            // adapter.exists for files outside the index (spill/.sessions), where a plain path
            // match can only mean "a file already lives there".
            const indexed = app.vault.getAbstractFileByPath(target.path);
            if (indexed instanceof TFolder) {
                throw new Error(`Target path is an existing folder; cannot move a file onto it: ${target.path}`);
            }
            if (indexed instanceof TFile) {
                throw new Error(`Target file already exists; refusing to overwrite: ${target.path}. Rename it or pick another target`);
            }
            if (await app.vault.adapter.exists(target.path)) {
                throw new Error(`Target file already exists; refusing to overwrite: ${target.path}. Rename it or pick another target`);
            }
            if (file instanceof TFile) {
                await app.fileManager.renameFile(file, target.path);
            } else if (await app.vault.adapter.exists(source.path)) {
                const parent = target.path.substring(0, target.path.lastIndexOf('/'));
                if (parent) await app.vault.adapter.mkdir(parent);
                await app.vault.adapter.rename(source.path, target.path);
            } else {
                throw new Error(`文件不存在：${source.path}`);
            }
            return { from: source.path, to: target.path };
        },

        patchFile: async (path, oldText, newText) => {
            const guard = sanitizeVaultPath(path);
            if (!guard.ok) return { changed: false, error: guard.reason };
            const file = app.vault.getAbstractFileByPath(guard.path);
            if (!(file instanceof TFile)) return { changed: false, error: '文件不存在' };
            const current = await app.vault.read(file);
            const result = applyTextPatch(current, oldText, newText);
            if (!result.changed) return { changed: false, error: result.error };
            await writeVaultText(app, guard.path, result.content);
            return { changed: true };
        },

        readChapter: async (project, chapterName) => {
            // project 可省略：回退当前项目，否则空 project 会扫出空章节列表，
            // 工具只能报「找不到该章节」，模型被迫改用无备份的 patch_file。
            const targetProject = String(project || '').trim() || plugin.getActiveProject() || '';
            if (!targetProject) return null;
            const chapters = await resolveProjectChapters(app, targetProject);
            const target = chapters.find(entry => entry.chapter === chapterName || entry.title === chapterName);
            if (!target?.file) return null;
            return { path: target.file.path, content: await app.vault.read(target.file) };
        },

        writeChapter: async (project, chapterName, content) => {
            const targetProject = String(project || '').trim() || plugin.getActiveProject() || '';
            if (!targetProject) return { path: '', ok: false, error: '未指定项目' };
            const chapters = await resolveProjectChapters(app, targetProject);
            const target = chapters.find(entry => entry.chapter === chapterName || entry.title === chapterName);
            if (!target?.file) return { path: '', ok: false, error: '找不到该章节' };
            // 必须走 BodyWriter：旧实现直接 writeVaultText，覆盖前没有版本备份，
            // 且绕过 frontmatter 保留/标题契约；确认框不能替代可回滚性。
            const identity = resolveAgentBodyIdentity(target.file.path) ?? {
                chapterNum: parseInt(String(target.chapter || '').match(/\d+/)?.[0] || '', 10) || undefined,
                chapterName: target.chapter,
                ...(target.title ? { title: target.title } : {}),
                ...(target.volume ? { volume: target.volume } : {}),
            };
            await new BodyWriter({ app }).write({
                path: target.file.path,
                raw: content,
                ...identity,
                project: projectIdFromPath(target.file.path) || targetProject,
                minWords: bodyMinWordsForWrite(plugin.settings.defaultWordCount, plugin.settings.bodyFreeWriteMode === true),
                writingMode: 'manual',
            });
            return { path: target.file.path, ok: true };
        },

        memorySearch: async (project, query, limit = 20) => {
            const service = new MemoryGraphService(app, new ProjectIndexService(app), new FileTxService(app));
            const { cards } = await service.load(project);
            const needle = String(query || '').trim().toLowerCase();
            const matched = needle
                ? cards.filter(card => `${card.name} ${card.summary}`.toLowerCase().includes(needle))
                : cards;
            return matched.slice(0, Math.max(1, limit)).map(card => ({
                path: card.path,
                name: card.name,
                type: card.type,
                summary: card.summary,
            }));
        },

        memoryPatch: async (path, oldText, newText) => {
            const service = new MemoryGraphService(app, new ProjectIndexService(app), new FileTxService(app));
            return service.patchCard(path, { oldText, newText });
        },

        openView: async (viewId, project) => {
            const active = project || plugin.getActiveProject() || '';
            switch (String(viewId || '').trim()) {
                case 'planning': await plugin.openPlanningCanvas(); return true;
                case 'memory': await plugin.openMemoryGraph(); return true;
                case 'wizard': await plugin.openFullWriterView(); return true;
                case 'flow': await plugin.openCreationFlow(active); return true;
                case 'full-writer': await plugin.openFullWriterHome(); return true;
                case 'story-settings': await plugin.openCreationFlow(active); return true;
                case 'pre-research': await plugin.openCreationFlow(active); return true;
                case 'co-writing': await plugin.openCoWritingFromActiveContext(); return true;
                default: return false;
            }
        },

        // ─── 写作步骤级操作（2026-12-02）───
        listWriteSteps: async (project, chapter) => {
            const ctx = await resolveStepTarget(app, project, chapter);
            if (!ctx) return null;
            const done = new Set<string>();
            const folder = app.vault.getAbstractFileByPath(ctx.stepDir);
            if (folder instanceof TFolder) {
                for (const child of folder.children) {
                    if (child instanceof TFile && child.extension === 'md') {
                        const key = child.basename.replace(/\.md$/, '');
                        if (key) done.add(key);
                    }
                }
            }
            return ALL_FULL_STEPS.map(step => ({
                index: step.index,
                key: step.key,
                label: step.label,
                required: step.required,
                done: step.index === 0 || step.index === 10
                    ? true
                    : step.key !== '' && done.has(step.key),
            }));
        },

        readWriteStep: async (project, chapter, stepKey) => {
            const ctx = await resolveStepTarget(app, project, chapter);
            if (!ctx) return null;
            const key = String(stepKey || '').trim();
            if (!key) return null;
            const path = `${ctx.stepDir}/${key}.md`;
            const file = app.vault.getAbstractFileByPath(path);
            if (!(file instanceof TFile)) return null;
            return { path, content: await app.vault.read(file) };
        },

        runWriteStep: async (project, chapter, stepKey) => {
            const ctx = await resolveStepTarget(app, project, chapter);
            if (!ctx) return { ok: false, error: 'chapter-not-found' };
            // 步骤要跑在正确章节上：先定位到目标章节，避免作用在界面当前的旧章节
            const opened = await openTargetChapterInFullWriter(app, plugin, ctx);
            if (!opened) return { ok: false, error: 'open-failed' };
            const leaf = app.workspace.getLeavesOfType('novel-writer-full-writer')[0];
            const view = leaf?.view;
            if (!(view instanceof FullWriterView)) return { ok: false, error: 'view-not-ready' };
            const target = view.getAgentTarget();
            if (target.chapterName !== ctx.chapter) {
                return { ok: false, error: 'target-mismatch' };
            }
            const result = await view.runStepForAgent(String(stepKey || '').trim());
            if (!result.ok) return result;
            const path = `${ctx.stepDir}/${String(stepKey).trim()}.md`;
            return { ok: true, saved: Boolean(app.vault.getAbstractFileByPath(path)) };
        },

        writeWriteStep: async (project, chapter, stepKey, content) => {
            const ctx = await resolveStepTarget(app, project, chapter);
            if (!ctx) return { ok: false, error: 'chapter-not-found' };
            const key = String(stepKey || '').trim();
            if (!key) return { ok: false, error: 'missing-step-key' };
            // 只允许写「已知步骤 key」，避免 Agent 把任意文件写进步骤目录
            if (!ALL_FULL_STEPS.some(step => step.key === key)) {
                return { ok: false, error: 'unknown-step-key' };
            }
            const path = `${ctx.stepDir}/${key}.md`;
            try {
                await writeVaultText(app, path, String(content ?? ''));
                return { ok: true, path };
            } catch (e) {
                return { ok: false, error: String((e as { message?: string })?.message || e) };
            }
        },

        deleteProject: async (project) => {
            const guard = sanitizeVaultPath(project);
            if (!guard.ok) return { project, deleted: false, reason: guard.reason };
            const target = guard.path;
            const known = listProjectIds(app).includes(target);
            // ghost 只允许「模式库根/项目名」恰好两段；更深层目录可能是章节目录/正文，
            // 不能被 delete_project 递归误删（安全审计 SEC-9）。
            const segments = target.split('/');
            const underLibrary = segments.length === 2
                && MODE_LIBRARY_ROOT_LIST.includes(segments[0]);
            if (!known && !underLibrary) {
                return { project: target, deleted: false, reason: '不是可识别的项目目录' };
            }
            if (!known) {
                // D3-19（安全 r3）：ghost 分支必须证明「这确实是一个项目目录」。
                // 旧实现只要「库/目录」两段就递归删除，提示注入可清掉 长篇小说/素材 等任意目录。
                const adapter = app.vault.adapter;
                const hasMarker = (await Promise.all(
                    PROJECT_IDENTITY_MARKERS.map(marker => adapter.exists(`${target}/${marker}`)),
                )).some(Boolean);
                if (!hasMarker) {
                    return { project: target, deleted: false, reason: '目录缺少项目身份标志，拒绝递归删除' };
                }
            }
            const report = await new ProjectScopedStateService(app, plugin.getProjectScopedStateDeps()).delete(target);
            return {
                project: target,
                deleted: true,
                ...(report.warnings.length > 0 ? { warnings: report.warnings } : {}),
            };
        },
    };
}

/** 可被 read_file/search_vault 处理的文本扩展名（二进制一律拒绝） */
const TEXT_EXTENSIONS = new Set(['md', 'markdown', 'txt', 'json', 'jsonl', 'yaml', 'yml', 'base', 'csv', 'tsv', 'tex', 'html']);

function isTextPath(path: string): boolean {
    const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
    return TEXT_EXTENSIONS.has(ext);
}

/** 单文件读取上限：超过就要求改用检索（避免一次把整本书塞进上下文） */
const MAX_READ_FILE_BYTES = 512 * 1024;
const MAX_WRITE_FILE_BYTES = 1024 * 1024;
const SEARCH_MAX_FILE_BYTES = 512 * 1024;
const SEARCH_MAX_FILES = 3000;
const SEARCH_DEFAULT_LIMIT = 20;
