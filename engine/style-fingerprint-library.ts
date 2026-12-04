/**
 * style-fingerprint-library.ts — 写作指纹库引擎
 *
 * 功能：管理模板、全局和项目级的写作指纹，支持增删改查和向量检索
 * 对应优化方向：风格一致性
 *
 * v2 升级：
 * - 新增 template 层（模板指纹）
 * - 新增 GlobalFingerprintStateStore（项目级全局指纹启用状态）
 * - 新增层间复制和模板同步功能
 * - 新增 v1 → v2 数据迁移（shape: tags/scope）
 * - 新增 V1 → V2 维度迁移（7 维 → 12 维，含备份/回滚）
 */

import { App } from 'obsidian';
import { FileSystemPort, ObsidianFileSystem } from '@/shared/file-system-port';
import {
    globalFingerprintsFile,
    globalFingerprintLibraryDir,
    projectFingerprintsFile,
    projectFingerprintLibraryDir,
    templateFingerprintsFile,
    templateFingerprintLibraryDir,
    projectGlobalFingerprintStateFile,
    projectFingerprintIntensityFile,
    globalFingerprintIntensityFile,
} from '@/shared/paths';
import { SerializedWriter } from '@/shared/serialized-writer';
import { StyleVectorStore, type StyleSimilarityResult, type StyleBlendOptions, type StyleInterpolationOptions, type StyleDimension, STYLE_DIMENSIONS } from './style-vector-store';
import type { EmbeddingProvider } from './embedding/embedding-provider';
import { getSharedEmbeddingProvider } from './embedding/embedding-service';
import { vectorizeFingerprintSamples, vectorizeFingerprintSamplesBatch, deleteFingerprintSamples } from './style/style-sample-service';
import {
    migrateFileV1ToV2,
    migrateV1ToV2,
    needsV1ToV2Migration,
} from './style/fingerprint-migrator';
import { V2_NEW_DIMENSIONS, type V2Fingerprint, type StyleDimensionKeyV2, type StyleFingerprintFeaturesV2 } from './style/style-dimensions-v2';
import { StyleFeaturesAnalyzerV2, type StyleAnalysisResultV2 } from './style/style-features-v2';
import {
    StyleVectorStoreV2,
    type StyleFingerprintVectorsV2,
    type StyleSimilarityResultV2,
    type StyleVectorModelMismatch,
} from './style/style-vector-store-v2';
import { createLogger } from '@/shared/logger';
import { extractKeywordTokens } from '@/shared/keyword-tokens';

const log = createLogger('StyleFingerprintLibrary');
import {
    FingerprintBlenderV2,
    type BlendSource,
    type BlendOptions,
    type BlendResult,
    type BlendedFingerprint,
} from './style/fingerprint-blender-v2';
import {
    getStyleIntensityEngine,
    type StyleIntensityEngine,
    type StyleIntensityConfig,
    type StyleIntensityPreview,
    DEFAULT_INTENSITY_CONFIG,
} from './style/style-intensity-engine';

/**
 * 指纹统计。
 */
export interface StyleFingerprintStats {
    avgSentenceLength: number;
    avgParagraphLength: number;
    dialogueRatio: number;
    descriptionRatio: number;
    wordCount: number;
    /** 句长标准差；旧数据可能缺失 */
    sentenceLengthStdDev?: number;
    /** 短句（<=12 字）占比；旧数据可能缺失 */
    shortSentenceRatio?: number;
    /** 长句（>=30 字）占比；旧数据可能缺失 */
    longSentenceRatio?: number;
    /** 含引号的对话段占比；旧数据可能缺失 */
    dialogueTurnRatio?: number;
    /** 段长标准差；旧数据可能缺失 */
    paragraphLengthStdDev?: number;
    /** 去重字符数 / 总字符数；旧数据可能缺失 */
    lexicalDiversity?: number;
}

/**
 * V1 风格指纹特征（7 维字符串描述）
 * @legacy 与 V2 并存：V1 是跨模块互操作投影（7 维字符串，直接拼进提示词），
 * 不计划移除；12 维定量数据按 id 另存一份，见 StyleFingerprintFeaturesV2。
 * @see {@link import('./style/style-dimensions-v2').StyleFingerprintFeaturesV2}
 */
export interface StyleFingerprintFeatures {
    sentenceRhythm: string;
    wordPreference: string;
    narrativeStyle: string;
    rhetoric: string;
    dialogueStyle: string;
    paragraphStructure: string;
    overallTone: string;
}

/**
 * V1 风格指纹（7 维特征）
 * @legacy 与 V2 并存：内存与消费方用的是这份 V1 投影，磁盘上另有 V2 定量版本
 * （按 id 缓存，见 getV2Fingerprint），两者不是替代关系，V1 不计划移除。
 * @see {@link import('./style/style-dimensions-v2').V2Fingerprint}
 */
export interface StyleFingerprint {
    id: string;
    name: string;
    source: string;
    scope: 'template' | 'global' | 'project';
    enabled: boolean;
    tags: string[];
    stats: StyleFingerprintStats;
    features: StyleFingerprintFeatures;
    samples: string[];
    extractedAt: number;
    sourceText?: string;
}

/**
 * 向量存储接口。
 */
export interface VectorStore {
    add(fingerprintId: string, samples: string[]): Promise<void>;
    /**
     * fingerprintId 用于上游过滤已禁用指纹、以及按指纹做多样性筛选；旧实现可不返回
     *
     * @param query - 查询串
     * @param topN - 顶部编号
      * @returns string }>> 结果
     */
    search(query: string, topN?: number): Promise<Array<{ sample: string; score: number; fingerprintId?: string }>>;
    delete(fingerprintId: string): Promise<void>;
}

/**
 * 重填指纹选项。
 */
export interface RefillFingerprintOptions {
    refillFeatures?: boolean;
    refillSamples?: boolean;
    reVectorize?: boolean;
}

/**
 * 相似风格检索选项。
 */
export interface SearchSimilarStylesOptions {
    topN?: number;
    minScore?: number;
    dimensionWeights?: Partial<Record<StyleDimension, number>>;
    scopes?: Array<'template' | 'global' | 'project'>;
}

export { StyleVectorStore, StyleSimilarityResult, StyleBlendOptions, StyleInterpolationOptions, StyleDimension, STYLE_DIMENSIONS };

type V1StyleFingerprint = Omit<StyleFingerprint, 'tags' | 'scope'> & { tags?: string[]; scope?: string };

function generateId(): string {
    return 'fp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
}

/**
 * V2 维度 ← V1 投影字段（这 7 维的 description 由 AI 抽取写，本地分析器的规则文案要让位）。
 */
const V2_TO_V1_DESCRIPTION_MAP: Record<string, keyof StyleFingerprintFeatures> = {
    rhythm: 'sentenceRhythm',
    wordChoice: 'wordPreference',
    perspective: 'narrativeStyle',
    rhetoric: 'rhetoric',
    dialogue: 'dialogueStyle',
    narration: 'paragraphStructure',
    languageTexture: 'overallTone',
};

/**
 * 判断 V2 条目是否缺 V2 新增维度（格式异常也视为缺）。
 * @param v2 - V2 指纹
 * @returns 是否有未补齐的维度
 */
function hasPendingV2Dimensions(v2: Partial<V2Fingerprint>): boolean {
    for (const key of V2_NEW_DIMENSIONS) {
        const dim = v2.features?.[key] as { status?: string; description?: string } | undefined;
        if (!dim || dim.status !== 'complete' || !dim.description) return true;
    }
    return false;
}

/**
 * StyleFingerprintLibrary 类。
 */
export class StyleFingerprintLibrary {
    private app: App;
    private project?: string;
    private fs: FileSystemPort | null = null;
    private templateFingerprints: Map<string, StyleFingerprint> = new Map();
    private globalFingerprints: Map<string, StyleFingerprint> = new Map();
    private projectFingerprints: Map<string, StyleFingerprint> = new Map();
    private globalFingerprintStates: Map<string, Record<string, boolean>> = new Map();

    private templateWriter = new SerializedWriter({ debug: false });
    private globalWriter = new SerializedWriter({ debug: false });
    private projectWriter = new SerializedWriter({ debug: false });
    private globalStateWriter = new SerializedWriter({ debug: false });
    /** 上次加载的指纹文件签名；用于感知其他实例（指纹库 UI）的新增/删除/启停 */
    private fingerprintSignature: string | null = null;

    private styleVectorStoreGlobal?: StyleVectorStore;
    private styleVectorStoreProject?: StyleVectorStore;
    /** V2 12 维向量库（生产接线：按 scope 懒加载） */
    private styleVectorStoreV2Global?: StyleVectorStoreV2;
    private styleVectorStoreV2Project?: StyleVectorStoreV2;
    /**
     * 加载时保留的 V2 12 维指纹。
     * 旧实现把磁盘上的 V2 文件统一转回 V1（只保留 7 维字符串），
     * 导致 12 维特征在内存中直接丢失；这里单独保留一份，供 V2 向量/检索使用。
     */
    private v2Fingerprints: Map<string, V2Fingerprint> = new Map();
    /** 本次会话已完成十二维回填的作用域（避免每次 load 都整文件重算） */
    private backfilledScopes: Set<'template' | 'global' | 'project'> = new Set();
    private embeddingClient?: EmbeddingProvider;
    /** V2 多指纹融合引擎（懒加载） */
    private fingerprintBlenderV2?: FingerprintBlenderV2;
    /** V2 风格迁移强度引擎（懒加载） */
    private intensityEngine?: StyleIntensityEngine;
    /** 项目级指纹强度配置（按 projectId 索引，每个项目下 fpId → StyleIntensityConfig） */
    private intensityConfigs: Map<string, Record<string, StyleIntensityConfig>> = new Map();
    /** 强度配置读取失败的项目：禁止以空配置为基线整体保存 */
    private intensityLoadFailures = new Set<string>();
    /**
     * 全局默认强度配置读取失败标记（DSH-20261113-21/22）：
     * 置位期间禁止 setGlobalIntensityConfig / removeGlobalIntensityConfig /
     * saveGlobalIntensityConfigs 写盘——否则空表整份覆盖会抹掉全部全局强度。
     */
    private globalIntensityLoadFailed = false;
    /** 全局默认强度（v4.83.1：全局指纹跨项目通用，项目覆盖优先于它） */
    private globalIntensityConfigs: Record<string, StyleIntensityConfig> = {};
    /** 强度配置序列化写入器 */
    private intensityConfigWriter = new SerializedWriter({ debug: false });
    /**
     * 指纹文件加载签名（path → mtime:size）。
     * 同一签名下重复 load 直接复用内存，不再整文件读取 + V1→V2 迁移。
     */
    private loadedFileSignatures = new Map<string, string>();

    constructor(app: App, project?: string) {
        this.app = app;
        this.project = project;
        // V2 向量检索依赖 embedding；生产入口不再需要逐个手动 setEmbeddingClient
        const shared = getSharedEmbeddingProvider();
        if (shared) this.setEmbeddingClient(shared);
    }

    /** 项目级单例：同一项目共享一个库实例，避免多实例并发读改写互相覆盖 */
    private static readonly instances = new Map<string, StyleFingerprintLibrary>();

    /**
     * 取项目级指纹库（单例）。
     *
     * @param app - Obsidian 应用实例
     * @param project - 项目 ID；省略为全局作用域
     * @returns StyleFingerprintLibrary 实例
     */
    static get(app: App, project?: string): StyleFingerprintLibrary {
        const key = String(project || '').trim() || '__global__';
        let instance = StyleFingerprintLibrary.instances.get(key);
        if (!instance) {
            instance = new StyleFingerprintLibrary(app, project);
            StyleFingerprintLibrary.instances.set(key, instance);
        }
        return instance;
    }

    /**
     * 运行时切换 embedding provider：所有已存在实例重建向量库引用。
     *
     * @param provider - 新 provider
     */
    static refreshEmbeddingClientForAll(provider: EmbeddingProvider): void {
        for (const instance of StyleFingerprintLibrary.instances.values()) {
            instance.setEmbeddingClient(provider);
        }
    }

    /**
     * 项目删除/重命名时释放旧实例（避免同名重建复用旧数据）。
     *
     * @param project - 项目 ID
     */
    static evict(project: string): void {
        // 删除/改名后的目录已不存在：这里只丢引用，绝不能再 flush（flush 会按旧路径 mkdir 重建目录）。
        // 改名前的收尾由 flushProject() 负责。
        const key = String(project || '').trim() || '__global__';
        StyleFingerprintLibrary.instances.delete(key);
    }

    /**
     * 目录变更前收尾：冲刷并释放该项目实例（改名/迁移先调用，避免异步 flush 重建旧目录）。
     *
     * @param project - 项目键
     * @returns 完成 Promise
     */
    static async flushProject(project: string): Promise<void> {
        const key = String(project || '').trim() || '__global__';
        const instance = StyleFingerprintLibrary.instances.get(key);
        if (!instance) return;
        await instance.flush().catch(() => undefined);
        StyleFingerprintLibrary.instances.delete(key);
    }

    /** 插件卸载/热重载：冲刷全部实例并释放引用 */
    static async flushAll(): Promise<void> {
        const instances = [...StyleFingerprintLibrary.instances.values()];
        StyleFingerprintLibrary.instances.clear();
        await Promise.all(instances.map(instance => instance.flush().catch(() => undefined)));
    }

    /**
     * 注入向量客户端。
     *
     * @param client - 客户端实例
     */
    setEmbeddingClient(client: EmbeddingProvider): void {
        this.embeddingClient = client;
        this.styleVectorStoreGlobal = undefined;
        this.styleVectorStoreProject = undefined;
        this.styleVectorStoreV2Global = undefined;
        this.styleVectorStoreV2Project = undefined;
    }

    /**
     * 切换活动项目。
     *
     * 项目层的三张表（指纹、V2 缓存、向量库）都跟 project 绑定：
     * 直接改 project 字段会让新项目在 load 之前先读到上一个项目的指纹。
     */
    /**
     * 当前绑定的项目（无项目时为 undefined）
     *
      * @returns 文本结果 或 undefined
     */
    get activeProject(): string | undefined {
        return this.project;
    }

    /**
     * 切换当前项目（可传空）。
     *
     * @param project - 参数
     */
    setProject(project?: string): void {
        if (this.project === project) return;
        this.project = project;
        this.projectFingerprints = new Map();
        // 切项目清空内存 Map 后，旧项目的“已加载签名”必须一起失效，
        // 否则切回同一项目会命中缓存却返回空表。
        this.loadedFileSignatures.clear();
        for (const [id, fp] of this.v2Fingerprints) {
            if (fp.scope === 'project') this.v2Fingerprints.delete(id);
        }
        // 向量库里带旧 project 路径，必须重建
        this.styleVectorStoreProject = undefined;
        this.styleVectorStoreV2Project = undefined;
    }

