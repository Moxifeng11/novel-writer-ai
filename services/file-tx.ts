/**
 * file-tx.ts — 文件事务服务（暂存 → 写入 → 提交 → 清理；中断可回滚）
 *
 * 借鉴催更姬 infrastructure/persistence 的事务语义。用于「一次操作写多个文件」
 * 的场景（版本保存、批量重命名、索引重建等），避免写一半留下不一致状态。
 *
 * 日志位置：`<项目>/04-项目总控/事务/<txId>.json`。插件启动时调用 recover()
 * 把上次中断的 staged 事务回滚掉。
 */

import { App, TFile } from 'obsidian';
import { createLogger } from '@/shared/logger';
import { pjTxDir } from '@/shared/paths';
import {
    createJournal,
    describeJournal,
    FILE_TX_VERSION,
    markCommitted,
    needsRollback,
    parseJournalFile,
    rollbackPlan,
    type FileTxJournal,
    type FileTxJournalFile,
    type FileTxOp,
} from '@/shared/file-tx-model';
import { hardDeleteVaultPath } from '@/shared/file-removal';
import { withWriteLocks } from '@/shared/write-lock';

const log = createLogger('FileTx');

/** 待写入的变更（before 由服务读取，调用方只需给目标内容） */
export interface FileTxWrite {
    path: string;
    content: string;
}

/**
 * 文件事务服务。
 */
export class FileTxService {
    private readonly app: App;

    constructor(app: App) {
        this.app = app;
    }

    /**
     * 原子写入多个文件：失败时自动回滚已写入的部分。
     *
     * @param project - 项目路径（决定日志目录）
     * @param writes - 目标文件与内容
     * @returns 事务日志（已提交）
     */
    async run(project: string, writes: readonly FileTxWrite[]): Promise<FileTxJournal> {
        // 所有目标先取得同一组路径锁，再在锁内重读 before、写事务日志和应用更改。
        // 这样调用方即使在外部准备了快照，也不会被本事务用旧内容覆盖。
        const paths = [...new Set(writes.map((write) => write.path))].sort();
        return withWriteLocks(paths, () => this.runLocked(project, writes));
    }

    /**
     * 在调用方已持有目标路径锁时执行事务。
     *
     * 用于「读最新内容 → 内存合并 → 事务写回」必须在同一临界区的场景
     * （如蒸馏回写读取多张实体卡后再写权威表）。调用方必须对 writes 的全部路径
     * 使用 `withWriteLocks`，否则会与其它写入者竞争。
     *
     * @param project - 项目路径（决定日志目录）
     * @param writes - 目标文件与内容
     * @returns 事务日志（已提交）
     * @example
     * await withWriteLocks(paths, () => new FileTxService(app).runLocked(project, writes));
     */
    async runLocked(project: string, writes: readonly FileTxWrite[]): Promise<FileTxJournal> {
        const ops: FileTxOp[] = [];
        for (const write of writes) {
            ops.push({ path: write.path, content: write.content, before: await this.readBefore(write.path) });
        }
        let journal = createJournal(ops);
        await this.writeJournal(project, journal);
        try {
            for (const op of journal.ops) {
                await this.writeFile(op.path, op.content);
            }
            journal = markCommitted(journal);
            await this.writeJournal(project, journal);
            await this.removeJournal(project, journal);
            return journal;
        } catch (error) {
            log.error('文件事务失败，开始回滚:', describeJournal(journal), error);
            await this.rollback(journal);
            await this.removeJournal(project, journal);
            throw error;
        }
    }

