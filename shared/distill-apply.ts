/**
 * distill-apply.ts — 蒸馏回流的「一键应用」渲染层（纯函数）
 *
 * 把 `.蒸馏回流待确认.md` 背后的机器记录，渲染成写进「剧情记忆/第N章_摘要.md」
 * 的受管块（managed block）。块用固定标记包裹，结算重写摘要时可原样保留。
 *
 * 为什么只写摘要、不写设定表：摘要是由台账派生的记忆，写给下一次生成用；
 * 角色/伏笔/势力等是权威数据表，必须走各自权威写入源（R-D6），
 * AI 蒸馏结果直接改表会污染数据。
 *
 * 边界：纯函数；不读盘、不写盘、不调用模型。
 *
 * @example
 * const block = renderDistillBlock(extractAppliedFields(record));
 * const merged = replaceDistillBlock(digestContent, block);
 */
import type { DistillRecord } from './distill-records';

/** 受管块起始标记（不要改：已写入用户的摘要文件依赖它做保留/替换） */
export const DISTILL_BLOCK_START = '<!-- NW-DISTILL:START -->';
/** 受管块结束标记 */
export const DISTILL_BLOCK_END = '<!-- NW-DISTILL:END -->';

/** 从记录里提取的可展示字段 */
export interface DistillAppliedFields {
    title: string;
    summary: string;
    /** C 行章尾悬念 */
    hook: string;
    /** C 行章首承接 */
    handoff: string;
    /** EL 事件线（多条以「；」连接） */
    eventLine: string;
    /** T 行时间跨度（原文 → 原文） */
    timeSpan: string;
    keyLine: string;
    foreshadows: string[];
    emotions: string[];
    factions: string[];
    locations: string[];
    writingNotes: string[];
    /** PH/OP 相邻章补写建议（已排版成一行） */
    backfill: string[];
}

/** 相邻章补写目标 */
export interface DistillBackfillTarget {
    targetChapter: number;
    field: '章尾悬念' | '章首承接';
    text: string;
}

/**
 * 从侧车记录提取展示字段。
 *
 * @param record - 侧车记录
 * @returns 展示字段
 * @example
 * extractAppliedFields(record).summary // C 行摘要
 */
export function extractAppliedFields(record: DistillRecord): DistillAppliedFields {
    const pick = (kind: DistillRecord['lines'][number]['kind']): string[][] =>
        record.lines.filter((line) => line.kind === kind).map((line) => line.fields);

    const cLines = pick('C');
    const c = cLines[0] ?? [];
    const tLines = pick('T');
    const t = tLines[0] ?? [];
    const eventLine = pick('EL').map((fields) => (fields[0] ?? '').trim()).filter(Boolean).join('；');

    return {
        title: (c[0] ?? '').trim(),
        summary: (c[1] ?? '').trim(),
        hook: (c[2] ?? '').trim(),
        handoff: (c[3] ?? '').trim(),
        keyLine: (c[4] ?? '').trim(),
        eventLine,
        timeSpan: (t[0] ?? '').trim() && (t[1] ?? '').trim()
            ? `${(t[0] ?? '').trim()} → ${(t[1] ?? '').trim()}${/闪回/.test(t[2] ?? '') ? '（闪回）' : ''}`
            : ((t[0] ?? '').trim() || (t[1] ?? '').trim()),
        foreshadows: pick('CF').map((fields) => [fields[0], fields[1], fields[2]]
            .map((part) => (part ?? '').trim()).filter(Boolean).join(' · ')).filter(Boolean),
        emotions: pick('M').map((fields) => [(fields[0] ?? '').trim(), `强度 ${(fields[1] ?? '').trim()}`, (fields[2] ?? '').trim()]
            .filter(Boolean).join(' · ')).filter(Boolean),
        factions: pick('G').map((fields) => [(fields[0] ?? '').trim(), (fields[1] ?? '').trim()].filter(Boolean).join(' · ')).filter(Boolean),
        locations: pick('L').map((fields) => [(fields[0] ?? '').trim(), (fields[1] ?? '').trim()].filter(Boolean).join(' · ')).filter(Boolean),
        writingNotes: pick('W').map((fields) => (fields[0] ?? '').trim()).filter(Boolean),
        backfill: collectBackfillTargets(record).map(renderBackfillTarget),
    };
}

/**
 * 收集 PH/OP 相邻章补写目标（章号 ±1）。
 *
 * @param record - 侧车记录
 * @returns 去重后的补写目标
 * @example
 * collectBackfillTargets(record).map((item) => item.targetChapter) // [4, 6]
 */
