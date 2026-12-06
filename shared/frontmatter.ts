/** Frontmatter 解析工具 — 被 ui/ 和 engine/ 共享 */

/** Markdown 内容结构（带章节层级信息） */
export interface MarkdownContent {
    raw: string;
    sections: MarkdownSection[];
}

/**
 * MarkdownSection 类型定义。
 */
export interface MarkdownSection {
    title: string;
    level: number;
    content: string[];
}

/** frontmatter 块提取结果 */
export interface FrontmatterBlock {
    /** frontmatter 内部文本（不含 --- 分隔行） */
    inner: string;
    /** 去掉 frontmatter 块后的正文（原样保留，含其后的换行） */
    body: string;
}

/**
 * frontmatter 块边界正则（容忍 BOM / CRLF / 闭合行尾随空格）。
 *
 * 外部编辑器/Windows 保存的 frontmatter 起始行可能带 BOM，闭合行可能带尾随空格。
 * 全仓凡需要识别 frontmatter 边界的地方都复用本正则，避免各自维护 LF-only 版本。
 */
export const FRONTMATTER_BLOCK_PATTERN = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/**
 * 从 Markdown 内容中提取 frontmatter 块（容忍 BOM / CRLF / 闭合行尾随空格）。
 *
 * 供需要自行解析 YAML 值类型的调用方（如仓储层 FrontmatterSerializer）复用，
 * 保证 frontmatter 边界判定只有一处真源。
 * @param content - Markdown 原文
 * @returns frontmatter 块与正文；无 frontmatter 时返回 null
 */
export function extractFrontmatterBlock(content: string): FrontmatterBlock | null {
    const match = content.match(FRONTMATTER_BLOCK_PATTERN);
    if (!match) return null;
    return { inner: match[1], body: content.slice(match[0].length) };
}

/**
 * 从 Markdown 文件内容中解析 YAML frontmatter 为键值对象
 *
 * @param content - 内容
 * @returns 映射结果
 */
export function parseFrontmatter(content: string): Record<string, string> {
    const fm = content.match(FRONTMATTER_BLOCK_PATTERN);
    if (!fm) return {};

    const result: Record<string, string> = {};
    const lines = fm[1].split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const match = line.match(/^([^:]+):\s*(.*)$/);
        if (match) {
            const key = match[1].trim();
            let value = match[2].trim();
            // 跨行值：当前值为空时检查下一行是否不含冒号（AI 生成的文件常见格式）
            if (!value && i + 1 < lines.length) {
                const nextLine = lines[i + 1];
                if (nextLine && !nextLine.includes(':')) {
                    value = nextLine.trim();
                    i++;
                }
            }
            if (value.startsWith('"') && value.endsWith('"')) {
                value = value.slice(1, -1);
            }
            result[key] = value;
        }
    }

    return result;
}

/**
 * 将 Markdown 内容解析为 raw + sections 结构（与 context-manager 的实现一致）
 *
 * @param content - 内容
  * @returns MarkdownContent 实例
 */
