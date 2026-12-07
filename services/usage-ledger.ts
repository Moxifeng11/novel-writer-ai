/**
 * usage-ledger.ts — AI 调用用量账本（token / 耗时 / 状态）
 *
 * 此前只有“本步耗时/注入估算”，没有跨会话的真实 token 统计；用户无法回答
 * “这章花了多少 token、哪个模型用得最多、失败重试烧了多少”。这里在
 * AIApiClient 的三个入口统一记账，落盘到插件数据目录（不进用户 vault）。
 */
import type { App } from 'obsidian';
import { createLogger } from '@/shared/logger';
import { pluginDataFile } from '@/shared/paths';

const log = createLogger('UsageLedger');

/** 调用来源。 */
export type UsageSource = 'ai' | 'step' | 'unit' | 'agent' | 'document';

/** 单次调用记录。 */
export interface UsageRecord {
    id: string;
    at: number;
    source: UsageSource;
    /** 请求的模型名（fallback 后的实际模型暂不区分） */
    model: string;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    durationMs: number;
    status: 'ok' | 'error' | 'aborted';
    error?: string;
    /** 估算费用（元）；模型未配置单价时缺省（不计费） */
    costYuan?: number;
    /**
     * 计价快照（调用当时的单价与来源）。
     *
     * 查询/汇总只读这个快照，不按当前设置重新计价——否则用户改单价后历史费用会变。
     */
    pricing?: { inputPerM: number; outputPerM: number; source: 'user' | 'default' };
    /**
     * 流式响应未返回 usage 帧时置 true（DSH-20261113-25 ④）：
     * 0 token 是「未统计」而非「真实消耗为 0」，汇总/展示方据此区分。
     */
    usageUnavailable?: boolean;
    /** 可选上下文（项目 / 步骤） */
    project?: string;
    stepKey?: string;
}

/** 按模型聚合。 */
export interface UsageModelSummary {
    model: string;
    calls: number;
    okCalls: number;
    failedCalls: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    durationMs: number;
    /** 估算费用合计（元）；无单价记录按 0 计 */
    costYuan: number;
}

/** 按项目聚合（无归因的记录归入 `(未归因)` 一行）。 */
export interface UsageProjectSummary {
    project: string;
    calls: number;
    okCalls: number;
    failedCalls: number;
    totalTokens: number;
    durationMs: number;
    /** 估算费用合计（元）；无单价记录按 0 计 */
    costYuan: number;
}

/** 按来源聚合（ai/step/unit/agent/document）。 */
export interface UsageSourceSummary {
    source: UsageSource;
    calls: number;
    totalTokens: number;
    /** 估算费用合计（元）；无单价记录按 0 计 */
    costYuan: number;
}

/** 汇总结果。 */
export interface UsageSummary {
    totalCalls: number;
    okCalls: number;
    failedCalls: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    durationMs: number;
    /** 估算费用合计（元）；全部记录都未配置单价时为 0 */
    costYuan: number;
    byModel: UsageModelSummary[];
    /** 按项目聚合，token 总量降序；空 project 归 `(未归因)`。 */
    byProject: UsageProjectSummary[];
    /** 按来源聚合，token 总量降序。 */
    bySource: UsageSourceSummary[];
}

/**
 * 账本落盘路径（configDir 可能被用户改过，不能硬编码 .obsidian）。
 *
 * v4.76.0：改为走 shared/paths 的插件数据目录——`_onload` 用
 * `${vault.configDir}/${manifest.dir}` 注入，兼容自定义配置目录与 BRAT 插件文件夹名。
 *
 * @returns 插件数据目录下的账本文件路径
 */
function ledgerPath(): string {
    return pluginDataFile('usage-ledger.json');
}
const MAX_RECORDS = 500;

/**
 * 账本读取结果：区分「不存在 / 读失败 / 解析失败 / 正常」。
 *
 * 不能把损坏文件当空账本——随后 record() 的 flush 会整表覆盖写，
 * 用「当前内存里的少量记录」覆盖掉历史 token/费用数据。
 */