export function collectBackfillTargets(record: DistillRecord): DistillBackfillTarget[] {
    const chapterNum = record.chapterNum;
    if (!Number.isFinite(chapterNum) || chapterNum <= 0) return [];
    const out: DistillBackfillTarget[] = [];
    const seen = new Set<string>();
    const push = (targetChapter: number, field: '章尾悬念' | '章首承接', text: string): void => {
        const value = text.trim();
        if (!value || targetChapter <= 0) return;
        const key = `${targetChapter}|${field}|${value}`;
        if (seen.has(key)) return;
        seen.add(key);
        out.push({ targetChapter, field, text: value });
    };
    for (const line of record.lines) {
        if (line.kind === 'PH') push(chapterNum - 1, '章尾悬念', line.fields[0] ?? '');
        if (line.kind === 'OP') push(chapterNum + 1, '章首承接', line.fields[0] ?? '');
    }
    // 侧车按 kind 固定顺序存行，这里按目标章号排，展示/应用顺序才稳定
    return out.sort((a, b) => a.targetChapter - b.targetChapter);
}

/**
 * 渲染一条相邻章补写建议。
 *
 * @param item - 补写目标
 * @returns 单行文本
 * @example
 * renderBackfillTarget({ targetChapter: 4, field: '章尾悬念', text: '门外有人' }) // '第4章 章尾悬念 ← 门外有人'
 */
export function renderBackfillTarget(item: DistillBackfillTarget): string {
    return `第${item.targetChapter}章 ${item.field} ← ${item.text}`;
}

/**
 * 渲染受管块。没有可展示字段时返回空串（调用方不要写入空块）。
 *
 * @param fields - 展示字段
 * @returns Markdown 块（含起止标记）
 * @example
 * renderDistillBlock(extractAppliedFields(record)).startsWith('<!-- NW-DISTILL:START -->') // true
 */
export function renderDistillBlock(fields: DistillAppliedFields): string {
    const rows: string[] = [];
    const add = (label: string, value: string): void => {
        if (value.trim()) rows.push(`- ${label}：${value.trim()}`);
    };
    add('章节摘要', fields.summary);
    add('事件线', fields.eventLine);
    add('章尾悬念', fields.hook);
    add('章首承接', fields.handoff);
    add('时间跨度', fields.timeSpan);
    add('关键台词', fields.keyLine);
    add('伏笔', fields.foreshadows.join('；'));
    add('情绪', fields.emotions.join('；'));
    add('势力', fields.factions.join('；'));
    add('地点', fields.locations.join('；'));
    add('写作要点', fields.writingNotes.join('；'));
    for (const note of fields.backfill) add('相邻章补写', note);
    if (rows.length === 0) return '';
    return [
        DISTILL_BLOCK_START,
        '## 蒸馏回流（已应用）',
        '',
        ...rows,
        DISTILL_BLOCK_END,
    ].join('\n');
}

/**
 * 只含相邻章补写的块（目标章节自己的摘要尚未生成时用）。
 *
 * @param lines - 补写行
 * @returns Markdown 块
 * @example
 * renderBackfillOnlyBlock(['第4章 章尾悬念 ← 门外有人'])
 */
export function renderBackfillOnlyBlock(lines: string[]): string {
    const rows = lines.map((line) => line.trim()).filter(Boolean).map((line) => `- 相邻章补写：${line}`);
    if (rows.length === 0) return '';
    return [
        DISTILL_BLOCK_START,
        '## 蒸馏回流（相邻章补写）',
        '',
        ...rows,
        DISTILL_BLOCK_END,
    ].join('\n');
}

/**
 * 只含字段补写的块（写入相邻章大纲摘要/信息规划）。
 *
 * @param lines - 已排版的行（如 `- 章尾悬念：……`）
 * @returns Markdown 块
 * @example
 * renderFieldBlock(['- 章尾悬念：门外有人'])
 */
export function renderFieldBlock(lines: string[]): string {
    const rows = lines.map((line) => line.trim()).filter(Boolean);
    if (rows.length === 0) return '';
    return [
        DISTILL_BLOCK_START,
        '## 蒸馏回流补写',
        '',
        ...rows,
        DISTILL_BLOCK_END,
    ].join('\n');
}

/**
 * 把一条字段补写追加进目标文件的受管块（幂等：同一行不重复写）。
 *
 * 用于大纲摘要（章尾悬念/章首承接）与信息规划（章末钩子/开头承接）：
 * 只追加受管块，不改模板原有字段，避免破坏用户手写内容。
 *
 * @param content - 目标文件原文
 * @param label - 字段名
 * @param text - 字段值
 * @returns 新内容
 * @example
 * appendDistillField('', '章尾悬念', '门外有人').includes('- 章尾悬念：门外有人') // true
 */
