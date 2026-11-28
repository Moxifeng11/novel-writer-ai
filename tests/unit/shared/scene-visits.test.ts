/**
 * scene-visits — SC 到访账本（地图消费链）
 *
 * 验收：解析/合并幂等、只记录主角在场场景、提示词摘要只取当前章之前。
 */
import { describe, it, expect } from 'vitest';
import { parseDistillProtocol } from '../../../shared/distill-protocol';
import {
    collectSceneVisits,
    formatSceneVisitsForPrompt,
    mergeSceneVisits,
    parseSceneVisitLedger,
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
});
