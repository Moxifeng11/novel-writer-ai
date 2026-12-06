/**
 * body-writer.ts — 正文落盘的唯一入口
 *
 * 背景（2026-10-20 审计）：
 * 插件里曾有 7 条独立的「写正文」路径，frontmatter 处理方式各不相同：
 *   - 协同写作：覆盖整篇 → 再按白名单恢复少数字段（白名单外的字段永久丢失）
 *   - 步骤流水线：覆盖整篇 → processFrontmatter 只补 4 个实体字段
 *   - 自动写作器：直接 `vault.modify(body)`，完全不处理 frontmatter
 *   - 批量写正文：重建 frontmatter 为 4 个字段（卷/章/标题/tags）
 *   - 续写 / 修正回写：又各自拼一遍 frontmatter
 * 结果是同一章在「谁最后写谁说了算」之间反复丢字段，status 也会被降级。
 *
 * 本模块把正文落盘收敛为一条路径，统一保证 4 条不变量：
 *   1. 旧 frontmatter 原文原样保留（不经 YAML 重新序列化），未知字段不丢
 *   2. 标题行由写入器统一生成，模型输出里的标题一律剥离
 *   3. 正文按项目「写作规则.md」推导的契约规整（见 shared/body-format.ts）
 *   4. `status` 不降级：已 settled 的章节不会被写回 written / draft
 */
import { FileTxService } from '@/services/file-tx';
import { App } from 'obsidian';
import { parseFrontmatter, yamlScalar } from '@/shared/frontmatter';
import {
    FileSystemPort, FrontmatterPort, ObsidianFileSystem, ObsidianFrontmatter,
} from '@/shared/file-system-port';
import {
    BodyFormatContract, DEFAULT_BODY_FORMAT, deriveBodyFormat, normalizeBodyText,
} from '@/shared/body-format';
import { naturalizeBodyText } from '@/shared/prose-naturalizer';
import { pjBodyFile } from '@/shared/paths';
import { VAULT_RULES_PATH } from '@/services/rules-registry';
import { projectIdFromPath, projectIdentityExists } from '@/shared/project-catalog';
import { getChapterFileName, CHAPTER_FILE_TYPES } from './chapter-utils';
import { validateStepResult } from './step-validator';
import { withWriteLock } from '@/shared/write-lock';
import { ChapterVersionService } from '@/services/chapter-version-service';
import { createLogger } from '@/shared/logger';
import { STEP_KEYS } from '@/shared/step-keys';
import { isSettledStatus } from '@/shared/chapter-status';

const log = createLogger('BodyWriter');

/** 覆盖前备份节流：同一路径 5 分钟内只备份一次（协同 2s 自动保存） */
const BACKUP_THROTTLE_MS = 5 * 60_000;
const backupStamp = new Map<string, number>();

/**
 * BodyWritingMode 类型定义。
 */
export type BodyWritingMode = 'co-writer' | 'pipeline' | 'batch' | 'auto' | 'continue' | 'manual' | 'scene' | 'unit';

/**
 * BodyWriteRequest 类型定义。
 */
export interface BodyWriteRequest {
    /** 正文文件的 vault 全路径 */
    path: string;
    /** 原始文本：可含 frontmatter、`# 第X章 标题`、模型元叙述 */
    raw: string;
    /** 章节序号，用于生成 `# 第N章 标题`；缺省时从 chapterName 解析 */
    chapterNum?: number;
    /** 形如 `第3章`，写入 frontmatter 的「章」 */
    chapterName?: string;
    /** 单元标签：长篇「章」、短篇「节」、剧本「集」；缺省「章」 */
    chapterLabel?: string;
    /** 章节标题（不含 `第N章`）；缺省时从 raw 的标题行提取 */
    title?: string;
    /** 形如 `第1卷`，写入 frontmatter 的「卷」 */
    volume?: string;
    /** 项目名；用于读取「写作规则.md」推导格式契约 */
    project?: string;
    /** 完成下限（字数）；缺省沿用 2100 历史兜底，AI 写入入口应传目标字数 × wordMinRatio */
    minWords?: number;
    writingMode: BodyWritingMode;
    /** 显式指定格式契约；不传则按 project 的写作规则推导 */
    contract?: BodyFormatContract;
    /** 调用方计算的额外元数据（如「涉及人物」），由本模块统一写入 */
    frontmatterPatch?: Record<string, unknown>;
    /** 本次输出是否被模型截断：true 时不得标记 generated/written */
    truncated?: boolean;
    /**
     * 是否把相邻短段合并成自然段。
     * 默认：AI 写入（pipeline/batch/auto/continue/scene）为 true；
     * manual 与 co-writer 为 false（协同写作是逐段插入，整篇自动合并会打断用户排版）。
     */
    naturalize?: boolean;
    /**
     * 覆盖前是否自动备份正文版本（P0-3，默认 true）。
     * 导入/迁移这类「明确要全量替换」的入口可显式关闭。
     */
    backupBeforeOverwrite?: boolean;
    /**
     * 是否走「待确认」写入（2026-11-25，借鉴云笔的「生成结果四态」）。
     *
     * 云笔的做法：AI 生成完不直接落库，先进「待确认」，用户点「采用」才写正文。
     * 本仓此前 `write()` 直接覆盖正文，AI 写坏了只能手动回滚。
     *
     * **默认 `undefined` = 旧行为（直接写入）**，保证既有调用方零改动。
     * 只有显式传 `true` 才走待确认路径：
     * 1. 正文写到 `<同目录>/.pending/<文件名>`
     * 2. 原正文**不动**
     * 3. 结果里带 `pendingPath`，调用方据此提供「采用 / 弃用」
     *
     * 采用 = 用 `pendingPath` 的内容再调一次 `write()`（此时不传本字段）。
     */
    requireConfirm?: boolean;
    /**
     * 正文整体替换（采用待确认稿/回滚）时是否撤销 settled 状态。
     * 默认 false：普通续写/协同保存不能把已结算章节降级。
     */
    resetSettlement?: boolean;
}

