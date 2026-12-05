/**
 * mode-unit-writer.ts — 短篇「节」/ 剧本「集」的单元写作引擎
 *
 * 短篇/剧本此前只有骨架和原生 Markdown 编辑器：没有 AI、没有状态回写，
 * 进度永远停在 0。这里补齐「读上下文 → 生成/续写/改写 → 落盘 + 回写
 * status/word_count」这条最小闭环，界面部分在 unit-writer-controller。
 *
 * 纯逻辑（提示词、frontmatter 合并、字数统计）与磁盘 I/O 分离，
 * 通过 UnitFilePort 注入，便于在 Node 里直接测。
 */
import { BodyWriter } from './body-writer';
import type { App } from 'obsidian';
import { TFile } from 'obsidian';
import type { CreationMode } from '@/shared/creation-mode';
import { getCreationModeLabel } from '@/shared/creation-mode';
import { estimateTokens, getModelContextWindow } from '@/shared/token-estimator';
import { buildUnitPreciseContext } from '@/shared/unit-context-prompt';
import { recoverOverflow, type ContextCompressionMode } from './context/overflow-recovery';
import {
    listModeUnits,
    modeBodyDir,
    modeUnitDisplay,
    modeUnitFileName,
    parseModeUnitPath,
} from '@/shared/mode-content';
import { extractUnitOutlineSection } from '@/shared/mode-unit-outline';
import { loadModeRuntimeContext, modeOutlineLabel } from './mode-runtime';
import { collectModeInjection, type ModeInjectionDeps } from './mode-injection';
import { HUMAN_VOICE_SHORT } from './prompts/human-voice';
import { createLogger } from '@/shared/logger';
import { AI_TASK_PROFILES } from '@/shared/ai-task-profile';
import { PROTOCOL_LINES_INSTRUCTION, splitProtocolLines, validateProtocolLines, renderProtocolChecklist, type ProtocolLine } from '@/shared/protocol-lines';

import { ObsidianFrontmatter } from '@/shared/file-system-port';
const log = createLogger('ModeUnitWriter');

/**
 * 单元写作动作。
 */
export type UnitWriteAction = 'generate' | 'continue' | 'rewrite';

/**
 * 单元写作上下文。
 */
export interface UnitWriterContext {
    mode: CreationMode;
    project: string;
    unitNumber: number;
    unitName: string;
    unitPath: string;
    outlineSection: string;
    outlineDoc: string;
    storyDoc: string;
    /** 剧本分镜表（短篇/旧上下文可为空） */
    storyboardDoc?: string;
    /** 前期调研摘要 */
    preResearchDigest?: string;
    /** 人物/地点/势力/物品状态摘要 */
    entities?: string;
    /** 项目文笔风格摘录 */
    styleGuide?: string;
    /** 知识库 RAG 命中（可能为空） */
    knowledge?: string;
    /** 文笔指纹要点（可能为空） */
    fingerprints?: string;
    characters: string;
    previousTail: string;
    modeGuide: string;
    targetWords: number;
    existingBody: string;
    /** 关联查询结果（人物/关系/到期伏笔/近期事件；可空） */
    associationText?: string;
    /**
     * 正文上下文模块片段（专注模式 / 视角 / 衔接模式 / 内容侧重 / 节奏）。
     *
     * 2026-12-04 补：此前短篇/剧本单元写作完全绕过这套设置，
     * 用户在设置页改了专注模式或节奏，这里不生效——与续写弹窗是同一类分裂。
     * 由调用方用 `buildContextPrompt` + `buildGenerationOptionsPrompt` 拼好后传入，
     * 本文件只负责把它放进 system prompt。
     */
    contextModules?: string;
}

/**
 * 单元 AI 引擎接口。
 */
export interface UnitAIEngine {
    callAI(
        systemPrompt: string,
        userPrompt: string,
        model?: string,
        temperature?: number,
        maxTokens?: number,
        options?: { isWritingTask?: boolean; signal?: AbortSignal },
    ): Promise<{ content: string; error?: string }>;
    callAIAsyncIterator?(
        systemPrompt: string,
        userPrompt: string,
        model?: string,
        temperature?: number,
        maxTokens?: number,
        options?: { isWritingTask?: boolean; signal?: AbortSignal },
    ): AsyncGenerator<string, unknown, unknown>;
}

