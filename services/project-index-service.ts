/**
 * project-index-service.ts — 项目索引服务（索引与全文分离）
 *
 * 借鉴催更姬 infrastructure/persistence：列目录/查候选只读索引摘要，
 * 正文按需单读。索引落在 `<项目>/04-项目总控/索引.json`，随项目走。
 *
 * v2（M1）：扫描时读取 metadataCache 的 frontmatter 与双链，索引条目携带
 * id/type/tags/aliases/summary/status/storyTime/links，并提供精准查询与名称解析。
 *
 * 失效策略：vault 事件（创建/修改/删除/改名）把项目标记为脏，下次 ensure 时重建；
 * 未变化时直接命中缓存，不重复扫描。
 */

import { App, TFile, TFolder } from 'obsidian';
import { createLogger } from '@/shared/logger';
import { pjIndexFile } from '@/shared/paths';
import { isProjectDirectory, projectIdFromPath } from '@/shared/project-catalog';
import {
    buildProjectIndex,
    extractIndexFields,
    PROJECT_INDEX_VERSION,
    queryEntries,
    resolveEntity,
    type IndexQuery,
    type ProjectIndex,
    type ProjectIndexEntry,
    type ResolveEntityResult,
} from '@/shared/project-index-model';

const log = createLogger('ProjectIndex');

/** 索引扫描排除的目录（派生/历史/缓存，不进索引） */
const EXCLUDED_DIR_SEGMENTS = ['_versions', '.看板', '事务', '会话预设', '断点', '附件'];

/** 文件摘要（扫描结果，不含正文） */
interface FileSummary {
    path: string;
    name: string;
    size: number;
    mtime: number;
    fields: Pick<ProjectIndexEntry, 'type' | 'id' | 'tags' | 'aliases' | 'summary' | 'status' | 'storyTime' | 'links'>;
}

/**
 * 项目索引服务。
 */
export class ProjectIndexService {
    private readonly app: App;
    private readonly cache = new Map<string, ProjectIndex>();
    private readonly dirty = new Set<string>();

    constructor(app: App) {
        this.app = app;
    }

    /**
     * 取项目索引（缓存优先；脏或过期时重建并落盘）。
     *
     * @param project - 项目路径
     * @returns 项目索引；项目目录不存在时返回空索引
     */
    async ensure(project: string): Promise<ProjectIndex> {
        // 空/非法项目绝不能落盘：旧实现会拼出 `/04-项目总控/索引.json` 写到库根。
        if (!project || !isProjectDirectory(this.app, project)) {
            return { version: PROJECT_INDEX_VERSION, project: project || '', updatedAt: Date.now(), entries: [] };
        }
        const cached = this.cache.get(project);
        // 命中且未脏直接返回：旧实现即使命中也要 scan 一次做“过期检查”，
        // 使得缓存只省了 build，没省 O(项目全部 md) 的扫描；变更由 vault 事件 invalidate。
        if (cached && !this.dirty.has(project)) return cached;
        const files = this.scan(project);
        const index = buildProjectIndex(project, files);
        this.cache.set(project, index);
        this.dirty.delete(project);
        await this.save(index);
        return index;
    }

    /**
     * 精准查询（ID/类型/标签/别名/标题/前缀；text 仅 UI 搜索用）。
     *
     * @param project - 项目路径
     * @param query - 查询条件
     * @returns 匹配条目
     */
    async query(project: string, query: IndexQuery): Promise<ProjectIndexEntry[]> {
        const index = await this.ensure(project);
        return queryEntries(index, query);
    }

    /**
     * 名称 → 实体解析（精确，不猜）。
     *
     * @param project - 项目路径
     * @param name - 名称/ID/别名
     * @returns 解析结果
     */
    async resolve(project: string, name: string): Promise<ResolveEntityResult> {
        const index = await this.ensure(project);
        return resolveEntity(index, name);
    }

    /**
     * 标记项目索引为脏（vault 事件触发）。
     *
     * @param project - 项目路径；省略表示全部
     */
    invalidate(project?: string): void {
        if (project) {
            this.dirty.add(project);
            return;
        }
        for (const key of this.cache.keys()) this.dirty.add(key);
    }

    /**
     * 项目删除/重命名：直接丢弃缓存键，避免同名重建复用旧索引。
     *
     * @param project - 项目路径
     */
    forget(project: string): void {
        this.cache.delete(project);
        this.dirty.delete(project);
    }

