/**
 * settings-service.ts — 设置加载/保存服务
 *
 * 职责：设置迁移、密钥加解密、模型限制同步、自定义提供商同步
 * 从 main.ts 拆分而来
 */

import type { NovelWriterSettings } from '@/main';
import { DEFAULT_PROVIDERS } from '@/main';
import { migrateSettingsWithStatus, withCurrentVersion, CURRENT_SCHEMA_VERSION, DEFAULT_UPDATE_GITHUB_REPO, normalizeUpdateGithubRepo } from '@/shared/settings-migrator';
import type { CryptoService } from './crypto-service';
import type { ProviderManager } from './provider-manager';
import type { PluginCacheManager } from '@/shared/plugin-cache';
import type { SerializedWriter } from '@/shared/serialized-writer';
import { DEFAULT_PROMPT_MANAGER_CONFIG } from '@/shared/prompt-manager-types';
import { DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS } from '@/shared/deconstruction-settings';
import { DEFAULT_FORESHADOW_CONFIG } from '@/shared/foreshadow-config';
import { createLogger } from '@/shared/logger';
import { isSensitiveHeader, isStoredCiphertext } from '@/shared/secret-value';

const log = createLogger('SettingsService');
/** v2 密文前缀（与 crypto-service 保持一致） */
const V2_PREFIX_LOCAL = 'aes256v2:';

/** SettingsService 依赖 */
export interface SettingsServiceDeps {
    crypto: CryptoService;
    providerManager: ProviderManager;
    cacheManager: PluginCacheManager | null;
    settingsWriter: SerializedWriter;
    /**
     * 读取当前设置
     *
      * @returns NovelWriterSettings 实例
     */
    getSettings(): NovelWriterSettings;
    /**
     * 替换设置对象（loadSettings 时）
     *
     * @param s - 字符串
     */
    setSettings(s: NovelWriterSettings): void;
    /**
     * Obsidian loadData
     *
      * @returns unknown 结果（调用方负责判型）
     */
    loadData(): Promise<unknown>;
    /**
     * Obsidian saveData
     *
     * @param data - 数据
     */
    saveData(data: unknown): Promise<void>;
    /**
     * 迁移/回写前备份当前 data.json（可选；实现方负责写 `<pluginDir>/data.json.bak`）。
     * 只在本次确实要写盘时调用，避免每次启动都覆盖备份。
     *
     * @param reason - 备份原因（日志用）
     */
    backupSettings?(reason: string): Promise<void>;
}

/**
 * 保存设置的结果（S3-8）。
 *
 * `droppedSecrets`：因口令未解锁而未能写入的新密钥字段；调用方必须据此提示
 * 「未保存/未更新」，不能无条件弹「已保存」。
 */
export interface SaveSettingsOutcome {
    /** 设置是否已落盘（写盘失败会抛错，不会以 saved=false 返回） */
    saved: boolean;
    /** 未能写入的密钥字段名（点路径，如 apiKey / providerKeys.xxx） */
    droppedSecrets: string[];
}

/**
 * 设置服务：读写、迁移与默认值合并的唯一入口。
 */
export class SettingsService {
    private readonly deps: SettingsServiceDeps;
    /**
     * 磁盘上密钥字段的原始值快照（解密前）。
     *
     * 用途：保存时如果拿不到口令，就保留这里记下的旧密文，
     * 绝不把已解密的明文（或新输入的明文）写回磁盘——那会把受保护的值降级，
     * 并造成「部分加密、部分明文」的混合状态。
     */
    private rawSecrets: Record<string, string> = {};
    /**
     * 本次加载时「已有会话口令却解不开」的密钥字段标签。
     *
     * 用途：解锁后如实告诉用户哪几项需要重新填写；这些条目通常是历史口令
     * 遗留的密文，重输同一个口令也永远解不开。
     */
    private mismatchSecretLabels: string[] = [];

    constructor(deps: SettingsServiceDeps) {
        this.deps = deps;
    }

    /**
     * 是否已存在任何 v2 密文（决定能不能走「设定新口令」）
     *
     * @returns 是否成功
     */
    hasEncryptedSecrets(): boolean {
        // 已解锁（有有效会话口令）时无需再提示用户输入口令
        if (this.deps.crypto.hasSessionPassword()) return false;
        return Object.values(this.rawSecrets).some(
            v => typeof v === 'string' && v.startsWith('aes256v2:'),
        );
    }

