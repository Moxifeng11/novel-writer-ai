/**
 * ar72-suggestion-dedupe.test.ts — 重复识别不得重复堆积建议（AR72 缺陷 96）
 *
 * 真实事故：连续点两次「识别当前章节角色」，待审核从 64 条涨到 96 条，
 * 大半是同一批角色的副本；界面也没有批量清空入口。
 */
import { describe, expect, it } from 'vitest';
import { SuggestionManager } from '@/engine/suggestion-manager';

function makeManager() {
    return new SuggestionManager();
}

describe('SuggestionManager 去重', () => {
    it('同一角色重复添加时返回同一条建议', () => {
        const m = makeManager();
        const payload = { name: '沈默', evidence: [] } as never;
        const first = m.addSuggestion({ type: 'character' as never, confidence: 0.9, payload, source: 'rule' as never, reason: 'r' });
        const second = m.addSuggestion({ type: 'character' as never, confidence: 0.9, payload, source: 'rule' as never, reason: 'r' });

        expect(second).toBe(first);
        expect(m.getAllSuggestions()).toHaveLength(1);
    });

    it('不同角色各自保留', () => {
        const m = makeManager();
        m.addSuggestion({ type: 'character' as never, confidence: 0.9, payload: { name: '沈默' } as never, source: 'rule' as never, reason: 'r' });
        m.addSuggestion({ type: 'character' as never, confidence: 0.9, payload: { name: '老仆' } as never, source: 'rule' as never, reason: 'r' });

        const list = m.getAllSuggestions();
        expect(list).toHaveLength(2);
    });
});