    /**
     * 由文件路径推断所属项目（两级路径：`长篇小说/书名`）。
     *
     * @param path - vault 相对路径
     * @returns 项目路径；无法判断返回 null
     */
    projectOfPath(path: string): string | null {
        const normalized = String(path || '').replace(/\\/g, '/');
        const project = projectIdFromPath(normalized);
        if (!project || !normalized.startsWith(`${project}/`)) return null;
        // 旧实现只认四个模式库前缀，根目录项目（如官方示例项目）永远不会被标脏，
        // 新增人物/地点后索引长期陈旧；这里用统一的项目目录判定覆盖 legacy 根项目。
        return isProjectDirectory(this.app, project) ? project : null;
    }

    /**
     * 清空缓存（测试或项目切换用）。
     */
    clear(): void {
        this.cache.clear();
        this.dirty.clear();
    }

    /** 扫描项目目录：只取 size/mtime + metadataCache 派生字段，不读正文 */
    private scan(project: string): FileSummary[] {
        const folder = this.app.vault.getAbstractFileByPath(project);
        if (!(folder instanceof TFolder)) return [];
        const results: FileSummary[] = [];
        const stack: TFolder[] = [folder];
        while (stack.length > 0) {
            const current = stack.pop();
            if (!current) continue;
            if (this.isExcluded(current.path)) continue;
            for (const child of current.children) {
                if (child instanceof TFolder) {
                    stack.push(child);
                } else if (child instanceof TFile && child.extension === 'md') {
                    results.push({
                        path: child.path,
                        name: child.basename,
                        size: child.stat.size,
                        mtime: child.stat.mtime,
                        fields: this.readFields(child),
                    });
                }
            }
        }
        return results;
    }

    /** 路径是否属于排除目录 */
    private isExcluded(path: string): boolean {
        const segments = String(path || '').replace(/\\/g, '/').split('/');
        return segments.some(segment => EXCLUDED_DIR_SEGMENTS.includes(segment));
    }

    /** 从 metadataCache 读 frontmatter 与双链（零 I/O） */
    private readFields(file: TFile): FileSummary['fields'] {
        try {
            const cache = this.app.metadataCache.getFileCache(file);
            const fields = extractIndexFields(cache?.frontmatter, file.path);
            const resolved = this.app.metadataCache.resolvedLinks?.[file.path] ?? {};
            const links = Object.keys(resolved).filter(Boolean);
            return { ...fields, ...(links.length > 0 ? { links } : {}) };
        } catch (error) {
            // silent-ok: 单个文件元数据读取失败按「无属性」处理，不影响其它条目
            log.warn('读取文件元数据失败:', file.path, error);
            return { type: undefined, tags: [], aliases: [] };
        }
    }

    /** 落盘前确保父目录存在（项目刚建/目录被删时 create 会 ENOENT） */
    private async ensureParentDir(path: string): Promise<void> {
        const dir = path.split('/').slice(0, -1).join('/');
        if (!dir) return;
        let current = '';
        for (const segment of dir.split('/')) {
            current = current ? `${current}/${segment}` : segment;
            if (!this.app.vault.getAbstractFileByPath(current)) {
                await this.app.vault.createFolder(current).catch(() => undefined); // silent-ok: 已存在/并发创建失败忽略
            }
        }
    }

    /** 落盘索引（失败不阻断，索引可重建） */
    private async save(index: ProjectIndex): Promise<void> {
        const target = pjIndexFile(index.project);
        try {
            await this.ensureParentDir(target);
            const payload = `${JSON.stringify(index, null, 2)}\n`;
            const existing = this.app.vault.getAbstractFileByPath(target);
            if (existing instanceof TFile) {
                await this.app.vault.modify(existing, payload);
            } else {
                await this.app.vault.create(target, payload);
            }
        } catch (error) { // silent-ok: 索引是派生数据，落盘失败不影响写作，下次 ensure 会重建
            log.warn('索引落盘失败（下次会重建）:', error);
        }
    }

    /**
     * 读取已落盘的索引（不重建，用于诊断）。
     *
     * @param project - 项目路径
     * @returns 索引；不存在或损坏返回 null
     */
    async read(project: string): Promise<ProjectIndex | null> {
        const target = pjIndexFile(project);
        const file = this.app.vault.getAbstractFileByPath(target);
        if (!(file instanceof TFile)) return null;
        try {
            const parsed = JSON.parse(await this.app.vault.read(file)) as ProjectIndex;
            if (parsed?.version !== PROJECT_INDEX_VERSION) return null;
            return parsed;
        } catch { // silent-ok: 索引文件损坏等价于「无索引」，调用方会重建，不阻断写作
            return null;
        }
    }
}
