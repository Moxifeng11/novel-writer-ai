/**
 * scene-visits — SC 到访账本（地图消费链）
 *
 * 验收：解析/合并幂等、只记录主角在场场景、提示词摘要只取当前章之前。
 */
import { describe, it, expect } from 'vitest';
import { parseDistillProtocol } from '../../../shared/distill-protocol';
import {
    collectPlannedVisits,
    collectSceneVisits,
    formatPlannedVisitsForPrompt,
    formatSceneVisitsForPrompt,
    mergeSceneVisits,
    parseScenePlanFile,
    parseSceneVisitLedger,
    replaceOutlineVisits,
    replaceOutlineVisitsForChapter,
    serializeSceneVisitLedger,
    visitsByLocation,
} from '../../../shared/scene-visits';

const RAW = [
    'SC|1|山门|1|林昭|清晨',
    '- 林昭拒绝缴械',
    'SC|2|山门|0|老道士|清晨',
    '- 旁白提到老道士',
    'SC|3|钻井迷宫|1|林昭|夜晚',
    '- 林昭进入迷宫',
    'EL|事件|无|紧张|无|位置:山门|老道士',
    '[蒸馏完毕]',
].join('\n');

describe('scene-visits', () => {
    it('只记录主角在场的场景', () => {
        const visits = collectSceneVisits(parseDistillProtocol(RAW), 3, '第3章', '2026-11-29T00:00:00.000Z');
        expect(visits.map((item) => item.location)).toEqual(['山门', '钻井迷宫']);
        expect(visits.every((item) => item.status === 'visited')).toBe(true);
    });

    it('合并幂等、序列化往返', () => {
        const first = mergeSceneVisits(parseSceneVisitLedger(null), collectSceneVisits(parseDistillProtocol(RAW), 3, '第3章'));
        const again = mergeSceneVisits(first, collectSceneVisits(parseDistillProtocol(RAW), 3, '第3章'));
        expect(again.records).toHaveLength(2);
        const round = parseSceneVisitLedger(serializeSceneVisitLedger(again));
        expect(round.records).toEqual(again.records);
    });

    it('按地点汇总到访章，提示词只取当前章之前', () => {
        let ledger = mergeSceneVisits(parseSceneVisitLedger(null), collectSceneVisits(parseDistillProtocol(RAW), 3, '第3章'));
        ledger = mergeSceneVisits(ledger, collectSceneVisits(parseDistillProtocol(RAW), 5, '第5章'));
        const summary = visitsByLocation(ledger);
        expect(summary.get('山门')?.visited).toEqual([3, 5]);

        const prompt = formatSceneVisitsForPrompt(ledger, 5);
        expect(prompt).toContain('【地图到访');
        expect(prompt).toContain('山门');
        expect(prompt).toContain('第3章');
        expect(prompt).not.toContain('第5章');
    });

    it('无到访时提示词为空串', () => {
        expect(formatSceneVisitsForPrompt(parseSceneVisitLedger(null), 5)).toBe('');
    });

    it('从 Scene展开 解析计划到访（地点/在场人物/章号）', () => {
        const raw = [
            '## 场景1：入山',
            'location: [[山门]]',
            'characters: 林昭、老道士',
            'objective: 入门',
            '## 场景2：藏经阁',
            'location: 藏经阁',
            'characters: 林昭',
        ].join('\n');
        const records = parseScenePlanFile(
            '示例项目/03-大纲与章节/步骤结果/第1卷/第2章/第2章_入山_Scene展开.md',
            raw,
        );
        expect(records).toHaveLength(2);
        expect(records[0]).toMatchObject({
            chapter: 2,
            chapterName: '第2章_入山',
            location: '山门',
            source: 'outline',
            status: 'planned',
            characters: ['林昭', '老道士'],
        });
        expect(records[1].location).toBe('藏经阁');
    });

    it('计划到访整体替换：保留 distill，清掉旧 outline', () => {
        let ledger = mergeSceneVisits(
            parseSceneVisitLedger(null),
            collectSceneVisits(parseDistillProtocol(RAW), 2, '第2章'),
        );
        ledger = mergeSceneVisits(ledger, collectPlannedVisits(2, '第2章', [{ location: '旧地点' }]));
        expect(ledger.records.filter((record) => record.source === 'outline')).toHaveLength(1);

        const replaced = replaceOutlineVisits(ledger, collectPlannedVisits(2, '第2章', [{ location: '新地点' }]));
        expect(replaced.records.filter((record) => record.source === 'outline').map((record) => record.location)).toEqual(['新地点']);
        expect(replaced.records.some((record) => record.source === 'distill')).toBe(true);
    });

    it('单章替换只影响本章 outline', () => {
        let ledger = mergeSceneVisits(parseSceneVisitLedger(null), collectPlannedVisits(2, '第2章', [{ location: 'A' }]));
        ledger = mergeSceneVisits(ledger, collectPlannedVisits(3, '第3章', [{ location: 'B' }]));
        const replaced = replaceOutlineVisitsForChapter(ledger, 2, collectPlannedVisits(2, '第2章', [{ location: 'A2' }]));
        expect(replaced.records.filter((record) => record.source === 'outline').map((record) => record.location)).toEqual(['A2', 'B']);
    });

    it('计划到访提示词只取当前章与下一章', () => {
        let ledger = mergeSceneVisits(parseSceneVisitLedger(null), collectPlannedVisits(3, '第3章', [{ location: '山门' }]));
        ledger = mergeSceneVisits(ledger, collectPlannedVisits(4, '第4章', [{ location: '藏经阁' }]));
        ledger = mergeSceneVisits(ledger, collectPlannedVisits(6, '第6章', [{ location: '禁地' }]));
        const prompt = formatPlannedVisitsForPrompt(ledger, 3);
        expect(prompt).toContain('第3章：山门');
        expect(prompt).toContain('第4章：藏经阁');
        expect(prompt).not.toContain('禁地');
    });
});
