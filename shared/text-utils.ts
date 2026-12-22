/**
 * text-utils.ts — 拆书/分析器共用的文本处理原语
 *
 * 此前 isChineseChar / splitParagraphs / splitSentences 在拆书引擎里各有
 * 10–16 份私有副本，正则与 Unicode 范围一致但维护分散：改一处漏十处。
 * 这里收口为共享函数；调用方改为导入后删私有副本。
 */

/**
 * 是否为 CJK 统一汉字（基本区 U+4E00–U+9FFF，与全部既有实现一致）
 *
 * @param char - 字符
 * @returns 是否成功
 */
export function isChineseChar(char: string): boolean {
    const code = char.charCodeAt(0);
    return code >= 0x4E00 && code <= 0x9FFF;
}

/**
 * 是否为英文单词首字符（用于词级计数）
 *
 * @param ch - 字符
 * @returns 是否成功
 */
export function isEnglishLetter(ch: string): boolean {
    return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z');
}

/**
 * 是否为数字字符
 *
 * @param ch - 字符
 * @returns 是否成功
 */
export function isDigit(ch: string): boolean {
    return ch >= '0' && ch <= '9';
}

/**
 * 按空行拆分段落（Pattern A：仅匹配 `\r?\n\r?\n`，与全部既有实现一致）。
 * 仅匹配完全一致的模式才收口；`\n\s*\n` 等宽松变体语义不同，不在此收口。
 * @param text - 文本内容
 * @returns 结果数组
 */
export function splitParagraphs(text: string): string[] {
    return String(text ?? '')
        .split(/\r?\n\r?\n/)
        .map(p => p.trim())
        .filter(p => p.length > 0);
}

/**
 * 按中英文句末标点拆句子（Pattern A：`[。！？!?]+`，与全部既有实现一致）
 *
 * @param text - 文本内容
 * @returns 结果数组
 */
export function splitSentences(text: string): string[] {
    return String(text ?? '')
        .split(/[。！？!?]+/)
        .filter(s => s.trim().length > 0);
}

/**
 * 章节标题行的识别模式（AR77 缺陷 224）。
 *
 * ## 为什么需要
 *
 * 实测《莽荒纪》（517 万字）：`splitParagraphs` 切出 114,001 段，
 * 其中 **1,548 段是纯章节标题**（「章节目录 第八章 应龙卫 第七章 离别前的师徒」），
 * 占 1.36%。这些段落被当成正文送去分析：
 * - 可读性：判成 `tell`（实测真实数据出现过）
 * - 节奏：算进段落时长分布
 * - 三线结构：标题里的人物名被当主线信号
 * - 人设：标题里的大写词被当角色候选
 *
 * `engine/text-segmenter.ts` 已有章节识别（`CHAPTER_PATTERNS`），
 * 但它只服务分块，`splitParagraphs` 的 18 个调用方都没享受到。
 *
 * ## 为什么单独一个函数
 *
 * 直接改 `splitParagraphs` 会改变 40+ 处调用的段落索引语义
 * （foreshadow 的 `firstAppearance.paragraphIndex` 依赖它）。
 * 拆解器等需要「跳过标题」的场景显式调用本函数。
 */
const CHAPTER_TITLE_PATTERNS: RegExp[] = [
    // 「章节目录 第一章 地府」——莽荒纪这类 txt 的目录行
    /^章节目录\s*第[一二三四五六七八九十百千万零〇0-9]+[章回节卷集篇]/,
    // 「第X章 标题」/「第X回」/「第X节」/「第X卷」/「第X集」/「第X篇」
    /^第[一二三四五六七八九十百千万零〇0-9]+[章回节卷集篇][\s\u3000:：、.．·\-—]*(?:.{0,30})$/,
    // 「Chapter 12」
    /^chapter\s+\d+/i,
    // 「第十二章标题」中间无空格
    /^第[一二三四五六七八九十百千万零〇0-9]+[章回节卷集篇][^\s\u3000]{1,30}$/,
];

