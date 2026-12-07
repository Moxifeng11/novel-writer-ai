/**
 * corpus-unit-store.ts — 语料单元持久化（AR77 缺陷 144）
 *
 * 存插件数据目录 `data/corpus-units.json`，与 usage-ledger / style-patterns 同口径：
 * 这是**派生知识**，不是用户的创作内容，不该污染 vault。
 *
 * ## 语义
 *
 * - 整份快照读写（`save(units)` 覆盖全量），不做增量合并——
 *   生成方（拆解）总是产出完整集合，合并会引入「哪份更新」的歧义；
 * - 去重键是 `kind:name`（`corpusUnitKey`），同书重拆会替换旧单元而非累加；
 * - 读失败降级为空集合（注入链不能因为语料读不出而写不出正文），
 *   但**写入口不做这种降级**：读失败时禁止覆盖，避免把用户积累的语料洗掉。
 */

import type { App } from 'obsidian';
import { pluginCorpusUnitsFile } from './paths';
import { corpusUnitKey, type CorpusUnit } from './corpus-unit';
import { createLogger } from './logger';

const log = createLogger('CorpusUnitStore');

/** 默认加载上限：语料单元只用于提示词注入，不需要无限保留 */
const MAX_UNITS = 2000;

/** 文件形态 */
interface CorpusUnitFile {
    version: 1;
    updatedAt: number;
    units: CorpusUnit[];
}

/**
 * 合并新旧单元（同 key 用新的覆盖）。
 *
 * @param existing - 已有单元
 * @param incoming - 新单元
 * @returns 合并结果（保持 existing 顺序，新 key 追加在后）
 * @example
 * mergeCorpusUnits([{kind:'character',name:'纪宁'}], [{kind:'character',name:'纪宁'}])
 * // 长度仍为 1，内容取后者的 kernel
 */
export function mergeCorpusUnits(
    existing: readonly CorpusUnit[],
    incoming: readonly CorpusUnit[],
): CorpusUnit[] {
    const byKey = new Map<string, CorpusUnit>();
    for (const u of existing) byKey.set(corpusUnitKey(u), u);
    for (const u of incoming) byKey.set(corpusUnitKey(u), u);
    return Array.from(byKey.values());
}

/**
 * 语料单元存储。
 */
export class CorpusUnitStore {
    private cache: CorpusUnit[] | null = null;
    /** 上次读取是否失败（失败时禁止写回，避免洗掉磁盘数据） */
    private loadFailed = false;

    constructor(private readonly app: App) {}

    private async readRaw(): Promise<string | null> {
        const path = pluginCorpusUnitsFile();
        try {
            if (!(await this.app.vault.adapter.exists(path))) return null;
            return await this.app.vault.adapter.read(path);
        } catch (e) {
            log.warn('[CorpusUnitStore] 读取失败:', e);
            this.loadFailed = true;
            return null;
        }
    }

    /**
     * 加载全部单元。
     *
     * @returns 单元列表；文件不存在或损坏时为空数组
     */
    async load(): Promise<CorpusUnit[]> {
        if (this.cache) return this.cache;
        this.loadFailed = false;
        const raw = await this.readRaw();
        if (raw === null) {
            this.cache = [];
            return this.cache;
        }
        try {
            const parsed = JSON.parse(raw) as Partial<CorpusUnitFile>;
            const units = Array.isArray(parsed.units) ? parsed.units : [];
            this.cache = units.filter(u => u && typeof u.name === 'string' && u.name.trim().length > 0);
            return this.cache;
        } catch (e) {
            log.warn('[CorpusUnitStore] 解析失败，按空集合处理（本次会话禁止覆盖写）:', e);
            this.loadFailed = true;
            this.cache = [];
            return this.cache;
        }
    }

    /**
     * 保存全量单元。
     *
     * 读失败过就拒绝写入——否则会把磁盘上用户积累的语料整份洗成空。
     *
     * @param units - 完整单元集合
     * @returns 是否写入成功
     */
    async save(units: readonly CorpusUnit[]): Promise<boolean> {
        if (this.loadFailed) {
            log.warn('[CorpusUnitStore] 本次会话读取失败，跳过保存以免覆盖磁盘数据');
            return false;
        }
        const trimmed = units.slice(0, MAX_UNITS);
        const file: CorpusUnitFile = { version: 1, updatedAt: Date.now(), units: [...trimmed] };
        try {
            const path = pluginCorpusUnitsFile();
            const dir = path.split('/').slice(0, -1).join('/');
            await this.app.vault.adapter.mkdir(dir).catch(() => undefined);
            // write-entry-allow: 语料单元是插件数据目录下的 JSON（索引外派生数据，非用户可见 Markdown）
            await this.app.vault.adapter.write(path, JSON.stringify(file, null, 2));
            this.cache = [...trimmed];
            return true;
        } catch (e) {
            log.warn('[CorpusUnitStore] 保存失败:', e);
            return false;
        }
    }

    /**
     * 追加/更新一批单元（同 key 覆盖），返回合并后的全量。
     *
     * @param incoming - 新单元
     * @returns 合并后的全量；保存失败时返回内存合并结果（调用方可据返回值判断）
     */
    async upsert(incoming: readonly CorpusUnit[]): Promise<CorpusUnit[]> {
        const existing = await this.load();
        const merged = mergeCorpusUnits(existing, incoming);
        await this.save(merged);
        return merged;
    }

    /**
     * 清空（用户主动操作）。
     *
     * @returns 是否成功
     */
    async clear(): Promise<boolean> {
        this.loadFailed = false;
        return this.save([]);
    }
}

/**
 * 按 App 复用的 store 实例。
 *
 * `CorpusUnitStore` 只在内存里缓存一份单元列表——每次调用都新建实例会让缓存失效、
 * 反复读盘，也会让 `check-engines` 的实例计数一直上涨（不允许多实例的类）。
 * 这里按 App 缓存一份，所有调用方（拆解完成写入、引擎启动读取）共用。
 */
const storeCache = new WeakMap<App, CorpusUnitStore>();

/**
 * 取（或创建）本 App 的语料单元 store。
 *
 * @param app - Obsidian 应用
 * @returns store 实例
 * @example
 * const units = await getCorpusUnitStore(app).load();
 */
export function getCorpusUnitStore(app: App): CorpusUnitStore {
    let store = storeCache.get(app);
    if (!store) {
        store = new CorpusUnitStore(app);
        storeCache.set(app, store);
    }
    return store;
}
