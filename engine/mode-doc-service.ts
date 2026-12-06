/**
 * mode-doc-service.ts — 短篇/剧本专属文档的无头入口（2026-12-03）
 *
 * ## 覆盖的命令
 *
 * - `SHORT_STORY_CORE` 短篇故事核
 * - `SHORT_OUTLINE` 短篇分节大纲
 * - `SCRIPT_SCENE_BIBLE` 剧本场景圣经
 * - `SCRIPT_OUTLINE` 剧本分集大纲
 * - `SCRIPT_STORYBOARD` 剧本分镜表
 *
 * ## 为什么抽出来
 *
 * 这 5 条命令都走同一个 `ui/command-ui-executor.ts` 共享 case 体，最终落到
 * `ModeDocumentModal`。生成能力本身已在 `engine/mode-document-writer.ts`
 * （`generateModeDocument`），缺的只是「无界面调用 + 落盘」这一段。
 *
 * ## 边界
 *
 * - 只做「生成 → 写盘」，不碰弹窗的脏数据守卫与预览；
 * - 已有内容时默认**追加/替换整份**由调用方决定（本服务提供 overwrite 开关）；
 * - 模式校验：短篇文档只对 short 项目、剧本文档只对 script 项目，防止写错目录。
 */
import type { App } from 'obsidian';
import { generateModeDocument, type ModeDocumentKind } from '@/engine/mode-document-writer';
import { modeDocPath, modeDocStarter } from '@/shared/mode-content';
import { writeVaultText } from '@/shared/file-system-port';
import { resolveProjectMode } from '@/shared/project-mode';
import { ENGINE_NAMES } from '@/shared/engine-names';
import { StyleFingerprintLibrary } from '@/engine/style-fingerprint-library';
import type { CreationMode } from '@/shared/creation-mode';
import { createLogger } from '@/shared/logger';
import { resolveTaskModel } from '@/shared/task-model';
import type NovelWriterPlugin from '@/main';

const log = createLogger('ModeDocService');

/**
 * 模式文档（故事核 / 分节大纲 / 场景圣经 / 剧本大纲 / 分镜）的输出预算上限。
 *
 * 这类文档是结构化短文本（几百到两千字），正常 2-4k token 足够。
 * 旧实现直接沿用 `settings.maxOutput`（用户可配到 131072），慢模型在巨大输出预算下
 * 单次请求会拖到 300 秒超时——真实事故：短篇故事核点「生成」等 5 分钟只等到超时。
 */
const MODE_DOC_MAX_OUTPUT_TOKENS = 8192;

/**
 * 错误码：AI 引擎尚未完成懒加载注册（插件刚启用/重载时的瞬时状态）。
 *
 * 引擎层不写界面文案，由 UI 用 `t('modeDoc.engineNotReady')` 翻译。
 */
export const MODE_DOC_ERROR_ENGINE_NOT_READY = 'engine-not-ready';

/**
 * 取 AI 引擎，失败时抛出可识别的错误。
 *
 * `plugin.aiEngine` 是 registry getter，插件刚启用/重载、引擎尚未注册时会抛
 * 「引擎 "aiEngine" 未注册」；把取值收口到一处，调用方才能把它转成可操作提示。
 *
 * @param plugin - 插件实例
 * @returns AI 引擎
 */
function getAiEngine(plugin: NovelWriterPlugin) {
    return plugin.aiEngine;
}

/** 文档类型 → 要求的创作模式 */
const KIND_REQUIRES_MODE: Record<ModeDocumentKind, CreationMode> = {
    storyCore: 'short',
    outline: 'short',   // 短篇分节大纲（剧本分集大纲由 mode 参数区分）
    bible: 'script',
    storyboard: 'script',
};

/** 生成结果 */
export interface ModeDocOutcome {
    ok: boolean;
    mode?: CreationMode;
    kind?: ModeDocumentKind;
    path?: string;
    chars?: number;
    /** 生成出的文本（`persist: false` 时返回，供 UI 填入编辑框） */
    text?: string;
    error?: string;
}

/** 依赖 */
export interface ModeDocDeps {
    app: App;
    plugin: NovelWriterPlugin;
}

/**
 * 生成并写入一份短篇/剧本专属文档。
 *
 * @param deps - 依赖
 * @param project - 项目路径
 * @param mode - 创作模式（short / script）
 * @param kind - 文档类型
 * @param options - 生成要求与是否覆盖/是否落盘
 * @returns 结果
 * @example
 * ```ts
 * await generateModeDoc(deps, '短篇小说/某书', 'short', 'storyCore', { instruction: '偏悬疑' });
 * ```
 */
