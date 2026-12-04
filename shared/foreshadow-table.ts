/**
 * foreshadow-table.ts — 伏笔库 Markdown 表格解析（2026-12-03，2026-12-05 扩展）
 *
 * 为什么在 shared：表头匹配词是**数据契约**（要匹配用户 伏笔库.md 里已有的中文列名），
 * 不是界面文案，放 ui/ 会被中文棘轮误判为「该走 i18n 的界面文案」。
 *
 * 两层用途：
 * 1. 内联补全（#伏笔）按名称列出可选条目；
 * 2. services/ 层的只读消费者（结构化约束块、生成后校验）需要名称/状态/重要程度/计划回收。
 *    这些消费者不能 import engine/（分层门禁），所以本模块是它们可用的唯一表格真源。
 *
 * 解析原则与 engine/ledger/ledger-parse.ts 一致：**按表头映射列，不按固定下标**。
 * 历史缺陷：多个调用点直接写 cells[1]/cells[4]/cells[3]，而裸 split('|') 会保留
 * 首尾空单元格，8 列模板下所有下标整体偏移 1 ——「高重要度伏笔约束」与「计划回收逾期」
 * 因此永远取不到数据（AR8 实测）。凡读伏笔库表格，一律走本模块。
 */
import { parseForeshadowRevealState, type ForeshadowRevealState } from './foreshadow-status';

/** 表头 → 名称列候选（含英文兼容） */
const NAME_HEADERS = ['伏笔名称', '名称', '伏笔', 'name'] as const;
/** 表头 → 状态列候选 */
const STATUS_HEADERS = ['当前状态', '状态', 'status'] as const;
/** 表头 → 重要程度列候选 */
const IMPORTANCE_HEADERS = ['重要程度', '重要度', 'importance'] as const;
/** 表头 → 计划回收列候选 */
const PLANNED_HEADERS = ['计划回收', '计划揭示'] as const;
/** 表头 → 埋设章节列候选 */
const BURY_HEADERS = ['埋设章节', '埋设'] as const;
/** 已回收表特有列（用于无分节时推断表所属分节） */
const REVEALED_HEADERS = ['回收章节', '揭示章节', '回收方式', '揭示方式'] as const;

/** 一条伏笔（只保留只读消费者需要的字段） */
export interface ForeshadowTableRow {
    /** 伏笔名称 */
    name: string;
    /** 当前状态原文（如「未揭示」「已回收」；无状态列时为分节推断文案） */
    status: string;
    /** 归一化后的揭示状态 */
    state: ForeshadowRevealState;
    /** 重要程度原文（高/中/低；无该列时为空串） */
    importance: string;
    /** 计划回收章节原文（第8章、第八章；无该列时为空串） */
    plannedReveal: string;
    /** 埋设章节原文（无该列时为空串） */
    buryChapter: string;
}

/** 表所在分节 */
type TableSection = 'unrevealed' | 'revealed' | 'abandoned' | '';

/**
 * 归一化表头单元：去空格/星号/反引号。
 *
 * @param cell - 单元格原文
 * @returns 归一化文本
 */
function normalizeHeader(cell: string): string {
    return String(cell ?? '').replace(/[*\u0060\s]/g, '').toLowerCase();
}

/**
 * 按候选列名查下标。
 *
 * @param headers - 归一化表头
 * @param candidates - 候选列名
 * @returns 下标；找不到为 -1
 */
function columnOf(headers: string[], candidates: readonly string[]): number {
    for (const name of candidates) {
        const index = headers.indexOf(normalizeHeader(name));
        if (index >= 0) return index;
    }
    return -1;
}

/**
 * 该行是否是表头行（含名称/伏笔列）。
 *
 * @param cells - 单元格
 * @returns 是否表头
 */
function looksHeader(cells: string[]): boolean {
    const nameHeaders = NAME_HEADERS.map(normalizeHeader);
    const lower = cells.map(normalizeHeader);
    return lower.some(cell => nameHeaders.includes(cell));
}

/**
 * 由表头推断表所属分节（无 ## 分节标题的历史格式兜底）。
 *
 * @param headers - 归一化表头
 * @returns 分节；无法判断为空串
 */
