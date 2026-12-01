/**
 * project-scoped-state-service.ts — 项目级状态的统一删除 / 迁移
 *
 * 项目目录之外还有一批「按项目 ID 命名」的状态：插件偏好/风格文件、
 * 向导结果与导出标记 localStorage、最近打开时间、Agent 会话/spill、
 * 版本索引里的项目路径字段、运行时缓存。
 *
 * 删除或重命名项目时如果只动目录，就会出现：
 * - 同名重建继承旧向导/导出/偏好/会话；
 * - 版本历史因 `project/sourcePath/versionPath` 仍是旧路径而全部消失。
 *
 * 本服务把这些状态收敛到一处；目录移动仍是调用方的硬提交点，
 * 外部状态失败会进入 warnings/criticalFailures，由 UI 显示可重试提示。
 */

import type { App } from 'obsidian';
import {
    pjRollbackHistoryFile,
    pjVersionsDir,
    pluginPreferenceFile,
    pluginStylePatternsFile,
} from '@/shared/paths';
import {
    projectScopedStorageKeys,
    agentSessionPathFor,
    legacyAgentSessionPathFor,
    agentSpillFolderFor,
    agentAttachmentFolderFor,
    legacyAgentAttachmentFolderFor,
} from '@/shared/project-scoped-paths';
import { vaultClear, vaultLoad, vaultSave } from '@/shared/local-storage';
import { withWriteLock } from '@/shared/write-lock';
import { removeProjectDirectory } from '@/shared/project-catalog';
import { rewriteSessionLineProjectPaths } from '@/shared/session-path-rewrite';
/**
 * 项目级状态清理/迁移的外部端口；缺省时只处理磁盘与 localStorage。
 */
export interface ProjectScopedStateDeps {
    /** 设置端口（最近打开时间）；不传时跳过 */
    settings?: {
        getProjectLastOpened(): Record<string, number> | undefined;
        setProjectLastOpened(map: Record<string, number>): void | Promise<void>;
        save(): Promise<void> | void;
    };
    /** 目录改名前的项目级写队列收尾（如指纹库 flush），失败不应阻断改名 */
    beforeDirectoryChange?(oldProject: string, newProject: string): void | Promise<void>;
    /** 运行时缓存/页面端口；不传时只处理磁盘与 localStorage */
    runtime?: {
        onDeleted?(project: string): void;
        onMigrated?(oldProject: string, newProject: string): void;
        disposeProject?(project: string): void | Promise<void>;
        forgetStyleLearner?(project: string): void;
        forgetContextCache?(project: string): void;
        forgetProjectMode?(project: string): void;
        forgetProjectIndex?(project: string): void;
        evictFingerprintLibrary?(project: string): void;
        migrateWritingStats?(oldProject: string, newProject: string): void | Promise<void>;
        removeWritingStats?(project: string): void | Promise<void>;
        /** canon 考据向量不在项目目录内：删除/改名时按项目路径清掉对应虚拟书 */
        forgetCanonVectors?(project: string): void | Promise<void>;
    };
}

/**
 * 一次删除/迁移的结果：成功清单、告警与必须重试的严重失败。
 */
export interface ProjectScopedStateReport {
    project: string;
    removed: string[];
    migrated: Array<{ from: string; to: string; kind: string }>;
    warnings: string[];
    criticalFailures: string[];
}

/**
 * 项目级状态服务。
 */
export class ProjectScopedStateService {
    constructor(
        private readonly app: App,
        private readonly deps: ProjectScopedStateDeps = {},
    ) {}

    /**
     * 删除项目目录并清理所有项目级外部状态。
     *
     * 目录删除失败会直接抛错（此时不碰外部状态，避免把「还在的项目」清空）。
     *
     * @param project - 项目 ID
     * @returns 清理报告
     */
    async delete(project: string): Promise<ProjectScopedStateReport> {
        // 目录删除前先让项目级写队列收尾（指纹库等）；否则删除后队列仍按旧路径 mkdir 重建目录。
        try {
            await this.deps.beforeDirectoryChange?.(project, '');
        } catch { // silent-ok: 收尾失败不阻断删除，后续 purge 仍会尝试清理
        }
        await removeProjectDirectory(this.app, project);
        return this.purge(project);
    }

