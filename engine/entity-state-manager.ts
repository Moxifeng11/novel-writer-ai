/**
 * 实体状态管理器 v1.6.0
 * 功能：检测正文生成后的实体状态变更，自动写入 frontmatter 时间戳字段
 * 调用时机：Step 4（正文生成）完成后，由 full-writer-view.ts 触发
 */
import { App, TFile } from 'obsidian';
import { AIEngine } from './ai-engine';
import { getInvolvedEntities } from './chapter-context-builder';
import { Notifier, NOOP_NOTIFIER } from '@/shared/types';
import { entityDir } from '@/shared/entity-reader';
import { NOTICE_ERROR, NOTICE_WARNING } from '@/shared/thresholds';
import { withWriteLock } from '@/shared/write-lock';
import '@/shared/paths';
import { FileSystemPort, VaultMetaPort, ObsidianFileSystem, ObsidianVaultMeta } from '@/shared/file-system-port';
import type { NovelWriterPluginAPI } from '@/plugin-api';
import type { CharacterRepository } from './repository';
import type { Character, CharacterProps } from './repository/domain/aggregates/character-aggregate';
import type { EngineRegistry } from './engine-registry';
import { createLogger } from '@/shared/logger';
import { setFrontmatterArray, setFrontmatterValue } from '@/shared/frontmatter';
import { isCharacterDirNonCard } from '@/shared/format-constants';


const log = createLogger('EntityStateManager');
/** 实体变化类型（Task 12 六类扩展：人物状态/新地点/新道具/关系/新伏笔/已完成节点） */
export type EntityChangeType = 'character' | 'location' | 'prop' | 'relationship' | 'foreshadow' | 'plotNode';

/**
 * EntityStateChange 类型定义。
 */
export interface EntityStateChange {
    /** 实体名称（人物名/地名/道具名等） */
    entityName: string;
    /** 新状态描述 */
    newStatus: string;
    /** 状态变更原因（简述） */
    reason: string;
    /** 检测置信度 0-1 */
    confidence: number;
    /** 实体变化类型；缺省视为 character（向后兼容旧检测结果） */
    entityType?: EntityChangeType;
}

/**
 * 实体状态自动写入结果（AR35）。
 *
 * 检测阶段支持六类变化，但自动写入当前只覆盖人物状态；
 * 非人物类型与「未匹配到人物卡」的变更必须回报给调用方，不能静默丢弃或算作已更新。
 */
export interface EntityStateChangeOutcome {
    /** 实际写入成功的人物名 */
    applied: string[];
    /** 类型为 character（或缺省）但项目内未找到对应人物卡的变更名 */
    unmatchedCharacters: string[];
    /** 检测到但当前自动同步不写入的非人物类型变更 */
    unsupported: Array<{ entityName: string; entityType: EntityChangeType }>;
}

/**
 * EntityStateManagerOptions 类型定义。
 */
export interface EntityStateManagerOptions {
    app: App;
    plugin: NovelWriterPluginAPI;
    aiEngine: AIEngine;
    notifier?: Notifier;
    characterRepository?: CharacterRepository | null;
    engineRegistry?: EngineRegistry | null;
}

/**
 * EntityStateManager 类。
 */
export class EntityStateManager {
    private app: App;
    private plugin: NovelWriterPluginAPI;
    private aiEngine: AIEngine;
    private notifier: Notifier;
    private fs: FileSystemPort | null = null;
    private vaultMeta: VaultMetaPort | null = null;

    // Task 2.1: Repository 接入
    private characterRepo: CharacterRepository | null = null;
    private engineRegistry: EngineRegistry | null = null;

    // 性能埋点统计
    private repoPerfStats = {
        totalAccesses: 0,
        readHits: 0,
        readMisses: 0,
        writeHits: 0,
        writeMisses: 0,
    };

    constructor(opts: EntityStateManagerOptions) {
        this.app = opts.app;
        this.plugin = opts.plugin;
        this.aiEngine = opts.aiEngine;
        this.notifier = opts.notifier || NOOP_NOTIFIER;
        if (opts.characterRepository) {
            this.characterRepo = opts.characterRepository;
        }
        if (opts.engineRegistry) {
            this.engineRegistry = opts.engineRegistry;
        }
    }