/**
 * 是否为章节标题行（AR77 缺陷 224）。
 *
 * 判据是「整行就是标题」，不是「行里含第X章」：
 * - 长度 ≤ 50 字（真实标题都很短）
 * - 不含句末标点（。！？），否则是正文句
 *
 * @param line - 单行文本
 * @returns 是否章节标题
 */
export function isChapterTitleLine(line: string): boolean {
    const trimmed = String(line ?? '').trim();
    if (trimmed.length === 0 || trimmed.length > 50) return false;
    // 「章节目录」前缀是 txt 目录行的强特征，即使标题里带 ？！（「杀！杀！杀！」）
    // 也必然是标题，不受下面的句末标点规则限制。
    if (/^章节目录/.test(trimmed)) return true;
    // 其余形态：含句末标点的是正文，不是标题
    if (/[。！？!?]/.test(trimmed)) return false;
    // 含逗号/分号/冒号说明是多分句叙述，不是标题
    //（反例：「第一章的内容讲的是主角穿越到了异世界，他醒来时发现」）
    if (/[，,；;：]/.test(trimmed)) return false;
    for (const pattern of CHAPTER_TITLE_PATTERNS) {
        if (pattern.test(trimmed)) return true;
    }
    return false;
}

/**
 * 按空行拆段并跳过纯章节标题段（AR77 缺陷 224）。
 *
 * 只跳过「整段就是一行标题」的段落；标题后紧跟正文的混合段落保留
 * （删掉标题会丢失上下文，且会让索引错位）。
 *
 * @param text - 文本内容
 * @returns 段落数组（不含纯标题段）
 */
export function splitParagraphsWithoutTitles(text: string): string[] {
    return String(text ?? '')
        .split(/\r?\n\r?\n/)
        .map(p => p.trim())
        .filter(p => {
            if (p.length === 0) return false;
            // 只有单行且该行是标题 → 跳过
            const lines = p.split(/\r?\n/).filter(l => l.trim().length > 0);
            if (lines.length === 1 && isChapterTitleLine(lines[0])) return false;
            return true;
        });
}

/**
 * 句子区间（字符偏移，`end` 不含）。
 */
export interface SentenceSpan {
    /** 句子起始偏移 */
    start: number;
    /** 句子结束偏移（不含） */
    end: number;
}

/** 中文引号（对话/引用）开合 */
const QUOTE_OPEN = /[“「『‘]/;
const QUOTE_CLOSE = /[”」』’]/;
/** 句末标点 */
const SENTENCE_TERMINATOR = /[。！？；]/;
/** 引号内句末标点后向前找闭合引号的最大距离 */
const DEFAULT_QUOTE_LOOKAHEAD = 30;
/** 闭合引号后「归属语」最大长度（超过则不合并，避免把多句叙述并成超长句） */
const ATTRIBUTION_MAX_CHARS = 24;

/**
 * 引号感知的句界切分（AR77 缺陷 329）。
 *
 * ## 为什么需要
 *
 * 中文小说里对话句的句号在引号内：`“谢前辈。”纪宁连感激道。`。
 * 旧切分只认 `[。！？；\n]`，于是被切成：
 * - `“谢前辈。`
 * - `”纪宁连感激道。`
 *
 * 后果：
 * - 人名校验证据只剩半句 `“谢前辈。`，LLM 看不到「这是感谢语」的上下文；
 * - 对话 + 归属语（`“……”纪宁道。`）本是一句，被拆开后共现句丢失归属主语；
 * - 关系/性别/别名扫描把对白与叙述割裂，误判「句首主语」。
 *
 * ## 规则（有界前瞻，避免未闭合引号吞掉整章）
 *
 * 1. 换行总是结束句子（与旧行为一致）；
 * 2. 引号外的句末标点结束句子（吸收紧随其后的闭合引号）；
 * 3. 引号内的句末标点：向后最多 `lookahead` 字找闭合引号；
 *    - 找不到（引号未闭合/超长对白）→ 按旧行为在此结束；
 *    - 闭合引号后紧跟叙述（`”纪宁道`）→ 不结束，继续到下一个句末标点；
 *    - 闭合引号后是换行/结尾/引号 → 在此结束。
 *
 * @param text - 文本
 * @param lookahead - 引号内句末标点向后找闭合引号的最大字数
 * @returns 句子区间数组（按出现顺序，区间互不重叠且覆盖全部非空内容）
 * @example
 * ```ts
 * splitSentenceSpans('“谢前辈。”纪宁道。').map(s => 'x'.repeat(s.end - s.start));
 * // ['“谢前辈。”纪宁道。']
 * ```
 */
