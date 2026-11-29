/**
 * settlement-journal.ts — 结算回滚日志（run 级）
 *
 * 背景：旧回滚只恢复 frontmatter 字段与删除新建文件，关系/伏笔/时间线/成长/账本
 * 这些「追加类写入」全部回滚不到 → hasPartialFailure 时留下半套数据。
 *
 * 三类条目（见 docs/design/g1-authority-decisions.md §2.2）：
 * - frontmatter-field：恢复字段原值
 * - whole-file-before：恢复整份文件前值（关系状态/伏笔库/时间线/承诺账本/弧线）
 * - append-marker：精确移除本次追加的内容（成长行/账本片段/互信息行/行为日志行）
 *
 * 关键：append-marker 只删自己写的那一段，不回退整文件——
 * 结算期间用户或其它入口的合法写入不会被误伤。
 */

import { createLogger } from '@/shared/logger';

const log = createLogger('SettlementJournal');

/**
 * 结算日志条目。
 */
export type JournalEntry =
    // before 保留原类型：list 字段（涉及人物/持有物品）回滚成字符串会让 YAML 类型漂移
    | { kind: 'frontmatter-field'; path: string; field: string; before: unknown }
    | { kind: 'whole-file-before'; path: string; before: string }
    | { kind: 'created-file'; path: string }
    | { kind: 'append-marker'; path: string; marker: string; field?: string };

/**
 * 文件读写端口。
 */
export interface JournalFilePort {
    read(path: string): Promise<string>;
    write(path: string, content: string): Promise<void>;
    exists(path: string): Promise<boolean>;
    delete(path: string): Promise<void>;
}

/**
 * frontmatter 端口。
 */
export interface JournalFrontmatterPort {
    /**
     * 读取单个字段的当前值
     *
     * @param path - 路径
     * @param field - 字段
     * @returns 文本结果
     */
    readField(path: string, field: string): Promise<string>;
    /**
     * 把字段恢复为指定值
     *
     * @param path - 路径
     * @param field - 字段
     * @param value - 值
     */
    restoreField(path: string, field: string, value: unknown): Promise<void>;
}

/**
 * 回滚报告。
 */
export interface RollbackReport {
    reverted: number;
    failed: number;
    failures: Array<{ entry: JournalEntry; error: string }>;
    /** 剩余恢复条目无法持久化，必须保留原日志/标记 partial */
    persistenceFailed?: boolean;
}

/**
 * 结算日志：记录并支持回滚。
 */
export class SettlementJournal {
    private entries: JournalEntry[] = [];
    private durable: boolean;

    constructor(options: { durable?: boolean } = {}) {
        this.durable = options.durable === true;
    }
    /** 日志变化回调（落盘用；生产接入需同步完成后才允许目标写入） */
    private changeSink: ((entries: JournalEntry[]) => Promise<void>) | null = null;
    /** 同步入口里启动的持久化任务；结算退出/回滚前需等待完成 */
    private pendingChanges: Promise<void> = Promise.resolve();
    private persistenceFailedValue = false;
    private persistenceErrorMessage = '';
    /** 同一文件只保留第一份前值（后续写入不覆盖回滚点） */
    private wholeFileSeen = new Set<string>();
    private fieldSeen = new Set<string>();
    private markerSeen = new Set<string>();

    /**
     * 注册日志变化回调（结算过程中实时落盘）。
     *
     * @param sink - 回调（收到当前全部条目）
     */
    setChangeSink(sink: ((entries: JournalEntry[]) => Promise<void>) | null): void {
        this.changeSink = sink;
        this.durable = sink !== null;
        if (this.durable && this.entries.length > 0) this.notifyChange();
    }

    /** 等待所有已排队的日志快照持久化完成。 */
    async flushChanges(): Promise<void> {
        await this.pendingChanges;
    }

    /** 等待并要求本次快照已可靠持久化；失败时调用方不得继续写目标数据。 */
    async ensureDurable(): Promise<void> {
        await this.flushChanges();
        if (this.durable && this.persistenceFailedValue) {
            throw new Error(`结算恢复日志未能持久化：${this.persistenceErrorMessage || 'unknown error'}`);
        }
    }

    /** 当前日志快照是否有持久化失败（写前失败时调用方必须中止目标写）。 */
    get persistenceFailed(): boolean {
        return this.persistenceFailedValue;
    }

    /** 最近一次日志持久化错误 */
    get persistenceError(): string {
        return this.persistenceErrorMessage;
    }

    /**
     * 导出当前条目（供落盘）。
     *
     * @returns 条目副本
     */
    snapshot(): JournalEntry[] {
        return [...this.entries];
    }