export function parseMarkdownContent(content: string): MarkdownContent {
    const lines = content.split('\n');
    const sections: MarkdownSection[] = [];
    let currentSection: MarkdownSection = { title: '', level: 0, content: [] };

    for (const line of lines) {
        if (line.startsWith('#')) {
            if (currentSection.title) {
                sections.push(currentSection);
            }
            currentSection = {
                title: line.replace(/^#+\s*/, ''),
                level: line.match(/^#+/)?.[0]?.length || 1,
                content: []
            };
        } else {
            currentSection.content.push(line);
        }
    }

    if (currentSection.title) {
        sections.push(currentSection);
    }

    return { raw: content, sections };
}

/**
 * frontmatter 写入护栏：历史数据里可能出现同名重复键
 * （旧版 `updateFrontmatterField` 对空值行 `key:` 匹配失败后又在顶部插入同名键）。
 * Obsidian 的 processFrontMatter 解析 YAML 时会抛
 * `Map keys must be unique`，导致结算等写操作整体失败。
 */

const FM_BLOCK = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
// 顶层键：排除缩进行、注释、序列项（`- name: a` 不是键）与空行
const TOP_LEVEL_KEY = /^(?![ \t-])([^:#][^:]*)[ \t]*:/;

/**
 * 去除 frontmatter 中的重复顶层键：保留首次出现，丢弃后续重复。
 * frontmatter 之外的正文不动；缩进行（列表/嵌套）不视为键。
 *
 * @param content - 完整 Markdown 文本
 * @returns 去重后的文本（无 frontmatter 或无重复时原样返回）
 */
export function dedupeFrontmatterKeys(content: string): string {
    const match = content.match(FM_BLOCK);
    if (!match) return content;

    const eol = match[0].includes('\r\n') ? '\r\n' : '\n';
    const lines = match[1].split(/\r?\n/);
    const seen = new Set<string>();
    const kept: string[] = [];
    let removed = 0;
    for (const line of lines) {
        const keyMatch = line.match(TOP_LEVEL_KEY);
        if (keyMatch) {
            const key = keyMatch[1].trim();
            if (seen.has(key)) {
                removed++;
                continue;
            }
            seen.add(key);
        }
        kept.push(line);
    }

    if (removed === 0) return content;
    const rest = content.slice(match[0].length);
    return `---${eol}${kept.join(eol)}${eol}---${eol}${rest}`;
}

/**
 * 设置 frontmatter 顶层键的值（字符串/数字/布尔）。
 *
 * 与旧的字符串级 `updateFrontmatterField` 相比：
 * - 空值行 `key:` 也能命中（旧正则要求冒号后至少 1 个字符，命中失败后会在
 *   顶部再插一个同名键，制造重复）；
 * - 已有重复键时会收敛成一行，而不是继续追加；
 * - 不存在时插入到 frontmatter 开头。
 *
 * @param content - 完整 Markdown 文本
 * @param key - 顶层键名
 * @param value - 写入值（原样序列化，不做引号处理）
 * @returns 更新后的文本
 */
/**
 * 把值序列化为 YAML 标量。
 *
 * 裸值里出现 `: `、` #`、换行或以 `# [ { * & ! | > @` 等开头时会产生
 * 非法 YAML 或提前闭合 frontmatter；这类值统一用 JSON 双引号形式。
 *
 * @param value - 原始值
 * @returns YAML 标量文本
 */
export function yamlScalar(value: string | number | boolean): string {
    if (typeof value !== 'string') return String(value);
    const risky = value === ''
        // eslint-disable-next-line no-control-regex -- YAML 标量不能含控制字符
        || /[\r\n\u0000-\u001f]/.test(value)
        || "#{}*&!|>@`'\"?%,[]-".includes(value.charAt(0))
        || /:\s|:\s*$|\s#/.test(value)
        || /^(?:---|\.\.\.)$/.test(value)
        || /^(?:true|false|null|~)$/i.test(value)
        || /^[-+]?\d+(?:\.\d+)?$/.test(value);
    return risky ? JSON.stringify(value) : value;
}

/**
 * 设置 frontmatter 顶层键的值（字符串/数字/布尔）。
 *
 * 与旧的字符串级 `updateFrontmatterField` 相比：
 * - 空值行 `key:` 也能命中（旧正则要求冒号后至少 1 个字符，命中失败后会在
 *   顶部再插一个同名键，制造重复）；
 * - 已有重复键时会收敛成一行，而不是继续追加；
 * - 不存在时插入到 frontmatter 开头；
 * - 值按 YAML 标量序列化，避免 `$&`/`: `/换行破坏 frontmatter。
 *
 * @param content - 完整 Markdown 文本
 * @param key - 顶层键名
 * @param value - 写入值
 * @returns 更新后的文本
 */
export function setFrontmatterValue(content: string, key: string, value: string | number | boolean): string {
    const fm = content.match(FM_BLOCK);
    if (!fm) return content;
    // 键名来自代码常量；含冒号/换行会写出非法 YAML，直接拒绝
    if (!key.trim() || /[\r\n:]/.test(key)) return content;

    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // 不带 g：逐行 test 时 lastIndex 会跨行推进，导致漏判重复键
    const keyLine = new RegExp(`^[ \t]*${escaped}[ \t]*:.*$`, 'm');
    const eol = fm[0].includes('\r\n') ? '\r\n' : '\n';
    const lines = fm[1].split(/\r?\n/);
    const newLine = `${key}: ${yamlScalar(value)}`;
    let replaced = false;
    const out: string[] = [];
    for (const line of lines) {
        if (keyLine.test(line)) {
            if (!replaced) {
                out.push(newLine);
                replaced = true;
            }
            // 其余同名重复行直接丢弃
            continue;
        }
        out.push(line);
    }
    if (!replaced) out.unshift(newLine);

    // 函数式替换：新值里的 `$&`/`$'` 不会被 String.replace 当替换模式展开
    return content.replace(FM_BLOCK, () => `---${eol}${out.join(eol)}${eol}---${eol}`);
}


/**
 * 判断一行是否是 frontmatter 中某个键的「续行」（块状值）：缩进行或顶格序列项。
 * @param line - frontmatter 内的一行
 * @returns 是否为续行
 */
export function isYamlContinuationLine(line: string): boolean {
    return /^[ \t]/.test(line) || /^-(?:[ \t]|$)/.test(line);
}

/**
 * 设置 frontmatter 顶层键的数组值（YAML 流式序列，如 `涉及人物: ["甲","乙"]`）。
 *
 * 与旧的「键行 + `  - ` 块」正则替换相比：
 * - 内联数组 `涉及人物: ["甲"]`、块状数组、空值行都能命中（旧实现只认块状，
 *   BodyWriter 写出的内联格式永远匹配不到，新增涉及人物被静默丢弃）；
 * - 覆盖时连同旧值续行一起替换，不留孤儿 `  - 旧值` 行；
 * - 历史重复键收敛为一行。
 * @param content - 完整 Markdown 文本
 * @param key - 顶层键名
 * @param values - 数组值
 * @returns 更新后的文本（无 frontmatter 时原样返回）
 */
export function setFrontmatterArray(content: string, key: string, values: string[]): string {
    const fm = content.match(FM_BLOCK);
    if (!fm) return content;
    if (!key.trim() || /[\r\n:]/.test(key)) return content;

    // 缺陷 116（写侧防御）：调用方可能传进「已经是 YAML 数组字面量」的字符串
    // （如 `['["人物","nw/实体/人物"]']`），旧实现直接 JSON.stringify 会再包一层，
    // 反复写入累积成 `[[[[人物, nw/实体/人物]]]]`。这里递归展平 + 去 YAML 残留字符，
    // 保证落盘的永远是扁平字符串数组。
    const flatten = (input: unknown): string[] => {
        const out: string[] = [];
        const walk = (value: unknown): void => {
            if (value === null || value === undefined) return;
            if (Array.isArray(value)) { for (const item of value) walk(item); return; }
            if (typeof value === 'object') return;
            let text = String(value).trim();
            if (!text) return;
            // 缺陷 116：先尝试按 JSON 数组解析（`["人物", "nw/实体/人物"]` 这类 YAML 残留）
            if (/^\[[\s\S]*\]$/.test(text)) {
                try {
                    const parsed = JSON.parse(text);
                    if (Array.isArray(parsed)) { walk(parsed); return; }
                } catch { /* silent-ok: 非严格 JSON，走下面的逗号切分 */ }
            }
            // 剥掉外层方括号与首尾引号后再按逗号切
            text = text.replace(/^\[|\]$/g, '').trim();
            if (!text) return;
            for (const part of text.split(',')) {
                const tag = part.trim().replace(/^["']|["']$/g, '').trim();
                if (tag) out.push(tag);
            }
        };
        walk(input);
        return Array.from(new Set(out));
    };
    const safeValues = flatten(values);

    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const keyLine = new RegExp(`^${escaped}[ \\t]*:`);
    const eol = fm[0].includes('\r\n') ? '\r\n' : '\n';
    const lines = fm[1].split(/\r?\n/);
    const newLine = `${key}: ${JSON.stringify(safeValues)}`;
    const out: string[] = [];
    let replaced = false;
    let skipping = false;
    for (const line of lines) {
        if (skipping) {
            if (isYamlContinuationLine(line)) continue;
            skipping = false;
        }
        if (keyLine.test(line)) {
            if (!replaced) {
                out.push(newLine);
                replaced = true;
            }
            // 其余同名重复行连同其续行一起丢弃，收敛成一行
            skipping = true;
            continue;
        }
        out.push(line);
    }
    if (!replaced) out.unshift(newLine);
    return content.replace(FM_BLOCK, () => `---${eol}${out.join(eol)}${eol}---${eol}`);
}