export function splitSentenceSpans(
    text: string,
    lookahead: number = DEFAULT_QUOTE_LOOKAHEAD,
): SentenceSpan[] {
    const source = String(text ?? '');
    const spans: SentenceSpan[] = [];
    if (!source) return spans;
    let start = 0;
    let i = 0;
    let depth = 0;
    const pushSpan = (from: number, to: number): void => {
        if (to > from && source.slice(from, to).trim().length > 0) spans.push({ start: from, end: to });
    };
    while (i < source.length) {
        const ch = source[i];
        if (ch === '\n') {
            pushSpan(start, i);
            start = i + 1;
            i += 1;
            depth = 0;
            continue;
        }
        if (QUOTE_OPEN.test(ch)) {
            depth += 1;
            i += 1;
            continue;
        }
        if (QUOTE_CLOSE.test(ch)) {
            if (depth > 0) depth -= 1;
            i += 1;
            continue;
        }
        if (SENTENCE_TERMINATOR.test(ch)) {
            if (depth === 0) {
                let end = i + 1;
                while (end < source.length && QUOTE_CLOSE.test(source[end])) end += 1;
                pushSpan(start, end);
                start = end;
                i = end;
                continue;
            }
            // 引号内句末标点：有界向前找闭合引号
            let close = -1;
            const limit = Math.min(source.length, i + 1 + lookahead);
            for (let k = i + 1; k < limit; k += 1) {
                if (QUOTE_CLOSE.test(source[k])) { close = k; break; }
                if (source[k] === '\n') break;
            }
            if (close === -1) {
                // 未闭合引号：退回旧行为（在此结束），避免吞掉后续大段文本
                pushSpan(start, i + 1);
                start = i + 1;
                i += 1;
                depth = 0;
                continue;
            }
            let after = close + 1;
            while (after < source.length && (source[after] === ' ' || source[after] === '\t' || source[after] === '\r')) after += 1;
            if (after >= source.length || source[after] === '\n' || QUOTE_OPEN.test(source[after]) || QUOTE_CLOSE.test(source[after])) {
                pushSpan(start, close + 1);
                start = close + 1;
                i = close + 1;
                depth = 0;
                continue;
            }
            // 闭合引号后紧跟叙述：只有「短归属语、且到下一个句末标点前没有新的开引号」
            // 才并入同一句（`“谢前辈。”纪宁连感激道。`）；否则在闭合引号处断开，
            // 避免把整段对话往来并成一个超长句（`“A。”B道：“C。”`）。
            let attrEnd = close + 1;
            let hasNewQuote = false;
            while (attrEnd < source.length && !SENTENCE_TERMINATOR.test(source[attrEnd]) && source[attrEnd] !== '\n') {
                if (QUOTE_OPEN.test(source[attrEnd])) { hasNewQuote = true; break; }
                attrEnd += 1;
            }
            if (hasNewQuote || attrEnd - close > ATTRIBUTION_MAX_CHARS) {
                pushSpan(start, close + 1);
                start = close + 1;
                i = close + 1;
                depth = 0;
                continue;
            }
            // 对话 + 归属语：同一句继续到归属语句末
            depth = 0;
            i = close + 1;
            continue;
        }
        i += 1;
    }
    pushSpan(start, source.length);
    return spans;
}

