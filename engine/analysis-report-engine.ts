import { App, TFile } from 'obsidian';
import { splitTableCells } from '@/shared/chapter-table';
import { parseVolumeNumberFromText } from '@/shared/mode-content';
import '@/shared/foreshadow-status';
import { listEntityFiles } from '@/shared/entity-reader';
import { AIEngine } from './ai-engine';
import { ContextManager } from './context-manager';
import { 
    FullAnalysisReport, 
    EntityChange, 
    ForeshadowChange, 
    TimelineEvent, 
    EmotionCurvePoint 
} from '@/shared/types';
import { pjForeshadowDB, pjTimelineBoard, pjTimelineDir } from '@/shared/paths';
import { SettlementJournal } from './settlement/settlement-journal';
import { CharacterConsistencyChecker, ConsistencyCheckResult } from './character-consistency-checker';
import { withWriteLock } from '@/shared/write-lock';
import { VectorEnhancer } from './vector-enhancer';
import { 
    mkdirp 
} from '@/utils/helpers';
import { appendEventToContent, appendForeshadowToContent, moveForeshadowToRevealedInContent } from './ledger/ledger-write';
import { invalidateStoryLedger } from './ledger/ledger-io';
import { loadProjectCharacterInfos, writeConsistencyReport } from './character-consistency-service';
import { ObsidianFileSystem, ObsidianVaultMeta } from '@/shared/file-system-port';
import { setFrontmatterValue } from '@/shared/frontmatter';
import type { FileSystemPort, VaultMetaPort } from '@/shared/file-system-port';
import { createLogger } from '@/shared/logger';
import { resolveTaskModelConfig } from '@/shared/task-model';
import { resolveProviderSourceType } from '@/shared/model-source';
import { parseReport } from './settlement/report-parser';


const log = createLogger('AnalysisReportEngine');

/**
 * apply 路径的 journal 只登记 whole-file 快照，rollback 不会触达 frontmatter 端口；
 * 传 stub 以便未来若加入字段登记时立刻显式失败，而不是静默丢回滚。
 */
const APPLY_JOURNAL_FM_STUB = {
    readField: async () => { throw new Error('apply journal 不支持字段回滚'); },
    restoreField: async () => { throw new Error('apply journal 不支持字段回滚'); },
} as never;
/** 分析子任务（角色状态/时间线提取）送入模型的正文上限；超过部分不再参与检测 */
const ANALYSIS_BODY_SLICE = 12_000;
/**
 * v6.0 智能分析报告引擎
 * 
 * 核心职责：
 * 1. 从正文中提取实体（人物/地点/势力/物品）并检测状态变化
 * 2. 自动识别伏笔埋入与回收，更新伏笔生命周期
 * 3. 提取本章关键事件，追加到时间线
 * 4. 生成情绪曲线分析数据
 */
export class AnalysisReportEngine {
    private app: App;
    private aiEngine: AIEngine;
    private contextManager: ContextManager;
    private characterConsistencyChecker: CharacterConsistencyChecker;
    private fs: FileSystemPort | null = null;
    private vaultMeta: VaultMetaPort | null = null;

    constructor(
        app: App,
        aiEngine: AIEngine,
        contextManager: ContextManager,
        vectorEnhancer?: VectorEnhancer,
        /** 共享的 CharacterConsistencyChecker；若不提供将延迟到首次 check 时抛错。
         *  推荐：由 EngineRegistry 注入共享实例，避免多实例状态不同步。 */
        characterConsistencyChecker?: CharacterConsistencyChecker,
    ) {
        this.app = app;
        this.aiEngine = aiEngine;
        this.contextManager = contextManager;
        // 仅使用注入的共享实例；不再内部 new 以避免多实例状态不同步。
        // vectorEnhancer 参数保留用于向后兼容（旧调用方可能传递），但不再用于创建 CharacterConsistencyChecker。
        void vectorEnhancer;
        this.characterConsistencyChecker = characterConsistencyChecker
            ?? (null as unknown as CharacterConsistencyChecker);
    }

    private getFS(): FileSystemPort {
        if (!this.fs) {
            this.fs = new ObsidianFileSystem(this.app);
        }
        return this.fs;
    }

    private getVaultMeta(): VaultMetaPort {
        if (!this.vaultMeta) {
            this.vaultMeta = new ObsidianVaultMeta(this.app);
        }
        return this.vaultMeta;
    }

    /**
     * 执行完整分析流程
     * @param project - 项目（路径或对象）
     * @param chapterText - 章节文本
     * @param chapterName - 章节名
     * @param chapterNum - 章号
     * @param volume - 卷
     * @param existingReport - 已有报告
      * @returns FullAnalysisReport 实例
     */
    async executeFullAnalysis(
        project: string,
        chapterText: string,
        chapterName: string,
        chapterNum: number,
        volume: string,
        existingReport?: string,
    ): Promise<FullAnalysisReport> {
        const startTime = Date.now();
        const wordCount = chapterText.length;

        // 步骤 9 已经产出分析报告时，优先解析已有指令，避免再用 2 次 AI 重复抽取实体/时间线。
        // 只有“确实含结构化指令”才跳过 AI：旧报告/叙述型报告没有 UPDATE_ 等指令，
        // 直接解析会得到全空实体/时间线，属于静默数据丢失，必须回退 AI 抽取。
        if (existingReport && existingReport.trim()) {
            const instructions = parseReport(existingReport);
            if (this.hasStructuredInstructions(instructions)) {
                const report = this.analyzeFromReport(project, existingReport, chapterName, chapterNum, volume, wordCount, startTime);
                return this.attachConsistency(report, chapterText, project, chapterNum, chapterName, volume);
            }
            log.info('[AnalysisReportEngine] 已有报告不含结构化指令，回退 AI 抽取', { chapterNum });
        }

        log.info(`[AnalysisReportEngine] 开始分析第${chapterNum}章: ${chapterName}`);

        const [
            entityAnalysis,
            foreshadowAnalysis,
            timelineAnalysis,
            emotionAnalysis
        ] = await Promise.all([
            this.analyzeEntities(project, chapterText, chapterNum, chapterName),
            this.analyzeForeshadows(project, chapterText, chapterNum),
            this.analyzeTimeline(chapterText, chapterNum),
            this.analyzeEmotion(chapterText)
        ]);

        const report: FullAnalysisReport = {
            meta: {
                project,
                chapterName,
                chapterNum,
                volume,
                wordCount,
                timestamp: new Date().toISOString(),
                aiModel: 'ai-powered',
                processingTimeMs: Date.now() - startTime
            },
            entities: entityAnalysis,
            foreshadows: foreshadowAnalysis,
            timeline: timelineAnalysis,
            emotionCurve: emotionAnalysis,
            summary: this.generateSummary(entityAnalysis, foreshadowAnalysis, timelineAnalysis, emotionAnalysis),
            majorChanges: this.collectMajorChanges(entityAnalysis, foreshadowAnalysis),
            warnings: [],
            suggestions: []
        };

        log.info(`[AnalysisReportEngine] 分析完成，耗时 ${report.meta.processingTimeMs}ms`);
        return this.attachConsistency(report, chapterText, project, chapterNum, chapterName, volume);
    }

