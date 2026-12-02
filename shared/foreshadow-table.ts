/**
 * foreshadow-table.ts — 伏笔库 Markdown 表格解析（2026-12-03）
 *
 * 为什么在 shared：表头匹配词是**数据契约**（要匹配用户 `伏笔库.md` 里已有的中文列名），
 * 不是界面文案，放 ui/ 会被中文棘轮误判为「该走 i18n 的界面文案」。
 *
 * 目前内联补全（`#伏笔`）用它列出可选条目；后续结算/体检若需要同一口径可直接复用。
 */

/** 表头 → 名称列候选（含英文兼容） */
const NAME_HEADERS = ['名称', '伏笔', 'name'] as const;
/** 表头 → 状态列候选 */
const STATUS_HEADERS = ['状态', 'status'] as const;

/** 一条伏笔（只保留补全/展示需要的字段） */
export interface ForeshadowTableRow {
    /** 伏笔名称 */
    name: string;
    /** 当前状态原文（如「未揭示」「已回收」） */
    status: string;
}

/**
 * 从伏笔库 Markdown 里抽取条目。
 *
 * 容错两种写法：
 * 1. 标准表：`| # | 名称 | 埋设章 | 状态 |` —— 按表头定位列；
 * 2. 旧格式：无表头，直接 `| 1 | 名称 | 章 |` —— 退回第二列。
 *
 * @param content - 伏笔库 Markdown 全文
 * @returns 条目列表
 * @example
 * ```ts
 * parseForeshadowRows('| # | 名称 | 状态 |\n| --- | --- | --- |\n| 1 | 玉佩裂纹 | 未揭示 |');
 * // => [{ name: '玉佩裂纹', status: '未揭示' }]
 * ```
 */
export function parseForeshadowRows(content: string): ForeshadowTableRow[] {
    const out: ForeshadowTableRow[] = [];
    let header: string[] | null = null;
    for (const raw of String(content || '').split('\n')) {
        const line = raw.trim();
        if (!/^\|.*\|$/.test(line)) continue;
        const cells = line.slice(1, -1).split('|').map(cell => cell.trim());
        // 分隔行（---）跳过
        if (cells.every(cell => /^:?-{2,}:?$/.test(cell) || cell === '')) continue;
        if (!header) {
            const lower = cells.map(cell => cell.toLowerCase());
            // 只有出现「名称/伏笔/name」才认定为表头；判据不能放宽到 #/状态——
            // 数据行里也可能有这些词，会把首条伏笔吃掉（实测踩过）。
            const looksHeader = lower.some(h => (NAME_HEADERS as readonly string[]).includes(h));
            if (looksHeader) {
                header = lower;
                continue;
            }
            // 没有可识别表头：按旧格式处理，当前行就是数据行
            header = [];
        }
        const nameIdx = header.findIndex(h => (NAME_HEADERS as readonly string[]).includes(h));
        const statusIdx = header.findIndex(h => (STATUS_HEADERS as readonly string[]).includes(h));
        const name = nameIdx >= 0 ? cells[nameIdx] : cells[1];
        if (!name || !name.trim()) continue;
        out.push({
            name: name.trim(),
            status: statusIdx >= 0 ? (cells[statusIdx] || '') : '',
        });
    }
    return out;
}
