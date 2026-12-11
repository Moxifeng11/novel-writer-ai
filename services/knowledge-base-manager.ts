/**
 * knowledge-base-manager.ts — 知识库管理器
 *
 * 功能：管理知识库中的书籍，支持增删改查、列表查询和拆解状态管理
 * 存储方式：总索引用 frontmatter 存 JSON，每本书存各自子目录的「基本信息.md」
 *
 * 本次加固主要变更（v4.10.1）：
 * - 递归删除：deleteBook 递归删除书籍目录及所有子文件，避免残留文件堆积
 * - 路径安全：路径穿越防护，过滤非法路径段，防止目录遍历攻击
 * - 同名检测：新增书籍时检测同名，避免覆盖已有书籍
 * - 索引重建：索引文件损坏时自动重建，保证可用性
 * - 改名原子性：renameBook 采用先创建新目录、复制文件、删除旧目录的原子操作流程
 */

import { App } from 'obsidian';
import { FileSystemPort, ObsidianFileSystem } from '@/shared/file-system-port';
import {
    kbKnowledgeBaseDir,
    kbIndexFile,
    kbBookDir,
    kbBookSourceFile,
    kbBookBasicInfoFile,
    kbBookStyleFingerprintFile,
    kbBookRhythmAnalysisFile,
    kbBookWritingTechniquesFile,
    kbBookStructureBreakdownFile,
    kbBookCharacterExtractionFile,
    kbBookForeshadowDBFile,
    kbBookCommercialAnalysisFile,
    kbBookReadabilityAnalysisFile,
    kbVectorsDir,
    sanitizeName,
} from '@/shared/paths';
import type { BreakdownDimension } from '@/shared/deconstruction-settings';
import { SerializedWriter } from '@/shared/serialized-writer';
import { WebnovelKnowledgeBase } from '@/shared/webnovel-knowledge-base';
import { GenreClassifier, type GenreClassificationResult } from './genre-classifier';
import { GenrePreferenceMemory, type GenrePreferenceData } from './genre-preference-memory';
import type { EmbeddingProvider } from '@/shared/embedding-provider';
import { kbConfigDir } from '@/shared/paths';
import { LruCache } from '@/shared/lru-cache';
import { withWriteLock, KNOWLEDGE_VECTOR_STATE_LOCK } from '@/shared/write-lock';
import type { MultiLayerCache } from '@/shared/multi-layer-cache';
import { createLogger } from '@/shared/logger';
import { isCanonBookId } from '@/shared/canon-book';


const log = createLogger('KnowledgeBaseManager');
const MAX_SOURCE_TEXT_LENGTH = 20_000_000; // 2000 万字：仅作内存安全上限，非功能性截断；正常全本（含数百万字长篇）不会触发
/**
 * 导入源文件大小硬上限（100 MB）。
 *
 * ## 为什么从 10MB 放宽到 100MB（AR77 缺陷 134）
 *
 * 旧值 10MB 对真实网文不够用。用户实际书库实测：
 * 《雪中悍刀行》14.4MB、《诡秘之主》14.3MB、《完美世界》14.2MB、《紫川》10.9MB
 * —— 7 本里有 4 本被直接拒绝。一部三四百万字的完结长篇，纯 UTF-8 中文正文
 * 就有 10~20MB，10MB 等于把「千万字级」这个插件明确要支持的量级挡在门外。
 *
 * ## 为什么仍要有一个上限
 *
 * 读取是 `file.text()` 全量读，没有上限时误选几百 MB 的文件会直接 OOM
 * 崩掉渲染进程（真实风险）。100MB 只作「明显异常文件」的兜底，
 * 与 `MAX_SOURCE_TEXT_LENGTH`（2000 万字 ≈ 40~60MB UTF-8）同量级，
 * 不再是功能性瓶颈。
 */
export const MAX_SOURCE_FILE_SIZE = 100 * 1024 * 1024;

/**
 * BreakdownStatus 类型定义。
 */
export type BreakdownStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'interrupted';

/** 拆解后的向量化状态：拆解完成 ≠ 检索可用（A5） */
export type VectorStatus = 'pending' | 'done' | 'failed';

/**
 * 质量分数列表结构定义。
 */
export interface QualityScores {
    overall: number;
    style: number;
    rhythm: number;
    technique: number;
    structure: number;
    character: number;
    foreshadow: number;
    commercial?: number;
    readability?: number;
    vectorEnabled: boolean;
}

/**
 * BookBasicInfo 类型定义。
 */
export interface BookBasicInfo {
    id: string;
    name: string;
    author?: string;
    wordCount?: number;
    themeTags: string[];
    techniqueTags: string[];
    customTags: string[];
    synopsis?: string;
    createdAt: number;
    updatedAt: number;
    breakdownStatus: BreakdownStatus;
    breakdownProgress?: number;
    breakdownError?: string;
    /** 最近一次拆解开始时间（用于判断旧报告是否陈旧） */
    breakdownStartedAt?: number;
    /** 最近一次拆解实际请求的维度（环图分母/未请求维度判定） */
    breakdownDimensions?: BreakdownDimension[];
    /**
     * 最近一次拆解**实际分析了多少字**（AR77 缺陷 141）。
     *
     * 长书默认走采样模式（`textSampleLimit`，默认 10 万字）：366 万字的书只分析
     * 前 10 万字 ≈ 2.7%。旧实现只把这件事写进 `拆解日志.md`（用户不会去看的隐藏文件），
     * 详情页只显示「366 万字」，用户会以为全书都拆过了。
     * 这里把真实覆盖量记进书籍元信息，详情页据此如实展示「分析覆盖」。
     */
    analyzedWords?: number;
    /** 最近一次拆解是否走采样模式（false/未设置 = 全本） */
    sampleMode?: boolean;
    /** 最近一次拆解失败的维度（旧报告存在也不能显示 100%） */
    failedDimensions?: Array<{ dimension: BreakdownDimension; error: string }>;
    vectorStatus?: VectorStatus;
    /** 向量化失败原因，成功后清空 */
    vectorError?: string;
    sourcePath?: string;
    primaryGenre?: string;
    secondaryGenres?: string[];
    genreConfidence?: number;
    genreChannel?: 'male' | 'female' | 'neutral';
    genreChannelConfidence?: number;
    primaryGenreConfidence?: number;
    primarySubGenre?: string;
    secondarySubGenres?: string[];
    primarySubGenreConfidence?: number;
    genreRecommendations?: Array<{
        genreId: string;
        subGenreId?: string;
        confidence: number;
    }>;
    qualityScores?: QualityScores;
}

interface ListBooksOptions {
    themeTag?: string;
    techniqueTag?: string;
    author?: string;
    keyword?: string;
    status?: BreakdownStatus;
    sortBy?: 'createdAt' | 'updatedAt' | 'name' | 'wordCount';
    sortOrder?: 'asc' | 'desc';
    primaryGenre?: string;
}

function generateId(): string {
    return 'kb_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
}

/**
 * 书籍 ID 只允许作为单个文件名段使用。
 * 索引文件可随 vault 同步/共享，`../data`、`a/b` 等会让向量文件读写/删除越出向量目录。
 * 不强制 `kb_` 前缀，兼容旧索引与测试数据。
 */
function isSafeBookId(value: unknown): value is string {
    if (typeof value !== 'string' || value.trim().length === 0) return false;
    if (value === '.' || value === '..' || value.startsWith('.')) return false;
    if (/[\\/]/.test(value) || value.includes('..')) return false;
    // eslint-disable-next-line no-control-regex -- 文件名校验必须拒绝控制字符
    return !/[\u0000-\u001f]/.test(value);
}

interface KnowledgeBaseCacheOptions {
    cacheEnabled?: boolean;
    cacheMaxSize?: number;
    cacheTtlMs?: number;
    breakdownCacheMaxSize?: number;
    breakdownCacheTtlMs?: number;
    multiLayerCache?: MultiLayerCache;
}

/**
 * LruCache 容量可调视图。
 * TS 的 `private readonly` 只是编译期约束，运行时 maxSize/ttlMs 是普通可写字段；
 * 这里只做类型收窄，不新增运行时方法、不改变既有行为。
 */
interface LruCapacityView {
    maxSize: number;
    ttlMs: number;
}

/**
 * 知识基础管理器。
 */
export class KnowledgeBaseManager {
    private app: App;
    private baseDir?: string;
    private fs: FileSystemPort | null = null;
    private books: Map<string, BookBasicInfo> = new Map();
    private indexWriter = new SerializedWriter({ debug: false });
    private bookWriter = new SerializedWriter({ debug: false });
    /** 已删除书籍 ID：阻止仍在队列里的 saveBookInfo 把目录重建回来 */
    private deletedBookIds = new Set<string>();
    private kb: WebnovelKnowledgeBase;
    private genreClassifier: GenreClassifier;
    private preferenceMemory: GenrePreferenceMemory;
    private preferenceWriter = new SerializedWriter({ debug: false });