    /**
     * 把人物一致性结果附加到报告并写 `第N章_一致性检查.md`（失败只告警）。
     *
     * @param report - 报告
     * @param chapterText - 正文
     * @param project - 项目
     * @param chapterNum - 章号
     * @param chapterName - 章名
     * @param volume - 卷名
     * @returns 更新后的报告
     */
    private async attachConsistency(
        report: FullAnalysisReport,
        chapterText: string,
        project: string,
        chapterNum: number,
        chapterName: string,
        volume: string,
    ): Promise<FullAnalysisReport> {
        try {
            const infos = loadProjectCharacterInfos(this.app, project);
            if (infos.length === 0) return report;
            const updated = await this.attachCharacterConsistencyToReport(report, chapterText, infos);
            if (updated.characterConsistency) {
                // 卷号解析走唯一真源（D2 收敛），失败时保留原兜底值 1
                const volumeNum = parseVolumeNumberFromText(volume) || 1;
                await writeConsistencyReport(
                    this.getFS(),
                    project,
                    volumeNum,
                    chapterNum,
                    chapterName,
                    updated.characterConsistency as ConsistencyCheckResult,
                );
            }
            return updated;
        } catch (e) {
            log.warn('[AnalysisReportEngine] 人物一致性检查失败，跳过:', e);
            return report;
        }
    }

    /**
     * 运行人设一致性检测
     * @param chapterText 章节正文
     * @param characterInfos 人物信息列表
     * @returns 一致性检测结果
     */
    /**
     * 从步骤 9 的报告文本构建结构化结果（无 AI 调用）。
     *
     * @param project - 项目（路径或对象）
     * @param reportText - 报告文本
     * @param chapterName - 章节名
     * @param chapterNum - 章号
     * @param volume - 卷
     * @param wordCount - 词语数量
     * @param startTime - 起始时间
      * @returns FullAnalysisReport 实例
     */
    analyzeFromReport(
        project: string,
        reportText: string,
        chapterName: string,
        chapterNum: number,
        volume: string,
        wordCount: number,
        startTime: number,
    ): FullAnalysisReport {
        const instr = parseReport(reportText);
        const toEntity = (
            name: string,
            category: 'character' | 'location' | 'faction' | 'item',
            changeType: 'status_updated' | 'created',
            newValue?: string,
        ): EntityChange => ({
            name,
            category,
            changeType,
            newValue: newValue || '',
            isMajor: /死亡|陨落|牺牲|重伤|突破|觉醒|飞升|重生/.test(newValue || ''),
        });
        const characters = [
            ...instr.uc.map(u => toEntity(u.name, 'character', 'status_updated', u.value)),
            ...instr.nc.map(n => toEntity(n.name, 'character', 'created', n.description)),
            ...instr.emotion.map(e => toEntity(e.name, 'character', 'status_updated', e.emotion)),
        ];
        const locations = [
            ...instr.uloc.map(u => toEntity(u.name, 'location', 'status_updated', u.value)),
            ...instr.nl.map(n => toEntity(n.name, 'location', 'created', n.description)),
        ];
        const factions = [
            ...instr.ufa.map(u => toEntity(u.name, 'faction', 'status_updated', u.value)),
            ...instr.nf.map(n => toEntity(n.name, 'faction', 'created', n.description)),
        ];
        const items = [
            ...instr.uitem.map(u => toEntity(u.name, 'item', 'status_updated', u.value)),
            ...instr.ni.map(n => toEntity(n.name, 'item', 'created', n.description)),
        ];
        const planted = instr.nfs.map(n => ({
            name: n.name, changeType: 'planted' as const, plantedChapter: n.chapter, context: n.reveal,
        }));
        // AR77 缺陷 210：伏笔「已回收」判定改为**精确匹配 + 否定排除**。
        //
        // 旧实现 `/已揭示|回收|revealed/i.test(u.value)` 是子串匹配，
        // 实测「尚未回收」「待回收」「未回收」「not revealed」全部判为已回收 ——
        // 用户点「应用变更」后，**未回收的伏笔会被搬进「已揭示」区**（写坏伏笔库）。
        //
        // 修法：
        // 1. 先排除否定语境（未/尚未/待/没/not/un-）
        // 2. 再精确匹配「已揭示」「已回收」这类完成态，或英文 revealed 词首
        const isRecovered = (value: string): boolean => {
            const v = String(value || '').trim();
            if (!v) return false;
            // 否定语境：出现「未/没/尚未/待」或英文 not/un- 前缀即视为未回收
            //（用词边界避免 sun/sunday 这类误伤）
            if (/(?:尚未|未|没|待)/.test(v)) return false;
            if (/\b(?:not|never)\b/i.test(v)) return false;
            if (/\bunrevealed\b/i.test(v)) return false;
            // 完成态：已揭示 / 已回收 / revealed（作为独立词）
            return /已揭示|已回收|\brevealed\b/i.test(v);
        };
        const recovered = instr.uf
            .filter(u => isRecovered(u.value))
            .map(u => ({ name: u.name, changeType: 'recovered' as const, context: u.value }));
        const mentioned = instr.uf
            .filter(u => !isRecovered(u.value))
            .map(u => ({ name: u.name, changeType: 'mentioned' as const, context: u.value }));
        const timeline = instr.nt.map((n, idx) => ({
            chapter: chapterNum,
            order: idx + 1,
            time: n.desc,
            event: n.event,
            involvedEntities: [],
            importance: 'medium' as const,
        }));
        const entitySummary = `人物 ${characters.length} / 地点 ${locations.length} / 势力 ${factions.length} / 物品 ${items.length}`;
        const foreshadowSummary = `新埋 ${planted.length} / 回收 ${recovered.length} / 提及 ${mentioned.length}`;
        return {
            meta: {
                project,
                chapterName,
                chapterNum,
                volume,
                wordCount,
                timestamp: new Date().toISOString(),
                aiModel: 'parsed-step-report',
                processingTimeMs: Date.now() - startTime,
            },
            entities: {
                characters, locations, factions, items,
                summary: entitySummary,
            },
            foreshadows: {
                planted, recovered, mentioned,
                summary: foreshadowSummary,
            },
            timeline: {
                events: timeline,
                summary: `解析到 ${timeline.length} 个时间线事件`,
            },
            emotionCurve: {
                points: [],
                avgIntensity: 0,
                peakIntensity: 0,
                valleyIntensity: 0,
                inflectionPoints: 0,
                summary: '已有分析报告未包含情绪曲线，跳过重复 AI 抽取',
            },
            summary: `${entitySummary}；${foreshadowSummary}；时间线 ${timeline.length} 条（来自步骤 9 报告）`,
            majorChanges: [...characters, ...locations, ...factions, ...items]
                .filter(e => e.isMajor)
                .map(e => `${e.name}：${e.newValue || '状态重大变化'}`),
            warnings: [],
            suggestions: [],
        };
    }

    private hasStructuredInstructions(instructions: ReturnType<typeof parseReport>): boolean {
        return Object.values(instructions).some(value => Array.isArray(value) && value.length > 0);
    }

    /**
     * 检查角色一致性。
     * @param chapterText - 参数值
     * @param characterInfos - 参数值
      * @returns ConsistencyCheckResult 实例
     */
    async checkCharacterConsistency(
        chapterText: string,
        characterInfos: Array<{
            name: string;
            personality?: string;
            appearance?: string;
            abilities?: string;
            background?: string;
        }>
    ): Promise<ConsistencyCheckResult> {
        log.info('[AnalysisReportEngine] 开始执行人设一致性检测');
        const result = await this.characterConsistencyChecker.check(
            chapterText,
            characterInfos
        );
        log.info(`[AnalysisReportEngine] 人设一致性检测完成，得分 ${result.overallScore}`);
        return result;
    }

