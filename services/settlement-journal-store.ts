/**
 * settlement-journal-store.ts — 结算回滚日志落盘（对抗审查 P1）
 *
 * 背景：`SettlementJournal` 只存在内存里，结算中途退出 Obsidian/崩溃时
 * 已写实体 + 未 settled 正文的「半套状态」永久保留，下次启动无回滚、无提示。
 *
 * 本服务把日志实时写进 `<项目>/04-项目总控/事务/结算回滚.json`：
 *  - 结算进行中：每条日志变化即落盘（崩溃后仍可回滚）；
 *  - 结算成功或已回滚：清掉文件；
 *  - 回滚失败：保留文件，启动时由自检/手动入口恢复。
 */

import { App, TFile } from 'obsidian';
import type { JournalEntry } from '@/engine/settlement/settlement-journal';
import { hardDeleteVaultPath } from '@/shared/file-removal';
import { createLogger } from '@/shared/logger';

const log = createLogger('SettlementJournalStore');

/** 允许回滚的日志类型白名单 */
const JOURNAL_KINDS = new Set<string>([
    'frontmatter-field',
    'whole-file-before',
    'created-file',
    'append-marker',
]);

/** 落盘载荷 */
export interface SettlementJournalPayload {
    version: 1;
    chapterName: string;
    startedAt: number;
    entries: JournalEntry[];
    /**
     * 核心结算已提交。附加步骤（V2 关系/承诺/弧线）失败时日志可能残留，
     * 恢复入口看到该标记必须只清理、不回滚，避免把已提交结算退回。
     */
    committed?: boolean;
}

/**
 * 结算日志落盘服务（单章一个文件，避免并发章节互相覆盖）。
 */
export class SettlementJournalStore {
    /** 已在本次会话标记 committed 的章节（后续 save 必须保留标记，不能覆盖掉） */
    private readonly committedChapters = new Set<string>();

    /**
     * @param app - Obsidian 应用
     * @param project - 项目路径
     */
    constructor(
        private readonly app: App,
        private readonly project: string,
    ) {}

    /**
     * 落盘日志（条目为空时删除文件）。
     *
     * @param chapterName - 章节名
     * @param entries - 日志条目
     * @returns 完成 Promise
     */
    async save(chapterName: string, entries: readonly JournalEntry[]): Promise<void> {
        const path = this.pathOf(chapterName);
        if (entries.length === 0) {
            await this.clear(chapterName);
            return;
        }
        const payload: SettlementJournalPayload = {
            version: 1,
            chapterName,
            startedAt: Date.now(),
            entries: [...entries],
            ...(this.committedChapters.has(chapterName) ? { committed: true } : {}),
        };
        const dir = path.split('/').slice(0, -1).join('/');
        if (dir && !this.app.vault.getAbstractFileByPath(dir)) {
            await this.app.vault.createFolder(dir).catch(() => undefined); // silent-ok: 已存在时忽略
        }
        const existing = this.app.vault.getAbstractFileByPath(path);
        if (existing instanceof TFile) await this.app.vault.modify(existing, JSON.stringify(payload, null, 2));
        else await this.app.vault.create(path, JSON.stringify(payload, null, 2));
    }

    /**
     * 清理日志文件。
     *
     * @param chapterName - 章节名
     * @returns 完成 Promise
     */
    async clear(chapterName: string): Promise<void> {
        this.committedChapters.delete(chapterName);
        const path = this.pathOf(chapterName);
        const file = this.app.vault.getAbstractFileByPath(path);
        if (file instanceof TFile) await hardDeleteVaultPath(this.app, file.path);
    }