    /**
     * 任意一条已存在的 v2 密文（供 CryptoService 校验候选口令）
     *
      * @returns 文本结果 或 null
     */
    findExistingCiphertext(): string | null {
        for (const v of Object.values(this.rawSecrets)) {
            if (typeof v === 'string' && v.startsWith('aes256v2:')) return v;
        }
        return null;
    }

    /**
     * 已有会话口令但解不开的密钥条目数（界面提示用）。
     *
     * @returns 条目数
     */
    mismatchedSecretCount(): number {
        return this.mismatchSecretLabels.length;
    }

    /**
     * 已有会话口令但解不开的密钥字段标签（返回副本，避免外部改写内部状态）。
     *
     * @returns 字段标签数组
     */
    mismatchedSecretLabels(): string[] {
        return [...this.mismatchSecretLabels];
    }

    /**
     * 候选口令能否解开磁盘上已有的 v2 密文（解锁前校验）。
     * 旧实现输入任意口令都提示「已解锁」，真正调用 AI 时才发现解不开。
     *
     * @param password - 口令
     * @returns 是否成功
     */
    async canDecryptStoredSecret(password: string): Promise<boolean> {
        const existing = this.findExistingCiphertext();
        if (!existing) return true;
        try {
            return await this.deps.crypto.canDecryptWith(password, existing);
        } catch {
            return false;
        }
    }

    /** v4.27：最近一次启动时未完成的设置迁移（null = 正常） */
    private migrationIncomplete: { fromVersion: number; toVersion: number; error?: string } | null = null;
    /** 磁盘配置来自更高 schema：未知字段必须原样保留，版本号不得降级 */
    private sourceSchemaVersion = CURRENT_SCHEMA_VERSION;
    /** 磁盘上仍为 v1（`aes256:`）的密钥条数：下次有口令时自动升级为 v2 */
    private legacySecretCountValue = 0;

    /**
     * 磁盘上仍处于密文状态、且本次会话未能解开的条目数（UI 用）
     *
     * @returns 数值结果
     */
    lockedSecretCount(): number {
        // 有有效会话口令 = 已解锁：界面不应再提示「还有 N 项未解锁」。
        // 旧实现只按磁盘密文计数，用户解锁后仍看到锁定状态，被迫再输一次口令
        // （实测反馈「要连续输入两次」）。rawSecrets 仍保持磁盘原值，
        // 保存时的「保留旧密文」判定不受影响。
        if (this.deps.crypto.hasSessionPassword()) return 0;
        return Object.values(this.rawSecrets).filter(
            v => typeof v === 'string' && v.startsWith('aes256v2:'),
        ).length;
    }

    /**
     * 磁盘上仍为 v1 密文的密钥条数（v1 seed 是公开常量，等同混淆）。
     * 有会话口令时保存会自动升级为 v2；无口令时保持旧密文，不降级明文。
     *
     * @returns 数值结果
     */
    legacySecretCount(): number {
        return this.legacySecretCountValue;
    }

