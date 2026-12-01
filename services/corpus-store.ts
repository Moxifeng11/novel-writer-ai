/**
 * corpus-store.ts — 专属语料库持久化
 *
 * 位置：`<插件根>/data/knowledge-corpus/index.json`（与 `data/knowledge-vectors` 同层，全局共享）。
 * 路径必须走 `shared/paths.ts#pluginDataFile`：vault.adapter 是 vault 相对口径，
 * 直接写 `data/...` 会落到写作 vault 根目录（污染文稿区）且与向量目录分家。
 * 写入走 `withWriteLock`；每次读取都回源文件，避免多实例内存缓存漂移。
 */
import type { App } from 'obsidian';
import { normalizePath } from 'obsidian';
import { withWriteLock } from '@/shared/write-lock';
import { createLogger } from '@/shared/logger';
import { pluginDataFile } from '@/shared/paths';
import type { CorpusEntry } from '@/engine/corpus/corpus-types';

const log = createLogger('CorpusStore');
/** 语料库目录（插件数据目录下，与 knowledge-vectors 同层） */
const corpusDir = (): string => pluginDataFile('knowledge-corpus');
/** 语料库索引文件 */
const corpusPath = (): string => `${corpusDir()}/index.json`;
const CORPUS_LOCK = 'knowledge-corpus-state';
const CORPUS_VERSION = 1;
const MAX_ENTRIES = 5000;

interface CorpusFile {
    version: number;
    updatedAt: number;
    entries: CorpusEntry[];
}

/** 语料库存储（无内存缓存，读即回源） */
export class CorpusStore {
    constructor(private readonly app: App) {}

    /** 读取全部条目（含停用）
     * @returns 全部语料条目；文件不存在时返回空数组
     */
    async listAll(): Promise<CorpusEntry[]> {
        try {
            const raw = await this.app.vault.adapter.read(normalizePath(corpusPath()));
            const parsed = JSON.parse(raw) as CorpusFile;
            return Array.isArray(parsed.entries) ? parsed.entries : [];
        } catch {
            return [];
        }
    }

    /** 读取启用条目
     * @returns 未被停用的语料条目
     */
    async listEnabled(): Promise<CorpusEntry[]> {
        const all = await this.listAll();
        return all.filter((entry) => !entry.disabled);
    }

    /** 批量写入（按 id 去重合并），返回新增/更新数量
     * @param entries 待写入的语料条目
     * @returns 新增数、更新数与写入后总数
     */
    async upsertMany(entries: readonly CorpusEntry[]): Promise<{ added: number; updated: number; total: number }> {
        if (entries.length === 0) return { added: 0, updated: 0, total: 0 };
        return withWriteLock(CORPUS_LOCK, async () => {
            const current = await this.listAll();
            const byId = new Map(current.map((entry) => [entry.id, entry]));
            let added = 0;
            let updated = 0;
            for (const entry of entries) {
                if (byId.has(entry.id)) updated += 1;
                else added += 1;
                byId.set(entry.id, entry);
            }
            const next = Array.from(byId.values());
            const capped = next.length > MAX_ENTRIES
                ? next.sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_ENTRIES)
                : next;
            await this.save(capped);
            return { added, updated, total: capped.length };
        });
    }

    /** 启停条目
     * @param id 语料条目 id
     * @param disabled 是否停用
     * @returns 是否找到并更新
     */
    async setDisabled(id: string, disabled: boolean): Promise<boolean> {
        return withWriteLock(CORPUS_LOCK, async () => {
            const entries = await this.listAll();
            const target = entries.find((entry) => entry.id === id);
            if (!target) return false;
            target.disabled = disabled;
            await this.save(entries);
            return true;
        });
    }

    /** 删除条目
     * @param id 语料条目 id
     * @returns 是否删除成功
     */
    async remove(id: string): Promise<boolean> {
        return withWriteLock(CORPUS_LOCK, async () => {
            const entries = await this.listAll();
            const next = entries.filter((entry) => entry.id !== id);
            if (next.length === entries.length) return false;
            await this.save(next);
            return true;
        });
    }

    private async save(entries: CorpusEntry[]): Promise<void> {
        try {
            await this.app.vault.adapter.mkdir(normalizePath(corpusDir()));
        } catch { // silent-ok: mkdir 仅确保目录存在，已存在视为成功
            // 目录已存在
        }
        const file: CorpusFile = { version: CORPUS_VERSION, updatedAt: Date.now(), entries };
        try {
            await this.app.vault.adapter.write(normalizePath(corpusPath()), JSON.stringify(file, null, 2)); // write-entry-allow: 语料库 JSON 配置，不走 Markdown 写入通道
        } catch (e) {
            log.warn('语料库写入失败:', e);
            throw e;
        }
    }
}
