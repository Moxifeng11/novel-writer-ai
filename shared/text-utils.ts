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