    /**
     * 由落盘条目恢复日志（崩溃恢复用）。
     *
     * @param entries - 条目
     * @returns 结算日志实例
     */
    static fromSnapshot(entries: readonly JournalEntry[]): SettlementJournal {
        const journal = new SettlementJournal();
        journal.entries = [...entries];
        journal.wholeFileSeen = new Set(entries
            .filter((entry): entry is Extract<JournalEntry, { kind: 'whole-file-before' }> => entry.kind === 'whole-file-before')
            .map((entry) => entry.path));
        journal.fieldSeen = new Set(entries
            .filter((entry): entry is Extract<JournalEntry, { kind: 'frontmatter-field' }> => entry.kind === 'frontmatter-field')
            .map((entry) => `${entry.path}\u0000${entry.field}`));
        journal.markerSeen = new Set(entries
            .filter((entry): entry is Extract<JournalEntry, { kind: 'append-marker' }> => entry.kind === 'append-marker')
            .map((entry) => `${entry.path}\u0000${entry.field ?? ''}\u0000${entry.marker.trim()}`));
        return journal;
    }

    get size(): number {
        return this.entries.length;
    }

    get isEmpty(): boolean {
        return this.entries.length === 0;
    }

    /**
     * 记录字段级变更。
     *
     * @param path - 路径
     * @param field - 字段名
     * @param before - 变更前内容
     */
    recordField(path: string, field: string, before: unknown): void {
        const key = `${path}\u0000${field}`;
        if (this.fieldSeen.has(key)) return;
        this.fieldSeen.add(key);
        this.entries.push({ kind: 'frontmatter-field', path, field, before });
        this.notifyChange();
    }

    /**
     * 记录整文件变更。
     *
     * @param path - 路径
     * @param before - 变更前内容
     */
    recordWholeFile(path: string, before: string): void {
        if (this.wholeFileSeen.has(path)) return;
        this.wholeFileSeen.add(path);
        this.entries.push({ kind: 'whole-file-before', path, before });
        this.notifyChange();
    }

    /**
     * 记录追加变更。
     *
     * D3-15：同一段文本可能被追加到同一文件的**不同 frontmatter 字段**
     * （如「已知信息」与「持有物品」都写「铜牌（第1章）」）。去重键与回滚都必须
     * 带字段，否则只登记一条、回滚也只删第一处。
     *
     * @param path - 路径
     * @param marker - 标记
     * @param field - frontmatter 字段名（连续性账本追加时传）
     */
    recordAppend(path: string, marker: string, field?: string): void {
        const normalized = marker.trim();
        if (!normalized) return;
        const key = `${path}\u0000${field ?? ''}\u0000${normalized}`;
        if (this.markerSeen.has(key)) return;
        this.markerSeen.add(key);
        this.entries.push({ kind: 'append-marker', path, marker: normalized, field });
        this.notifyChange();
    }

    /**
     * 记录本次新建文件；事务回滚删除失败时能重试清理。
     *
     * @param path - 本次新建的文件路径
     */
    recordCreatedFile(path: string): void {
        if (this.entries.some((entry) => entry.kind === 'created-file' && entry.path === path)) return;
        this.entries.push({ kind: 'created-file', path });
        this.notifyChange();
    }

    /** 通知日志变化；持久化排队且失败状态可被写前检查发现 */
    private notifyChange(): void {
        if (!this.changeSink) return;
        const snapshot = this.snapshot();
        if (!this.durable) return;
        this.pendingChanges = this.pendingChanges
            .then(async () => {
                if (this.persistenceFailedValue) throw new Error('前一条回滚日志快照未能持久化');
                await this.changeSink?.(snapshot);
            })
            .catch((error: unknown) => {
                this.persistenceFailedValue = true;
                this.persistenceErrorMessage = error instanceof Error ? error.message : String(error);
                log.error('[SettlementJournal] 回滚日志持久化失败:', this.persistenceErrorMessage);
            });
    }

