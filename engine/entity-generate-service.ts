/**
 * entity-generate-service.ts — 实体生成的无头入口（2026-12-03）
 *
 * ## 为什么抽出来
 *
 * 势力/地点/物品三个弹窗（各 375 行）的生成流程几乎完全一致：
 * 读世界观 + 设定库 → 调 `aiEngine.generateXxxBatch` → 管理面板 → `saveEntities`。
 * 角色弹窗额外有复杂的输出解析（分段/补全/校验），暂不并入本服务。
 *
 * Agent 若各自重写一遍，就是三份重复实现。本服务把「生成 + 落盘」收敛为一处，
 * 弹窗可以逐步改为调用它（本轮先让 Agent 用）。
 *
 * ## 边界
 *
 * - 只做「调引擎生成 + 落盘」，不做 UI 的预览/删除/编辑管理；
 * - 世界观/设定库读取失败时降级为空串（与弹窗一致，不阻断生成）；
 * - 结果结构化返回，含每个实体的落盘状态。
 */
import type { App } from 'obsidian';
import { TFile } from 'obsidian';
import type { AIEngine, BatchEntityResult } from '@/engine/ai-engine';
import { saveEntities, type EntitySaveOutcome } from '@/shared/entity-persistence';
import { pjSettingLib, pjWorldview } from '@/shared/paths';
import { createLogger } from '@/shared/logger';

const log = createLogger('EntityGenerateService');

/** 可由本服务生成的实体种类 */
export type BatchEntityKind = 'factions' | 'locations' | 'items';

/** 生成结果 */
export interface EntityGenerateOutcome {
    ok: boolean;
    kind: BatchEntityKind;
    /** 引擎返回的实体数 */
    generated: number;
    /** 落盘结果（created/renamed/skipped/failed 明细） */
    saved?: {
        created: number;
        renamed: number;
        skipped: number;
        failed: number;
        /** 失败项（名称 + 原因） */
        failures: Array<{ name: string; error: string }>;
    };
    /** `persist: false` 时返回的实体列表（供 UI 渲染管理面板） */
    entities?: Array<{ name: string; content: string }>;
    error?: string;
}

/** 依赖 */
export interface EntityGenerateDeps {
    app: App;
    aiEngine: AIEngine;
}

/**
 * 读取世界观与设定库作为生成上下文。
 *
 * @param app - Obsidian 应用
 * @param project - 项目路径
 * @returns 世界观全文与设定库（去注释后为空则视为无）
 */
async function loadGenerationContext(app: App, project: string): Promise<{ worldview: string; settingLib: string }> {
    let worldview = '';
    try {
        const file = app.vault.getAbstractFileByPath(pjWorldview(project));
        if (file instanceof TFile) worldview = await app.vault.read(file);
    } catch (error) {
        log.warn('[EntityGenerateService] read worldview failed:', error);
    }
    let settingLib = '';
    try {
        const file = app.vault.getAbstractFileByPath(pjSettingLib(project));
        if (file instanceof TFile) {
            settingLib = await app.vault.read(file);
            // 只剩 HTML 注释视为空（模板占位），不当作有效设定
            if (settingLib.trim().replace(/<!--[\s\S]*?-->/g, '').trim().length === 0) {
                settingLib = '';
            }
        }
    } catch (error) {
        log.warn('[EntityGenerateService] read setting lib failed:', error);
    }
    return { worldview, settingLib };
}

/**
 * 生成并落盘一批实体。
 *
 * @param deps - 依赖
 * @param project - 项目路径
 * @param kind - 实体种类
 * @param options - 数量与自定义提示词
 * @returns 结构化结果
 * @example
 * ```ts
 * const outcome = await generateEntities(deps, '长篇小说/某书', 'factions', { count: 3 });
 * outcome.saved?.created; // 新建的势力数
 * ```
 */