    /**
     * 将人设一致性检测结果附加到分析报告中
     * @param report 分析报告
     * @param chapterText 章节正文
     * @param characterInfos 人物信息列表
     * @returns 更新后的报告
     */
    async attachCharacterConsistencyToReport(
        report: FullAnalysisReport,
        chapterText: string,
        characterInfos: Array<{
            name: string;
            personality?: string;
            appearance?: string;
            abilities?: string;
            background?: string;
        }>
    ): Promise<FullAnalysisReport> {
        try {
            const consistencyResult = await this.checkCharacterConsistency(chapterText, characterInfos);
            
            report.characterConsistency = consistencyResult;
            
            const totalIssues = Object.values(consistencyResult.characterResults).reduce(
                (sum, r) => sum + r.inconsistencies.length, 0
            );
            
            if (totalIssues > 0) {
                const highIssues = Object.values(consistencyResult.characterResults).reduce(
                    (sum, r) => sum + r.inconsistencies.filter(i => i.severity === 'high').length, 0
                );
                
                if (highIssues > 0) {
                    report.warnings.push(`人设一致性警告：发现 ${highIssues} 处严重不一致，请查看详情`);
                }
                
                report.suggestions.push(`人设一致性得分 ${consistencyResult.overallScore} 分，共 ${totalIssues} 处待确认`);
            }
            
            return report;
        } catch (e) {
            log.warn('[AnalysisReportEngine] 人设一致性检测失败，跳过', e);
            return report;
        }
    }

    /**
     * 将分析报告的变更写入项目文件（需用户确认后调用）
     * @param project - 项目（路径或对象）
     * @param report - 报告
     * @returns 变更摘要 { applied: 已应用的项, pending: 需手动处理的项 }
     */
    async applyReportChanges(project: string, report: FullAnalysisReport): Promise<{ success: boolean; applied: string[]; pending: string[]; details: string }> {
        log.info('[AnalysisReportEngine] 开始应用报告变更...');
        // F-2（2026-11-10 审计）：与结算 run 共用项目锁——结算的 whole-file 回滚是
        // 「盲恢复」，若 apply 在结算 run 窗口内写入，回滚会把 apply 刚提交的行清掉。
        return withWriteLock(`settlement:${project}`, () => this.applyReportChangesUnlocked(project, report));
    }

    private async applyReportChangesUnlocked(project: string, report: FullAnalysisReport): Promise<{ success: boolean; applied: string[]; pending: string[]; details: string }> {
        const applied: string[] = [];
        const pending: string[] = [];

        try {
            // 1. 更新实体状态（自动应用 + 生成待手动处理清单）
            const entityResult = await this.applyEntityChanges(project, report.entities, report.meta.chapterName);
            if (entityResult.applied) applied.push(`实体状态更新（${entityResult.count} 项）`);
            if (entityResult.pending) pending.push(`实体状态手动更新（${entityResult.count} 项）`);

            // 2. 更新伏笔库
            const foreshadowResult = await this.applyForeshadowChanges(project, report.foreshadows, report.meta.chapterNum);
            if (foreshadowResult.applied) applied.push(`伏笔库更新（${foreshadowResult.count} 项）`);
            if (foreshadowResult.pending) pending.push(`伏笔库手动更新（${foreshadowResult.count} 项）`);

            // 3. 更新时间线
            const timelineResult = await this.applyTimelineChanges(project, report.timeline);
            if (timelineResult.applied) applied.push(`时间线更新（${timelineResult.count} 项）`);
            if (timelineResult.pending) pending.push(`时间线手动更新（${timelineResult.count} 项）`);

            const details = this.buildChangeSummary(applied, pending);
            log.info('[AnalysisReportEngine] 变更应用完成:', applied.length, '项已应用,', pending.length, '项待手动处理');
            return { success: true, applied, pending, details };
        } catch (e) {
            log.error('[AnalysisReportEngine] 应用变更失败:', e);
            return { success: false, applied, pending, details: `应用失败: ${e}` };
        }
    }

    private buildChangeSummary(applied: string[], pending: string[]): string {
        const lines: string[] = [];
        if (applied.length > 0) {
            lines.push('### ✅ 已自动应用');
            applied.forEach(a => lines.push(`- ${a}`));
        }
        if (pending.length > 0) {
            lines.push('');
            lines.push('### ⚠️ 需手动应用（暂不支持自动写入）');
            pending.forEach(p => lines.push(`- ${p}`));
            lines.push('');
            lines.push('> 请根据分析报告中的详细建议，手动更新对应文件。');
        }
        return lines.join('\n');
    }

    // ============================================================
    // 实体分析
    // ============================================================

    private async analyzeEntities(
        project: string,
        chapterText: string,
        chapterNum: number,
        chapterName: string
    ): Promise<FullAnalysisReport['entities']> {
        const characters = await this.analyzeCharacterEntities(project, chapterText);
        const locations = this.analyzeLocationEntities(project, chapterText);
        const factions = this.analyzeFactionEntities(project, chapterText);
        const items = this.analyzeItemEntities(project, chapterText);

        const summary = `检测到 ${characters.length} 个人物，${locations.length} 个地点，${factions.length} 个势力，${items.length} 个物品`;

        return { characters, locations, factions, items, summary };
    }

    private async analyzeCharacterEntities(
        project: string,
        chapterText: string
    ): Promise<EntityChange[]> {
        const changes: EntityChange[] = [];
        const charFiles = listEntityFiles(this.app, project, 'characters');

        const charNames: string[] = [];
        const charStates: Record<string, { oldStatus?: string; file: TFile }> = {};

        for (const f of charFiles) {
            const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
            if (!fm) continue;
            const name = fm['姓名'] || fm['名称'] || fm['name'] || '';
            if (!name) continue;
            charNames.push(name);
            charStates[name] = {
                oldStatus: fm['当前状态'] || undefined,
                file: f
            };
        }

        const appearedChars: string[] = [];
        for (const name of charNames) {
            const pattern = new RegExp(`(\\[\\[${name}\\]\\]|${this.escapeRegex(name)})`, 'g');
            if (pattern.test(chapterText)) {
                appearedChars.push(name);
            }
        }

        if (appearedChars.length === 0) return [];

        try {
            const statusChanges = await this.detectCharacterStateChanges(chapterText, appearedChars);
            for (const sc of statusChanges) {
                const oldStatus = charStates[sc.entityName]?.oldStatus;
                const isMajor = this.isMajorStatusChange(sc.newStatus);
                changes.push({
                    name: sc.entityName,
                    category: 'character',
                    changeType: 'status_updated',
                    oldValue: oldStatus,
                    newValue: sc.newStatus,
                    isMajor,
                    context: sc.reason
                });
            }

            const detectedNames = new Set(statusChanges.map(s => s.entityName));
            for (const name of appearedChars) {
                if (!detectedNames.has(name)) {
                    changes.push({
                        name,
                        category: 'character',
                        changeType: 'appeared',
                        isMajor: false
                    });
                }
            }
        } catch (e) {
            log.warn('[AnalysisReportEngine] 角色状态检测失败，降级为出现检测:', e);
            for (const name of appearedChars) {
                changes.push({
                    name,
                    category: 'character',
                    changeType: 'appeared',
                    isMajor: false
                });
            }
        }

        return changes;
    }