    private getGlobalStyleVectorStoreV2(): StyleVectorStoreV2 | undefined {
        if (!this.embeddingClient) return undefined;
        if (!this.styleVectorStoreV2Global) {
            this.styleVectorStoreV2Global = new StyleVectorStoreV2(
                this.app,
                'global',
                this.embeddingClient
            );
        }
        return this.styleVectorStoreV2Global;
    }

    private getProjectStyleVectorStoreV2(): StyleVectorStoreV2 | undefined {
        if (!this.embeddingClient || !this.project) return undefined;
        if (!this.styleVectorStoreV2Project) {
            this.styleVectorStoreV2Project = new StyleVectorStoreV2(
                this.app,
                'project',
                this.embeddingClient,
                this.project
            );
        }
        return this.styleVectorStoreV2Project;
    }

    private getStyleVectorStoreV2ForScope(scope: 'template' | 'global' | 'project'): StyleVectorStoreV2 | undefined {
        switch (scope) {
            case 'template':
            case 'global':
                return this.getGlobalStyleVectorStoreV2();
            case 'project':
                return this.getProjectStyleVectorStoreV2();
        }
    }

    private getGlobalStyleVectorStore(): StyleVectorStore | undefined {
        if (!this.embeddingClient) return undefined;
        if (!this.styleVectorStoreGlobal) {
            this.styleVectorStoreGlobal = new StyleVectorStore(
                this.app,
                'global',
                this.embeddingClient
            );
        }
        return this.styleVectorStoreGlobal;
    }

    private getProjectStyleVectorStore(): StyleVectorStore | undefined {
        if (!this.embeddingClient || !this.project) return undefined;
        if (!this.styleVectorStoreProject) {
            this.styleVectorStoreProject = new StyleVectorStore(
                this.app,
                'project',
                this.embeddingClient,
                this.project
            );
        }
        return this.styleVectorStoreProject;
    }

    private getStyleVectorStoreForScope(scope: 'template' | 'global' | 'project'): StyleVectorStore | undefined {
        switch (scope) {
            case 'template':
            case 'global':
                return this.getGlobalStyleVectorStore();
            case 'project':
                return this.getProjectStyleVectorStore();
        }
    }

    private getFS(): FileSystemPort {
        if (!this.fs) {
            this.fs = new ObsidianFileSystem(this.app);
        }
        return this.fs;
    }

    /**
     * 指纹文件当前的 mtime/size 签名；端口不支持 stamp 时返回 null（禁用缓存）。
     *
     * @param path - 指纹文件路径
     * @returns 签名或 null
     */
    private async fingerprintFileSignature(path: string): Promise<string | null> {
        const fs = this.getFS();
        if (typeof fs.getFileStamp !== 'function') return null;
        try {
            const stamp = await fs.getFileStamp(path);
            return stamp ? `${stamp.mtime}:${stamp.size}` : 'missing';
        } catch {
            return null;
        }
    }

    /**
     * 判断是否需要重读指纹文件。
     *
     * @param path - 指纹文件路径
     * @returns 是否需要重读与当前签名
     */
    private async shouldReloadFingerprintFile(path: string): Promise<{ reload: boolean; signature: string | null }> {
        const signature = await this.fingerprintFileSignature(path);
        if (signature === null) return { reload: true, signature: null };
        return {
            reload: this.loadedFileSignatures.get(path) !== signature,
            signature,
        };
    }

    /** 记录已加载签名；null 表示端口不支持 stamp，清掉旧缓存 */
    private markFingerprintFileLoaded(path: string, signature: string | null): void {
        if (signature === null) this.loadedFileSignatures.delete(path);
        else this.loadedFileSignatures.set(path, signature);
    }

    /** 写盘后让下一次 load 重读 */
    private invalidateFingerprintFile(path: string): void {
        this.loadedFileSignatures.delete(path);
    }

    // ============================================================
    // Template 层方法
    // ============================================================

    /**
     * 读取一个指纹文件。
     * - 文件不存在：返回 []（真空库）
     * - 读取/解析失败：损坏文件改名留档后返回 null，调用方保留内存状态。
     *   旧实现直接清空内存映射，下一次 save* 就会用空数组覆盖磁盘 ——
     *   一次瞬时读失败或一个坏字节就能把整库抹掉。
     */
    private async readFingerprintFile(path: string): Promise<unknown[] | null> {
        const fs = this.getFS();
        try {
            const data = await fs.read(path);
            const parsed = JSON.parse(data) as unknown;
            if (Array.isArray(parsed)) {
                return parsed.filter(item => !!item && typeof item === 'object');
            }
            return parsed && typeof parsed === 'object' ? [parsed] : [];
        } catch (e) { // silent-ok: 读取失败已留档为 .corrupt 备份并返回 null，调用方按「文件损坏」处理，不是当成空列表
            const exists = await fs.exists(path).catch(() => true);
            if (!exists) return [];
            await fs.rename(path, `${path}.corrupt-${Date.now()}.bak`).catch(() => undefined);
            log.warn(`[StyleFingerprintLibrary] 指纹文件读取失败，已留档待人工恢复: ${path}`, e);
            return null;
        }
    }

    /**
     * 加载模板指纹。
     * @returns 指纹数组
     */
    async loadTemplate(): Promise<StyleFingerprint[]> {
        const path = templateFingerprintsFile();
        const decision = await this.shouldReloadFingerprintFile(path);
        if (!decision.reload) return Array.from(this.templateFingerprints.values());
        // 自动检测并迁移 V1 → V2 维度（幂等，已迁移则跳过）
        // DSH-20261113-22 ③：迁移失败只影响 V2 维度可用性（V1 投影仍可用），
        // 但必须如实记录——静默吞掉会让 UI 无法显示迁移失败。
        await this.migrateV1ToV2Dimensions('template').catch(() => undefined);

        const parsed = await this.readFingerprintFile(path);
        if (!parsed) return Array.from(this.templateFingerprints.values());

        const items = parsed as (StyleFingerprint | V1StyleFingerprint | V2Fingerprint)[];
        this.collectV2Fingerprints(items, 'template');
        for (const item of items) {
            const maybeV2 = item as Partial<V2Fingerprint>;
            if (maybeV2.version === 'v2' && maybeV2.id && maybeV2.features) continue;
            const v1 = this.migrateFingerprintV1toV2(item, 'template');
            if (!this.v2Fingerprints.has(v1.id)) this.v2Fingerprints.set(v1.id, migrateV1ToV2(v1, 'template'));
        }
        this.refreshScopeProjection('template');
        this.markFingerprintFileLoaded(path, decision.signature);
        return Array.from(this.templateFingerprints.values());
    }

    /**
     * 新增模板指纹。
     *
     * @param fp - 文风指纹
     * @param analysis - 本地十二维分析（有则一并落成 V2 完整条目）
     */
    async addTemplate(fp: StyleFingerprint, analysis?: StyleAnalysisResultV2): Promise<void> {
        if (analysis) this.registerAnalysis(fp, analysis, 'template');
        this.ensureV2FromEntry(fp, 'template');
        this.refreshScopeProjection('template');
        await this.saveTemplate();
        await vectorizeFingerprintSamples(this.app, fp, this.project);
    }

    /**
     * 更新模板指纹。
     *
     * @param fp - 文风指纹
     */
    async updateTemplate(fp: StyleFingerprint): Promise<void> {
        if (!this.templateFingerprints.has(fp.id)) return;
        this.ensureV2FromEntry(fp, 'template');
        this.refreshScopeProjection('template');
        await this.saveTemplate();
        await vectorizeFingerprintSamples(this.app, fp, this.project);
    }

    /**
     * 指纹删除后清掉它的三类向量索引（V1 维度 / V2 维度 / 样章）。
     * 不清理的话磁盘上会留下库里已不存在的孤儿向量文件，
     * 12 维检索与样章检索仍会命中已删除的指纹。
     */
    private async deleteVectorIndex(
        id: string,
        scope: 'template' | 'global' | 'project',
    ): Promise<void> {
        // 模板层与全局层共用 global 向量目录
        const storeScope: 'global' | 'project' = scope === 'project' ? 'project' : 'global';
        const v1 = storeScope === 'project'
            ? this.getProjectStyleVectorStore()
            : this.getGlobalStyleVectorStore();
        const v2 = storeScope === 'project'
            ? this.getProjectStyleVectorStoreV2()
            : this.getGlobalStyleVectorStoreV2();

        await Promise.all([
            Promise.resolve(v1?.deleteFingerprintVectors(id)).catch(e =>
                log.warn('[StyleFingerprintLibrary] 删除 V1 维度向量失败:', e)),
            Promise.resolve(v2?.deleteVectors(id)).catch(e =>
                log.warn('[StyleFingerprintLibrary] 删除 V2 维度向量失败:', e)),
            deleteFingerprintSamples(this.app, { id, scope }, this.project).catch(e =>
                log.warn('[StyleFingerprintLibrary] 删除样章向量失败:', e)),
        ]);
    }

    /**
     * 删除模板指纹。
     *
     * @param id - 标识
     */
    async deleteTemplate(id: string): Promise<void> {
        this.templateFingerprints.delete(id);
        this.v2Fingerprints.delete(id);
        await this.saveTemplate();
        await this.deleteVectorIndex(id, 'template');
    }

    /**
     * 取模板指纹。
     *
     * @param id - 标识
     * @returns 指纹或 undefined
     */
    getTemplate(id: string): StyleFingerprint | undefined {
        return this.templateFingerprints.get(id);
    }

    /**
     * 列出模板指纹。
     * @returns 指纹数组
     */
    listTemplate(): StyleFingerprint[] {
        return Array.from(this.templateFingerprints.values());
    }

    /**
     * 启用模板指纹。
     *
     * @param id - 标识
     */
    async enableTemplate(id: string): Promise<void> {
        const fp = this.templateFingerprints.get(id);
        if (!fp) return;
        fp.enabled = true;
        await this.saveTemplate();
    }

    /**
     * 停用模板指纹。
     *
     * @param id - 标识
     */
    async disableTemplate(id: string): Promise<void> {
        const fp = this.templateFingerprints.get(id);
        if (!fp) return;
        fp.enabled = false;
        await this.saveTemplate();
    }

    private async saveTemplate(): Promise<void> {
        await this.templateWriter.enqueueAutoClean(async () => {
            const data = Array.from(this.templateFingerprints.values())
                .map(fp => this.toPersistedFingerprint(fp, 'template'));
            await this.getFS().mkdir(templateFingerprintLibraryDir()).catch(() => undefined);
            await this.getFS().write(templateFingerprintsFile(), JSON.stringify(data, null, 2));
            this.invalidateFingerprintFile(templateFingerprintsFile());
        });
    }

    // ============================================================
    // Global 层方法
    // ============================================================

    /**
     * 加载全局指纹。
     * @returns 指纹数组
     */
    async loadGlobal(): Promise<StyleFingerprint[]> {
        const path = globalFingerprintsFile();
        const decision = await this.shouldReloadFingerprintFile(path);
        if (!decision.reload) return Array.from(this.globalFingerprints.values());
        // 自动检测并迁移 V1 → V2 维度（幂等，已迁移则跳过）
        await this.migrateV1ToV2Dimensions('global').catch(() => undefined);

        const parsed = await this.readFingerprintFile(path);
        if (!parsed) return Array.from(this.globalFingerprints.values());

        const items = parsed as (StyleFingerprint | V1StyleFingerprint | V2Fingerprint)[];
        this.collectV2Fingerprints(items, 'global');
        for (const item of items) {
            const maybeV2 = item as Partial<V2Fingerprint>;
            if (maybeV2.version === 'v2' && maybeV2.id && maybeV2.features) continue;
            const v1 = this.migrateFingerprintV1toV2(item, 'global');
            if (!this.v2Fingerprints.has(v1.id)) this.v2Fingerprints.set(v1.id, migrateV1ToV2(v1, 'global'));
        }
        this.refreshScopeProjection('global');
        this.markFingerprintFileLoaded(path, decision.signature);
        return Array.from(this.globalFingerprints.values());
    }

    /**
     * 新增全局指纹。
     *
     * @param fp - 文风指纹
     * @param analysis - 本地十二维分析（有则一并落成 V2 完整条目）
     */
    async addGlobal(fp: StyleFingerprint, analysis?: StyleAnalysisResultV2): Promise<void> {
        if (analysis) this.registerAnalysis(fp, analysis, 'global');
        this.ensureV2FromEntry(fp, 'global');
        this.refreshScopeProjection('global');
        await this.saveGlobal();
        await vectorizeFingerprintSamples(this.app, fp, this.project);
    }

    /**
     * 更新全局指纹。
     *
     * @param fp - 文风指纹
     */
    async updateGlobal(fp: StyleFingerprint): Promise<void> {
        if (!this.globalFingerprints.has(fp.id)) return;
        this.ensureV2FromEntry(fp, 'global');
        this.refreshScopeProjection('global');
        await this.saveGlobal();
        await vectorizeFingerprintSamples(this.app, fp, this.project);
    }

    /**
     * 删除全局指纹。
     *
     * @param id - 标识
     */
    async deleteGlobal(id: string): Promise<void> {
        this.globalFingerprints.delete(id);
        this.v2Fingerprints.delete(id);
        await this.saveGlobal();
        await this.deleteVectorIndex(id, 'global');
    }

    /**
     * 取全局指纹。
     *
     * @param id - 标识
     * @returns 指纹或 undefined
     */
    getGlobal(id: string): StyleFingerprint | undefined {
        return this.globalFingerprints.get(id);
    }

    /**
     * 列出全局指纹。
     * @returns 指纹数组
     */
    listGlobal(): StyleFingerprint[] {
        return Array.from(this.globalFingerprints.values());
    }

    /**
     * 启用全局指纹。
     *
     * @param id - 标识
     */
    async enableGlobal(id: string): Promise<void> {
        const fp = this.globalFingerprints.get(id);
        if (!fp) return;
        fp.enabled = true;
        await this.saveGlobal();
    }

    /**
     * 停用全局指纹。
     *
     * @param id - 标识
     */
    async disableGlobal(id: string): Promise<void> {
        const fp = this.globalFingerprints.get(id);
        if (!fp) return;
        fp.enabled = false;
        await this.saveGlobal();
    }

    private async saveGlobal(): Promise<void> {
        await this.globalWriter.enqueueAutoClean(async () => {
            const data = Array.from(this.globalFingerprints.values())
                .map(fp => this.toPersistedFingerprint(fp, 'global'));
            await this.getFS().mkdir(globalFingerprintLibraryDir()).catch(() => undefined);
            await this.getFS().write(globalFingerprintsFile(), JSON.stringify(data, null, 2));
            this.invalidateFingerprintFile(globalFingerprintsFile());
        });
    }

