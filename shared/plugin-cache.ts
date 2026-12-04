/**
 * plugin-cache.ts — 插件缓存管理器
 *
 * 将非核心配置数据从 data.json 分离，避免设置文件膨胀。
 * 缓存数据特征：丢失可重建、频繁更新、体积可能较大。
 *
 * 当前分离的缓存项：
 * - panelLayout: 浮窗工作台布局（位置/大小/折叠状态）
 * - modelOverrideHistory: 模型覆盖修改历史
 */

import { SerializedWriter } from './serialized-writer';
import { pluginDataDir } from './paths';
import { createLogger } from './logger';


const log = createLogger('PluginCache');
/**
 * 面板布局缓存结构定义。
 */
export interface PanelLayoutCache {
    panels: Array<{
        id: string;
        position: { x: number; y: number };
        size: { width: number; height: number };
        collapsed: boolean;
    }>;
    autoRestore: boolean;
    lastWorkspaceOpen: boolean;
}

/**
 * ModelOverrideHistoryEntry 类型定义。
 */
export interface ModelOverrideHistoryEntry {
    timestamp: string;
    providerId: string;
    model: string;
    field: 'maxContext' | 'maxOutput' | 'both';
    oldValue: number;
    newValue: number;
}

/**
 * PluginCacheData 类型定义。
 */
export interface PluginCacheData {
    panelLayout?: PanelLayoutCache;
    modelOverrideHistory?: ModelOverrideHistoryEntry[];
    entityMetadata?: Record<string, ProjectEntityCache>;
    updateLastCheck?: string;
    updateLastResult?: unknown;
    updateNotifiedVersion?: string;
    lastRunVersion?: string;
    settingsBackup?: unknown;
    welcomed?: boolean;
}

/** 单个项目的实体元数据缓存 */
export interface ProjectEntityCache {
    updatedAt: string;
    entities: Record<string, EntityCacheEntry>;
}

/** 单个实体文件的缓存条目 */
export interface EntityCacheEntry {
    path: string;
    mtime: number;
    frontmatter: Record<string, unknown>;
    entityType: string;
}

/** 缓存文件路径惰性求值：模块导入早于 onload 的 setPluginRootDir，不能冻结 */
function cacheFilePath(): string {
    return `${pluginDataDir()}/cache.json`;
}

/**
 * 缓存动态键的黑名单（S3-16）。
 *
 * `obj['__proto__'] = value` 是「设置原型」而非创建自有属性，即便读取侧用了
 * hasOwnProperty，写入侧仍会改写原型链。`constructor` / `prototype` 同理。
 */
const UNSAFE_CACHE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * 动态键是否可安全作为缓存的普通属性写入。
 *
 * @param key - 项目名或文件路径
 * @returns 是否为安全键
 */
function isSafeCacheKey(key: string): boolean {
    return typeof key === 'string' && key.length > 0 && !UNSAFE_CACHE_KEYS.has(key);
}

/**
 * PluginCacheManager 类。
 */
export class PluginCacheManager {
    private data: PluginCacheData = {};
    private writer = new SerializedWriter({ debug: false });
    private app: { vault: { adapter: { exists(p: string): Promise<boolean>; read(p: string): Promise<string>; write(p: string, data: string): Promise<void>; mkdir(p: string): Promise<void>; } } };
    private loaded = false;

    constructor(app: { vault: { adapter: { exists(p: string): Promise<boolean>; read(p: string): Promise<string>; write(p: string, data: string): Promise<void>; mkdir(p: string): Promise<void>; } } }) {
        this.app = app;
    }

    /**
     * 加载插件缓存文件。
     */
    async load(): Promise<void> {
        if (this.loaded) return;
        try {
            const adapter = this.app.vault.adapter;
            const cacheFile = cacheFilePath();
            if (await adapter.exists(cacheFile)) {
                const raw = await adapter.read(cacheFile);
                this.data = JSON.parse(raw) as PluginCacheData;
            }
        } catch (e) {
            log.warn('[PluginCache] 缓存文件读取失败，使用空缓存:', e instanceof Error ? e.message : String(e));
            this.data = {};
        }
        this.loaded = true;
    }

