/**
 * fact-index-manager.ts — 事实索引 + 待确认队列
 * 对应 spec: story-quality-closed-loop-optimization Task 11。
 *
 * 核心访问控制约束（AC-7）：
 * AI 提取的事实（正文生成 / co-writer 接受）必须先经用户确认才写正式库；
 * 未确认事实绝不进入正式世界观 / 人物库——只有 confirm 才调用 writer.writeFact。
 *
 * 设计：
 * - 注入式 FactStoragePort（落盘，vault 无关可测）+ FactWriter（写正式库）
 * - 纯逻辑队列管理，零 AI、零 Obsidian 依赖
 */

/** 事实类别 */
export type FactCategory = 'character' | 'world' | 'plot';

/** 事实状态 */
export type FactStatus = 'pending' | 'confirmed' | 'ignored';

/** 待确认事实 */
export interface PendingFact {
    id: string;
    category: FactCategory;
    name: string;
    content: string;
    source: string;
    chapter?: number;
    sceneNum?: number;
    createdAt: number;
    status: FactStatus;
}

/** 已确认事实 */
export interface ConfirmedFact {
    id: string;
    category: FactCategory;
    name: string;
    content: string;
    source: string;
    confirmedAt: number;
}

/** 落盘数据结构 */
export interface PersistedFactIndex {
    version: number;
    pending: PendingFact[];
    confirmed: ConfirmedFact[];
    updatedAt: number;
}

/** 落盘端口（vault 无关，可注入 mock） */
export interface FactStoragePort {
    load(): Promise<PersistedFactIndex | null>;
    save(data: PersistedFactIndex): Promise<void>;
}

/** 写正式库端口（确认时调用；世界观 / 人物库写入由调用方实现） */
export interface FactWriter {
    writeFact(fact: PendingFact): Promise<void>;
    /**
     * 撤销一次已写入的事实（可选）。
     *
     * confirm 是「先写正式库、再落索引」的两步操作：索引落盘失败时，
     * 实现方提供本方法即可补偿掉正式库里已追加的小节，避免用户重试后重复。
     */
    removeFact?(fact: PendingFact): Promise<boolean>;
}

/**
 * 事实索引版本常量。
 */
export const FACT_INDEX_VERSION = 1;

/**
 * 事实索引管理器。
 */
export class FactIndexManager {
    private pending: PendingFact[] = [];
    private confirmed: ConfirmedFact[] = [];
    private loaded = false;
    /** 串行队列：确认/忽略/入队都会改内存并 persist，交错执行会让后写覆盖前写 */
    private mutationQueue: Promise<unknown> = Promise.resolve();

    constructor(
        private readonly storage: FactStoragePort,
        private readonly writer: FactWriter,
    ) {}

    /**
     * 把一次变更排进串行队列。
     *
     * @param task - 变更任务
     * @returns 任务结果
     */
    private serialize<T>(task: () => Promise<T>): Promise<T> {
        const run = this.mutationQueue.then(task, task);
        // 失败不能毒化队列：后续变更仍要执行
        this.mutationQueue = run.then(() => undefined, () => undefined);
        return run;
    }

    /** 启动时从落盘恢复（幂等） */
    async load(): Promise<void> {
        if (this.loaded) return;
        // 读取失败必须抛给调用方：若在这里降级为空队列，下一次 persist 会把磁盘上
        // 已确认事实整表覆盖掉。损坏文件由 storage 负责归档后返回 null。
        const data = await this.storage.load();
        if (data) {
            this.pending = Array.isArray(data.pending) ? data.pending : [];
            this.confirmed = Array.isArray(data.confirmed) ? data.confirmed : [];
        }
        this.loaded = true;
    }

