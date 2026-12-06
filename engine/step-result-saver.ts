/**
 * step-result-saver.ts — 步骤结果持久化
 *
 * 职责：步骤结果的磁盘读写、正文 frontmatter 维护、实体名称提取。
 *
 * 从 step-runner.ts 拆分而来。
 *
 * 平台解耦：
 * - 优先使用 FileSystemPort 接口（可通过构造函数注入）
 * - 如未提供 fs，回退到使用 app.vault（Obsidian 平台耦合保留在此类内部）
 * - 内部逻辑保持不变，只是对文件系统访问进行抽象
 */

import { App, TFile } from 'obsidian';
import { getChapterFileName, CHAPTER_FILE_TYPES, findChapterFile } from './chapter-utils';
import { BodyWriter, isPlaceholderBody } from './body-writer';
import { splitProtocolLines, validateProtocolLines, renderProtocolChecklist } from '@/shared/protocol-lines';
import {
    parseDistillLines,
    splitDistillLines,
    validateDistillLines,
    renderDistillChecklist,
    type DistillParseResult,
    type DistillValidationResult,
} from '@/shared/distill-contract';
import { buildDistillRecord, buildProtocolRecord, serializeDistillRecord } from '@/shared/distill-records';
import {
    parseStructuredDate,
    validateTimelineChain,
    renderTimelineChainSummary,
    type ChapterTimeSpan,
    type TimelineChainIssue,
} from '@/shared/timeline-chain';
import {
    extractTimelineSpan,
    extractTimelineSpanFromProtocol,
    parseTimelineLedger,
    protocolToSpans,
    serializeTimelineLedger,
    upsertTimelineEntry,
    validateTimelineLedger,
    type TimelineLedgerEntry,
} from '@/shared/timeline-ledger';
import {
    parseDistillProtocol,
    renderDistillProtocolChecklist,
    type DistillProtocolResult,
} from '@/shared/distill-protocol';
import {
    pjBodyFile,
    pjBodyDir,
    pjChapterDigestDir,
    pjTimelineLedgerFile,
    distillChecklistPathForBody,
    distillRecordPathForBody,
    distillStatePathForBody,
} from '@/shared/paths';
import { serializeDistillState, type DistillState } from '@/shared/distill-state';
import { withWriteLock } from '@/shared/write-lock';
import { parseChapterNumberFromName, parseVolumeNumberFromText } from '@/shared/mode-content';
import { entityDir } from '@/shared/entity-reader';
import { entityNameKeyForDir, readEntityName } from '@/shared/entity-persistence';
import { findBodyFileByChapterNum } from './chapter-utils';
import { listFolderFiles } from '@/shared/vault-tree';
import { FileSystemPort, FrontmatterPort, VaultMetaPort, ObsidianFileSystem, ObsidianFrontmatter, ObsidianVaultMeta, writeVaultText } from '@/shared/file-system-port';
import './step-runner-callbacks';
import { validateStepResult } from './step-validator';
import { bodyMinWordsForWrite } from '@/shared/thresholds';
import { createLogger } from '@/shared/logger';
import { projectIdFromPath } from '@/shared/paths';
import { STEP_KEYS } from '@/shared/step-keys';
import { syncOutlineSceneVisitsForContent } from './scene-visit-sync';


const log = createLogger('StepResultSaver');

/** 步骤 → 标签（幂等追加，不覆盖既有标签） */
const STEP_TAGS: Record<string, string> = {
    infoPlan: '信息规划',
    outline: '大纲摘要',
    analysisReport: '分析报告',
    continuityCheck: '审查报告',
    selfCheck: '自检报告',
    fix: '修正记录',
    finalFix: '最终修正',
    plotDistill: '情节蒸馏',
    qualityControl: '质量控制',
};

/** 需要写「章」属性的步骤 */
const STEP_CHAPTER_KEYS = new Set(['infoPlan', 'outline', 'selfCheck', 'fix', 'finalFix', 'plotDistill', STEP_KEYS.QUALITY_CONTROL]);
/**
 * 实体名称列表结构定义。
 */
export interface EntityNames {
    chars: string[];
    factions: string[];
    locs: string[];
    items: string[];
}

/**
 * StepResultSaverDeps 类型定义。
 */
export interface StepResultSaverDeps {
    getPlugin?: () => {
        settings?: {
            defaultModel?: string;
            defaultWordCount?: number;
            naturalParagraphMode?: boolean;
            /** 结构化变更行开关（默认关）；关闭时不解析协议行，避免误摘正文。 */
            structuredChangeLines?: boolean;
            /** 蒸馏回流模式；off 不介入，parse 只解析，inject 另由模板注入指令，auto 后置另调一次蒸馏，writeback 再自动回写权威数据。 */
            distillBackflowMode?: 'off' | 'parse' | 'inject' | 'auto' | 'writeback';
            /** 正文写入确认：off/overwrite/always（与续写规划同口径） */
            bodyConfirmMode?: 'off' | 'overwrite' | 'always';
            /** 自由写作模式：不强制目标字数（2026-12-03） */
            bodyFreeWriteMode?: boolean;
        };
    };
    showNotice?: (msg: string, duration?: number) => void;
    /**
     * 运行时覆盖正文确认模式（缺陷 112）。
     *
     * 「一键完成本章」是用户已经明确表达的批量执行意图：若 `bodyConfirmMode` 设为
     * `always`，每章正文都会进 `.pending/` 等人工采用，一键流程必被打断
     * （实测第 2 章 8,517 字生成后卡在待确认区，后续质控/分析/结算全不执行）。
     * 编排器运行期间把它临时置为 `overwrite`（只保护已有实稿、跳过占位骨架），
     * 运行结束恢复用户设置——既尊重用户的选择，又让一键完成真正无人值守。
     *
     * 返回 null 表示不覆盖，按用户设置走。
     */
    getBodyConfirmModeOverride?: () => 'off' | 'overwrite' | 'always' | null;
}

/** 步骤落盘元数据：让文件能回答「哪个模型生成的、是否截断、用了多少 token」。 */
export interface StepSaveMeta {
    model?: string;
    /** DSH-20261114-08②：跨模型回退后实际落笔模型（写入 frontmatter step_actual_model） */
    actualModel?: string;
    providerId?: string;
    finishReason?: string;
    truncated?: boolean;
    usage?: { prompt: number; completion: number; total: number };
    maxTokens?: number;
    /** v4.23 归因：模板/规则/人味版本与实验分组（写入步骤 frontmatter） */
    templateId?: string;
    templateVersion?: string;
    templateHash?: string;
    rulesVersion?: string;
    rulesHash?: string;
    voiceMode?: string;
    experimentGroup?: string;
    /** G2 可追溯：本步骤实际注入的知识库片段 */
    ragSources?: Array<{ book: string; dimension: string; score: number; excerpt: string }>;
    /** 上下文预算恢复报告（压缩/补检/token） */
    contextBudget?: string;
}