    private async ensureDataDir(): Promise<void> {
        try {
            const adapter = this.app.vault.adapter;
            if (!(await adapter.exists(pluginDataDir()))) {
                await adapter.mkdir(pluginDataDir());
            }
        // silent-ok: 目录已存在属正常分支
        } catch {
            // 目录可能已存在，忽略
        }
    }

    private save(): void {
        void this.writer.enqueueAutoClean(async () => {
            await this.ensureDataDir();
            // write-entry-allow: 插件缓存 JSON，位于插件数据目录。
            await this.app.vault.adapter.write(cacheFilePath(), JSON.stringify(this.data, null, 2));
        });
    }

    /**
     * 读取面板布局缓存。
     * @returns 布局或 undefined
     */
    getPanelLayout(): PanelLayoutCache | undefined {
        return this.data.panelLayout;
    }

    /**
     * 写入面板布局缓存。
     *
     * @param layout - 布局
     */
    setPanelLayout(layout: PanelLayoutCache): void {
        this.data.panelLayout = layout;
        this.save();
    }

    /**
     * 读取模型覆盖历史。
     * @returns 历史数组
     */
    getModelOverrideHistory(): ModelOverrideHistoryEntry[] {
        return this.data.modelOverrideHistory || [];
    }

    /**
     * 追加一条模型覆盖历史。
     *
     * @param entry - 条目
     */
    addModelOverrideHistory(entry: ModelOverrideHistoryEntry): void {
        if (!this.data.modelOverrideHistory) {
            this.data.modelOverrideHistory = [];
        }
        this.data.modelOverrideHistory.push(entry);
        // 长会话里无上限累加会让 cache.json 每次全量重写越来越大，只保留最近 200 条
        if (this.data.modelOverrideHistory.length > 200) {
            this.data.modelOverrideHistory = this.data.modelOverrideHistory.slice(-200);
        }
        this.save();
    }

    /**
     * 获取项目实体元数据缓存
     *
     * @param project - 项目（路径或对象）
      * @returns ProjectEntityCache 或 undefined
     */
    getEntityCache(project: string): ProjectEntityCache | undefined {
        const map = this.data.entityMetadata;
        // S3-16：动态键必须走 own property，否则 project="__proto__"/"constructor"
        // 会读到 Object.prototype 上的成员并当成缓存条目返回。
        if (!map || !Object.prototype.hasOwnProperty.call(map, project)) return undefined;
        return map[project];
    }
    /**
     * 获取单个实体的缓存条目
     *
     * @param project - 项目（路径或对象）
     * @param filePath - 文件路径
      * @returns EntityCacheEntry 或 undefined
     */
    getEntityEntry(project: string, filePath: string): EntityCacheEntry | undefined {
        const cache = this.getEntityCache(project);
        if (!cache || !cache.entities || !Object.prototype.hasOwnProperty.call(cache.entities, filePath)) return undefined;
        return cache.entities[filePath];
    }

    /**
     * 更新单个实体的缓存条目
     *
     * @param project - 项目（路径或对象）
     * @param filePath - 文件路径
     * @param mtime - 修改时间
     * @param frontmatter - frontmatter
     * @param entityType - 实体类型
     */
    updateEntityEntry(
        project: string,
        filePath: string,
        mtime: number,
        frontmatter: Record<string, unknown>,
        entityType: string,
    ): void {
        if (!isSafeCacheKey(project) || !isSafeCacheKey(filePath)) return;
        if (!this.data.entityMetadata) {
            this.data.entityMetadata = {};
        }
        // S3-16：`__proto__` 等键不能作为普通 own property 写入
        if (!Object.prototype.hasOwnProperty.call(this.data.entityMetadata, project)) {
            this.data.entityMetadata[project] = {
                updatedAt: new Date().toISOString(),
                entities: {},
            };
        }
        const projectCache = this.data.entityMetadata[project];
        projectCache.entities[filePath] = {
            path: filePath,
            mtime,
            frontmatter,
            entityType,
        };
        projectCache.updatedAt = new Date().toISOString();
        this.save();
    }

