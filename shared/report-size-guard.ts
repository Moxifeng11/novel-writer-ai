/**
 * report-size-guard.ts — 拆解报告体积保护（AR77 缺陷 235）
 *
 * ## 为什么需要
 *
 * 八个拆解器都把**全量分析数据** JSON 序列化进 Markdown 的 frontmatter：
 *
 * ```ts
 * const content = `---\n${frontmatter}\n---\n\n${body}`;
 * ```
 *
 * 数据量随书的规模线性增长，实测《莽荒纪》（366 万字）：
 *
 * | 报告 | 大小 | 主要来源 |
 * |---|---|---|
 * | 节奏分析.md | **3,764,603 字节**（97,304 行） | `emotionPoints` 9 万+ 条 |
 * | 结构拆解.md | 867,801 字节 | `rhythmUnits` 56 万字符 + `narrativeTemporality` 12 万 |
 * | 人设提取.md | 854,970 字节 | `characters` 40 万字符 + `relations` 11 万 |
 * | 可读性分析.md | 8,708 字节 | 数据量小 |
 * | 商业价值.md | 8,254 字节 | 数据量小 |
 *
 * 后果：
 * 1. **Obsidian 卡顿** —— 每次打开/搜索/解析 frontmatter 都要处理几 MB JSON
 * 2. **报告不可读** —— 用户看到的是 JSON，不是分析结论
 * 3. **生成慢** —— 节奏分析耗时 2,872,051ms（47.9 分钟），大部分在序列化+写盘
 *
 * ## 本模块的做法
 *
 * 在写入前检查 frontmatter 体积；超限时**用摘要替换超大的数组字段**，
 * 并附上「完整数据已截断」的说明。正文（body）保留可读的 Top-N 表格。
 *
 * 阈值取 128KB：超过这个量的 frontmatter 已明显影响 Obsidian 解析，
 * 而正常报告（可读性/商业）只有 8KB 左右。
 */

/** frontmatter 体积上限（字节） */
export const MAX_FRONTMATTER_BYTES = 128 * 1024;

/** 单个数组字段最多保留几项 */
export const MAX_ARRAY_ITEMS_IN_FRONTMATTER = 50;

/**
 * 把超大数组字段替换为「计数 + 前 N 项」。
 *
 * @param value - 字段值
 * @param fieldName - 字段名（用于摘要里的说明）
 * @returns 截断后的值
 */
function truncateArray(value: unknown[], fieldName: string): unknown {
    if (value.length <= MAX_ARRAY_ITEMS_IN_FRONTMATTER) return value;
    return {
        __truncated: true,
        __total: value.length,
        __kept: MAX_ARRAY_ITEMS_IN_FRONTMATTER,
        __note: `${fieldName} 共 ${value.length} 项，frontmatter 仅保留前 ${MAX_ARRAY_ITEMS_IN_FRONTMATTER} 项（体积保护）`,
        items: value.slice(0, MAX_ARRAY_ITEMS_IN_FRONTMATTER),
    };
}

/**
 * 递归裁剪对象里的超大数组（深度 3 层足够覆盖现有报告结构）。
 *
 * @param obj - 待裁剪对象
 * @param depth - 当前深度
 * @returns 裁剪后的对象
 */
function shrinkDeep(obj: unknown, depth = 0): unknown {
    if (depth > 3) return obj;
    if (Array.isArray(obj)) {
        const items = obj.map(v => shrinkDeep(v, depth + 1));
        return items.length > MAX_ARRAY_ITEMS_IN_FRONTMATTER
            ? truncateArray(items, 'array')
            : items;
    }
    if (obj && typeof obj === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
            if (Array.isArray(v) && v.length > MAX_ARRAY_ITEMS_IN_FRONTMATTER) {
                out[k] = truncateArray(v.map(x => shrinkDeep(x, depth + 1)), k);
            } else {
                out[k] = shrinkDeep(v, depth + 1);
            }
        }
        return out;
    }
    return obj;
}

/**
 * 对 frontmatter 对象做体积保护。
 *
 * ## 处理顺序
 *
 * 1. 先序列化看体积；未超限直接返回原对象（零改动）
 * 2. 超限则递归裁剪超大数组（保留前 50 项 + 计数说明）
 * 3. 裁剪后仍超限 → 只保留标量字段 + 一个 `__oversize` 标记
 *
 * @param data - frontmatter 数据对象
 * @returns 可直接 JSON.stringify 的安全对象
 * @example
 * ```ts
 * const safe = guardFrontmatterSize({ emotionPoints: new Array(90000).fill({}) });
 * // safe.emotionPoints.__truncated === true, safe.emotionPoints.__total === 90000
 * ```
 */
export function guardFrontmatterSize(data: Record<string, unknown>): Record<string, unknown> {
    const raw = JSON.stringify(data, null, 2);
    if (raw.length <= MAX_FRONTMATTER_BYTES) return data;

    const shrunk = shrinkDeep(data) as Record<string, unknown>;
    const shrunkSize = JSON.stringify(shrunk, null, 2).length;
    if (shrunkSize <= MAX_FRONTMATTER_BYTES) {
        return {
            ...shrunk,
            __sizeGuard: `frontmatter 原始 ${Math.round(raw.length / 1024)}KB 超过 ${Math.round(MAX_FRONTMATTER_BYTES / 1024)}KB 上限，超大数组已截断为前 ${MAX_ARRAY_ITEMS_IN_FRONTMATTER} 项`,
        };
    }

    // 裁剪后仍超限：只留标量（数字/字符串/布尔），数组与对象一律计数
    const scalarsOnly: Record<string, unknown> = {
        __oversize: true,
        __originalBytes: raw.length,
        __note: 'frontmatter 过大，仅保留统计标量；完整数据请看正文报告',
    };
    for (const [k, v] of Object.entries(data)) {
        if (v === null || typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') {
            scalarsOnly[k] = typeof v === 'string' ? v.slice(0, 200) : v;
        } else if (Array.isArray(v)) {
            scalarsOnly[`${k}Count`] = v.length;
        } else if (typeof v === 'object') {
            scalarsOnly[`${k}Keys`] = Object.keys(v).length;
        }
    }
    return scalarsOnly;
}

/**
 * 组装带体积保护的 Markdown 报告。
 *
 * @param frontmatter - frontmatter 数据
 * @param body - 正文
 * @returns 完整 Markdown 文本
 * @example
 * ```ts
 * buildGuardedReport({ score: 90 }, '# 报告\n\n正文');
 * ```
 */
export function buildGuardedReport(
    frontmatter: Record<string, unknown>,
    body: string,
): string {
    const safe = guardFrontmatterSize(frontmatter);
    return `---\n${JSON.stringify(safe, null, 2)}\n---\n\n${body}`;
}