    // ============================================================
    // Project 层方法
    // ============================================================

    /**
     * 加载项目指纹。
     * @returns 指纹数组
     */
    async loadProject(): Promise<StyleFingerprint[]> {
        if (!this.project) return [];
        const path = projectFingerprintsFile(this.project);
        const decision = await this.shouldReloadFingerprintFile(path);
        if (!decision.reload) return Array.from(this.projectFingerprints.values());
        // 自动检测并迁移 V1 → V2 维度（幂等，已迁移则跳过）
        await this.migrateV1ToV2Dimensions('project').catch(() => undefined);

        const parsed = await this.readFingerprintFile(path);
        if (!parsed) return Array.from(this.projectFingerprints.values());

        const items = parsed as (StyleFingerprint | V1StyleFingerprint | V2Fingerprint)[];
        this.collectV2Fingerprints(items, 'project');
        for (const item of items) {
            const maybeV2 = item as Partial<V2Fingerprint>;
            if (maybeV2.version === 'v2' && maybeV2.id && maybeV2.features) continue;
            const v1 = this.migrateFingerprintV1toV2(item, 'project');
            if (!this.v2Fingerprints.has(v1.id)) this.v2Fingerprints.set(v1.id, migrateV1ToV2(v1, 'project'));
        }
        this.refreshScopeProjection('project');
        this.markFingerprintFileLoaded(path, decision.signature);
        return Array.from(this.projectFingerprints.values());
    }

    /**
     * 新增项目指纹。
     *
     * @param fp - 文风指纹
     * @param analysis - 本地十二维分析（有则一并落成 V2 完整条目）
     */
    async addProject(fp: StyleFingerprint, analysis?: StyleAnalysisResultV2): Promise<void> {
        if (!this.project) return;
        if (analysis) this.registerAnalysis(fp, analysis, 'project');
        this.ensureV2FromEntry(fp, 'project');
        this.refreshScopeProjection('project');
        await this.saveProject();
        await vectorizeFingerprintSamples(this.app, fp, this.project);
    }

    /**
     * 从知识库导入指纹：强制 scope=project 后委托 addProject 入库。
     * @param fingerprint - 指纹
     */
    async addFromKnowledge(fingerprint: StyleFingerprint): Promise<void> {
        fingerprint.scope = 'project';
        await this.addProject(fingerprint);
    }

    /**
     * 以 V2 形态新增指纹（12 维结构化直存）。
     *
     * 与 `add*`（V1 投影入内存，落盘走 toPersistedFingerprint）不同，本入口
     * 先登记 V2 缓存再落库：磁盘直接写 `version: 'v2'` 全量特征，避免
     * 「先 V1 落盘再等迁移」。同时构建 V2 逐维向量（embedding 不可用时
     * store 内部自行降级，不影响入库）。
     *
     * @param input - scope/名称/来源与本地十二维分析结果（StyleFeaturesAnalyzerV2.analyze 产出）
     * @returns 内存中的 V1 投影条目（含生成的 id）
     *
     * @example
     * ```ts
     * const analysis = await new StyleFeaturesAnalyzerV2(undefined, settings?.styleKeywordOverrides).analyze(sampleText);
     * const fp = await library.addV2Fingerprint({
     *     scope: 'project', name: '样本指纹', source: '蒸馏样本', analysis,
     * });
     * ```
     */
    async addV2Fingerprint(input: {
        scope: 'template' | 'global' | 'project';
        name: string;
        source: string;
        tags?: string[];
        enabled?: boolean;
        samples?: string[];
        sourceText?: string;
        analysis: StyleAnalysisResultV2;
    }): Promise<StyleFingerprint> {
        if (input.scope === 'project' && !this.project) {
            throw new Error('未设置项目，无法写入项目级指纹');
        }
        const id = generateId();
        const featuresV2 = input.analysis.features;
        const v1Features = this.extractV1FeaturesFromV2(featuresV2);
        const { stats } = input.analysis;
        const statsV2: V2Fingerprint['stats'] = {
            avgSentenceLength: featuresV2.rhythm.avgSentenceLength,
            avgParagraphLength: stats.totalParagraphs > 0 ? stats.totalChars / stats.totalParagraphs : 0,
            dialogueRatio: featuresV2.dialogue.dialogueRatio,
            descriptionRatio: featuresV2.description.environmentDescriptionRatio,
            wordCount: stats.totalChars,
        };
        const extractedAt = Date.now();
        const v2: V2Fingerprint = {
            id,
            name: input.name,
            source: input.source,
            scope: input.scope,
            enabled: input.enabled ?? true,
            tags: input.tags ?? [],
            version: 'v2',
            stats: statsV2,
            features: featuresV2,
            samples: input.samples ?? [],
            extractedAt,
            // 新建指纹没有 V1 历史，用投影合成 v1Backup 供加载时还原 V1 视图
            //（与 saveBlendedFingerprint 的合成方式一致）
            v1Backup: {
                features: v1Features as unknown as Record<string, string>,
                extractedAt,
                migratedAt: Date.now(),
            },
            ...(input.sourceText ? { sourceText: input.sourceText } : {}),
        };
        // 先登记 V2 缓存：save 时 toPersistedFingerprint 依据此表决定按 V2 形态落盘
        this.v2Fingerprints.set(id, v2);
        const fp: StyleFingerprint = {
            id,
            name: v2.name,
            source: v2.source,
            scope: v2.scope,
            enabled: v2.enabled,
            tags: v2.tags,
            stats: { ...statsV2 },
            features: v1Features,
            samples: v2.samples,
            extractedAt: v2.extractedAt,
            ...(input.sourceText ? { sourceText: input.sourceText } : {}),
        };
        if (input.scope === 'template') {
            await this.addTemplate(fp);
        } else if (input.scope === 'global') {
            await this.addGlobal(fp);
        } else {
            await this.addProject(fp);
        }
        try {
            const store = this.getStyleVectorStoreV2ForScope(input.scope === 'project' ? 'project' : 'global');
            await store?.addOrUpdateVectors(id, featuresV2);
        } catch (e) {
            log.warn('[StyleFingerprintLibrary] V2 逐维向量构建失败（不影响入库）:', id, e);
        }
        return fp;
    }

    /**
     * 更新 V2 指纹的十二维特征（编辑 UI 保存路径）。
     *
     * 同步做三件事，保证「V2 全量 / V1 投影 / 向量」三者一致：
     * 1. v2 缓存条目替换 features（磁盘经 toPersistedFingerprint 维持 V2 形态）；
     * 2. V1 内存条目重算 7 维投影（与投影一致的 same 检查才不会把 V2 降级）；
     * 3. V2 逐维向量重建（embedding 降级不影响保存）。
     *
     * @param id - 指纹 id
     * @param scope - 作用域
     * @param features - 编辑后的十二维特征
     * @returns 更新后的 V1 投影条目；id 不存在时返回 null
     *
     * @example
     * ```ts
     * await library.updateV2FingerprintFeatures(fp.id, 'global', editedFeatures);
     * ```
     */
    async updateV2FingerprintFeatures(
        id: string,
        scope: 'template' | 'global' | 'project',
        features: V2Fingerprint['features'],
    ): Promise<StyleFingerprint | null> {
        const v2 = this.v2Fingerprints.get(id);
        if (!v2 || v2.scope !== scope) return null;
        v2.features = features;
        // v1Backup 同步刷新：加载时 V1 视图从备份还原，不同步会出现「改完重载又变回旧值」
        const projection = this.extractV1FeaturesFromV2(features);
        v2.v1Backup = {
            features: projection as unknown as Record<string, string>,
            extractedAt: v2.extractedAt,
            migratedAt: Date.now(),
        };
        const fp = this.getFingerprint(id, scope);
        if (!fp) return null;
        fp.features = projection;
        if (scope === 'template') await this.updateTemplate(fp);
        else if (scope === 'global') await this.updateGlobal(fp);
        else await this.updateProject(fp);
        try {
            const store = this.getStyleVectorStoreV2ForScope(scope === 'project' ? 'project' : 'global');
            await store?.addOrUpdateVectors(id, features);
        } catch (e) {
            // DSH-20261113-22 ④：重建失败（embedding 降级等）不得继续用旧向量——
            // 旧向量的 updatedAt 早于本次特征更新，检索会拿旧向量配新特征。
            // 删掉旧向量：embedding 恢复后由 getOrBuildVectors 按当前特征重建；
            // 恢复前该指纹不参与 12 维检索（诚实降级优于假命中）。
            log.warn('[StyleFingerprintLibrary] V2 向量更新失败，删除旧向量防止过期命中:', id, e);
            const store = this.getStyleVectorStoreV2ForScope(scope === 'project' ? 'project' : 'global');
            await store?.deleteVectors(id).catch(() => undefined);
        }
        return fp;
    }

    /**
     * 更新项目指纹。
     *
     * @param fp - 文风指纹
     */
    async updateProject(fp: StyleFingerprint): Promise<void> {
        if (!this.project || !this.projectFingerprints.has(fp.id)) return;
        this.ensureV2FromEntry(fp, 'project');
        this.refreshScopeProjection('project');
        await this.saveProject();
        await vectorizeFingerprintSamples(this.app, fp, this.project);
    }

    /**
     * 删除项目指纹。
     *
     * @param id - 标识
     */
    async deleteProject(id: string): Promise<void> {
        if (!this.project) return;
        this.projectFingerprints.delete(id);
        this.v2Fingerprints.delete(id);
        await this.saveProject();
        await this.deleteVectorIndex(id, 'project');
    }

    /**
     * 取项目指纹。
     *
     * @param id - 标识
     * @returns 指纹或 undefined
     */
    getProject(id: string): StyleFingerprint | undefined {
        return this.projectFingerprints.get(id);
    }

    /**
     * 列出项目指纹。
     * @returns 指纹数组
     */
    listProject(): StyleFingerprint[] {
        return Array.from(this.projectFingerprints.values());
    }

    /**
     * 启用项目指纹。
     *
     * @param id - 标识
     */
    async enableProject(id: string): Promise<void> {
        const fp = this.projectFingerprints.get(id);
        if (!fp) return;
        fp.enabled = true;
        await this.saveProject();
    }

    /**
     * 停用项目指纹。
     *
     * @param id - 标识
     */
    async disableProject(id: string): Promise<void> {
        const fp = this.projectFingerprints.get(id);
        if (!fp) return;
        fp.enabled = false;
        await this.saveProject();
    }

    /**
     * 保存当前项目的指纹库。
     *
     * P0-5（v4.27）：project 与数据快照在**入队时**捕获，不能在闭包里读
     * `this.project / this.projectFingerprints`——`setProject()` 会立即清空 Map，
     * 若保存任务在切项目后才执行，就会把空表写进新项目文件（旧项目改动同时丢失）。
     */
    private async saveProject(): Promise<void> {
        const project = this.project;
        if (!project) return;
        const snapshot = Array.from(this.projectFingerprints.values())
            .map(fp => this.toPersistedFingerprint(fp, 'project'));
        await this.projectWriter.enqueueAutoClean(async () => {
            await this.getFS().mkdir(projectFingerprintLibraryDir(project)).catch(() => undefined);
            await this.getFS().write(projectFingerprintsFile(project), JSON.stringify(snapshot, null, 2));
            this.invalidateFingerprintFile(projectFingerprintsFile(project));
        });
    }

    // ============================================================
    // GlobalFingerprintStateStore - 项目级全局指纹启用状态
    // ============================================================

    /**
     * 加载项目的全局指纹启用状态。
     *
     * @param project - 参数
     * @returns id→启用
     */
    /**
     * 加载项目的全局指纹启用状态。
     *
     * 文件不存在 = 该项目还没配置过覆盖，是合法状态（返回空表）；
     * 文件存在但读/解析失败必须抛错——旧实现把它当成空表缓存，
     * 随后的启用/停用保存会用空表整份覆盖磁盘，把全部覆盖状态抹掉。
     *
     * @param project - 参数
     * @returns id→启用
     */
    async loadGlobalState(project?: string): Promise<Record<string, boolean>> {
        const targetProject = project ?? this.project;
        if (!targetProject) return {};
        const path = projectGlobalFingerprintStateFile(targetProject);
        if (!(await this.getFS().exists(path))) {
            const empty: Record<string, boolean> = {};
            this.globalFingerprintStates.set(targetProject, empty);
            return empty;
        }
        const data = await this.getFS().read(path);
        const state = JSON.parse(data) as Record<string, boolean>;
        this.globalFingerprintStates.set(targetProject, state);
        return state;
    }

    /**
     * 保存项目的全局指纹启用状态。
     *
     * @param project - 参数
     * @param state - 参数
     */
    async saveGlobalState(project?: string, state?: Record<string, boolean>): Promise<void> {
        const targetProject = project ?? this.project;
        if (!targetProject) return;
        const targetState = state ?? this.globalFingerprintStates.get(targetProject) ?? {};
        this.globalFingerprintStates.set(targetProject, targetState);
        await this.saveGlobalStateInternal(targetProject, targetState);
    }

    private async saveGlobalStateInternal(project: string, state: Record<string, boolean>): Promise<void> {
        await this.globalStateWriter.enqueueAutoClean(async () => {
            await this.getFS().mkdir(projectFingerprintLibraryDir(project)).catch(() => undefined);
            await this.getFS().write(projectGlobalFingerprintStateFile(project), JSON.stringify(state, null, 2));
        });
    }

    /**
     * 判断全局指纹在项目内是否启用。
     *
     * @param globalFpId - 全局指纹 ID
     * @param project - 参数
     * @returns 布尔值
     */
    isGlobalEnabledForProject(globalFpId: string, project?: string): boolean {
        const targetProject = project ?? this.project;
        if (!targetProject) {
            const fp = this.globalFingerprints.get(globalFpId);
            return fp?.enabled ?? true;
        }
        const state = this.globalFingerprintStates.get(targetProject);
        if (state && globalFpId in state) {
            return state[globalFpId];
        }
        const fp = this.globalFingerprints.get(globalFpId);
        return fp?.enabled ?? true;
    }

    /**
     * 指纹是否实际参与注入/评分。
     *
     * global 层用项目级覆盖状态；template/project 层用记忆中的 enabled。
     *
     * @param fpId - 指纹 ID
     * @param scope - 作用域
     * @param project - 项目（global 覆盖查询用）
     * @returns 是否启用
     */
    isFingerprintEnabledForInjection(
        fpId: string,
        scope: 'template' | 'global' | 'project',
        project?: string,
    ): boolean {
        const fp = this.getFingerprint(fpId, scope);
        if (!fp) return false;
        if (scope === 'global') return this.isGlobalEnabledForProject(fpId, project);
        return fp.enabled;
    }

