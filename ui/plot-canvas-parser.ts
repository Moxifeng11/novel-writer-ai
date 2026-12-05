/**
 * plot-canvas-parser.ts — 可视化情节画布的数据解析（纯函数，可单元测试）
 *
 * 从分卷大纲文件文本解析出「卷 → 章」结构。纯文本解析，不依赖 Obsidian App/vault，
 * 便于单元测试。plot-canvas-modal.ts 复用本模块。
 */
// 卷号解析走唯一真源（D2 收敛）
import { parseVolumeNumberFromText } from '@/shared/mode-content';
import { OUTLINE_TABLE_HEADER } from '@/shared/format-constants';

/** 卷节点 */
export interface VolumeNode {
    volNum: number;
    volName: string;
    chapters: ChapterNode[];
    /** 来源文件索引（回写目标） */
    sourceIdx: number;
    /** 本卷标题行行号（### 第N卷） */
    sectionStartLine: number;
    /** 本卷段落结束行（下一卷标题行或文件末尾，不含该行） */
    sectionEndLine: number;
    /** 章节表格数据区起始行；无章节表为 -1 */
    tableStartLine: number;
    /** 章节表格数据区结束行（不含）；无章节表为 -1 */
    tableEndLine: number;
}

/** 章节点 */
export interface ChapterNode {
    chapNum: number;
    conflict: string;
    /** 该章所在源文件行号（回写定位用） */
    rowLine: number;
    /** 来源文件索引（多卷归档下标记回写目标） */
    sourceIdx: number;
    /** 关键场景数量（⭐/名场面） */
    keySceneCount: number;
}

/** 章节表格行（| 章号 | 其余列 |） */
const CHAPTER_ROW_PATTERN = /^\|\s*\d+\s*\|.+\|$/;

/**
 * 解析单个分卷大纲源文件为卷列表。
 *
 * 除「卷 → 章」结构外，还记录每卷的段落范围与章节表格数据区范围，
 * 供回写时按卷重建表格行（跨卷拖拽会把章节行真正移动到目标卷文件，AR40）。
 *
 * @param lines 源文件按行拆分
 * @param sourceIdx 来源文件索引
 * @returns 结果数组
 */
export function parseVolumeOutline(lines: string[], sourceIdx: number): VolumeNode[] {
    const volumes: VolumeNode[] = [];
    let currentVol: VolumeNode | null = null;
    let tablePhase: 'none' | 'header' | 'data' = 'none';

    for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim();

        // 卷标题：### 第N卷
        // 形态判定用 test（只判「是不是卷标题」），卷号取值走真源（D2 收敛）
        if (/^###\s*第\d+卷/.test(trimmed)) {
            if (currentVol) {
                currentVol.sectionEndLine = i;
                volumes.push(currentVol);
            }
            currentVol = {
                volNum: parseVolumeNumberFromText(trimmed),
                volName: '',
                chapters: [],
                sourceIdx,
                sectionStartLine: i,
                sectionEndLine: lines.length,
                tableStartLine: -1,
                tableEndLine: -1,
            };
            tablePhase = 'none';
            continue;
        }
        if (!currentVol) continue;

        // 卷名：- **卷名**：xxx
        const nameMatch = trimmed.match(/[-*]\s*\*{0,2}卷名\*{0,2}\s*[:：]\s*(.+)/);
        if (nameMatch) { currentVol.volName = nameMatch[1].trim(); continue; }

        // 章节表格表头
        if (trimmed.startsWith('| 章号') || trimmed.startsWith('|章号')) {
            tablePhase = 'header';
            continue;
        }

        if (tablePhase === 'header') {
            if (!trimmed) continue;
            if (/^\|[-| ]+\|$/.test(trimmed)) {
                // 分隔行之后才是数据区
                currentVol.tableStartLine = i + 1;
                currentVol.tableEndLine = i + 1;
                tablePhase = 'data';
                continue;
            }
            // 没有分隔行：表头下一行就是数据区
            currentVol.tableStartLine = i;
            currentVol.tableEndLine = i;
            tablePhase = 'data';
        }

        if (tablePhase === 'data') {
            if (!trimmed.startsWith('|')) { tablePhase = 'none'; continue; }
            const rowMatch = trimmed.match(/^\|\s*(\d+)\s*\|(.+)\|$/);
            if (rowMatch) {
                currentVol.chapters.push({
                    chapNum: parseInt(rowMatch[1], 10),
                    conflict: rowMatch[2].trim(),
                    rowLine: i,
                    sourceIdx,
                    keySceneCount: 0,
                });
                currentVol.tableEndLine = i + 1;
                continue;
            }
            // 表格内的非章节行（模板占位行等）也算数据区，回写时原样保留
            currentVol.tableEndLine = i + 1;
        }
    }
    if (currentVol) {
        currentVol.sectionEndLine = lines.length;
        volumes.push(currentVol);
    }

    return volumes;
}

/**
 * 统计章节总数
 *
 * @param volumes - 卷列表
 * @returns 数值结果
 */
export function countChapters(volumes: VolumeNode[]): number {
    return volumes.reduce((sum, v) => sum + v.chapters.length, 0);
}

/**
 * 把章节节点格式化为章节表格行（与分卷大纲模板列序一致）。
 *
 * @param chap - 章节点
 * @returns 表格行文本
 */
export function formatChapterRow(chap: ChapterNode): string {
    return `| ${chap.chapNum} | ${chap.conflict} |`;
}

/**
 * 按卷节点的章节顺序重建该卷在源文件中的章节表格数据区。
 *
 * - 数据区内原有章节行按当前卷节点顺序重写（被移出的章节行丢弃）；
 * - 非章节行（模板占位行、空行等）原样保留；
 * - 卷还没有章节表但已有章节时，在本卷段末补建表头与表格。
 *
 * @param lines - 源文件按行拆分
 * @param volume - 卷节点（含表格数据区范围）
 * @returns 重建后的行数组
 */
export function rebuildVolumeTableRows(lines: string[], volume: VolumeNode): string[] {
    if (volume.tableStartLine < 0) {
        if (volume.chapters.length === 0) return lines;
        const rows = volume.chapters.map(formatChapterRow);
        const insertAt = Math.min(Math.max(volume.sectionEndLine, 0), lines.length);
        const table = ['', OUTLINE_TABLE_HEADER, '|------|---------|', ...rows];
        return [...lines.slice(0, insertAt), ...table, ...lines.slice(insertAt)];
    }
    const start = Math.min(volume.tableStartLine, lines.length);
    const end = Math.min(Math.max(volume.tableEndLine, start), lines.length);
    const kept: string[] = [];
    for (let i = start; i < end; i++) {
        if (CHAPTER_ROW_PATTERN.test(lines[i].trim())) continue;
        kept.push(lines[i]);
    }
    const rows = volume.chapters.map(formatChapterRow);
    return [...lines.slice(0, start), ...kept, ...rows, ...lines.slice(end)];
}

/**
 * 重建单个源文件里所有卷的章节表格行。
 *
 * 从后往前重建（先处理行号靠后的卷），避免前面的替换导致后面卷的行号失效。
 *
 * @param lines - 源文件按行拆分
 * @param volumes - 该源文件中的卷节点（调用方按 sourceIdx 过滤）
 * @returns 重建后的行数组
 */
export function rebuildSourceLines(lines: string[], volumes: VolumeNode[]): string[] {
    let result = lines;
    const ordered = [...volumes].sort((a, b) => b.sectionStartLine - a.sectionStartLine);
    for (const volume of ordered) {
        result = rebuildVolumeTableRows(result, volume);
    }
    return result;
}