/**
 * 取包含指定偏移的句子区间（引号感知，AR77 缺陷 329）。
 *
 * 只对命中所在行做切分（行内长度有限），并按「文本引用 + 行范围」缓存上一次结果，
 * 避免对 500 万字全文逐次全量切分。同一段里连续命中同一行时直接命中缓存。
 *
 * @param text - 文本
 * @param index - 命中偏移
 * @param lookahead - 引号内句末标点向后找闭合引号的最大字数
 * @returns 句子区间（绝对偏移）；空行/越界返回 null
 * @example
 * ```ts
 * const t = '“谢前辈。”纪宁道。\n下一句。';
 * const s = sentenceSpanAt(t, 2);
 * // s.start = 0, s.end = 9（整句含归属语）
 * ```
 */
export function sentenceSpanAt(
    text: string,
    index: number,
    lookahead: number = DEFAULT_QUOTE_LOOKAHEAD,
): SentenceSpan | null {
    const source = String(text ?? '');
    if (!source || index < 0 || index >= source.length) return null;
    const lineStart = source.lastIndexOf('\n', index - 1) + 1;
    const nextNl = source.indexOf('\n', index);
    const lineEnd = nextNl === -1 ? source.length : nextNl;
    if (lineEnd <= lineStart) return null;
    // 1-entry 缓存：同一文本同一行连续查询免重复切分
    if (
        spanCache.text !== source
        || spanCache.lineStart !== lineStart
        || spanCache.lineEnd !== lineEnd
    ) {
        const line = source.slice(lineStart, lineEnd);
        const local = splitSentenceSpans(line, lookahead);
        spanCache.text = source;
        spanCache.lineStart = lineStart;
        spanCache.lineEnd = lineEnd;
        spanCache.spans = local.map(sp => ({ start: lineStart + sp.start, end: lineStart + sp.end }));
    }
    const spans = spanCache.spans ?? [];
    for (const sp of spans) {
        if (sp.start <= index && index < sp.end) return sp;
    }
    return null;
}

/** sentenceSpanAt 的单行切分缓存 */
const spanCache: {
    text: string | null;
    lineStart: number;
    lineEnd: number;
    spans: SentenceSpan[] | null;
} = { text: null, lineStart: -1, lineEnd: -1, spans: null };

/**
 * 把文本中的**整行章节目录/标题行**替换为等长空白（保留字符偏移）。
 *
 * ## 为什么需要（AR77 缺陷 314）
 *
 * `splitParagraphsWithoutTitles` 只服务按段拆分的统计，但角色拆解的大量
 * 句级扫描直接遍历**全文**：
 * - `collectPairContextsEvenly` / `recomputeGendersFromFullText` / 关系重建；
 * - 实测《莽荒纪》有 **1548 行** `章节目录 第X章 …`（含角色名的标题），
 *   它们被当成「同一句里有 纪宁 和 余薇」的真实共现，结果 LLM 关系分类
 *   的 3 条上下文里出现「章节目录 第七卷 第四十一章 余薇和纪宁（本卷终章）」。
 *
 * 用等长空白替换（不是删除）以保持所有字符偏移、`indexOf` 位置与行数不变，
 * 下游无需任何坐标换算。
 *
 * @param text - 文本内容
 * @returns 抹掉标题行后的文本（长度与原文本一致）
 * @example
 * blankChapterTitleLines('章节目录 第一章 地府\n纪宁点头。').slice(0, 5); // '     \u3000' 形状的空白
 */
export function blankChapterTitleLines(text: string): string {
    const source = String(text ?? '');
    if (!source) return '';
    let out = '';
    let lineStart = 0;
    for (let i = 0; i <= source.length; i += 1) {
        if (i < source.length && source[i] !== '\n') continue;
        const line = source.slice(lineStart, i);
        const title = isChapterTitleLine(line);
        if (title) {
            // 保留换行符，内容替换为等长空格
            out += line.replace(/[^\r]/g, ' ') + (i < source.length ? source[i] : '');
        } else {
            out += line + (i < source.length ? source[i] : '');
        }
        lineStart = i + 1;
    }
    return out;
}