type LedgerReadResult =
    | { kind: 'missing' }
    | { kind: 'read-failed'; reason: string }
    | { kind: 'parse-failed'; raw: string; reason: string }
    | { kind: 'ok'; records: UsageRecord[] };

/**
 * 提取错误消息（日志与留档原因用）。
 *
 * @param error - 捕获到的异常
 * @returns 可读错误消息
 */
function describeError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

// ============================================================
// 调用归因 scope（Obsidian 单线程：用栈保存嵌套作用域即可）
// ============================================================

/** 一次 AI 调用群的归因信息（谁发起、哪个项目/步骤）。 */
export interface UsageScope {
    source?: UsageSource;
    project?: string;
    stepKey?: string;
}

const usageScopeStack: UsageScope[] = [];

/**
 * 进入一个用量归因作用域；返回退出函数（必须调用，建议 try/finally）。
 *
 * @param scope - 归因信息（source/project/stepKey）
 * @returns 退出函数
 *
 * @example
 * ```ts
 * const exit = pushUsageScope({ source: 'step', project, stepKey });
 * try { await callAI(...); } finally { exit(); }
 * ```
 */
export function pushUsageScope(scope: UsageScope): () => void {
    usageScopeStack.push(scope);
    return (): void => {
        const index = usageScopeStack.lastIndexOf(scope);
        if (index >= 0) usageScopeStack.splice(index, 1);
    };
}

/**
 * 当前生效的归因信息（栈顶；空栈返回空对象）。
 *
 * @returns 当前 scope
 */
export function currentUsageScope(): UsageScope {
    return usageScopeStack.length > 0 ? usageScopeStack[usageScopeStack.length - 1] : {};
}

/** 项目未归因（record.project 为空）时在 byProject 里使用的占位名。 */
const UNATTRIBUTED_PROJECT = '(未归因)';

function emptyModelSummary(model: string): UsageModelSummary {
    return {
        model,
        calls: 0,
        okCalls: 0,
        failedCalls: 0,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        durationMs: 0,
        costYuan: 0,
    };
}

function emptyProjectSummary(project: string): UsageProjectSummary {
    return {
        project,
        calls: 0,
        okCalls: 0,
        failedCalls: 0,
        totalTokens: 0,
        durationMs: 0,
        costYuan: 0,
    };
}

function emptySourceSummary(source: UsageSource): UsageSourceSummary {
    return {
        source,
        calls: 0,
        totalTokens: 0,
        costYuan: 0,
    };
}

/**
 * 汇总用量记录（纯函数，便于测试与 UI 复用）。
 *
 * 除总计与按模型分布外，还给出按项目与按来源两个维度：
 * - `byProject` 依赖调用方的 pushUsageScope 归因（step/unit/agent 三条链），
 *   未归因（project 为空）的记录统一归入 `(未归因)`，用于发现漏挂 scope 的调用点；
 * - `bySource` 按发起方（ai/step/unit/agent/document）聚合，看哪条链最烧 token。
 * 两个列表均按 totalTokens 降序。
 *
 * @param records - 记录列表
 * @returns 汇总结果
 *
 * @example
 * ```ts
 * const summary = summarizeUsage(ledger.list());
 * console.log(summary.totalTokens);
 * console.log(summary.costYuan); // 估算费用合计（元）；未配置单价的记录按 0 计
 * console.log(summary.byModel[0]?.model, summary.byModel[0]?.totalTokens);
 * console.log(summary.byProject[0]?.project, summary.byProject[0]?.calls);
 * console.log(summary.bySource.map((s) => `${s.source}:${s.calls}`).join(','));
 * ```
 */
/** 单日趋势点 */
export interface UsageTrendPoint {
    /** 日期键 YYYY-MM-DD */
    date: string;
    /** 当日 token 总量 */
    tokens: number;
    /** 当日估算费用（元） */
    costYuan: number;
    /** 当日调用次数 */
    calls: number;
}

/**
 * 按日聚合最近 N 天的趋势（缺数据的日期补 0，保证柱状图连续）。
 *
 * @param records - 用量记录
 * @param days - 天数（含今天，默认 14）
 * @param now - 当前时间戳（默认 Date.now）
 * @returns 按日期升序的趋势点
 */