function sectionFromHeaders(headers: string[]): TableSection {
    if (columnOf(headers, REVEALED_HEADERS) >= 0) return 'revealed';
    if (columnOf(headers, PLANNED_HEADERS) >= 0) return 'unrevealed';
    if (headers.some(header => header.includes('废弃'))) return 'abandoned';
    return '';
}

/**
 * 从标题行解析分节。
 *
 * @param title - 二级标题文本
 * @returns 分节
 */
function sectionFromTitle(title: string): TableSection {
    if (title.includes('未回收') || title.includes('未揭示') || title.includes('待回收')) return 'unrevealed';
    if (title.includes('已回收') || title.includes('已揭示')) return 'revealed';
    if (title.includes('废弃')) return 'abandoned';
    return '';
}

/**
 * 解析单个数据行。
 *
 * @param cells - 已去外层空单元格的单元格数组
 * @param header - 表头（无表头时为空数组）
 * @param section - 所在分节
 * @returns 行记录；空名称返回 null
 */
function buildRow(cells: string[], header: string[], section: TableSection): ForeshadowTableRow | null {
    const nameIdx = columnOf(header, NAME_HEADERS);
    const name = (nameIdx >= 0 ? cells[nameIdx] : cells[1]) ?? '';
    if (!name.trim()) return null;

    const statusIdx = columnOf(header, STATUS_HEADERS);
    const sectionState: ForeshadowRevealState = section === 'revealed' ? 'revealed' : section === 'abandoned' ? 'unknown' : 'unrevealed';
    const state = statusIdx >= 0 ? parseForeshadowRevealState(cells[statusIdx]) : sectionState;
    const status = statusIdx >= 0
        ? (cells[statusIdx] || '')
        : (section === 'revealed' ? '已回收' : section === 'abandoned' ? '已废弃' : section === 'unrevealed' ? '未回收' : '');

    const importanceIdx = columnOf(header, IMPORTANCE_HEADERS);
    const plannedIdx = columnOf(header, PLANNED_HEADERS);
    const buryIdx = columnOf(header, BURY_HEADERS);

    return {
        name: name.trim(),
        status,
        state,
        importance: (importanceIdx >= 0 ? cells[importanceIdx] : '') ?? '',
        plannedReveal: (plannedIdx >= 0 ? cells[plannedIdx] : '') ?? '',
        buryChapter: (buryIdx >= 0 ? cells[buryIdx] : '') ?? '',
    };
}

/**
 * 从伏笔库 Markdown 里抽取条目。
 *
 * 容错三种写法：
 * 1. 标准表（未回收 8 列 / 已回收 8 列 / 已废弃 4 列）：按 ## 分节 + 表头名定位列；
 * 2. 历史平表带状态列：没有 ## 分节，按表头定位列，state 由状态列判定；
 * 3. 旧格式：无表头，直接 | 1 | 名称 | 章 | —— 退回第二列。
 *
 * @param content - 伏笔库 Markdown 全文
 * @returns 条目列表
 * @example
 * `ts
 * parseForeshadowRows('| # | 名称 | 状态 |\n| --- | --- | --- |\n| 1 | 玉佩裂纹 | 未揭示 |');
 * // => [{ name: '玉佩裂纹', status: '未揭示', state: 'unrevealed', ... }]
 * `
 */
export function parseForeshadowRows(content: string): ForeshadowTableRow[] {
    const out: ForeshadowTableRow[] = [];
    let header: string[] = [];
    let section: TableSection = '';
    for (const rawLine of String(content || '').split('\n')) {
        const line = rawLine.trim();
        if (line.startsWith('#')) {
            section = sectionFromTitle(line.replace(/^#+\s*/, ''));
            header = [];
            continue;
        }
        if (!/^\|.*\|$/.test(line)) continue;
        const cells = line.slice(1, -1).split('|').map(cell => cell.trim());
        // 分隔行（---）跳过
        if (cells.every(cell => /^:?-{2,}:?$/.test(cell) || cell === '')) continue;
        if (looksHeader(cells)) {
            header = cells.map(normalizeHeader);
            if (!section) section = sectionFromHeaders(header);
            continue;
        }
        const row = buildRow(cells, header, section);
        if (row) out.push(row);
    }
    return out;
}