    /** 加载设置：迁移 → 解密 → 同步自定义模型 */
    async loadSettings(): Promise<void> {
        // Obsidian 磁盘数据是不可信输入：这里按迁移器契约收窄（纯类型断言，零运行时）
        const rawData = (await this.deps.loadData()) as Record<string, unknown>;
        const outcome = migrateSettingsWithStatus(rawData);
        const migratedData = outcome.data;
        const rawSchemaVersion = Number(rawData?.schemaVersion);
        this.sourceSchemaVersion = Number.isFinite(rawSchemaVersion) && rawSchemaVersion > 0
            ? rawSchemaVersion
            : CURRENT_SCHEMA_VERSION;
        // v4.27：迁移未完成时不回写 schemaVersion（旧实现会把失败盖章为已完成，永不重试）
        this.migrationIncomplete = outcome.completed ? null : { ...outcome };
        // D5：统一深合并。旧配置缺失的嵌套字段回落默认值；数组整体替换；undefined 不覆盖。
        const defaults = getDefaultSettings();
        const settings = deepMergeSettings<NovelWriterSettings>(defaults, migratedData);
        const rawUpdateRepo = (migratedData as Record<string, unknown> | null | undefined)?.updateGithubRepo;
        const normalizedUpdateRepo = normalizeUpdateGithubRepo(typeof rawUpdateRepo === 'string' ? rawUpdateRepo : undefined);
        const updateRepoChanged = typeof rawUpdateRepo === 'string' && rawUpdateRepo !== normalizedUpdateRepo;
        if (updateRepoChanged) {
            settings.updateGithubRepo = normalizedUpdateRepo;
            // 旧仓库产生的 404 结果不能继续展示；清空后下一次检查使用新仓库。
            this.deps.cacheManager?.setUpdateLastResult(undefined);
            this.deps.cacheManager?.setUpdateLastCheck('');
        }

        if (migratedData && typeof migratedData === 'object') {
            if (typeof (migratedData).coWriteLayout === 'string') {
                settings.coWriteLayout = (migratedData).coWriteLayout as 'split' | 'stacked';
            }
            if (typeof (migratedData).coWriteEditorWidthRatio === 'number') {
                const ratio = (migratedData).coWriteEditorWidthRatio;
                settings.coWriteEditorWidthRatio = Math.max(0.4, Math.min(0.85, ratio));
            }
            if (typeof (migratedData).coWriteSuggestionPanelVisible === 'boolean') {
                settings.coWriteSuggestionPanelVisible = (migratedData).coWriteSuggestionPanelVisible;
            }
            if (typeof (migratedData).coWriteShowAdvanced === 'boolean') {
                settings.coWriteShowAdvanced = (migratedData).coWriteShowAdvanced;
            }
        }
        this.deps.setSettings(settings);

        // 记录磁盘原始值（解密前），保存时用于「拿不到口令就保留旧密文」
        this.rawSecrets = this.collectRawSecrets(migratedData);
        this.legacySecretCountValue = Object.values(this.rawSecrets).filter(
            v => typeof v === 'string' && v.startsWith('aes256:'),
        ).length;
        if (this.legacySecretCountValue > 0) {
            log.warn(`[SettingsService] 检测到 ${this.legacySecretCountValue} 项 v1 密文，保存时将升级为 v2`);
        }

        // 解密所有密钥（启动期静默：未解锁时保留密文，避免弹口令阻塞 onload）
        // 注意：这里不要覆盖 rawSecrets。rawSecrets 记录的是「磁盘上原本是否为密文」，
        // 保存时靠它判断该保留旧密文还是升级加密（v1 无口令也会被自动解出明文，
        // 覆盖成明文会导致下次保存把明文落盘）。「是否已解锁」由 lockedSecretCount 判断。
        this.mismatchSecretLabels = [];
        settings.apiKey = await this.decryptSecretField('当前供应商密钥', settings.apiKey);
        settings.providerKeys = settings.providerKeys || {};
        for (const [k, v] of Object.entries(settings.providerKeys)) {
            if (typeof v === 'string' && v) {
                settings.providerKeys[k] = await this.decryptSecretField(`供应商 ${k}`, v);
            }
        }
        // 解密向量模型 API Key
        settings.vectorOpenaiApiKey = await this.decryptSecretField('向量-OpenAI', settings.vectorOpenaiApiKey || '');
        settings.vectorDoubaoApiKey = await this.decryptSecretField('向量-豆包', settings.vectorDoubaoApiKey || '');
        settings.vectorQwenApiKey = await this.decryptSecretField('向量-千问', settings.vectorQwenApiKey || '');
        settings.updateGithubToken = await this.decryptSecretField('更新令牌', settings.updateGithubToken || '');
        settings.makersModelsKey = await this.decryptSecretField('朱雀检测 Makers Key', settings.makersModelsKey || '');
        if (settings.canonResearch && settings.canonResearch.apiKey) {
            settings.canonResearch.apiKey = await this.decryptSecretField('同人考据密钥', settings.canonResearch.apiKey);
        }
        await this.decryptProviderHeaders(settings.customProviders);

        // 同步自定义提供商模型列表
        this.deps.providerManager.syncCustomModelsOnRestart();
        // 同步模型限制
        this.deps.providerManager.updateModelLimits(settings.flashModel);

        // D5：迁移结果回写。旧版本或缺少新字段时写回一次：
        // deepMerge 只补内存，不写回的话下次启动仍要重复迁移，磁盘配置也一直缺字段。
        const rawVersion = (rawData as Record<string, unknown> | null | undefined)?.schemaVersion;
        const missingDefaultKeys = Object.keys(defaults).filter(key => !(key in (migratedData ?? {})));
        if (!outcome.completed) {
            // 迁移失败：保留磁盘原文件（不写 schemaVersion），交给下次启动重试
            log.warn('[SettingsService] 设置迁移未完成，跳过回写以保留原始数据:', outcome.error || `停在 v${outcome.toVersion}`);
            return;
        }
        if (this.sourceSchemaVersion > CURRENT_SCHEMA_VERSION) {
            // 更高版本配置：unknown 字段与新语义由更新版本负责。启动时不做自动回写，
            // 避免把 schemaVersion 降回当前版本、把未来字段按旧形状重写。
            log.warn(`[SettingsService] 磁盘配置来自更高版本 v${this.sourceSchemaVersion}，跳过自动回写`);
            return;
        }
        // v1 密文只在已有会话口令时自动升级；无口令时保存会触发口令框，
        // 不能放在启动路径上（会阻塞 onload），留给用户下次保存设置时处理。
        const migrateLegacy = this.legacySecretCountValue > 0 && this.deps.crypto.hasSessionPassword();
        if (rawVersion !== CURRENT_SCHEMA_VERSION || missingDefaultKeys.length > 0 || updateRepoChanged || migrateLegacy) {
            try {
                await this.deps.backupSettings?.(
                    migrateLegacy ? 'v1 密钥升级 v2' : `设置迁移 v${String(rawVersion ?? '?')} → v${CURRENT_SCHEMA_VERSION}`,
                );
            } catch (e) {
                // 备份失败不能继续覆盖 data.json：迁移写回是单向的，一旦写坏（或用户
                // 想按旧配置回退）就再也回不到迁移前状态。保留磁盘原样，下次启动重试；
                // 本次内存设置仍按新默认值运行，只是不落盘。
                log.error('[SettingsService] 迁移前备份失败，已跳过自动回写（下次启动重试）:', e);
                return;
            }
            await this.saveSettings();
        }
    }