    /**
     * 批量更新实体缓存
     *
     * @param project - 项目（路径或对象）
     * @param entries - 记录集合
     */
    batchUpdateEntityEntries(
        project: string,
        entries: Array<{ path: string; mtime: number; frontmatter: Record<string, unknown>; entityType: string }>,
    ): void {
        if (!isSafeCacheKey(project)) return;
        if (!this.data.entityMetadata) {
            this.data.entityMetadata = {};
        }
        if (!Object.prototype.hasOwnProperty.call(this.data.entityMetadata, project)) {
            this.data.entityMetadata[project] = {
                updatedAt: new Date().toISOString(),
                entities: {},
            };
        }
        const projectCache = this.data.entityMetadata[project];
        for (const entry of entries) {
            if (!isSafeCacheKey(entry.path)) continue;
            projectCache.entities[entry.path] = {
                path: entry.path,
                mtime: entry.mtime,
                frontmatter: entry.frontmatter,
                entityType: entry.entityType,
            };
        }
        projectCache.updatedAt = new Date().toISOString();
        this.save();
    }

    /**
     * 清理已删除文件的缓存条目
     *
     * @param project - 项目（路径或对象）
     * @param existingPaths - 已有路径
     */
    cleanupEntityCache(project: string, existingPaths: Set<string>): void {
        const projCache = this.getEntityCache(project);
        if (!projCache) return;
        let changed = false;
        for (const path of Object.keys(projCache.entities)) {
            if (!existingPaths.has(path)) {
                delete projCache.entities[path];
                changed = true;
            }
        }
        if (changed) {
            projCache.updatedAt = new Date().toISOString();
            this.save();
        }
    }

    /**
     * 清空指定项目的实体缓存
     *
     * @param project - 项目（路径或对象）
     */
    clearEntityCache(project: string): void {
        const map = this.data.entityMetadata;
        if (map && Object.prototype.hasOwnProperty.call(map, project)) {
            delete map[project];
            this.save();
        }
    }

    /**
     * 读取上次更新检查时间。
     * @returns 时间或 undefined
     */
    getUpdateLastCheck(): string | undefined {
        return this.data.updateLastCheck;
    }

    /**
     * 写入上次更新检查时间。
     *
     * @param time - 时间
     */
    setUpdateLastCheck(time: string): void {
        this.data.updateLastCheck = time;
        this.save();
    }

    /**
     * 读取上次更新检查结果。
     * @returns 结果
     */
    getUpdateLastResult(): unknown {
        return this.data.updateLastResult;
    }

    /**
     * 写入上次更新检查结果。
     *
     * @param result - 结果
     */
    setUpdateLastResult(result: unknown): void {
        this.data.updateLastResult = result;
        this.save();
    }

    /**
     * 读取已提示的版本。
     * @returns 版本或 undefined
     */
    getUpdateNotifiedVersion(): string | undefined {
        return this.data.updateNotifiedVersion;
    }

    /**
     * 写入已提示的版本。
     *
     * @param version - 版本
     */
    setUpdateNotifiedVersion(version: string): void {
        this.data.updateNotifiedVersion = version;
        this.save();
    }

    /**
     * 读取上次运行版本。
     * @returns 版本或 undefined
     */
    getLastRunVersion(): string | undefined {
        return this.data.lastRunVersion;
    }

    /**
     * 写入上次运行版本。
     *
     * @param version - 版本
     */
    setLastRunVersion(version: string): void {
        this.data.lastRunVersion = version;
        this.save();
    }

    /**
     * 保存设置备份。
     *
     * @param backup - 备份数据
     */
    setSettingsBackup(backup: unknown): void {
        this.data.settingsBackup = backup;
        this.save();
    }

    /**
     * 是否已完成首次欢迎。
     * @returns 布尔值
     */
    hasWelcomed(): boolean {
        return this.data.welcomed === true;
    }

    /**
     * 标记首次欢迎完成。
     *
     * @param welcomed - 是否已欢迎
     */
    setWelcomed(welcomed: boolean): void {
        this.data.welcomed = welcomed;
        this.save();
    }

    /**
     * 把缓存刷盘。
     */
    async flush(): Promise<void> {
        await this.writer.flush();
    }

    /**
     * 释放缓存实例。
     */
    dispose(): void {
        this.flush().catch(e =>
            log.warn('[PluginCache] 卸载时缓存写入失败:', e instanceof Error ? e.message : String(e))
        );
    }
}