    /**
     * 标记核心结算已提交（后续附加步骤失败也不得回滚）。
     *
     * 优先改 JSON 内的 committed 标记；写失败时把文件改名 `.committed`，
     * 让它退出 `listPending`，至少不会被下次恢复误回滚。
     *
     * @param chapterName - 章节名
     * @returns 完成 Promise
     */
    async markCommitted(chapterName: string): Promise<void> {
        this.committedChapters.add(chapterName);
        const path = this.pathOf(chapterName);
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) return;
        try {
            const parsed = JSON.parse(await this.app.vault.read(file)) as SettlementJournalPayload;
            const payload: SettlementJournalPayload = { ...parsed, committed: true };
            await this.app.vault.modify(file, JSON.stringify(payload, null, 2));
        } catch (error) {
            log.warn('Failed to mark settlement journal committed; renaming to leave recovery set:', path, error);
            await this.app.vault.adapter.rename(path, `${path}.committed`).catch((renameError) => {
                log.warn('Failed to rename settlement journal; residual journal may still be rolled back:', path, renameError);
            });
        }
    }

    /**
     * 读取某章的残留日志。
     *
     * @param chapterName - 章节名
     * @returns 条目（无残留返回 null）
     */
    async load(chapterName: string): Promise<JournalEntry[] | null> {
        const path = this.pathOf(chapterName);
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) return null;
        try {
            const parsed = JSON.parse(await this.app.vault.read(file)) as SettlementJournalPayload;
            if (parsed.committed === true) {
                // 核心结算已提交，残留日志只清理不回滚
                await this.clear(chapterName).catch((error) => {
                    log.warn('Failed to clean residual journal of committed settlement:', path, error);
                });
                return null;
            }
            if (!Array.isArray(parsed.entries) || parsed.entries.length === 0) return null;
            // 日志来自 vault 文件，可能随下载/同步被伪造。回滚会对 path 做
            // 整文件覆盖/删除，必须和 FileTx 一样校验路径落在本项目内。
            const invalid = parsed.entries.find(entry => !this.isSafeEntry(entry));
            if (invalid) {
                log.warn('Settlement journal contains unsafe entries; renamed and rollback refused:', path, invalid);
                await this.app.vault.adapter.rename(path, `${path}.invalid`).catch((error) => {
                    log.warn('Failed to rename unsafe settlement journal; original kept:', path, error);
                });
                return null;
            }
            return parsed.entries;
        } catch { // silent-ok: 日志损坏按无残留处理（由调用方提示手动检查）
            return null;
        }
    }

    /** 条目结构 + 路径是否合法（必须落在当前项目内且不含逃逸段）。 */
    private isSafeEntry(entry: unknown): entry is JournalEntry {
        if (!entry || typeof entry !== 'object') return false;
        const e = entry as Partial<JournalEntry> & { kind?: unknown; path?: unknown };
        if (typeof e.kind !== 'string' || !JOURNAL_KINDS.has(e.kind)) return false;
        if (typeof e.path !== 'string') return false;
        if (!this.isPathInProject(e.path)) return false;
        if (e.kind === 'frontmatter-field') {
            return typeof (e as { field?: unknown }).field === 'string';
        }
        if (e.kind === 'whole-file-before') {
            return typeof (e as { before?: unknown }).before === 'string';
        }
        if (e.kind === 'append-marker') {
            return typeof (e as { marker?: unknown }).marker === 'string';
        }
        return true;
    }

    /** 路径必须位于 `${project}/` 下，且不能含绝对路径/盘符/`..`/`.`/NUL。 */
    private isPathInProject(path: string): boolean {
        const normalized = path.replace(/\\/g, '/');
        const prefix = `${String(this.project || '').replace(/\\/g, '/').replace(/\/+$/, '')}/`;
        if (prefix === '/') return false;
        if (!normalized.startsWith(prefix) || normalized.length <= prefix.length) return false;
        if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return false;
        if (normalized.includes('\0')) return false;
        return !normalized.split('/').some(segment => segment === '..' || segment === '.');
    }

    /**
     * 列出项目内所有残留结算日志。
     *
     * @returns 章节名列表
     */
    async listPending(): Promise<string[]> {
        const dir = `${this.project}/04-项目总控/事务`;
        const folder = this.app.vault.getAbstractFileByPath(dir);
        if (!folder || !Array.isArray((folder as { children?: unknown[] }).children)) return [];
        const pending: string[] = [];
        for (const child of (folder as unknown as { children: Array<{ path: string; name: string }> }).children) {
            if (!child.name.startsWith('结算回滚') || !child.name.endsWith('.json')) continue;
            const chapterName = child.name.replace(/^结算回滚[-_]?/, '').replace(/\.json$/, '');
            if (chapterName) pending.push(chapterName);
        }
        return pending;
    }

    /** 日志文件路径（按章区分，章名做安全化） */
    private pathOf(chapterName: string): string {
        const safe = String(chapterName || '未命名').replace(/[\\/:*?"<>|]/g, '_');
        return `${this.project}/04-项目总控/事务/结算回滚-${safe}.json`;
    }
}