    /**
     * 设置全局指纹在项目内的启用状态。
     *
     * @param globalFpId - 全局指纹 ID
     * @param enabled - 是否启用
     * @param project - 参数
     */
    async setGlobalEnabledForProject(globalFpId: string, enabled: boolean, project?: string): Promise<void> {
        const targetProject = project ?? this.project;
        if (!targetProject) return;
        // DSH-20261113-22 ②：先从磁盘加载（损坏文件会让 loadGlobalState 抛错）——
        // 旧实现只读内存缓存，读失败缓存的空表会把全部覆盖状态整份覆盖掉。
        await this.loadGlobalState(targetProject);
        let state = this.globalFingerprintStates.get(targetProject);
        if (!state) {
            state = {};
            this.globalFingerprintStates.set(targetProject, state);
        }
        state[globalFpId] = enabled;
        await this.saveGlobalStateInternal(targetProject, state);
    }

    // ============================================================
    // 风格迁移强度配置持久化（Task 5）
    // ============================================================

    /**
     * 获取强度引擎实例（懒加载）
     *
      * @returns StyleIntensityEngine 实例
     */
    getIntensityEngine(): StyleIntensityEngine {
        if (!this.intensityEngine) {
            this.intensityEngine = getStyleIntensityEngine();
        }
        return this.intensityEngine;
    }

