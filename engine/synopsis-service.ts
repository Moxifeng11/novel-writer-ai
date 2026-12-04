/**
 * synopsis-service.ts — 全书简介生成的无头入口（2026-12-03）
 *
 * ## 来源
 *
 * 原实现是 `ui/volume-intro-modal.ts` 的私有方法群：
 * `buildContext` + `readCharacterExcerpt` + `readOpenPromises` + `readVolumes` +
 * `buildFullSummary`，中间夹杂 UI 状态、草稿防抖与版本管理。
 *
 * ## 本服务的边界
 *
 * - 只做「收集上下文 → 构建提示词 → 调 AI → 返回四版简介」；
 * - **不写文件**：版本落盘由 `SynopsisStore` 负责（UI 侧），Agent 拿到文本后可
 *   用 write_file 或让用户决定采用哪一版；
 * - 上下文收集改用**目录局部遍历**（`listFolderFiles`），不重复原实现的
 *   `vault.getFiles()` 全库扫描（`check:hotpaths` 会拦）。
 */
import type { App } from 'obsidian';
import type { AIEngine } from '@/engine/ai-engine';
import { TFile } from 'obsidian';
import {
    buildSynopsisPrompts,
    parseSynopsisVariants,
    type SynopsisContext,
    type SynopsisLength,
    type SynopsisVariant,
} from '@/shared/synopsis-spec';
import {
    pjWorldview,
    pjPromiseLedger,
    pjVolumeOutlineDir,
    isVolumeOutlineFileName,
} from '@/shared/paths';
import { entityDir } from '@/shared/entity-reader';
import { listFolderFiles } from '@/shared/vault-tree';
import { parsePromiseLedger } from '@/engine/promise-ledger';
import { formatOpenPromisesForPrompt } from '@/engine/promise-ledger';
import { parseVolumeSummary, formatVolumePromptSummary } from '@/shared/volume-summary';
import type { ThinkingMode } from '@/shared/task-model';
import { readProjectMeta } from '@/shared/paths';
import { createLogger } from '@/shared/logger';

const log = createLogger('SynopsisService');

/** 生成结果 */
export interface SynopsisOutcome {
    ok: boolean;
    /** 四版简介（按风格） */
    variants?: SynopsisVariant[];
    /** 本次使用的风格数量（固定 4） */
    count?: number;
    error?: string;
}

/** 依赖 */
export interface SynopsisDeps {
    app: App;
    aiEngine: AIEngine;
    /** 兜底模型（未传 taskModel 时使用） */
    model: string;
    maxOutput?: number;
    /**
     * 任务级模型配置（可选）。
     *
     * 弹窗用 `resolveTaskModelConfig(settings, 'quality', ...)` 做任务路由，
     * 传入本字段即可保持与弹窗完全一致的模型/endpoint/thinking 行为；
     * Agent 侧不传则用 `model` 兜底。
     */
    taskModel?: {
        model: string;
        endpoint?: string;
        apiKey?: string;
        sourceType?: string;
        maxOutput?: number;
        thinkingMode?: string;
        thinkingBudget?: number;
    };
}

/**
 * 收集简介所需的项目上下文。
 *
 * @param app - Obsidian 应用
 * @param project - 项目路径
 * @returns 提示词上下文
 */