    /**
     * 最近一次启动时未完成的迁移（UI 可据此提示用户）
     *
      * @returns string } 结果 或 null
     */
    getMigrationIncomplete(): { fromVersion: number; toVersion: number; error?: string } | null {
        return this.migrationIncomplete;
    }

    /** 从迁移后的原始数据里取出各密钥字段的磁盘值（未解密） */
    private collectRawSecrets(raw: unknown): Record<string, string> {
        const data = (raw && typeof raw === 'object') ? raw as Record<string, unknown> : {};
        const out: Record<string, string> = {
            apiKey: typeof data.apiKey === 'string' ? data.apiKey : '',
            vectorOpenaiApiKey: typeof data.vectorOpenaiApiKey === 'string' ? data.vectorOpenaiApiKey : '',
            vectorDoubaoApiKey: typeof data.vectorDoubaoApiKey === 'string' ? data.vectorDoubaoApiKey : '',
            vectorQwenApiKey: typeof data.vectorQwenApiKey === 'string' ? data.vectorQwenApiKey : '',
            updateGithubToken: typeof data.updateGithubToken === 'string' ? data.updateGithubToken : '',
            // 朱雀检测的 EdgeOne Makers Key（2026-11-25）：与 apiKey 同级加密存储，允许用户随时在设置里改
            makersModelsKey: typeof data.makersModelsKey === 'string' ? data.makersModelsKey : '',
            'canonResearch.apiKey': (() => {
                const canon = data.canonResearch;
                return canon && typeof canon === 'object' && typeof (canon as Record<string, unknown>).apiKey === 'string'
                    ? (canon as Record<string, string>).apiKey
                    : '';
            })(),
        };
        const providerKeys = (data.providerKeys && typeof data.providerKeys === 'object' && !Array.isArray(data.providerKeys))
            ? data.providerKeys as Record<string, unknown>
            : {};
        for (const [k, v] of Object.entries(providerKeys)) {
            if (typeof v === 'string') out[`providerKeys.${k}`] = v;
        }
        // 自定义供应商 headers：敏感头按 providerId + 小写头名快照，保存时判断是否保留旧密文
        const providers = Array.isArray(data.customProviders) ? data.customProviders : [];
        for (const provider of providers) {
            if (!provider || typeof provider !== 'object') continue;
            const p = provider as Record<string, unknown>;
            const id = typeof p.id === 'string' ? p.id : '';
            const headers = p.headers;
            if (!id || !headers || typeof headers !== 'object' || Array.isArray(headers)) continue;
            for (const [name, value] of Object.entries(headers as Record<string, unknown>)) {
                if (typeof value === 'string' && isSensitiveHeader(name, value)) {
                    out[`customProviders.${id}.headers.${name.toLowerCase()}`] = value;
                }
            }
        }
        return out;
    }