    /**
     * 启动恢复：把上次中断（staged）的事务回滚掉。
     *
     * @param project - 项目路径
     * @returns 回滚的事务数
     */
    async recover(project: string): Promise<number> {
        const txDir = pjTxDir(project);
        const adapter = this.app.vault.adapter;
        // 事务日志是 .json，故意走 adapter 避免进入 vault 索引；
        // 因此不能遍历 TFolder.children（那里只有 .md），必须用 adapter.list 看磁盘。
        if (!(await adapter.exists(txDir))) return 0;
        let journalPaths: string[] = [];
        try {
            const listing = await adapter.list(txDir);
            journalPaths = listing.files.filter(path => path.endsWith('.json'));
        } catch (error) {
            log.warn('读取事务日志目录失败:', txDir, error);
            return 0;
        }

        let recovered = 0;
        for (const journalPath of journalPaths) {
            let content = '';
            try {
                content = await adapter.read(journalPath);
            } catch (error) {
                log.warn('读取事务日志失败，保留原文件:', journalPath, error);
                continue;
            }
            const journal = parseJournalFile(content);
            if (!journal) {
                // 无法解析的半截日志：改名留档（删除会丢掉唯一回滚线索）
                await adapter.rename(journalPath, `${journalPath}.invalid`).catch((error) => {
                    log.warn('损坏事务日志改名失败，保留原文件:', journalPath, error);
                });
                continue;
            }
            if (!this.isJournalSafeForProject(journal, project)) {
                // vault 可能来自下载/共享/同步：日志内容不可信。旧实现直接按 op.path
                // 回滚，可被伪造 `../` 写到 vault 之外。非法日志只留档，绝不执行回滚。
                log.warn('事务日志路径越界或格式非法，已改名留档，不执行回滚:', journal.id);
                await adapter.rename(journalPath, `${journalPath}.invalid`).catch((error) => {
                    log.warn('非法事务日志改名失败，保留原文件:', journalPath, error);
                });
                continue;
            }
            if (needsRollback(journal)) {
                // 崩溃后、下次启动恢复前，用户/同步工具可能已经改了同一文件。
                // 旧实现无条件用 before 覆盖，会把用户新内容吞掉；先逐文件比对
                // 「磁盘当前内容」与日志记录的 after，任一冲突则整单不执行。
                const conflicts = await this.findRollbackConflicts(journal);
                if (conflicts.length > 0) {
                    log.warn('FileTx rollback skipped: external changes detected; journal kept as .conflict:', journal.id, conflicts);
                    await adapter.rename(journalPath, `${journalPath}.conflict`).catch((error) => {
                        log.warn('Failed to rename conflicting FileTx journal; original kept:', journalPath, error);
                    });
                    continue;
                }
                log.warn('回滚中断事务:', describeJournal(journal));
                await this.rollback(journal);
                recovered += 1;
            }
            await hardDeleteVaultPath(this.app, journalPath);
        }
        return recovered;
    }

    /**
     * 事务日志是否只涉及本项目内的文件。
     *
     * 日志来自 vault 文件，不能信任：路径必须落在 `${project}/` 下，
     * 且 id 必须符合 createTxId 的格式（否则 removeJournal 也能拼出越界路径）。
     */
    private isJournalSafeForProject(journal: FileTxJournal, project: string): boolean {
        // id 会参与 removeJournal 拼路径：只允许无分隔符/无点的文件名安全字符。
        if (!/^[A-Za-z0-9_-]+$/.test(journal.id)) return false;
        const prefix = `${String(project || '').replace(/\\/g, '/').replace(/\/+$/, '')}/`;
        if (prefix === '/') return false;
        return journal.ops.every((op) => {
            if (!op || typeof op.path !== 'string' || typeof op.content !== 'string') return false;
            if (op.before !== null && typeof op.before !== 'string') return false;
            const path = op.path.replace(/\\/g, '/');
            if (!path.startsWith(prefix) || path.length <= prefix.length) return false;
            if (path.startsWith('/') || /^[A-Za-z]:/.test(path)) return false;
            if (path.includes('\0') || path.split('/').some(segment => segment === '..' || segment === '.')) return false;
            return true;
        });
    }

    /**
     * 找出「磁盘内容既不是 after 也不是 before」的文件。
     *
     * 这些文件在崩溃后被外部改过，回滚会覆盖用户新内容；调用方应整单放弃。
     *
     * @param journal - 待回滚事务
     * @returns 冲突路径；无冲突返回空数组
     */
    private async findRollbackConflicts(journal: FileTxJournal): Promise<string[]> {
        const conflicts: string[] = [];
        for (const op of journal.ops) {
            let current: string | null;
            try {
                current = await this.readCurrent(op.path);
            } catch (error) {
                log.warn('Failed to read FileTx target; treating as conflict:', op.path, error);
                conflicts.push(`${op.path} (read failed)`);
                continue;
            }
            // 已是 after：事务写入了该文件，回滚安全；已是 before 或两边都不存在：无需回滚。
            if (current === op.content) continue;
            if (current === op.before) continue;
            if (op.before === null && current === null) continue;
            conflicts.push(op.path);
        }
        return conflicts;
    }