    /**
     * 获取 Repository 性能统计
      * @returns typeof this.repoPerfStats 结果
     */
    getRepositoryPerfStats(): typeof this.repoPerfStats {
        return { ...this.repoPerfStats };
    }

    /**
     * 重置 Repository 性能统计
     */
    resetRepositoryPerfStats(): void {
        this.repoPerfStats = {
            totalAccesses: 0,
            readHits: 0,
            readMisses: 0,
            writeHits: 0,
            writeMisses: 0,
        };
    }

    /**
     * 设置 CharacterRepository 实例
     * @param repo - 仓储
     */
    setCharacterRepository(repo: CharacterRepository | null): void {
        this.characterRepo = repo;
    }

    /**
     * 获取指定项目的 CharacterRepository
     * 优先使用已设置的实例，其次从 engineRegistry 获取
     */
    private getCharacterRepo(project: string): CharacterRepository | null {
        if (this.characterRepo) {
            return this.characterRepo;
        }
        if (this.engineRegistry && project) {
            try {
                const repo = this.engineRegistry.getCharacterRepository(project);
                this.characterRepo = repo;
                return repo;
            } catch {
                // 忽略错误，返回 null
            }
        }
        // 尝试从 plugin 获取 engineRegistry（plugin-api 已声明该字段；运行时仍做空值守卫）
        try {
            const registry = this.plugin.engineRegistry;
            if (registry && project) {
                const repo = registry.getCharacterRepository(project);
                this.characterRepo = repo;
                return repo;
            }
        } catch {
            // 忽略错误
        }
        return null;
    }

    /** 获取 FileSystemPort 实例（懒加载） */
    private getFS(): FileSystemPort {
        if (!this.fs) {
            this.fs = new ObsidianFileSystem(this.app);
        }
        return this.fs;
    }

    /** 获取 VaultMetaPort 实例（懒加载） */
    private getVaultMeta(): VaultMetaPort {
        if (!this.vaultMeta) {
            this.vaultMeta = new ObsidianVaultMeta(this.app);
        }
        return this.vaultMeta;
    }

    // ============================================================
    // 公开 API
    // ============================================================

