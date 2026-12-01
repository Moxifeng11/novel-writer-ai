import { describe, expect, it } from 'vitest';
import { readSceneCardAuditFromText } from '../../../services/scene-card-audit-service';

describe('scene-card-audit-service — 文本审计入口', () => {
    it('空文本返回 empty，不是通过', () => {
        const result = readSceneCardAuditFromText('');
        expect(result.empty).toBe(true);
        expect(result.coverage).toBe(0);
    });

    it('完整场景返回 100%', () => {
        const result = readSceneCardAuditFromText(`## 场景1：夜探
pov: 林晚
time: 亥时
location: 书房外
objective: 找密信
conflict: 父亲在门内
turn: 听见咳血
exit_state: 决定破门
`);
        expect(result.empty).toBe(false);
        expect(result.complete).toBe(1);
        expect(result.coverage).toBe(100);
    });
});