    /**
     * 结构化提取（角色状态/时间线）的任务级调用。
     *
     * 旧实现把 'flash' 当模型名传给 API：它不是任何供应商的真实模型，
     * 4xx 不会触发模型回退，结果被 catch 吞掉后返回空数组。
     * 这里统一走 analysis 任务的真实模型，并把输出限制在结构化提取的合理上限。
     */
    private async callAnalysisExtraction(prompt: string, temperature: number) {
        const plugin = this.aiEngine.getPlugin();
        const config = resolveTaskModelConfig(
            plugin.settings,
            'analysis',
            (model, endpoint) => plugin.resolveModelLimits(model, endpoint),
        );
        const provider = (plugin.settings.customProviders || []).find(p =>
            Array.isArray(p.models)
            && p.models.includes(config.model)
            && resolveProviderSourceType({ id: p.id, endpoint: p.endpoint, sourceType: p.sourceType }) === 'local',
        );
        const route = provider
            ? {
                endpoint: provider.endpoint,
                apiKey: plugin.settings.providerKeys?.[provider.id] || 'ollama',
                disableFallback: true,
            }
            : {};
        return this.aiEngine.callAI(
            '',
            prompt,
            config.model,
            temperature,
            Math.min(config.maxOutput, 8192),
            {
                ...route,
                thinkingMode: config.thinkingMode,
                thinkingBudget: config.thinkingBudget,
            },
        );
    }

