/**
 * note-migration-service.ts — 笔记级迁移/维护的无头入口（2026-12-03）
 *
 * ## 覆盖的命令
 *
 * - `MIGRATE_ENTITY_LINKS` 实体链接迁移（归属字段 → wiki-link）
 * - `MIGRATE_NAMESPACE_TAGS` 补齐分层标签
 * - `COMPLETE_PROPERTIES` 补齐笔记属性
 * - `GENERATE_BASES` 生成/刷新项目看板
 *
 * ## 为什么抽出来
 *
 * 这四条命令在 `ui/command-ui-executor.ts` 里都是「扫描 → 弹确认 → 执行」
 * 的两段式，逻辑本身已在 engine（`entity-link-migrator` / `note-properties-service`），
 * 缺的是「让调用方自己决定是否执行」的无头入口。
 *
 * ## 设计：scan 与 apply 分离
 *
 * Agent 需要先看到「要改什么」再决定是否执行（与弹窗的确认框同语义）。
 * 因此本服务提供 `scanNoteMigration`（只读）与 `applyNoteMigration`（写入），
 * Agent 可以 scan → 汇报 → 用户确认 → apply，而不是一步写到底。
 *
 * 注意：与 `engine/project-migration-service.ts`（旧项目目录迁进模式库）不是同一件事。
 */
import type { App } from 'obsidian';
import {
    scanTagMigration,
    applyTagMigration,
    scanPropertyCompletion,
    applyPropertyCompletion,
    writeProjectBases,
} from '@/engine/note-properties-service';
import { scanEntityLinkMigration, applyEntityLinkMigration } from '@/engine/entity-link-migrator';
import { createLogger } from '@/shared/logger';

const log = createLogger('NoteMigrationService');

/** 支持的迁移种类 */
export type NoteMigrationKind = 'entityLinks' | 'namespaceTags' | 'completeProperties';

/** 扫描结果（统一形状） */
export interface NoteMigrationScan {
    kind: NoteMigrationKind;
    /** 扫描的条目数（实体/笔记数） */
    scanned: number;
    /** 待改动处数 */
    changes: number;
    /** 前若干条示例（供模型判断，不返回全量） */
    samples: string[];
}

/** 应用结果（统一形状） */
export interface NoteMigrationApplyResult {
    ok: boolean;
    kind: NoteMigrationKind;
    /** 写入的文件数 */
    written: number;
    /** 实际改动项数（标签数/属性数等，语义随 kind 变化） */
    applied?: number;
    error?: string;
}

/** 依赖 */
export interface NoteMigrationDeps {
    app: App;
}

/**
 * 扫描某类迁移的待改动项（只读）。
 *
 * @param deps - 依赖
 * @param project - 项目路径
 * @param kind - 迁移种类
 * @returns 统一形状的扫描结果
 * @example
 * ```ts
 * const scan = scanNoteMigration({ app }, '长篇小说/某书', 'entityLinks');
 * scan.changes; // 待改动处数
 * ```
 */
export function scanNoteMigration(
    deps: NoteMigrationDeps,
    project: string,
    kind: NoteMigrationKind,
): NoteMigrationScan {
    const { app } = deps;
    if (kind === 'entityLinks') {
        const plan = scanEntityLinkMigration(app, project);
        return {
            kind,
            scanned: plan.scanned,
            changes: plan.changes.length,
            samples: plan.changes.slice(0, 8).map(change => {
                const to = Array.isArray(change.to) ? change.to.join('、') : change.to;
                return `${change.entity}·${change.field}: ${change.from} → ${to}`;
            }),
        };
    }
    if (kind === 'namespaceTags') {
        const changes = scanTagMigration(app, project);
        return {
            kind,
            scanned: changes.length,
            changes: changes.length,
            samples: changes.slice(0, 8).map(change => `${change.path}：+${(change.add ?? []).join('、')}`),
        };
    }
    const changes = scanPropertyCompletion(app, project);
    return {
        kind,
        scanned: changes.length,
        changes: changes.length,
        samples: changes.slice(0, 8).map(change => `${change.path}：补 ${(change.fill ?? []).map(item => item.key).join('、')}`),
    };
}

/**
 * 执行某类迁移（写入）。调用方应已 scan 并确认。
 *
 * @param deps - 依赖
 * @param project - 项目路径
 * @param kind - 迁移种类
 * @returns 统一形状的应用结果
 */
export async function applyNoteMigration(
    deps: NoteMigrationDeps,
    project: string,
    kind: NoteMigrationKind,
): Promise<NoteMigrationApplyResult> {
    const { app } = deps;
    try {
        if (kind === 'entityLinks') {
            const plan = scanEntityLinkMigration(app, project);
            if (plan.changes.length === 0) {
                return { ok: true, kind, written: 0, applied: 0 };
            }
            const written = await applyEntityLinkMigration(app, project, plan);
            return { ok: true, kind, written, applied: plan.changes.length };
        }
        if (kind === 'namespaceTags') {
            const changes = scanTagMigration(app, project);
            if (changes.length === 0) {
                return { ok: true, kind, written: 0, applied: 0 };
            }
            const result = await applyTagMigration(app, changes);
            return { ok: true, kind, written: result.written, applied: result.added };
        }
        const changes = scanPropertyCompletion(app, project);
        if (changes.length === 0) {
            return { ok: true, kind, written: 0, applied: 0 };
        }
        const result = await applyPropertyCompletion(app, changes);
        return { ok: true, kind, written: result.written, applied: result.filled };
    } catch (error) {
        log.warn('[NoteMigrationService] apply failed:', kind, error);
        return { ok: false, kind, written: 0, error: error instanceof Error ? error.message : String(error) };
    }
}

/**
 * 生成/刷新项目的四个 Bases 看板（章节进度/人物状态/物品归属/地点与势力）。
 *
 * @param deps - 依赖
 * @param project - 项目路径
 * @returns 写入的文件路径列表
 */
export async function generateProjectBases(
    deps: NoteMigrationDeps,
    project: string,
): Promise<{ ok: boolean; files?: string[]; error?: string }> {
    try {
        const files = await writeProjectBases(deps.app, project);
        return { ok: true, files };
    } catch (error) {
        log.warn('[NoteMigrationService] bases failed:', error);
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
}
