/**
 * inline-suggest.ts — 编辑器内联补全（2026-12-03，Obsidian `EditorSuggest`）
 *
 * 用户要求：在大纲/正文里输入 `@角色名` 自动补全设定卡、`#伏笔` 关联伏笔库、
 * `//` 触发 AI 续写建议。
 *
 * 为什么用 `EditorSuggest` 而不是弹窗：它是 Obsidian 原生建议弹层
 * （与 `[[` 链接、`@` 提及同一套交互），键盘可达、不动光标、不打断写作流。
 *
 * 三类触发：
 * - `@` → 设定卡（角色 / 地点 / 势力 / 物品），插入 `[[路径|名称]]` 链接
 * - `#` → 伏笔条目，插入名称（供结算时匹配）
 * - `//` → AI 续写，选中后把当前行交给协同写作引擎生成建议
 *
 * 设计约束：
 * - 只读检索，不写库；插入动作也只改动当前编辑器内容。
 * - 无活动项目时静默不弹（避免在无关笔记里误触发）。
 */
import {
    Editor,
    EditorPosition,
    EditorSuggest,
    EditorSuggestContext,
    EditorSuggestTriggerInfo,
    TFile,
    type App,
} from 'obsidian';
import { t } from '@/i18n';
import { createLogger } from '@/shared/logger';

const log = createLogger('InlineSuggest');

/** 一条补全候选项 */
export interface InlineSuggestion {
    /** 展示文本（含图标） */
    label: string;
    /** 插入到编辑器的文本 */
    insert: string;
    /** 次要说明（类型/摘要） */
    detail?: string;
}

/** 宿主提供的检索能力（由插件注入，便于单测替身） */
export interface InlineSuggestHost {
    /** 当前活动项目；空串表示没有项目 */
    getActiveProject(): string;
    /** 检索设定卡 */
    searchEntities(project: string, query: string, limit: number): Promise<InlineSuggestion[]>;
    /** 检索伏笔 */
    searchForeshadows(project: string, query: string, limit: number): Promise<InlineSuggestion[]>;
    /** 触发 AI 续写（currentLine 为光标所在段落） */
    requestContinuation(project: string, currentLine: string): Promise<string | null>;
    /**
     * 是否处于只读模式（2026-12-03 复核补：只读下不得插入正文）。
     * 返回 true 时 onTrigger 直接不弹——@/# 补全本身要改文档，同样受此限制。
     */
    isReadOnly?(): boolean;
}

/** 触发类型 */
type TriggerKind = 'entity' | 'foreshadow' | 'ai';

/**
 * 解析光标前的触发串。
 *
 * 纯函数，便于单测：给定光标前一行的文本，判断是否命中三类触发之一。
 *
 * @param lineBeforeCursor - 光标所在行、光标之前的文本
 * @returns 触发信息；未命中返回 null
 * @example
 * ```ts
 * parseTrigger('她看向 @林');   // { kind: 'entity', query: '林', start: 4, end: 6 }
 * parseTrigger('埋下 #玉佩');   // { kind: 'foreshadow', query: '玉佩', start: 3, end: 6 }
 * parseTrigger('//');          // { kind: 'ai', query: '', start: 0, end: 2 }
 * ```
 */