    /**
     * 按逆序回滚；单条失败不影响其余条目，但会计入 failed 供调用方告警
     *
     * @param fs - 文件系统端口
     * @param frontmatter - frontmatter
      * @returns RollbackReport 实例
     */
    async rollback(fs: JournalFilePort, frontmatter: JournalFrontmatterPort): Promise<RollbackReport> {
        await this.flushChanges();
        const report: RollbackReport = { reverted: 0, failed: 0, failures: [] };
        const failedEntries: JournalEntry[] = [];
        for (let i = this.entries.length - 1; i >= 0; i--) {
            const entry = this.entries[i];
            try {
                if (entry.kind === 'created-file') {
                    if (await fs.exists(entry.path)) await fs.delete(entry.path);
                } else if (entry.kind === 'frontmatter-field') {
                    await frontmatter.restoreField(entry.path, entry.field, entry.before);
                } else if (entry.kind === 'whole-file-before') {
                    await fs.write(entry.path, entry.before);
                } else {
                    if (!(await fs.exists(entry.path))) {
                        report.reverted++;
                        continue;
                    }
                    const current = await fs.read(entry.path);
                    const next = removeMarkerOnce(current, entry.marker, entry.field);
                    if (next !== current) await fs.write(entry.path, next);
                }
                report.reverted++;
            } catch (e) {
                const message = e instanceof Error ? e.message : String(e);
                log.warn(`[SettlementJournal] 回滚条目失败（${entry.kind} ${entry.path}）:`, message);
                report.failed++;
                report.failures.push({ entry, error: message });
                failedEntries.unshift(entry);
            }
        }
        this.entries = failedEntries;
        this.wholeFileSeen = new Set(failedEntries
            .filter((entry): entry is Extract<JournalEntry, { kind: 'whole-file-before' }> => entry.kind === 'whole-file-before')
            .map((entry) => entry.path));
        this.fieldSeen = new Set(failedEntries
            .filter((entry): entry is Extract<JournalEntry, { kind: 'frontmatter-field' }> => entry.kind === 'frontmatter-field')
            .map((entry) => `${entry.path}\u0000${entry.field}`));
        this.markerSeen = new Set(failedEntries
            .filter((entry): entry is Extract<JournalEntry, { kind: 'append-marker' }> => entry.kind === 'append-marker')
            .map((entry) => `${entry.path}\u0000${entry.field ?? ''}\u0000${entry.marker.trim()}`));

        if (this.durable) {
            try {
                if (failedEntries.length === 0) await this.changeSink?.([]);
                else await this.changeSink?.(failedEntries);
            } catch (error) {
                this.persistenceFailedValue = true;
                this.persistenceErrorMessage = error instanceof Error ? error.message : String(error);
                report.persistenceFailed = true;
                log.error('[SettlementJournal] 回滚后日志更新失败:', this.persistenceErrorMessage);
            }
        }
        await this.flushChanges();
        report.persistenceFailed = this.persistenceFailedValue || report.persistenceFailed === true;
        return report;
    }
}

/**
 * 从内容里移除第一次出现的 marker。
 *
 * 支持两种形态：
 * - 整行标记（成长/互信息/行为日志）：按行精确匹配，去掉整行（含其换行）
 * - 行内片段（连续性账本「；值（第N章）」）：删掉 marker 文本，并清理残留分隔符
 * @param content - 内容
 * @param marker - 标记
 * @param field - 指定 frontmatter 字段时只在该字段值内移除（D3-15）
 * @returns 文本结果
 */
export function removeMarkerOnce(content: string, marker: string, field?: string): string {
    // D3-15：同一段文本可能出现在同文件的不同字段；带字段时只改该字段，
    // 否则回滚可能删到另一个字段的合法内容。
    if (field) {
        const fm = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (fm) {
            const fmBody = fm[1];
            const lines = fmBody.split('\n');
            const idx = lines.findIndex((line) => line.startsWith(`${field}:`));
            if (idx >= 0) {
                const prefix = `${field}:`;
                const valuePart = lines[idx].slice(prefix.length);
                const cleaned = removeMarkerOnce(valuePart, marker);
                if (cleaned !== valuePart) {
                    lines[idx] = `${prefix}${cleaned.trim() === '' ? '' : cleaned}`;
                    const start = fm[0].indexOf(fmBody);
                    return content.slice(0, start) + lines.join('\n') + content.slice(start + fmBody.length);
                }
            }
            return content;
        }
    }
    const lines = content.split('\n');
    const exactLineIdx = lines.findIndex(line => line.trim() === marker);
    if (exactLineIdx >= 0) {
        lines.splice(exactLineIdx, 1);
        return lines.join('\n');
    }
    const idx = content.indexOf(marker);
    if (idx < 0) return content;
    let before = content.slice(0, idx);
    let after = content.slice(idx + marker.length);
    // 清理连续性账本的分隔符：'；值（第N章）；下一项' → '；下一项'
    if (before.endsWith('；') && after.startsWith('；')) {
        after = after.slice(1);
    } else if (before.endsWith('；') && !after.trim()) {
        before = before.slice(0, -1);
    } else if (!before.trim() && after.startsWith('；')) {
        // 字段值首项被删：'已知信息: ；密道' → '已知信息: 密道'
        after = after.slice(1);
    }
    return `${before}${after}`;
}
