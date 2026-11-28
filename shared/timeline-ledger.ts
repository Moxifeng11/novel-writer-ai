/**
 * timeline-ledger.ts — 章节时间轴账本（跨章链式校验的持久层）
 *
 * 动机：`timeline-chain.ts` 的 `backwards` / `mechanical-advance` 两条规则需要
 * 「前一章的结束时间」。但蒸馏 T 行在正文落盘时就被剥离，单章保存后无处可查——
 * 切片 1 只能把「本章一条 span」喂给校验器，规则 2/3 实际永不触发。
 *
 * 本模块把每章 T 行登记到项目级 JSON 账本（派生数据，可从蒸馏清单重建），
 * 供后续章节保存时对**全量历史章**做链式校验。
 *
 * 边界：
 * - 纯函数层：解析、合并、序列化、转换；不读盘、不调用模型。
 * - 账本不是权威数据表：只服务校验与展示，写失败不得阻断正文落盘。
 *
 * @example
 * const ledger = upsertTimelineEntry(parseTimelineLedger(raw), entry);
 * validateTimelineLedger(ledger) // 跨章 backwards / mechanical-advance
 */
import type { DistillParseResult } from './distill-contract';
import type { DistillProtocolResult } from './distill-protocol';
import {
    parseStructuredDate,
    validateTimelineChain,
    type ChapterTimeSpan,
    type TimelineChainIssue,
} from './timeline-chain';

/** 账本结构版本（升级时写迁移，不要静默改语义） */
export const TIMELINE_LEDGER_VERSION = 1;

/**
 * 单章时间轴记录。
 *
 * 日期保留原始文本（结构化解析失败也照存），便于排障与后续解析器升级后重算。
 */
export interface TimelineLedgerEntry {
    /** 章号（正整数；无法解析章号的章节不登记） */
    chapter: number;
    /** 章名（如「第5章 雨夜」，可为空） */
    chapterName: string;
    /** 起始日期原文（T 行第 1 字段） */
    start: string;
    /** 结束日期原文（T 行第 2 字段） */
    end: string;
    /** 闪回/插叙章：允许时间早于前章 */
    isFlashback: boolean;
    /** 最近写入时间（ISO；同章重复保存时后者覆盖前者） */
    updatedAt: string;
}

/** 项目级时间轴账本文件结构 */
export interface TimelineLedger {
    version: number;
    entries: TimelineLedgerEntry[];
}

/**
 * 解析账本文件。损坏 / 缺字段 / 空内容一律降级为空账本，绝不抛错。
 *
 * 同章多条记录按 `updatedAt` 保留最新（旧版本可能留下重复条目）。
 *
 * @param raw - 账本文件原文（可为 null）
 * @returns 规范化后的账本
 * @example
 * parseTimelineLedger('not json').entries.length // 0
 */
export function parseTimelineLedger(raw: string | null | undefined): TimelineLedger {
    const empty: TimelineLedger = { version: TIMELINE_LEDGER_VERSION, entries: [] };
    if (!raw) return empty;

    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return empty;
    }
    if (!parsed || typeof parsed !== 'object') return empty;

    const source = parsed as { entries?: unknown };
    const entriesRaw = Array.isArray(source.entries) ? source.entries : [];
    const byChapter = new Map<number, TimelineLedgerEntry>();

    for (const item of entriesRaw) {
        if (!item || typeof item !== 'object') continue;
        const record = item as Record<string, unknown>;
        const chapter = Number(record.chapter);
        if (!Number.isFinite(chapter) || chapter <= 0) continue;

        const entry: TimelineLedgerEntry = {
            chapter: Math.floor(chapter),
            chapterName: typeof record.chapterName === 'string' ? record.chapterName : '',
            start: typeof record.start === 'string' ? record.start : '',
            end: typeof record.end === 'string' ? record.end : '',
            isFlashback: record.isFlashback === true,
            updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : '',
        };
        const previous = byChapter.get(entry.chapter);
        if (!previous || entry.updatedAt >= previous.updatedAt) {
            byChapter.set(entry.chapter, entry);
        }
    }

    return {
        version: TIMELINE_LEDGER_VERSION,
        entries: [...byChapter.values()].sort((a, b) => a.chapter - b.chapter),
    };
}

/**
 * 写入/替换一章的记录（同章覆盖），返回按章号升序的新账本。
 *
 * 纯函数：不修改入参。章号非法时原样返回。
 *
 * @param ledger - 原账本
 * @param entry - 本章记录
 * @returns 新账本
 * @example
 * upsertTimelineEntry(parseTimelineLedger(null), { chapter: 1, start: '公元-1-1-1', end: '公元-1-1-2', isFlashback: false, chapterName: '第1章', updatedAt: '' }).entries.length // 1
 */
export function upsertTimelineEntry(ledger: TimelineLedger, entry: TimelineLedgerEntry): TimelineLedger {
    if (!Number.isFinite(entry.chapter) || entry.chapter <= 0) return ledger;
    const next = ledger.entries.filter((item) => item.chapter !== entry.chapter);
    next.push(entry);
    next.sort((a, b) => a.chapter - b.chapter);
    return { version: TIMELINE_LEDGER_VERSION, entries: next };
}

/**
 * 序列化账本（2 空格缩进 + 末尾换行，方便 diff 与手工排查）。
 *
 * @param ledger - 账本
 * @returns JSON 文本
 * @example
 * serializeTimelineLedger({ version: 1, entries: [] }).includes('"entries"') // true
 */