/**
 * 单元文件端口。
 */
export interface UnitFilePort {
    read(path: string): Promise<string>;
    write(path: string, content: string): Promise<void>;
    updateFrontmatter(path: string, patch: Record<string, unknown>): Promise<void>;
}

/**
 * 单元生成选项。
 */
export interface UnitGenerateOptions {
    model: string;
    maxTokens: number;
    instruction?: string;
    selection?: string;
    signal?: AbortSignal;
    onDelta?: (chunk: string) => void;
    /** 上下文溢出策略；默认 extractive */
    compressionMode?: ContextCompressionMode;
    /** 是否要求模型在正文末尾输出结构化协议行（设置项 structuredChangeLines） */
    structuredChangeLines?: boolean;
    /** 解析出的合法协议行回调；无协议行时回调空数组 */
    onProtocolLines?: (lines: ProtocolLine[]) => void;
}

// ============================================================
// 纯函数：frontmatter / 字数
// ============================================================

/**
 * 拆分 frontmatter 与正文。
 *
 * @param text - 文本内容
 * @returns {frontmatter,body}
 */
export function splitFrontmatter(text: string): { frontmatter: string; body: string } {
    const raw = String(text ?? '');
    const matched = raw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
    if (!matched) return { frontmatter: '', body: raw };
    return { frontmatter: matched[0], body: raw.slice(matched[0].length) };
}