    /**
     * 只清理项目目录之外的项目级状态（不碰目录）。
     *
     * @param project - 项目 ID
     * @returns 清理报告
     */
    async purge(project: string): Promise<ProjectScopedStateReport> {
        const report = this.newReport(project);
        const adapter = this.app.vault?.adapter;
        if (!adapter) return report;

        for (const path of this.scopedFiles(project)) {
            await this.removeFile(path, report);
        }
        const keys = projectScopedStorageKeys(project);
        for (const key of [keys.wizardResults, keys.flowExport]) {
            try {
                vaultClear(key, this.app);
                report.removed.push(key);
            } catch (e) {
                report.warnings.push(`清理 localStorage ${key} 失败：${errorText(e)}`);
            }
        }
        await this.removeAgentSession(project, report);
        await this.removeDir(agentSpillFolderFor(project), report);
        await this.removeDir(agentAttachmentFolderFor(project), report);
        await this.removeDir(legacyAgentAttachmentFolderFor(project), report);
        await this.forgetLastOpened(project, report);
        await this.runBestEffort('writing-stats', () => this.deps.runtime?.removeWritingStats?.(project), report);
        await this.runBestEffort('canon-vectors', () => this.deps.runtime?.forgetCanonVectors?.(project), report);
        await this.runBestEffort('dispose-project', () => this.deps.runtime?.disposeProject?.(project), report);
        this.deps.runtime?.forgetStyleLearner?.(project);
        this.deps.runtime?.forgetContextCache?.(project);
        this.deps.runtime?.forgetProjectMode?.(project);
        this.deps.runtime?.forgetProjectIndex?.(project);
        this.deps.runtime?.evictFingerprintLibrary?.(project);
        this.deps.runtime?.onDeleted?.(project);
        return report;
    }

    /**
     * 目录已经重命名后迁移所有项目级外部状态（幂等）。
     *
     * @param oldProject - 旧项目 ID
     * @param newProject - 新项目 ID
     * @returns 迁移报告
     */
    async migrate(oldProject: string, newProject: string): Promise<ProjectScopedStateReport> {
        const report = this.newReport(oldProject);
        if (!oldProject || !newProject || oldProject === newProject) return report;
        if (!this.app.vault?.adapter) return report;

        await this.migrateVersionState(oldProject, newProject, report);
        await this.migratePluginFile(pluginPreferenceFile(oldProject), pluginPreferenceFile(newProject), report);
        await this.migratePluginFile(pluginStylePatternsFile(oldProject), pluginStylePatternsFile(newProject), report);
        this.migrateStorage(oldProject, newProject, report);
        await this.migrateAgentSession(oldProject, newProject, report);
        await this.migrateDir(agentSpillFolderFor(oldProject), agentSpillFolderFor(newProject), report);
        await this.migrateDir(agentAttachmentFolderFor(oldProject), agentAttachmentFolderFor(newProject), report);
        await this.migrateDir(legacyAgentAttachmentFolderFor(oldProject), legacyAgentAttachmentFolderFor(newProject), report);
        await this.migrateLastOpened(oldProject, newProject, report);
        await this.runBestEffort('writing-stats', () => this.deps.runtime?.migrateWritingStats?.(oldProject, newProject), report);
        await this.runBestEffort('canon-vectors', () => this.deps.runtime?.forgetCanonVectors?.(oldProject), report);
        await this.runBestEffort('dispose-old-project', () => this.deps.runtime?.disposeProject?.(oldProject), report);
        this.deps.runtime?.forgetStyleLearner?.(oldProject);
        this.deps.runtime?.forgetContextCache?.(oldProject);
        this.deps.runtime?.forgetProjectMode?.(oldProject);
        this.deps.runtime?.forgetProjectIndex?.(oldProject);
        this.deps.runtime?.evictFingerprintLibrary?.(oldProject);
        this.deps.runtime?.onMigrated?.(oldProject, newProject);
        return report;
    }