/**
 * BodyWriteResult 类型定义。
 */
export interface BodyWriteResult {
    path: string;
    created: boolean;
    /** 规整后的纯正文（不含标题行） */
    body: string;
    wordCount: number;
    title: string;
    /**
     * 待确认文件的 vault 路径（仅 `requireConfirm: true` 时存在）。
     *
     * 存在此字段时表示**正文未被修改**，内容在待确认区等用户决定。
     * 调用方应展示「采用 / 弃用」；采用即用该路径内容重新调用 `write()`。
     */
    pendingPath?: string;
}

/**
 * 正文写入器选项列表结构定义。
 */
export interface BodyWriterOptions {
    app?: App;
    fs?: FileSystemPort;
    frontmatter?: FrontmatterPort;
}

const FRONTMATTER_BLOCK = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const CHAPTER_TITLE_INLINE = /^#{0,6}[ \t]*第[0-9一二三四五六七八九十百千]+[章章节集回][ \t：:]+《?(.+?)》?[ \t]*$/m;
const CHAPTER_NUM_FROM_NAME = /第([0-9一二三四五六七八九十百千]+)[章章节集回]/;

function stripFrontmatterBlock(content: string): { fmRaw: string; body: string } {
    const m = content.match(FRONTMATTER_BLOCK);
    if (!m) return { fmRaw: '', body: content };
    return { fmRaw: m[1], body: content.slice(m[0].length) };
}

/**
 * 从文本中提取章节标题（`# 第3章 试炼` / `第3章：试炼`）
 *
 * @param content - 内容
 * @param chapterNum - 章号
 * @returns 文本结果
 *
 * @example
 * ```ts
 * extractChapterTitle('# 第3章 试炼\n\n正文'); // '试炼'
 * ```
 */
export function extractChapterTitle(content: string, chapterNum?: number): string {
    const { body } = stripFrontmatterBlock(content);
    const firstLines = body.split('\n').slice(0, 6).join('\n');
    const m = firstLines.match(CHAPTER_TITLE_INLINE);
    if (!m) return '';
    const title = m[1].trim();
    // 只保留标题本身：去掉《》与尾部标点
    const cleaned = title.replace(/^《|》$/g, '').replace(/[。！？!?]$/, '').slice(0, 30);
    // 缺陷 111：模型/续写偶尔把文件名词缀写进标题行（`# 第2章 _正文`、`# 第2章 正文`），
    // 剪掉后若只剩空串或纯文件名后缀，视为「没有标题」，交给下游用 frontmatter/章名兜底，
    // 不要让 `_正文` 变成 `标题: _正文` 并一路写进正文标题行。
    return stripBodyFileNameSuffix(cleaned);
}

/**
 * 文件名后缀残留：`_正文` / `_正文_截断草稿` / 单独的 `正文`。
 *
 * 只在**整段标题**就是这些词时才剪（`试炼_正文` 这种把标题与后缀黏在一起的也剪），
 * 避免误伤真实标题里出现的「正文」二字（如「正文之外」）。
 *
 * @param title - 已清洗的标题
 * @returns 剪掉后缀后的标题（可能为空串）
 */
function stripBodyFileNameSuffix(title: string): string {
    const trimmed = String(title || '').trim();
    if (!trimmed) return '';
    // 整段就是后缀
    if (/^[_]?(?:正文|全文|截断草稿)(?:_+截断草稿)?$/.test(trimmed)) return '';
    // 标题 + 后缀（`试炼_正文` / `试炼_正文_截断草稿`）
    return trimmed.replace(/[_]+(?:正文|全文|截断草稿)(?:_+截断草稿)?$/g, '').trim();
}

/**
 * 章名规范化：把 `第2章_正文`、`第2章 正文` 这类带文件名后缀的串收回 `第2章`。
 *
 * 缺陷 111：调用方有时把正文文件名当章名传入，导致 frontmatter 写成
 * `章: 第2章_正文`、标题行写成 `# 第2章 _正文`，工作台显示第二章没有书名。
 *
 * @param name - 原始章名（可能含 `_正文` 后缀）
 * @returns 规范化后的章名；无法识别时原样返回
 * @example
 * ```ts
 * normalizeChapterName('第2章_正文'); // '第2章'
 * normalizeChapterName('序章');       // '序章'
 * ```
 */
