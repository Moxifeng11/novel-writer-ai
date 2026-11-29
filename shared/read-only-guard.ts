/**
 * read-only-guard.ts — 只读模式判定的单一入口
 *
 * 只读模式此前在命令路由、Obsidian 命令守卫、项目速览、世界地图各写一遍：
 * 有的只拦 write-prose/write-setting，有的连 admin 一起拦，还有一条
 * `executeCommandAsync` 完全没拦。判定散落导致「新增写入口时漏判」。
 *
 * 本模块只负责**判定**，不弹 Notice、不读设置存储：
 * - `isReadOnlyMode`：设置是否开启只读；
 * - `isReadOnlyBlocked`：给定动作类别是否应被阻止（admin 默认放行，可按调用方收紧）；
 * - `readOnlyCommandBlockedMessage`：命令路由统一文案（走 i18n）。
 *
 * 调用方仍决定提示文案与副作用（例如项目速览/地图有各自语境文案）。
 *
 * @example
 * if (isReadOnlyBlocked(settings, actionKind(commandId))) { notify(); return; }
 */
import { t } from '@/i18n';
import type { ActionKind } from './action-contract';

/** 只读模式设置的最小形状（避免依赖 main.ts 的完整 Settings 类型） */
export interface ReadOnlySettings {
    readOnlyMode?: boolean;
}

/** 判定选项 */
export interface ReadOnlyGuardOptions {
    /**
     * 是否把 admin（项目创建/重命名/设置等）也视为写操作。
     *
     * 默认 false：只读模式保护「作品内容」，不阻止用户管理项目/插件；
     * 命令面板守卫历史上拦全部非 read 动作，显式传 true 保持原语义。
     */
    blockAdmin?: boolean;
}

/**
 * 只读模式是否开启（严格 true；缺失/旧配置按 false）。
 *
 * @param settings - 插件设置（可为空）
 * @returns 是否只读
 */
export function isReadOnlyMode(settings: ReadOnlySettings | null | undefined): boolean {
    return settings?.readOnlyMode === true;
}

/**
 * 该动作在只读模式下是否应被阻止。
 *
 * read 永远放行；admin 默认放行（见 `blockAdmin`）；其余写类别一律阻止。
 *
 * @param settings - 插件设置
 * @param kind - 动作类别
 * @param options - 判定选项
 * @returns 应阻止返回 true
 */
export function isReadOnlyBlocked(
    settings: ReadOnlySettings | null | undefined,
    kind: ActionKind,
    options: ReadOnlyGuardOptions = {},
): boolean {
    if (!isReadOnlyMode(settings)) return false;
    if (kind === 'read') return false;
    if (kind === 'admin') return options.blockAdmin === true;
    return true;
}

/**
 * 命令路由统一拒绝文案。
 *
 * @returns 用户可见提示
 */
export function readOnlyCommandBlockedMessage(): string {
    return t('common.readOnlyCommandBlocked');
}

/**
 * 命令路由守卫：只读且为写动作时返回拒绝文案，否则 null。
 *
 * 供 `executeCommand` / `executeCommandAsync` / 命令面板共用，
 * 避免三处各写一遍判定与文案。
 *
 * @param settings - 插件设置
 * @param kind - 动作类别
 * @param options - 判定选项
 * @returns 拒绝文案或 null
 */
export function readOnlyCommandDenyReason(
    settings: ReadOnlySettings | null | undefined,
    kind: ActionKind,
    options: ReadOnlyGuardOptions = {},
): string | null {
    return isReadOnlyBlocked(settings, kind, options) ? readOnlyCommandBlockedMessage() : null;
}