export async function generateModeDoc(
    deps: ModeDocDeps,
    project: string,
    mode: CreationMode,
    kind: ModeDocumentKind,
    options: {
        instruction?: string;
        overwrite?: boolean;
        /**
         * 是否直接落盘（默认 true）。
         *
         * `false` 时只生成文本并返回 `text`，不写任何文件——
         * 供 `ModeDocumentModal` 使用：它要先把文本填进编辑框让用户改，再手动保存。
         * 这样 UI 与 Agent 共用同一套「收集上下文 + 构建提示词 + 调 AI」，
         * 只在「落盘时机」上不同。
         */
        persist?: boolean;
        /** 已有内容（persist:false 时由调用方传入，用于让 AI 在原文基础上改写） */
        existingText?: string;
        /**
         * 取消信号。弹窗关闭时由 UI 中止在途生成——旧实现不透传 signal，
         * 用户关掉弹窗后请求继续跑到超时（最多 300s）且继续计费（缺陷 100）。
         */
        signal?: AbortSignal;
        /**
         * 分批大纲进度回调（透传给 `generateModeDocument`）。
         *
         * 目标单元数超过单批上限时（如 90 集剧本），生成按批推进；
         * UI 用它显示「第 N/M 批（第 a–b 集）」而不是一句静态「生成中…」。
         */
        onBatch?: (batch: number, totalBatches: number, startUnit: number, endUnit: number) => void;
        /**
         * 分批中间结果回调（透传给 `generateModeDocument`）。
         *
         * 每批完成后带回「已累积全文」，UI 立即写进编辑区：
         * 后续批次失败或超时时，用户不会丢掉已完成的部分。
         */
        onProgress?: (accumulated: string, batch: number, totalBatches: number) => void;
    } = {},
): Promise<ModeDocOutcome> {
    const { app, plugin } = deps;
    const persist = options.persist !== false;

    // 模式守卫：短篇文档写进 short 项目、剧本文档写进 script 项目
    const actualMode = await resolveProjectMode(app, project).catch(() => null);
    if (actualMode !== mode) {
        return {
            ok: false,
            error: actualMode ? `mode-mismatch:${actualMode}` : 'mode-unknown',
        };
    }
    // outline 类型在 short 下是「分节大纲」、在 script 下是「分集大纲」——按传入 mode 取路径
    const required = kind === 'outline' ? mode : KIND_REQUIRES_MODE[kind];
    if (required !== mode) {
        // 错误码保持英文（由工具层翻译给模型看，见 host-tools 的 generate_mode_doc）
        return { ok: false, error: `kind-mismatch:${kind}:${required}` };
    }

    const path = modeDocPath(project, mode, kind);
    const existingFile = app.vault.getAbstractFileByPath(path);
    let existingText = String(options.existingText ?? '');
    if (!existingText && existingFile) {
        try {
            existingText = String(await app.vault.read(existingFile as never));
        } catch (error) {
            log.warn('[ModeDocService] read existing failed:', error);
        }
    }
    // 已有内容时默认拒绝覆盖（避免 Agent 一生成就把用户手写内容换掉）。
    // persist:false 时由 UI 自己弹确认框，这里不再拦。
    if (persist && existingText.trim().length > 0 && options.overwrite !== true) {
        return { ok: false, path, error: 'already-exists' };
    }

    try {
        // aiEngine 是 registry 的 getter：插件刚启用/刚重载、引擎尚未完成注册时会抛
        // 「引擎 "aiEngine" 未注册」。旧实现把原始异常直接抛给 UI，用户只能看到一句英文引擎名
        // （真实事故·缺陷 99）。引擎层只返回稳定错误码，文案由 UI 层用 t() 组装（分层规矩）。
        let ai: ReturnType<typeof getAiEngine> | null = null;
        try {
            ai = getAiEngine(plugin);
        } catch (e) {
            log.warn('[ModeDocService] aiEngine not ready:', e);
            return {
                ok: false,
                path,
                error: MODE_DOC_ERROR_ENGINE_NOT_READY,
            };
        }
        const text = await generateModeDocument(
            app,
            ai,
            project,
            mode,
            kind,
            {
                // 缺陷 102：不再直接取 settings.proModel —— 走任务档位解析，
                // 让用户能在 taskBudgets.document.model 单独给这类长文档指定模型。
                model: resolveTaskModel(plugin.settings, 'document'),
                maxTokens: Math.min(plugin.settings.maxOutput || MODE_DOC_MAX_OUTPUT_TOKENS, MODE_DOC_MAX_OUTPUT_TOKENS),
                instruction: String(options.instruction || '').trim(),
                existingText,
                signal: options.signal,
                onBatch: options.onBatch,
                onProgress: options.onProgress,
                injectionDeps: {
                    vectorStore: plugin.engineRegistry.getOrNull(ENGINE_NAMES.KNOWLEDGE_VECTOR_STORE),
                    fingerprintLibrary: StyleFingerprintLibrary.get(app, project),
                    project,
                },
            },
        );
        if (!text || !text.trim()) {
            return { ok: false, error: 'empty-result' };
        }
        if (!persist) {
            return { ok: true, mode, kind, path, chars: text.length, text };
        }
        // 与弹窗一致：空文件时先用 starter 建骨架再写，保证目录与 frontmatter 一致
        if (!existingFile) {
            const projectName = project.split('/').pop() || project;
            await writeVaultText(app, path, modeDocStarter(projectName, mode, kind));
        }
        await writeVaultText(app, path, text);
        return { ok: true, mode, kind, path, chars: text.length };
    } catch (error) {
        log.warn('[ModeDocService] generate failed:', error);
        return { ok: false, path, error: error instanceof Error ? error.message : String(error) };
    }
}