export function normalizeChapterName(name: string | undefined | null): string {
    const raw = String(name || '').trim();
    if (!raw) return '';
    // `第N章` 本体 + 可选标题 + 可选讹误后缀
    const m = raw.match(/^(第[0-9一二三四五六七八九十百千]+[章章节集回])(?:[\s_：:·-].*)?$/);
    if (!m) return raw;
    // 只保留「第N章」本体，丢掉后面黏上的标题/文件名词缀
    return m[1];
}

/**
 * 占位正文判定阈值：去掉 frontmatter 与标题行后少于此字符数，视为「空章/占位」。
 *
 * 新建章节的骨架通常只有标题或一句占位说明；覆盖它不需要用户确认，
 * 否则「一键完成本章」会被 .pending 打断。真正的草稿/正文仍走确认。
 */
export const PLACEHOLDER_BODY_MAX_CHARS = 40;

/**
 * 判断一份正文是否是「占位/空章」。
 *
 * 判据（命中任一即占位）：
 * - 空文件；
 * - frontmatter `status: pending`（待写章）；
 * - frontmatter `word_count: 0`；
 * - 去掉 frontmatter 与 `# 标题` 后，正文少于 {@link PLACEHOLDER_BODY_MAX_CHARS} 字符。
 *
 * @param raw - 正文文件原文（含 frontmatter）
 * @returns 是否占位
 *
 * @example
 * ```ts
 * isPlaceholderBody('---\nstatus: pending\n---\n# 第1章\n'); // true
 * isPlaceholderBody('---\nstatus: written\n---\n# 第1章\n\n' + '正文'.repeat(80)); // false
 * ```
 */