    /**
     * 从正文中检测实体状态变更
     * @param bodyContent 正文内容（纯文本）
     * @param project 当前项目名
     * @param chapterNum 当前章节号
     * @param options 模型与调用选项覆盖；协同写作传入协同模型，避免绕过本地模型配置
     * @param chapterName - 章节名
     * @returns 检测到的状态变更列表
     */
    async detectStateChanges(
        bodyContent: string,
        project: string,
        chapterNum: number,
        chapterName: string,
        options?: {
            model?: string;
            callOptions?: {
                signal?: AbortSignal;
                endpoint?: string;
                apiKey?: string;
                disableFallback?: boolean;
                numCtx?: number;
                allowKeyPrompt?: boolean;
            };
        },
    ): Promise<EntityStateChange[]> {
        const prompt = this.buildDetectPrompt(bodyContent, project);
        try {
            const response = await this.aiEngine.callAI(
                '',                          // systemPrompt: 不需要，prompt 已包含完整指令
                prompt,                      // userPrompt
                options?.model || this.plugin.settings.flashModel,
                0.7,                        // temperature
                2000,                       // maxTokens
                options?.callOptions,
            );
            if (response.error) {
                log.warn('[EntityStateManager] AI 调用失败:', response.error);
                this.notifier.showNotice('⚠️ 实体状态检测失败，角色数据可能未更新。请稍后手动重试。', NOTICE_WARNING);
                return [];
            }
            const text = (response.content || '').trim();
            // 提取 JSON（可能被 ```json ... ``` 包裹）
            const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/) || text.match(/([[{][\s\S]*)/);
            const jsonStr = jsonMatch ? jsonMatch[1] || jsonMatch[0] : text;
            const parsed = JSON.parse(jsonStr);
            const changes: EntityStateChange[] = Array.isArray(parsed) ? parsed : (parsed.changes || []);
            // 校验 + 补充章节信息
            return changes
                .filter(c => c.entityName && c.newStatus)
                .map(c => ({
                    ...c,
                    confidence: c.confidence || 0.8,
                }));
        } catch (e) {
            log.warn('[EntityStateManager] 状态检测失败:', e);
            this.notifier.showNotice('⚠️ 实体状态检测异常，角色数据可能未更新', NOTICE_ERROR);
            return [];
        }
    }

    /**
     * 将状态变更写入人物 frontmatter（AR35：其余类型与未匹配项如实回报）
     * @param project - 项目（路径或对象）
     * @param changes - 变更
     * @param chapterNum - 章号
     * @param chapterName - 章节名
     * @returns 实际写入 / 未匹配人物 / 非人物类型跳过的明细；调用方不得按 changes.length 报更新数
     */
    async applyStateChanges(
        project: string,
        changes: EntityStateChange[],
        chapterNum: number,
        chapterName: string,
    ): Promise<EntityStateChangeOutcome> {
        const outcome: EntityStateChangeOutcome = {
            applied: [],
            unmatchedCharacters: [],
            unsupported: [],
        };
        for (const change of changes) {
            const entityType = change.entityType || 'character';
            // 六类检测共用同一入口，但自动写入只实现人物状态：其余类型交给结算/人工，
            // 不能拿地名/道具名去匹配人物卡，也不能计入「已更新角色」。
            if (entityType !== 'character') {
                outcome.unsupported.push({ entityName: change.entityName, entityType });
                log.info('[EntityStateManager] non-character change skipped:', entityType, change.entityName);
                continue;
            }
            const written = await this.applySingleChange(project, change, chapterNum, chapterName);
            if (written) {
                outcome.applied.push(change.entityName);
            } else {
                outcome.unmatchedCharacters.push(change.entityName);
            }
        }
        return outcome;
    }

    /**
     * 更新章节正文文件的"涉及人物/地点/势力/物品功法" frontmatter
     * 基于正文内容自动扩展涉及实体索引
     * @param project - 项目（路径或对象）
     * @param chapterBodyPath - 章节正文路径
     * @param bodyContent - 正文内容
     */
    async updateInvolvedEntities(
        project: string,
        chapterBodyPath: string,
        bodyContent: string,
    ): Promise<void> {
        const bodyFile = this.getVaultMeta().getAbstractFileByPath(chapterBodyPath);
        if (!bodyFile || !(bodyFile instanceof TFile)) return;

        // 从正文中提取人物名（可能走角色仓库 IO）放在锁外，避免持锁等 IO
        const mentionedNames = await this.extractMentionedNames(bodyContent, project);
        if (mentionedNames.length === 0) return;

        // D2-14（r3）：正文是整文件读改写，与 BodyWriter/协同自动保存共用同一路径锁；
        // 锁内重新读正文，避免覆盖并发自动保存写入的内容。
        await withWriteLock(chapterBodyPath, async () => {
            const content = await this.getFS().read(chapterBodyPath);
            const existing = getInvolvedEntities(this.app, bodyFile);
            const mergedChars = [...new Set([...existing.chars, ...mentionedNames])];

            // 只在确实有新增时才写入
            if (mergedChars.length <= existing.chars.length) return;
            const updated = setFrontmatterArray(content, '涉及人物', mergedChars);
            if (updated === content) return;
            await this.getFS().write(chapterBodyPath, updated);
        });
    }

    // ============================================================
    // 内部方法
    // ============================================================

    /**
     * 构建状态检测提示词
     */
    private buildDetectPrompt(bodyContent: string, project: string): string {
        return `你是一个小说实体状态变更检测器。

【任务】分析以下正文内容，检测以下六类变化：
1. character：人物状态变化（战斗受伤、情绪重大改变、位置迁移、境界突破等）
2. location：新地点（出现新的地名/场景）
3. prop：新道具（出现新的物品/功法/装备）
4. relationship：关系变化（人物之间关系建立/破裂/转变）
5. foreshadow：新伏笔（埋设新的悬念/线索）
6. plotNode：已完成节点（剧情节点完成/推进）

输出 JSON 数组（不要加 \`\`\` 包裹）：
[
  { "entityType": "character", "entityName": "角色名", "newStatus": "新状态描述", "reason": "变更原因简述", "confidence": 0.9 }
]

【规则】
1. 只有确实发生变化/出现新实体时才输出
2. 无明显变化的不输出
3. 一次最多检测 12 项
4. confidence：0.9=非常确定，0.7=比较确定，0.5=可能
5. newStatus 应简洁（≤30字），如"与遗迹守卫激战中受伤，左臂中剑"
6. entityType 必须是上述六类之一（character/location/prop/relationship/foreshadow/plotNode）

【正文内容】（前 6000 字）：
${bodyContent.slice(0, 6000)}

【输出】仅输出 JSON 数组：`;
    }

    /**
     * 将单条状态变更写入人物文件
     * @returns 是否真正写入（false = 未找到对应人物卡）
     */
    private async applySingleChange(
        project: string,
        change: EntityStateChange,
        chapterNum: number,
        chapterName: string,
    ): Promise<boolean> {
        const repo = this.getCharacterRepo(project);

        // Task 2.1: 优先通过 CharacterRepository 更新
        if (repo) {
            this.repoPerfStats.totalAccesses++;
            try {
                const allChars = await repo.findAll();
                const targetChar = allChars.find(c => c.name === change.entityName);
                if (targetChar) {
                    this.repoPerfStats.writeHits++;
                    // 使用 Repository 的 save 方法更新（会自动更新缓存）
                    const updatedChar = this.updateCharacterWithStateChange(targetChar, change, chapterNum, chapterName);
                    await repo.save(updatedChar);
                    log.info('[EntityStateManager] 通过 Repository 更新状态:', change.entityName);
                    return true;
                } else {
                    this.repoPerfStats.writeMisses++;
                }
            } catch (e) {
                log.warn('[EntityStateManager] Repository 更新失败，回退到文件操作:', e);
                this.repoPerfStats.writeMisses++;
            }
        }

        // Fallback: 原有的文件直接读写方式
        const folderPath = entityDir(project, 'characters');
        const files = this.getVaultMeta().getFiles().filter(f =>
            f.path.startsWith(folderPath) && f instanceof TFile
        );

        // 查找匹配的人物文件
        let targetFile: TFile | null = null;
        for (const f of files) {
            const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
            if (!fm) continue;
            const name = fm['姓名'] || fm['名称'] || fm['name'] || '';
            if (name === change.entityName) {
                targetFile = f;
                break;
            }
        }

        if (!targetFile) return false;

        // v3.4.6 跨模块写入保护：与 settlement-engine 共用文件级锁
        const filePath = targetFile.path;
        await withWriteLock(filePath, async () => {
            let content = await this.getFS().read(filePath);
            const now = new Date().toISOString();

            // 更新"当前状态"字段
            content = this.updateFrontmatterField(content, '当前状态', change.newStatus);

            // v4.0：以 entity_* 系列字段为唯一权威来源（旧"状态更新*"已弃用，不再写入）
            // item6-a（2026-11-10 审计）：entity_last_changed_at 统一 ISO 语义，章名入 chapter 字段
            content = this.updateFrontmatterField(content, 'entity_last_changed_at', now);
            content = this.updateFrontmatterField(content, 'entity_last_changed_chapter', chapterName || `第${chapterNum}章`);
            content = this.updateFrontmatterField(content, 'entity_last_changed_reason', change.reason);
            if (!content.match(/^entity_status:/m)) {
                content = this.updateFrontmatterField(content, 'entity_status', 'active');
            }
            if (!content.match(/^entity_created_at:/m)) {
                content = this.updateFrontmatterField(content, 'entity_created_at', now);
            }

            await this.getFS().write(filePath, content);
        });
        return true;
    }

    /**
     * 使用 Character 聚合根的方式更新状态
     */
    private updateCharacterWithStateChange(
        char: Character,
        change: EntityStateChange,
        chapterNum: number,
        chapterName: string,
    ): Character {
        // AR23：Character.toJSON() 会把 frontmatter / entityStatus 值对象降级成普通对象/字符串，
        // 直接 from() 重建后 repo.save 序列化必抛「frontmatter.toObject is not a function」，
        // 异常被 applySingleChange 吞掉后静默回退直写文件（仓储缓存不失效）。重建时保留值对象，
        // frontmatter 用不可变 merge 生成新实例。
        const charData = char.toJSON();
        const now = new Date().toISOString();
        const changedChapter = chapterName || `第${chapterNum}章`;
        const frontmatter = char.frontmatter.merge({
            '当前状态': change.newStatus,
            // item6-a：ISO 语义统一；章名入 entity_last_changed_chapter
            entity_last_changed_at: now,
            entity_last_changed_chapter: changedChapter,
            entity_last_changed_reason: change.reason,
            entity_status: char.frontmatter.get('entity_status') || 'active',
            entity_created_at: char.frontmatter.get('entity_created_at') || now,
        });

        // 更新属性
        charData.currentStatus = change.newStatus;
        charData.lastChangedAt = now;
        charData.lastChangedReason = change.reason;

        // 使用 from 方法重新创建（Character 提供静态 from）
        const CharacterClass = char.constructor as typeof Character;
        if (typeof CharacterClass.from === 'function') {
            return CharacterClass.from({
                ...charData,
                entityStatus: char.entityStatus,
                frontmatter,
            } as unknown as CharacterProps);
        }
        return char;
    }

    /**
     * 更新 frontmatter 中的单个字段
     */
    private updateFrontmatterField(content: string, fieldName: string, value: string): string {
        // 统一走 shared/frontmatter：空值行与历史重复键都能正确收敛（旧实现会插出重复键）
        return setFrontmatterValue(content, fieldName, value);
    }

    /**
     * 从正文中提取涉及的人物名
     */
    private async extractMentionedNames(bodyContent: string, project: string): Promise<string[]> {
        const repo = this.getCharacterRepo(project);

        // Task 2.1: 优先通过 CharacterRepository 获取人物列表（利用缓存）
        if (repo) {
            this.repoPerfStats.totalAccesses++;
            try {
                const chars = await repo.findAll();
                if (chars.length > 0) {
                    this.repoPerfStats.readHits++;
                    const names: string[] = [];
                    for (const char of chars) {
                        const name = char.name;
                        if (!name) continue;
                        const pattern = new RegExp(`(\\[\\[${name}\\]\\]|\`${name}\`|${this.escapeRegex(name)})`, 'g');
                        if (pattern.test(bodyContent)) {
                            names.push(name);
                        }
                    }
                    return names;
                } else {
                    this.repoPerfStats.readMisses++;
                }
            } catch {
                this.repoPerfStats.readMisses++;
            }
        }

        return this.extractMentionedNamesFallback(bodyContent, project);
    }

    /**
     * Fallback: 原有的文件直接读取方式
     */
    private extractMentionedNamesFallback(bodyContent: string, project: string): string[] {
        // 方案：从人物文件夹获取所有人名，检查是否在正文中出现
        const folderPath = entityDir(project, 'characters');
        const files = this.getVaultMeta().getFiles().filter(f =>
            f.path.startsWith(folderPath) && f instanceof TFile
            // 缺陷 115：出场记录/模板不是实体卡，不能进人名候选
            && !isCharacterDirNonCard(f.name)
        );

        const names: string[] = [];
        for (const f of files) {
            const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
            if (!fm) continue;
            const name = fm['姓名'] || fm['名称'] || fm['name'] || '';
            if (!name) continue;
            // 检查是否在正文中出现（支持 [[姓名]] 和纯文本）
            const pattern = new RegExp(`(\\[\\[${name}\\]\\]|\`${name}\`|${this.escapeRegex(name)})`, 'g');
            if (pattern.test(bodyContent)) {
                names.push(name);
            }
        }
        return names;
    }

    private escapeRegex(str: string): string {
        return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
}