export function dailyTrend(
    records: readonly UsageRecord[],
    days = 14,
    now: number = Date.now(),
): UsageTrendPoint[] {
    const span = Math.max(1, Math.floor(days));
    const buckets = new Map<string, UsageTrendPoint>();
    const dayKey = (at: number): string => {
        const date = new Date(at);
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    };
    for (let offset = span - 1; offset >= 0; offset -= 1) {
        const key = dayKey(now - offset * 24 * 60 * 60 * 1000);
        buckets.set(key, { date: key, tokens: 0, costYuan: 0, calls: 0 });
    }
    for (const record of records) {
        const key = dayKey(record.at);
        const bucket = buckets.get(key);
        if (!bucket) continue;
        bucket.tokens += record.totalTokens;
        bucket.costYuan += record.costYuan ?? 0;
        bucket.calls += 1;
    }
    return [...buckets.values()];
}

/**
 * 各模型最近一次计价来源（用户配置 / 默认参考价）。
 *
 * 只读记录里的价格快照，不按当前设置重算。
 *
 * @param records - 用量记录
 * @returns 模型 → 计价来源
 */
export function pricingSourceByModel(records: readonly UsageRecord[]): Record<string, 'user' | 'default'> {
    const sources: Record<string, 'user' | 'default'> = {};
    for (const record of records) {
        if (record.pricing?.source && !sources[record.model]) {
            sources[record.model] = record.pricing.source;
        }
    }
    return sources;
}

/**
 * 失败原因分类（AR77 缺陷 126）。
 *
 * 账本里每条失败记录都存了完整的 `error` 文本（如
 * `HTTP 401: Authentication Fails, Your api key: ****eSsg is invalid`），
 * 但界面只显示「N 失败」这个数字——用户看到 180 条失败却不知道原因。
 *
 * 这里把错误文本归成稳定类别，界面据此聚合展示「失败主要是哪几类」。
 * 只做**归类**，不改任何记录，也不推断服务端未给出的原因。
 */
export type UsageFailureKind =
    | 'auth'
    | 'key-locked'
    | 'quota'
    | 'timeout'
    | 'network'
    | 'rate-limit'
    | 'server'
    | 'aborted'
    | 'other';

/** 失败原因分类的展示顺序（越靠前越需要用户立刻处理） */
export const USAGE_FAILURE_ORDER: readonly UsageFailureKind[] = [
    'key-locked', 'auth', 'quota', 'rate-limit', 'timeout', 'network', 'server', 'aborted', 'other',
];

/**
 * 把一条失败记录的错误文本归类。
 *
 * 判据只看错误文本里的稳定片段，宁可归到 `other` 也不猜：
 * 猜错会让用户照着错误的指引去改配置。
 *
 * @param record - 用量记录
 * @returns 失败类别
 * @example
 * classifyUsageFailure({ status: 'error', error: 'HTTP 401: Authentication Fails' }) // 'auth'
 */
export function classifyUsageFailure(record: Pick<UsageRecord, 'status' | 'error'>): UsageFailureKind {
    if (record.status === 'aborted') return 'aborted';
    const text = String(record.error || '').toLowerCase();
    if (!text) return 'other';
    // 本地口令锁：请求在发出前就被拦下，与「服务端拒绝」是完全不同的处置
    // （用户要输口令，不是换密钥）。必须先于 auth 判定才能命中。
    if (/未解锁|口令框|session password|locked key/.test(text)) return 'key-locked';
    if (/401|403|authentication|unauthorized|invalid.*key|api key.*invalid/.test(text)) return 'auth';
    if (/insufficient|quota|balance|billing|credit/.test(text)) return 'quota';
    if (/429|rate limit|too many requests/.test(text)) return 'rate-limit';
    if (/timeout|timed out|etimedout|deadline/.test(text)) return 'timeout';
    if (/econnrefused|enotfound|network|fetch failed|dns|socket hang up/.test(text)) return 'network';
    if (/50[0-9]|internal server|bad gateway|service unavailable|overloaded/.test(text)) return 'server';
    return 'other';
}