export function parseTrigger(lineBeforeCursor: string): {
    kind: TriggerKind;
    query: string;
    start: number;
    end: number;
} | null {
    const text = String(lineBeforeCursor ?? '');
    // AI 续写：行首或空白后的 `//`，不接受 `https://` 这类 URL
    const aiMatch = /(^|\s)(\/\/)(.*)$/.exec(text);
    if (aiMatch) {
        const start = text.length - aiMatch[2].length - aiMatch[3].length;
        return { kind: 'ai', query: aiMatch[3], start, end: text.length };
    }
    // 设定卡：`@` 后面跟非空白串（允许中文）
    const entityMatch = /(^|[\s（(【"“])@([^\s@#/]{0,40})$/.exec(text);
    if (entityMatch) {
        const start = text.length - entityMatch[2].length - 1;
        return { kind: 'entity', query: entityMatch[2], start, end: text.length };
    }
    // 伏笔：`#` 后面跟非空白串，排除 markdown 标题（`# ` 后带空格）与 `#标签` 之外的情况
    const foreshadowMatch = /(^|[\s（(【"“])#([^\s#@/]{1,40})$/.exec(text);
    if (foreshadowMatch) {
        const start = text.length - foreshadowMatch[2].length - 1;
        return { kind: 'foreshadow', query: foreshadowMatch[2], start, end: text.length };
    }
    return null;
}

/**
 * 编辑器内联建议器。
 *
 * 继承 Obsidian 的 `EditorSuggest`，由插件在 `onload` 时 `registerEditorSuggest` 注册。
 */
export class NovelInlineSuggest extends EditorSuggest<InlineSuggestion> {
    private readonly host: InlineSuggestHost;
    /**
     * 触发类型按「区间」记录（2026-12-03 复核补）。
     *
     * 旧实现用单个 activeKind 字段：getSuggestions 是异步的，用户在上一次检索
     * 未返回时又触发另一种（先 @ 再 #），第二次的 kind 会覆盖第一次，
     * 第一次的结果就按错误类型渲染。改为按光标位置键记录，取用时精确匹配。
     */
    private readonly kindByRange = new Map<string, TriggerKind>();
    /** AI 续写模式下缓存的生成结果（异步填回） */
    private aiCache = new Map<string, string>();
    /** 最近一次触发区间（selectSuggestion 只给 value/evt，需靠缓存定位替换范围） */
    private pendingRange: { start: EditorPosition; end: EditorPosition } | null = null;
    /** 最近一次触发的编辑器 */
    private pendingEditor: Editor | null = null;

    /**
     * @param app - Obsidian 应用
     * @param host - 检索宿主
     */
    constructor(app: App, host: InlineSuggestHost) {
        super(app);
        this.host = host;
    }

    /**
     * 判断是否弹出建议（Obsidian 每次输入/移动光标都会调用）。
     *
     * @param cursor - 光标位置
     * @param editor - 编辑器
     * @param file - 当前文件
     * @returns 触发信息或 null
     */
    onTrigger(
        cursor: EditorPosition,
        editor: Editor,
        file: TFile | null,
    ): EditorSuggestTriggerInfo | null {
        // 只对 Markdown 生效（排除 canvas/base 等非文本视图）
        if (file && file.extension !== 'md') return null;
        const lineBefore = editor.getLine(cursor.line).slice(0, cursor.ch);
        const hit = parseTrigger(lineBefore);
        if (!hit) return null;
        // 没有活动项目时不弹：避免在无关笔记里误触发
        if (!this.host.getActiveProject()) return null;
        // 2026-12-03 复核补：只读模式下不弹任何补全——
        // 三类触发最终都会改写当前文档（@/# 插入链接/名称，// 插入 AI 文本），
        // 只读语义下必须一致拦截，否则「只读」形同虚设。
        if (this.host.isReadOnly?.() === true) return null;
        const rangeKey = `${cursor.line}:${hit.start}`;
        this.kindByRange.set(rangeKey, hit.kind);
        // 只保留最近 20 个键，避免长会话累积
        if (this.kindByRange.size > 20) {
            const oldest = this.kindByRange.keys().next().value;
            if (oldest !== undefined) this.kindByRange.delete(oldest);
        }
        this.pendingRange = {
            start: { line: cursor.line, ch: hit.start },
            end: { line: cursor.line, ch: hit.end },
        };
        this.pendingEditor = editor;
        return {
            start: { line: cursor.line, ch: hit.start },
            end: { line: cursor.line, ch: hit.end },
            query: hit.query,
        };
    }

    /**
     * 获取候选项。
     *
     * @param context - 含 query 的上下文
     * @returns 候选列表
     */
    async getSuggestions(context: EditorSuggestContext): Promise<InlineSuggestion[]> {
        const project = this.host.getActiveProject();
        if (!project) return [];
        const query = String(context.query ?? '').trim();
        // 按本次上下文的起始位置取回触发类型（避免异步竞态串类型）
        const rangeKey = `${context.start.line}:${context.start.ch}`;
        const kind = this.kindByRange.get(rangeKey) ?? null;
        try {
            if (kind === 'entity') {
                return await this.host.searchEntities(project, query, 12);
            }
            if (kind === 'foreshadow') {
                return await this.host.searchForeshadows(project, query, 12);
            }
            if (kind === 'ai') {
                return await this.buildAiSuggestions(project, context);
            }
        } catch (error) {
            log.warn('[InlineSuggest] suggestion lookup failed:', error);
        }
        return [];
    }

    /**
     * AI 续写：把光标所在段落交给引擎，生成一条可直接插入的建议。
     *
     * 只生成一条——多条会挤占编辑器弹层且选择成本高；用户不满意可以再触发一次。
     *
     * @param project - 项目
     * @param context - 编辑器上下文
     * @returns 单条候选（失败返回空数组）
     */
    private async buildAiSuggestions(project: string, context: EditorSuggestContext): Promise<InlineSuggestion[]> {
        const editor = context.editor;
        const cursor = editor.getCursor();
        const line = editor.getLine(cursor.line) ?? '';
        const cacheKey = `${project}|${line}|${cursor.ch}`;
        const cached = this.aiCache.get(cacheKey);
        if (cached) {
            return [{ label: cached, insert: cached, detail: t('inlineSuggest.aiDetail') }];
        }
        const text = await this.host.requestContinuation(project, line);
        if (!text) return [];
        const cleaned = String(text).trim();
        if (!cleaned) return [];
        this.aiCache.set(cacheKey, cleaned);
        // 缓存上限：避免连续触发生成把内存撑大
        if (this.aiCache.size > 30) {
            const oldest = this.aiCache.keys().next().value;
            if (oldest !== undefined) this.aiCache.delete(oldest);
        }
        return [{ label: cleaned.slice(0, 120), insert: cleaned, detail: t('inlineSuggest.aiDetail') }];
    }

    /**
     * 渲染单个候选项。
     *
     * @param value - 候选
     * @param el - 容器
     */
    renderSuggestion(value: InlineSuggestion, el: HTMLElement): void {
        el.addClass('nw-inline-suggest-item');
        el.createDiv({ cls: 'nw-inline-suggest-label', text: value.label });
        if (value.detail) {
            el.createDiv({ cls: 'nw-inline-suggest-detail', text: value.detail });
        }
    }

    /**
     * 选中候选项：把触发串替换成插入文本。
     *
     * Obsidian 的 `selectSuggestion` 只给 (value, evt)，不重复给触发区间；
     * 因此 onTrigger 时把区间缓存下来，这里按缓存替换。
     *
     * @param value - 候选
     * @param _evt - 选择事件（未使用）
     */
    selectSuggestion(value: InlineSuggestion, _evt: MouseEvent | KeyboardEvent): void {
        const range = this.pendingRange;
        const editor = this.pendingEditor;
        this.pendingRange = null;
        this.pendingEditor = null;
        this.kindByRange.clear();
        if (!range || !editor) return;
        editor.replaceRange(value.insert, range.start, range.end);
    }
}