    /**
     * 静默解密单个密钥字段，并记录「有会话口令却解不开」的条目。
     *
     * 只有已解锁（有会话口令）时才算不匹配；未解锁时解不开是正常锁定状态，
     * 由 lockedSecretCount 统计，不能混进「需要重新填写」的提示里。
     *
     * @param label - 展示用字段标签
     * @param stored - 磁盘上的原始值
     * @returns 解密结果（解不开时原样返回密文）
     */
    private async decryptSecretField(label: string, stored: string): Promise<string> {
        const value = await this.deps.crypto.decryptWithoutPrompt(stored);
        const stillCipher = !!value && value === stored && value.startsWith('aes256v2:');
        if (stillCipher && this.deps.crypto.hasSessionPassword()) {
            this.mismatchSecretLabels.push(label);
        }
        return value;
    }

    /** 加载时静默解密自定义供应商 headers；未解锁保留密文由请求层 fail-fast */
    private async decryptProviderHeaders(providers: NovelWriterSettings['customProviders'] | undefined): Promise<void> {
        if (!Array.isArray(providers)) return;
        for (const provider of providers) {
            const headers = provider?.headers;
            if (!headers || typeof headers !== 'object') continue;
            for (const [name, value] of Object.entries(headers)) {
                if (typeof value === 'string' && value && isStoredCiphertext(value) && isSensitiveHeader(name, value)) {
                    headers[name] = await this.decryptSecretField(`供应商 ${provider.id || '?'} 请求头 ${name}`, value);
                }
            }
        }
    }

    /** 保存时加密敏感 header；非敏感/旧明文保持明文，已是密文原样保留 */
    private async encryptProviderHeaders(
        providers: NovelWriterSettings['customProviders'] | undefined,
    ): Promise<NovelWriterSettings['customProviders'] | undefined> {
        if (!Array.isArray(providers)) return providers;
        const out: NovelWriterSettings['customProviders'] = [];
        for (const provider of providers) {
            const copy = { ...provider };
            if (provider.headers && typeof provider.headers === 'object') {
                const headers: Record<string, string> = { ...provider.headers };
                for (const [name, value] of Object.entries(headers)) {
                    if (!value) continue;
                    const field = `customProviders.${provider.id || '?'}.headers.${name.toLowerCase()}`;
                    const previous = this.rawSecrets[field] ?? '';
                    if (isSensitiveHeader(name, value) || isStoredCiphertext(value) || isStoredCiphertext(previous)) {
                        const encrypted = await this.resolveSecret(field, value);
                        if (encrypted) headers[name] = encrypted;
                        else delete headers[name];
                    }
                }
                copy.headers = headers;
            }
            out.push(copy);
        }
        return out;
    }

    /**
     * 决定某个密钥字段最终写到磁盘上的值。
     *
     * 规则（按优先级）：
     * 1. 空值 → 空；
     * 2. 已是密文 → 原样保留（避免二次加密）；
     * 3. 有会话口令 / 本字段原本是密文 / **磁盘上任何字段已有密文** → 必须加密；
     *    拿不到口令时保留旧值（无旧值则拒绝写入），绝不新增明文。
     *    混合态（部分密文 + 部分历史明文）也必须按此执行，否则新 Key 会静默明文落盘；
     * 4. 从未用过口令（磁盘上没有任何密文）→ 沿用「明文保存」的旧行为。
     */
    /** 本次保存中因锁/加密失败而未能持久化的密钥字段（S3-8） */
    private droppedSecrets: Set<string> | null = null;

    private async resolveSecret(field: string, value: string): Promise<string> {
        if (!value) return '';
        if (value.startsWith(V2_PREFIX_LOCAL) || value.startsWith('aes256:')) return value;
        const previous = this.rawSecrets[field];
        const previousIsCipher = typeof previous === 'string'
            && (previous.startsWith(V2_PREFIX_LOCAL) || previous.startsWith('aes256:'));
        if (this.deps.crypto.hasSessionPassword() || previousIsCipher || this.hasAnyCiphertext()) {
            const encrypted = await this.deps.crypto.encryptStrict(value);
            if (encrypted) return encrypted;
            if (typeof previous === 'string' && previous) {
                log.warn(`[小说工坊] 未能解锁口令，${field} 保留原值不写明文`);
                this.droppedSecrets?.add(field);
                return previous;
            }
            // 没有旧值可保留：拒绝把新密钥明文落盘（调用方会读到空值）
            log.warn(`[小说工坊] 未能解锁口令，${field} 未写入（拒绝明文落盘）`);
            this.droppedSecrets?.add(field);
            return '';
        }
        return value;
    }