/** 一类失败的聚合结果 */
export interface UsageFailureGroup {
    kind: UsageFailureKind;
    /** 该类的记录条数 */
    count: number;
    /** 代表性错误文本（取该类最近一条，供界面折叠展示） */
    sample: string;
}

/**
 * 按类别聚合失败记录。
 *
 * @param records - 用量记录（含成功记录，函数内部只取失败项）
 * @returns 按 {@link USAGE_FAILURE_ORDER} 排序的分组；无失败时为空数组
 * @example
 * summarizeUsageFailures(records)[0] // { kind: 'auth', count: 180, sample: 'HTTP 401: ...' }
 */
export function summarizeUsageFailures(records: readonly UsageRecord[]): UsageFailureGroup[] {
    const groups = new Map<UsageFailureKind, UsageFailureGroup>();
    for (const record of records) {
        if (record.status === 'ok') continue;
        const kind = classifyUsageFailure(record);
        const existing = groups.get(kind);
        if (existing) {
            existing.count++;
            // 保留最近一条（records 按时间倒序传入时即最新）
            if (!existing.sample && record.error) existing.sample = record.error;
        } else {
            groups.set(kind, { kind, count: 1, sample: String(record.error || '') });
        }
    }
    return USAGE_FAILURE_ORDER
        .filter(kind => groups.has(kind))
        .map(kind => groups.get(kind)!);
}

/**
 * 汇总用量记录（按模型 / 项目 / 来源）。
 *
 * @param records - 用量记录
 * @returns 汇总结果
 */
export function summarizeUsage(records: readonly UsageRecord[]): UsageSummary {
    const byModel = new Map<string, UsageModelSummary>();
    const byProject = new Map<string, UsageProjectSummary>();
    const bySource = new Map<UsageSource, UsageSourceSummary>();
    const summary: UsageSummary = {
        totalCalls: 0,
        okCalls: 0,
        failedCalls: 0,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        durationMs: 0,
        costYuan: 0,
        byModel: [],
        byProject: [],
        bySource: [],
    };
    for (const record of records) {
        summary.totalCalls += 1;
        summary.promptTokens += record.promptTokens;
        summary.completionTokens += record.completionTokens;
        summary.totalTokens += record.totalTokens;
        summary.durationMs += record.durationMs;
        // 未配置单价的记录 costYuan 缺省，按 0 计入费用合计
        summary.costYuan += record.costYuan ?? 0;
        if (record.status === 'ok') summary.okCalls += 1;
        else summary.failedCalls += 1;

        const key = record.model || '(unknown)';
        const model = byModel.get(key) ?? emptyModelSummary(key);
        model.calls += 1;
        if (record.status === 'ok') model.okCalls += 1;
        else model.failedCalls += 1;
        model.promptTokens += record.promptTokens;
        model.completionTokens += record.completionTokens;
        model.totalTokens += record.totalTokens;
        model.durationMs += record.durationMs;
        model.costYuan += record.costYuan ?? 0;
        byModel.set(key, model);

        // 按项目：project 缺失（未挂 scope 或链路未覆盖）时归入「未归因」桶
        const projectKey = record.project || UNATTRIBUTED_PROJECT;
        const project = byProject.get(projectKey) ?? emptyProjectSummary(projectKey);
        project.calls += 1;
        if (record.status === 'ok') project.okCalls += 1;
        else project.failedCalls += 1;
        project.totalTokens += record.totalTokens;
        project.durationMs += record.durationMs;
        project.costYuan += record.costYuan ?? 0;
        byProject.set(projectKey, project);

        // 按来源：source 由 client 兜底为 'ai'，必然有值
        const source = bySource.get(record.source) ?? emptySourceSummary(record.source);
        source.calls += 1;
        source.totalTokens += record.totalTokens;
        source.costYuan += record.costYuan ?? 0;
        bySource.set(record.source, source);
    }
    summary.byModel = [...byModel.values()].sort((a, b) => b.totalTokens - a.totalTokens);
    summary.byProject = [...byProject.values()].sort((a, b) => b.totalTokens - a.totalTokens);
    summary.bySource = [...bySource.values()].sort((a, b) => b.totalTokens - a.totalTokens);
    return summary;
}

