/**
 * timeline-ledger — 章节时间轴账本（T9 切片2）
 *
 * 验收：
 * ① 坏 JSON / 重复章 / 空字段一律降级，不抛错
 * ② 同章重复保存后者覆盖，账本按章号有序
 * ③ 跨章链式校验能触发 backwards（倒退）与 mechanical-advance（机械 +1 天）
 * ④ 闪回章允许回退，不误报
 */
import { describe, it, expect } from 'vitest';
import {
    TIMELINE_LEDGER_VERSION,
    extractTimelineSpan,
    ledgerToSpans,
    parseTimelineLedger,
    serializeTimelineLedger,
    upsertTimelineEntry,
    validateTimelineLedger,
    type TimelineLedgerEntry,
} from '../../../shared/timeline-ledger';
import { parseDistillLines } from '../../../shared/distill-contract';

function entry(chapter: number, start: string, end: string, isFlashback = false, updatedAt = '2026-01-01T00:00:00.000Z'): TimelineLedgerEntry {
    return { chapter, chapterName: `第${chapter}章`, start, end, isFlashback, updatedAt };
}

describe('时间轴账本解析与合并', () => {
    it('空/坏 JSON 降级为空账本', () => {
        expect(parseTimelineLedger(null)).toEqual({ version: TIMELINE_LEDGER_VERSION, entries: [] });
        expect(parseTimelineLedger('not-json').entries).toEqual([]);
        expect(parseTimelineLedger('{"entries":"nope"}').entries).toEqual([]);
    });

    it('同章重复条目保留 updatedAt 最新的一条', () => {
        const raw = JSON.stringify({
            entries: [
                entry(2, '公元-2-4-20', '公元-2-4-21', false, '2026-01-01T00:00:00.000Z'),
                entry(2, '公元-2-4-16', '公元-2-4-17', false, '2026-02-01T00:00:00.000Z'),
                entry(1, '公元-2-4-15', '公元-2-4-16'),
            ],
        });
        const ledger = parseTimelineLedger(raw);
        expect(ledger.entries.map((e) => e.chapter)).toEqual([1, 2]);
        expect(ledger.entries[1].start).toBe('公元-2-4-16');
    });

    it('upsert 替换同章并保持章号升序', () => {
        const base = upsertTimelineEntry(parseTimelineLedger(null), entry(3, '公元-2-4-17', '公元-2-4-18'));
        const next = upsertTimelineEntry(base, entry(2, '公元-2-4-16', '公元-2-4-17'));
        const rewritten = upsertTimelineEntry(next, entry(3, '公元-2-4-17', '公元-2-4-19'));
        expect(rewritten.entries.map((e) => e.chapter)).toEqual([2, 3]);
        expect(rewritten.entries[1].end).toBe('公元-2-4-19');
    });

    it('序列化后可无损解析', () => {
        const ledger = upsertTimelineEntry(parseTimelineLedger(null), entry(5, '公元-2-4-15', '公元-2-4-16', true));
        const round = parseTimelineLedger(serializeTimelineLedger(ledger));
        expect(round).toEqual(ledger);
    });

    it('ledgerToSpans 把不可解析日期降级为 null', () => {
        const ledger = upsertTimelineEntry(parseTimelineLedger(null), entry(1, '三日后', '黄昏'));
        expect(ledgerToSpans(ledger)[0]).toMatchObject({ chapter: 1, start: null, end: null });
    });
});

describe('跨章链式校验（切片2 的核心）', () => {
    it('后章起始早于前章结束 → backwards 错误', () => {
        let ledger = parseTimelineLedger(null);
        ledger = upsertTimelineEntry(ledger, entry(1, '公元-2-4-15', '公元-2-4-16'));
        ledger = upsertTimelineEntry(ledger, entry(2, '公元-2-4-14', '公元-2-4-15'));

        const issues = validateTimelineLedger(ledger);
        expect(issues.some((i) => i.kind === 'backwards' && i.chapter === 2 && i.severity === 'error')).toBe(true);
    });

    it('连续四章每章 +1 天 → mechanical-advance 告警', () => {
        let ledger = parseTimelineLedger(null);
        ledger = upsertTimelineEntry(ledger, entry(1, '公元-2-4-15', '公元-2-4-15'));
        ledger = upsertTimelineEntry(ledger, entry(2, '公元-2-4-16', '公元-2-4-16'));
        ledger = upsertTimelineEntry(ledger, entry(3, '公元-2-4-17', '公元-2-4-17'));
        ledger = upsertTimelineEntry(ledger, entry(4, '公元-2-4-18', '公元-2-4-18'));

        const issues = validateTimelineLedger(ledger);
        expect(issues.some((i) => i.kind === 'mechanical-advance' && i.chapter === 4 && i.severity === 'warning')).toBe(true);
    });

    it('闪回章允许时间回退，不产生 backwards', () => {
        let ledger = parseTimelineLedger(null);
        ledger = upsertTimelineEntry(ledger, entry(1, '公元-2-4-15', '公元-2-4-16'));
        ledger = upsertTimelineEntry(ledger, entry(2, '公元-2-1-1', '公元-2-1-2', true));

        const issues = validateTimelineLedger(ledger);
        expect(issues.some((i) => i.kind === 'backwards')).toBe(false);
    });
});

describe('从蒸馏解析结果提取时间轴记录', () => {
    it('取第一条 T 行并识别闪回标记', () => {
        const parsed = parseDistillLines([
            '正文。',
            'C|第6章 夜行|摘要|钩子|承接|台词',
            'T|公元-2-4-17|公元-2-4-18|闪回',
        ].join('\n'));
        const span = extractTimelineSpan(parsed, 6, '第6章 夜行');
        expect(span).toMatchObject({
            chapter: 6,
            chapterName: '第6章 夜行',
            start: '公元-2-4-17',
            end: '公元-2-4-18',
            isFlashback: true,
        });
    });

    it('无 T 行 / 章号非法 / 起止全空都返回 null', () => {
        const parsed = parseDistillLines('C|第1章|摘要|钩子|承接|台词');
        expect(extractTimelineSpan(parsed, 1)).toBeNull();
        expect(extractTimelineSpan(parsed, 0)).toBeNull();

        const emptyT = parseDistillLines('C|第1章|摘要|钩子|承接|台词\nT|||');
        expect(extractTimelineSpan(emptyT, 1)).toBeNull();
    });
});
