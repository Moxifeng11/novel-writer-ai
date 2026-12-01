import { describe, expect, it } from 'vitest';
import { parseSceneCards } from '../../../shared/scene-card-parser';
import { auditSceneCards } from '../../../shared/scene-card-audit';

const COMPLETE = `## 场景1：夜探
pov: 林晚
time: 亥时
location: 书房外
objective: 找到密信
conflict: 父亲在门内
turn: 听见咳血
exit_state: 决定破门
`;

describe('scene-card-audit — 分镜卡完整度', () => {
    it('空场景列表标记 empty，不能被当成通过', () => {
        const result = auditSceneCards([]);
        expect(result.empty).toBe(true);
        expect(result.total).toBe(0);
        expect(result.coverage).toBe(0);
    });

    it('必填齐全为 100%', () => {
        const result = auditSceneCards(parseSceneCards(COMPLETE));
        expect(result.empty).toBe(false);
        expect(result.total).toBe(1);
        expect(result.complete).toBe(1);
        expect(result.coverage).toBe(100);
        expect(result.issues.filter((issue) => issue.severity === 'error')).toHaveLength(0);
    });

    it('缺少必填字段给出 error 并定位到场景/字段', () => {
        const result = auditSceneCards(parseSceneCards(COMPLETE.replace('objective: 找到密信\n', '')));
        expect(result.complete).toBe(0);
        const error = result.issues.find((issue) => issue.field === 'objective');
        expect(error?.severity).toBe('error');
        expect(error?.sceneIndex).toBe(1);
        expect(error?.messageKey).toBe('sceneAudit.missing.objective');
    });

    it('缺少可选字段只给 warn', () => {
        const result = auditSceneCards(parseSceneCards(COMPLETE));
        const warn = result.issues.find((issue) => issue.field === 'emotion_arc');
        expect(warn?.severity).toBe('warn');
    });

    it('空白值按缺失处理', () => {
        const result = auditSceneCards(parseSceneCards(COMPLETE.replace('pov: 林晚', 'pov:   ')));
        expect(result.issues.some((issue) => issue.field === 'pov' && issue.severity === 'error')).toBe(true);
    });
});