    private bookInfoCache: LruCache<string, BookBasicInfo> | null = null;
    private breakdownCache: LruCache<string, string> | null = null;
    private multiLayerCache: MultiLayerCache | null = null;
    private indexCacheKey = '__index__';
    /**
     * 知识库数据版本号（每次增删改 +1）。
     * 协同写作的参考书检索缓存用它判断「知识库变了没」：
     * 只要版本没变，检索结果就可以复用；重新拆解/改名/改状态都会让缓存失效。
     */
    private mutationSeq = 0;
    private cacheOptions: Required<KnowledgeBaseCacheOptions>;

    constructor(app: App, baseDir?: string, embeddingProvider?: EmbeddingProvider, options?: KnowledgeBaseCacheOptions) {
        this.app = app;
        this.baseDir = baseDir;
        this.kb = new WebnovelKnowledgeBase();
        this.preferenceMemory = new GenrePreferenceMemory();
        this.genreClassifier = new GenreClassifier(this.kb, embeddingProvider, this.preferenceMemory);

        this.cacheOptions = {
            cacheEnabled: options?.cacheEnabled ?? true,
            cacheMaxSize: options?.cacheMaxSize ?? 200,
            cacheTtlMs: options?.cacheTtlMs ?? 10 * 60 * 1000,
            breakdownCacheMaxSize: options?.breakdownCacheMaxSize ?? 100,
            breakdownCacheTtlMs: options?.breakdownCacheTtlMs ?? 30 * 60 * 1000,
            multiLayerCache: options?.multiLayerCache ?? undefined,
        } as Required<KnowledgeBaseCacheOptions>;

        this.multiLayerCache = options?.multiLayerCache ?? null;
        this.initCaches();
    }

    private initCaches(): void {
        if (!this.cacheOptions.cacheEnabled) {
            return;
        }

        this.bookInfoCache = new LruCache<string, BookBasicInfo>({
            maxSize: this.cacheOptions.cacheMaxSize,
            ttlMs: this.cacheOptions.cacheTtlMs,
        });

        this.breakdownCache = new LruCache<string, string>({
            maxSize: this.cacheOptions.breakdownCacheMaxSize,
            ttlMs: this.cacheOptions.breakdownCacheTtlMs,
        });
    }

    private adjustCacheCapacity(bookCount: number): void {
        if (!this.bookInfoCache || !this.breakdownCache) return;

        const infoMaxSize = Math.max(50, Math.min(bookCount * 2, 500));
        const breakdownMaxSize = Math.max(20, Math.min(bookCount * 6, 300));
        const ttlMs = bookCount > 100 ? 5 * 60 * 1000 : 15 * 60 * 1000;

        (this.bookInfoCache as unknown as LruCapacityView).maxSize = infoMaxSize;
        (this.breakdownCache as unknown as LruCapacityView).maxSize = breakdownMaxSize;
        (this.bookInfoCache as unknown as LruCapacityView).ttlMs = ttlMs;
        (this.breakdownCache as unknown as LruCapacityView).ttlMs = ttlMs * 2;
    }

    private getFS(): FileSystemPort {
        if (!this.fs) {
            this.fs = new ObsidianFileSystem(this.app);
        }
        return this.fs;
    }

    /**
     * 初始化知识库：加载索引、恢复中断任务、预热缓存。
     * @returns 无
     */
    async init(): Promise<void> {
        const fs = this.getFS();
        const kbDir = kbKnowledgeBaseDir(this.baseDir);
        await fs.mkdir(kbDir).catch(() => undefined);
        await this.loadIndex();
        await this.loadPreferenceMemory();
    }

    private async loadPreferenceMemory(): Promise<void> {
        const fs = this.getFS();
        const configDir = kbConfigDir(this.baseDir);
        const prefFile = `${configDir}/genre-preference.json`;

        try {
            await fs.mkdir(configDir).catch(() => undefined);
            const content = await fs.read(prefFile);
            const data = JSON.parse(content) as GenrePreferenceData;
            this.preferenceMemory = new GenrePreferenceMemory(data, async (d) => {
                await this.savePreferenceMemory(d);
            });
            this.genreClassifier.setPreferenceMemory(this.preferenceMemory);
        } catch {
            this.preferenceMemory = new GenrePreferenceMemory(null, async (d) => {
                await this.savePreferenceMemory(d);
            });
            this.genreClassifier.setPreferenceMemory(this.preferenceMemory);
        }
    }

    private async savePreferenceMemory(data: GenrePreferenceData): Promise<void> {
        await this.preferenceWriter.enqueueAutoClean(async () => {
            const fs = this.getFS();
            const configDir = kbConfigDir(this.baseDir);
            const prefFile = `${configDir}/genre-preference.json`;
            try {
                await fs.mkdir(configDir).catch(() => undefined);
                await fs.write(prefFile, JSON.stringify(data, null, 2));
            // silent-ok: 分类偏好为体验优化，失败回落规则默认
            } catch (e) {
                log.warn('[KnowledgeBaseManager] 分类偏好保存失败:', e);
            }
        }).catch((e: unknown) => log.warn('[KnowledgeBaseManager] 写队列失败:', e));
    }

    private migrateBookData(book: Record<string, unknown>): BookBasicInfo {
        const migrated = { ...book } as unknown as BookBasicInfo;
        if (migrated.themeTags === undefined) migrated.themeTags = [];
        if (migrated.techniqueTags === undefined) migrated.techniqueTags = [];
        if (migrated.customTags === undefined) migrated.customTags = [];
        if (migrated.breakdownStatus === undefined) migrated.breakdownStatus = 'pending';
        if (migrated.secondaryGenres === undefined) migrated.secondaryGenres = [];
        if (migrated.secondarySubGenres === undefined) migrated.secondarySubGenres = [];
        return migrated;
    }

    private async loadIndex(): Promise<void> {
        const fs = this.getFS();
        const indexPath = kbIndexFile(this.baseDir);

        const indexExists = await fs.exists(indexPath);
        if (!indexExists) {
            this.books = new Map();
            await this.saveIndex();
        } else {
            try {
                const content = await fs.read(indexPath);
                const fm = this.parseFrontmatter(content);
                const booksData = fm.books as Record<string, unknown>[] | undefined;
                if (Array.isArray(booksData)) {
                    this.books = new Map();
                    for (const book of booksData) {
                        const migrated = this.migrateBookData(book);
                        if (!isSafeBookId(migrated.id)) {
                            log.warn('[KnowledgeBaseManager] 索引含非法 book.id，已丢弃:', migrated.id);
                            continue;
                        }
                        this.books.set(migrated.id, migrated);
                    }
                } else {
                    // 索引存在但没有 books 数组：要么是空库，要么是结构不认识。
                    // 不能直接当空库——后续任何一次 saveIndex 都会把「读不懂」写成「一本书都没有」。
                    throw new Error('索引缺少 books 数组');
                }
            } catch (e) {
                log.warn('[KnowledgeBaseManager] 索引文件解析失败，正在从书籍目录重建:', e);
                await this.rebuildIndexFromBooks(indexPath);
            }
        }

        this.adjustCacheCapacity(this.books.size);
        // 整表被替换：下游检索缓存必须失效
        this.mutationSeq++;

        if (this.bookInfoCache) {
            for (const [id, book] of this.books) {
                this.bookInfoCache.set(id, book);
            }
        }
    }

    private async rebuildIndexFromBooks(indexPath: string): Promise<void> {
        const fs = this.getFS();
        const kbDir = kbKnowledgeBaseDir(this.baseDir);
        const timestamp = Date.now();
        const backupPath = `${indexPath}.bak-${timestamp}`;

        try {
            await fs.rename(indexPath, backupPath);
            log.warn(`[KnowledgeBaseManager] 损坏的索引文件已备份为: ${backupPath}`);
        // silent-ok: 索引备份失败仍继续重建，原始索引文件保留在源路径
        } catch (renameError) {
            log.warn('[KnowledgeBaseManager] 备份索引文件失败，继续重建:', renameError);
        }

        this.books = new Map();

        try {
            const allFolders = await fs.listFolders(kbDir);
            const skipDirs = new Set([
                kbConfigDir(this.baseDir),
                `${kbDir}/knowledge-vectors`,
            ]);

            const bookDirs = allFolders.filter(folder => {
                const folderPath = folder.path;
                if (skipDirs.has(folderPath)) return false;
                const parentPath = folderPath.substring(0, folderPath.lastIndexOf('/'));
                return parentPath === kbDir;
            });

            for (const bookFolder of bookDirs) {
                const bookName = bookFolder.name;
                const basicInfoPath = kbBookBasicInfoFile(bookName, this.baseDir);

                try {
                    const basicInfoExists = await fs.exists(basicInfoPath);
                    if (!basicInfoExists) continue;

                    const content = await fs.read(basicInfoPath);
                    const fm = this.parseFrontmatter(content);
                    const bookData = fm;

                    // v6.3 加固：仅接纳带有效「书名」的条目。历史/损坏的基本信息可能缺少 name
                    // （例如旧版本遗留的 `写作知识库/undefined/基本信息.md`），一旦被接纳，
                    // 后续任何 kbBookDir(book.name) 都会因 undefined.replace 抛 TypeError。
                    const validName = typeof bookData.name === 'string' && bookData.name.trim().length > 0;
                    if (bookData.id && typeof bookData.id === 'string' && validName) {
                        const migrated = this.migrateBookData(bookData);
                        this.books.set(migrated.id, migrated);
                    } else {
                        log.warn(`[KnowledgeBaseManager] 跳过缺少有效书名或 id 的基本信息: ${bookName}`);
                    }
                // silent-ok: 书籍基本信息读取失败按缺少信息继续，不写用户数据
                } catch (bookError) {
                    log.warn(`[KnowledgeBaseManager] 读取书籍基本信息失败: ${bookName}`, bookError);
                }
            }

            log.warn(`[KnowledgeBaseManager] 索引重建完成，共恢复 ${this.books.size} 本书籍`);
        // silent-ok: 索引重建失败时旧索引保持可用，下次重建重试
        } catch (rebuildError) {
            log.warn('[KnowledgeBaseManager] 索引重建过程出错:', rebuildError);
        }

        await this.saveIndex();
    }