    /**
     * 程序性提取正文中的新增实体事实（[[人名]] → character / 《地名》 → world / 【剧情节点】 → plot）
     *
     * @param body - 正文
     * @param source - 来源
     * @returns 结果数组
     */
    extractNewFacts(body: string, source: string = 'body-generation'): PendingFact[] {
        if (!body || body.trim() === '') return [];

        const facts: PendingFact[] = [];
        const seen = new Set<string>();
        const push = (category: FactCategory, name: string) => {
            const trimmed = name.trim();
            if (!trimmed) return;
            const id = `${category}:${trimmed}`;
            if (seen.has(id)) return;
            seen.add(id);
            facts.push({
                id,
                category,
                name: trimmed,
                content: trimmed,
                source,
                createdAt: Date.now(),
                status: 'pending',
            });
        };

        for (const m of body.matchAll(/\[\[([^\]]+)\]\]/g)) push('character', m[1]);
        for (const m of body.matchAll(/《([^》]+)》/g)) push('world', m[1]);
        for (const m of body.matchAll(/【([^】]+)】/g)) push('plot', m[1]);

        return facts;
    }

    /**
     * 入队待确认事实并落盘（不写正式库）
     *
     * @param facts - 事实
     */
    async enqueue(facts: PendingFact[]): Promise<void> {
        if (facts.length === 0) return;
        return this.serialize(async () => {
            const start = this.pending.length;
            this.pending.push(...facts);
            try {
                await this.persist();
            } catch (e) {
                this.pending.length = start;
                throw e;
            }
        });
    }

    /**
     * listPending 方法。
     * @returns 结果数组
     */
    listPending(): PendingFact[] {
        return [...this.pending];
    }

    /**
     * listConfirmed 方法。
     * @returns 结果数组
     */
    listConfirmed(): ConfirmedFact[] {
        return [...this.confirmed];
    }

    /**
     * 确认事实：写正式库 + 移入 confirmed + 落盘
     *
     * @param id - 标识
     * @returns 是否成功
     */
    async confirm(id: string): Promise<boolean> {
        return this.serialize(async () => {
            const idx = this.pending.findIndex((f) => f.id === id);
            if (idx < 0) return false;

            const fact = this.pending[idx];
            // 写库失败抛异常，fact 留在 pending 可重试
            await this.writer.writeFact(fact);

            this.pending.splice(idx, 1);
            const confirmed = {
                id: fact.id,
                category: fact.category,
                name: fact.name,
                content: fact.content,
                source: fact.source,
                confirmedAt: Date.now(),
            };
            this.confirmed.push(confirmed);
            try {
                await this.persist();
            } catch (e) {
                this.confirmed.pop();
                this.pending.splice(idx, 0, fact);
                // 补偿：索引没落盘，正式库里刚追加的小节也要撤销，
                // 否则用户重试会再次追加同一小节（重复的「已确认事实」）。
                if (this.writer.removeFact) {
                    try { // silent-ok: 补偿失败只降级为「可能重复一条事实」，不能掩盖原始 persist 错误
                        await this.writer.removeFact(fact);
                    } catch { /* silent-ok: 同上 */ }
                }
                throw e;
            }
            return true;
        });
    }

    /**
     * 忽略事实：从队列移除并落盘（不写正式库）
     *
     * @param id - 标识
     * @returns 是否成功
     */
    async ignore(id: string): Promise<boolean> {
        return this.serialize(async () => {
            const idx = this.pending.findIndex((f) => f.id === id);
            if (idx < 0) return false;

            const [removed] = this.pending.splice(idx, 1);
            try {
                await this.persist();
            } catch (e) {
                this.pending.splice(idx, 0, removed);
                throw e;
            }
            return true;
        });
    }

    private async persist(): Promise<void> {
        // 落盘失败必须上抛：静默吞掉会让 UI 显示成功、重启后事实/确认状态丢失。
        await this.storage.save({
            version: FACT_INDEX_VERSION,
            pending: this.pending,
            confirmed: this.confirmed,
            updatedAt: Date.now(),
        });
    }
}