/**
 * StepResultSaver 构造函数选项
 * 支持两种模式：
 * 1. 传统模式：传入 app，直接使用 app.vault
 * 2. 解耦模式：传入 fs（FileSystemPort），使用抽象接口
 */
export interface StepResultSaverOptions {
    /** Obsidian App 实例（传统模式） */
    app?: App;
    /** 文件系统抽象接口（解耦模式，优先使用） */
    fs?: FileSystemPort;
    /** Frontmatter 处理接口（解耦模式） */
    frontmatter?: FrontmatterPort;
    /** 依赖项回调 */
    deps?: StepResultSaverDeps;
}

/**
 * StepResultSaver 类。
 */
export class StepResultSaver {
    private app: App | undefined;
    private fs: FileSystemPort | null = null;
    private frontmatter: FrontmatterPort | null = null;
    private vaultMeta: VaultMetaPort | null = null;
    private deps: StepResultSaverDeps;
    /** 最近一次正文落盘路径（流水线后置蒸馏据此定位侧车；非正文步骤不更新） */
    private lastBodyPath: string | null = null;
    /** 最近一次正文进入待确认区时的路径（正文未改动） */
    private lastPendingBodyPath: string | null = null;

    constructor(options: StepResultSaverOptions) {
        this.app = options.app;
        this.fs = options.fs || null;
        this.frontmatter = options.frontmatter || null;
        this.deps = options.deps || {};
    }

    /** 获取 FileSystemPort 实例（懒加载） */
    private getFS(): FileSystemPort {
        if (!this.fs) {
            if (!this.app) {
                throw new Error('[StepResultSaver] 未提供 app 或 fs，无法进行文件操作');
            }
            this.fs = new ObsidianFileSystem(this.app);
        }
        return this.fs;
    }

    /** 获取 VaultMetaPort 实例（懒加载） */
    private getVaultMeta(): VaultMetaPort {
        if (!this.vaultMeta) {
            // 解耦模式下 MockFileSystem 同时实现 VaultMetaPort；直接复用，避免测试/无 app 场景抛错
            if (this.fs && 'getFiles' in this.fs && 'getAbstractFileByPath' in this.fs) {
                this.vaultMeta = this.fs as unknown as VaultMetaPort;
            } else if (this.app) {
                this.vaultMeta = new ObsidianVaultMeta(this.app);
            } else {
                throw new Error('[StepResultSaver] 未提供 app 或 vaultMeta，无法进行 vault 元数据操作');
            }
        }
        return this.vaultMeta;
    }

    /** 获取 FrontmatterPort 实例（懒加载） */
    private getFrontmatter(): FrontmatterPort {
        if (!this.frontmatter) {
            if (!this.app) {
                throw new Error('[StepResultSaver] 未提供 app 或 frontmatter，无法进行 frontmatter 操作');
            }
            this.frontmatter = new ObsidianFrontmatter(this.app);
        }
        return this.frontmatter;
    }

