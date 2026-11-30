/**
 * project-scoped-paths.ts — 项目级 localStorage / Agent 会话 / spill 路径计算（纯函数）
 *
 * 这些键与路径都以「项目 ID」为维度。删除/重命名/迁移项目时必须由
 * `services/project-scoped-state-service.ts` 统一清理或搬迁，
 * 不能散落在 UI 各入口各写一份。
 */

import { STORAGE_KEY_PREFIXES, projectScopedKey } from './storage-keys';

/** 项目级 localStorage 键 */
export interface ProjectScopedStorageKeys {
    /** 向导步骤结果分桶 */
    wizardResults: string;
    /** 流程「导出完成」标记 */
    flowExport: string;
}

/**
 * 计算项目级 localStorage 键。
 *
 * @param project - 项目 ID
 * @returns 两个项目级键
 */
export function projectScopedStorageKeys(project: string): ProjectScopedStorageKeys {
    return {
        wizardResults: projectScopedKey(STORAGE_KEY_PREFIXES.wizardResults, project),
        flowExport: projectScopedKey(STORAGE_KEY_PREFIXES.flowExport, project),
    };
}

/** Agent 会话存档目录 */
export const AGENT_SESSION_ROOT = '.sessions/agent';
/** Agent spill 根目录 */
export const AGENT_SPILL_ROOT = '.sessions/spill/agent';
/** Agent 图片附件根目录 */
export const AGENT_ATTACHMENT_ROOT = '.sessions/agent/attachments';

/** 与 UI 会话/ spill 实现保持一致的 slug 规则 */
function slug(text: string): string {
    return String(text || '')
        .replace(/[\\/:*?"<>|#^[\]]/g, '-')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^[-.]+|[-.]+$/g, '')
        .slice(0, 60);
}

/** 稳定短哈希（FNV-1a 32 位，base36 7 位） */
function stableScopeHash(text: string): string {
    let hash = 0x811c9dc5;
    const raw = String(text || '');
    for (let i = 0; i < raw.length; i += 1) {
        hash ^= raw.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(36).padStart(7, '0').slice(0, 7);
}

/**
 * Agent 会话存档路径。
 *
 * @param project - 项目 ID
 * @returns 库内相对路径
 */
export function agentSessionPathFor(project: string): string {
    // 与会话/附件同源：slug 会把 `书 A` 与 `书-A` 归一成同一个名字，必须加稳定哈希；
    // 旧路径保留给 legacyAgentSessionPathFor 读取/清理。
    return `${AGENT_SESSION_ROOT}/${slug(project) || 'default'}-${stableScopeHash(project)}.jsonl`;
}

/**
 * 旧版会话路径（无哈希）：只用于兼容读取与迁移清理，不再写入。
 *
 * @param project - 项目 ID
 * @returns 旧版库内相对路径
 */
export function legacyAgentSessionPathFor(project: string): string {
    return `${AGENT_SESSION_ROOT}/${slug(project) || 'default'}.jsonl`;
}

/**
 * Agent 图片附件目录（带稳定哈希，避免跨项目 slug 碰撞）。
 *
 * @param project - 项目 ID
 * @returns 附件目录
 */
export function agentAttachmentFolderFor(project: string): string {
    return `${AGENT_ATTACHMENT_ROOT}/${slug(project) || 'default'}-${stableScopeHash(project)}`;
}

/**
 * 旧版附件目录（无哈希）：仅用于迁移与清理。
 *
 * @param project - 项目 ID
 * @returns 旧版附件目录
 */
export function legacyAgentAttachmentFolderFor(project: string): string {
    return `${AGENT_ATTACHMENT_ROOT}/${slug(project) || 'default'}`;
}

/**
 * Agent spill 目录（附加稳定哈希，避免 slug 碰撞跨项目）。
 *
 * @param project - 项目 ID
 * @returns 库内相对路径
 */
export function agentSpillFolderFor(project: string): string {
    return `${AGENT_SPILL_ROOT}/${slug(project) || 'default'}-${stableScopeHash(project)}`;
}