    /**
     * 加载项目级指纹强度配置
     * - 文件不存在时返回空对象（使用默认强度 1.0）
     * - 每次调用都读盘：强度弹窗与协同引擎持有不同的库实例，
     *   缓存会让「弹窗里改完、协同 prompt 仍用旧强度」静默发生
     * @param project - 项目（路径或对象）
     * @returns 映射结果
     */
    async loadIntensityConfigs(project?: string): Promise<Record<string, StyleIntensityConfig>> {
        const targetProject = project ?? this.project;
        if (!targetProject) return {};
        // 全局默认层与项目覆盖层总是一起参与 getIntensityConfig 的判定，
        // 这里顺带加载，避免调用方只加载项目层后拿不到全局指纹的强度。
        await this.loadGlobalIntensityConfigs();
        const fs = this.getFS();
        const path = projectFingerprintIntensityFile(targetProject);
        // 文件不存在 = 该项目还没配置过强度，是合法状态。
        // 只有「读到了但读/解析失败」才禁止后续整体覆盖。
        let exists = true;
        try {
            exists = await fs.exists(path);
        } catch {
            exists = true;
        }
        if (!exists) {
            this.intensityConfigs.set(targetProject, {});
            this.intensityLoadFailures.delete(targetProject);
            return {};
        }
        try {
            const data = await fs.read(path);
            const parsed = JSON.parse(data) as unknown;
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                throw new Error('强度配置不是对象');
            }
            const configs = parsed as Record<string, StyleIntensityConfig>;
            this.intensityConfigs.set(targetProject, configs);
            this.intensityLoadFailures.delete(targetProject);
            return configs;
        } catch (e) { // silent-ok: 读失败沿用内存里已加载的强度配置，绝不回退成空对象
            // 读失败不能当成「没有强度配置」：
            // 旧实现会缓存空对象，随后 setIntensityConfig 以空对象为基线整体保存，
            // 把其他指纹已保存的强度/禁用状态永久抹掉。
            const cached = this.intensityConfigs.get(targetProject);
            if (cached) {
                log.warn('[StyleFingerprintLibrary] 强度配置读取失败，沿用内存中的现有配置:', e);
                return cached;
            }
            this.intensityLoadFailures.add(targetProject);
            log.warn('[StyleFingerprintLibrary] 强度配置读取失败，本次不缓存空值（避免覆盖磁盘）:', e);
            return {};
        }
    }

    /**
     * 读取指纹强度配置（两层：项目覆盖 → 全局默认 → 引擎默认）。
     *
     * v4.83.1：全局指纹跨项目通用，其强度此前只能按项目存，切项目就回退默认。
     * 现在改为「全局默认 + 项目覆盖」：
     * 1. 项目覆盖存在 → 用它（用户在本项目里微调过）
     * 2. 否则用全局默认（全局指纹的通用强度）
     * 3. 都没有 → 引擎默认（完全启用）
     *
     * @param fpId - 指纹 ID
     * @param project - 项目（路径或对象）
     * @returns StyleIntensityConfig 实例
     */
    getIntensityConfig(fpId: string, project?: string): StyleIntensityConfig {
        const targetProject = project ?? this.project;
        // 1) 项目覆盖优先
        if (targetProject) {
            const configs = this.intensityConfigs.get(targetProject);
            if (configs && fpId in configs) {
                return configs[fpId];
            }
        }
        // 2) 全局默认
        if (fpId in this.globalIntensityConfigs) {
            return this.globalIntensityConfigs[fpId];
        }
        // 3) 引擎默认
        return DEFAULT_INTENSITY_CONFIG;
    }

    /**
     * 强度配置是否已加载（阶段 B3「刷新契约」）。
     *
     * `getIntensityConfig` 是**同步** getter：没先 `loadIntensityConfigs` 时它返回
     * 引擎默认（1.0），调用方很容易把「未加载」误当成「用户没改过强度」。
     * 需要判定「强度是否为 0」这类真实配置的调用方，应先用本方法断言。
     *
     * @param project - 项目（缺省用实例绑定的项目）
     * @returns 是否已加载过该项目
     */
    isIntensityLoaded(project?: string): boolean {
        const target = project ?? this.project;
        if (!target) return false;
        return this.intensityConfigs.has(target);
    }

    /**
     * 当前指纹强度是否来自项目覆盖（而非全局默认/引擎默认）。
     *
     * UI 用它区分「本项目自定义」与「跟随全局」，并提供「恢复跟随全局」入口。
     *
     * @param fpId - 指纹 ID
     * @param project - 项目（路径或对象）
     * @returns 是否有项目级覆盖
     */
    hasIntensityOverride(fpId: string, project?: string): boolean {
        const targetProject = project ?? this.project;
        if (!targetProject) return false;
        const configs = this.intensityConfigs.get(targetProject);
        return Boolean(configs && fpId in configs);
    }

    /**
     * 读取全局默认强度配置（磁盘 → 内存）。
     *
     * 坏文件按「没有全局默认」处理并 warn：不能因为一个损坏的强度文件
     * 让所有指纹都拿不到强度配置。
     *
     * @returns fpId → 配置
     */
    async loadGlobalIntensityConfigs(): Promise<Record<string, StyleIntensityConfig>> {
        const fs = this.getFS();
        const path = globalFingerprintIntensityFile();
        if (!(await fs.exists(path))) {
            // 文件不存在 = 还没配置过全局默认强度，是合法状态
            this.globalIntensityConfigs = {};
            this.globalIntensityLoadFailed = false;
            return this.globalIntensityConfigs;
        }
        try {
            const data = await fs.read(path);
            const parsed = JSON.parse(data) as unknown;
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                throw new Error('全局强度配置不是对象');
            }
            this.globalIntensityConfigs = parsed as Record<string, StyleIntensityConfig>;
            this.globalIntensityLoadFailed = false;
            return this.globalIntensityConfigs;
        } catch (e) {
            // DSH-20261113-22 ②：读失败不得当成「没有」——置脏禁止后续整份覆盖写
            // （否则损坏文件会被空表覆盖，全局强度永久丢失）。
            this.globalIntensityLoadFailed = true;
            log.warn('[StyleFingerprintLibrary] 全局强度配置读取失败，本次按无全局默认处理（写入已挂禁）:', e);
            this.globalIntensityConfigs = {};
            return this.globalIntensityConfigs;
        }
    }

    /**
     * 写入全局默认强度（影响所有项目，除非该项目有覆盖）。
     *
     * @param fpId - 指纹 ID
     * @param config - 配置
     */
    async setGlobalIntensityConfig(fpId: string, config: StyleIntensityConfig): Promise<void> {
        // 先合并磁盘已有：避免只写一条时把其他全局指纹的强度整份覆盖
        await this.loadGlobalIntensityConfigs();
        if (this.globalIntensityLoadFailed) {
            throw new Error('全局强度配置读取失败，本次不保存以免整份覆盖其他指纹的配置');
        }
        this.globalIntensityConfigs[fpId] = config;
        await this.saveGlobalIntensityConfigs();
    }

    /**
     * 移除全局默认强度（该指纹回落到引擎默认）。
     *
     * @param fpId - 指纹 ID
     */
    async removeGlobalIntensityConfig(fpId: string): Promise<void> {
        await this.loadGlobalIntensityConfigs();
        if (this.globalIntensityLoadFailed) {
            throw new Error('全局强度配置读取失败，本次不保存以免整份覆盖其他指纹的配置');
        }
        if (!(fpId in this.globalIntensityConfigs)) return;
        delete this.globalIntensityConfigs[fpId];
        await this.saveGlobalIntensityConfigs();
    }

    /** 持久化全局默认强度 */
    private async saveGlobalIntensityConfigs(): Promise<void> {
        if (this.globalIntensityLoadFailed) {
            throw new Error('全局强度配置读取失败，禁止写盘（避免用空表覆盖损坏的原文件）');
        }
        await this.intensityConfigWriter.enqueueAutoClean(async () => {
            const fs = this.getFS();
            await fs.write(
                globalFingerprintIntensityFile(),
                JSON.stringify(this.globalIntensityConfigs, null, 2),
            );
        });
    }

    /**
     * 设置指定指纹的强度配置并持久化
     * @param fpId - 指纹 ID
     * @param config - 配置
     * @param project - 项目（路径或对象）
     */
    async setIntensityConfig(
        fpId: string,
        config: StyleIntensityConfig,
        project?: string
    ): Promise<void> {
        const targetProject = project ?? this.project;
        if (!targetProject) return;
        // 先合并磁盘上已有的配置：新会话里直接改一个指纹时，
        // 若只写内存里的这一条，会把其他指纹已保存的强度整份覆盖掉
        await this.loadIntensityConfigs(targetProject);
        if (this.intensityLoadFailures.has(targetProject)) {
            // 读都读不到就无法「合并」：宁可保存失败让用户重试，也不能整体覆盖
            throw new Error('强度配置读取失败，本次不保存以免覆盖其他指纹的配置');
        }
        let configs = this.intensityConfigs.get(targetProject);
        if (!configs) {
            configs = {};
            this.intensityConfigs.set(targetProject, configs);
        }
        configs[fpId] = config;
        await this.saveIntensityConfigsInternal(targetProject, configs);
    }

    /**
     * 删除指定指纹的强度配置
     * @param fpId - 指纹 ID
     * @param project - 项目（路径或对象）
     */
    async removeIntensityConfig(fpId: string, project?: string): Promise<void> {
        const targetProject = project ?? this.project;
        if (!targetProject) return;
        // 与 setIntensityConfig 同理：先读盘再删，避免把未加载的其他配置一并抹掉
        await this.loadIntensityConfigs(targetProject);
        const configs = this.intensityConfigs.get(targetProject);
        if (!configs || !(fpId in configs)) return;
        delete configs[fpId];
        await this.saveIntensityConfigsInternal(targetProject, configs);
    }

    /**
     * 预览强度效果（不修改指纹）
     * @param config - 配置
      * @returns StyleIntensityPreview 实例
     */
    previewIntensity(config: StyleIntensityConfig): StyleIntensityPreview {
        return this.getIntensityEngine().previewIntensity(config);
    }

    private async saveIntensityConfigsInternal(
        project: string,
        configs: Record<string, StyleIntensityConfig>
    ): Promise<void> {
        try {
            await this.intensityConfigWriter.enqueueAutoClean(async () => {
                await this.getFS().mkdir(projectFingerprintLibraryDir(project)).catch(() => undefined);
                await this.getFS().write(
                    projectFingerprintIntensityFile(project),
                    JSON.stringify(configs, null, 2)
                );
            });
        } catch (e) {
            // 不能吞掉：吞掉后调用方仍会弹「已保存」，用户重启才发现设置丢失
            log.warn('[StyleFingerprintLibrary] 强度配置保存失败:', e);
            throw e;
        }
    }

    // ============================================================
    // 层间复制
    // ============================================================

    /**
     * 复制指纹到其他作用域。
     *
     * @param sourceScope - 源作用域
     * @param targetScope - 目标作用域
     * @param fpId - 指纹 ID
     * @param targetProject - 参数
     * @returns 新指纹
     */
    async copyFingerprint(
        sourceScope: 'template' | 'global' | 'project',
        targetScope: 'template' | 'global' | 'project',
        fpId: string,
        targetProject?: string
    ): Promise<StyleFingerprint | null> {
        const sourceMap = this.getScopeMap(sourceScope);
        const sourceFp = sourceMap.get(fpId);
        if (!sourceFp) return null;

        const newFp: StyleFingerprint = {
            id: generateId(),
            name: sourceFp.name,
            source: sourceFp.source,
            scope: targetScope,
            enabled: true,
            tags: [...sourceFp.tags],
            stats: { ...sourceFp.stats },
            features: { ...sourceFp.features },
            samples: [...(sourceFp.samples || [])],
            extractedAt: Date.now(),
            sourceText: sourceFp.sourceText,
        };

        const effectiveTargetProject = targetProject ?? this.project;
        if (targetScope === 'project' && !effectiveTargetProject) return null;

        // 源指纹是 V2 时把 12 维结构一起带走：只复制 V1 七维字符串，
        // 副本会丢掉逐维样本/量化值，且 blendSource 之类的元数据也没了。
        const sourceV2 = this.v2Fingerprints.get(fpId);
        const v2Copy: V2Fingerprint | null = sourceV2
            ? {
                  ...sourceV2,
                  id: newFp.id,
                  name: newFp.name,
                  scope: targetScope,
                  enabled: true,
                  extractedAt: newFp.extractedAt,
                  features: JSON.parse(JSON.stringify(sourceV2.features)),
                  v1Backup: {
                      features: { ...newFp.features } as unknown as Record<string, string>,
                      extractedAt: newFp.extractedAt,
                      migratedAt: Date.now(),
                  },
              }
            : null;

        // 目标项目 ≠ 当前绑定项目时，必须交给目标项目的实例落盘：
        // 直接写 this.projectFingerprints 会被 saveProject 写到当前项目文件里。
        if (targetScope === 'project' && effectiveTargetProject !== this.project) {
            const target = StyleFingerprintLibrary.get(this.app, effectiveTargetProject);
            await target.loadProject();
            if (v2Copy) target.v2Fingerprints.set(newFp.id, v2Copy);
            await target.addProject(newFp);
            return newFp;
        }

        // 先登记 V2 副本再落盘：add* 的 save 走 toPersistedFingerprint，
        // 缓存里没有这条时才会现场迁移（5 维 pending 降级）。
        if (v2Copy) this.v2Fingerprints.set(newFp.id, v2Copy);
        if (targetScope === 'template') await this.addTemplate(newFp);
        else if (targetScope === 'global') await this.addGlobal(newFp);
        else await this.addProject(newFp);

        return newFp;
    }

    private getScopeMap(scope: 'template' | 'global' | 'project'): Map<string, StyleFingerprint> {
        switch (scope) {
            case 'template': return this.templateFingerprints;
            case 'global': return this.globalFingerprints;
            case 'project': return this.projectFingerprints;
        }
    }

    // ============================================================
    // 模板同步
    // ============================================================

    /**
     * 从模板同步指纹。
     *
     * @param project - 参数
     * @returns 增/改/删统计
     */
    async syncFromTemplate(project?: string): Promise<{ added: string[]; updated: string[]; deleted: string[] }> {
        const targetProject = project ?? this.project;
        if (!targetProject) return { added: [], updated: [], deleted: [] };

        const templateList = this.listTemplate();
        const projectList = this.listProject();
        const projectByName = new Map(projectList.map(fp => [fp.name, fp]));
        const projectById = new Map(projectList.map(fp => [fp.id, fp]));

        const added: string[] = [];
        const updated: string[] = [];
        const deleted: string[] = [];

        for (const tplFp of templateList) {
            const existing = projectByName.get(tplFp.name) ?? projectById.get(tplFp.id);
            if (!existing) {
                const newFp = await this.copyFingerprint('template', 'project', tplFp.id, targetProject);
                if (newFp) {
                    added.push(newFp.id);
                }
            } else if (tplFp.extractedAt > existing.extractedAt) {
                const updatedFp: StyleFingerprint = {
                    ...existing,
                    name: tplFp.name,
                    source: tplFp.source,
                    tags: [...tplFp.tags],
                    stats: { ...tplFp.stats },
                    features: { ...tplFp.features },
                    extractedAt: tplFp.extractedAt,
                    sourceText: tplFp.sourceText,
                };
                this.ensureV2FromEntry(updatedFp, 'project');
                this.refreshScopeProjection('project');
                updated.push(existing.id);
            }
        }

        if (updated.length > 0) {
            await this.saveProject();
        }

        return { added, updated, deleted };
    }

    // ============================================================
    // 获取启用的指纹
    // ============================================================

    /**
     * 指纹文件签名（全局指纹 + 项目指纹 + 项目全局启用状态）
     * 文件不可读时返回 null：调用方应保留当前内存状态
     * @param project - 项目（路径或对象）
      * @returns 文本结果 或 null
     */
    async computeFingerprintSignature(project?: string): Promise<string | null> {
        const target = project ?? this.project;
        const paths = [globalFingerprintsFile()];
        if (target) {
            paths.push(projectFingerprintsFile(target));
            paths.push(projectGlobalFingerprintStateFile(target));
        }
        const parts: string[] = [];
        for (const path of paths) {
            let stamp: { mtime: number; size: number } | null;
            try {
                // 用 getFileStamp 而不是 getFile：全局指纹文件在配置目录里，
                // getAbstractFileByPath 恒为 null → 以前签名永远是 ":missing"，
                // 新增/删除/启停全局指纹都触发不了 reloadIfChanged。
                // 端口未实现时回退到 getFile（测试桩兼容）。
                const fsPort = this.getFS();
                stamp = fsPort.getFileStamp
                    ? await fsPort.getFileStamp(path)
                    : (await fsPort.getFile(path))?.stat ?? null;
            } catch {
                return null;
            }
            parts.push(stamp ? `${path}@${stamp.mtime}:${stamp.size}` : `${path}:missing`);
        }
        return parts.join('|');
    }

    /**
     * 指纹文件变化时重新加载（新增/删除/启用/禁用）
     * 指纹库 UI 与协同引擎各持一个实例，后者的内存列表不会自动更新
     * @param project - 项目（路径或对象）
     * @returns 是否成功
     */
    async reloadIfChanged(project?: string): Promise<boolean> {
        const target = project ?? this.project;
        const signature = await this.computeFingerprintSignature(target);
        if (signature === null || signature === this.fingerprintSignature) return false;
        await this.loadGlobal();
        if (target) {
            await this.loadProject();
            await this.loadGlobalState(target);
        }
        this.fingerprintSignature = signature;
        return true;
    }

    /**
     * 读取启用的指纹。
     *
     * v4.83.1 修复：此前直接读内存表，而构造函数**不加载任何数据**，
     * 只有协同写作会在每轮前调 `reloadIfChanged`。于是 11 步执行、模式注入、
     * 资产注册、润色等 5 条消费路径**首次运行时指纹恒为空**——风格约束静默消失，
     * 用户看不到任何报错（与 KnowledgeVectorStore.search 的 ensureLoaded 自愈不一致）。
     *
     * 现在读取前先按文件签名做一次变更检查（未变化时是快速返回），
     * 让所有消费方都能拿到最新指纹，不必各自记得先 reload。
     *
     * @param project - 项目（缺省用实例绑定的项目）
     * @returns 指纹数组
     */
    async getEnabledFingerprints(project?: string): Promise<StyleFingerprint[]> {
        const targetProject = project ?? this.project;
        try {
            await this.reloadIfChanged(targetProject);
        } catch (e) {
            // 加载失败不能连带让「读指纹」抛错：退回内存现有数据，
            // 由调用方的降级上报负责可见性（与既有 readSlot 等宽容读取一致）
            log.warn('[StyleFingerprintLibrary] 读取前刷新失败，使用内存现有数据:', e);
        }

        const projectEnabled = Array.from(this.projectFingerprints.values())
            .filter(fp => fp.enabled);

        const globalEnabled = Array.from(this.globalFingerprints.values())
            .filter(fp => this.isGlobalEnabledForProject(fp.id, targetProject));

        return [...projectEnabled, ...globalEnabled];
    }

    // ============================================================
    // v1 → v2 数据迁移
    // ============================================================

    /**
     * 保留磁盘上的 V2 12 维特征。
     * `migrateFingerprintV1toV2` 为了兼容 V1 消费方会把内存数据转回 7 维，
     * 这里额外保留原始 V2 数据，避免「加载即降级」。
     */
    /**
     * 保存时决定该条目落盘的形态。
     *
     * 规范模型口径（2026-11-21 决策，见
     * docs/design/2026-11-21-style-fingerprint-v2-canonical.md）：
     * **磁盘上只写 V2**。内存里的三张表仍只持有 V1 投影（7 维字符串），
     * 所以写盘前必须把条目提升成 V2：
     * 1. 已有 V2 缓存：同步 7 维投影的 description（重新提取/编辑后的新文案），
     *    保留 5 个 V2 新增维度的统计值与样本，避免「保存一次降级一次」；
     * 2. 无 V2 缓存：用 migrateV1ToV2 现场生成（7 维 complete + 5 维 pending），
     *    并登记进缓存，下次保存即走路径 1。
     *
     * 不再回写 V1：任何保存动作都不得把 12 维特征抹成 7 维字符串。
     */
    private toPersistedFingerprint(
        fp: StyleFingerprint,
        scope: 'template' | 'global' | 'project',
    ): V2Fingerprint {
        const cached = this.v2Fingerprints.get(fp.id);
        const v2 = cached && cached.scope === scope
            ? this.syncV1DescriptionsIntoV2(cached, fp)
            : this.createV2FromV1(fp, scope);

        return {
            ...v2,
            name: fp.name,
            source: fp.source,
            enabled: fp.enabled ?? true,
            tags: fp.tags ?? [],
            stats: fp.stats ?? v2.stats,
            samples: fp.samples ?? v2.samples,
            extractedAt: fp.extractedAt ?? v2.extractedAt,
            ...(fp.sourceText ? { sourceText: fp.sourceText } : {}),
            version: 'v2',
            // V1 的 7 维字符串不能覆盖 V2 的 12 维结构
            features: v2.features,
        };
    }

    /**
     * 用 V1 条目现场生成 V2 规范对象，并登记进 V2 缓存。
     *
     * 5 个 V2 新增维度此时没有原文可算，保持 pending；后续
     * refill/重蒸馏写入 V2 特征时会走 updateV2FingerprintFeatures 补全。
     */
    private createV2FromV1(
        fp: StyleFingerprint,
        scope: 'template' | 'global' | 'project',
    ): V2Fingerprint {
        const v2 = migrateV1ToV2(fp, scope);
        this.v2Fingerprints.set(fp.id, v2);
        return v2;
    }

    /**
     * 把 V1 投影上最新的 7 维文案同步进已有 V2 条目。
     *
     * 只改这 7 维的 description，保留其余 5 维与全部量化字段/样本；
     * 若投影本来就一致则原样返回（enable/disable 这类保存不产生写入放大）。
     */
    private syncV1DescriptionsIntoV2(v2: V2Fingerprint, fp: StyleFingerprint): V2Fingerprint {
        const projected = this.extractV1FeaturesFromV2(v2.features);
        const newFeatures = fp.features ?? ({} as StyleFingerprintFeatures);
        const changed = (Object.keys(projected) as Array<keyof StyleFingerprintFeatures>)
            .some(key => (projected[key] ?? '') !== (newFeatures[key] ?? ''));
        if (!changed) return v2;

        const features: StyleFingerprintFeaturesV2 = { ...v2.features };
        for (const [v2Key, v1Key] of Object.entries(V2_TO_V1_DESCRIPTION_MAP)) {
            const dim = features[v2Key as StyleDimensionKeyV2] as { description?: string; status?: string };
            if (!dim || typeof dim !== 'object') continue;
            const description = newFeatures[v1Key] ?? '';
            features[v2Key as StyleDimensionKeyV2] = {
                ...dim,
                description,
                status: description ? 'complete' : dim.status,
            } as never;
        }
        v2.features = features;
        v2.v1Backup = {
            features: this.extractV1FeaturesFromV2(features) as unknown as Record<string, string>,
            extractedAt: v2.extractedAt,
            migratedAt: v2.v1Backup?.migratedAt ?? Date.now(),
        };
        return v2;
    }

    /**
     * 把本地十二维分析合成到指纹的 V2 特征里。
     *
     * AI 抽取负责 7 维自然语言描述（比本地规则文案更贴合作品），本地分析器负责
     * 全部定量统计与 5 个新增维度。两者合起来才是「12 维完整」的规范条目：
     * - 7 维：分析器的定量字段 + AI 文案（status=complete）
     * - 5 维：分析器整维产出（status=complete）
     *
     * @param fp - V1 投影条目（提供 AI 文案与基础统计）
     * @param analysis - StyleFeaturesAnalyzerV2.analyze 的产物
     * @returns 合并后的十二维特征
     */
    private mergeAnalysisIntoFeatures(
        fp: StyleFingerprint,
        analysis: StyleAnalysisResultV2,
    ): StyleFingerprintFeaturesV2 {
        const features: StyleFingerprintFeaturesV2 = { ...analysis.features };
        for (const [v2Key, v1Key] of Object.entries(V2_TO_V1_DESCRIPTION_MAP)) {
            const prose = fp.features?.[v1Key];
            if (!prose) continue;
            const dim = features[v2Key as StyleDimensionKeyV2] as { description?: string; status?: string };
            if (!dim || typeof dim !== 'object') continue;
            features[v2Key as StyleDimensionKeyV2] = {
                ...dim,
                description: prose,
                status: 'complete',
            } as never;
        }
        return features;
    }

    /** 由十二维分析结果重建 V2 条目的基础统计（与 addV2Fingerprint 同口径）。 */
    private buildStatsFromAnalysis(
        fp: StyleFingerprint,
        analysis: StyleAnalysisResultV2,
    ): V2Fingerprint['stats'] {
        const features = analysis.features;
        const { totalChars, totalParagraphs } = analysis.stats;
        return {
            avgSentenceLength: features.rhythm.avgSentenceLength,
            avgParagraphLength: totalParagraphs > 0 ? totalChars / totalParagraphs : 0,
            dialogueRatio: features.dialogue.dialogueRatio,
            descriptionRatio: features.description.environmentDescriptionRatio,
            wordCount: totalChars || fp.stats?.wordCount || 0,
        };
    }

    /**
     * 用分析结果覆盖/补齐某个 V2 条目的特征与备份。
     * 原地修改并返回同一条目（调用方负责登记进缓存与落盘）。
     */
    private applyAnalysisToV2(
        v2: V2Fingerprint,
        fp: StyleFingerprint,
        analysis: StyleAnalysisResultV2,
    ): V2Fingerprint {
        const features = this.mergeAnalysisIntoFeatures(fp, analysis);
        v2.features = features;
        v2.stats = this.buildStatsFromAnalysis(fp, analysis);
        v2.v1Backup = {
            features: this.extractV1FeaturesFromV2(features) as unknown as Record<string, string>,
            extractedAt: v2.extractedAt,
            migratedAt: Date.now(),
        };
        return v2;
    }

    /**
     * 新建/重抽指纹时登记十二维分析（落盘走 toPersistedFingerprint，仍是 V2）。
     *
     * @param fp - V1 投影条目
     * @param analysis - 本地十二维分析
     * @param scope - 作用域
     */
    private registerAnalysis(
        fp: StyleFingerprint,
        analysis: StyleAnalysisResultV2,
        scope: 'template' | 'global' | 'project',
    ): void {
        const cached = this.v2Fingerprints.get(fp.id);
        const base = cached && cached.scope === scope ? cached : migrateV1ToV2(fp, scope);
        this.v2Fingerprints.set(fp.id, this.applyAnalysisToV2(base, fp, analysis));
    }

    /**
     * 取若干指纹的十二维特征（供提示词注入 V2 独有 5 维）。
     *
     * @param ids - 指纹 id 列表
     * @returns id → 十二维特征；缺失的 id 不出现在结果里
     *
     * @example
     * ```ts
     * const v2 = library.getV2FeaturesMap(fingerprints.map(fp => fp.id));
     * ```
     */
    getV2FeaturesMap(ids: string[]): Map<string, StyleFingerprintFeaturesV2> {
        const map = new Map<string, StyleFingerprintFeaturesV2>();
        for (const id of ids) {
            const v2 = this.v2Fingerprints.get(id);
            if (v2?.features) map.set(id, v2.features);
        }
        return map;
    }

    /**
     * 加载期回填：对磁盘上「有原文/样本但缺 5 个新增维度」的 V2 条目补算十二维。
     *
     * 用于 P2b（ADR R5）：旧版本写出的 V2 条目 5 维永远是 pending，
     * 只有在有正文时才补；没有正文但有样章时用样章拼接近似（会记 warn 便于排查）。
     * 每作用域每进程只跑一次，避免每次 load 都整文件重算。
     *
     * @param scope - 作用域
     * @returns 回填统计
     */
    async backfillV2Dimensions(
        scope: 'template' | 'global' | 'project',
    ): Promise<{ success: boolean; filled: number; error?: string }> {
        if (this.backfilledScopes.has(scope)) return { success: true, filled: 0 };
        this.backfilledScopes.add(scope);

        let filePath: string;
        if (scope === 'template') filePath = templateFingerprintsFile();
        else if (scope === 'global') filePath = globalFingerprintsFile();
        else {
            if (!this.project) return { success: true, filled: 0 };
            filePath = projectFingerprintsFile(this.project);
        }

        const fs = this.getFS();
        try {
            if (!(await fs.exists(filePath))) return { success: true, filled: 0 };
            const raw = await fs.read(filePath);
            const parsed: unknown = JSON.parse(raw);
            const items = Array.isArray(parsed) ? parsed : [parsed];
            let filled = 0;

            for (const item of items) {
                const v2 = item as Partial<V2Fingerprint>;
                if (!v2 || v2.version !== 'v2' || !v2.id || !v2.features) continue;
                if (!hasPendingV2Dimensions(v2)) continue;

                const sourceText = typeof v2.sourceText === 'string' ? v2.sourceText : '';
                const sampleText = Array.isArray(v2.samples) ? v2.samples.join('\n\n') : '';
                const text = sourceText.trim().length > 0 ? sourceText : sampleText;
                if (text.trim().length === 0) continue;

                const analysis = await new StyleFeaturesAnalyzerV2().analyze(text);
                const pseudoFp: StyleFingerprint = {
                    id: v2.id,
                    name: v2.name ?? '',
                    source: v2.source ?? '',
                    scope: (v2.scope as StyleFingerprint['scope']) ?? scope,
                    enabled: v2.enabled ?? true,
                    tags: v2.tags ?? [],
                    stats: (v2.stats ?? {}) as StyleFingerprintStats,
                    features: (v2.v1Backup?.features ?? {}) as unknown as StyleFingerprintFeatures,
                    samples: v2.samples ?? [],
                    extractedAt: v2.extractedAt ?? Date.now(),
                };
                this.applyAnalysisToV2(v2 as V2Fingerprint, pseudoFp, analysis);
                this.v2Fingerprints.set(v2.id, v2 as V2Fingerprint);
                filled++;
                if (!sourceText.trim()) {
                    log.debug('[StyleFingerprintLibrary] 无原文，用样章近似回填十二维:', v2.id);
                }
            }

            if (filled > 0) {
                await fs.write(filePath + '.v2backfill.bak', raw).catch(() => undefined);
                await fs.write(filePath, JSON.stringify(items, null, 2));
                this.invalidateFingerprintFile(filePath);
                log.info(`[StyleFingerprintLibrary] ${scope} 指纹十二维回填完成: ${filled}/${items.length}`);
            }
            return { success: true, filled };
        } catch (e) {
            log.warn(`[StyleFingerprintLibrary] ${scope} 指纹十二维回填失败:`, e);
            return { success: false, filled: 0, error: e instanceof Error ? e.message : String(e) };
        }
    }

    private collectV2Fingerprints(items: unknown[], scope?: 'template' | 'global' | 'project'): void {
        // 先清掉同作用域的旧条目：load 会整表替换 V1 映射，
        // 但 V2 缓存此前只增不减，删除的指纹与上个项目的指纹会一直留着，
        // 被 listV2Fingerprints / searchSimilarStylesV2 / rebuildAllV2StyleVectors 读到。
        if (scope) {
            for (const [id, fp] of this.v2Fingerprints) {
                if (fp.scope === scope) this.v2Fingerprints.delete(id);
            }
        }
        for (const item of items) {
            const fp = item as Partial<V2Fingerprint>;
            if (!fp || fp.version !== 'v2' || !fp.id || !fp.features) continue;
            this.v2Fingerprints.set(fp.id, fp as V2Fingerprint);
        }
    }

    /**
     * V2 规范条目 → V1 投影条目（提示词/旧 UI 仍读 V1 七维）。
     *
     * 投影不落盘、不反向覆盖 V2：任何字段丢失都只可能是 V2 里没有，
     * 而不是「加载时把 V2 降级成 V1 再写回」。
     */
    private projectV2ToV1(v2: V2Fingerprint): StyleFingerprint {
        return {
            id: v2.id,
            name: v2.name,
            source: v2.source,
            scope: v2.scope,
            enabled: v2.enabled ?? true,
            tags: [...(v2.tags ?? [])],
            stats: { ...v2.stats },
            features: this.extractV1FeaturesFromV2(v2.features),
            samples: [...(v2.samples ?? [])],
            extractedAt: v2.extractedAt,
            ...(v2.sourceText ? { sourceText: v2.sourceText } : {}),
        };
    }

    private setScopeMap(scope: 'template' | 'global' | 'project', map: Map<string, StyleFingerprint>): void {
        if (scope === 'template') this.templateFingerprints = map;
        else if (scope === 'global') this.globalFingerprints = map;
        else this.projectFingerprints = map;
    }

    /**
     * 用 V2 缓存重建某作用域的 V1 投影表。
     *
     * 这是三张 V1 表的唯一写入口：内存里 V2 是规范模型，V1 只是投影，
     * 因此不存在「改了 V1 副本、V2 没跟上」或「重载后 12 维丢失」的分叉。
     *
     * @param scope - 作用域
     */
    private refreshScopeProjection(scope: 'template' | 'global' | 'project'): void {
        const map = new Map<string, StyleFingerprint>();
        for (const v2 of this.v2Fingerprints.values()) {
            if ((v2.scope ?? scope) === scope) map.set(v2.id, this.projectV2ToV1(v2));
        }
        this.setScopeMap(scope, map);
    }

    /**
     * 把 V1 投影条目的元数据与 7 维文案合并进 V2 规范条目（没有则现场迁移）。
     *
     * add* / update* 都走这里：先写 V2，再由 refreshScopeProjection 重建投影，
     * 避免「V1 表里是新值、V2 缓存里是旧值」。
     *
     * @param fp - V1 投影条目（调用方提供的字段）
     * @param scope - 作用域
     * @returns 合并后的 V2 条目
     */
    private ensureV2FromEntry(fp: StyleFingerprint, scope: 'template' | 'global' | 'project'): V2Fingerprint {
        const cached = this.v2Fingerprints.get(fp.id);
        let v2: V2Fingerprint;
        if (cached && cached.scope === scope) {
            v2 = this.syncV1DescriptionsIntoV2(cached, fp);
        } else {
            v2 = migrateV1ToV2(fp, scope);
        }
        v2 = {
            ...v2,
            name: fp.name,
            source: fp.source,
            enabled: fp.enabled ?? true,
            tags: [...(fp.tags ?? [])],
            stats: fp.stats ?? v2.stats,
            samples: [...(fp.samples ?? [])],
            extractedAt: fp.extractedAt ?? v2.extractedAt,
        };
        if (fp.sourceText) v2.sourceText = fp.sourceText;
        this.v2Fingerprints.set(fp.id, v2);
        return v2;
    }

    /**
     * 获取单个指纹的 V2 12 维特征（不存在时返回 undefined）
     *
     * @param id - 标识
      * @returns V2Fingerprint 或 undefined
     */
    getV2Fingerprint(id: string): V2Fingerprint | undefined {
        return this.v2Fingerprints.get(id);
    }

    /**
     * 列出已加载的 V2 12 维指纹
     *
     * @param scope - 作用域
     * @returns 结果数组
     */
    listV2Fingerprints(scope?: 'template' | 'global' | 'project'): V2Fingerprint[] {
        const all = Array.from(this.v2Fingerprints.values());
        if (!scope) return all;
        return all.filter(fp => (fp.scope ?? 'global') === scope);
    }

    /**
     * 将加载的指纹数据统一为 V1 StyleFingerprint 格式
     *
     * 处理三种输入：
     * 1. V1 旧格式（无 tags/scope）→ 补全 tags/scope
     * 2. V1 新格式（有 tags/scope）→ 原样返回
     * 3. V2 格式（version='v2' + v1Backup）→ 从 v1Backup 提取 V1 特征
     *
     * 这样保证内存中始终是 V1 StyleFingerprint，向后兼容现有代码。
     * 磁盘上可能是 V2 格式（迁移后），但加载时自动转换回 V1。
     */
    private migrateFingerprintV1toV2(
        fp: StyleFingerprint | V1StyleFingerprint | V2Fingerprint,
        scope: 'template' | 'global' | 'project'
    ): StyleFingerprint {
        // 情况 3：V2 格式 — 从 v1Backup 提取 V1 特征
        const maybeV2 = fp as Partial<V2Fingerprint>;
        if (maybeV2.version === 'v2' && maybeV2.v1Backup) {
            const v2 = maybeV2 as V2Fingerprint;
            const v1Backup = v2.v1Backup!;
            const v1Features = v1Backup.features as unknown as StyleFingerprintFeatures;
            return {
                id: v2.id,
                name: v2.name,
                source: v2.source,
                scope: (v2.scope) ?? scope,
                enabled: v2.enabled,
                tags: v2.tags ?? [],
                stats: v2.stats,
                features: v1Features,
                samples: v2.samples ?? [],
                extractedAt: v2.extractedAt,
                sourceText: v2.sourceText,
            };
        }

        // 情况 1 & 2：V1 格式 — 补全 tags/scope
        const v1 = fp as StyleFingerprint | V1StyleFingerprint;
        const hasTags = 'tags' in v1 && v1.tags !== undefined;
        const hasScope = 'scope' in v1 && v1.scope !== undefined;
        if (hasTags && hasScope) {
            return v1 as StyleFingerprint;
        }
        return {
            ...v1,
            tags: hasTags ? v1.tags! : [],
            scope: hasScope ? (v1.scope as StyleFingerprint['scope']) : scope,
        };
    }

    /**
     * V1 → V2 维度迁移（文件级，含备份/回滚）
     *
     * 扫描指定作用域的指纹文件：
     * - 检测 V1 格式（无 version 字段或 version='v1'）
     * - 迁移为 V2 格式（12 维结构化）
     * - 写入 .v1.bak 备份文件
     * - 迁移失败自动回滚
     *
     * 幂等：V2 格式文件不会被重复迁移
     *
     * @param scope - 指纹作用域
     * @returns 迁移结果（success=true 表示成功或无需迁移）
     */
    async migrateV1ToV2Dimensions(
        scope?: 'template' | 'global' | 'project'
    ): Promise<{ success: boolean; migrated: number; error?: string }> {
        const fs = this.getFS();
        let totalMigrated = 0;
        const scopes = scope ? [scope] : ['template', 'global', 'project'] as const;

        for (const s of scopes) {
            let filePath: string;
            if (s === 'template') {
                filePath = templateFingerprintsFile();
            } else if (s === 'global') {
                filePath = globalFingerprintsFile();
            } else {
                if (!this.project) continue;
                filePath = projectFingerprintsFile(this.project);
            }

            try {
                if (!(await fs.exists(filePath))) continue;

                // 检测是否需要迁移
                const raw = await fs.read(filePath);
                const parsed = JSON.parse(raw);
                const arr = Array.isArray(parsed) ? parsed : [parsed];
                const needsMigration = arr.some((item: unknown) => needsV1ToV2Migration(item));

                // 执行文件级迁移
                if (needsMigration) {
                    const result = await migrateFileV1ToV2(fs, filePath, s);
                    if (result.success) {
                        totalMigrated += Array.isArray(parsed) ? parsed.length : 1;
                    } else {
                        return { success: false, migrated: totalMigrated, error: result.error };
                    }
                }
            } catch (e) {
                // DSH-20261113-22 ③：迁移失败不得返回 success:true——汇总进返回值，
                // 调用方（load* 与 UI）据此显示迁移失败。
                log.warn(`[StyleFingerprintLibrary] ${s} 指纹 V1→V2 维度迁移失败:`, e);
                return {
                    success: false,
                    migrated: totalMigrated,
                    error: `${s} 指纹 V1→V2 维度迁移失败: ${e instanceof Error ? e.message : String(e)}`,
                };
            }

            // P2b：迁移后顺手补齐 5 个 V2 新增维度（有原文/样章才补；失败不阻断加载）
            await this.backfillV2Dimensions(s).catch(() => undefined);
        }

        return { success: true, migrated: totalMigrated };
    }

    /**
     * migrateV1toV2 方法。
     */
    async migrateV1toV2(): Promise<void> {
        const fs = this.getFS();

        const needsMigration = (arr: (StyleFingerprint | V1StyleFingerprint)[]): boolean => {
            return arr.some(fp => !('tags' in fp) || fp.tags === undefined || !('scope' in fp) || fp.scope === undefined);
        };

        const templatePath = templateFingerprintsFile();
        if (await fs.exists(templatePath)) {
            try {
                const data = await fs.read(templatePath);
                const parsed = JSON.parse(data) as (StyleFingerprint | V1StyleFingerprint)[];
                if (needsMigration(parsed)) {
                    await fs.write(templatePath + '.bak', data);
                    const migrated = parsed.map(fp => this.migrateFingerprintV1toV2(fp, 'template'));
                    await fs.write(templatePath, JSON.stringify(migrated, null, 2));
                    log.info('[StyleFingerprintLibrary] 模板指纹 v1→v2 迁移完成');
                }
            } catch (e) { // silent-ok: 迁移失败保留原文件，下次加载会再次尝试，不影响当前读取
                log.warn('[StyleFingerprintLibrary] 模板指纹迁移失败:', e);
            }
        }

        const globalPath = globalFingerprintsFile();
        if (await fs.exists(globalPath)) {
            try {
                const data = await fs.read(globalPath);
                const parsed = JSON.parse(data) as (StyleFingerprint | V1StyleFingerprint)[];
                if (needsMigration(parsed)) {
                    await fs.write(globalPath + '.bak', data);
                    const migrated = parsed.map(fp => this.migrateFingerprintV1toV2(fp, 'global'));
                    await fs.write(globalPath, JSON.stringify(migrated, null, 2));
                    log.info('[StyleFingerprintLibrary] 全局指纹 v1→v2 迁移完成');
                }
            // silent-ok: 全局指纹迁移失败时保留原文件，下次启动重试
            } catch (e) {
                log.warn('[StyleFingerprintLibrary] 全局指纹迁移失败:', e);
            }
        }

        if (this.project) {
            const projectPath = projectFingerprintsFile(this.project);
            if (await fs.exists(projectPath)) {
                try {
                    const data = await fs.read(projectPath);
                    const parsed = JSON.parse(data) as (StyleFingerprint | V1StyleFingerprint)[];
                    if (needsMigration(parsed)) {
                        await fs.write(projectPath + '.bak', data);
                        const migrated = parsed.map(fp => this.migrateFingerprintV1toV2(fp, 'project'));
                        await fs.write(projectPath, JSON.stringify(migrated, null, 2));
                        log.info('[StyleFingerprintLibrary] 项目指纹 v1→v2 迁移完成');
                    }
                } catch (e) { // silent-ok: 迁移失败保留原文件，下次加载会再次尝试，不影响当前读取
                    log.warn('[StyleFingerprintLibrary] 项目指纹迁移失败:', e);
                }
            }
        }
    }

    // ============================================================
    // 指纹重新提取
    // ============================================================

    /**
     * 重填指纹特征。
     *
     * @param fpId - 指纹 ID
     * @param scope - 作用域
     * @param options - 配置项
     * @param sourceText - 源文本
     * @param extractor - 抽取器
     * @param vectorStore - 向量库
     * @param onProgress - 参数
     * @returns 指纹
     */
    async refillFingerprint(
        fpId: string,
        scope: 'template' | 'global' | 'project',
        options: RefillFingerprintOptions,
        sourceText: string,
        extractor: unknown,
        vectorStore: unknown,
        onProgress?: (progress: { phase: string; percent: number; message: string }) => void
    ): Promise<void> {
        const { refillFeatures = true, refillSamples = true, reVectorize = true } = options;

        // 重新提取需要分别控制特征/采样两步，因此直接调用抽取器的内部分步方法（类上标注 private，仅类型层面限制）。
        const extractorApi = extractor as {
            extractFeatures: (
                text: string,
                onProgress?: (progress: { phase: string; percent: number; message: string }) => void
            ) => Promise<StyleFingerprintFeatures>;
            selectSamples: (
                text: string,
                onProgress?: (progress: { phase: string; percent: number; message: string }) => void
            ) => Promise<string[]>;
        };
        const vectorStoreApi = vectorStore as {
            delete: (id: string) => Promise<void> | void;
            add: (id: string, samples: string[]) => Promise<void> | void;
        };

        const fp = this.getFingerprint(fpId, scope);
        if (!fp) {
            throw new Error(`指纹不存在: ${fpId}`);
        }

        onProgress?.({ phase: 'init', percent: 0, message: '初始化重新提取...' });

        if (refillFeatures) {
            onProgress?.({ phase: 'feature-extraction', percent: 10, message: '正在重新提取特征...' });
            
            const features = await extractorApi.extractFeatures(sourceText, onProgress);
            fp.features = features;
            onProgress?.({ phase: 'feature-extraction', percent: 40, message: '特征提取完成' });
        }

        if (refillSamples) {
            onProgress?.({ phase: 'sample-selection', percent: 45, message: '正在重新采样...' });
            
            const samples = await extractorApi.selectSamples(sourceText, onProgress);
            fp.samples = samples;
            onProgress?.({ phase: 'sample-selection', percent: 65, message: '采样完成' });
        }

        // P2b：重抽时同步补齐十二维（纯本地统计，不额外调 AI）
        onProgress?.({ phase: 'feature-extraction', percent: 68, message: '正在补齐十二维统计...' });
        try {
            const analysis = await new StyleFeaturesAnalyzerV2().analyze(sourceText);
            this.registerAnalysis(fp, analysis, scope);
        } catch (e) { // silent-ok: 十二维是增强项，失败时保留已有特征，重抽的七维文案仍然生效
            log.warn('[StyleFingerprintLibrary] 重抽十二维分析失败，保留原有 V2 特征:', e);
        }

        if (reVectorize) {
            onProgress?.({ phase: 'vectorization', percent: 70, message: '正在重新向量化...' });
            
            await vectorStoreApi.delete(fpId);
            
            if (fp.samples.length > 0) {
                for (let i = 0; i < fp.samples.length; i++) {
                    await vectorStoreApi.add(fpId, [fp.samples[i]]);
                    const percent = 70 + Math.round(((i + 1) / fp.samples.length) * 25);
                    onProgress?.({ 
                        phase: 'vectorization', 
                        percent, 
                        message: `向量化中 (${i + 1}/${fp.samples.length})` 
                    });
                }
            }
            onProgress?.({ phase: 'vectorization', percent: 95, message: '向量化完成' });
        }

        fp.extractedAt = Date.now();

        switch (scope) {
            case 'template':
                await this.updateTemplate(fp);
                break;
            case 'global':
                await this.updateGlobal(fp);
                break;
            case 'project':
                await this.updateProject(fp);
                break;
        }

        onProgress?.({ phase: 'complete', percent: 100, message: '重新提取完成' });
    }

    /**
     * 按作用域取指纹。
     *
     * @param fpId - 指纹 ID
     * @param scope - 作用域
     * @returns 指纹或 undefined
     */
    getFingerprint(fpId: string, scope: 'template' | 'global' | 'project'): StyleFingerprint | undefined {
        const scopeMap = this.getScopeMap(scope);
        return scopeMap.get(fpId);
    }

    // ============================================================
    // 风格向量存储集成
    // ============================================================

    /**
     * 向量化指纹。
     *
     * @param fpId - 指纹 ID
     * @param scope - 作用域
     * @returns 是否成功
     */
    async vectorizeFingerprint(fpId: string, scope: 'template' | 'global' | 'project'): Promise<boolean> {
        const fp = this.getFingerprint(fpId, scope);
        if (!fp) return false;

        const vectorStore = this.getStyleVectorStoreForScope(scope);
        if (!vectorStore) return false;

        try {
            await vectorStore.addFingerprintVectors(fpId, fp.features);
            return true;
        } catch (e) {
            log.warn('[StyleFingerprintLibrary] 指纹向量化失败:', fpId, e);
            return false;
        }
    }

    /**
     * 取指纹向量。
     *
     * @param fpId - 指纹 ID
     * @param scope - 作用域
     * @returns 向量
     */
    async getFingerprintVectors(fpId: string, scope: 'template' | 'global' | 'project') {
        const vectorStore = this.getStyleVectorStoreForScope(scope);
        if (!vectorStore) return undefined;
        return vectorStore.getFingerprintVectors(fpId);
    }

    // ============================================================
    // 风格相似度搜索
    // ============================================================

    /**
     * 检索相似风格。
     *
     * @param query - 查询串
     * @param options - 参数
     * @returns 检索结果
     */
    async searchSimilarStyles(
        query: string | { fingerprintId: string; scope: 'template' | 'global' | 'project' },
        options?: SearchSimilarStylesOptions
    ): Promise<StyleSimilarityResult[]> {
        const scopes = options?.scopes ?? ['template', 'global', 'project'];
        const allFingerprints: StyleFingerprint[] = [];

        if (scopes.includes('template')) {
            allFingerprints.push(...this.listTemplate());
        }
        if (scopes.includes('global')) {
            allFingerprints.push(...this.listGlobal());
        }
        if (scopes.includes('project')) {
            allFingerprints.push(...this.listProject());
        }

        if (allFingerprints.length === 0) return [];

        const globalVectorStore = this.getGlobalStyleVectorStore();
        const projectVectorStore = this.getProjectStyleVectorStore();

        const globalFps = allFingerprints.filter(fp => fp.scope === 'template' || fp.scope === 'global');
        const projectFps = allFingerprints.filter(fp => fp.scope === 'project');

        let results: StyleSimilarityResult[] = [];

        try {
            if (typeof query === 'string') {
                if (globalVectorStore && globalFps.length > 0) {
                    const globalResults = await globalVectorStore.searchSimilarByText(query, globalFps, options);
                    results = results.concat(globalResults);
                }
                if (projectVectorStore && projectFps.length > 0) {
                    const projectResults = await projectVectorStore.searchSimilarByText(query, projectFps, options);
                    results = results.concat(projectResults);
                }
            } else {
                const sourceScope = query.scope;
                const sourceVectorStore = this.getStyleVectorStoreForScope(sourceScope);
                if (!sourceVectorStore) return [];

                const sourceFpsList = sourceScope === 'project' ? projectFps : globalFps;
                const otherFps = sourceScope === 'project' ? globalFps : projectFps;
                const otherVectorStore = sourceScope === 'project' ? globalVectorStore : projectVectorStore;

                const sourceResults = await sourceVectorStore.searchSimilarByFingerprint(
                    query.fingerprintId,
                    sourceFpsList,
                    options
                );
                results = results.concat(sourceResults);

                if (otherVectorStore && otherFps.length > 0) {
                    const sourceFp = sourceFpsList.find(f => f.id === query.fingerprintId);
                    if (sourceFp) {
                        const sourceVectors = await sourceVectorStore.getOrBuildVectors(sourceFp);
                        if (sourceVectors && sourceVectors.overallVector.length > 0) {
                            const queryText = this.buildQueryFromFeatures(sourceFp.features);
                            const otherResults = await otherVectorStore.searchSimilarByText(queryText, otherFps, options);
                            results = results.concat(otherResults);
                        }
                    }
                }
            }
        } catch (e) {
            log.warn('[StyleFingerprintLibrary] 风格相似度搜索失败:', e);
        }

        // Hybrid rerank: vector score + tag/keyword overlap. Pure vector search
        // misses exact style names/tags (e.g. "冷峻克制"), which users expect to
        // rank first.
        const fpById = new Map(allFingerprints.map(fp => [fp.id, fp]));
        const queryText = typeof query === 'string'
            ? query
            : (() => {
                const sourceFp = allFingerprints.find(fp => fp.id === query.fingerprintId);
                return sourceFp ? this.buildQueryFromFeatures(sourceFp.features) : '';
            })();
        const tokens = extractKeywordTokens(queryText, 80);
        const boosted = results.map(result => {
            const fp = fpById.get(result.fingerprintId);
            let boost = 0;
            if (fp && tokens.length > 0) {
                const haystack = `${fp.name} ${fp.source} ${fp.tags.join(' ')} ${this.buildQueryFromFeatures(fp.features)}`.toLowerCase();
                const hits = tokens.filter(token => haystack.includes(token)).length;
                boost += Math.min(0.08, (hits / tokens.length) * 0.08);
                const tagHits = fp.tags.filter(tag => queryText.toLowerCase().includes(tag.toLowerCase())).length;
                boost += Math.min(0.06, tagHits * 0.03);
            }
            return { ...result, overallScore: Math.min(1, result.overallScore + boost) };
        });
        const deduped = new Map<string, StyleSimilarityResult>();
        for (const result of boosted) {
            const existing = deduped.get(result.fingerprintId);
            if (!existing || result.overallScore > existing.overallScore) deduped.set(result.fingerprintId, result);
        }
        results = [...deduped.values()];
        results.sort((a, b) => b.overallScore - a.overallScore);
        return results.slice(0, options?.topN ?? 10);
    }

    // ============================================================
    // V2 12 维检索（生产接线）
    // ============================================================

    /** 收集指定 scope 下的 V2 候选（只包含有 12 维特征的指纹） */
    private collectV2Candidates(
        scopes: Array<'template' | 'global' | 'project'>
    ): Array<{
        id: string;
        name: string;
        scope: 'template' | 'global' | 'project';
        features: V2Fingerprint['features'];
        extractedAt?: number;
    }> {
        const candidates: Array<{
            id: string;
            name: string;
            scope: 'template' | 'global' | 'project';
            features: V2Fingerprint['features'];
            extractedAt?: number;
        }> = [];
        for (const scope of scopes) {
            for (const fp of this.listV2Fingerprints(scope)) {
                candidates.push({
                    id: fp.id,
                    name: fp.name,
                    scope,
                    features: fp.features,
                    extractedAt: fp.extractedAt,
                });
            }
        }
        return candidates;
    }

    /** 按调用方给定的指纹集合收窄候选；不传时保持全量 */
    private filterV2Candidates<T extends { id: string }>(candidates: T[], fingerprintIds?: string[]): T[] {
        if (!fingerprintIds) return candidates;
        const allowed = new Set(fingerprintIds);
        return candidates.filter(candidate => allowed.has(candidate.id));
    }

    /**
     * 获取（必要时构建）指定指纹的 V2 12 维向量
     *
     * @param fpId - 指纹 ID
     * @param scope - 作用域
      * @returns StyleFingerprintVectorsV2 或 undefined
     */
    async getFingerprintVectorsV2(
        fpId: string,
        scope: 'template' | 'global' | 'project'
    ): Promise<StyleFingerprintVectorsV2 | undefined> {
        const store = this.getStyleVectorStoreV2ForScope(scope);
        if (!store) return undefined;
        const v2 = this.v2Fingerprints.get(fpId);
        if (!v2?.features) return store.getVectors(fpId);
        return store.getOrBuildVectors(fpId, v2.features, v2.extractedAt);
    }

    /**
     * 强制重建指定指纹的 V2 12 维向量
     *
     * @param fpId - 指纹 ID
     * @param scope - 作用域
      * @returns StyleFingerprintVectorsV2 或 undefined
     */
    async buildV2VectorsForFingerprint(
        fpId: string,
        scope: 'template' | 'global' | 'project'
    ): Promise<StyleFingerprintVectorsV2 | undefined> {
        const store = this.getStyleVectorStoreV2ForScope(scope);
        const v2 = this.v2Fingerprints.get(fpId);
        if (!store || !v2?.features) {
            log.warn(`[StyleFingerprintLibrary] 无法重建 V2 向量（缺少 12 维特征）: ${fpId}`);
            return undefined;
        }
        return store.addOrUpdateVectors(fpId, v2.features);
    }

    /**
     * V2 加权整体检索（12 维）
     *
     * @param query - 查询串
     * @param options - 配置项
     * @returns 结果数组
     */
    async searchSimilarStylesV2(
        query: string,
        options?: {
            topN?: number;
            minScore?: number;
            dimensionWeights?: Partial<Record<StyleDimensionKeyV2, number>>;
            onlyDimensions?: StyleDimensionKeyV2[];
            scopes?: Array<'template' | 'global' | 'project'>;
            /**
             * 只在这些指纹内排名。
             * 位置生成只应排名「已启用」的指纹：禁用指纹与 template 来源库也参与排名时，
             * 会先占满 topN，再与启用集合取交集 → 结果为空后回退全量，注入上限形同虚设。
             */
            fingerprintIds?: string[];
        }
    ): Promise<StyleSimilarityResultV2[]> {
        const scopes = options?.scopes ?? ['template', 'global', 'project'];
        const candidates = this.filterV2Candidates(this.collectV2Candidates(scopes), options?.fingerprintIds);
        if (candidates.length === 0) return [];

        const globalStore = this.getGlobalStyleVectorStoreV2();
        const projectStore = this.getProjectStyleVectorStoreV2();
        const globalCandidates = candidates.filter(c => c.scope !== 'project');
        const projectCandidates = candidates.filter(c => c.scope === 'project');
        const searchOptions = {
            topN: options?.topN,
            minScore: options?.minScore,
            dimensionWeights: options?.dimensionWeights,
            onlyDimensions: options?.onlyDimensions,
        };

        let results: StyleSimilarityResultV2[] = [];
        try {
            if (globalStore && globalCandidates.length > 0) {
                results = results.concat(await globalStore.searchWeighted(query, globalCandidates, searchOptions));
            }
            if (projectStore && projectCandidates.length > 0) {
                results = results.concat(await projectStore.searchWeighted(query, projectCandidates, searchOptions));
            }
        } catch (e) {
            log.warn('[StyleFingerprintLibrary] V2 风格检索失败:', e);
            return [];
        }

        results.sort((a, b) => b.overallScore - a.overallScore);
        return results.slice(0, options?.topN ?? 10);
    }

    /**
     * V2 单维度检索（12 维任选其一）
     *
     * @param query - 查询串
     * @param dimension - 维度
     * @param options - 配置项
     * @returns 结果数组
     */
    async searchByDimensionV2(
        query: string,
        dimension: StyleDimensionKeyV2,
        options?: {
            topN?: number;
            minScore?: number;
            scopes?: Array<'template' | 'global' | 'project'>;
        }
    ): Promise<StyleSimilarityResultV2[]> {
        const scopes = options?.scopes ?? ['template', 'global', 'project'];
        const candidates = this.collectV2Candidates(scopes);
        if (candidates.length === 0) return [];

        const globalStore = this.getGlobalStyleVectorStoreV2();
        const projectStore = this.getProjectStyleVectorStoreV2();
        const globalCandidates = candidates.filter(c => c.scope !== 'project');
        const projectCandidates = candidates.filter(c => c.scope === 'project');
        const searchOptions = { topN: options?.topN, minScore: options?.minScore };

        let results: StyleSimilarityResultV2[] = [];
        try {
            if (globalStore && globalCandidates.length > 0) {
                results = results.concat(await globalStore.searchByDimension(query, globalCandidates, dimension, searchOptions));
            }
            if (projectStore && projectCandidates.length > 0) {
                results = results.concat(await projectStore.searchByDimension(query, projectCandidates, dimension, searchOptions));
            }
        } catch (e) {
            log.warn('[StyleFingerprintLibrary] V2 单维度检索失败:', e);
            return [];
        }

        results.sort((a, b) => b.overallScore - a.overallScore);
        return results.slice(0, options?.topN ?? 10);
    }

    /**
     * 换 embedding 模型后被隔离、需要重建的 V2 向量。
     * 调用方据此提示用户执行 `rebuildAllV2StyleVectors`。
     * @param scope - 作用域
     * @returns 结果数组
     */
    async getVectorModelMismatches(
        scope?: 'template' | 'global' | 'project'
    ): Promise<StyleVectorModelMismatch[]> {
        const scopes: Array<'template' | 'global' | 'project'> = scope ? [scope] : ['global', 'project'];
        const mismatches: StyleVectorModelMismatch[] = [];
        for (const s of scopes) {
            const store = this.getStyleVectorStoreV2ForScope(s);
            if (!store) continue;
            try {
                mismatches.push(...await store.reportModelMismatches());
            } catch (e) {
                log.warn('[StyleFingerprintLibrary] 读取 V2 向量模型隔离报告失败:', e);
            }
        }
        return mismatches;
    }

    /**
     * 重建所有带 12 维特征指纹的 V2 向量
     *
     * @param onProgress - 进度回调
      * @returns string[] }> 结果
     */
    async rebuildAllV2StyleVectors(
        onProgress?: (current: number, total: number, fingerprintId: string, scope: string) => void
    ): Promise<{ rebuilt: string[]; failed: string[] }> {
        const v2List = this.listV2Fingerprints();
        const rebuilt: string[] = [];
        const failed: string[] = [];
        let current = 0;

        for (const fp of v2List) {
            current++;
            const scope = (fp.scope ?? 'global');
            onProgress?.(current, v2List.length, fp.id, scope);
            try {
                const result = await this.buildV2VectorsForFingerprint(fp.id, scope);
                if (result) rebuilt.push(fp.id);
                else failed.push(fp.id);
            } catch (e) {
                log.warn(`[StyleFingerprintLibrary] V2 向量重建失败: ${fp.id}`, e);
                failed.push(fp.id);
            }
        }

        return { rebuilt, failed };
    }

    private buildQueryFromFeatures(features: StyleFingerprintFeatures): string {
        const parts: string[] = [];
        for (const dim of STYLE_DIMENSIONS) {
            const desc = features[dim];
            if (desc) {
                parts.push(desc);
            }
        }
        return parts.join(' ');
    }

    // ============================================================
    // 风格混合与插值
    // ============================================================

    /**
     * 混合风格。
     *
     * @param fingerprints - 指纹集合
     * @param options - 参数
     * @returns 混合结果
     */
    blendStyles(
        fingerprints: Array<{ fingerprint: StyleFingerprint; weight?: number }>,
        options?: StyleBlendOptions
    ): StyleFingerprintFeatures {
        const fps = fingerprints.map(f => f.fingerprint);
        const weights: Record<string, number> = {};

        fingerprints.forEach(f => {
            weights[f.fingerprint.id] = f.weight ?? 1;
        });

        const sampleStore = this.getGlobalStyleVectorStore() ?? this.getProjectStyleVectorStore();
        if (sampleStore) {
            return sampleStore.blendStyles(fps, { weights, ...options });
        }

        if (fps.length === 0) {
            return {
                sentenceRhythm: '',
                wordPreference: '',
                narrativeStyle: '',
                rhetoric: '',
                dialogueStyle: '',
                paragraphStructure: '',
                overallTone: '',
            };
        }

        const totalWeight = Object.values(weights).reduce((a, b) => a + b, 0) || 1;
        const blended: Partial<StyleFingerprintFeatures> = {};

        for (const dim of STYLE_DIMENSIONS) {
            const parts: string[] = [];
            fps.forEach(fp => {
                const desc = fp.features[dim];
                const w = (weights[fp.id] ?? 1) / totalWeight;
                if (desc && w > 0.1) {
                    parts.push(desc);
                }
            });
            blended[dim] = parts.join('；');
        }

        return blended as StyleFingerprintFeatures;
    }

    /**
     * 插值风格。
     *
     * @param fpA - 指纹 A
     * @param fpB - 指纹 B
     * @param options - 参数
     * @returns 插值结果
     */
    interpolateStyles(
        fpA: StyleFingerprint,
        fpB: StyleFingerprint,
        options?: StyleInterpolationOptions
    ): StyleFingerprintFeatures {
        return this.blendStyles(
            [
                { fingerprint: fpA, weight: 1 - (options?.ratio ?? 0.5) },
                { fingerprint: fpB, weight: options?.ratio ?? 0.5 },
            ]
        );
    }

    /**
     * 生成混合提示词。
     *
     * @param blendedFeatures - 混合后的特征
     * @returns 提示词
     */
    generateBlendPrompt(blendedFeatures: StyleFingerprintFeatures): string {
        const sampleStore = this.getGlobalStyleVectorStore() ?? this.getProjectStyleVectorStore();
        if (sampleStore) {
            return sampleStore.generateBlendPrompt(blendedFeatures);
        }

        const dimLabels: Record<string, string> = {
            sentenceRhythm: '句式节奏',
            wordPreference: '用词偏好',
            narrativeStyle: '叙事风格',
            rhetoric: '修辞特点',
            dialogueStyle: '对话风格',
            paragraphStructure: '段落结构',
            overallTone: '整体基调',
        };

        const lines: string[] = ['【融合风格指南】'];
        for (const dim of STYLE_DIMENSIONS) {
            const desc = blendedFeatures[dim];
            if (desc) {
                lines.push(`${dimLabels[dim]}：${desc}`);
            }
        }
        return lines.join('\n');
    }

    // ============================================================
    // V2 多指纹加权融合（Task 4）
    // ============================================================

    /** 获取 V2 融合引擎（懒加载） */
    private getFingerprintBlenderV2(): FingerprintBlenderV2 {
        if (!this.fingerprintBlenderV2) {
            this.fingerprintBlenderV2 = new FingerprintBlenderV2();
        }
        return this.fingerprintBlenderV2;
    }

    /**
     * 多指纹加权融合（V2 入口）
     *
     * 调用方负责准备 V2Fingerprint 数据（从磁盘加载或迁移）。
     * 融合结果可保存为独立指纹模板（调用 saveBlendedFingerprint）。
     *
     * @param sources 融合来源（1-3 个 V2 指纹 + 权重）
     * @param options 融合选项
     * @returns 融合结果（含 BlendedFingerprint 和可选向量）
     */
    blendFingerprints(
        sources: BlendSource[],
        options?: BlendOptions
    ): BlendResult {
        return this.getFingerprintBlenderV2().blend(sources, options);
    }

    /**
     * 融合预览（不保存，仅计算）
     * 等同于 blendFingerprints，语义上明确"仅预览"
     * @param sources - 来源列表
     * @param options - 配置项
      * @returns BlendResult 实例
     */
    blendFingerprintsPreview(
        sources: BlendSource[],
        options?: BlendOptions
    ): BlendResult {
        return this.getFingerprintBlenderV2().blend(sources, options);
    }

    /**
     * 将融合指纹保存为独立指纹
     *
     * @param blended 融合结果中的 fingerprint
     * @param scope 目标作用域（默认 'template'）
     * @returns 保存后的指纹（V1 兼容形式），失败返回 null
     */
    async saveBlendedFingerprint(
        blended: BlendedFingerprint,
        scope: 'template' | 'global' | 'project' = 'template'
    ): Promise<StyleFingerprint | null> {
        if (scope === 'project' && !this.project) return null;

        // 将 BlendedFingerprint 转为 V1 兼容形式以复用现有保存逻辑
        const v1Features = this.extractV1FeaturesFromV2(blended.features);
        const v1Fp: StyleFingerprint = {
            id: blended.id,
            name: blended.name,
            source: blended.source,
            scope,
            enabled: true,
            tags: blended.tags,
            stats: blended.stats,
            features: v1Features,
            samples: blended.samples,
            extractedAt: blended.extractedAt,
            sourceText: blended.sourceText,
        };

        // 融合结果本身就是 12 维 V2。注册进 V2 缓存，add* 落盘时才会原样回写
        // 结构化维度与 blendSource；否则只剩 7 维字符串，融合白做。
        // 融合指纹没有 V1 历史，用投影合成 v1Backup 供 V1 消费方还原。
        this.v2Fingerprints.set(blended.id, {
            ...blended,
            scope,
            v1Backup: blended.v1Backup ?? {
                features: v1Features as unknown as Record<string, string>,
                extractedAt: blended.extractedAt,
                migratedAt: Date.now(),
            },
        });

        try {
            switch (scope) {
                case 'template':
                    await this.addTemplate(v1Fp);
                    break;
                case 'global':
                    await this.addGlobal(v1Fp);
                    break;
                case 'project':
                    await this.addProject(v1Fp);
                    break;
            }
            return v1Fp;
        } catch (e) {
            log.warn('[StyleFingerprintLibrary] 保存融合指纹失败:', e);
            return null;
        }
    }

    /**
     * 从 V2 12 维 features 提取 V1 7 维字符串特征（用于 V1 兼容保存）
     * 利用 V1_TO_V2_FIELD_MAP 的反向映射
     */
    private extractV1FeaturesFromV2(features: V2Fingerprint['features']): StyleFingerprintFeatures {
        const v1Features: Partial<StyleFingerprintFeatures> = {};
        // V2 → V1 映射：key 是 V2 维度名，value 是 V1 字段名。
        //
        // 注意解构顺序必须是 [v2Key, v1Key]。曾经写成 [v1Key, v2Key]，
        // 于是拿 V1 字段名去 12 维 V2 对象上查（features.sentenceRhythm），
        // 恒为 undefined → 本函数永远返回 {}，融合结果保存下来没有特征。
        const v2ToV1Map: Record<string, string> = {
            rhythm: 'sentenceRhythm',
            wordChoice: 'wordPreference',
            perspective: 'narrativeStyle',
            rhetoric: 'rhetoric',
            dialogue: 'dialogueStyle',
            narration: 'paragraphStructure',
            languageTexture: 'overallTone',
        };
        for (const [v2Key, v1Key] of Object.entries(v2ToV1Map)) {
            const dim = features[v2Key as keyof typeof features];
            if (dim && typeof dim === 'object' && 'description' in dim) {
                (v1Features as Record<string, string>)[v1Key] = dim.description || '';
            }
        }
        return v1Features as StyleFingerprintFeatures;
    }

    // ============================================================
    // 批量重建向量索引
    // ============================================================

    /**
     * 重建全部风格向量。
     *
     * @param onProgress - 参数
     * @returns 重建统计
     */
    async rebuildAllStyleVectors(
        onProgress?: (current: number, total: number, fingerprintId: string, scope: string) => void
    ): Promise<void> {
        const globalStore = this.getGlobalStyleVectorStore();
        const projectStore = this.getProjectStyleVectorStore();

        const templateFps = this.listTemplate();
        const globalFps = this.listGlobal();
        const projectFps = this.listProject();

        const total = templateFps.length + globalFps.length + projectFps.length;
        let current = 0;

        if (globalStore) {
            for (const fp of templateFps) {
                current++;
                onProgress?.(current, total, fp.id, 'template');
                try {
                    await globalStore.addFingerprintVectors(fp.id, fp.features);
                } catch (e) {
                    log.warn(`[StyleFingerprintLibrary] 模板指纹向量重建失败: ${fp.id}`, e);
                }
            }
            for (const fp of globalFps) {
                current++;
                onProgress?.(current, total, fp.id, 'global');
                try {
                    await globalStore.addFingerprintVectors(fp.id, fp.features);
                } catch (e) {
                    log.warn(`[StyleFingerprintLibrary] 全局指纹向量重建失败: ${fp.id}`, e);
                }
            }
        }

        if (projectStore) {
            for (const fp of projectFps) {
                current++;
                onProgress?.(current, total, fp.id, 'project');
                try {
                    await projectStore.addFingerprintVectors(fp.id, fp.features);
                } catch (e) {
                    log.warn(`[StyleFingerprintLibrary] 项目指纹向量重建失败: ${fp.id}`, e);
                }
            }
        }

        // 样章向量与特征向量是两套索引：正文 few-shot 依赖样章索引，必须一起重建
        await vectorizeFingerprintSamplesBatch(
            this.app,
            [...templateFps, ...globalFps, ...projectFps],
            this.project,
        );
    }

    // ============================================================
    // 刷新和脏状态
    // ============================================================

    /**
     * 刷盘。
     */
    async flush(): Promise<void> {
        await this.templateWriter.flush();
        await this.globalWriter.flush();
        await this.projectWriter.flush();
        await this.globalStateWriter.flush();
        await this.intensityConfigWriter.flush();
    }

    get hasPendingWrites(): boolean {
        return (
            this.templateWriter.isDirty ||
            this.globalWriter.isDirty ||
            this.projectWriter.isDirty ||
            this.globalStateWriter.isDirty ||
            this.intensityConfigWriter.isDirty
        );
    }
}

export { StyleFingerprintLibrary as FingerprintLibraryManager };