    private async saveIndex(): Promise<boolean> {
        let ok = true;
        await this.indexWriter.enqueueAutoClean(async () => {
            const fs = this.getFS();
            const kbDir = kbKnowledgeBaseDir(this.baseDir);
            await fs.mkdir(kbDir).catch(() => undefined);

            const booksArray = Array.from(this.books.values());
            const fmContent = JSON.stringify({ books: booksArray }, null, 2);
            const content = `---\n${fmContent}\n---\n\n# 知识库索引\n\n共 ${booksArray.length} 本书籍。\n`;

            const indexPath = kbIndexFile(this.baseDir);
            // 目标已存在时不能走 rename：Obsidian 的 adapter.rename 在**目标存在**时抛
            // `Destination file already exists!`（本仓已在断言库/字数台账各踩一次）。
            // 这里漏了 exists 分流，导致首次建库后每次 saveIndex 都静默失败、
            // 索引永远停在旧内容——新导入的书重启后从列表消失（2026-11-17 实测）。
            if (await fs.exists(indexPath)) {
                await fs.write(indexPath, content);
                return;
            }
            // 原子写：先写临时文件再 rename。旧实现直接 fs.write，写到一半崩溃/同步占用
            // 会留下 0 字节 index（实测出现过），下次加载解析失败只能靠目录重建，书籍元数据全丢。
            const tmpPath = `${indexPath}.tmp`;
            await fs.write(tmpPath, content);
            await fs.rename(tmpPath, indexPath);
        }).catch(e => {
            ok = false;
            log.warn('[KnowledgeBaseManager] 索引保存失败:', e);
        });
        return ok;
    }