    private async detectCharacterStateChanges(
        chapterText: string,
        charNames: string[]
    ): Promise<Array<{ entityName: string; newStatus: string; reason: string; confidence: number }>> {
        const prompt = `你是一个小说实体状态变更检测器。

【任务】分析以下正文内容，检测每位角色的状态是否发生变化。
输出 JSON 数组（不要加 \`\`\` 包裹）：
[
  { "entityName": "角色名", "newStatus": "新状态描述", "reason": "变更原因简述", "confidence": 0.9 }
]

【规则】
1. 只有状态确实发生变化时才输出（战斗受伤、情绪重大改变、位置迁移、境界突破等）
2. 无明显变化的不输出
3. 一次最多检测 8 个角色
4. confidence：0.9=非常确定，0.7=比较确定，0.5=可能
5. newStatus 应简洁（≤30字）

【涉及角色】${charNames.join('、')}

【正文内容】（前 12000 字）：
${chapterText.slice(0, ANALYSIS_BODY_SLICE)}

【输出】仅输出 JSON 数组：`;

        try {
            const response = await this.callAnalysisExtraction(prompt, 0.7);
            if (response.error) {
                log.warn(`[AnalysisReportEngine] 角色状态提取失败: ${response.error}`);
                return [];
            }
            const text = (response.content || '').trim();
            const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/) || text.match(/([[{][\s\S]*)/);
            const jsonStr = jsonMatch ? jsonMatch[1] || jsonMatch[0] : text;
            const parsed = JSON.parse(jsonStr) as unknown;
            const changes: Array<Record<string, unknown>> = Array.isArray(parsed)
                ? parsed
                : ((parsed as { changes?: Array<Record<string, unknown>> }).changes || []);
            return changes
                .filter((c) => {
                    const name = c.entityName;
                    return typeof name === 'string' && !!c.newStatus && charNames.includes(name);
                })
                .map((c) => ({
                    entityName: String(c.entityName),
                    newStatus: String(c.newStatus),
                    reason: typeof c.reason === 'string' ? c.reason : '',
                    confidence: typeof c.confidence === 'number' ? c.confidence : 0.8
                }));
        } catch (e) {
            log.warn('[AnalysisReportEngine] AI状态检测失败:', e);
            return [];
        }
    }

    private isMajorStatusChange(status: string): boolean {
        const majorKeywords = ['死亡', '陨落', '牺牲', '重伤', '濒死', '突破', '觉醒', '入魔', '飞升', '重生'];
        return majorKeywords.some(k => status.includes(k));
    }

    private analyzeLocationEntities(project: string, chapterText: string): EntityChange[] {
        const changes: EntityChange[] = [];
        const locFiles = listEntityFiles(this.app, project, 'locations');

        for (const f of locFiles) {
            const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
            if (!fm) continue;
            const name = fm['名称'] || fm['name'] || '';
            if (!name) continue;
            const pattern = new RegExp(`(\\[\\[${name}\\]\\]|${this.escapeRegex(name)})`, 'g');
            if (pattern.test(chapterText)) {
                changes.push({
                    name,
                    category: 'location',
                    changeType: 'appeared',
                    isMajor: false
                });
            }
        }

        return changes;
    }

    private analyzeFactionEntities(project: string, chapterText: string): EntityChange[] {
        const changes: EntityChange[] = [];
        const factionFiles = listEntityFiles(this.app, project, 'factions');

        for (const f of factionFiles) {
            const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
            if (!fm) continue;
            const name = fm['名称'] || fm['name'] || '';
            if (!name) continue;
            const pattern = new RegExp(`(\\[\\[${name}\\]\\]|${this.escapeRegex(name)})`, 'g');
            if (pattern.test(chapterText)) {
                changes.push({
                    name,
                    category: 'faction',
                    changeType: 'appeared',
                    isMajor: false
                });
            }
        }

        return changes;
    }

    private analyzeItemEntities(project: string, chapterText: string): EntityChange[] {
        const changes: EntityChange[] = [];
        const itemFiles = listEntityFiles(this.app, project, 'items');

        for (const f of itemFiles) {
            const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
            if (!fm) continue;
            const name = fm['名称'] || fm['name'] || '';
            if (!name) continue;
            const pattern = new RegExp(`(\\[\\[${name}\\]\\]|${this.escapeRegex(name)})`, 'g');
            if (pattern.test(chapterText)) {
                changes.push({
                    name,
                    category: 'item',
                    changeType: 'appeared',
                    isMajor: false
                });
            }
        }

        return changes;
    }

    private escapeRegex(str: string): string {
        return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    // ============================================================
    // 伏笔分析
    // ============================================================

    private async analyzeForeshadows(
        project: string,
        chapterText: string,
        chapterNum: number
    ): Promise<FullAnalysisReport['foreshadows']> {
        const planted: ForeshadowChange[] = [];
        const recovered: ForeshadowChange[] = [];
        const mentioned: ForeshadowChange[] = [];

        const unrevealedForeshadows = await this.getUnrevealedForeshadows(project);

        for (const fs of unrevealedForeshadows) {
            // 空名称行（表格单元格漏填）会退化成空正则匹配任意文本，跳过
            if (!fs.name) continue;
            const pattern = new RegExp(this.escapeRegex(fs.name), 'g');
            if (pattern.test(chapterText)) {
                const context = this.extractContext(chapterText, fs.name);
                const isRecovered = this.isForeshadowRecovered(chapterText, fs.name);
                if (isRecovered) {
                    recovered.push({
                        id: fs.id,
                        name: fs.name,
                        changeType: 'recovered',
                        plantedChapter: fs.buryChapter,
                        context
                    });
                } else {
                    mentioned.push({
                        id: fs.id,
                        name: fs.name,
                        changeType: 'mentioned',
                        plantedChapter: fs.buryChapter,
                        context
                    });
                }
            }
        }

        const newPlanted = this.detectNewForeshadows(chapterText, chapterNum);
        planted.push(...newPlanted);

        const summary = `本章埋入 ${planted.length} 个伏笔，回收 ${recovered.length} 个，提及 ${mentioned.length} 个`;
        return { planted, recovered, mentioned, summary };
    }

    private async getUnrevealedForeshadows(project: string): Promise<Array<{ id: string; name: string; buryChapter: string; status: string }>> {
        const items: Array<{ id: string; name: string; buryChapter: string; status: string }> = [];
        try {
            const fp = pjForeshadowDB(project);
            const ff = this.getVaultMeta().getAbstractFileByPath(fp);
            if (!(ff instanceof TFile)) return items;

            const content = await this.getFS().read(fp);
            const parsed = this.parseForeshadowTable(content);
            for (const item of parsed) {
                const s = item.status || '';
                if (s.includes('未揭示') || s === '') {
                    items.push({
                        id: item.id,
                        name: item.name,
                        buryChapter: item.buryChapter,
                        status: item.status
                    });
                }
            }
        } catch (e) {
            log.warn('[AnalysisReportEngine] 读取伏笔库失败:', e);
        }
        return items;
    }

    private parseForeshadowTable(content: string): Array<{ id: string; name: string; buryChapter: string; status: string }> {
        const lines = content.split('\n');
        let headerIdx = -1;
        const colMap: Record<string, number> = {};

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line.match(/^\|.*\|$/)) continue;
            const cols = splitTableCells(line);
            if (cols.length < 2) continue;
            const lowerCols = cols.map(c => c.toLowerCase());
            const hasId = lowerCols.some(c => c === '#' || c === '编号' || c === 'id' || c === '序号');
            const hasName = lowerCols.some(c => c.includes('伏笔') || c === '名称' || c === '名字' || c === '内容');
            if (hasId && hasName) {
                headerIdx = i;
                for (let j = 0; j < cols.length; j++) {
                    const col = lowerCols[j];
                    if (col === '#' || col === '编号' || col === 'id' || col === '序号') colMap['id'] = j;
                    else if (col.includes('伏笔') || col === '名称' || col === '名字' || col === '内容') colMap['name'] = j;
                    else if (col.includes('埋设') || col.includes('埋入') || col.includes('出现') || col === '章节') {
                        if (!colMap['buryChapter']) colMap['buryChapter'] = j;
                    }
                    else if (col.includes('状态') || col === 'status') colMap['status'] = j;
                }
                if (!colMap['status']) colMap['status'] = cols.length - 1;
                break;
            }
        }

        if (headerIdx === -1) return [];

        const items: Array<{ id: string; name: string; buryChapter: string; status: string }> = [];
        for (let i = headerIdx + 1; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line.match(/^\|.*\|$/)) continue;
            const cols = splitTableCells(line);
            if (cols.length < 2) continue;
            if (cols[0].includes('---')) continue;

            const status = colMap['status'] !== undefined ? (cols[colMap['status']] || '') : (cols[cols.length - 1] || '');
            items.push({
                id: colMap['id'] !== undefined ? (cols[colMap['id']] || String(items.length + 1)) : String(items.length + 1),
                name: colMap['name'] !== undefined ? (cols[colMap['name']] || '') : (cols[1] || ''),
                buryChapter: colMap['buryChapter'] !== undefined ? (cols[colMap['buryChapter']] || '') : (cols[3] || ''),
                status: status || '未揭示'
            });
        }
        return items;
    }

    private extractContext(text: string, keyword: string): string {
        const idx = text.indexOf(keyword);
        if (idx === -1) return '';
        const start = Math.max(0, idx - 30);
        const end = Math.min(text.length, idx + keyword.length + 30);
        let excerpt = text.slice(start, end).replace(/\n/g, ' ');
        if (start > 0) excerpt = '...' + excerpt;
        if (end < text.length) excerpt = excerpt + '...';
        return excerpt;
    }

    private isForeshadowRecovered(text: string, name: string): boolean {
        // 伏笔名来自用户/AI 可编辑的伏笔库表格，可能含正则元字符：
        // 直接拼接会抛错（未闭合括号中断整条分析），或把 (…) / […] 当分组/字符类，
        // 让「血玉上终于…」这类并不含字面伏笔名的正文被误判为回收。
        // 与 analyzeItemEntities 等同类实现保持一致，先转义再拼接。
        if (!name) return false;
        const escaped = this.escapeRegex(name);
        const recoveryPatterns = [
            `${escaped}.*终于`,
            `${escaped}.*原来`,
            `揭开.*${escaped}`,
            `${escaped}.*真相`,
            `${escaped}.*揭晓`,
            `揭晓.*${escaped}`,
            `${escaped}.*秘密`,
        ];
        for (const p of recoveryPatterns) {
            if (new RegExp(p).test(text)) return true;
        }
        return false;
    }

    private detectNewForeshadows(text: string, chapterNum: number): ForeshadowChange[] {
        const results: ForeshadowChange[] = [];
        const seen = new Set<string>();

        // AR77 缺陷 211：伏笔名不能直接取 `match[0]`。
        //
        // 旧实现 11 条正则直接拿匹配文本当伏笔名，实测产出：
        //   据说 / 传闻 / 总有一天 / 三年后 / 那件事 / 神秘人
        //   「传说中的剑客出现在渡」  ← 把动作也切进去了
        //
        // 这些会被 `appendForeshadowToContent` **无条件写进伏笔库**，
        // 用户点一次「应用变更」就多出 7 条噪声伏笔。
        //
        // 修法：
        // 1. 泛词类（据说/传闻/总有一天/三年后/五年后/那件事/当年的事）**不作为伏笔名**，
        //    它们只能证明「这段可能埋了伏笔」，不能证明「伏笔叫什么」。
        //    这类信号改为「疑似」，name 留空，由用户/AI 补。
        // 2. 「传说中的X」只取 X，且 X 必须是 2-4 字名词（排除动词/虚词结尾）。
        // 3. 神秘人/黑衣人保留（它们是真实指代，不是碎片）。
        const patterns: Array<{ pattern: RegExp; category: string; named: boolean }> = [
            { pattern: /神秘人/g, category: '人物', named: true },
            { pattern: /黑衣人/g, category: '人物', named: true },
            // 「传说中的X」：惰性取 2 字（中文具名名词多为 2 字），
            // 贪婪会把「剑客出」这类「名词+动词首字」切进来
            { pattern: /传说中的([^，。；！？\s]{2,3}?)/g, category: '设定', named: true },
            // 以下只作「疑似伏笔」信号，不产出具名条目
            { pattern: /据说/g, category: '设定', named: false },
            { pattern: /传闻/g, category: '设定', named: false },
            { pattern: /那件事/g, category: '事件', named: false },
            { pattern: /当年的事/g, category: '事件', named: false },
            { pattern: /总有一天/g, category: '事件', named: false },
            { pattern: /三年后/g, category: '事件', named: false },
            { pattern: /五年后/g, category: '事件', named: false },
        ];

        /** 名词性结尾判据：排除动词/虚词/量词结尾的切片 */
        const looksLikeNoun = (s: string): boolean => {
            if (s.length < 2 || s.length > 6) return false;
            if (/[的了着过地得和与在是有很都就又]/.test(s)) return false;
            if (/(出现|站|走|来|去|看|说|道|做|拿|放|开|关)$/.test(s)) return false;
            return true;
        };

        const paragraphs = text.split(/\n{2,}/).map(p => p.trim()).filter(p => p.length > 0);

        for (let i = 0; i < paragraphs.length; i++) {
            const para = paragraphs[i];
            for (const { pattern, named } of patterns) {
                // 泛词信号只记一次「疑似」，不逐段产出
                if (!named) {
                    if (pattern.test(para) && !seen.has('__suspected__')) {
                        seen.add('__suspected__');
                        results.push({
                            name: '',
                            changeType: 'planted',
                            plantedChapter: `第${chapterNum}章`,
                            context: `（疑似伏笔，未具名）${para.slice(0, 80)}`,
                        });
                    }
                    continue;
                }
                let match: RegExpExecArray | null;
                while ((match = pattern.exec(para)) !== null) {
                    // 「传说中的X」取捕获组；其余取整体
                    const content = (match[1] ?? match[0]).trim();
                    if (!looksLikeNoun(content)) continue;
                    if (seen.has(content)) continue;
                    seen.add(content);
                    const context = this.extractContext(para, content);
                    results.push({
                        name: content,
                        changeType: 'planted',
                        plantedChapter: `第${chapterNum}章`,
                        context
                    });
                }
            }
        }

        return results.slice(0, 10);
    }

    // ============================================================
    // 时间线分析
    // ============================================================

    private async analyzeTimeline(
        chapterText: string,
        chapterNum: number
    ): Promise<FullAnalysisReport['timeline']> {
        try {
            const events = await this.extractTimelineEvents(chapterText, chapterNum);
            const summary = `提取到 ${events.length} 个关键事件`;
            return { events, summary };
        } catch (e) {
            log.warn('[AnalysisReportEngine] 时间线提取失败:', e);
            return { events: [], summary: '时间线提取失败' };
        }
    }

    private async extractTimelineEvents(
        chapterText: string,
        chapterNum: number
    ): Promise<TimelineEvent[]> {
        const prompt = `你是一个小说关键事件提取器。

【任务】从以下正文中提取本章的关键事件，生成时间线。
输出 JSON 数组（不要加 \`\`\` 包裹）：
[
  {
    "order": 1,
    "event": "事件描述（20字以内）",
    "time": "时间标记（如：黄昏/三日后/子时，没有则留空）",
    "location": "地点（没有则留空）",
    "involvedEntities": ["角色A", "角色B"],
    "importance": "high|medium|low"
  }
]

【规则】
1. 只提取本章中实际发生的重要事件
2. 按时间顺序排列
3. 每章提取 3-8 个关键事件
4. importance: high=主线重大事件, medium=重要支线, low=次要事件
5. event 描述简洁，不超过20字

【正文内容】（前 12000 字）：
${chapterText.slice(0, ANALYSIS_BODY_SLICE)}

【输出】仅输出 JSON 数组：`;

        try {
            const response = await this.callAnalysisExtraction(prompt, 0.6);
            if (response.error) {
                log.warn(`[AnalysisReportEngine] 时间线提取失败: ${response.error}`);
                return this.extractTimelineByRule(chapterText, chapterNum);
            }
            const text = (response.content || '').trim();
            const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/) || text.match(/([[{][\s\S]*)/);
            const jsonStr = jsonMatch ? jsonMatch[1] || jsonMatch[0] : text;
            const parsed = JSON.parse(jsonStr) as unknown;
            const events: Array<Record<string, unknown>> = Array.isArray(parsed)
                ? parsed
                : ((parsed as { events?: Array<Record<string, unknown>> }).events || []);

            return events
                .filter((e) => !!e.event)
                .map((e, idx) => ({
                    chapter: chapterNum,
                    order: typeof e.order === 'number' ? e.order : idx + 1,
                    event: String(e.event),
                    time: typeof e.time === 'string' ? e.time : undefined,
                    location: typeof e.location === 'string' ? e.location : undefined,
                    involvedEntities: Array.isArray(e.involvedEntities)
                        ? e.involvedEntities.filter((item): item is string => typeof item === 'string')
                        : [],
                    importance: this.normalizeImportance(
                        typeof e.importance === 'string' ? e.importance : ''
                    )
                }));
        } catch (e) {
            log.warn('[AnalysisReportEngine] AI时间线提取失败:', e);
            return this.extractTimelineByRule(chapterText, chapterNum);
        }
    }

    private normalizeImportance(imp: string): 'low' | 'medium' | 'high' {
        if (!imp) return 'medium';
        const lower = imp.toLowerCase();
        if (lower.includes('high') || lower.includes('高') || lower.includes('重大')) return 'high';
        if (lower.includes('low') || lower.includes('低') || lower.includes('次要')) return 'low';
        return 'medium';
    }

    private extractTimelineByRule(chapterText: string, chapterNum: number): TimelineEvent[] {
        const events: TimelineEvent[] = [];
        const timeMarkers = [
            /次日/g, /翌日/g, /三日后/g, /五日后/g, /十日后/g,
            /子时/g, /丑时/g, /寅时/g, /卯时/g, /辰时/g, /巳时/g,
            /午时/g, /未时/g, /申时/g, /酉时/g, /戌时/g, /亥时/g,
            /清晨/g, /早晨/g, /上午/g, /中午/g, /下午/g, /黄昏/g, /傍晚/g, /深夜/g, /夜里/g,
        ];

        const sentences = chapterText.split(/[。！？]/).filter(s => s.trim().length > 10);
        let order = 1;

        for (const sentence of sentences) {
            const trimmed = sentence.trim();
            if (trimmed.length < 15 || trimmed.length > 60) continue;

            // 时间词只作辅助定位（写入 event.time），不参与「是否成事件」判定
            let timeMark = '';
            for (const tm of timeMarkers) {
                const match = trimmed.match(tm);
                if (match) {
                    timeMark = match[0];
                    break;
                }
            }

            // AR77 缺陷 212：时间词单独出现不足以构成「事件」。
            //
            // 旧实现 `if (actionKeywords.test(trimmed) || hasTime)` —— 任一命中就写，
            // 实测 4 句普通叙述全部变成时间线事件（其中 3 条 importance=medium 会落盘）：
            //   黄昏时分，他推开那扇沉重的木门，发现桌上静静地躺着一封没有署名的信。
            //   清晨的时候，他走进厨房给自己煮了一壶滚烫的浓茶，然后坐了下来。
            //   傍晚，她终于到达了那个位于山谷深处的小镇，街上几乎没有人。
            //
            // 修法：
            // 1. **必须有动作词**（时间词只是辅助定位，不能单独成立）；
            // 2. 动作词去掉「发现」（环境观察不是事件）；
            // 3. 兜底产出统一标 `low`，不冒充 medium（medium 只能由 AI 提取给出）。
            const actionKeywords = /(闯入|到达|击败|杀死|救出|逃离|相遇|告别|突破|觉醒|进入|离开|交手|出手|斩杀|救下|击杀)/;
            if (actionKeywords.test(trimmed)) {
                const importance = 'low' as const;
                events.push({
                    chapter: chapterNum,
                    order: order++,
                    event: trimmed.slice(0, 30),
                    time: timeMark || undefined,
                    involvedEntities: [],
                    importance
                });
                if (events.length >= 5) break;
            }
        }

        return events;
    }

    // ============================================================
    // 情绪曲线分析
    // ============================================================

    private async analyzeEmotion(chapterText: string): Promise<FullAnalysisReport['emotionCurve']> {
        if (!chapterText || chapterText.length < 200) {
            return {
                points: [],
                avgIntensity: 50,
                peakIntensity: 50,
                valleyIntensity: 50,
                inflectionPoints: 0,
                summary: '文本过短，无法分析'
            };
        }

        const segments = this.segmentEmotionText(chapterText, 600);
        const points: EmotionCurvePoint[] = [];
        let pos = 0;

        for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            try {
                const result = await this.analyzeEmotionSegment(seg, i, pos);
                points.push(result);
            } catch (e) {
                log.warn(`[AnalysisReportEngine] 情绪片段 ${i} 分析失败:`, e);
                points.push({
                    segment: i,
                    startIndex: pos,
                    endIndex: pos + seg.length,
                    intensity: 50,
                    valence: 'neutral',
                    dominantEmotion: '平静',
                    isInflection: false
                });
            }
            pos += seg.length;
        }

        const intensities = points.map(p => p.intensity);
        const avgIntensity = intensities.length > 0
            ? Math.round(intensities.reduce((a, b) => a + b, 0) / intensities.length)
            : 50;
        const peakIntensity = intensities.length > 0 ? Math.max(...intensities) : 50;
        const valleyIntensity = intensities.length > 0 ? Math.min(...intensities) : 50;
        const inflectionPoints = this.countInflectionPoints(points);

        let summary = '';
        if (avgIntensity >= 70) summary = '情绪强度较高，高潮章节';
        else if (avgIntensity >= 40) summary = '情绪强度适中，叙事平稳';
        else summary = '情绪强度较低，铺垫章节';

        return { points, avgIntensity, peakIntensity, valleyIntensity, inflectionPoints, summary };
    }

    private segmentEmotionText(text: string, targetLength: number): string[] {
        const segments: string[] = [];
        let start = 0;

        while (start < text.length) {
            let end = Math.min(start + targetLength, text.length);
            if (end < text.length) {
                const lastPeriod = text.lastIndexOf('。', end);
                const lastExclaim = text.lastIndexOf('！', end);
                const lastQuestion = text.lastIndexOf('？', end);
                const breakPoint = Math.max(lastPeriod, lastExclaim, lastQuestion);
                if (breakPoint > start + targetLength / 2) {
                    end = breakPoint + 1;
                }
            }
            segments.push(text.slice(start, end));
            start = end;
        }

        return segments;
    }

    private async analyzeEmotionSegment(
        text: string,
        index: number,
        startPos: number
    ): Promise<EmotionCurvePoint> {
        const baseTension = this.estimateBaseTension(text);

        let intensity = baseTension;
        let valence: 'positive' | 'neutral' | 'negative' = 'neutral';
        let dominantEmotion = '平静';

        // AR77 缺陷 200：情绪判定改为**计数比较**，不再「有即定」。
        //
        // 旧实现用 `.test()` 只判有无 + `if/else if` 固定优先级，于是：
        //
        //   「她死在他怀里，他痛苦得无法呼吸，绝望淹没了他，
        //     但他心里还留着一丝希望。」
        //   → positive / 喜悦        ← 一个「希望」压过整段死亡与绝望
        //
        // 现在：三个词表各自计数，取命中数最多者；平票时按
        // negative > tension > positive 排（悲剧基调优先，避免被单字翻盘）。
        const countMatches = (re: RegExp): number => (text.match(new RegExp(re.source, 'g')) || []).length;

        const positiveCount = countMatches(/(喜悦|开心|高兴|幸福|温暖|希望|振奋|激动|欣喜|释然)/);
        const negativeCount = countMatches(/(悲伤|痛苦|绝望|恐惧|愤怒|仇恨|难过|委屈|焦虑)/);
        const tensionCount = countMatches(/(紧张|惊险|危机|危险|战斗|厮杀|追杀|逃亡|对峙)/);

        if (negativeCount > 0 || tensionCount > 0 || positiveCount > 0) {
            if (negativeCount >= tensionCount && negativeCount >= positiveCount) {
                valence = 'negative';
                dominantEmotion = '悲伤';
                intensity = Math.min(100, intensity + 15);
            } else if (tensionCount >= positiveCount) {
                valence = 'negative';
                dominantEmotion = '紧张';
                intensity = Math.min(100, intensity + 25);
            } else {
                valence = 'positive';
                dominantEmotion = '喜悦';
                intensity = Math.min(100, intensity + 20);
            }
        }

        // 张力信号已在上面参与计数比较；这里只保留「无情绪词但有张力」的补位，
        // 避免重复加 25（AR77 缺陷 200 顺带修正）
        if (tensionCount > 0 && valence === 'neutral') {
            valence = 'negative';
            dominantEmotion = '紧张';
            intensity = Math.min(100, intensity + 25);
        }

        return {
            segment: index,
            startIndex: startPos,
            endIndex: startPos + text.length,
            intensity,
            valence,
            dominantEmotion,
            isInflection: false
        };
    }

    private estimateBaseTension(text: string): number {
        const tensionKeywords = /[危险死亡威胁紧张恐惧惊恐愤怒仇恨杀战斗打冲]/g;
        const matches = text.match(tensionKeywords);
        const matchCount = matches ? matches.length : 0;
        const density = (matchCount / Math.max(text.length, 1)) * 100;
        return Math.min(100, 30 + density * 50);
    }

    private countInflectionPoints(points: EmotionCurvePoint[]): number {
        if (points.length < 3) return 0;
        let count = 0;
        for (let i = 1; i < points.length - 1; i++) {
            const prev = points[i - 1].intensity;
            const curr = points[i].intensity;
            const next = points[i + 1].intensity;
            if ((curr > prev && curr > next) || (curr < prev && curr < next)) {
                points[i].isInflection = true;
                count++;
            }
        }
        return count;
    }

    private generateSummary(
        entities: FullAnalysisReport['entities'],
        foreshadows: FullAnalysisReport['foreshadows'],
        timeline: FullAnalysisReport['timeline'],
        emotion: FullAnalysisReport['emotionCurve']
    ): string {
        const totalEntities = entities.characters.length + entities.locations.length;
        return `本章共检测到 ${totalEntities} 个实体，${foreshadows.recovered.length} 个伏笔回收，${timeline.events.length} 个关键事件，平均情绪强度 ${emotion.avgIntensity}%。`;
    }

    private collectMajorChanges(
        entities: FullAnalysisReport['entities'],
        foreshadows: FullAnalysisReport['foreshadows']
    ): string[] {
        const changes: string[] = [];
        entities.characters.filter(c => c.isMajor).forEach(c => {
            changes.push(`⚠️ 人物重大变更: ${c.name} ${c.oldValue ? c.oldValue + ' → ' : ''}${c.newValue}`);
        });
        foreshadows.recovered.forEach(f => {
            changes.push(`🔮 伏笔回收: ${f.name}`);
        });
        return changes;
    }

    private async applyEntityChanges(project: string, entities: FullAnalysisReport['entities'], chapterName: string): Promise<{ applied: boolean; pending: boolean; count: number }> {
        const count = (entities?.characters?.length || 0) + (entities?.factions?.length || 0) + (entities?.locations?.length || 0) + (entities?.items?.length || 0);
        if (count === 0) return { applied: false, pending: false, count: 0 };

        let appliedCount = 0;

        try {
            const statusChanges = entities.characters.filter(c => c.changeType === 'status_updated' && c.newValue);
            for (const change of statusChanges) {
                const success = await this.applySingleCharacterStatusChange(project, change, chapterName);
                if (success) appliedCount++;
            }

            log.info('[AnalysisReportEngine] 实体状态更新完成:', appliedCount, '/', statusChanges.length, '项');
            return {
                applied: appliedCount > 0,
                pending: appliedCount < statusChanges.length,
                count: statusChanges.length
            };
        } catch (e) {
            log.error('[AnalysisReportEngine] 实体状态更新失败:', e);
            return { applied: false, pending: true, count };
        }
    }

    private async applySingleCharacterStatusChange(project: string, change: EntityChange, chapterName: string): Promise<boolean> {
        try {
            const files = listEntityFiles(this.app, project, 'characters');

            let targetFile: TFile | null = null;
            for (const f of files) {
                const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
                if (!fm) continue;
                const name = fm['姓名'] || fm['名称'] || fm['name'] || '';
                if (name === change.name) {
                    targetFile = f;
                    break;
                }
            }

            if (!targetFile) return false;

            const filePath = targetFile.path;
            // P1-3 遗留：人物卡「读 fm → 改 fm → 写盘」整段进锁，
            // 否则与结算/协同保存并发时会用旧内容覆盖对方的字段更新。
            await withWriteLock(filePath, async () => {
                let content = await this.getFS().read(filePath);
                const now = new Date().toISOString();

                content = this.updateFrontmatterField(content, '当前状态', change.newValue || '');
                // item6-a（2026-11-10 审计）：entity_last_changed_at 统一 ISO 语义，章名入 chapter 字段
                content = this.updateFrontmatterField(content, 'entity_last_changed_at', now);
                content = this.updateFrontmatterField(content, 'entity_last_changed_chapter', chapterName);
                content = this.updateFrontmatterField(content, 'entity_last_changed_reason', change.context || '');
                if (!content.match(/^entity_status:/m)) {
                    content = this.updateFrontmatterField(content, 'entity_status', 'active');
                }
                if (!content.match(/^entity_created_at:/m)) {
                    content = this.updateFrontmatterField(content, 'entity_created_at', now);
                }

                await this.getFS().write(filePath, content);
            });
            return true;
        } catch (e) {
            log.warn('[AnalysisReportEngine] 人物状态更新失败:', change.name, e);
            return false;
        }
    }

    private updateFrontmatterField(content: string, fieldName: string, value: string): string {
        // 统一走 shared/frontmatter：空值行与历史重复键都能正确收敛（旧实现会插出重复键）
        return setFrontmatterValue(content, fieldName, value);
    }

    private async applyForeshadowChanges(
        project: string,
        foreshadows: FullAnalysisReport['foreshadows'],
        chapterNum: number
    ): Promise<{ applied: boolean; pending: boolean; count: number }> {
        const count = (foreshadows?.planted?.length || 0) + (foreshadows?.recovered?.length || 0);
        if (count === 0) return { applied: false, pending: false, count: 0 };

        let appliedCount = 0;
        const journal = new SettlementJournal();

        try {
            const fp = pjForeshadowDB(project);
            const ff = this.getVaultMeta().getAbstractFileByPath(fp);
            if (!(ff instanceof TFile)) {
                return { applied: false, pending: true, count };
            }

            // P1-1（v4.27）：伏笔库读-改-写整段进锁，防止与结算/协同互相覆盖
            // F-2（2026-11-10 审计）：写前登记 whole-file 快照，失败按 journal 回滚
            let appliedCount2 = 0;
            await withWriteLock(fp, async () => {
                const before = await this.getFS().read(fp);
                let content = before;
                let changed = false;

                const chapterName = `第${chapterNum}章`;

                if (foreshadows.recovered && foreshadows.recovered.length > 0) {
                    for (const f of foreshadows.recovered) {
                        const result = moveForeshadowToRevealedInContent(content, f.name, chapterName);
                        if (result.changed) {
                            content = result.content;
                            changed = true;
                            appliedCount2++;
                        }
                    }
                }

                if (foreshadows.planted && foreshadows.planted.length > 0) {
                    for (const f of foreshadows.planted) {
                        // AR77 缺陷 211：name 为空的「疑似伏笔」不写入伏笔库
                        //（泛词信号只用于报告提示，不能凭空造出无名伏笔行）
                        if (!f.name || !f.name.trim()) continue;
                        const result = appendForeshadowToContent(content, {
                            name: f.name,
                            buryChapter: chapterName,
                            plannedReveal: '待定',
                        });
                        if (result.changed) {
                            content = result.content;
                            changed = true;
                            appliedCount2++;
                        }
                    }
                }

                if (changed) {
                    journal.recordWholeFile(fp, before);
                    await this.getFS().write(fp, content);
                    log.info('[AnalysisReportEngine] 伏笔库更新完成:', appliedCount2, '项');
                }
            });
            appliedCount += appliedCount2;
            invalidateStoryLedger(project);

            return {
                applied: appliedCount > 0,
                pending: appliedCount < count,
                count
            };
        } catch (e) {
            log.error('[AnalysisReportEngine] 伏笔库更新失败:', e);
            try {
                const rollback = await journal.rollback(this.getFS(), APPLY_JOURNAL_FM_STUB);
                if (rollback.reverted > 0) {
                    log.warn('[AnalysisReportEngine] 伏笔库 apply 失败并回滚:', e, `恢复 ${rollback.reverted} 项`);
                    invalidateStoryLedger(project);
                }
            } catch (rollbackError) {
                log.error('[AnalysisReportEngine] 伏笔库 apply 回滚失败:', rollbackError);
            }
            return { applied: false, pending: true, count };
        }
    }

    private async applyTimelineChanges(project: string, timeline: FullAnalysisReport['timeline']): Promise<{ applied: boolean; pending: boolean; count: number }> {
        const count = timeline?.events?.length || 0;
        if (count === 0) return { applied: false, pending: false, count: 0 };

        let appliedCount = 0;
        const journal = new SettlementJournal();
        const fp = pjTimelineBoard(project);
        const createdFile = !(this.getVaultMeta().getAbstractFileByPath(fp) instanceof TFile);

        try {
            // 时间线看板被结算/分析报告/关联索引三方读改写，必须整段加锁并在锁内重读，
            // 否则并发时后写方拿旧内容覆盖，丢行。
            // F-2（2026-11-10 审计）：写前登记 whole-file 快照（新建文件走 delete 回滚），
            // 失败按 journal 回滚，不再让 apply 的半成品残留。
            appliedCount = await withWriteLock(fp, async () => {
                let applied = 0;
                const ff = this.getVaultMeta().getAbstractFileByPath(fp);
                const before = ff instanceof TFile ? await this.getFS().read(fp) : '';
                let content = before;
                if (!(ff instanceof TFile)) {
                    await mkdirp(this.app, pjTimelineDir(project), this.getFS());
                }

                const highImportanceEvents = timeline.events.filter(e => e.importance === 'high' || e.importance === 'medium');
                for (const event of highImportanceEvents) {
                    const result = appendEventToContent(content, {
                        name: event.event,
                        time: event.time || '',
                        chapterKey: `第${event.chapter}章`,
                        impact: '',
                        location: event.location || '',
                        involved: event.involvedEntities || [],
                        type: event.importance === 'high' ? '主线' : '支线',
                        importance: event.importance,
                        source: 'analysis',
                    });
                    if (result.changed) {
                        content = result.content;
                        applied++;
                    }
                }

                if (applied > 0) {
                    if (!createdFile) journal.recordWholeFile(fp, before);
                    await this.getFS().write(fp, content);
                    invalidateStoryLedger(project);
                    log.info('[AnalysisReportEngine] 时间线更新完成:', applied, '项');
                }
                return applied;
            });

            return {
                applied: appliedCount > 0,
                pending: appliedCount < count,
                count
            };
        } catch (e) {
            log.error('[AnalysisReportEngine] 时间线更新失败:', e);
            try {
                const rollback = createdFile
                    ? await this.getFS().delete(fp).then(() => ({ reverted: 1, failed: 0, failures: [] as string[] }))
                    : await journal.rollback(this.getFS(), APPLY_JOURNAL_FM_STUB);
                if (rollback.reverted > 0) {
                    log.warn('[AnalysisReportEngine] 时间线 apply 失败并回滚:', e, `恢复 ${rollback.reverted} 项`);
                    invalidateStoryLedger(project);
                }
            // silent-ok: 时间线回滚失败只影响本次分析结果，原始分析文件未被修改
            } catch (rollbackError) {
                log.error('[AnalysisReportEngine] 时间线 apply 回滚失败:', rollbackError);
            }
            return { applied: false, pending: true, count };
        }
    }
}