/**
 * 用量账本。
 */
export class UsageLedger {
    private records: UsageRecord[] = [];
    private listeners = new Set<() => void>();
    private loaded = false;
    /** 并发 record 共享同一次 load，避免第二个调用在 loaded=true 时用空数组覆盖 */
    private loadPromise: Promise<void> | null = null;
    /** flush 串行链：并发 write 同一路径会互相覆盖旧快照 */
    private flushChain: Promise<void> = Promise.resolve();
    private seq = 0;
    /**
     * 只读保护原因：读取失败或损坏且无法留档时置位，禁止整表覆盖写。
     *
     * 历史教训：旧实现把读取失败当空账本（loaded=true + records=[]），
     * 下一次 AI 调用触发 flush 就用 1 条新记录覆盖了整个账本。
     */
    private writeBlockedReason: string | null = null;
    /** 只读保护告警只打一次，避免每次 AI 调用都刷日志 */
    private writeBlockedWarned = false;

    /**
     * @param app - Obsidian 应用实例（用于落盘；测试可传最小对象）
     */
    constructor(private readonly app?: App) {}

    /** 从磁盘加载（幂等；并发调用共享同一个 Promise）。 */
    async load(): Promise<void> {
        if (!this.app || this.loaded) return;
        if (!this.loadPromise) this.loadPromise = this.loadFromDisk();
        return this.loadPromise;
    }

    private async loadFromDisk(): Promise<void> {
        try {
            const adapter = this.app!.vault.adapter;
            const path = ledgerPath();
            const result = await this.readLedgerFile(adapter, path);
            if (result.kind === 'ok') {
                this.records = result.records.slice(-MAX_RECORDS);
                this.seq = this.records.length;
            } else if (result.kind === 'parse-failed') {
                const archived = await this.archiveCorruptLedger(adapter, path, result.raw);
                if (archived) {
                    log.warn('用量账本损坏，已留档并重建:', result.reason);
                } else {
                    this.writeBlockedReason = result.reason;
                    log.warn('用量账本损坏且无法留档，已禁止写入以免覆盖原账本:', result.reason);
                }
            } else if (result.kind === 'read-failed') {
                this.writeBlockedReason = result.reason;
                log.warn('用量账本读取失败，已禁止写入以免覆盖原账本:', result.reason);
            }
        } catch (error) {
            this.writeBlockedReason = describeError(error);
            log.warn('用量账本读取失败，已禁止写入以免覆盖原账本:', error);
        } finally {
            this.loaded = true;
        }
    }