    private parseFrontmatter(content: string): Record<string, unknown> {
        // 兼容 CRLF：索引是用户可见的 .md，用外部编辑器保存后换行会变 \r\n。
        // 旧正则只认 `\n---`，CRLF 文件直接匹配失败 → 被当成「没有 books」→ 空库。
        const match = content.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---/);
        if (!match) return {};
        try {
            return JSON.parse(match[1]);
        // silent-ok: 无索引数据时返回空对象即真实语义
        } catch {
            return {};
        }
    }

    private async ensureBookDir(bookName: string): Promise<void> {
        const fs = this.getFS();
        const bookDir = kbBookDir(bookName, this.baseDir);
        await fs.mkdir(bookDir).catch(() => undefined);
    }

    private generateUniqueBookName(desiredName: string, excludeBookId?: string): string {
        // 唯一性必须按「落盘目录名」比较：A:B 与 A?B 原始名不同，但 sanitize 后
        // 都是 A_B，会指向同一目录并互相覆盖/删除。Windows 大小写不敏感，一并归一。
        const dirKey = (name: string): string => sanitizeName(name).toLowerCase();
        const existingNames = new Set(
            Array.from(this.books.values())
                .filter(b => !excludeBookId || b.id !== excludeBookId)
                .map(b => dirKey(b.name))
        );
        if (!existingNames.has(dirKey(desiredName))) {
            return desiredName;
        }

        const baseMatch = desiredName.match(/^(.*?)\s*\((\d+)\)$/);
        let baseName: string;
        let startNum: number;
        if (baseMatch) {
            baseName = baseMatch[1];
            startNum = parseInt(baseMatch[2], 10) + 1;
        } else {
            baseName = desiredName;
            startNum = 2;
        }

        for (let num = startNum; num < 10000; num++) {
            const candidate = `${baseName} (${num})`;
            if (!existingNames.has(dirKey(candidate))) {
                return candidate;
            }
        }

        return `${baseName} (${Date.now()})`;
    }

    /**
     * 添加书籍。
     * @param info - 参数值
     * @param options - 配置项
      * @returns BookBasicInfo 实例
     */
    async addBook(
        info: Omit<BookBasicInfo, 'id' | 'createdAt' | 'updatedAt' | 'breakdownStatus'>,
        options?: { autoClassify?: boolean }
    ): Promise<BookBasicInfo> {
        const uniqueName = this.generateUniqueBookName(info.name);
        const adjustedInfo = { ...info, name: uniqueName };

        const now = Date.now();
        const book: BookBasicInfo = {
            ...adjustedInfo,
            id: generateId(),
            createdAt: now,
            updatedAt: now,
            breakdownStatus: 'pending',
        };

        if (info.sourcePath) {
            try {
                const fs = this.getFS();
                const file = await fs.getFile(info.sourcePath);
                const size = file?.stat?.size;
                if (size !== undefined && size > MAX_SOURCE_FILE_SIZE) {
                    // 超大文件全量读入会拖垮内存（MAX_SOURCE_TEXT_LENGTH 兜底发生在读后，为时已晚）。
                    // 文案里的上限值从常量取，避免改了常量和提示不同步（AR77 缺陷 134）。
                    const limitMb = Math.round(MAX_SOURCE_FILE_SIZE / 1024 / 1024);
                    throw new Error(`源文件过大: ${Math.round(size / 1024 / 1024)}MB（上限 ${limitMb}MB），建议拆分后导入`);
                }
            } catch (e) {
                if (e instanceof Error && e.message.includes('源文件过大')) throw e;
                // 大小检查自身失败（文件不存在等），不阻止导入
            }
        }

        this.books.set(book.id, book);
        if (this.bookInfoCache) {
            this.bookInfoCache.set(book.id, book);
        }
        this.adjustCacheCapacity(this.books.size);
        await this.ensureBookDir(book.name);
        const infoSaved = await this.saveBookInfo(book);
        const indexSaved = await this.saveIndex();
        if (!infoSaved || !indexSaved) {
            // 未落盘前不能提示导入成功：回滚内存态，避免列表里出现重启后消失的书。
            this.books.delete(book.id);
            this.bookInfoCache?.delete(book.id);
            throw new Error(`书籍元数据写入失败（信息=${infoSaved ? 'ok' : 'fail'}，索引=${indexSaved ? 'ok' : 'fail'}），请检查磁盘权限/空间`);
        }

        if (options?.autoClassify) {
            try {
                await this.classifyBook(book.id);
            // silent-ok: 自动分类失败回落规则默认，不写用户设置
            } catch (e) {
                log.warn('[KnowledgeBaseManager] 自动分类失败:', e);
            }
        }

        return book;
    }

    /**
     * 删除书籍及其派生数据。
     *
     * @param bookId - 书籍 ID
     * @returns 无
     */
    async deleteBook(bookId: string): Promise<void> {
        if (!isSafeBookId(bookId)) return;
        const book = this.books.get(bookId);
        if (!book) return;

        // 先立墓碑并等写队列清空：心跳/取消竞态可能已经入队 saveBookInfo，
        // 删除目录后队列再执行 ensureBookDir 会把已删书目录重建回来。
        this.deletedBookIds.add(bookId);
        await this.bookWriter.flush().catch(() => undefined);
        await this.indexWriter.flush().catch(() => undefined);

        this.mutationSeq++;
        this.books.delete(bookId);
        if (this.bookInfoCache) {
            this.bookInfoCache.delete(bookId);
        }
        if (this.breakdownCache) {
            this.breakdownCache.deleteByPrefix(`${bookId}:`);
        }
        this.adjustCacheCapacity(this.books.size);

        const fs = this.getFS();
        const bookDir = kbBookDir(book.name, this.baseDir);
        // 与向量写入共用同一把全局锁：删除发生在 embed 中段时，
        // store 的存活复核会拒绝落盘，避免已删书向量/索引复活。
        await withWriteLock(KNOWLEDGE_VECTOR_STATE_LOCK, async () => {
            try {
                await fs.delete(bookDir);
            } catch (e) {
                // 目录没删掉就不能删索引/向量：否则书从列表消失但目录仍在，
                // 重启后要么复活要么变成无法管理的孤儿。
                this.deletedBookIds.delete(bookId);
                throw new Error(`删除书籍目录失败：${bookDir}（${e instanceof Error ? e.message : String(e)}）`);
            }
            await this.removeVectorArtifacts(bookId);
            await this.saveIndex();
        });
    }

    /**
     * 清理孤儿向量文件与失效索引条目（启动维护调用）。
     *
     * 背景：向量文件存在插件数据目录，用户用文件管理器删书/早期版本异常退出时
     * removeVectorArtifacts 不会执行 → 孤儿向量永久堆积（实测单库 7 个约 5.6MB），
     * 已删书还会继续出现在检索结果里。
     *
     * 口径（保守，只删能证明已失效的）：
     * - 书籍目录仍存在 → 视为有效，向量与其索引都保留；
     * - 目录不存在但向量存在 → 判定书已被删：删向量 + 移除索引条目；
     * - 目录与向量都不存在 → 只告警，不动索引（可能是目录被临时移走/改名）。
     *
     * 向量是派生数据，删除前只在日志记录文件名与大小。
     *
     * @returns 清理统计
     */
    async sweepOrphanVectorArtifacts(): Promise<{ removedFiles: number; removedBooks: number; bytes: number }> {
        const fsPort = this.getFS();
        const dir = kbVectorsDir();
        const indexIds = new Set(this.books.keys());
        // 索引为空有两种情况：
        // ① 书籍目录也为空 → 书确实都删了，向量是纯垃圾，可清；
        // ② 书籍目录还有书 → 索引损坏/待重建，此时绝不清文件（否则误删全部向量）。
        if (indexIds.size === 0) {
            let bookFolders = 0;
            try {
                const folders = await fsPort.listFolders(kbKnowledgeBaseDir(this.baseDir));
                bookFolders = folders.filter(folder => {
                    const name = String(folder.path || '').replace(/\\/g, '/').split('/').pop() || '';
                    return name && !name.startsWith('_') && !name.startsWith('.');
                }).length;
            } catch (e) {
                log.warn('[KnowledgeBaseManager] 扫描书籍目录失败，跳过孤儿清理:', e);
                return { removedFiles: 0, removedBooks: 0, bytes: 0 };
            }
            if (bookFolders > 0) return { removedFiles: 0, removedBooks: 0, bytes: 0 };
            let removed = 0;
            let freed = 0;
            try {
                const files = await fsPort.listFiles(dir);
                for (const file of files) {
                    const path = String(file.path || '').replace(/\\/g, '/');
                    const base = path.split('/').pop() || '';
                    if (!base.endsWith('.json') || base === 'index.json') continue;
                    const size = Number((file as unknown as { stat?: { size?: number } }).stat?.size ?? 0);
                    // canon 虚拟书（`canon:<项目>`）永远不在知识库索引里，但它是合法数据：
                    // 文件名是稳定哈希、bookId 只在内容里，必须读一遍才能判定。删掉它
                    // 用户在「语料库」攒的素材会在下次启动全部消失（P0–P3 实机验收踩到）。
                    if (await this.isCanonVectorFile(path)) continue;
                    await fsPort.delete(path);
                    removed += 1;
                    freed += Number.isFinite(size) ? size : 0;
                    log.info(`[KnowledgeBaseManager] 已清理无主向量: ${base}（${size} 字节）`);
                }
            // silent-ok: 向量目录尚未生成属正常分支
            } catch (e) {
                log.warn('[KnowledgeBaseManager] 扫描向量目录失败（可能尚未生成）:', e);
            }
            return { removedFiles: removed, removedBooks: 0, bytes: freed };
        }
        const folderBookIds = new Set<string>();
        try {
            const folders = await fsPort.listFolders(kbKnowledgeBaseDir(this.baseDir));
            for (const folder of folders) {
                const name = String(folder.path || '').replace(/\\/g, '/').split('/').pop() || '';
                if (!name || name.startsWith('_') || name.startsWith('.')) continue;
                const book = Array.from(this.books.values()).find(item => item.name === name);
                if (book) folderBookIds.add(book.id);
            }
        } catch (e) {
            log.warn('[KnowledgeBaseManager] 扫描书籍目录失败，本次跳过孤儿清理:', e);
            return { removedFiles: 0, removedBooks: 0, bytes: 0 };
        }

        let removedFiles = 0;
        let bytes = 0;
        const vectorIds = new Map<string, { path: string; size: number }>();
        try {
            const files = await fsPort.listFiles(dir);
            for (const file of files) {
                const path = String(file.path || '').replace(/\\/g, '/');
                const base = path.split('/').pop() || '';
                if (!base.endsWith('.json') || base === 'index.json') continue;
                vectorIds.set(base.replace(/\.json$/, ''), {
                    path,
                    size: Number((file as unknown as { stat?: { size?: number } }).stat?.size ?? 0),
                });
            }
        } catch (e) {
            log.warn('[KnowledgeBaseManager] 扫描向量目录失败（可能尚未生成）:', e);
        }

        const staleIds: string[] = [];
        for (const id of indexIds) {
            if (folderBookIds.has(id)) continue;
            const vector = vectorIds.get(id);
            if (!vector) {
                // 目录与向量都不存在：可能只是目录临时移走，保守不动
                log.warn(`[KnowledgeBaseManager] 书籍索引 ${id} 既无目录也无向量，保留待人工核对`);
                continue;
            }
            try {
                await fsPort.delete(vector.path);
                removedFiles += 1;
                bytes += Number.isFinite(vector.size) ? vector.size : 0;
                staleIds.push(id);
                log.info(`[KnowledgeBaseManager] 已清理已删书的向量: ${id}（${vector.size} 字节）`);
            // silent-ok: 已删书向量删除失败不影响索引一致性，下次扫描重试
            } catch (e) {
                log.warn('[KnowledgeBaseManager] 删除已删书向量失败:', vector.path, e);
            }
        }
        // 完全不在索引里的向量文件：历史遗留孤儿
        for (const [id, vector] of vectorIds) {
            if (indexIds.has(id) || folderBookIds.has(id)) continue;
            if (await this.isCanonVectorFile(vector.path)) continue;
            try {
                await fsPort.delete(vector.path);
                removedFiles += 1;
                bytes += Number.isFinite(vector.size) ? vector.size : 0;
                log.info(`[KnowledgeBaseManager] 已清理孤儿向量: ${id}（${vector.size} 字节）`);
            // silent-ok: 孤儿向量删除失败只留冗余文件，不影响索引
            } catch (e) {
                log.warn('[KnowledgeBaseManager] 删除孤儿向量失败:', vector.path, e);
            }
        }
        if (staleIds.length > 0) {
            for (const id of staleIds) this.books.delete(id);
            await this.saveIndex();
            log.info(`[KnowledgeBaseManager] 已移除 ${staleIds.length} 条失效书籍索引`);
        }
        return { removedFiles, removedBooks: staleIds.length, bytes };
    }

    /**
     * 判断向量文件是否属于 canon 虚拟书（`canon:<项目>`）。
     *
     * canon 书的向量文件名是稳定哈希，bookId 只在文件内容里；孤儿清理与知识库索引
     * 对账都触及不到它，因此必须读一遍内容再决定要不要删。读不出来按普通文件处理
     * （保持原有清理口径，避免坏文件永远清不掉）。
     *
     * @param filePath - 向量文件路径
     * @returns 是否为 canon 书向量
     */
    private async isCanonVectorFile(filePath: string): Promise<boolean> {
        try {
            const data = JSON.parse(await this.getFS().read(filePath)) as { bookId?: unknown };
            return typeof data.bookId === 'string' && isCanonBookId(data.bookId);
        } catch {
            return false;
        }
    }

    /**
     * 删除书籍对应的向量文件与索引条目。
     * 向量文件存放在独立的向量目录，递归删除书目录不会带走它们；
     * 不清理会让已删书籍继续出现在检索结果里。
     */
    private async removeVectorArtifacts(bookId: string): Promise<void> {
        if (!isSafeBookId(bookId)) return;
        const fs = this.getFS();
        const dir = kbVectorsDir();
        await fs.delete(`${dir}/${bookId}.json`).catch(() => undefined);

        const indexPath = `${dir}/index.json`;
        try {
            const raw = await fs.read(indexPath);
            const data = JSON.parse(raw) as { version?: number; books?: Array<{ bookId: string }> };
            if (!Array.isArray(data.books)) return;
            const books = data.books.filter(item => item.bookId !== bookId);
            if (books.length === data.books.length) return;
            await fs.write(indexPath, JSON.stringify({ ...data, version: data.version ?? 1, books }, null, 2));
        // silent-ok: 索引不存在/损坏时向量已删除，下次重建自动收敛
        } catch {
            // 索引不存在或损坏：向量文件已删除，下次重建索引会自动收敛
        }
    }

    /**
     * 书籍改名后同步向量文件与向量索引里的 bookName。
     * 向量文件名是 bookId，不会随目录 rename；只改目录会让向量文件保留旧书名，
     * 下一次加载按旧书名拼目录时整本书被判定为孤儿（检索永久为空）。
     * 与 KnowledgeVectorStore 的加载/写入共用一把状态锁：同书正在拆解或重向量化时，
     * 改名写入不会与「reload → embed → saveBook → saveIndex」交错；写入用「临时文件 + rename」
     * 原子替换，避免中断留下半写 JSON。内存同步交给向量存储的文件签名（path@mtime:size）重载。
     */
    private async renameVectorArtifacts(bookId: string, newName: string): Promise<void> {
        if (!isSafeBookId(bookId)) return;
        await withWriteLock(KNOWLEDGE_VECTOR_STATE_LOCK, async () => {
            const fs = this.getFS();
            const dir = kbVectorsDir();
            const bookPath = `${dir}/${bookId}.json`;

            try {
                if (await fs.exists(bookPath)) {
                    const raw = await fs.read(bookPath);
                    const data = JSON.parse(raw) as {
                        bookName?: string;
                        samples?: Array<{ bookName?: string }>;
                    };
                    data.bookName = newName;
                    if (Array.isArray(data.samples)) {
                        for (const sample of data.samples) {
                            sample.bookName = newName;
                        }
                    }
                    await this.writeJsonAtomic(bookPath, data);
                }
            } catch (e) { // silent-ok: 改名同步尽力而为，失败也不影响书籍可用
                log.warn(`[KnowledgeBaseManager] 同步向量文件书名失败: ${bookPath}`, e);
            }

            const indexPath = `${dir}/index.json`;
            try {
                if (!(await fs.exists(indexPath))) return;
                const raw = await fs.read(indexPath);
                const data = JSON.parse(raw) as {
                    books?: Array<{ bookId: string; bookName?: string }>;
                };
                if (!Array.isArray(data.books)) return;
                let changed = false;
                for (const item of data.books) {
                    if (item.bookId === bookId && item.bookName !== newName) {
                        item.bookName = newName;
                        changed = true;
                    }
                }
                if (changed) {
                    await this.writeJsonAtomic(indexPath, data);
                }
            } catch (e) { // silent-ok: 索引书名同步失败不影响检索与书籍列表
                log.warn(`[KnowledgeBaseManager] 同步向量索引书名失败: ${indexPath}`, e);
            }
        });
    }

    /** 先写临时文件再 rename，失败时清理临时文件，避免留下半写 JSON。 */
    private async writeJsonAtomic(path: string, data: unknown): Promise<void> {
        const fs = this.getFS();
        // 目标已存在时不能走 rename：Obsidian 的 adapter.rename 在目标存在时抛
        // `Destination file already exists!`（本仓已在断言库/字数台账各踩一次）。
        const exists = await fs.exists(path);
        if (exists) {
            await fs.write(path, JSON.stringify(data, null, 2));
            return;
        }
        const tmpPath = `${path}.tmp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        await fs.write(tmpPath, JSON.stringify(data, null, 2));
        await fs.rename(tmpPath, path);
    }

    /**
     * 更新书籍基础信息。
     *
     * @param bookId - 书籍 ID
     * @param updates - 更新字段
     * @returns 无
     */
    async updateBook(bookId: string, updates: Partial<BookBasicInfo>): Promise<void> {
        const book = this.books.get(bookId);
        if (!book) return;

        const oldName = book.name;
        const newName = updates.name;

        if (newName && newName !== oldName) {
            const uniqueNewName = this.generateUniqueBookName(newName, bookId);
            const fs = this.getFS();
            const oldDir = kbBookDir(oldName, this.baseDir);
            const newDir = kbBookDir(uniqueNewName, this.baseDir);

            await fs.rename(oldDir, newDir);
            const updated: BookBasicInfo = {
                ...book,
                ...updates,
                name: uniqueNewName,
                id: bookId,
                updatedAt: Date.now(),
            };
            try {
                // 向量文件按 bookId 命名，不随目录改名；文件头里的 bookName 必须同步，
                // 否则下一次启动会按旧书名拼目录、把整本向量判成孤儿。
                await this.renameVectorArtifacts(bookId, uniqueNewName);
                this.books.set(bookId, updated);
                if (this.bookInfoCache) {
                    this.bookInfoCache.set(bookId, updated);
                }
                if (this.breakdownCache) {
                    this.breakdownCache.deleteByPrefix(`${bookId}:`);
                }
                const infoSaved = await this.saveBookInfo(updated);
                const indexSaved = await this.saveIndex();
                if (!infoSaved || !indexSaved) {
                    throw new Error(`书籍改名元数据写入失败（信息=${infoSaved ? 'ok' : 'fail'}，索引=${indexSaved ? 'ok' : 'fail'}）`);
                }
            } catch (e) {
                // 目录已改名但元数据没写成功：回滚目录与内存态，避免重启后名称/索引分裂。
                this.books.set(bookId, book);
                this.bookInfoCache?.set(bookId, book);
                try {
                    await fs.rename(newDir, oldDir);
                    await this.saveBookInfo(book);
                    await this.saveIndex();
                } catch { // silent-ok: 回滚兜底失败时抛原始错误，由 UI 提示用户检查磁盘
                }
                throw e;
            }
        } else {
            const updated: BookBasicInfo = {
                ...book,
                ...updates,
                id: bookId,
                updatedAt: Date.now(),
            };

            this.books.set(bookId, updated);
            if (this.bookInfoCache) {
                this.bookInfoCache.set(bookId, updated);
            }

            const infoSaved = await this.saveBookInfo(updated);
            const indexSaved = await this.saveIndex();
            if (!infoSaved || !indexSaved) {
                this.books.set(bookId, book);
                this.bookInfoCache?.set(bookId, book);
                throw new Error(`书籍信息写入失败（信息=${infoSaved ? 'ok' : 'fail'}，索引=${indexSaved ? 'ok' : 'fail'}）`);
            }
        }
    }

    /**
     * 书籍是否仍在知识库中（按 bookId）。
     * 供向量存储做存活判定：书名可改，bookId 不会变。
     */
    /**
     * 知识库数据版本号：任何一次增删改都会递增。
     * 供检索缓存做键的一部分（同步读取，不触发 IO）。
     * @returns 数值结果
     */
    get version(): number {
        return this.mutationSeq;
    }

    /**
     * 书是否存在。
     *
     * @param bookId - 书籍 ID
     * @returns 布尔值
     */
    hasBook(bookId: string): boolean {
        return this.books.has(bookId);
    }

    /**
     * 读取书籍基础信息。
     *
     * @param bookId - 书籍 ID
     * @returns 书籍信息或 undefined
     */
    async getBook(bookId: string): Promise<BookBasicInfo | undefined> {
        if (this.bookInfoCache) {
            const cached = this.bookInfoCache.get(bookId);
            if (cached !== undefined) {
                return cached;
            }
        }
        const book = this.books.get(bookId);
        if (book && this.bookInfoCache) {
            this.bookInfoCache.set(bookId, book);
        }
        return book;
    }

    /**
     * 读取全部书籍。
     * @returns 书籍数组
     */
    async getAllBooks(): Promise<BookBasicInfo[]> {
        return Array.from(this.books.values());
    }

    /**
     * 按选项列出书籍（筛选/排序）。
     *
     * @param options - 配置项
     * @returns 书籍数组
     */
    async listBooks(options: ListBooksOptions = {}): Promise<BookBasicInfo[]> {
        let result = Array.from(this.books.values());

        if (options.themeTag) {
            result = result.filter(book => book.themeTags.includes(options.themeTag!));
        }
        if (options.techniqueTag) {
            result = result.filter(book => book.techniqueTags.includes(options.techniqueTag!));
        }
        if (options.author) {
            result = result.filter(book => book.author === options.author);
        }
        if (options.keyword) {
            const kw = options.keyword.toLowerCase();
            result = result.filter(book =>
                book.name.toLowerCase().includes(kw) ||
                (book.author?.toLowerCase().includes(kw)) ||
                (book.synopsis?.toLowerCase().includes(kw)) ||
                book.customTags.some(t => t.toLowerCase().includes(kw))
            );
        }
        if (options.status) {
            result = result.filter(book => book.breakdownStatus === options.status);
        }
        if (options.primaryGenre) {
            result = result.filter(book => book.primaryGenre === options.primaryGenre);
        }

        const sortBy = options.sortBy ?? 'createdAt';
        const sortOrder = options.sortOrder ?? 'desc';

        result.sort((a, b) => {
            let cmp = 0;
            switch (sortBy) {
                case 'name':
                    cmp = a.name.localeCompare(b.name, 'zh-CN');
                    break;
                case 'wordCount':
                    cmp = (a.wordCount ?? 0) - (b.wordCount ?? 0);
                    break;
                case 'createdAt':
                    cmp = a.createdAt - b.createdAt;
                    break;
                case 'updatedAt':
                    cmp = a.updatedAt - b.updatedAt;
                    break;
            }
            return sortOrder === 'asc' ? cmp : -cmp;
        });

        return result;
    }

    /**
     * 更新拆解状态与进度。
     *
     * @param bookId - 书籍 ID
     * @param status - 状态
     * @param progress - 参数
     * @param error - 参数
     * @param meta - 运行元数据（开始时间/请求维度/失败维度，用于 UI 判定陈旧与失败）
     * @returns 无
     */
    async setBreakdownStatus(
        bookId: string,
        status: BreakdownStatus,
        progress?: number,
        error?: string,
        meta?: {
            startedAt?: number;
            dimensions?: BreakdownDimension[];
            failedDimensions?: Array<{ dimension: BreakdownDimension; error: string }>;
            /** 实际分析字数（AR77 缺陷 141：采样模式下远小于全文字数） */
            analyzedWords?: number;
            /** 是否采样模式 */
            sampleMode?: boolean;
        },
    ): Promise<void> {
        const book = this.books.get(bookId);
        if (!book) return;

        book.breakdownStatus = status;
        book.updatedAt = Date.now();
        if (progress !== undefined) {
            book.breakdownProgress = progress;
        }
        if (status === 'processing') {
            // 进度心跳也会调 processing；只有带 startedAt 的“新任务”才重置运行元数据
            if (meta?.startedAt !== undefined) {
                book.breakdownStartedAt = meta.startedAt;
                book.failedDimensions = [];
                book.breakdownError = undefined;
            }
            if (meta?.dimensions) book.breakdownDimensions = [...meta.dimensions];
        } else if (status === 'failed' || status === 'interrupted') {
            if (meta?.startedAt !== undefined) book.breakdownStartedAt = meta.startedAt;
            if (meta?.dimensions) book.breakdownDimensions = [...meta.dimensions];
            if (meta?.failedDimensions) book.failedDimensions = meta.failedDimensions.map(item => ({ ...item }));
        } else if (status === 'completed' || status === 'pending') {
            book.failedDimensions = [];
            book.breakdownError = undefined;
            // AR77 缺陷 141：把「实际分析了多少字」记进元信息，供详情页如实展示。
            // 采样模式下 analyzedWords 远小于 wordCount（例：366 万字只分析前 10 万）。
            if (meta?.analyzedWords !== undefined) book.analyzedWords = meta.analyzedWords;
            if (meta?.sampleMode !== undefined) book.sampleMode = meta.sampleMode;
        }
        if (error !== undefined) {
            book.breakdownError = error;
        } else if (status === 'completed' || status === 'pending') {
            book.breakdownError = undefined;
        }

        if (this.bookInfoCache) {
            this.bookInfoCache.set(bookId, { ...book });
        }

        if (status === 'completed' && this.breakdownCache) {
            this.breakdownCache.deleteByPrefix(`${bookId}:`);
        }

        await this.saveBookInfo(book);
        await this.saveIndex();
    }

    /**
     * 记录向量化结果（A5）。
     * 拆解状态保持 `completed`，向量失败单独落盘，供列表徽标与详情页「重试向量化」使用。
     * @param bookId - 书籍 ID
     * @param status - 状态
     * @param error - 错误
     */
    async setVectorStatus(bookId: string, status: VectorStatus, error?: string): Promise<void> {
        const book = this.books.get(bookId);
        if (!book) return;

        book.vectorStatus = status;
        book.vectorError = status === 'failed' ? (error || '未知错误') : undefined;
        book.updatedAt = Date.now();

        if (this.bookInfoCache) {
            this.bookInfoCache.set(bookId, { ...book });
        }

        await this.saveBookInfo(book);
        await this.saveIndex();
    }

    /**
     * 恢复中断的拆解状态
     * 插件启动时调用，将所有 processing 状态的书籍重置为 interrupted
     * @returns 被恢复的书籍数量
     */
    async recoverInterruptedBooks(): Promise<number> {
        let recovered = 0;
        const recoveredBooks: BookBasicInfo[] = [];

        for (const [bookId, book] of this.books) {
            if (book.breakdownStatus === 'processing') {
                book.breakdownStatus = 'interrupted';
                book.updatedAt = Date.now();

                if (this.bookInfoCache) {
                    this.bookInfoCache.set(bookId, { ...book });
                }

                recoveredBooks.push(book);
                recovered++;
            }
        }

        if (recoveredBooks.length > 0) {
            for (const book of recoveredBooks) {
                await this.saveBookInfo(book);
            }
            await this.saveIndex();
        }

        return recovered;
    }

    private async saveBookInfo(book: BookBasicInfo): Promise<boolean> {
        // 所有「改书」的路径最终都会走到这里：先递增版本号，让下游检索缓存立即失效
        this.mutationSeq++;
        let ok = true;
        await this.bookWriter.enqueueAutoClean(async () => {
            if (this.deletedBookIds.has(book.id)) return;
            const fs = this.getFS();
            await this.ensureBookDir(book.name);

            const fmContent = JSON.stringify({
                id: book.id,
                name: book.name,
                author: book.author,
                wordCount: book.wordCount,
                themeTags: book.themeTags,
                techniqueTags: book.techniqueTags,
                customTags: book.customTags,
                // synopsis 以前只写在正文里，索引损坏后从书籍目录重建时整段丢失。
                synopsis: book.synopsis,
                createdAt: book.createdAt,
                updatedAt: book.updatedAt,
                breakdownStatus: book.breakdownStatus,
                breakdownProgress: book.breakdownProgress,
                breakdownError: book.breakdownError,
                breakdownStartedAt: book.breakdownStartedAt,
                breakdownDimensions: book.breakdownDimensions,
                failedDimensions: book.failedDimensions,
                // 向量化状态与失败原因必须落盘：重建索引后列表徽标要能还原
                vectorStatus: book.vectorStatus,
                vectorError: book.vectorError,
                sourcePath: book.sourcePath,
                primaryGenre: book.primaryGenre,
                secondaryGenres: book.secondaryGenres,
                genreConfidence: book.genreConfidence,
                genreChannel: book.genreChannel,
                genreChannelConfidence: book.genreChannelConfidence,
                primaryGenreConfidence: book.primaryGenreConfidence,
                primarySubGenre: book.primarySubGenre,
                secondarySubGenres: book.secondarySubGenres,
                primarySubGenreConfidence: book.primarySubGenreConfidence,
                genreRecommendations: book.genreRecommendations,
                qualityScores: book.qualityScores,
            }, null, 2);

            const content = `---\n${fmContent}\n---\n\n# ${book.name}\n\n${book.synopsis || ''}\n`;

            const infoPath = kbBookBasicInfoFile(book.name, this.baseDir);
            await fs.write(infoPath, content);
        }).catch(e => {
            ok = false;
            log.warn('[KnowledgeBaseManager] 书籍信息保存失败:', e);
        });
        return ok;
    }

    /**
     * 读取书籍原文（用于拆解/检索）。
     *
     * @param bookId - 书籍 ID
     * @returns 原文
     */
    async getSourceText(bookId: string): Promise<string> {
        const book = this.books.get(bookId);
        if (!book) {
            throw new Error(`书籍不存在: ${bookId}`);
        }

        const fs = this.getFS();
        const sourceTxtFile = kbBookSourceFile(book.name, this.baseDir);

        let text: string;
        try {
            text = await fs.read(sourceTxtFile);
        } catch {
            throw new Error(`源文本文件不存在: ${sourceTxtFile}`);
        }

        if (text.length === 0) {
            throw new Error(`源文本文件为空: ${sourceTxtFile}`);
        }

        if (text.length > MAX_SOURCE_TEXT_LENGTH) {
            log.warn(`[KnowledgeBaseManager] ⚠️ 源文本超过内存安全上限，已截断（非全本）: ${book.name}, 原始长度: ${text.length} 字符, 实际读取: ${MAX_SOURCE_TEXT_LENGTH} 字符, 原因: 超过 MAX_SOURCE_TEXT_LENGTH 内存保护阈值`);
            return text.slice(0, MAX_SOURCE_TEXT_LENGTH);
        }

        return text;
    }

    private async readDimensionFile(bookId: string, bookName: string, dimension: BreakdownDimension): Promise<string | null> {
        const cacheKey = `${bookId}:${dimension}`;
        if (this.breakdownCache) {
            const cached = this.breakdownCache.get(cacheKey);
            if (cached !== undefined) {
                return cached;
            }
        }

        const fs = this.getFS();
        const dimensionFiles: Record<BreakdownDimension, string> = {
            style: kbBookStyleFingerprintFile(bookName, this.baseDir),
            rhythm: kbBookRhythmAnalysisFile(bookName, this.baseDir),
            technique: kbBookWritingTechniquesFile(bookName, this.baseDir),
            structure: kbBookStructureBreakdownFile(bookName, this.baseDir),
            character: kbBookCharacterExtractionFile(bookName, this.baseDir),
            foreshadow: kbBookForeshadowDBFile(bookName, this.baseDir),
            commercial: kbBookCommercialAnalysisFile(bookName, this.baseDir),
            readability: kbBookReadabilityAnalysisFile(bookName, this.baseDir),
        };

        try {
            const content = await fs.read(dimensionFiles[dimension]);
            if (this.breakdownCache) {
                this.breakdownCache.set(cacheKey, content);
            }
            return content;
        } catch {
            return null;
        }
    }

    /**
     * 列出缺失的拆解维度。
     *
     * @param bookId - 书籍 ID
     * @returns 维度数组
     */
    async getMissingDimensions(bookId: string): Promise<BreakdownDimension[]> {
        const book = this.books.get(bookId);
        if (!book) {
            throw new Error(`书籍不存在: ${bookId}`);
        }

        const dimensions: BreakdownDimension[] = ['style', 'rhythm', 'technique', 'structure', 'character', 'foreshadow', 'commercial', 'readability'];
        const missing: BreakdownDimension[] = [];

        for (const dimension of dimensions) {
            const content = await this.readDimensionFile(bookId, book.name, dimension);
            if (content === null || content.length <= 100) {
                missing.push(dimension);
            }
        }

        return missing;
    }

    /**
     * 读取各维度完成状态。
     *
     * @param bookId - 书籍 ID
     * @returns 维度 → 状态
     */
    async getDimensionStatus(bookId: string): Promise<Record<BreakdownDimension, 'completed' | 'missing' | 'failed'>> {
        const book = this.books.get(bookId);
        if (!book) {
            throw new Error(`书籍不存在: ${bookId}`);
        }

        const dimensions: BreakdownDimension[] = ['style', 'rhythm', 'technique', 'structure', 'character', 'foreshadow', 'commercial', 'readability'];
        const status: Record<BreakdownDimension, 'completed' | 'missing' | 'failed'> = {
            style: 'missing',
            rhythm: 'missing',
            technique: 'missing',
            structure: 'missing',
            character: 'missing',
            foreshadow: 'missing',
            commercial: 'missing',
            readability: 'missing',
        };

        const failed = new Set((book.failedDimensions ?? []).map(item => item.dimension));
        for (const dimension of dimensions) {
            const content = await this.readDimensionFile(bookId, book.name, dimension);
            if (failed.has(dimension)) {
                // 本次失败的维度即使旧报告还在，也不能让重拆弹窗当成已完成
                status[dimension] = 'failed';
            } else if (content !== null && content.length > 100) {
                status[dimension] = 'completed';
            } else {
                status[dimension] = 'missing';
            }
        }

        return status;
    }

    /**
     * 设置书籍题材与置信度。
     *
     * @param bookId - 书籍 ID
     * @param primaryGenre - 主题材
     * @param secondaryGenres - 参数
     * @param confidence - 参数
     * @returns 无
     */
    async setBookGenre(bookId: string, primaryGenre: string, secondaryGenres?: string[], confidence?: number): Promise<void> {
        const book = this.books.get(bookId);
        if (!book) return;

        book.primaryGenre = primaryGenre;
        if (secondaryGenres !== undefined) {
            book.secondaryGenres = secondaryGenres;
        }
        if (confidence !== undefined) {
            book.genreConfidence = confidence;
        }
        book.updatedAt = Date.now();

        if (this.bookInfoCache) {
            this.bookInfoCache.set(bookId, { ...book });
        }

        await this.saveBookInfo(book);
        await this.saveIndex();
    }

    /**
     * 更新质量评分。
     *
     * @param bookId - 书籍 ID
     * @param scores - 分数表
     * @returns 无
     */
    async updateQualityScores(bookId: string, scores: Partial<QualityScores>): Promise<void> {
        const book = this.books.get(bookId);
        if (!book) return;

        if (!book.qualityScores) {
            book.qualityScores = {
                overall: 0,
                style: 0,
                rhythm: 0,
                technique: 0,
                structure: 0,
                character: 0,
                foreshadow: 0,
                vectorEnabled: false,
            };
        }

        book.qualityScores = {
            ...book.qualityScores,
            ...scores,
        };
        book.updatedAt = Date.now();

        if (this.bookInfoCache) {
            this.bookInfoCache.set(bookId, { ...book });
        }

        await this.saveBookInfo(book);
        await this.saveIndex();
    }

    /**
     * 按题材筛选书籍。
     *
     * @param genreId - 题材 ID
     * @returns 书籍数组
     */
    async getBooksByGenre(genreId: string): Promise<BookBasicInfo[]> {
        const result: BookBasicInfo[] = [];
        for (const book of this.books.values()) {
            if (book.primaryGenre === genreId) {
                result.push(book);
            } else if (book.secondaryGenres?.includes(genreId)) {
                result.push(book);
            }
        }
        return result;
    }

    /**
     * 基于规则/模型自动识别题材。
     *
     * @param bookId - 书籍 ID
     * @returns 题材结果或 null
     */
    async autoDetectGenre(bookId: string): Promise<{ primaryGenre: string; secondaryGenres: string[]; confidence: number } | null> {
        const book = this.books.get(bookId);
        if (!book) return null;

        const allTags = [
            ...book.themeTags,
            ...book.techniqueTags,
            ...book.customTags,
            book.name,
            book.synopsis || '',
        ].join(' ').toLowerCase();

        const genreKeywords: Record<string, string[]> = {
            xuanhuan_xianxia: ['修仙', '玄幻', '修真', '仙侠', '修炼', '功法', '法宝', '丹药', '宗门', '境界', '渡劫', '飞升', '灵根', '神识', '洞府', '秘境', '妖兽', '魔族', '仙界', '元婴', '金丹', '筑基', '炼气'],
            dushi_modern: ['都市', '重生', '系统', '神豪', '赘婿', '兵王', '校花', '总裁', '透视', '赌石', '鉴宝', '神医', '职场', '校园', '商战', '官场', '都市重生', '异能', '特种兵', '富二代'],
            keji_weilai: ['科幻', '未来', '星际', '机甲', '末世', '丧尸', '穿越', '时空', '赛博', '虚拟现实', '基因', '人工智能', '太空', '宇宙飞船', '变种人', '超能力', '末世危机', '废土'],
            lishi_junshi: ['历史', '军事', '穿越', '三国', '唐朝', '明朝', '清朝', '抗战', '特种兵', '战争', '古代', '争霸', '权谋', '宫廷', '皇帝', '将军', '谋士', '造反', '起义', '乱世'],
            xuanling_guaitan: ['灵异', '鬼怪', '惊悚', '悬疑', '恐怖', '道士', '风水', '盗墓', '阴阳', '怨灵', '驱魔', '茅山', '天师', '鬼魂', '僵尸', '探灵', '诡异', '民俗', '怪谈', '禁忌'],
            youxi_eSports: ['游戏', '电竞', '网游', '虚拟', '全息', '英雄联盟', '吃鸡', '王者', '攻略', '副本', '打怪', '升级', '装备', '公会', '战队', '职业选手', '排位', '天梯'],
            tongren_yanqing: ['同人', '言情', '爱情', '耽美', 'BL', 'GL', '甜宠', '虐恋', '穿越', '重生', '宫斗', '宅斗', '种田', '豪门', '总裁', '青春', '校园恋爱', '暗恋', '契约婚姻', '先婚后爱'],
        };

        const scores: Record<string, number> = {};
        let maxScore = 0;

        for (const [genreId, keywords] of Object.entries(genreKeywords)) {
            let score = 0;
            for (const kw of keywords) {
                const regex = new RegExp(kw.toLowerCase(), 'g');
                const matches = allTags.match(regex);
                if (matches) {
                    score += matches.length;
                }
            }
            scores[genreId] = score;
            if (score > maxScore) {
                maxScore = score;
            }
        }

        if (maxScore === 0) {
            return null;
        }

        const sortedGenres = Object.entries(scores)
            .filter(([, score]) => score > 0)
            .sort((a, b) => b[1] - a[1]);

        const primaryGenre = sortedGenres[0][0];
        const confidence = Math.min(maxScore / 20, 1);

        const secondaryGenres = sortedGenres
            .slice(1, 4)
            .filter(([, score]) => score >= maxScore * 0.3)
            .map(([genreId]) => genreId);

        return {
            primaryGenre,
            secondaryGenres,
            confidence,
        };
    }

    /**
     * 对单本书做题材分类。
     *
     * @param bookId - 书籍 ID
     * @returns 分类结果
     */
    async classifyBook(bookId: string): Promise<GenreClassificationResult> {
        const book = this.books.get(bookId);
        if (!book) {
            throw new Error(`书籍不存在: ${bookId}`);
        }

        const allTags = [
            ...book.themeTags,
            ...book.techniqueTags,
            ...book.customTags,
        ];

        let sampleText = '';
        try {
            sampleText = await this.getSourceText(bookId);
            sampleText = sampleText.slice(0, 5000);
        } catch {
            // 没有源文本时跳过
        }

        const result = await this.genreClassifier.classify({
            title: book.name,
            synopsis: book.synopsis,
            sampleText,
            tags: allTags,
        });

        book.genreChannel = result.channel.id;
        book.genreChannelConfidence = result.channel.confidence;
        // AR77 缺陷 214：置信度过低时**不落盘** primaryGenre，只留推荐候选。
        //
        // 旧实现无条件写 `book.primaryGenre = result.primaryGenre.id`，
        // 而 `confidence` 曾经恒为 1（`total / maxGenreScore` 自除自），
        // 于是「一个关于成长的故事。」被判「职场婚恋」并永久落盘。
        //
        // 现在 `confidence = (top - second) / top`（真实相对优势），
        // 低于阈值说明两个题材分数接近，不该强行定一个。
        const GENRE_PERSIST_MIN_CONFIDENCE = 0.3;
        const reliableGenre = result.primaryGenre.confidence >= GENRE_PERSIST_MIN_CONFIDENCE;
        book.primaryGenre = reliableGenre ? result.primaryGenre.id : '';
        book.primaryGenreConfidence = result.primaryGenre.confidence;
        book.secondaryGenres = result.secondaryGenres.map(g => g.id);
        book.primarySubGenre = result.primarySubGenre.id;
        book.primarySubGenreConfidence = result.primarySubGenre.confidence;
        book.secondarySubGenres = result.secondarySubGenres.map(sg => sg.id);
        book.genreConfidence = result.primaryGenre.confidence;
        book.genreRecommendations = result.topGenres.slice(0, 3).map(g => ({
            genreId: g.id,
            subGenreId: g.subGenreId,
            confidence: g.total,
        }));
        book.updatedAt = Date.now();

        if (this.bookInfoCache) {
            this.bookInfoCache.set(bookId, { ...book });
        }

        await this.saveBookInfo(book);
        await this.saveIndex();

        return result;
    }

    /**
     * 更新书籍题材。
     * @param bookId - 书籍 ID
     * @param updates - 参数值
     */
    async updateBookGenre(
        bookId: string,
        updates: {
            channel?: 'male' | 'female' | 'neutral';
            primaryGenre?: string;
            primarySubGenre?: string;
        }
    ): Promise<void> {
        const book = this.books.get(bookId);
        if (!book) return;

        if (updates.channel !== undefined) {
            book.genreChannel = updates.channel;
        }
        if (updates.primaryGenre !== undefined) {
            book.primaryGenre = updates.primaryGenre;
        }
        if (updates.primarySubGenre !== undefined) {
            book.primarySubGenre = updates.primarySubGenre;
        }

        book.updatedAt = Date.now();

        if (this.bookInfoCache) {
            this.bookInfoCache.set(bookId, { ...book });
        }

        await this.saveBookInfo(book);
        await this.saveIndex();
    }

    /**
     * 取底层知识库实例。
     * @returns 知识库
     */
    getKnowledgeBase(): WebnovelKnowledgeBase {
        return this.kb;
    }

    /**
     * 取题材分类器。
     * @returns 分类器
     */
    getGenreClassifier(): GenreClassifier {
        return this.genreClassifier;
    }

    /**
     * 取知识库根目录。
     * @returns 根目录或 undefined
     */
    getBaseDir(): string | undefined {
        return this.baseDir;
    }

    /**
     * 替换向量化提供方。
     *
     * @param embeddingProvider - 向量提供方
     * @returns 无
     */
    setEmbeddingProvider(embeddingProvider: EmbeddingProvider): void {
        this.genreClassifier = new GenreClassifier(this.kb, embeddingProvider, this.preferenceMemory);
    }

    /**
     * 批量分类指定书籍。
     *
     * @param bookIds - 书籍 ID 列表
     * @returns 书 id → 结果
     */
    async classifyBatch(bookIds: string[]): Promise<Map<string, GenreClassificationResult>> {
        const results = new Map<string, GenreClassificationResult>();
        for (const bookId of bookIds) {
            try {
                const result = await this.classifyBook(bookId);
                results.set(bookId, result);
            } catch (e) {
                log.warn(`[KnowledgeBaseManager] 批量分类失败 ${bookId}:`, e);
            }
        }
        return results;
    }

    /**
     * 分类所有未分类书籍。
     * @returns 书 id → 结果
     */
    async classifyAllUncategorized(): Promise<Map<string, GenreClassificationResult>> {
        const uncategorized = Array.from(this.books.values()).filter(b => !b.primaryGenre);
        return this.classifyBatch(uncategorized.map(b => b.id));
    }

    /**
     * recordGenreCorrection 方法。
     * @param bookId - 书籍 ID
     * @param corrections - 参数值
     */
    async recordGenreCorrection(
        bookId: string,
        corrections: {
            channel?: 'male' | 'female' | 'neutral';
            primaryGenre?: string;
            primarySubGenre?: string;
        }
    ): Promise<void> {
        const book = this.books.get(bookId);
        if (!book) return;

        const allTags = [
            ...book.themeTags,
            ...book.techniqueTags,
            ...book.customTags,
            book.name,
        ];

        this.preferenceMemory.recordCorrection({
            bookId,
            bookTitle: book.name,
            originalChannel: book.genreChannel,
            correctedChannel: corrections.channel,
            originalGenre: book.primaryGenre,
            correctedGenre: corrections.primaryGenre,
            originalSubGenre: book.primarySubGenre,
            correctedSubGenre: corrections.primarySubGenre,
            bookKeywords: allTags,
        });

        if (corrections.channel !== undefined) {
            book.genreChannel = corrections.channel;
        }
        if (corrections.primaryGenre !== undefined) {
            book.primaryGenre = corrections.primaryGenre;
        }
        if (corrections.primarySubGenre !== undefined) {
            book.primarySubGenre = corrections.primarySubGenre;
        }
        book.updatedAt = Date.now();

        if (this.bookInfoCache) {
            this.bookInfoCache.set(bookId, { ...book });
        }

        await this.saveBookInfo(book);
        await this.saveIndex();
    }

    /**
     * 取题材偏好记忆。
     * @returns 偏好记忆
     */
    getPreferenceMemory(): GenrePreferenceMemory {
        return this.preferenceMemory;
    }

    /**
     * 导出题材偏好为 JSON。
     * @returns JSON 文本
     */
    async exportGenrePreference(): Promise<string> {
        return this.preferenceMemory.exportConfig();
    }

    /**
     * 导入题材偏好。
     *
     * @param jsonStr - JSON 字符串
     * @returns 是否成功
     */
    async importGenrePreference(jsonStr: string): Promise<boolean> {
        const result = await this.preferenceMemory.importConfig(jsonStr);
        if (result) {
            this.genreClassifier.setPreferenceMemory(this.preferenceMemory);
        }
        return result;
    }

    /**
     * 重置题材偏好。
     * @returns 无
     */
    async resetGenrePreference(): Promise<void> {
        this.preferenceMemory.reset();
    }

    /**
     * 清空知识库缓存。
     * @returns 无
     */
    clearCache(): void {
        if (this.bookInfoCache) {
            this.bookInfoCache.clear();
        }
        if (this.breakdownCache) {
            this.breakdownCache.clear();
        }
    }

    /**
     * 失效单本书缓存。
     *
     * @param bookId - 书籍 ID
     * @returns 无
     */
    invalidateBookCache(bookId: string): void {
        if (this.bookInfoCache) {
            this.bookInfoCache.delete(bookId);
        }
        if (this.breakdownCache) {
            this.breakdownCache.deleteByPrefix(`${bookId}:`);
        }
    }

    /**
     * 清理过期缓存。
     * @returns 清理数量
     */
    pruneExpiredCache(): number {
        let count = 0;
        if (this.bookInfoCache) {
            count += this.bookInfoCache.pruneExpired();
        }
        if (this.breakdownCache) {
            count += this.breakdownCache.pruneExpired();
        }
        return count;
    }

    get cacheStats(): { bookInfoSize: number; breakdownSize: number } {
        return {
            bookInfoSize: this.bookInfoCache?.size ?? 0,
            breakdownSize: this.breakdownCache?.size ?? 0,
        };
    }

    /**
     * 把待写数据刷盘。
     * @returns 无
     */
    /** EngineRegistry 卸载契约：冲刷串行写队列 */
    async dispose(): Promise<void> {
        await this.flush();
    }

    /**
     * 冲刷串行写队列（卸载/测试隔离用）。
     *
     * @returns 无
     */
    async flush(): Promise<void> {
        await this.indexWriter.flush();
        await this.bookWriter.flush();
        await this.preferenceWriter.flush();
        await this.preferenceMemory.flush();
    }

    get hasPendingWrites(): boolean {
        return this.indexWriter.isDirty || this.bookWriter.isDirty || this.preferenceWriter.isDirty;
    }
}
