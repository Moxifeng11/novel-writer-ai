/**
 * opening-explore — 开书探讨受管块
 *
 * 验收：11 步定义、幂等写入、保留设定库其他内容、情节脉络依赖前 9 步。
 */
import { describe, it, expect } from 'vitest';
import {
    EXPLORE_CONTAINER_END,
    EXPLORE_CONTAINER_START,
    OPENING_EXPLORE_STEPS,
    exploreProgress,
    missingExploreDependencies,
    parseOpeningExploreAnswers,
    upsertOpeningExploreAnswer,
} from '../../../shared/opening-explore';

describe('opening-explore', () => {
    it('定义 11 步，情节脉络依赖前 9 步', () => {
        expect(OPENING_EXPLORE_STEPS).toHaveLength(11);
        const plot = OPENING_EXPLORE_STEPS.find((step) => step.id === 'plot');
        expect(plot?.dependsOn).toHaveLength(9);
        expect(plot?.dependsOn).toContain('hook');
        expect(plot?.dependsOn).toContain('map');
        expect(plot?.dependsOn).not.toContain('free');
    });

    it('写入/解析往返，重复写入幂等', () => {
        let doc = '# 设定库\n\n原有内容\n';
        doc = upsertOpeningExploreAnswer(doc, 'hook', '雨夜，葬礼上名字被念错');
        doc = upsertOpeningExploreAnswer(doc, 'hook', '雨夜，葬礼上名字被念错');
        expect(doc).toContain(EXPLORE_CONTAINER_START);
        expect(doc).toContain(EXPLORE_CONTAINER_END);
        expect(doc).toContain('原有内容');
        expect(doc.match(/NW-EXPLORE:hook:START/g)).toHaveLength(1);
        const answers = parseOpeningExploreAnswers(doc);
        expect(answers.hook).toBe('雨夜，葬礼上名字被念错');
    });

    it('多步顺序稳定，空答案删除该步', () => {
        let doc = upsertOpeningExploreAnswer('', 'world', '灵气复苏但折寿');
        doc = upsertOpeningExploreAnswer(doc, 'hook', '葬礼');
        const answers = parseOpeningExploreAnswers(doc);
        expect(Object.keys(answers)).toEqual(['hook', 'world']);
        doc = upsertOpeningExploreAnswer(doc, 'hook', '   ');
        expect(parseOpeningExploreAnswers(doc).hook).toBeUndefined();
        expect(doc).not.toContain('NW-EXPLORE:hook:START');
    });

    it('依赖缺失与进度', () => {
        const answers = { hook: 'x', world: 'y' };
        const plot = OPENING_EXPLORE_STEPS.find((step) => step.id === 'plot')!;
        expect(missingExploreDependencies(plot, answers)).toHaveLength(7);
        expect(exploreProgress(answers)).toEqual({ done: 2, total: 11 });
    });

    it('删空容器后不留下空壳', () => {
        let doc = upsertOpeningExploreAnswer('前文', 'hook', 'x');
        doc = upsertOpeningExploreAnswer(doc, 'hook', '');
        expect(doc).not.toContain(EXPLORE_CONTAINER_START);
        expect(doc).toContain('前文');
    });
});