export function appendDistillField(content: string, label: string, text: string): string {
    const value = String(text ?? '').trim();
    if (!value) return content;
    const line = `- ${label}：${value}`;
    const block = extractDistillBlock(content);
    if (!block) return replaceDistillBlock(content, renderFieldBlock([line]));
    if (block.includes(line)) return content;
    const updated = block.replace(DISTILL_BLOCK_END, `${line}\n${DISTILL_BLOCK_END}`);
    return replaceDistillBlock(content, updated);
}

/**
 * 替换/追加/移除受管块。
 *
 * - 已有块：原位替换（传 null 则移除）
 * - 无块：追加到文末
 * - 保持文件以一个换行结尾
 *
 * @param content - 目标文件原文
 * @param block - 新块（null 表示移除）
 * @returns 新内容
 * @example
 * replaceDistillBlock('# 第1章 剧情摘要\n', block).includes('NW-DISTILL:START') // true
 */
export function replaceDistillBlock(content: string, block: string | null): string {
    const text = String(content ?? '');
    const startIdx = text.indexOf(DISTILL_BLOCK_START);
    const endIdx = text.indexOf(DISTILL_BLOCK_END);
    const hasBlock = startIdx >= 0 && endIdx > startIdx;
    const before = hasBlock ? text.slice(0, startIdx) : text;
    const after = hasBlock ? text.slice(endIdx + DISTILL_BLOCK_END.length) : '';

    if (!block) {
        return joinSections(before, after);
    }
    return joinSections(before, `${block}${after}`);
}

/**
 * 提取受管块原文（含标记），没有则返回 null。
 *
 * @param content - 文件内容
 * @returns 块文本或 null
 * @example
 * extractDistillBlock('# 摘要') // null
 */
export function extractDistillBlock(content: string): string | null {
    const text = String(content ?? '');
    const startIdx = text.indexOf(DISTILL_BLOCK_START);
    const endIdx = text.indexOf(DISTILL_BLOCK_END);
    if (startIdx < 0 || endIdx <= startIdx) return null;
    return text.slice(startIdx, endIdx + DISTILL_BLOCK_END.length);
}

/**
 * 把一条相邻章补写行追加进目标摘要的受管块（幂等：同一行不重复写）。
 *
 * @param content - 目标摘要原文
 * @param line - 补写行
 * @returns 新内容
 * @example
 * appendBackfillLine('', '第5章 章首承接 ← 山门开启').includes('山门开启') // true
 */
export function appendBackfillLine(content: string, line: string): string {
    const value = line.trim();
    if (!value) return content;
    const block = extractDistillBlock(content);
    if (!block) return replaceDistillBlock(content, renderBackfillOnlyBlock([value]));
    if (block.includes(`- 相邻章补写：${value}`)) return content;
    const updated = block.replace(DISTILL_BLOCK_END, `- 相邻章补写：${value}\n${DISTILL_BLOCK_END}`);
    return replaceDistillBlock(content, updated);
}

/** 从摘要文件里读出的蒸馏字段（旧摘要没有块 → 各字段为空） */
export interface DistillDigestFields {
    summary: string;
    eventLine: string;
    hook: string;
    handoff: string;
    timeSpan: string;
}

/**
 * 从摘要文件中解析受管块里的蒸馏字段。
 *
 * @param content - 摘要文件内容
 * @returns 字段集合；没有块时返回 null
 * @example
 * parseDistillDigestFields(digestContent)?.summary
 */
export function parseDistillDigestFields(content: string): DistillDigestFields | null {
    const block = extractDistillBlock(content);
    if (!block) return null;
    const out: DistillDigestFields = { summary: '', eventLine: '', hook: '', handoff: '', timeSpan: '' };
    const map: Record<string, keyof DistillDigestFields> = {
        '章节摘要': 'summary',
        '事件线': 'eventLine',
        '章尾悬念': 'hook',
        '章首承接': 'handoff',
        '时间跨度': 'timeSpan',
    };
    for (const line of block.split('\n')) {
        const match = line.trim().match(/^-\s*(章节摘要|事件线|章尾悬念|章首承接|时间跨度)：(.*)$/);
        if (!match) continue;
        out[map[match[1]]] = match[2].trim();
    }
    const hasAny = Object.values(out).some((value) => value.trim().length > 0);
    return hasAny ? out : null;
}

/** 拼接两段文本：去掉首尾多余空行，保证单尾换行 */
function joinSections(before: string, after: string): string {
    const left = before.replace(/[ \t]+$/gm, '').replace(/\s+$/, '');
    const right = after.replace(/^\s+/, '');
    if (!left && !right) return '';
    if (!left) return `${right.replace(/\s+$/, '')}\n`;
    if (!right) return `${left}\n`;
    return `${left}\n\n${right.replace(/\s+$/, '')}\n`;
}