    /** 磁盘上是否存在任意密文（v1 或 v2）；混合态据此拒绝新增明文 */
    private hasAnyCiphertext(): boolean {
        return Object.values(this.rawSecrets).some(
            v => typeof v === 'string'
                && (v.startsWith(V2_PREFIX_LOCAL) || v.startsWith('aes256:')),
        );
    }

    /**
     * 保存设置：加密 → 版本号包装 → 持久化。
     *
     * @returns 保存结果；`droppedSecrets` 列出因口令未解锁而未能写入的密钥字段
     */
    async saveSettings(): Promise<SaveSettingsOutcome> {
        // S3-8（安全 r3）：记录因口令未解锁而未能写入的新密钥，调用方据此提示
        // 「未保存」而不是无条件弹「已保存」。
        const droppedSecrets = new Set<string>();
        this.droppedSecrets = droppedSecrets;
        const settings = this.deps.getSettings();
        const encryptedApiKey = await this.resolveSecret('apiKey', settings.apiKey);
        const keysToSave: Record<string, string> = {};
        for (const [k, v] of Object.entries(settings.providerKeys || {})) {
            if (typeof v === 'string' && v) {
                keysToSave[k] = await this.resolveSecret(`providerKeys.${k}`, v);
            }
        }
        const encryptedVectorApiKey = await this.resolveSecret('vectorOpenaiApiKey', settings.vectorOpenaiApiKey || '');
        const encryptedDoubaoApiKey = await this.resolveSecret('vectorDoubaoApiKey', settings.vectorDoubaoApiKey || '');
        const encryptedQwenApiKey = await this.resolveSecret('vectorQwenApiKey', settings.vectorQwenApiKey || '');
        const encryptedGithubToken = await this.resolveSecret('updateGithubToken', settings.updateGithubToken || '');
        // 朱雀 Makers Key 同样是第三方凭据：load 时解密，保存必须重新加密，
        // 否则修改任意设置都会把它以明文写回 data.json。
        const encryptedMakersKey = settings.makersModelsKey
            ? await this.resolveSecret('makersModelsKey', settings.makersModelsKey)
            : '';
        // 同人考据的搜索 Key 也是第三方凭据：与其它密钥同一套加密策略，不能明文落 data.json
        const encryptedCanonKey = settings.canonResearch?.apiKey
            ? await this.resolveSecret('canonResearch.apiKey', settings.canonResearch.apiKey)
            : '';
        const encryptedProviders = await this.encryptProviderHeaders(settings.customProviders);
        // S-2（v4.27）：迁移未完成时保留磁盘上的旧 schemaVersion，不「盖章」为已完成
        const baseData = {
            ...settings,
            customProviders: encryptedProviders,
            apiKey: encryptedApiKey,
            providerKeys: keysToSave,
            vectorOpenaiApiKey: encryptedVectorApiKey,
            vectorDoubaoApiKey: encryptedDoubaoApiKey,
            vectorQwenApiKey: encryptedQwenApiKey,
            updateGithubToken: encryptedGithubToken,
            makersModelsKey: encryptedMakersKey,
            canonResearch: settings.canonResearch
                ? { ...settings.canonResearch, apiKey: encryptedCanonKey }
                : settings.canonResearch,
        };
        const targetVersion = Math.max(
            CURRENT_SCHEMA_VERSION,
            this.sourceSchemaVersion,
            this.migrationIncomplete?.toVersion ?? 0,
        );
        const dataToSave = this.migrationIncomplete || targetVersion > CURRENT_SCHEMA_VERSION
            ? { ...baseData, schemaVersion: targetVersion }
            : withCurrentVersion(baseData);
        // 双写缓存
        if (this.deps.cacheManager && settings.panelLayout) {
            this.deps.cacheManager.setPanelLayout(settings.panelLayout);
        }
        await this.deps.settingsWriter.enqueueAutoClean(async () => {
            await this.deps.saveData(dataToSave);
            // 写盘成功后刷新快照：v1 → v2 升级后 legacySecretCount 归零，
            // 后续保存也不会再拿旧密文当兜底。
            this.rawSecrets = this.collectRawSecrets(dataToSave);
            this.legacySecretCountValue = Object.values(this.rawSecrets).filter(
                v => typeof v === 'string' && v.startsWith('aes256:'),
            ).length;
        });
        this.droppedSecrets = null;
        return { saved: true, droppedSecrets: [...droppedSecrets] };
    }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 深合并时必须拒绝的键（S3-16）。
 *
 * `JSON.parse('{"__proto__":{"x":1}}')` 会产生自有属性 `__proto__`，随后
 * `result["__proto__"] = value` 会替换原型链，造成原型污染与后续越权读取。
 */
const PROTO_POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * D5：设置深合并。
 * - 嵌套对象递归合并，旧配置缺失的字段回落默认值
 * - 数组整体替换（模型列表、自定义提供商等不能按索引合并）
 * - undefined 不覆盖默认值
 * - null 不覆盖对象默认值：data.json 里 `"modelOverrides": null`（手工编辑/旧版损坏）
 *   会让设置页 `settings.modelOverrides[endpoint]` 直接抛 TypeError。
 * @param base - 基础
 * @param override - 覆盖配置
  * @returns T 实例
 */
export function deepMergeSettings<T>(base: T, override: unknown): T {
    if (!isPlainObject(base) || !isPlainObject(override)) {
        return (override === undefined ? base : override) as T;
    }
    const result: Record<string, unknown> = { ...base };
    for (const [key, value] of Object.entries(override)) {
        // S3-16：JSON.parse 得到的 `"__proto__": {...}` 是自有属性，直接赋值会替换
        // result 的原型（原型污染）。constructor/prototype 同类风险，一并拒绝。
        if (PROTO_POLLUTION_KEYS.has(key)) continue;
        if (value === undefined) continue;
        if (value === null && isPlainObject(result[key])) continue;
        result[key] = isPlainObject(result[key]) && isPlainObject(value)
            ? deepMergeSettings(result[key], value)
            : value;
    }
    return result as T;
}

/**
 * 默认设置
 *
  * @returns NovelWriterSettings 实例
 */
export function getDefaultSettings(): NovelWriterSettings {
    return {
        templateScaffoldOnStartup: true,
        apiKey: '',
        apiEndpoint: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
        defaultModel: 'deepseek-v3-2-251201',
        flashModel: 'deepseek-v3-2-251201',
        proModel: 'doubao-seed-2-0-pro-260215',
        coWriteModel: '',
        coWriteTemperature: 0.7,
    coWriteContextDelta: false,
    coWriteStructuredConstraints: false,
    bodySceneContextStrict: false,
    sceneLoopBodyGeneration: false,
    settlementStrictWrites: false,
        coWriteMaxTokens: 600,
        coWriteNumCtx: 0,
        memoryRecentWindowDays: 14,
        coWriteCandidateBatching: true,
        coWriteModelMode: 'local',
        coWriteCloudProvider: '',
        coWriteCloudModel: '',
        referenceBookIds: [],
        referenceBookWeights: {},
        // 桌面宠物默认开启（移动端不创建）；每日目标 3000 字，可在设置里改
        petEnabled: true,
        // 桌宠自定义形象元数据（本机图片的实际数据存插件目录 pet-image.png，避免 data.json 膨胀）
        petImage: null,
        dailyWordTarget: 3000,
        showWordCountInStatusBar: true,
        autoPlotEvaluation: true,
        autoGhostAssociation: true,
        precisionMode: false,
        refineRounds: 3,
        contextTokenCap: 0,
        contextCompressionMode: 'extractive',
        humanVoiceMode: 'exemplar',
        activeRulesVersion: '',
        activeBodyTemplate: 'auto',
        countableHumanHints: false,
        structuredChangeLines: false,
        // 正文提示词实验（2026-12-02）：默认关，开启后才改变 prompt，供 A/B 对照
        bodyPendingItemsSystemSection: false,
        bodyTailL0Confirmation: false,
        distillBackflowMode: 'parse',
        contextHygieneAutoFix: true,
        firstRunComplete: false,
        autoRevisionAfterQC: true,
        autoRecheckAfterRevision: true,
        experimentGroup: '',
        dedupeRulesInStyle: true,
        candidateParallel: true,
        promptCacheEnabled: true,
        antiAiExtraWords: [],
        bodyConfirmMode: 'overwrite',
        imageGenerationProviderId: '',
        imageGenerationModel: '',
        imageGenerationSize: '1024x1024',
        stepGateMode: 'costly',
        wordMinRatio: 0.7,
        promptSplitRatio: 0.67,
        naturalParagraphMode: true,
        customFonts: [],
        coWriteEditorFont: '',
        agentWorkbenchLeftWidth: 210,
        agentWorkbenchRightWidth: 360,
        agentWorkbenchLeftCollapsed: false,
        agentWorkbenchRightCollapsed: false,
        settingsUiShowAdvanced: false,
        language: 'auto',
        /** 听校（TTS）：语速与音色（空 = 系统默认） */
        ttsRate: 1,
        ttsVoice: '',
        agentWriteApproval: 'ask',
        agentMaxSteps: 16,
        // 自由写作模式（2026-12-03，对齐云笔）：以事件完整性为主，不强制字数
        bodyFreeWriteMode: false,
        // 写作上下文模块预设（2026-12-03，对齐云笔）：普通/专注/极简
        writeContextPreset: 'focus',
        // 写作视角：thirdLimited / omniscient / firstPerson
        writingPerspective: 'thirdLimited',
        // 续写衔接模式（2026-12-03，对齐云笔）：bodyText=正文模式（默认，衔接最准）/ outlineSummary=大纲摘要
        continuationMode: 'bodyText',
        // 内容侧重（多选，8 项；空 = 不干预）
        contentFocus: [],
        // 节奏控制：fast / medium / slow；缺省不注入
        writingPace: undefined,
        storyContextTier: 'auto',
        /** v4.20 写作指纹注入总预算（字符）；0 = 不限制 */
        fingerprintInjectionBudget: 2000,
        // 默认模型列表取新预设（DeepSeek）；兼容测试/旧环境里没有该预设时回落到 Ollama
        availableModels: [
            ...(DEFAULT_PROVIDERS.deepseek?.models
                ?? DEFAULT_PROVIDERS.ollama?.models
                ?? ['deepseek-v4-flash']),
        ],
        maxContext: 128000,
        maxOutput: 32768,
        modelOverrides: {},
        modelOverrideHistory: [],
        taskBudgets: {},
        thinkingMode: 'auto',
        thinkingBudget: 0,
        defaultWordCount: 3000,
        enableAutoReview: true,
        enableAutoCorrect: true,
        enableAutoModelFallback: true,
        contextScope: 'compact',
        infoDebtThreshold: 10,
        maxUnrevealedForeshadow: 20,
        foreshadowConfig: { ...DEFAULT_FORESHADOW_CONFIG },
        maxApiRetries: 3,
        maxEntityBatchRetries: 2,
        providerKeys: {},
        customProviderName: '',
        customProviders: Object.values(DEFAULT_PROVIDERS),
        theme: 'auto',
        embeddingModel: 'bge-m3',
        embeddingEndpoint: 'http://localhost:11434',
        vectorEnhancedDeconstruction: true,
        vectorDeconstructionThreshold: 0.3,
        vectorProviderType: 'ollama',
        embeddingFallbackPolicy: 'local-only',
        vectorOllamaBaseUrl: 'http://localhost:11434',
        vectorOllamaModel: 'bge-m3',
        vectorOpenaiBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
        vectorOpenaiModel: 'doubao-embedding-text-240915',
        vectorOpenaiApiKey: '',
        vectorDoubaoBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
        vectorDoubaoModel: 'doubao-embedding-text-240915',
        vectorDoubaoApiKey: '',
        vectorQwenBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        vectorQwenModel: 'text-embedding-v3',
        vectorQwenApiKey: '',
        vectorMode: 'auto',
        autoCheckUpdates: false,
        updateSource: 'github',
        updateGithubRepo: DEFAULT_UPDATE_GITHUB_REPO,
        updateGithubToken: '',
        updateCustomUrl: '',
        updateCheckIntervalHours: 168,
        promptManagerConfig: { ...DEFAULT_PROMPT_MANAGER_CONFIG },
        deconstructionEngine: { ...DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS },
        canonResearch: {
            provider: 'manual',
            apiKey: '',
            allowedDomains: [],
            blockedDomains: [],
            maxSources: 6,
            excerptChars: 1200,
        },
        characterRecognitionLayers: ['rule', 'vector'],
        ruleLayer: {
            minMentionCount: 5,
            enableFreqFilter: true,
            enableContextCheck: true,
            enableVerbFilter: true,
        },
        vectorLayer: {
            enabled: true,
            semanticFilterThreshold: 0.5,
            mergeSimilarityThreshold: 0.85,
        },
        llmLayer: {
            enabled: false,
            verifyBatchSize: 20,
            titleBatchSize: 8,
            minConfidence: 0.3,
        },
        suggestions: {
            autoAdoptHighConfidence: false,
            autoAdoptThreshold: 0.9,
            showEvidenceByDefault: false,
            batchAdoptThreshold: 0.7,
        },
        coWriteLayout: 'split',
        coWriteEditorWidthRatio: 0.65,
        coWriteSuggestionPanelVisible: true,
        coWriteShowAdvanced: false,
    };
}
