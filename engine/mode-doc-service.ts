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
import type NovelWriterPlugin from '@/main';

const log = createLogger('ModeDocService');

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
        const text = await generateModeDocument(
            app,
            plugin.aiEngine,
            project,
            mode,
            kind,
            {
                model: plugin.settings.proModel || plugin.settings.defaultModel || '',
                maxTokens: plugin.settings.maxOutput || 4096,
                instruction: String(options.instruction || '').trim(),
                existingText,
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