export function serializeTimelineLedger(ledger: TimelineLedger): string {
    return `${JSON.stringify({ version: TIMELINE_LEDGER_VERSION, entries: ledger.entries }, null, 2)}\n`;
}

/**
 * 把账本记录转成 `timeline-chain` 需要的章节跨度列表。
 *
 * 日期解析失败时对应字段为 null（链式校验按「未标注」处理，不瞎猜）。
 *
 * @param ledger - 账本
 * @returns 按章号升序的跨度列表
 * @example
 * ledgerToSpans({ version: 1, entries: [] }).length // 0
 */
export function ledgerToSpans(ledger: TimelineLedger): ChapterTimeSpan[] {
    return ledger.entries.map((entry) => ({
        chapter: entry.chapter,
        start: parseStructuredDate(entry.start),
        end: parseStructuredDate(entry.end),
        isFlashback: entry.isFlashback,
    }));
}

/**
 * 对整本账本做跨章链式校验。
 *
 * 这是切片 1 缺失的部分：`backwards`（时间倒退）与 `mechanical-advance`
 * （连续每章 +1 天）只有拿到历史章记录才可能触发。
 *
 * @param ledger - 账本
 * @returns 校验问题列表（按严重级降序、章节升序）
 * @example
 * validateTimelineLedger({ version: 1, entries: [] }) // []
 */
export function validateTimelineLedger(ledger: TimelineLedger): TimelineChainIssue[] {
    return validateTimelineChain(ledgerToSpans(ledger));
}

/**
 * 从蒸馏解析结果提取本章时间轴记录。
 *
 * 只取第一条 T 行（云笔约定每章一条）；起始/结束都为空时返回 null。
 * 章号非法时返回 null——没有章号的记录无法参与链式校验。
 *
 * @param parsed - 蒸馏解析结果
 * @param chapterNum - 本章章号
 * @param chapterName - 章名（可选）
 * @param updatedAt - 写入时间（可选，默认当前时间；测试可注入固定值）
 * @returns 账本记录或 null
 * @example
 * extractTimelineSpan(parseDistillLines('C|第1章|x|y|z|k\nT|公元-1-1-1|公元-1-1-2|正常'), 1)?.chapter // 1
 */
export function extractTimelineSpan(
    parsed: DistillParseResult,
    chapterNum: number,
    chapterName = '',
    updatedAt = new Date().toISOString(),
): TimelineLedgerEntry | null {
    if (!Number.isFinite(chapterNum) || chapterNum <= 0) return null;
    const first = parsed?.lines?.T?.[0];
    if (!first) return null;

    const start = (first.fields[0] ?? '').trim();
    const end = (first.fields[1] ?? '').trim();
    if (!start && !end) return null;

    return {
        chapter: Math.floor(chapterNum),
        chapterName,
        start,
        end,
        isFlashback: /闪回/.test(first.fields[2] ?? ''),
        updatedAt,
    };
}

/**
 * 从云笔协议 v2 结果提取本章时间轴记录。
 *
 * 优先 DT（结构化日期），没有 DT 时退回 T（自然语言锚点，通常无法参与链式校验）。
 *
 * @param protocol - 协议解析结果
 * @param chapterNum - 本章章号
 * @param chapterName - 章名
 * @param updatedAt - 写入时间
 * @returns 账本记录或 null
 * @example
 * extractTimelineSpanFromProtocol(result, 5)?.start // '公元-2-4-17'
 */
export function extractTimelineSpanFromProtocol(
    protocol: DistillProtocolResult,
    chapterNum: number,
    chapterName = '',
    updatedAt = new Date().toISOString(),
): TimelineLedgerEntry | null {
    if (!Number.isFinite(chapterNum) || chapterNum <= 0) return null;
    const dt = protocol?.DT列表?.[0];
    if (dt && (dt.起始日期 || dt.结束日期)) {
        return {
            chapter: Math.floor(chapterNum),
            chapterName,
            start: dt.起始日期,
            end: dt.结束日期 || dt.起始日期,
            isFlashback: /闪回/.test(`${dt.事件类型}${dt.事件标题}${dt.日期依据}`),
            updatedAt,
        };
    }
    const anchor = protocol?.T列表?.[0]?.时间锚点描述?.trim() ?? '';
    if (!anchor) return null;
    return {
        chapter: Math.floor(chapterNum),
        chapterName,
        start: anchor,
        end: anchor,
        isFlashback: /闪回/.test(anchor),
        updatedAt,
    };
}

/**
 * 把协议 v2 的 DT 行转成链式校验用的章节跨度。
 *
 * @param protocol - 协议解析结果
 * @param chapterNum - 本章章号
 * @returns 章节跨度列表（无 DT 时为空）
 * @example
 * protocolToSpans(result, 5).length // 0 或 1
 */
export function protocolToSpans(protocol: DistillProtocolResult, chapterNum: number): ChapterTimeSpan[] {
    const spans: ChapterTimeSpan[] = [];
    for (const dt of protocol?.DT列表 ?? []) {
        spans.push({
            chapter: chapterNum,
            start: parseStructuredDate(dt.起始日期),
            end: parseStructuredDate(dt.结束日期 || dt.起始日期),
            isFlashback: /闪回/.test(`${dt.事件类型}${dt.事件标题}${dt.日期依据}`),
        });
    }
    if (spans.length === 0 && protocol?.T列表?.length) {
        const anchor = protocol.T列表[0].时间锚点描述;
        spans.push({ chapter: chapterNum, start: parseStructuredDate(anchor), end: parseStructuredDate(anchor), isFlashback: false });
    }
    return spans;
}