export async function generateEntities(
    deps: EntityGenerateDeps,
    project: string,
    kind: BatchEntityKind,
    options: {
        count?: number;
        customPrompt?: string;
        names?: string[];
        /**
         * 是否直接落盘（默认 true）。
         *
         * `false` 时只生成并返回实体列表，不写文件——供生成弹窗使用：
         * 它要先渲染「管理面板」让用户删改，再手动保存。
         * 这样 UI 与 Agent 共用同一套「读上下文 + 调引擎」，
         * 只在落盘时机上不同。
         */
        persist?: boolean;
    } = {},
): Promise<EntityGenerateOutcome> {
    const { app, aiEngine } = deps;
    const persist = options.persist !== false;
    const count = Math.max(1, Math.min(options.count ?? 3, 20));
    const { worldview, settingLib } = await loadGenerationContext(app, project);
    if (!worldview.trim()) {
        return {
            ok: false,
            kind,
            generated: 0,
            error: 'no-worldview',
        };
    }

    let results: BatchEntityResult[] = [];
    try {
        const customPrompt = options.customPrompt ?? '';
        const names = options.names ?? [];
        if (kind === 'factions') {
            results = await aiEngine.generateFactionsBatch(worldview, names, customPrompt, count, '', settingLib);
        } else if (kind === 'locations') {
            results = await aiEngine.generateLocationsBatch(worldview, names, customPrompt, count, '', settingLib);
        } else {
            // generateItemsBatch 比另外两个多一个 itemType 参数（位置 6），不能照抄
            results = await aiEngine.generateItemsBatch(worldview, names, customPrompt, count, '', undefined, settingLib);
        }
    } catch (error) {
        log.warn('[EntityGenerateService] generate failed:', error);
        return {
            ok: false,
            kind,
            generated: 0,
            error: error instanceof Error ? error.message : String(error),
        };
    }

    if (results.length === 0) {
        return { ok: false, kind, generated: 0, error: 'empty-result' };
    }

    // persist:false —— 只返回生成结果，落盘交给调用方（UI 先让用户删改）
    if (!persist) {
        return {
            ok: true,
            kind,
            generated: results.length,
            entities: results.map(item => ({ name: item.name, content: item.content })),
        };
    }

    let outcome: EntitySaveOutcome;
    try {
        outcome = await saveEntities(
            app,
            project,
            kind,
            results.map(item => ({ name: item.name, content: item.content })),
        );
    } catch (error) {
        log.warn('[EntityGenerateService] save failed:', error);
        return {
            ok: false,
            kind,
            generated: results.length,
            error: error instanceof Error ? error.message : String(error),
        };
    }

    return {
        ok: outcome.failed.length === 0,
        kind,
        generated: results.length,
        saved: {
            created: outcome.saved.length,
            renamed: outcome.renamed.length,
            skipped: outcome.skipped.length,
            failed: outcome.failed.length,
            failures: outcome.failed.map(item => ({ name: item.name, error: item.error })),
        },
    };
}

/**
 * 生成并写入世界观总览（覆盖已有文件）。
 *
 * @param deps - 依赖
 * @param project - 项目路径
 * @param options - 题材/主题/自定义提示词
 * @returns 结果
 */
export async function generateWorldviewFile(
    deps: EntityGenerateDeps,
    project: string,
    options: { genre?: string; theme?: string; customPrompt?: string } = {},
): Promise<{ ok: boolean; chars?: number; error?: string }> {
    const { app, aiEngine } = deps;
    const projectName = project.split('/').pop() || project;
    try {
        const result = await aiEngine.generateWorldview(
            projectName,
            projectName,
            options.genre || '',
            options.theme || '',
            options.customPrompt || '',
        );
        if (result.error) return { ok: false, error: result.error };
        if (!result.content || !result.content.trim()) return { ok: false, error: 'empty-result' };

        const content = `---\ntags: [世界观]\n---\n\n# 世界观总览\n\n${result.content}`;
        const path = pjWorldview(project);
        const existing = app.vault.getAbstractFileByPath(path);
        if (existing instanceof TFile) {
            await app.vault.modify(existing, content);
        } else {
            await app.vault.create(path, content);
        }
        return { ok: true, chars: content.length };
    } catch (error) {
        log.warn('[EntityGenerateService] worldview failed:', error);
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
}
