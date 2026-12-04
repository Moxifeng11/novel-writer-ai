/**
 * foreshadow-plan-table.ts — 分卷大纲「伏笔布局规划」表的统一解析。
 *
 * 该表由模板 `03-大纲与章节/分卷大纲/第1卷_分卷大纲.md` 提供，列为：
 * `| 伏笔名 | 伏笔简述 | 埋入章 | 暗示章 | 揭示章 | 关联人物 | 关联主线 |`。
 *
 * 旧实现在 `ui/full-writer/template-vars-builder.ts` 内用 `row.split('|').filter(Boolean)`
 * 取固定下标：中间单元格留空时列会整体左移，「伏笔简述」为空会把「埋入章」读成
 * 暗示章；章节单元格又用 `parseInt` 直读，`第1章` / `第1-3章` 一律得 NaN，
 * 最终「本章计划伏笔操作」提示几乎永远不出现（模板与官方示例项目都写 `第N章`）。
 * 现在统一走这里：表头按列名定位（兼容埋入章/埋设章等历史写法），章节单元格
 * 复用 `shared/chapter-table.ts#parseChapterNumberCell` 的唯一真源。
 */

import { isTableSeparatorLine, parseChapterNumberCell, splitTableCells } from './chapter-table';

/** 分卷大纲伏笔布局规划表的一行 */
export interface ForeshadowPlanRow {
    /** 伏笔名称（空名行已丢弃） */
    name: string;
    /** 埋入章（无/无法解析为 null） */
    plantChapter: number | null;
    /** 暗示章（可多章，支持逗号/顿号/斜杠分隔） */
    hintChapters: number[];
    /** 揭示章（无/无法解析为 null） */
    revealChapter: number | null;
}

/** 伏笔名称列候选 */
const NAME_HEADERS = ['伏笔名', '伏笔名称', '名称', '伏笔'] as const;
/** 埋入章列候选 */
const PLANT_HEADERS = ['埋入章', '埋设章', '埋入章节', '埋设章节', '埋入', '埋设'] as const;
/** 暗示章列候选 */
const HINT_HEADERS = ['暗示章', '暗示章节', '暗示'] as const;
/** 揭示章列候选 */
const REVEAL_HEADERS = ['揭示章', '揭示章节', '计划回收', '揭示', '回收章'] as const;

/** 归一化表头（去空白/加粗标记，便于按列名匹配） */
function normalizeHeader(cell: string): string {
    return cell.replace(/[*`\s]/g, '');
}

/** 在一行表头里找候选列的下标（找不到返回 -1） */
function columnOf(headers: readonly string[], candidates: readonly string[]): number {
    for (let i = 0; i < headers.length; i++) {
        const h = normalizeHeader(headers[i]);
        if (candidates.includes(h)) return i;
    }
    return -1;
}

/** 取单元格（越界返回空串） */
function cellAt(cells: readonly string[], index: number): string {
    return index >= 0 && index < cells.length ? cells[index] : '';
}

/**
 * 解析「暗示章」单元格里的多个章号。
 *
 * 支持 `2` / `第2章` / `2,3` / `第2章、第3章` / `2/3` 等写法；只保留正整数，
 * 避免把「1-3」这类区间当成单章（区间本身是规划口径问题，不在这里猜）。
 *
 * @param cell - 单元格原文
 * @returns 章号数组（保持出现顺序，去重）
 */
export function parseHintChapters(cell: string): number[] {
    const result: number[] = [];
    for (const part of String(cell ?? '').split(/[,，、/；;]/)) {
        const n = parseChapterNumberCell(part);
        if (n !== null && !result.includes(n)) result.push(n);
    }
    return result;
}

/**
 * 解析分卷大纲里的「伏笔布局规划」表。
 *
 * 传入范围可以是整份分卷大纲，也可以只是 `## 伏笔布局规划` 之后的片段；
 * 只解析第一张含「伏笔」列的表，空名称行与分隔行跳过。
 *
 * @param text - 大纲文本（或伏笔布局规划片段）
 * @returns 规划行数组
 */
export function parseForeshadowPlanTable(text: string): ForeshadowPlanRow[] {
    const rows: ForeshadowPlanRow[] = [];
    let headers: string[] | null = null;
    for (const rawLine of String(text ?? '').split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line.startsWith('|')) {
            if (headers && rows.length > 0) break;
            continue;
        }
        const cells = splitTableCells(line);
        if (cells.length === 0) continue;
        if (!headers) {
            const normalized = cells.map(normalizeHeader);
            const hasName = NAME_HEADERS.some(h => normalized.includes(h));
            if (hasName) headers = normalized;
            continue;
        }
        if (isTableSeparatorLine(line)) continue;
        const nameIdx = columnOf(headers, NAME_HEADERS);
        const name = cellAt(cells, nameIdx).trim();
        if (!name) continue;
        rows.push({
            name,
            plantChapter: parseChapterNumberCell(cellAt(cells, columnOf(headers, PLANT_HEADERS))),
            hintChapters: parseHintChapters(cellAt(cells, columnOf(headers, HINT_HEADERS))),
            revealChapter: parseChapterNumberCell(cellAt(cells, columnOf(headers, REVEAL_HEADERS))),
        });
    }
    return rows;
}