    /** 版本索引 + 回滚历史中的项目路径字段 */
    private async migrateVersionState(
        oldProject: string,
        newProject: string,
        report: ProjectScopedStateReport,
    ): Promise<void> {
        const indexes: string[] = [];
        try {
            await this.collectJsonFiles(pjVersionsDir(newProject), indexes);
        } catch (e) {
            report.criticalFailures.push(`版本索引目录不可读，迁移未完成：${errorText(e)}`);
            return;
        }
        for (const path of indexes) {
            try {
                await withWriteLock(path, async () => {
                const raw = await this.app.vault.adapter.read(path);
                const parsed = JSON.parse(raw) as Record<string, unknown> & { versions?: unknown[] };
                let changed = false;
                const rewrite = (value: unknown): unknown => {
                    const next = rewriteProjectPath(value, oldProject, newProject);
                    if (next !== value) changed = true;
                    return next;
                };
                parsed.project = rewrite(parsed.project);
                parsed.sourcePath = rewrite(parsed.sourcePath);
                if (Array.isArray(parsed.versions)) {
                    for (const entry of parsed.versions) {
                        if (!entry || typeof entry !== 'object') continue;
                        const item = entry as Record<string, unknown>;
                        item.project = rewrite(item.project);
                        item.sourcePath = rewrite(item.sourcePath);
                        item.versionPath = rewrite(item.versionPath);
                    }
                }
                if (changed) {
                    await this.app.vault.adapter.write(path, JSON.stringify(parsed, null, 2)); // write-entry-allow: 版本索引 JSON（_versions 点目录），非用户正文
                    report.migrated.push({ from: oldProject, to: newProject, kind: 'version-index' });
                }
                });
            } catch (e) {
                report.criticalFailures.push(`版本索引迁移失败：${path}（${errorText(e)}）`);
            }
        }

        const historyPath = pjRollbackHistoryFile(newProject);
        try {
            await withWriteLock(historyPath, async () => {
            if (!(await this.app.vault.adapter.exists(historyPath))) return;
            const raw = await this.app.vault.adapter.read(historyPath);
            const parsed = JSON.parse(raw) as unknown;
            const records = Array.isArray(parsed)
                ? parsed
                : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { records?: unknown[] }).records)
                    ? (parsed as { records: unknown[] }).records
                    : []);
            let changed = false;
            for (const record of records) {
                if (!record || typeof record !== 'object') continue;
                const item = record as Record<string, unknown>;
                for (const field of ['project', 'sourcePath']) {
                    const next = rewriteProjectPath(item[field], oldProject, newProject);
                    if (next !== item[field]) {
                        item[field] = next;
                        changed = true;
                    }
                }
            }
            if (changed) {
                await this.app.vault.adapter.write(historyPath, JSON.stringify(parsed, null, 2)); // write-entry-allow: 回滚历史 JSON（_versions 点目录），非用户正文
                report.migrated.push({ from: oldProject, to: newProject, kind: 'rollback-history' });
            }
            });
        } catch (e) {
            report.criticalFailures.push(`回滚历史迁移失败：${historyPath}（${errorText(e)}）`);
        }
    }

    /** 偏好/风格 JSON：目标不存在才移动，存在则保留目标并告警 */
    private async migratePluginFile(from: string, to: string, report: ProjectScopedStateReport): Promise<void> {
        const adapter = this.app.vault.adapter;
        try {
            if (!(await adapter.exists(from))) return;
            if (await adapter.exists(to)) {
                report.warnings.push(`目标偏好文件已存在，保留目标：${to}`);
                return;
            }
            await this.ensureParent(to);
            const raw = await adapter.read(from);
            await adapter.write(to, raw); // write-entry-allow: 偏好/风格 JSON 位于插件数据目录，不在 vault 索引内
            await adapter.remove(from).catch(() => undefined); // silent-ok: 旧文件清理失败不影响新文件
            report.migrated.push({ from, to, kind: 'plugin-data' });
        } catch (e) {
            report.warnings.push(`迁移 ${from} → ${to} 失败：${errorText(e)}`);
        }
    }

    /** wizard/flow localStorage 迁移 */
    private migrateStorage(oldProject: string, newProject: string, report: ProjectScopedStateReport): void {
        const from = projectScopedStorageKeys(oldProject);
        const to = projectScopedStorageKeys(newProject);
        for (const kind of ['wizardResults', 'flowExport'] as const) {
            try {
                const oldValue = vaultLoad(from[kind], this.app);
                if (oldValue === null) continue;
                const newValue = vaultLoad(to[kind], this.app);
                if (newValue === null) {
                    vaultSave(to[kind], oldValue, this.app);
                } else if (kind === 'wizardResults') {
                    // 向导结果对象合并，新值优先
                    const merged = { ...safeJson(oldValue), ...safeJson(newValue) };
                    vaultSave(to[kind], JSON.stringify(merged), this.app);
                }
                vaultClear(from[kind], this.app);
                report.migrated.push({ from: from[kind], to: to[kind], kind: 'local-storage' });
            } catch (e) {
                report.warnings.push(`迁移 localStorage ${from[kind]} 失败：${errorText(e)}`);
            }
        }
    }

    /** Agent 会话：目标不存在则改名；存在则追加旧内容（改写项目路径后再落盘） */
    private async migrateAgentSession(oldProject: string, newProject: string, report: ProjectScopedStateReport): Promise<void> {
        const adapter = this.app.vault.adapter;
        const to = agentSessionPathFor(newProject);
        const sources = [agentSessionPathFor(oldProject), legacyAgentSessionPathFor(oldProject)]
            .filter((path, index, all) => path !== to && all.indexOf(path) === index);
        for (const from of sources) {
            try {
                if (!(await adapter.exists(from))) continue;
                await this.ensureParent(to);
                // 会话 JSONL 里的 context.projects/activeProject 仍是旧路径：
                // 原样搬运会让 snapshotMatchesContext 拒绝恢复（用户看起来像会话丢失），
                // 事件里的 spill/附件定位符也指向已迁走的旧目录。
                const oldRaw = await this.rewriteAgentSessionRaw(
                    await adapter.read(from), oldProject, newProject,
                );
                if (!(await adapter.exists(to))) {
                    await adapter.write(to, oldRaw); // write-entry-allow: Agent 会话 JSONL 位于插件数据目录，不在 vault 索引内
                    await adapter.remove(from).catch(() => undefined); // silent-ok: 旧会话清理失败不影响新会话
                } else if (oldRaw.trim()) {
                    const newRaw = await adapter.read(to);
                    await adapter.write(to, `${newRaw.trimEnd()}\n${oldRaw.trim()}\n`); // write-entry-allow: Agent 会话 JSONL 位于插件数据目录，不在 vault 索引内
                    await adapter.remove(from).catch(() => undefined); // silent-ok: 旧会话清理失败不影响新会话
                } else {
                    await adapter.remove(from).catch(() => undefined); // silent-ok: 旧会话清理失败不影响新会话
                }
                report.migrated.push({ from, to, kind: 'agent-session' });
            } catch (e) {
                report.warnings.push(`迁移 Agent 会话失败：${from} → ${to}（${errorText(e)}）`);
            }
        }
    }

    /**
     * 逐行重写会话 JSONL 里的项目路径。
     *
     * 坏行（非法 JSON）原样保留：宁可少迁移字段，也不能因为一行损坏丢掉整份会话。
     *
     * @param raw - 原始 JSONL 文本
     * @param oldProject - 旧项目 ID
     * @param newProject - 新项目 ID
     * @returns 重写后的 JSONL 文本
     */
    private async rewriteAgentSessionRaw(raw: string, oldProject: string, newProject: string): Promise<string> {
        // 附件/spill 目录名是 slug+hash，和项目路径不同，必须单独做字面量替换
        const literalReplacements: Array<[string, string]> = [
            [agentAttachmentFolderFor(oldProject), agentAttachmentFolderFor(newProject)],
            [legacyAgentAttachmentFolderFor(oldProject), legacyAgentAttachmentFolderFor(newProject)],
            [agentSpillFolderFor(oldProject), agentSpillFolderFor(newProject)],
        ];
        return raw.split('\n')
            .map(line => rewriteSessionLineProjectPaths(line, oldProject, newProject, literalReplacements))
            .join('\n');
    }


    /** 目录迁移：目标不存在则 rename；存在则逐文件合并 */
    private async migrateDir(from: string, to: string, report: ProjectScopedStateReport): Promise<void> {
        const adapter = this.app.vault.adapter;
        try {
            if (!(await adapter.exists(from))) return;
            if (!(await adapter.exists(to))) {
                await this.ensureParent(to);
                await adapter.rename(from, to);
            } else {
                const files: string[] = [];
                await this.collectFiles(from, files);
                for (const file of files) {
                    const rel = file.slice(from.length + 1);
                    const target = `${to}/${rel}`;
                    if (await adapter.exists(target)) continue;
                    await this.ensureParent(target);
                    await adapter.write(target, await adapter.read(file)); // write-entry-allow: Agent spill 位于插件数据目录，不在 vault 索引内
                }
                await this.removeDir(from, report);
            }
            report.migrated.push({ from, to, kind: 'agent-spill' });
        } catch (e) {
            report.warnings.push(`迁移 spill 目录失败：${from} → ${to}（${errorText(e)}）`);
        }
    }

    /** 最近打开时间迁移/删除 */
    private async migrateLastOpened(oldProject: string, newProject: string, report: ProjectScopedStateReport): Promise<void> {
        const settings = this.deps.settings;
        if (!settings) return;
        try {
            const map = { ...(settings.getProjectLastOpened() ?? {}) };
            if (!(oldProject in map)) return;
            map[newProject] = Math.max(map[newProject] ?? 0, map[oldProject]);
            delete map[oldProject];
            await settings.setProjectLastOpened(map);
            await settings.save();
            report.migrated.push({ from: oldProject, to: newProject, kind: 'settings-last-opened' });
        } catch (e) {
            report.warnings.push(`迁移最近打开时间失败：${errorText(e)}`);
        }
    }

    private async forgetLastOpened(project: string, report: ProjectScopedStateReport): Promise<void> {
        const settings = this.deps.settings;
        if (!settings) return;
        try {
            const map = { ...(settings.getProjectLastOpened() ?? {}) };
            if (!(project in map)) return;
            delete map[project];
            await settings.setProjectLastOpened(map);
            await settings.save();
            report.removed.push(`settings.projectLastOpened.${project}`);
        } catch (e) {
            report.warnings.push(`清理最近打开时间失败：${errorText(e)}`);
        }
    }

    private async removeAgentSession(project: string, report: ProjectScopedStateReport): Promise<void> {
        for (const path of [agentSessionPathFor(project), legacyAgentSessionPathFor(project)]) {
            try {
                if (await this.app.vault.adapter.exists(path)) {
                    await this.app.vault.adapter.remove(path);
                    report.removed.push(path);
                }
            } catch (e) {
                report.warnings.push(`删除 Agent 会话失败：${path}（${errorText(e)}）`);
            }
        }
    }

    private async removeFile(path: string, report: ProjectScopedStateReport): Promise<void> {
        try {
            if (await this.app.vault.adapter.exists(path)) {
                await this.app.vault.adapter.remove(path);
                report.removed.push(path);
            }
        } catch (e) {
            report.warnings.push(`删除 ${path} 失败：${errorText(e)}`);
        }
    }

    private async removeDir(path: string, report: ProjectScopedStateReport): Promise<void> {
        const adapter = this.app.vault.adapter;
        try {
            if (!(await adapter.exists(path))) return;
            const files: string[] = [];
            await this.collectFiles(path, files);
            let failed = 0;
            for (const file of files) {
                try {
                    await adapter.remove(file);
                } catch {
                    failed++;
                }
            }
            if (failed > 0) {
                throw new Error(`${failed} 个文件删除失败`);
            }
            await adapter.rmdir(path, true);
            report.removed.push(path);
        } catch (e) {
            report.warnings.push(`删除目录 ${path} 失败：${errorText(e)}`);
        }
    }

    private async collectJsonFiles(dir: string, out: string[]): Promise<void> {
        const adapter = this.app.vault.adapter;
        if (!(await adapter.exists(dir))) return;
        try {
            const listing = await adapter.list(dir);
            for (const file of listing.files) {
                if (file.endsWith('.json')) out.push(file);
            }
            for (const folder of listing.folders) await this.collectJsonFiles(folder, out);
        } catch (e) {
            throw new Error(`目录不可读：${dir}（${errorText(e)}）`);
        }
    }

    private async collectFiles(dir: string, out: string[]): Promise<void> {
        const adapter = this.app.vault.adapter;
        try {
            const listing = await adapter.list(dir);
            out.push(...listing.files);
            for (const folder of listing.folders) await this.collectFiles(folder, out);
        } catch (e) {
            throw new Error(`目录不可读：${dir}（${errorText(e)}）`);
        }
    }

    private async ensureParent(path: string): Promise<void> {
        const adapter = this.app.vault.adapter;
        const parts = path.split('/').slice(0, -1);
        let current = '';
        for (const part of parts) {
            current = current ? `${current}/${part}` : part;
            if (!(await adapter.exists(current))) {
                await adapter.mkdir(current).catch(() => undefined); // silent-ok: 并发创建已存在
            }
        }
    }

    private scopedFiles(project: string): string[] {
        return [pluginPreferenceFile(project), pluginStylePatternsFile(project)];
    }

    private newReport(project: string): ProjectScopedStateReport {
        return { project, removed: [], migrated: [], warnings: [], criticalFailures: [] };
    }

    private async runBestEffort(
        label: string,
        fn: (() => void | Promise<void>) | undefined,
        report: ProjectScopedStateReport,
    ): Promise<void> {
        if (!fn) return;
        try {
            await fn();
        } catch (e) {
            report.warnings.push(`${label} 失败：${errorText(e)}`);
        }
    }
}

/** 只重写确实属于旧项目的路径，避免误改其它项目/伪造条目 */
function rewriteProjectPath(value: unknown, oldProject: string, newProject: string): unknown {
    if (typeof value !== 'string') return value;
    if (value === oldProject) return newProject;
    if (value.startsWith(`${oldProject}/`)) {
        return `${newProject}/${value.slice(oldProject.length + 1)}`;
    }
    return value;
}

function safeJson(text: string): Record<string, unknown> {
    try {
        const parsed = JSON.parse(text) as unknown;
        return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
    } catch {
        return {};
    }
}

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
