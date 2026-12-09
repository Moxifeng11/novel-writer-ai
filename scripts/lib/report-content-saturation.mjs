/**
 * report-content-saturation.mjs — 「置信度/质量分不得饱和」判据（AR77 缺陷 168 防线）
 *
 * ## 为什么单独一个模块
 *
 * 2026-12-09 连续发现两类**分数饱和**问题：
 *
 * | 位置 | 表现 | 根因 |
 * |---|---|---|
 * | 伏笔重要程度 | 前 16 条**全是 100%** | 旧公式连乘 `base × 2.0 × 1.2` 被 clamp 到 1.0 |
 * | 角色剧情推动 | 主角与配角**都是 100** | `Math.min(hitCount / 50, 1)` 硬编码饱和 |
 * | 角色关系中心 | 普遍 70–79 | 分母 `characters.length - 1` 随名单规模漂移 |
 *
 * 共性：**字段「有值」但失去区分度**——门禁只看「在不在范围内」抓不到，
 * 必须看「分布的形态」。
 *
 * ## 判据（不依赖具体题材/书目）
 *
 * 1. **饱和率**：同一字段里等于取值上限的条目占比不得过高。
 *    真实分布天然有高低；超过阈值说明算法把上限当成了默认值。
 * 2. **零方差**：同一字段所有条目完全相等 → 该字段没有提供任何信息。
 * 3. **离散度过低**：不同取值少于 3 种（样本 ≥ 10 时）→ 近似常数。
 *
 * 阈值取法：以「真实产出应有多少区分度」反推，宁可漏报不误报——
 * 只拦「明显不可能」的形态（如 20 条里 16 条满分），不拦「偏集中」。
 */

/**
 * 饱和度统计。
 *
 * @param {number[]} values - 同一字段的取值序列（0–100 的百分数）
 * @returns {{count: number, max: number, min: number, distinct: number, atMax: number, atMaxRatio: number}}
 */
export function describeDistribution(values) {
    const list = (Array.isArray(values) ? values : []).filter(v => Number.isFinite(v));
    if (list.length === 0) {
        return { count: 0, max: 0, min: 0, distinct: 0, atMax: 0, atMaxRatio: 0 };
    }
    const max = Math.max(...list);
    const min = Math.min(...list);
    const distinct = new Set(list.map(v => Math.round(v * 100) / 100)).size;
    const atMax = list.filter(v => Math.abs(v - max) < 1e-9).length;
    return {
        count: list.length,
        max,
        min,
        distinct,
        atMax,
        atMaxRatio: atMax / list.length,
    };
}

/**
 * 检验一组分数是否「饱和到失去区分度」。
 *
 * @param {number[]} values - 字段取值（0–100）
 * @param {object} options - 判据参数
 * @param {string} options.label - 字段名（用于错误信息）
 * @param {number} [options.maxValue=100] - 该字段的理论上限
 * @param {number} [options.saturationRatio=0.7] - 允许「等于上限」的最大占比
 * @param {number} [options.minDistinct=2] - 样本 ≥10 时要求的最少不同取值数
 * @returns {string[]} 问题列表
 */
export function checkSaturation(values, options) {
    const { label, maxValue = 100, saturationRatio = 0.7, minDistinct = 2 } = options;
    const problems = [];
    const dist = describeDistribution(values);

    // 样本太少时任何分布都可能，不做判定
    if (dist.count < 5) return problems;

    if (dist.atMaxRatio > saturationRatio && Math.abs(dist.max - maxValue) < 1e-9) {
        problems.push(
            `${label} 饱和：${dist.atMax} / ${dist.count} 条等于上限 ${maxValue}`
            + `（${(dist.atMaxRatio * 100).toFixed(0)}%，阈值 ${(saturationRatio * 100).toFixed(0)}%）`
            + '——分数失去区分度，疑似算法把上限当默认值'
        );
    }

    if (dist.distinct === 1 && dist.count >= 10) {
        problems.push(`${label} 零方差：${dist.count} 条取值完全相同（${dist.max}），该字段没有提供任何信息`);
    } else if (dist.distinct < minDistinct && dist.count >= 10) {
        problems.push(`${label} 离散度过低：${dist.count} 条只有 ${dist.distinct} 种取值`);
    }

    return problems;
}

/**
 * 从报告表格里按列名解析某一数值列（容忍 `%` 后缀）。
 *
 * 不绑死列序——按表头文字定位，这样报告加列也不会错位
 * （2026-12-09 实测踩过：表格列序变化导致「重要程度」读成别的列）。
 *
 * @param {string} markdown - 报告全文
 * @param {object} options - 定位参数
 * @param {string} options.sectionPattern - 表所在的节标题正则（字符串形式）
 * @param {string} options.columnLabel - 列名（表头文字，子串匹配）
 * @param {number} [options.maxRows=100] - 最多读多少行
 * @returns {number[]} 该列的数值序列
 */
export function parseNumericColumn(markdown, options) {
    const { sectionPattern, columnLabel, maxRows = 100 } = options;
    const lines = String(markdown ?? '').split(/\r?\n/);
    const sectionRe = new RegExp(sectionPattern);
    const start = lines.findIndex(l => sectionRe.test(l.trim()));
    if (start < 0) return [];

    let columnIndex = -1;
    const values = [];
    for (let i = start + 1; i < lines.length; i += 1) {
        const trimmed = lines[i].trim();
        if (/^##\s/.test(trimmed)) break;

        if (columnIndex < 0) {
            // 找表头行（含目标列名）
            const header = parseRowCells(trimmed);
            if (header) {
                const idx = header.findIndex(h => h.includes(columnLabel));
                if (idx >= 0) columnIndex = idx;
            }
            continue;
        }

        if (isSeparator(trimmed)) continue;
        const cells = parseRowCells(trimmed);
        if (!cells || cells.length <= columnIndex) continue;
        if (!/^\d+$/.test(cells[0])) continue;

        const num = parseNumberWithPercent(cells[columnIndex]);
        if (num !== null) values.push(num);
        if (values.length >= maxRows) break;
    }
    return values;
}

function parseRowCells(line) {
    const trimmed = String(line ?? '').trim();
    if (!trimmed.startsWith('|')) return null;
    const cells = trimmed.split('|').slice(1, -1).map(c => c.trim());
    return cells.length > 0 ? cells : null;
}

function isSeparator(line) {
    const cells = parseRowCells(line);
    if (!cells) return false;
    return cells.every(c => /^:?-{2,}:?$/.test(c));
}

function parseNumberWithPercent(raw) {
    const match = /(-?\d+(?:\.\d+)?)\s*%?/.exec(String(raw ?? ''));
    if (!match) return null;
    const value = Number(match[1]);
    return Number.isFinite(value) ? value : null;
}