    /**
     * 读取并校验账本文件，区分「不存在 / 读失败 / 解析失败 / 正常」。
     *
     * @param adapter - Obsidian 数据目录适配器
     * @param path - 账本文件路径
     * @returns 读取结果（解析失败时带原始文本，供调用方留档）
     */
    private async readLedgerFile(adapter: App['vault']['adapter'], path: string): Promise<LedgerReadResult> {
        if (!(await adapter.exists(path))) return { kind: 'missing' };
        let raw: string;
        try {
            raw = await adapter.read(path);
        } catch (error) {
            return { kind: 'read-failed', reason: describeError(error) };
        }
        let parsed: unknown;
        try {
            parsed = JSON.parse(raw);
        } catch (error) {
            return { kind: 'parse-failed', raw, reason: `JSON 解析失败：${describeError(error)}` };
        }
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            return { kind: 'parse-failed', raw, reason: '结构非法：账本不是普通对象' };
        }
        const records = (parsed as { records?: unknown }).records;
        if (!Array.isArray(records) || records.some(entry => typeof entry !== 'object' || entry === null)) {
            return { kind: 'parse-failed', raw, reason: '结构非法：records 不是记录数组' };
        }
        return { kind: 'ok', records: records as UsageRecord[] };
    }

    /**
     * 把损坏的账本原文留档为同目录 `.corrupt-<时间戳>.json`。
     *
     * 优先 rename（原子、不占额外空间）；rename 失败时回退复制原文。
     * 两者都失败返回 false，调用方据此停止写盘，保护原文件不被覆盖。
     *
     * @param adapter - Obsidian 数据目录适配器
     * @param path - 账本文件路径
     * @param raw - 损坏的原始文本
     * @returns 是否成功留档
     */
    private async archiveCorruptLedger(adapter: App['vault']['adapter'], path: string, raw: string): Promise<boolean> {
        const backupPath = `${path}.corrupt-${Date.now()}.json`;
        try {
            await adapter.rename(path, backupPath);
            return true;
        // silent-ok: 重命名失败回退复制留档；复制也失败时由调用方禁止写盘
        } catch (error) {
            log.warn('用量账本留档重命名失败，改为复制原文件:', error);
        }
        try {
            // write-entry-allow: 损坏账本留档，JSON 位于插件数据目录，不在 vault 索引。
            await adapter.write(backupPath, raw);
            return true;
        // silent-ok: 留档失败不吞记录，由调用方置只读保护阻断后续写盘
        } catch (error) {
            log.warn('用量账本留档复制失败:', error);
            return false;
        }
    }

    /**
     * 记录一次调用。
     *
     * @param record - 不含 id 的记录
     * @returns 完整记录
     */
    async record(record: Omit<UsageRecord, 'id'>): Promise<UsageRecord> {
        await this.load();
        this.seq += 1;
        const full: UsageRecord = { ...record, id: `usage_${this.seq}` };
        this.records.push(full);
        if (this.records.length > MAX_RECORDS) {
            this.records = this.records.slice(-MAX_RECORDS);
        }
        for (const listener of this.listeners) {
            try { listener(); } catch { /* 监听器异常不影响记账 */ }
        }
        void this.flush();
        return full;
    }

    /**
     * 最近记录（新在前）。
     *
     * @param limit - 数量上限
     * @returns 记录数组
     */
    list(limit = 100): UsageRecord[] {
        return [...this.records].reverse().slice(0, limit);
    }

    /**
     * 汇总。
     *
     * @param limit - 参与汇总的最近记录数
     * @returns 汇总结果
     */
    summary(limit = MAX_RECORDS): UsageSummary {
        return summarizeUsage(this.list(limit));
    }

    /**
     * 订阅变更（UI 刷新用）。
     *
     * @param listener - 变更回调
     * @returns 取消订阅函数
     */
    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }

    /** 清空账本。 */
    async clear(): Promise<void> {
        this.records = [];
        this.seq = 0;
        await this.flush();
    }

    /** 落盘（失败只记日志；并发调用串行执行，避免旧快照覆盖新记录）。 */
    async flush(): Promise<void> {
        if (!this.app) return;
        const run = this.flushChain.then(() => this.flushNow());
        this.flushChain = run.catch(() => undefined);
        return run;
    }

    private async flushNow(): Promise<void> {
        if (this.writeBlockedReason) {
            if (!this.writeBlockedWarned) {
                this.writeBlockedWarned = true;
                log.warn('用量账本处于只读保护状态，已跳过写入以免覆盖原账本:', this.writeBlockedReason);
            }
            return;
        }
        try {
            const adapter = this.app!.vault.adapter;
            const path = ledgerPath();
            const dir = path.substring(0, path.lastIndexOf('/'));
            if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
            // write-entry-allow: 用量账本是 JSON，位于插件数据目录，不在 vault 索引。
            await adapter.write(path, JSON.stringify({ version: 1, records: this.records }));
        // silent-ok: 用量记录保留内存，下次 record 触发 flush 重试（usage-ledger.ts:400-411）
        } catch (error) {
            log.warn('用量账本写入失败:', error);
        }
    }
}

let ledger: UsageLedger | null = null;

/**
 * 获取全局用量账本（懒加载单例）。
 *
 * @param app - Obsidian 应用实例
 * @returns 账本实例
 */
export function getUsageLedger(app?: App): UsageLedger {
    if (!ledger) ledger = new UsageLedger(app);
    else if (app && !ledger['app']) ledger = new UsageLedger(app);
    return ledger;
}

/** 测试用：重置单例。 */
export function resetUsageLedger(): void {
    ledger = null;
}