async function buildContext(app: App, project: string): Promise<SynopsisContext> {
    const meta = await readProjectMeta(app, project) || '';
    const genre = meta.match(/##\s*题材\s*\n\s*(.+)/)?.[1]?.trim() || '';
    const description = meta.match(/##\s*描述\s*\n([\s\S]*?)(?=\n## |$)/)?.[1]?.trim() || '';

    const worldview = await readFileCapped(app, pjWorldview(project), 2000);

    // 角色名册：只在 characters 目录内列举（不扫全库）。
    // 显式按路径排序后再取前 3 —— 原 Modal 用 vault.getFiles() 的全局顺序，
    // 那个顺序不稳定（受其它笔记增删影响），同一项目两次生成可能喂入不同人物。
    // 排序后「前 3 个」可预测，是本次改造顺带的改进（不影响提示词结构）。
    const characterParts: string[] = [];
    const charDir = entityDir(project, 'characters');
    const charFiles = listFolderFiles<TFile>(app.vault, charDir, { recursive: false })
        .filter(file => file.extension === 'md')
        .sort((a, b) => a.path.localeCompare(b.path, 'zh-Hans-CN'))
        .slice(0, 3);
    for (const file of charFiles) {
        try {
            const content = await app.vault.read(file);
            const name = content.match(/^姓名:\s*(.+)$/m)?.[1]?.trim() || file.basename;
            const motivation = content.match(/核心动机[：:]\s*(.+)/)?.[1]?.trim() || '';
            characterParts.push(`- ${name}${motivation ? `：${motivation}` : ''}`);
        } catch (error) { // silent-ok: 单个人物读取失败不影响简介生成
            log.warn('[SynopsisService] read character failed:', file.path, error);
        }
    }

    let promises = '';
    const promiseFile = app.vault.getAbstractFileByPath(pjPromiseLedger(project));
    if (promiseFile instanceof TFile) {
        try {
            const items = parsePromiseLedger(await app.vault.read(promiseFile));
            promises = formatOpenPromisesForPrompt(items, 999, 6);
        } catch (error) { // silent-ok: 承诺账本可选，读不到就不注入
            log.warn('[SynopsisService] read promises failed:', error);
        }
    }

    // 分卷大纲：只在卷大纲目录内列举
    const volumeDir = pjVolumeOutlineDir(project);
    const volumeFiles = listFolderFiles<TFile>(app.vault, volumeDir, { recursive: false })
        .filter(file => isVolumeOutlineFileName(file.name))
        .sort((a, b) => a.path.localeCompare(b.path, 'zh-Hans-CN'));
    const volumeTexts: string[] = [];
    for (const file of volumeFiles) {
        try {
            volumeTexts.push(await app.vault.read(file));
        } catch (error) { // silent-ok: 单卷大纲读取失败不影响整体摘要
            log.warn('[SynopsisService] read volume outline failed:', file.path, error);
        }
    }
    const { bookSummary, volumes } = parseVolumeSummary(volumeTexts.join('\n\n'));

    return {
        project,
        genre,
        description,
        worldviewExcerpt: worldview,
        protagonist: characterParts.join('\n'),
        volumeSummary: formatVolumePromptSummary(volumes, { bookSummary, maxChars: 6000 }),
        openPromises: promises,
    };
}

/**
 * 读取文件并截断。
 *
 * @param app - Obsidian 应用
 * @param path - 文件路径
 * @param maxChars - 最大字符数
 * @returns 内容；不存在或读取失败返回空串
 */
async function readFileCapped(app: App, path: string, maxChars: number): Promise<string> {
    const file = app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return '';
    try {
        return (await app.vault.read(file)).slice(0, maxChars);
    } catch (error) { // silent-ok: 世界观是可选上下文，读不到就不注入
        log.warn('[SynopsisService] read file failed:', path, error);
        return '';
    }
}

/**
 * 生成四版全书简介（不写文件）。
 *
 * @param deps - 依赖
 * @param project - 项目路径
 * @param length - 篇幅档位
 * @returns 四版简介
 * @example
 * ```ts
 * const out = await generateSynopsis(deps, '长篇小说/某书', 'standard');
 * out.variants?.length; // 4（悬疑/冲突/情绪/概括）
 * ```
 */
export async function generateSynopsis(
    deps: SynopsisDeps,
    project: string,
    length: SynopsisLength = 'standard',
): Promise<SynopsisOutcome> {
    try {
        const ctx = await buildContext(deps.app, project);
        const prompts = buildSynopsisPrompts(ctx, length);
        // 有任务级配置就完全按它走（与弹窗一致）；否则用 model 兜底
        const task = deps.taskModel;
        const callOptions = task ? {
            endpoint: task.endpoint,
            apiKey: task.apiKey,
            disableFallback: task.sourceType === 'local',
            thinkingMode: task.thinkingMode as ThinkingMode | undefined,
            thinkingBudget: task.thinkingBudget,
        } : undefined;
        const response = await deps.aiEngine.callAI(
            prompts.system,
            prompts.user,
            task?.model ?? (deps.model || undefined),
            0.9,
            Math.min(4096, task?.maxOutput ?? deps.maxOutput ?? 4096),
            callOptions,
        );
        if (response.error) return { ok: false, error: response.error };
        const content = String(response.content || '').trim();
        if (!content) return { ok: false, error: 'empty-result' };
        const variants = parseSynopsisVariants(content);
        if (variants.length === 0) {
            return { ok: false, error: 'parse-failed', };
        }
        return { ok: true, variants, count: variants.length };
    } catch (error) {
        log.warn('[SynopsisService] generate failed:', error);
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
}