function formatFrontmatterValue(value: unknown): string {
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (Array.isArray(value)) return `[${value.map(item => String(item)).join(', ')}]`;
    const text = String(value ?? '');
    if (!text) return '""';
    if (/^[^\s"'#:[\]{},&*!|>%@`][^:#]*$/.test(text)) return text;
    return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * 在原始文本上就地更新 frontmatter 字段；没有 frontmatter 时补一个
 *
 * @param raw - 原始
 * @param patch - 补丁
 * @returns 文本结果
 */
export function patchFrontmatterText(raw: string, patch: Record<string, unknown>): string {
    const source = String(raw ?? '');
    const { frontmatter, body } = splitFrontmatter(source);
    const entries = Object.entries(patch);
    if (entries.length === 0) return source;

    if (!frontmatter) {
        const lines = entries.map(([key, value]) => `${key}: ${formatFrontmatterValue(value)}`);
        return `---\n${lines.join('\n')}\n---\n\n${source}`;
    }

    const header = frontmatter.replace(/\r\n/g, '\n');
    const closingIndex = header.lastIndexOf('\n---');
    const head = header.slice(0, closingIndex);
    const tail = header.slice(closingIndex);
    const lines = head.split('\n');

    for (const [key, value] of entries) {
        const rendered = `${key}: ${formatFrontmatterValue(value)}`;
        const pattern = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:.*$`);
        const index = lines.findIndex(line => pattern.test(line));
        if (index >= 0) lines[index] = rendered;
        else lines.push(rendered);
    }

    return `${lines.join('\n')}\n${tail.slice(1)}${body}`;
}

/**
 * 正文字数：去掉 frontmatter、标题符号与空白后的字符数
 *
 * @param text - 文本内容
 * @returns 数值结果
 */
export function countUnitWords(text: string): number {
    const body = splitFrontmatter(text).body;
    return body
        .replace(/^#{1,6}\s*/gm, '')
        .replace(/[*_`>]/g, '')
        .replace(/\s+/g, '')
        .length;
}

// ============================================================
// 提示词
// ============================================================

/**
 * buildUnitPrompt 函数。
 * @param ctx - 上下文
 * @param action - 动作
 * @param options - 配置项
  * @returns string } 结果
 */
export function buildUnitPrompt(
    ctx: UnitWriterContext,
    action: UnitWriteAction,
    options: { instruction?: string; selection?: string; structuredChangeLines?: boolean } = {},
): { system: string; user: string } {
    const label = ctx.mode === 'script' ? '短剧剧本' : '短篇小说';
    const formatRule = ctx.mode === 'script'
        ? [
            '输出剧本格式：场次标题（日/夜 内/外 场景）、人物名、△动作/画面、对白；',
            '不要写小说化的心理描写与长段叙述，画面必须可拍。',
        ].join('\n')
        : [
            '输出自然段叙事，避免连续短句和提纲式罗列；',
            '对白与动作交替推进，每段都要有信息增量。',
        ].join('\n');

    const system = [
        `你是${label}写作引擎，正在写《${ctx.project}》的${ctx.unitName}。`,
        ctx.modeGuide,
        '写作要求：',
        '- 只输出正文，不要解释创作思路，不要复述大纲；',
        '- 严格遵守已给设定与人物关系，不新增关键设定；',
        ctx.previousTail
            ? '- 本章第一句必须承接【上一单元结尾】给出的人物/动作/对话，不要另起炉灶；'
            : '',
        ctx.mode === 'script'
            ? '- 本单元结尾留下推动下一集的钩子；'
            : '- 本单元结尾留下推动下一节的钩子；',
        ctx.mode === 'short' && ctx.unitNumber <= 3
            ? '- 本节属于「开篇三屏」：第一屏立人物/困境，第二屏升级冲突，第三屏抛出主悬念。'
            : '',
        formatRule,
        HUMAN_VOICE_SHORT,
        ctx.contextModules || '',
        options.instruction ? `本次额外要求：${options.instruction}` : '',
        options.structuredChangeLines ? PROTOCOL_LINES_INSTRUCTION : '',
    ].filter(Boolean).join('\n');

    // 精确注入优先：当前节/集全字段 + 当前场 + 本场分镜；解析失败回退整份注入
    const preciseUnitContext = buildUnitPreciseContext({
        mode: ctx.mode === 'script' ? 'script' : 'short',
        unitNumber: ctx.unitNumber,
        outlineText: ctx.outlineSection,
        storyDoc: ctx.storyDoc,
        storyboardText: ctx.storyboardDoc,
    });
    const contextBlock = [
        preciseUnitContext
            ? `【精确单元上下文】\n${preciseUnitContext}`
            : [
                ctx.outlineSection ? `【${modeOutlineLabel(ctx.mode)}】\n${ctx.outlineSection}` : '',
                ctx.storyDoc ? `【${ctx.mode === 'script' ? '场景圣经' : '故事核'}】\n${ctx.storyDoc}` : '',
                ctx.storyboardDoc ? `【分镜表】\n${ctx.storyboardDoc}` : '',
            ].filter(Boolean).join('\n\n'),
        ctx.preResearchDigest ? `【前期调研】\n${ctx.preResearchDigest}` : '',
        ctx.entities ? `【实体状态】\n${ctx.entities}` : '',
        ctx.styleGuide ? `【文笔风格】\n${ctx.styleGuide}` : '',
        ctx.knowledge ? `【参考知识】\n${ctx.knowledge}` : '',
        ctx.fingerprints ? `【文笔指纹】\n${ctx.fingerprints}` : '',
        ctx.characters ? `【人物】\n${ctx.characters}` : '',
        ctx.previousTail ? `【上一${ctx.mode === 'script' ? '集' : '节'}结尾】\n${ctx.previousTail}` : '',
        ctx.associationText ? `【关联信息】\n${ctx.associationText}` : '',
    ].filter(Boolean).join('\n\n');

    if (action === 'rewrite') {
        return {
            system,
            user: [
                contextBlock,
                '【待改写片段】',
                options.selection || '',
                '',
                '请改写上面这段正文：保留全部情节信息与人物关系，提升节奏、画面感与对白质量。',
                '只输出改写后的文本，不要解释，不要加标题。',
            ].filter(Boolean).join('\n'),
        };
    }

    if (action === 'continue') {
        return {
            system,
            user: [
                contextBlock,
                `【${ctx.unitName}已写正文】`,
                ctx.existingBody,
                '',
                `请从上面的结尾继续写${ctx.unitName}，约 ${ctx.targetWords} 字。`,
                '不要重复已写内容，不要写总结或“未完待续”。',
            ].join('\n'),
        };
    }

    return {
        system,
        user: [
            contextBlock,
            `【目标】写${ctx.unitName}，约 ${ctx.targetWords} 字。`,
            '从场景直接切入，不要写“本章讲述……”之类的导语。',
        ].filter(Boolean).join('\n'),
    };
}

// ============================================================
// 上下文读取
// ============================================================

async function readText(adapter: { exists(p: string): Promise<boolean>; read(p: string): Promise<string> }, path: string): Promise<string> {
    try {
        if (!(await adapter.exists(path))) return '';
        return await adapter.read(path);
    } catch {
        return '';
    }
}

/**
 * loadUnitWriterContext 函数。
 * @param app - Obsidian 应用实例
 * @param project - 项目（路径或对象）
 * @param mode - 模式
 * @param unitNumber - 单元号
 * @param injectionDeps - 知识库/指纹注入依赖（可选；缺省跳过注入）
  * @returns UnitWriterContext 实例
 */
export async function loadUnitWriterContext(
    app: App,
    project: string,
    mode: CreationMode,
    unitNumber: number,
    injectionDeps?: ModeInjectionDeps,
): Promise<UnitWriterContext> {
    const adapter = app.vault.adapter;
    const units = listModeUnits(app, project, mode);
    const unit = units.find(item => item.number === unitNumber);
    const unitName = unit?.unitName || modeUnitDisplay(unitNumber, mode);
    const unitPath = unit?.file?.path || `${modeBodyDir(project, mode)}/${modeUnitFileName(mode, unitNumber)}`;

    const runtime = await loadModeRuntimeContext(app, project, mode);
    const outlineDoc = runtime.outlineDoc;
    const storyDoc = runtime.storyDoc;
    const preResearch = runtime.preResearch;
    const characters = preResearch
        ? (preResearch.mode === 'script' ? preResearch.characters : preResearch.characterCore)
        : '';

    let previousTail = '';
    if (unitNumber > 1) {
        const previous = units.find(item => item.number === unitNumber - 1);
        const previousPath = previous?.file?.path
            || `${modeBodyDir(project, mode)}/${modeUnitFileName(mode, unitNumber - 1)}`;
        const previousText = await readText(adapter, previousPath);
        const body = splitFrontmatter(previousText).body.trim();
        previousTail = body.length > 800 ? body.slice(body.length - 800) : body;
    }

    const existingBody = splitFrontmatter(await readText(adapter, unitPath)).body;
    const outlineSection = extractUnitOutlineSection(outlineDoc, mode, unitNumber);
    const injection = await collectModeInjection(
        { ...(injectionDeps ?? {}), project },
        outlineSection || storyDoc,
    );

    return {
        mode,
        project,
        unitNumber,
        unitName,
        unitPath,
        outlineSection,
        outlineDoc,
        storyDoc,
        storyboardDoc: runtime.storyboardDoc,
        preResearchDigest: runtime.preResearchDigest,
        entities: runtime.entities,
        styleGuide: runtime.styleGuide,
        knowledge: injection.knowledge,
        fingerprints: injection.fingerprints,
        characters: String(characters || '').slice(0, 1500),
        previousTail,
        modeGuide: runtime.modeGuide,
        targetWords: runtime.targetWords,
        existingBody,
    };
}

// ============================================================
// 生成
// ============================================================

/**
 * 按动作取采样温度：改写沿用 rewrite 档，生成/续写用 body-generation 档。
 *
 * @param action - 单元写作动作
 * @returns 0–2 的采样温度
 * @example
 * temperatureFor('rewrite') // 0.6
 * temperatureFor('continue') // 0.8
 */
function temperatureFor(action: UnitWriteAction): number {
    return action === 'rewrite'
        ? AI_TASK_PROFILES.rewrite.temperature
        : AI_TASK_PROFILES['body-generation'].temperature;
}

/**
 * generateUnitText 函数。
 * @param ai - AI 实例
 * @param ctx - 上下文
 * @param action - 动作
 * @param options - 配置项
 * @returns 文本结果
 */
export async function generateUnitText(
    ai: UnitAIEngine,
    ctx: UnitWriterContext,
    action: UnitWriteAction,
    options: UnitGenerateOptions,
): Promise<string> {
    const { system, user } = buildUnitPrompt(ctx, action, {
        instruction: options.instruction,
        selection: options.selection,
        structuredChangeLines: options.structuredChangeLines,
    });
    // 单元写入过去没有预算闸门：超窗时整段拼进去，靠服务端截断。
    // 现在先抽取压缩，仍超则显式报错（不再静默丢内容）。
    const contextWindow = getModelContextWindow(options.model) || 128_000;
    const maxInput = Math.max(512, contextWindow - options.maxTokens - 500);
    let effectiveUser = user;
    if (estimateTokens(system, options.model) + estimateTokens(user, options.model) > maxInput) {
        const focusTerms = [ctx.characters, ctx.entities]
            .filter(Boolean)
            .join('\n')
            .match(/[\u4e00-\u9fff]{2,6}/g)?.slice(0, 12) ?? [];
        const recovered = await recoverOverflow({
            system,
            user,
            maxInputTokens: maxInput,
            focusTerms,
            modelId: options.model,
            mode: options.compressionMode ?? 'extractive',
        });
        effectiveUser = recovered.user;
    }
    const temperature = temperatureFor(action);
    // AR27：取消后底层流式接口按契约正常结束（返回 error:'aborted' 而非抛错），
    // 必须自己抛 AbortError；否则已流出的部分正文会被当成完整结果写成成果。
    const abortedError = (): Error => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        return error;
    };
    const callOptions = { isWritingTask: true, signal: options.signal };
    // 正文与协议行分离：只有用户开了 structuredChangeLines 才解析，且只产出
    // 「待确认清单」，绝不直接改数据表。
    const finish = (raw: string): string => {
        if (!options.structuredChangeLines) return raw.trim();
        const split = splitProtocolLines(raw);
        const { valid } = validateProtocolLines(split.lines);
        options.onProtocolLines?.(valid);
        return split.body.trim();
    };

    if (options.onDelta && typeof ai.callAIAsyncIterator === 'function') {
        let accumulated = '';
        try {
            const stream = ai.callAIAsyncIterator(system, effectiveUser, options.model, temperature, options.maxTokens, callOptions);
            for await (const chunk of stream) {
                if (options.signal?.aborted) {
                    const error = new Error('aborted');
                    error.name = 'AbortError';
                    throw error;
                }
                if (!chunk) continue;
                accumulated += chunk;
                options.onDelta(chunk);
            }
            if (options.signal?.aborted) throw abortedError();
            if (accumulated.trim()) return finish(accumulated);
        } catch (e) {
            if ((e as { name?: string })?.name === 'AbortError') throw e;
            log.warn('[单元写作] 流式生成失败，回退到一次性调用:', e);
        }
    }

    if (options.signal?.aborted) throw abortedError();
    const response = await ai.callAI(system, effectiveUser, options.model, temperature, options.maxTokens, callOptions);
    if (response.error) {
        // 取消引发的一次性调用错误也归为 AbortError，控制器据此走「已取消」而非「失败」。
        if (options.signal?.aborted && response.error === 'aborted') throw abortedError();
        throw new Error(response.error);
    }
    const content = (response.content || '').trim();
    if (!content) throw new Error('模型返回为空，请重试或更换模型');
    options.onDelta?.(content);
    return finish(content);
}

// ============================================================
// 落盘
// ============================================================

/**
 * 单元保存选项。
 */
export interface SaveUnitOptions {
    markWritten?: boolean;
    title?: string;
    /** 已校验的协议行；有值时另写「<正文名>.协议行待确认.md」清单 */
    protocolLines?: ProtocolLine[];
}

/**
 * saveUnitBody 函数。
 * @param port - 端口
 * @param path - 路径
 * @param bodyText - 正文文本
 * @param options - 配置项
  * @returns number }> 结果
 */
export async function saveUnitBody(
    port: UnitFilePort,
    path: string,
    bodyText: string,
    options: SaveUnitOptions = {},
): Promise<{ words: number }> {
    const existing = await port.read(path);
    const { frontmatter } = splitFrontmatter(existing);
    const normalizedBody = String(bodyText ?? '').replace(/\r\n/g, '\n');
    const content = `${frontmatter}${frontmatter && !normalizedBody.startsWith('\n') ? '\n' : ''}${normalizedBody}`;
    await port.write(path, content);

    const words = countUnitWords(normalizedBody);
    const patch: Record<string, unknown> = { word_count: words };
    if (options.markWritten) patch.status = 'written';
    if (options.title) patch['标题'] = options.title;
    await port.updateFrontmatter(path, patch);
    if (options.protocolLines && options.protocolLines.length > 0) {
        const checklistPath = path.replace(/\.md$/i, '') + '.协议行待确认.md';
        const chapterName = path.split('/').pop()?.replace(/\.md$/i, '') || path;
        await port.write(checklistPath, renderProtocolChecklist(options.protocolLines, chapterName));
    }
    return { words };
}

/**
 * 创建基于 Obsidian 的文件端口。
 *
 * @param app - Obsidian 应用实例
 * @returns 文件端口
 */
/**
 * 创建基于 BodyWriter 的单元文件端口（C1：单元写入与长篇共用一套管道）。
 *
 * 复用 BodyWriter 的：格式契约规整、覆盖前版本备份、写锁、不变量（状态不降级）、写入广播。
 *
 * @param app - Obsidian 应用
 * @param options - 项目、模式与可选 writer 注入（测试用）
 * @returns 文件端口
 */
export function createBodyWriterUnitFilePort(
    app: App,
    options: { project: string; mode: 'short' | 'script'; writer?: { write(req: import('./body-writer').BodyWriteRequest): Promise<unknown> } },
): UnitFilePort {
    const writer = options.writer ?? new BodyWriter({ app });
    return {
        read: async (path: string) => {
            const file = app.vault.getAbstractFileByPath(path);
            if (!(file instanceof TFile)) return '';
            return app.vault.read(file);
        },
        write: async (path: string, content: string) => {
            // 单元文件是 `第01节.md` / `第01集.md`：不传章身份时 BodyWriter
            // 既不会做覆盖前版本备份，也会把骨架里的 `# 第1节` 标题剥掉不补回。
            // 单元路径解析必须与 listModeUnits / 正文明细共用同一口径
            const parsedUnit = parseModeUnitPath(path, options.mode);
            const chapterNum = parsedUnit?.number;
            const chapterLabel = options.mode === 'short' ? '节' : '集';
            await writer.write({
                path,
                raw: content,
                writingMode: 'unit',
                project: options.project,
                naturalize: options.mode === 'short',
                ...(chapterNum !== undefined ? {
                    chapterNum,
                    chapterName: `第${chapterNum}${chapterLabel}`,
                    chapterLabel,
                } : {}),
            });
        },
        updateFrontmatter: async (path: string, patch: Record<string, unknown>) => {
            const file = app.vault.getAbstractFileByPath(path);
            if (!(file instanceof TFile)) return;
            await new ObsidianFrontmatter(app).processFrontmatter(file, (fm) => { Object.assign(fm, patch); });
        },
    };
}

/**
 * 创建基于 Obsidian 的单元文件端口（绕过 BodyWriter 的旧路径，仅保留给读取/兼容场景）。
 *
 * @param app - Obsidian 应用
 * @returns 文件端口
 */
export function createObsidianUnitFilePort(app: App): UnitFilePort {
    const adapter = app.vault.adapter;
    return {
        read: async (path: string) => {
            if (!(await adapter.exists(path))) return '';
            return adapter.read(path);
        },
        write: async (path: string, content: string) => {
            const file = app.vault.getAbstractFileByPath(path);
            if (file instanceof TFile) await app.vault.modify(file, content);
            else await app.vault.create(path, content);
        },
        updateFrontmatter: async (path: string, patch: Record<string, unknown>) => {
            const file = app.vault.getAbstractFileByPath(path);
            if (!(file instanceof TFile)) return;
            await new ObsidianFrontmatter(app).processFrontmatter(file, (fm) => { Object.assign(fm, patch); });
        },
    };
}

/**
 * 改写结果的应用守卫：目标区间原文变了就拒绝，避免覆盖用户新输入
 *
 * @param currentText - 当前文本
 * @param selection - 选区
 * @returns 是否成功
 */
export function canApplyRewrite(
    currentText: string,
    selection: { start: number; end: number; originalText: string },
): boolean {
    if (selection.start < 0 || selection.end > currentText.length || selection.start > selection.end) return false;
    return currentText.slice(selection.start, selection.end) === selection.originalText;
}

/**
 * 单元标题。
 *
 * @param ctx - 上下文
 * @returns 标题
 */
export function unitTitleOf(ctx: UnitWriterContext): string {
    return `${getCreationModeLabel(ctx.mode)} · ${ctx.unitName}`;
}
