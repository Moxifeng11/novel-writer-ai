import { describe, expect, it } from 'vitest';
import { computeChapterProductionState } from '../../../shared/chapter-production-state';
import type { SceneCardAuditResult } from '../../../shared/scene-card-audit';

const completeScenes: SceneCardAuditResult = {
    total: 2,
    complete: 2,
    incomplete: 0,
    empty: false,
    coverage: 100,
    issues: [],
};

const noScenes: SceneCardAuditResult = {
    total: 0,
    complete: 0,
    incomplete: 0,
    empty: true,
    coverage: 0,
    issues: [],
};

describe('chapter-production-state — 章节生产阶段', () => {
    it('无大纲为 empty', () => {
        const state = computeChapterProductionState({
            hasOutline: false,
            sceneCards: noScenes,
            hasBody: false,
            hasQualityReport: false,
            isSettled: false,
        });
        expect(state.stage).toBe('empty');
        expect(state.blockers).toContain('scene-cards');
    });

    it('有大纲无正文为 planned', () => {
        expect(computeChapterProductionState({
            hasOutline: true, sceneCards: completeScenes, hasBody: false, hasQualityReport: false, isSettled: false,
        }).stage).toBe('planned');
    });

    it('有正文无质量报告为 drafted', () => {
        expect(computeChapterProductionState({
            hasOutline: true, sceneCards: completeScenes, hasBody: true, hasQualityReport: false, isSettled: false,
        }).stage).toBe('drafted');
    });

    it('有质量报告未结算为 checked', () => {
        expect(computeChapterProductionState({
            hasOutline: true, sceneCards: completeScenes, hasBody: true, hasQualityReport: true, isSettled: false,
        }).stage).toBe('checked');
    });

    it('已结算为 settled，且场景卡不完整不阻断阶段', () => {
        const state = computeChapterProductionState({
            hasOutline: true,
            sceneCards: { ...completeScenes, incomplete: 1, complete: 1 },
            hasBody: true,
            hasQualityReport: true,
            isSettled: true,
        });
        expect(state.stage).toBe('settled');
        expect(state.blockers).toContain('scene-cards');
    });
});
