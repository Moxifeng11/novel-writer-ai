/**
 * report-size-guard.ts — 拆解报告体积保护（AR77 缺陷 235 / 237）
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
 * | 结构拆解.md | 867,801 字节 | `rhythmUnits` 56 万字符 |
 * | 人设提取.md | 854,970 字节 | `characters` 40 万字符 |
 * | 可读性分析.md | 8,708 字节 | 数据量小 |
 *
 * ## 缺陷 235 的修复（数组截断）不够
 *
 * 截断后体积降到 207KB，但 **frontmatter 仍占 1,931 行** ——
 * 用户打开报告要滚 1,900 行 JSON 才看到第一行正文。
 * 而 body 本来就是完整的可读报告（统计摘要 + Top-N 表格），
 * frontmatter 里的数组是**冗余的**。
 *
 * ## 缺陷 237 的修复：frontmatter 只留标量
 *
 * frontmatter 的职责是**给 Obsidian 提供可查询的元数据**（评分、档位、字数），
 * 不是数据仓库。数组/对象一律不进 frontmatter：
 *
 * - 标量（number/string/boolean，且长度 < 200）→ 保留
 * - 数组 → 只留 `${key}Count`（元素个数）
 * - 对象 → 只留 `${key}Keys`（键个数）
 *
 * 完整数据本来就在 body 里（表格/列表），需要结构化数据的调用方
 * 应读拆解器返回的对象，而不是解析 Markdown。
 */

/** frontmatter 体积上限（字节）——兜底，正常情况下标量化后远低于此 */
export const MAX_FRONTMATTER_BYTES = 32 * 1024;

/** 字符串标量在 frontmatter 里的最大长度 */
const MAX_STRING_LENGTH = 200;

/**
 * 把任意数据压成「只有标量」的 frontmatter 对象（AR77 缺陷 237）。
 *
 * @param data - 原始 frontmatter 数据
 * @returns 只含标量 + 计数字段的扁平对象
 * @example
 * ```ts
 * toScalarFrontmatter({ score: 90, emotionPoints: [1,2,3] });
 * // { score: 90, emotionPointsCount: 3 }
 * ```
 */
export function toScalarFrontmatter(data: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data)) {
        if (v === null || v === undefined) continue;
        if (typeof v === 'number' || typeof v === 'boolean') {
            out[k] = v;
            continue;
        }
        if (typeof v === 'string') {
            // 长字符串（如整段描述）不进 frontmatter
            if (v.length <= MAX_STRING_LENGTH) out[k] = v;
            else out[`${k}Length`] = v.length;
            continue;
        }
        if (Array.isArray(v)) {
            out[`${k}Count`] = v.length;
            continue;
        }
        if (typeof v === 'object') {
            // 对象只保留标量字段（一层展开），避免丢失 overallScore 这类关键指标
            const nested: Record<string, unknown> = {};
            let hasScalar = false;
            for (const [nk, nv] of Object.entries(v as Record<string, unknown>)) {
                if (typeof nv === 'number' || typeof nv === 'boolean') {
                    nested[nk] = nv;
                    hasScalar = true;
                } else if (typeof nv === 'string' && nv.length <= MAX_STRING_LENGTH) {
                    nested[nk] = nv;
                    hasScalar = true;
                }
            }
            if (hasScalar) {
                for (const [nk, nv] of Object.entries(nested)) out[`${k}_${nk}`] = nv;
            }
            out[`${k}Keys`] = Object.keys(v).length;
        }
    }
    return out;
}

/**
 * 对 frontmatter 做体积保护（向后兼容旧调用点）。
 *
 * 现在等价于 `toScalarFrontmatter` + 超限兜底。
 *
 * @param data - frontmatter 数据对象
 * @returns 可直接 JSON.stringify 的安全对象
 * @example
 * ```ts
 * const safe = guardFrontmatterSize({ emotionPoints: new Array(90000).fill({}) });
 * // safe.emotionPointsCount === 90000
 * ```
 */
export function guardFrontmatterSize(data: Record<string, unknown>): Record<string, unknown> {
    const scalar = toScalarFrontmatter(data);
    const size = JSON.stringify(scalar, null, 2).length;
    if (size <= MAX_FRONTMATTER_BYTES) return scalar;

    // 极端兜底：标量化后仍超限（大量长字符串），只留数字/布尔
    const minimal: Record<string, unknown> = {
        __oversize: true,
        __originalKeys: Object.keys(data).length,
        __note: 'frontmatter 标量化后仍超限，仅保留数值与布尔字段；完整数据见正文报告',
    };
    for (const [k, v] of Object.entries(scalar)) {
        if (typeof v === 'number' || typeof v === 'boolean') minimal[k] = v;
    }
    return minimal;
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
