/**
 * ar77-faction-event-subject.test.ts — 势力事件必须校验主体（AR77 缺陷 196）
 *
 * ## 真实缺陷（构造用例实测）
 *
 * ```ts
 * const matched = factionMentioned
 *     && (fe.eventType === 'rise' && FACTION_RISE_WORDS.some(w => vol.rawText.includes(w))
 *         || ...);
 * ```
 *
 * 两个条件是**独立的**：该卷出现势力名 && 该卷任意位置出现「崛起」。
 * 于是：
 *
 * ```
 * 本卷原文：
 *   玄天宗派人追杀沈默，气焰嚣张。
 *   与此同时，万剑门崛起，横扫三州。
 *
 * 蓝图：玄天宗 在第1卷 应崛起
 * 校验结果：通过（criticalIssues = []）   ← 崛起的是万剑门，不是玄天宗
 * ```
 *
 * 这类误判会**放过真实缺陷**（假阴性），反过来也会误报
 * （目标势力没写崛起词，但隔壁势力写了 → 不报）。
 *
 * ## 修法
 *
 * 事件词必须与势力名**在同一句内**（句读边界 `。！？；\n`）。
 *
 * 为什么不用固定字数窗口：60 字窗口在短段落里会把隔壁势力的事件
 * 也包进来（实测「玄天宗…与此同时万剑门崛起」在 60 字内仍误判为真）。
 *
 * ## 本测试锁什么
 *
 * 1. 隔壁势力崛起 → 目标势力仍报 critical；
 * 2. 目标势力同句崛起 → 通过；
 * 3. 覆灭事件同理；
 * 4. 势力名多次出现时任一处在同句即通过。
 */
import { describe, expect, it } from 'vitest';
import { CrossVolumeOutlineValidator } from '@/engine/cross-volume-outline-validator';

type Report = {
    criticalIssues: Array<{ type: string; message: string }>;
};

function run(volumes: string[], blueprint: Record<string, unknown>): Report {
    const v = new CrossVolumeOutlineValidator() as unknown as {
        validate(vols: string[], bp: unknown): Report;
    };
    return v.validate(volumes, { requiredForeshadows: [], ...blueprint });
}

describe('AR77 缺陷 196：势力事件必须校验主体', () => {
    it('隔壁势力崛起 → 目标势力仍报 critical', () => {
        const vol1 = [
            '第1章-第134章',
            '',
            '玄天宗派人追杀沈默，气焰嚣张。',
            '与此同时，万剑门崛起，横扫三州。',
        ].join('\n');
        const r = run([vol1], {
            factionTimeline: [{ factionName: '玄天宗', eventType: 'rise', expectedVolume: 1 }],
        });
        const mismatches = r.criticalIssues.filter(i => i.type === 'faction_timeline_mismatch');
        expect(mismatches).toHaveLength(1);
        expect(mismatches[0].message).toContain('玄天宗');
    });

    it('目标势力同句崛起 → 通过', () => {
        const vol1 = [
            '第1章-第134章',
            '',
            '玄天宗在三年内崛起，横扫三州。',
        ].join('\n');
        const r = run([vol1], {
            factionTimeline: [{ factionName: '玄天宗', eventType: 'rise', expectedVolume: 1 }],
        });
        expect(r.criticalIssues.filter(i => i.type === 'faction_timeline_mismatch')).toEqual([]);
    });

    it('覆灭事件同理（隔壁势力覆灭不给目标势力过关）', () => {
        const vol1 = [
            '第1章-第134章',
            '',
            '玄天宗还在扩张。',
            '万剑门覆灭，余众四散。',
        ].join('\n');
        const r = run([vol1], {
            factionTimeline: [{ factionName: '玄天宗', eventType: 'fall', expectedVolume: 1 }],
        });
        expect(r.criticalIssues.filter(i => i.type === 'faction_timeline_mismatch')).toHaveLength(1);
    });

    it('势力名多次出现，任一处在同句即通过', () => {
        const vol1 = [
            '第1章-第134章',
            '',
            '玄天宗派人追杀沈默。',
            '三年后，玄天宗崛起，无人可挡。',
        ].join('\n');
        const r = run([vol1], {
            factionTimeline: [{ factionName: '玄天宗', eventType: 'rise', expectedVolume: 1 }],
        });
        expect(r.criticalIssues.filter(i => i.type === 'faction_timeline_mismatch')).toEqual([]);
    });

    it('transform 事件不校验事件词（只要求势力出现）', () => {
        const vol1 = ['第1章-第134章', '', '玄天宗内部发生巨变。'].join('\n');
        const r = run([vol1], {
            factionTimeline: [{ factionName: '玄天宗', eventType: 'transform', expectedVolume: 1 }],
        });
        expect(r.criticalIssues.filter(i => i.type === 'faction_timeline_mismatch')).toEqual([]);
    });

    it('势力完全没出现 → 报 critical', () => {
        const vol1 = ['第1章-第134章', '', '万剑门崛起，横扫三州。'].join('\n');
        const r = run([vol1], {
            factionTimeline: [{ factionName: '玄天宗', eventType: 'rise', expectedVolume: 1 }],
        });
        expect(r.criticalIssues.filter(i => i.type === 'faction_timeline_mismatch')).toHaveLength(1);
    });
});