export function isPlaceholderBody(raw: string): boolean {
    const text = String(raw ?? '');
    if (!text.trim()) return true;
    const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (fm) {
        const status = /^status:\s*['"]?([^\s'"]+)/m.exec(fm[1])?.[1];
        if (status === 'pending') return true;
        const wordCount = /^word_count:\s*(\d+)/m.exec(fm[1])?.[1];
        if (wordCount !== undefined && Number(wordCount) === 0) return true;
    }
    const body = text
        .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
        .replace(/^#\s+.*$/m, '')
        .trim();
    return body.length < PLACEHOLDER_BODY_MAX_CHARS;
}

/** 备份失败阻断覆盖（不得被「读取旧正文失败」的降级 catch 吞掉） */
class BackupBlockedError extends Error {}

/**
 * 正文写入器。
 *
 * @example
 * ```ts
 * const writer = new BodyWriter({ app });
 * const result = await writer.write({
 *     path: '长篇小说/书名/正文/第1卷/第1章.md',
 *     raw: '# 第1章 试炼\n\n正文……',
 *     chapterNum: 1,
 * });
 * console.log(result.wordCount, result.title);
 * ```
 */
export class BodyWriter {
    private app: App | undefined;
    private fs: FileSystemPort | null;
    private frontmatter: FrontmatterPort | null;
    private contractCache = new Map<string, { contract: BodyFormatContract; stamp: string }>();

    constructor(options: BodyWriterOptions = {}) {
        this.app = options.app;
        this.fs = options.fs || null;
        this.frontmatter = options.frontmatter || null;
    }

    private getFS(): FileSystemPort {
        if (!this.fs) {
            if (!this.app) throw new Error('[BodyWriter] 未提供 app 或 fs');
            this.fs = new ObsidianFileSystem(this.app);
        }
        return this.fs;
    }

    private getFrontmatter(): FrontmatterPort {
        if (!this.frontmatter) {
            if (!this.app) throw new Error('[BodyWriter] 未提供 app 或 frontmatter');
            this.frontmatter = new ObsidianFrontmatter(this.app);
        }
        return this.frontmatter;
    }

    /**
     * 按项目写作规则推导格式契约（带缓存 + 规则文件指纹校验）。
     *
     * @param project - 项目路径；为空时返回默认契约
     * @returns 正文格式契约（separator/indent/allowTitle/source）
     */
    async resolveContract(project?: string): Promise<BodyFormatContract> {
        if (!project) return { ...DEFAULT_BODY_FORMAT };

        let fs: FileSystemPort;
        try {
            fs = this.getFS();
        } catch (e) {
            log.warn('[BodyWriter] 文件端口不可用，使用默认契约:', e);
            return { ...DEFAULT_BODY_FORMAT };
        }

        // P1-6（v4.27）：规则是用户直接编辑的 vault 文件，没有「保存」回调可以挂。
        // 用规则文件 mtime+size 做指纹，每次解析都校验，变了就重新推导；
        // 这样多个 BodyWriter 实例（ai-engine / step-result-saver / 续写弹窗）
        // 各自持有的缓存都能自愈，不需要把实例逐个登记到失效通道。
        // v4 写作规则唯一来源是 vault 元文件；项目内副本已被迁移删除。
        // 旧实现读项目内规则副本，stamp 恒为 missing，用户改规则永远不影响落盘契约。
        const rulesPath = VAULT_RULES_PATH;
        let stamp = '';
        let canValidate = false;
        if (fs.getFileStamp) {
            try {
                const st = await fs.getFileStamp(rulesPath);
                stamp = st ? `${st.mtime}:${st.size}` : 'missing';
                canValidate = true;
            } catch {
                // 读指纹失败按「不可校验」处理，走进程内缓存
            }
        }

        const cached = this.contractCache.get(project);
        if (cached && (!canValidate || cached.stamp === stamp)) return cached.contract;

        let contract: BodyFormatContract = { ...DEFAULT_BODY_FORMAT };
        try {
            if (await fs.exists(rulesPath)) {
                contract = deriveBodyFormat(await fs.read(rulesPath));
            }
        } catch (e) {
            log.warn('[BodyWriter] 读取写作规则失败，使用默认契约:', e);
        }
        this.contractCache.set(project, { contract, stamp });
        return contract;
    }

    /**
     * P1-6（v4.27）：写作规则变更后清除格式契约缓存。
     *
     * @param project - 只清指定项目；省略时清空全部
     */
    invalidateContractCache(project?: string): void {
        if (project) this.contractCache.delete(project);
        else this.contractCache.clear();
    }

    /**
     * 写入正文。所有正文入口都应调用它。
     *
     * 保证：旧 frontmatter 原文保留、标题行统一、正文按契约规整、status 不降级；
     * 同一路径串行写入，覆盖前按节流备份。
     *
     * @param req - 目标路径、原始文本、章节/卷信息与写入模式
     * @returns 写入结果（是否新建、规整后正文、字数、标题）
     * @throws path 为空时抛出；文件系统错误由调用方处理
     */
    async write(req: BodyWriteRequest): Promise<BodyWriteResult> {
        if (!req.path) throw new Error('[BodyWriter] path 为空');
        // 同一章可能有多个写入者（协同自动保存 / 流水线 / 润色 / 修正回写）：
        // 写入是「读旧 frontmatter → 整篇覆盖」，必须按路径串行，
        // 否则后写覆盖前写，两次读到的旧 frontmatter 还会互相覆盖。
        return withWriteLock(req.path, () => this.writeLocked(req));
    }

    private async writeLocked(req: BodyWriteRequest): Promise<BodyWriteResult> {
        const fs = this.getFS();

        // 删除项目后，打开中的协同/工作台可能还有待自动保存；若直接写会重建
        // 03-大纲与章节 与 _versions，把已删除项目“复活”。写入前必须确认项目身份还在。
        const projectId = String(req.project || '').trim() || projectIdFromPath(req.path);
        if (projectId && !(await projectIdentityExists(fs, projectId))) {
            throw new Error(`项目「${projectId}」已不存在或缺少项目标志，已阻止写入以避免重建已删除项目`);
        }

        const chapterLabel = req.chapterLabel || '章';
        const chapterNum = req.chapterNum ?? this.parseChapterNum(req.chapterName);
        // 第0节/第0集是合法单元号：不能用 truthiness 判断，否则标题行与覆盖前备份都会被跳过
        const hasChapterNum = chapterNum !== undefined && Number.isFinite(chapterNum) && chapterNum >= 0;
        // 缺陷 111：调用方可能把文件名（`第2章_正文`）当章名传进来，
        // 导致 frontmatter 写成 `章: 第2章_正文`。章名只保留「第N章」本体。
        const chapterName = normalizeChapterName(req.chapterName)
            || (hasChapterNum ? `第${chapterNum}${chapterLabel}` : '');
        const contract = req.contract ?? await this.resolveContract(req.project);

        // 1. 先取标题（normalize 会剥离标题行）
        let title = (req.title || extractChapterTitle(req.raw, chapterNum)).trim();

        // 2. 读旧文件：frontmatter 原文保留，正文重新规整
        const existed = await fs.exists(req.path);
        let fmRaw = '';
        if (existed) {
            try {
                const oldRaw = await fs.read(req.path);
                fmRaw = stripFrontmatterBlock(oldRaw).fmRaw;
                // 模型漏写标题行时，用旧 frontmatter 的「标题」兜底，避免写回 `# 第N章 ` 空标题
                if (!title && fmRaw.trim()) {
                    const oldFm = parseFrontmatter(`---
${fmRaw}
---`);
                    title = String(oldFm['标题'] || oldFm['title'] || '').trim();
                }
                // P0-3（v4.27）：覆盖前自动备份正文版本。
                // 旧实现只有「定向修订」会存版本，pipeline/batch/auto/cowriter/manual
                // 全部入口直接整篇覆盖——重新生成一章即永久丢原稿。
                // 节流：同一路径 5 分钟内只备份一次（协同 2s 自动保存否则会刷爆版本库）。
                const backup = await this.backupBeforeOverwrite(req, oldRaw);
                if (!backup.ok) {
                    await this.saveRecoveryDraft(req, oldRaw);
                    throw new BackupBlockedError(
                        `覆盖前备份失败，已阻止覆盖原稿（${backup.reason ?? '未知原因'}）；`
                        + '本次生成内容已另存为旁路草稿，请检查 _versions 写入权限或磁盘空间后重试',
                    );
                }
            } catch (e) {
                if (e instanceof BackupBlockedError) throw e;
                // 存在 ≠ 可读取：读失败时无法保留 frontmatter，也无法创建覆盖前备份。
                // 必须 fail closed，不能把磁盘/权限异常当作新建并覆盖原稿。
                log.error('[BodyWriter] 读取既有正文失败，已阻止覆盖:', req.path, e);
                throw new Error(`读取既有正文失败，已阻止覆盖以保护原稿：${req.path}（${e instanceof Error ? e.message : String(e)}）`);
            }
        }

        if (!title && chapterName) {
            title = chapterName.replace(/^第[0-9一二三四五六七八九十百千]+[章章节集回]\s*/, '').trim();
        }

        // 3. 规整正文（先剥离模型自带的 frontmatter，避免 status/step_status 行落进正文）
        let body = normalizeBodyText(stripFrontmatterBlock(req.raw).body, contract, { stripTitle: true });

        // 3.1 碎片化后处理：把“一句一段”合并成自然段。只改段落边界，不改句子。
        const shouldNaturalize = req.naturalize
            ?? (req.writingMode !== 'manual' && req.writingMode !== 'co-writer');
        if (shouldNaturalize) {
            const naturalized = naturalizeBodyText(body, {
                indent: contract.indent,
                separator: contract.separator,
            });
            if (naturalized.mergedParagraphs > 0) {
                log.info(`[BodyWriter] 自然段重排：${naturalized.changes.join('；')}`);
            }
            body = naturalized.text;
        }

        // 4. 拼装：旧 frontmatter 原文 + 统一标题行 + 规整正文
        const titleLine = hasChapterNum ? `# 第${chapterNum}${chapterLabel}${title ? ` ${title}` : ''}\n\n` : '';
        // v4.25 修复：patch（step_template_*/归因字段）改为写前合成。写后靠 vault
        // 索引 getFile 再 processFrontmatter 的旧方案，刚写入的文件常拿不到 TFile，
        // patch 与 invariants 整体静默丢失。
        if (req.frontmatterPatch) {
            fmRaw = mergeFrontmatterRaw(fmRaw, req.frontmatterPatch);
        }
        const fmBlock = fmRaw.trim() ? `---\n${fmRaw.trim()}\n---\n\n` : '';
        const content = `${fmBlock}${titleLine}${body}\n`;

        // 4.5 待确认写入（2026-11-25）：只写旁路文件，原正文不动。
        // 采用动作由调用方用 pendingPath 的内容再调一次 write()（不带本字段）。
        if (req.requireConfirm) {
            const pendingPath = this.pendingPathOf(req.path);
            await fs.mkdir(this.dirOf(pendingPath));
            await fs.write(pendingPath, content);
            log.info(`[BodyWriter] 已写入待确认区（正文未修改）: ${pendingPath}`);
            return {
                path: req.path,
                created: false,
                body,
                wordCount: body.length,
                title,
                pendingPath,
            };
        }

        await fs.mkdir(this.dirOf(req.path));
        await fs.write(req.path, content);

        // 5. 统一写入不变量字段
        // P1-12（v4.27）：刚写入的文件可能还没进 vault 索引，getFile 一次拿不到 TFile。
        // 旧实现只有 if (file)，拿不到时 status/tags/word_count 整段静默丢弃。
        let file = await fs.getFile(req.path);
        for (let attempt = 0; !file && attempt < 3; attempt++) {
            await new Promise(r => window.setTimeout(r, 120));
            file = await fs.getFile(req.path);
        }
        if (!file) {
            log.warn(
                `[BodyWriter] 写入后未取到 TFile，不变量字段（status/tags/word_count/step_status）未写入: ${req.path}`,
            );
        } else {
            try {
                await this.getFrontmatter().processFrontmatter(file, (fm) => {
                    this.applyInvariants(fm, {
                        title, chapterName, volume: req.volume,
                        writingMode: req.writingMode, body,
                        // 校验必须带标题行：validateBodyGeneration 的「章节开头」规则要求 `^#`
                        contentForValidation: `${titleLine}${body}`,
                        truncated: req.truncated === true,
                        resetSettlement: req.resetSettlement === true,
                        minWords: req.minWords,
                    });
                    if (req.frontmatterPatch) {
                        Object.assign(fm, req.frontmatterPatch);
                    }
                });
            } catch (e) {
                log.warn('[BodyWriter] processFrontmatter 失败，正文已写入但元数据未更新:', e);
            }
        }

        const wordCount = body.length;

        // 通知工作台：正文已由其他入口改写（协同写作 / 批量 / 续写 / 自动写作）
        if (this.app) {
            try {
                this.app.workspace.trigger('novel-writer:body-written', { path: req.path });
            } catch (e) {
                log.warn('[BodyWriter] 广播 body-written 事件失败:', e);
            }
        }

        log.info(`[BodyWriter] ${req.writingMode} → ${req.path} (${wordCount} 字, ${existed ? '覆盖' : '新建'})`);
        return { path: req.path, created: !existed, body, wordCount, title };
    }

    /**
     * 写入不变量字段。
     * - status 不降级：settled 永远保持
     * - 正文达 complete 才标记 step_status=generated，否则撤销
     */
    private applyInvariants(
        fm: Record<string, unknown>,
        ctx: {
            title: string; chapterName: string; volume?: string;
            writingMode: BodyWritingMode; body: string; contentForValidation: string;
            truncated?: boolean; resetSettlement?: boolean; minWords?: number;
        },
    ): void {
        const prevStatus = typeof fm['status'] === 'string' ? fm['status'] : '';
        // 走唯一真源：旧版已完稿、别名已完成/done 也属于 settled，
        // 只认两个字面量会让历史章节在普通续写/协同保存时被降级成 written，
        // 进而让批量续跑把它当成未结算章节重复写入。
        const settled = !ctx.resetSettlement && isSettledStatus(prevStatus);

        // legacy「正文」+ 命名空间「nw/正文」双写（索引/查询用 nw/*，兼容旧逻辑用 legacy）
        fm['tags'] = Array.isArray(fm['tags'])
            ? Array.from(new Set([...(fm['tags'] as string[]), '正文', 'nw/正文']))
            : ['正文', 'nw/正文'];
        if (ctx.volume) fm['卷'] = ctx.volume;
        if (ctx.chapterName) fm['章'] = ctx.chapterName;
        if (ctx.title) fm['标题'] = ctx.title;
        fm['writing_mode'] = ctx.writingMode;
        fm['word_count'] = ctx.body.length;

        const minWords = Number.isFinite(ctx.minWords) && (ctx.minWords ?? 0) > 0 ? ctx.minWords : undefined;
        const level = validateStepResult(
            STEP_KEYS.BODY_GENERATION,
            ctx.contentForValidation,
            minWords === undefined ? undefined : { minWords },
        ).level;
        if (ctx.truncated) {
            // 截断内容即使字数/结尾恰好过关，也不能当完整正文：
            // 保住旧 status（settled 不降级），但正文只能是 draft。
            if (!settled) fm['status'] = 'draft';
            delete fm['step_status'];
            fm['step_truncated'] = true;
        } else if (level === 'complete') {
            delete fm['step_truncated'];
            fm['step_status'] = 'generated';
            if (!settled) fm['status'] = 'written';
        } else if (!settled) {
            delete fm['step_truncated'];
            if (!prevStatus || prevStatus === 'pending' || prevStatus === 'draft') {
                fm['status'] = 'draft';
            }
            if (fm['step_status'] === 'generated') delete fm['step_status'];
        } else {
            delete fm['step_truncated'];
        }

        // 采用待确认稿/整体替换：旧 settled 已失效，必须显式降级，
        // 否则工作台会继续把 QC/分析/结算显示为完成并跳过重跑。
        if (ctx.resetSettlement) {
            fm['status'] = ctx.truncated ? 'draft' : level === 'complete' ? 'written' : 'draft';
        }
    }

    /**
     * 覆盖前备份正文（P0-3）。只在「Obsidian 模式 + 旧文件非空 + 内容确有变化」时执行，
     * 且同一路径 5 分钟内最多一次（协同写作 2s 自动保存会反复进入这里）。
     * 备份失败**阻断覆盖**：把本次内容另存为旁路草稿并抛错，避免唯一原稿被静默替换。
     */
    private async backupBeforeOverwrite(req: BodyWriteRequest, oldRaw: string): Promise<{ ok: boolean; reason?: string }> {
        if (!this.app) return { ok: true };
        // 默认 true：只有显式传 false（导入/迁移全量替换）才跳过，否则 null/undefined 会把“默认备份”悄悄关掉
        if (req.backupBeforeOverwrite === false) return { ok: true };
        const oldBody = stripFrontmatterBlock(oldRaw).body.trim();
        if (!oldBody) return { ok: true };
        // 只有协同写作的 2s 自动保存需要节流；pipeline/manual/continue 等每次覆盖
        // 都必须留版本。旧实现按路径全局节流，5 分钟内第二次生成会跳过备份，
        // 刚被替换掉的正文将无版本可回滚。
        const throttle = req.writingMode === 'co-writer';
        const previous = backupStamp.get(req.path) || 0;
        if (throttle && Date.now() - previous < BACKUP_THROTTLE_MS) return { ok: true };
        const project = String(req.project || '').trim();
        // 路径里解析出的章号可能是 0（第0节/序章）：用 !== undefined 判存在，不能用 truthiness
        const parsedNum = this.parseChapterNum(req.path);
        const chapterName = req.chapterName
            || (parsedNum !== undefined ? `第${parsedNum}${req.chapterLabel || '章'}` : '');
        if (!project || !chapterName) return { ok: true };
        try {
            const service = new ChapterVersionService(this.app, new FileTxService(this.app));
            // 直接用刚读到的旧稿做备份：调用点已经为了保留 frontmatter 读过整章，
            // 这里再 read 一次等于每次保存多一次整章 I/O（协同自动保存会放大约 2 倍读盘）。
            await service.saveVersion(project, 'chapter', chapterName, req.path, oldRaw, {
                type: 'manual',
                note: `覆盖前自动备份（${req.writingMode}）`,
            });
            if (throttle) backupStamp.set(req.path, Date.now());
            log.info(`[BodyWriter] 覆盖前已备份正文版本: ${chapterName}`);
            return { ok: true };
        } catch (e) {
            // 失败不占节流窗口：下次写入仍会重试备份
            backupStamp.delete(req.path);
            log.warn('[BodyWriter] 覆盖前备份失败，已阻止覆盖:', e);
            return { ok: false, reason: e instanceof Error ? e.message : String(e) };
        }
    }

    /**
     * 备份失败时把「本次要写入的新内容」另存为旁路草稿（不覆盖原稿）。
     *
     * @param req - 写入请求
     * @param oldRaw - 覆盖前原稿（仅用于日志）
     */
    private async saveRecoveryDraft(req: BodyWriteRequest, oldRaw: string): Promise<void> {
        const recoveryPath = `${req.path.replace(/\.md$/, '')}.nw-recovery-${Date.now()}.txt`;
        try {
            await this.getFS().write(recoveryPath, req.raw);
            log.warn(`[BodyWriter] 已另存旁路草稿: ${recoveryPath}（原稿 ${oldRaw.length} 字未改动）`);
        } catch (e) { // silent-ok: 旁路草稿是最后兜底，失败时已无其他可写位置；原稿未被覆盖，故只记 error
            log.error('[BodyWriter] 旁路草稿写入也失败，本次内容仅在内存中:', e);
        }
    }

    private parseChapterNum(chapterName?: string): number | undefined {
        if (!chapterName) return undefined;
        const m = chapterName.match(CHAPTER_NUM_FROM_NAME);
        if (!m) return undefined;
        const n = parseInt(m[1], 10);
        return Number.isFinite(n) ? n : undefined;
    }

    private dirOf(path: string): string {
        const idx = path.lastIndexOf('/');
        return idx > 0 ? path.slice(0, idx) : '';
    }

    /**
     * 计算某正文路径对应的「待确认」文件路径。
     *
     * 放在同目录的 `.pending/` 下：正文与待确认文件同目录，
     * 项目移动/重命名时不会脱钩；且 `.pending` 以点开头，Obsidian 默认不索引，
     * 不会污染正文列表。
     *
     * @param path - 正文文件 vault 路径
     * @returns 待确认文件路径
     * @example
     * pendingPathOf('书A/03-大纲与章节/正文/第1卷/第1章_正文.md')
     * // '书A/03-大纲与章节/正文/第1卷/.pending/第1章_正文.md'
     */
    private pendingPathOf(path: string): string {
        const dir = this.dirOf(path);
        const name = dir ? path.slice(dir.length + 1) : path;
        return dir ? `${dir}/.pending/${name}` : `.pending/${name}`;
    }

    /**
     * 采用待确认内容：把待确认文件写回正文并删除待确认文件。
     *
     * 走完整 `write()` 流程（串行锁 / 备份 / 规整 / frontmatter 不变量），
     * 不做「直接复制文件」——否则会绕过 status/tags/word_count 的维护。
     *
     * @param pendingPath - `write({ requireConfirm: true })` 返回的待确认路径
     * @param overrides - 覆盖参数（如 chapterNum/writingMode）；path 由本方法从 pendingPath 反推
     * @returns 写入结果
     * @throws 待确认文件不存在时抛出
     * @example
     * const r = await writer.write({ ...req, requireConfirm: true });
     * if (r.pendingPath) await writer.adoptPending(r.pendingPath, { writingMode: 'batch' });
     */
    async adoptPending(pendingPath: string, overrides: Omit<BodyWriteRequest, 'path' | 'raw' | 'requireConfirm'> & { path?: string }): Promise<BodyWriteResult> {
        const fs = this.getFS();
        if (!(await fs.exists(pendingPath))) {
            throw new Error(`待确认文件不存在: ${pendingPath}`);
        }
        const raw = await fs.read(pendingPath);
        const targetPath = overrides.path || this.targetPathOfPending(pendingPath);
        const result = await this.write({
            ...overrides,
            path: targetPath,
            raw,
            requireConfirm: false,
            // 采用是整体替换：旧正文的结算结论不再成立
            resetSettlement: true,
        });
        // 采用路径单独广播，工作台据此失效 QC/分析/结算（body-written 仍会先触发）
        try {
            (this.app?.workspace as unknown as { trigger(name: string, data?: unknown): void } | undefined)
                ?.trigger('novel-writer:body-adopted', { path: targetPath });
        // silent-ok: 广播事件失败不影响正文写入
        } catch (e) {
            log.warn('[BodyWriter] failed to broadcast body-adopted event:', e);
        }
        // 采用成功后清理待确认文件（失败不阻塞主流程）
        try {
            await fs.delete(pendingPath);
        } catch (e) { // silent-ok: 正文已成功写入，残留待确认文件不影响正确性；抛错会让调用方误判采用失败
            log.warn(`[BodyWriter] 待确认文件清理失败（正文已采用）: ${pendingPath}`, e);
        }
        return result;
    }

    /**
     * 弃用待确认内容：只删除待确认文件，正文不动。
     *
     * @param pendingPath - 待确认文件路径
     * @returns 是否确实删除了文件（不存在时返回 false）
     * @example
     * await writer.discardPending(r.pendingPath);
     */
    async discardPending(pendingPath: string): Promise<boolean> {
        const fs = this.getFS();
        if (!(await fs.exists(pendingPath))) return false;
        await fs.delete(pendingPath);
        log.info(`[BodyWriter] 已弃用待确认内容: ${pendingPath}`);
        return true;
    }

    /**
     * 从待确认路径反推原正文路径（`.pending/xxx.md` → `xxx.md`）。
     *
     * @param pendingPath - 待确认路径
     * @returns 原正文路径
     * @example
     * targetPathOfPending('卷1/.pending/第1章_正文.md') // '卷1/第1章_正文.md'
     */
    targetPathOfPending(pendingPath: string): string {
        return pendingPath.replace(/\/\.pending\//, '/').replace(/^\.pending\//, '');
    }
}

/**
 * 生成正文文件的默认路径（与 v4 目录结构一致）。
 * 供批量/自动写作等没有现成路径的入口使用。
 */
/**
 * 顶层键行（非缩进、非序列项、非注释）；键名支持中文等任意字符。
 */
const PATCH_KEY_LINE = /^(?![ \t-])([^:#][^:]*)[ \t]*:/;

/**
 * 序列化 patch 值：字符串按 YAML 标量规则（必要时加双引号），其余走 JSON。
 * @param value - patch 值
 * @returns YAML 片段中的值文本
 */
function serializePatchValue(value: unknown): string {
    if (typeof value === 'string') return yamlScalar(value);
    if (value === undefined) return 'null';
    return JSON.stringify(value);
}

/**
 * 把 patch 合并进 frontmatter 原文（纯文本级）：已有键覆盖、新键按行追加。
 *
 * 键识别覆盖中文等任意顶层键（旧实现只认 ASCII，导致「涉及人物」永远匹配不到，
 * 第二次写同一章会追加出同名键，Obsidian 解析时报 Map keys must be unique）；
 * 覆盖时连同旧值续行（块状数组/块状映射）一起替换，避免残留孤儿缩进行。
 * 值序列化：字符串按 YAML 标量规则必要时加引号，数组/对象走 JSON（YAML 兼容）。
 * @param fmRaw - 原始 frontmatter
 * @param patch - 补丁
 * @returns 文本结果
 *
 * @example
 * ```ts
 * mergeFrontmatterRaw("title: 旧标题", { title: "新标题", status: "draft" });
 * ```
 */
export function mergeFrontmatterRaw(fmRaw: string, patch: Record<string, unknown>): string {
    const lines = String(fmRaw || '').split('\n');
    const values = new Map(Object.entries(patch));
    const pending = new Set(values.keys());
    const replaced = new Set<string>();
    const out: string[] = [];

    // 旧值的续行：缩进行的块状映射/数组，或顶格序列项（`- 沈砚`）
    const isContinuation = (line: string): boolean => /^[ \t]/.test(line) || /^-(?:[ \t]|$)/.test(line);
    const skipContinuation = (from: number): number => {
        let i = from;
        while (i < lines.length && isContinuation(lines[i])) i++;
        return i;
    };

    for (let i = 0; i < lines.length; i++) {
        const key = lines[i].match(PATCH_KEY_LINE)?.[1]?.trim();
        if (key && pending.has(key)) {
            out.push(`${key}: ${serializePatchValue(values.get(key))}`);
            pending.delete(key);
            replaced.add(key);
            i = skipContinuation(i + 1) - 1;
            continue;
        }
        if (key && replaced.has(key)) {
            // 历史遗留的同名重复键：连同它的块状值一起丢弃，收敛成一行
            i = skipContinuation(i + 1) - 1;
            continue;
        }
        out.push(lines[i]);
    }
    for (const key of pending) {
        out.push(`${key}: ${serializePatchValue(values.get(key))}`);
    }
    return out.join('\n');
}

/**
 * defaultBodyPath 函数。
 * @param project - 项目（路径或对象）
 * @param volumeNum - 卷编号
 * @param chapterNum - 章号
 * @param chapterName - 章节名
 * @returns 文本结果
 *
 * @example
 * ```ts
 * defaultBodyPath('长篇小说/书名', 1, 3, '试炼');
 * ```
 */
export function defaultBodyPath(project: string, volumeNum: number, chapterNum: number, chapterName?: string): string {
    if (volumeNum > 0) return pjBodyFile(project, volumeNum, chapterNum);
    return `${project}/${getChapterFileName(chapterName || `第${chapterNum}章`, CHAPTER_FILE_TYPES.body)}`;
}
