/**
 * report-content-lib.d.mts — `scripts/lib/report-content-lib.mjs` 的类型声明
 *
 * 该库是纯 ESM（门禁脚本与单测共用），没有类型信息。
 * 这里补最小声明，让单测通过 `tsc --noEmit`（R-C1 类型零错误）。
 */

/** 表格行单元格（已 trim） */
export type TableCells = string[];

/** 起承转合表的一行 */
export interface QcchRow {
    type: string;
    startPercent: number;
    endPercent: number;
    chapterStart: number;
    chapterEnd: number;
}

/** 报告类型 */
export type ReportKind = 'structure' | 'foreshadow';

/** validateReport 入参 */
export interface ValidateReportInput {
    name: string;
    markdown: string;
    kind: ReportKind | string;
}

/** 单份 fixture 的校验结果（门禁脚本内部使用） */
export interface FixtureResult {
    file: string;
    kind: ReportKind | null;
    problems: string[];
}

export function parseTableRow(line: string): TableCells | null;
export function isTableSeparator(line: string): boolean;
export function parseQcchTable(markdown: string): QcchRow[];
export function parsePercent(raw: string): number | null;
export function parseChapterRange(raw: string): [number, number] | null;
export function validateQcchTable(rows: QcchRow[]): string[];
export function parseWorldbuildingNames(markdown: string): string[];
export function validateWorldbuildingNames(names: string[]): string[];
export function parseForeshadowNames(markdown: string): string[];
export function validateForeshadowNames(names: string[]): string[];
export function validateReport(input: ValidateReportInput): string[];