    /** 读取磁盘当前内容（不存在返回 null）；统一走 adapter，避免 vault 缓存掩盖外部修改。 */
    private async readCurrent(path: string): Promise<string | null> {
        const adapter = this.app.vault.adapter;
        if (!(await adapter.exists(path))) return null;
        return adapter.read(path);
    }

    /** 读取文件原内容（不存在返回 null）。非 .md 走 adapter，与既有写入口径一致。 */
    private async readBefore(path: string): Promise<string | null> {
        if (!path.endsWith('.md')) {
            const adapter = this.app.vault.adapter;
            if (!(await adapter.exists(path))) return null;
            return adapter.read(path);
        }
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) return null;
        return this.app.vault.read(file);
    }

    /** 写单个文件（不存在则创建）。非 .md 走 adapter，避免版本 JSON 进入 vault 索引。 */
    private async writeFile(path: string, content: string): Promise<void> {
        if (!path.endsWith('.md')) {
            const adapter = this.app.vault.adapter;
            const parent = path.split('/').slice(0, -1).join('/');
            if (parent && !(await adapter.exists(parent))) {
                await this.app.vault.createFolder(parent).catch(() => undefined);
            }
            await adapter.write(path, content); // write-entry-allow: 事务日志/版本 JSON 属索引外文件，与既有写入口径一致
            return;
        }
        const existing = this.app.vault.getAbstractFileByPath(path);
        if (existing instanceof TFile) {
            await this.app.vault.modify(existing, content);
            return;
        }
        await this.ensureParent(path);
        await this.app.vault.create(path, content);
    }

    /** 确保父目录存在 */
    private async ensureParent(path: string): Promise<void> {
        const parts = path.split('/');
        parts.pop();
        let current = '';
        for (const part of parts) {
            current = current ? `${current}/${part}` : part;
            if (!this.app.vault.getAbstractFileByPath(current)) {
                await this.app.vault.createFolder(current);
            }
        }
    }

    /** 按日志回滚 */
    private async rollback(journal: FileTxJournal): Promise<void> {
        for (const step of rollbackPlan(journal)) {
            if (!step.path.endsWith('.md')) {
                const adapter = this.app.vault.adapter;
                if (step.content === null) {
                    if (await adapter.exists(step.path)) await adapter.remove(step.path);
                } else {
                    await adapter.write(step.path, step.content); // write-entry-allow: 事务日志/版本 JSON 属索引外文件，与既有写入口径一致
                }
                continue;
            }
            const file = this.app.vault.getAbstractFileByPath(step.path);
            if (step.content === null) {
                if (file instanceof TFile) await hardDeleteVaultPath(this.app, file.path);
                continue;
            }
            if (file instanceof TFile) {
                await this.app.vault.modify(file, step.content);
            } else {
                await this.ensureParent(step.path);
                await this.app.vault.create(step.path, step.content);
            }
        }
    }

    /** 写事务日志 */
    private async writeJournal(project: string, journal: FileTxJournal): Promise<void> {
        const path = `${pjTxDir(project)}/${journal.id}.json`;
        const payload: FileTxJournalFile = { version: FILE_TX_VERSION, journal };
        await this.writeFile(path, JSON.stringify(payload, null, 2) + '\n');
    }

    /** 删除事务日志（失败不阻断：下次 recover 会当 staged 回滚） */
    private async removeJournal(project: string, journal: FileTxJournal): Promise<void> {
        // 日志是 adapter 写的 .json，vault 索引里没有 TFile；直接按路径删。
        await hardDeleteVaultPath(this.app, `${pjTxDir(project)}/${journal.id}.json`).catch((error) => { // silent-ok: 清理失败不阻断本次事务
            log.warn('删除事务日志失败，下次启动 recover 会重试:', journal.id, error); // silent-ok: 清理失败不阻断本次事务
        });
    }
}