    /**
     * 保存步骤结果到磁盘文件
     * @param stepKey - 步骤键
     * @param content - 内容
     * @param chapDir - 章节目录
     * @param chapterName - 章节名
     * @param volume - 卷
     * @param meta - 元数据
     * @returns 是否成功
     */
    async saveStepResult(
        stepKey: string,
        content: string,
        chapDir: string,
        chapterName: string,
        volume: string,
        meta?: StepSaveMeta,
    ): Promise<boolean> {
        if (!chapDir) {
            log.warn('[StepResultSaver] saveStepResult: chapDir 为空，跳过保存 stepKey=', stepKey);
            return false;
        }

        const plugin = this.deps.getPlugin?.();

        // v4.0: 从 chapDir 反推 project/volN/chapN，正文走 pjBodyFile
        const v4Match = chapDir.match(/^(.+?)\/03-大纲与章节\/步骤结果\/第(\d+)卷\/第(\d+)章$/);
        const v4Project = v4Match ? v4Match[1] : '';
        const v4VolN = v4Match ? parseInt(v4Match[2], 10) : 0;
        const v4ChapN = v4Match ? parseInt(v4Match[3], 10) : 0;
        // v4.25：正文目标优先用「已存在的章文件」（第N章_章名_正文.md 可能带章名）。
        // 旧实现固定写 pjBodyFile 的无章名路径，会把新稿写进另一个文件、原章还是骨架
        //（实测：同一章出现 第1章_正文.md 与 第1章_九脉逆行_正文.md 两个文件）。
        const existingBodyFile = v4Match
            ? findBodyFileByChapterNum(
                // 只读本卷正文目录：getFiles() 每次落盘都要遍历整库
                listFolderFiles<TFile>(this.getVaultMeta(), pjBodyDir(v4Project, v4VolN)),
                `${pjBodyDir(v4Project, v4VolN)}/`,
                v4ChapN,
                chapterName,
            )
            : undefined;

        const bodyDefaultPath = existingBodyFile
            ? existingBodyFile.path
            : v4Match
                ? pjBodyFile(v4Project, v4VolN, v4ChapN)
                : `${chapDir}/${getChapterFileName(chapterName, CHAPTER_FILE_TYPES.body)}`;

        const fileMap: Record<string, string> = {
            'infoPlan': `${chapDir}/${getChapterFileName(chapterName, CHAPTER_FILE_TYPES.infoPlan)}`,
            'outline': `${chapDir}/${getChapterFileName(chapterName, CHAPTER_FILE_TYPES.outline)}`,
            [STEP_KEYS.BODY_GENERATION]: bodyDefaultPath,
            [STEP_KEYS.ANALYSIS_REPORT]: `${chapDir}/${getChapterFileName(chapterName, CHAPTER_FILE_TYPES.analysisReport)}`,
            'continuityCheck': `${chapDir}/${getChapterFileName(chapterName, CHAPTER_FILE_TYPES.continuityReview)}`,
            'selfCheck': `${chapDir}/${getChapterFileName(chapterName, CHAPTER_FILE_TYPES.selfCheck)}`,
            'fix': `${chapDir}/${getChapterFileName(chapterName, CHAPTER_FILE_TYPES.fix)}`,
            'finalFix': `${chapDir}/${getChapterFileName(chapterName, CHAPTER_FILE_TYPES.finalFix)}`,
            'plotDistill': `${chapDir}/${getChapterFileName(chapterName, CHAPTER_FILE_TYPES.plotDistill)}`,
            [STEP_KEYS.QUALITY_CONTROL]: `${chapDir}/${getChapterFileName(chapterName, CHAPTER_FILE_TYPES.qualityControl)}`,
            'emotionPlan': `${chapDir}/${getChapterFileName(chapterName, CHAPTER_FILE_TYPES.emotionPlan)}`,
            'sceneExpand': `${chapDir}/${getChapterFileName(chapterName, CHAPTER_FILE_TYPES.sceneExpand)}`,
            'characterSoul': `${chapDir}/${getChapterFileName(chapterName, CHAPTER_FILE_TYPES.characterSoul)}`,
        };

        const targetPath = fileMap[stepKey];
        if (!targetPath) { log.warn('[StepResultSaver] stepKey 未映射到文件', stepKey); return false; }

        try {
            const fs = this.getFS();
            const vaultMeta = this.getVaultMeta();
            if (!vaultMeta.getAbstractFileByPath(chapDir)) {
                await fs.mkdir(chapDir);
            }
            // v4.0: 写正文前确保正文目录存在
            if (stepKey === STEP_KEYS.BODY_GENERATION && v4Match) {
                const bodyDir = pjBodyDir(v4Project, v4VolN);
                if (!vaultMeta.getAbstractFileByPath(bodyDir)) {
                    await fs.mkdir(bodyDir);
                }
            }

            let fileContent: string;
            const chapName = chapterName;
            let actualTargetPath = targetPath;

            if (stepKey === STEP_KEYS.BODY_GENERATION) {
                // P0-3 修复: v4 项目正文路径由卷号+章号唯一确定，直接使用 bodyDefaultPath，
                // 避免 findChapterFile 在卷目录下按 frontmatter 模糊匹配到错误章节（多章项目正文错位）
                if (v4Match) {
                    actualTargetPath = bodyDefaultPath;
                } else {
                    const foundBody = findChapterFile(
                        listFolderFiles<TFile>(this.getVaultMeta(), chapDir),
                        chapDir,
                        '正文',
                        this.app,
                    );
                    if (foundBody) {
                        actualTargetPath = foundBody.path;
                    } else {
                        log.warn(`[StepResultSaver] bodyGeneration: 未找到已有正文文件，将创建新文件 → ${actualTargetPath}`);
                    }
                }

                const project = v4Project || projectIdFromPath(chapDir);
                const entityNames = project ? await this.extractEntityNames(project) : null;
                const truncated = meta?.truncated === true;

                // 截断保护：本次若是半章，而磁盘上已有完整正文，绝不能覆盖完整稿。
                // 把本次内容落为独立草稿，正文保持原样，由用户决定是否续写/覆盖。
                if (truncated && await fs.exists(actualTargetPath)) {
                    let existing: string | null = null;
                    try {
                        existing = await fs.read(actualTargetPath);
                    } catch (e) {
                        // 读旧正文失败 ≠ 没有旧正文。原实现按「没有完整旧稿」继续走覆盖路径，
                        // 于是「读失败」直接导致完整章节被半章整篇替换（BodyWriter 的覆盖前
                        // 备份也依赖同一次 read，双保险同时失效）。
                        // 安全侧：不确定旧稿状态时不覆盖，本次内容另存为截断草稿。
                        log.warn('[StepResultSaver] 截断保护读取旧正文失败，拒绝覆盖原稿:', e);
                        const draftPath = actualTargetPath.replace(/\.md$/i, '_截断草稿.md');
                        await fs.write(draftPath, content);
                        this.deps.showNotice?.(
                            `⚠️ 无法读取原正文，为避免覆盖已保存内容，本次截断结果另存为 ${draftPath}`,
                            8000,
                        );
                        return true;
                    }
                    if (existing !== null && validateStepResult(STEP_KEYS.BODY_GENERATION, existing, {
                        minWords: bodyMinWordsForWrite(plugin?.settings?.defaultWordCount, plugin?.settings?.bodyFreeWriteMode === true),
                    }).level === 'complete') {
                        const draftPath = actualTargetPath.replace(/\.md$/i, '_截断草稿.md');
                        await fs.write(draftPath, content);
                        log.warn(`[StepResultSaver] 正文截断，已保留完整正文并写入草稿 → ${draftPath}`);
                        this.deps.showNotice?.(
                            `⚠️ 本次正文输出被截断，已保留原完整正文；截断内容保存为 ${draftPath}`,
                            8000,
                        );
                        return true;
                    }
                }

                // 统一落盘入口：保留旧 frontmatter、剥离模型标题、统一缩进与状态
                const patch: Record<string, unknown> = {
                    step_model: meta?.model || plugin?.settings?.defaultModel || '',
                    step_finish_reason: meta?.finishReason || '',
                    step_truncated: truncated,
                };
                if (meta?.actualModel) patch['step_actual_model'] = meta.actualModel;
                if (meta?.usage) patch['step_usage'] = meta.usage;
                if (meta?.maxTokens) patch['step_max_tokens'] = meta.maxTokens;
                if (meta?.contextBudget) patch['context_budget'] = meta.contextBudget;
                this.appendVersionFields(patch, stepKey, meta);
                if (entityNames) {
                    const inBody = (n: string): boolean => content.includes(n);
                    patch['涉及人物'] = entityNames.chars.filter(inBody);
                    patch['涉及地点'] = entityNames.locs.filter(inBody);
                    patch['涉及势力'] = entityNames.factions.filter(inBody);
                    patch['涉及物品功法'] = entityNames.items.filter(inBody);
                }

                const chapNum = v4ChapN || this.parseChapterNum(chapterName);
                /**
                 * 协议行分离（2026-11-26）。
                 *
                 * 正文提示词末尾会让模型追加 CR/CI/BT/NE 结构化变更行。
                 * 这里在写盘前剥离，避免协议行混进正文；
                 * 剥出的变更**不直接改数据表**，而是落成待确认清单——
                 * AI 可能编造，直接改会污染数据。
                 *
                 * 2026-11-28 修真实缺陷：此前**无条件**解析。关掉
                 * `structuredChangeLines` 后 prompt 里已没有这份指令，此时仍剥离是
                 * 危险的——用户正文里本来就可能有 `CR|...` 形态的行（表格、列举、
                 * 剧本格式），会被误当协议行摘掉，正文静默缺内容。改为按开关启用。
                 */
                const protocolSplit = this.deps.getPlugin?.()?.settings?.structuredChangeLines === true
                    ? splitProtocolLines(content)
                    : { body: content, lines: [] };
                const protocolValid = validateProtocolLines(protocolSplit.lines);
                const cleanContent = protocolSplit.lines.length > 0 ? protocolSplit.body : content;
                if (protocolSplit.lines.length > 0) {
                    log.info(
                        `[StepResultSaver] ${chapterName} 协议行：解析 ${protocolSplit.lines.length} 条，`
                        + `合法 ${protocolValid.valid.length} 条`
                        + (protocolValid.warnings.length ? `，告警 ${protocolValid.warnings.length} 条` : ''),
                    );
                    if (protocolValid.warnings.length > 0) {
                        log.warn(`[StepResultSaver] 协议行告警：${protocolValid.warnings.join('；')}`);
                    }
                    if (protocolValid.valid.length > 0) {
                        const checklist = renderProtocolChecklist(protocolValid.valid, chapterName);
                        const checklistPath = actualTargetPath.replace(/\.md$/, '.协议行待确认.md');
                        try {
                            if (this.app) {
                                await writeVaultText(this.app, checklistPath, checklist);
                                log.info(`[StepResultSaver] 协议行清单已写入: ${checklistPath}`);
                            }
                        } catch (e) { // silent-ok: 清单是辅助产物，写失败不影响正文落盘；正文已正确剥离协议行
                            log.warn('[StepResultSaver] 协议行清单写入失败（不影响正文）:', e);
                        }
                    }
                }
                /**
                 * 蒸馏回流（2026-11-28，云笔「蒸馏闭环」落地）。
                 *
                 * 顺序在协议行之后：CR/CI/BT/NE 先被剥走，这里只处理蒸馏行
                 * （C/EL/T/CF/M/K/G/L/W/OP/PH），两者不抢同一行。
                 *
                 * 安全阀沿用协议行教训：`splitDistillLines` 只有在解析到 C 或 EL
                 * 时才认定是蒸馏块并剥离，否则正文原样保留（普通散文里以 `W|`/`K|`
                 * 开头的行不能被误摘）。
                 *
                 * 产物仍是**待确认清单**，不直写数据表——AI 可能编造。
                 */
                const distillMode = this.deps.getPlugin?.()?.settings?.distillBackflowMode ?? 'parse';
                let distillCleanContent = cleanContent;
                let distillArtifacts: { parsed: DistillParseResult; validation: DistillValidationResult } | null = null;
                if (distillMode !== 'off') {
                    const distillSplit = splitDistillLines(cleanContent);
                    if (distillSplit.stripped) {
                        distillCleanContent = distillSplit.body;
                        distillArtifacts = {
                            parsed: distillSplit.parsed,
                            validation: validateDistillLines(distillSplit.parsed),
                        };
                    }
                }
                this.lastPendingBodyPath = null;
                const writer = new BodyWriter({ fs: this.getFS(), frontmatter: this.getFrontmatter() });
                const confirmMode = this.deps.getBodyConfirmModeOverride?.()
                    ?? plugin?.settings?.bodyConfirmMode
                    ?? 'overwrite';
                // overwrite 模式只保护「已有实稿」：新建章节的占位骨架（标题/一句话）
                // 不打断一键流程；读取失败按实稿处理（安全侧，交给 BodyWriter fail-closed）。
                let shouldConfirm = confirmMode === 'always';
                if (!shouldConfirm && confirmMode === 'overwrite' && await this.getFS().exists(actualTargetPath)) {
                    try {
                        shouldConfirm = !isPlaceholderBody(await this.getFS().read(actualTargetPath));
                    } catch (e) {
                        log.warn(`[StepResultSaver] 读取既有正文失败，按实稿走确认 → ${actualTargetPath}:`, e instanceof Error ? e.message : String(e));
                        shouldConfirm = true;
                    }
                }
                // 先提交正文，再提交派生侧车/账本：正文写入失败时不能留下对应新稿的蒸馏产物。
                const bodyResult = await writer.write({
                    path: actualTargetPath,
                    raw: distillCleanContent,
                    chapterNum: chapNum,
                    chapterName,
                    volume,
                    project,
                    writingMode: 'pipeline',
                    frontmatterPatch: patch,
                    truncated,
                    minWords: bodyMinWordsForWrite(plugin?.settings?.defaultWordCount, plugin?.settings?.bodyFreeWriteMode === true),
                    naturalize: plugin?.settings?.naturalParagraphMode !== false,
                    requireConfirm: shouldConfirm,
                });
                if (bodyResult.pendingPath) {
                    this.lastPendingBodyPath = bodyResult.pendingPath;
                    this.deps.showNotice?.('正文已进入待确认区（正文未修改），请在「待确认正文」中采用或弃用。', 8000);
                    return false;
                }
                this.lastPendingBodyPath = null;
                this.lastBodyPath = actualTargetPath;

                if (distillMode !== 'off') {
                    if (distillArtifacts) {
                        // 切片2：本章 T 行登记进项目账本，清单/侧车同源写出（见 writeDistillArtifacts）
                        await this.writeDistillArtifacts(
                            distillArtifacts.parsed,
                            distillArtifacts.validation,
                            actualTargetPath,
                            chapterName,
                            chapNum ?? 0,
                            v4Project || projectIdFromPath(chapDir),
                            v4VolN || undefined,
                        );
                    } else {
                        // 重写后正文不再含 v1 蒸馏块：正文已成功落盘，才清理旧侧车。
                        // v2 侧车是「正文后自动蒸馏」的产物，正文本身不含蒸馏行；
                        // 这里不能删——由状态文件的正文哈希判定 stale，交给批量/自动重蒸。
                        const stalePath = distillRecordPathForBody(actualTargetPath);
                        try {
                            const staleFs = this.getFS();
                            if (await staleFs.exists(stalePath)) {
                                const rawSidecar = await staleFs.read(stalePath);
                                let isV2 = false;
                                try {
                                    const parsed = JSON.parse(rawSidecar) as { rawProtocol?: unknown };
                                    isV2 = typeof parsed.rawProtocol === 'string' && parsed.rawProtocol.length > 0;
                                } catch { // silent-ok: 坏侧车按 v2 保留，不删除，交给批量/人工清理
                                    isV2 = true;
                                }
                                if (!isV2) await staleFs.delete(stalePath);
                            }
                        } catch (e) { // silent-ok: 清理失败只留下旧侧车；下次保存成功会再次清理
                            log.warn('[StepResultSaver] 旧蒸馏侧车清理失败:', e);
                        }
                    }
                }

                return true;
            } else if (stepKey === 'infoPlan') {
                fileContent = content;
            } else if (stepKey === 'outline') {
                fileContent = content;
            } else if (stepKey === STEP_KEYS.ANALYSIS_REPORT) {
                // 模型可能自带完整 YAML frontmatter。旧实现只删开头 `---`，
                // 会把 `key: value` 和结尾 `---` 留在报告正文里。
                fileContent = content.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '');
            } else if (stepKey === 'continuityCheck') {
                fileContent = `# ${chapName}_连贯性审查\n\n${content}`;
            } else if (stepKey === 'selfCheck') {
                fileContent = `# ${chapName}_自检报告\n\n${content}`;
            } else if (stepKey === 'fix') {
                fileContent = content;
            } else if (stepKey === 'finalFix') {
                fileContent = content;
            } else if (stepKey === 'plotDistill') {
                fileContent = content;
            } else if (stepKey === STEP_KEYS.QUALITY_CONTROL) {
                fileContent = `# ${chapName}_质量控制\n\n${content}`;
            } else {
                fileContent = content;
            }

            await this.getFS().write(targetPath, fileContent);

            // 通过 processFrontMatter 设置元数据（非正文步骤）
            if (stepKey !== STEP_KEYS.BODY_GENERATION) {
                const targetFile = await this.getFS().getFile(targetPath);
                if (targetFile) {
                    // A4：step_status 必须由内容结构决定，不能无条件写成 generated。
                    // 否则模板骨架/半成品会被恢复逻辑当成「已完成」，批量续跑也会整步跳过。
                    const pureContent = content.replace(/^---[\s\S]*?\n---\n?/, '').trim();
                    const validation = validateStepResult(stepKey, pureContent);
                    const truncated = meta?.truncated === true;
                    try {
                        await this.getFrontmatter().processFrontmatter(targetFile, (fm: Record<string, unknown>) => {
                            fm['step_status'] = !truncated && validation.level === 'complete' ? 'generated' : 'partial';
                            fm['step_model'] = meta?.model || plugin?.settings?.defaultModel || '';
                            fm['step_finish_reason'] = meta?.finishReason || '';
                            fm['step_truncated'] = truncated;
                            if (meta?.actualModel) fm['step_actual_model'] = meta.actualModel; else if ('step_actual_model' in fm) delete fm['step_actual_model'];
                            if (meta?.usage) fm['step_usage'] = meta.usage;
                            else delete fm['step_usage'];
                            if (meta?.maxTokens) fm['step_max_tokens'] = meta.maxTokens;
                            if (meta?.contextBudget) fm['context_budget'] = meta.contextBudget;
                            this.appendVersionFields(fm, stepKey, meta);
                            fm['step_timestamp'] = new Date().toISOString();
                            this.setStepTags(fm, stepKey, chapName);
                        });
                    } catch (fmErr) { // silent-ok: frontmatter 补写失败不影响已落盘正文；已 log.warn
                        log.warn('[StepResultSaver] processFrontMatter 失败:', fmErr);
                    }
                }
            }

            // G2：知识来源归因（正文步骤也写，BodyWriter 已落盘，这里补 frontmatter）
            if (meta?.ragSources && meta.ragSources.length > 0) {
                const ragFile = await this.getFS().getFile(targetPath);
                if (ragFile) {
                    try {
                        await this.getFrontmatter().processFrontmatter(ragFile, (fm: Record<string, unknown>) => {
                            fm['rag_sources'] = meta.ragSources;
                        });
                    } catch (e) {
                        log.warn('[StepResultSaver] 写入 rag_sources 失败:', e);
                    }
                }
            }

            // 地图消费链：Scene展开落盘后刷新本章「计划到访」（outline 派生数据）
            if (stepKey === STEP_KEYS.SCENE_EXPAND && v4Match && v4Project) {
                try {
                    await syncOutlineSceneVisitsForContent(this.getFS(), v4Project, targetPath, content);
                } catch (syncErr) { // silent-ok: 地图计划是派生数据，失败不阻断步骤落盘
                    log.warn('[StepResultSaver] 计划到访同步失败:', syncErr instanceof Error ? syncErr.message : String(syncErr));
                }
            }
        } catch (e) {
            const errMsg = e instanceof Error ? e.message : String(e);
            log.error('[StepResultSaver] 保存步骤结果失败:', e);
            this.deps.showNotice?.(`❌ 保存步骤结果失败：${errMsg}`, 5000);
            return false;
        }
        log.info(`[StepResultSaver] saveStepResult: ${stepKey} → ${targetPath} (${content.length} 字)`);
        return true;
    }

    /**
     * 将修正内容写回正文
     * @param fixContent - 修正内容
     * @param chapDir - 章节目录
     * @param chapterName - 章节名
     * @param volume - 卷
     * @returns 是否真正写入正文
     */
    async writeFixToBody(fixContent: string, chapDir: string, chapterName: string, volume: string): Promise<boolean> {
        try {
            const plugin = this.deps.getPlugin?.();
            const v4Match = chapDir.match(/^(.+?)\/03-大纲与章节\/步骤结果\/第(\d+)卷\/第(\d+)章$/);
            const project = v4Match ? v4Match[1] : projectIdFromPath(chapDir);
            let targetPath: string;
            let chapterNum: number | undefined;
            if (v4Match) {
                // v4：正文路径优先命中「带章名」的现有章文件（v4.25，同 saveStepResult）。
                // 旧实现固定用 pjBodyFile 的无章名路径，修正稿会写进另一个文件。
                const volNum = parseInt(v4Match[2], 10);
                chapterNum = parseInt(v4Match[3], 10);
                const existing = findBodyFileByChapterNum(
                    listFolderFiles<TFile>(this.getVaultMeta(), pjBodyDir(project, volNum)),
                    `${pjBodyDir(project, volNum)}/`,
                    chapterNum,
                    chapterName,
                );
                targetPath = existing?.path ?? pjBodyFile(project, volNum, chapterNum);
            } else {
                const foundBody = findChapterFile(
                    listFolderFiles<TFile>(this.getVaultMeta(), chapDir),
                    chapDir,
                    '正文',
                    this.app,
                );
                if (!foundBody) {
                    log.warn('[StepResultSaver] writeFixToBody: 未找到正文文件，跳过覆写', chapDir);
                    return false;
                }
                targetPath = foundBody.path;
                chapterNum = this.parseChapterNum(chapterName);
            }

            const entityNames = project ? await this.extractEntityNames(project) : null;
            const patch: Record<string, unknown> = {};
            if (entityNames) {
                const inBody = (n: string): boolean => fixContent.includes(n);
                patch['涉及人物'] = entityNames.chars.filter(inBody);
                patch['涉及地点'] = entityNames.locs.filter(inBody);
                patch['涉及势力'] = entityNames.factions.filter(inBody);
                patch['涉及物品功法'] = entityNames.items.filter(inBody);
            }

            // 统一落盘入口：旧 frontmatter 原文保留，实体字段只刷新「本章实际出现」的项
            const writer = new BodyWriter({ fs: this.getFS(), frontmatter: this.getFrontmatter() });
            const result = await writer.write({
                path: targetPath,
                raw: fixContent,
                chapterNum,
                chapterName,
                volume,
                project,
                writingMode: 'pipeline',
                frontmatterPatch: patch,
                minWords: bodyMinWordsForWrite(plugin?.settings?.defaultWordCount, plugin?.settings?.bodyFreeWriteMode === true),
            });

            log.warn(`[StepResultSaver] writeFixToBody: ✅ 修正已写回正文 → ${targetPath} (${result.wordCount} 字)`);
            return true;
        } catch (e) {
            log.error('[StepResultSaver] writeFixToBody 失败:', e);
            this.deps.showNotice?.('❌ 修正回写失败，正文未更新：' + (e instanceof Error ? e.message : String(e)), 6000);
            return false;
        }
    }

    /**
     * 最近一次正文落盘路径。
     *
     * 流水线「正文后自动蒸馏」需要知道侧车该写在哪；正文路径可能带章名
     * （`第N章_标题_正文.md`），不能由章号重新拼，必须用实际落盘路径。
     *
     * @returns 正文路径或 null（本次会话尚未保存过正文）
     */
    getLastBodyPath(): string | null {
        return this.lastBodyPath;
    }

    /**
     * 最近一次正文是否进入了待确认区。
     *
     * @returns 待确认路径；未触发确认时为 null
     */
    getLastPendingBodyPath(): string | null {
        return this.lastPendingBodyPath;
    }

    /**
     * 保存「正文后另调一次蒸馏」的产物（清单 + 侧车 + 时间轴账本）。
     *
     * 与正文内嵌蒸馏行共用同一套落盘逻辑；模型没有产出 C/EL 行时返回 false。
     *
     * @param raw - 模型返回的蒸馏行文本（可含解释，parseDistillLines 会忽略非行内容）
     * @param bodyPath - 本章正文路径
     * @param chapterName - 章名
     * @param chapterNum - 章号
     * @param options - 正文哈希/模型（用于写状态文件）
     * @returns 是否写出产物
     */
    async saveDistillArtifacts(
        raw: string,
        bodyPath: string,
        chapterName: string,
        chapterNum: number,
        options: { bodyHash?: string; model?: string } = {},
    ): Promise<boolean> {
        // 卷号解析走唯一真源（D2 收敛）；无卷号（原 NaN）时按缺省处理
        const volN = parseVolumeNumberFromText(bodyPath);
        const volume = volN > 0 ? volN : undefined;
        const project = projectIdFromPath(bodyPath);
        const protocol = parseDistillProtocol(raw);
        if (protocol.是否有效) {
            await this.writeProtocolArtifacts(
                protocol,
                raw,
                bodyPath,
                chapterName,
                chapterNum,
                project,
                volume,
                options,
            );
            return true;
        }

        const parsed = parseDistillLines(raw);
        if (parsed.lines.C.length === 0 && parsed.lines.EL.length === 0) return false;
        const validation = validateDistillLines(parsed);
        await this.writeDistillArtifacts(
            parsed,
            validation,
            bodyPath,
            chapterName,
            chapterNum,
            project,
            volume,
        );
        if (options.bodyHash) {
            await this.writeDistillStateSafe(bodyPath, {
                version: 1,
                chapterName,
                chapterNum,
                bodyHash: options.bodyHash,
                status: 'done',
                ...(options.model ? { model: options.model } : {}),
                protocolVersion: 1,
                finishedAt: new Date().toISOString(),
            });
        }
        return true;
    }

    /**
     * 写入章节蒸馏状态（processing/done/failed）。
     *
     * 状态文件是辅助数据；写失败只记日志，不影响正文与结果侧车。
     *
     * @param bodyPath - 正文路径
     * @param state - 状态
     * @returns 写入完成
     * @example
     * await saver.writeDistillState(bodyPath, { ...state, status: 'processing' });
     */
    async writeDistillState(bodyPath: string, state: DistillState): Promise<void> {
        const fs = this.getFS();
        const path = distillStatePathForBody(bodyPath);
        await withWriteLock(path, async () => {
            const dir = path.substring(0, path.lastIndexOf('/'));
            if (dir) await fs.mkdir(dir).catch(() => { /* 目录已存在 */ });
            await fs.write(path, serializeDistillState(state));
        });
        // 章节 frontmatter 镜像：让属性面板直接看到蒸馏状态（云笔章节同名字段）
        try {
            // 正文 frontmatter 与正文整篇写入共用 bodyPath 锁，避免镜像字段被并发写覆盖。
            await withWriteLock(bodyPath, async () => {
                const file = this.getVaultMeta().getAbstractFileByPath(bodyPath);
                if (!(file instanceof TFile)) return;
                await this.getFrontmatter().processFrontmatter(file, (fm) => {
                    fm['蒸馏状态'] = state.status;
                    fm['蒸馏时间'] = state.finishedAt || state.startedAt || '';
                    fm['正文快照哈希'] = state.bodyHash;
                    if (state.error) fm['蒸馏失败原因'] = state.error;
                    else delete fm['蒸馏失败原因'];
                });
            });
        } catch (e) { // silent-ok: frontmatter 镜像是展示增强，失败不影响状态文件/正文
            log.warn('[StepResultSaver] 蒸馏状态 frontmatter 镜像失败（不影响正文）:', e);
        }
    }

    /** 状态写失败不阻断主流程 */
    private async writeDistillStateSafe(bodyPath: string, state: DistillState): Promise<void> {
        try {
            await this.writeDistillState(bodyPath, state);
        } catch (e) { // silent-ok: 状态文件是辅助数据，写失败只影响 UI 展示，不影响正文/结果
            log.warn('[StepResultSaver] 蒸馏状态写入失败（不影响正文）:', e);
        }
    }

    /**
     * 云笔协议 v2 产物落盘：清单 + 侧车 + 时间轴账本。
     *
     * @param protocol - 协议解析结果
     * @param rawProtocol - 协议原始输出
     * @param bodyPath - 正文路径
     * @param chapterName - 章名
     * @param chapterNum - 章号
     * @param project - 项目路径
     * @param volume - 卷号
     */
    private async writeProtocolArtifacts(
        protocol: DistillProtocolResult,
        rawProtocol: string,
        bodyPath: string,
        chapterName: string,
        chapterNum: number,
        project: string,
        volume?: number,
        options: { bodyHash?: string; model?: string } = {},
    ): Promise<void> {
        const chainNotes = await this.updateTimelineLedgerAndValidateSpans(
            project,
            chapterNum,
            chapterName,
            protocolToSpans(protocol, chapterNum),
            extractTimelineSpanFromProtocol(protocol, chapterNum, chapterName),
        );
        const checklist = renderDistillProtocolChecklist(protocol, chapterName, chainNotes);
        const checklistPath = distillChecklistPathForBody(bodyPath);
        try {
            if (this.app) {
                await writeVaultText(this.app, checklistPath, checklist);
                log.info(
                    `[StepResultSaver] 蒸馏协议 v2 清单已写入: ${checklistPath}`
                    + `（场景 ${protocol.场景脚本列表.length} / EL ${protocol.EL列表.length} / 告警 ${protocol.告警.length}）`,
                );
            }
        } catch (e) { // silent-ok: 清单是辅助产物，写失败不影响正文落盘
            log.warn('[StepResultSaver] 蒸馏协议 v2 清单写入失败（不影响正文）:', e);
        }

        const recordPath = distillRecordPathForBody(bodyPath);
        try {
            const recordFs = this.getFS();
            const record = buildProtocolRecord(rawProtocol, chapterName, chapterNum, undefined, volume);
            await withWriteLock(recordPath, async () => {
                await recordFs.mkdir(recordPath.substring(0, recordPath.lastIndexOf('/')))
                    .catch(() => { /* 目录已存在或由写入兜底 */ });
                await recordFs.write(recordPath, serializeDistillRecord(record));
            });
        } catch (e) { // silent-ok: 侧车是辅助产物；写失败只让「一键应用」不可用
            log.warn('[StepResultSaver] 蒸馏协议 v2 侧车写入失败（不影响正文）:', e);
        }

        if (protocol.告警.length > 0) {
            log.warn(`[StepResultSaver] ${chapterName} 蒸馏协议告警：${protocol.告警.join('；')}`);
        }

        if (options.bodyHash) {
            await this.writeDistillStateSafe(bodyPath, {
                version: 1,
                chapterName,
                chapterNum,
                bodyHash: options.bodyHash,
                status: 'done',
                ...(options.model ? { model: options.model } : {}),
                protocolVersion: 2,
                finishedAt: new Date().toISOString(),
            });
        }
    }

    /**
     * 蒸馏产物统一落盘：人读清单 + 机器侧车 + 时间轴账本。
     *
     * 三个产物都是辅助数据，任一失败只记日志，不向调用方抛错。
     *
     * @param parsed - 蒸馏解析结果
     * @param validation - 校验结果
     * @param bodyPath - 正文路径（清单/侧车与其同目录）
     * @param chapterName - 章名
     * @param chapterNum - 章号
     * @param project - 项目路径
     * @param volume - 卷号（可选；供一键应用定位相邻章步骤文件）
     */
    private async writeDistillArtifacts(
        parsed: DistillParseResult,
        validation: DistillValidationResult,
        bodyPath: string,
        chapterName: string,
        chapterNum: number,
        project: string,
        volume?: number,
    ): Promise<void> {
        // 本章 T 行登记进项目账本，再把「历史章 + 本章」一起做链式校验。
        // 只有拿到历史章才能判 backwards / mechanical-advance（切片1 的缺口）。
        const chainNotes = await this.updateTimelineLedgerAndValidate(project, chapterNum, chapterName, parsed);
        const checklist = renderDistillChecklist(parsed, validation, chapterName, chainNotes);
        const distillPath = distillChecklistPathForBody(bodyPath);
        try {
            if (this.app) {
                await writeVaultText(this.app, distillPath, checklist);
                log.info(
                    `[StepResultSaver] 蒸馏回流清单已写入: ${distillPath}`
                    + `（错误 ${validation.errors.length} / 告警 ${validation.warnings.length}）`,
                );
            }
        } catch (e) { // silent-ok: 清单是辅助产物，写失败不影响正文落盘；正文已正确剥离蒸馏行
            log.warn('[StepResultSaver] 蒸馏回流清单写入失败（不影响正文）:', e);
        }

        // 机器侧车（一键应用的输入）：不解析人读清单，避免把展示格式当契约
        const recordPath = distillRecordPathForBody(bodyPath);
        try {
            const recordFs = this.getFS();
            const record = buildDistillRecord(parsed, chapterName, chapterNum, validation, undefined, volume);
            await withWriteLock(recordPath, async () => {
                await recordFs.mkdir(recordPath.substring(0, recordPath.lastIndexOf('/')))
                    .catch(() => { /* 目录已存在或由写入兜底 */ });
                await recordFs.write(recordPath, serializeDistillRecord(record));
            });
        } catch (e) { // silent-ok: 侧车是辅助产物；写失败只让「一键应用」不可用，不影响正文
            log.warn('[StepResultSaver] 蒸馏回流侧车写入失败（不影响正文）:', e);
        }

        if (validation.errors.length > 0) {
            log.warn(`[StepResultSaver] ${chapterName} 蒸馏行硬错误：${validation.errors.join('；')}`);
        }
    }

    /**
     * 把本章 T 行登记进项目时间轴账本，并对「历史章 + 本章」做链式校验。
     *
     * 失败策略：账本是派生数据，读写失败只降级为「本章内部校验」，
     * 绝不阻断正文落盘（与协议行/蒸馏清单的辅助产物同一原则）。
     *
     * @param project - 项目路径（空串表示无法定位项目）
     * @param chapterNum - 本章章号
     * @param chapterName - 章名
     * @param parsed - 蒸馏解析结果
     * @returns 校验结论（供待确认清单「校验结论」段展示）
     */
    private async updateTimelineLedgerAndValidate(
        project: string,
        chapterNum: number,
        chapterName: string,
        parsed: DistillParseResult,
    ): Promise<string[]> {
        // 单章内部：每条 T 行都查（账本只登记第一条；多条时其余只做本行倒置检查）
        const spans: ChapterTimeSpan[] = parsed.lines.T.map((tLine) => ({
            chapter: chapterNum,
            start: parseStructuredDate(tLine.fields[0] ?? ''),
            end: parseStructuredDate(tLine.fields[1] ?? ''),
            isFlashback: /闪回/.test(tLine.fields[2] ?? ''),
        }));
        return this.updateTimelineLedgerAndValidateSpans(
            project,
            chapterNum,
            chapterName,
            spans,
            extractTimelineSpan(parsed, chapterNum, chapterName),
        );
    }

    /**
     * 把本章时间跨度登记进账本，并与历史章一起做链式校验（协议 v1/v2 共用）。
     *
     * @param project - 项目路径
     * @param chapterNum - 章号
     * @param chapterName - 章名
     * @param spans - 本章参与校验的跨度
     * @param entry - 本章账本记录
     * @returns 校验结论
     */
    private async updateTimelineLedgerAndValidateSpans(
        project: string,
        chapterNum: number,
        chapterName: string,
        spans: ChapterTimeSpan[],
        entry: TimelineLedgerEntry | null,
    ): Promise<string[]> {
        const localIssues: TimelineChainIssue[] = [];
        for (const span of spans) {
            localIssues.push(...validateTimelineChain([span]));
        }

        let ledgerIssues: TimelineChainIssue[] = [];
        if (project && entry) {
            const ledgerPath = pjTimelineLedgerFile(project);
            const fs = this.getFS();
            try {
                const ledger = await withWriteLock(ledgerPath, async () => {
                    let current = parseTimelineLedger(null);
                    if (await fs.exists(ledgerPath)) {
                        current = parseTimelineLedger(await fs.read(ledgerPath));
                    }
                    const next = upsertTimelineEntry(current, entry);
                    await fs.mkdir(pjChapterDigestDir(project)).catch(() => { /* 目录已存在/创建失败由写入兜底 */ });
                    await fs.write(ledgerPath, serializeTimelineLedger(next));
                    return next;
                });
                ledgerIssues = validateTimelineLedger(ledger);
            } catch (e) { // silent-ok: 账本是派生数据，写失败只降级为单章校验，正文落盘不受影响
                log.warn('[StepResultSaver] 时间轴账本写入/校验失败，降级为单章校验:', e);
            }
        }

        // 账本结论优先（覆盖跨章），同 code+chapter 的本地重复项去掉
        const seen = new Set<string>();
        const merged = [...ledgerIssues, ...localIssues].filter((issue) => {
            const key = `${issue.code}:${issue.chapter}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
        const summary = renderTimelineChainSummary(merged);
        return summary ? [summary] : [];
    }

    /**
     * 提取项目下所有实体名称
     */
    private async extractEntityNames(project: string): Promise<EntityNames | null> {
        try {
            const result: EntityNames = { chars: [], factions: [], locs: [], items: [] };
            const entityDirs: [string, keyof EntityNames][] = [
                [entityDir(project, 'characters'), 'chars'],
                [entityDir(project, 'factions'), 'factions'],
                [entityDir(project, 'locations'), 'locs'],
                [entityDir(project, 'items'), 'items'],
            ];
            for (const [dir, key] of entityDirs) {
                const files = await this.getFS().listFiles(dir);
                const mdFiles = files.filter(f => f.name.endsWith('.md'));
                for (const f of mdFiles) {
                    try {
                        const fc = await this.getFS().read(f.path);
                        // 走 shared/entity-persistence 的名称真源（容忍 BOM/CRLF、去包裹引号）：
                        // 旧实现只认 LF，且把 saveEntities 写出的 `姓名: "林昭"` 的引号一起当名字，
                        // 导致正文 includes 恒 false、涉及人物被写空。
                        const name = readEntityName(fc, entityNameKeyForDir(dir));
                        if (name) result[key].push(name);
                    } catch (e) {
                        log.warn('[StepResultSaver] 实体文件读取失败:', e);
                    }
                }
            }
            return result;
        } catch (e) {
            const errMsg = e instanceof Error ? e.message : String(e);
            log.warn('[StepResultSaver] extractEntityNames 失败:', e);
            this.deps.showNotice?.(`⚠️ 读取实体名称失败：${errMsg}`, 5000);
            return null;
        }
    }

    /**
     * 公开获取项目实体名称
     * @param project - 项目（路径或对象）
      * @returns EntityNames 或 null
     */
    async getEntityNames(project: string): Promise<EntityNames | null> {
        return this.extractEntityNames(project);
    }

    // ============================================================
    // 内部辅助方法
    // ============================================================

    /** 从「第3章」这类章节名解析序号（走唯一真源，D2 收敛） */
    private parseChapterNum(chapterName: string): number | undefined {
        const n = parseChapterNumberFromName(chapterName || '');
        return n > 0 ? n : undefined;
    }

    /**
     * 版本归因字段（v4.23）：步骤结果里记录「用哪套模板/哪版规则/哪种人味模式/哪个实验组」。
     * 缺省值不写，避免把老数据刷成一片空字段。
     */
    private appendVersionFields(fm: Record<string, unknown>, stepKey: string, meta?: StepSaveMeta): void {
        const fields: Array<[string, string | undefined]> = [
            ['step_template_id', meta?.templateId],
            ['step_template_version', meta?.templateVersion],
            ['step_template_hash', meta?.templateHash],
            ['step_rules_version', meta?.rulesVersion],
            ['step_rules_hash', meta?.rulesHash],
            ['step_voice_mode', meta?.voiceMode],
            ['step_experiment_group', meta?.experimentGroup],
        ];
        for (const [key, value] of fields) {
            const text = String(value || '').trim();
            if (text) fm[key] = text;
            else delete fm[key];
        }
        void stepKey;
    }

    private setStepTags(fm: Record<string, unknown>, stepKey: string, chapterName: string): void {
        // 标签用「幂等追加」：保留 nw/* 命名空间标签与用户标签，只补本步标签
        const stepTag = STEP_TAGS[stepKey];
        if (stepTag) {
            const existing = Array.isArray(fm['tags']) ? fm['tags'].map(String) : [];
            fm['tags'] = Array.from(new Set([...existing, stepTag]));
        }
        if (STEP_CHAPTER_KEYS.has(stepKey)) fm['章'] = chapterName;
        if (stepKey === 'continuityCheck') fm['审查时间'] = new Date().toLocaleString();
    }
}
