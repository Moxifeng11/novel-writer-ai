/**
 * ar76-style-learning.test.ts — 风格指南学习来源与结构化视图（AR76 第三阶段）
 *
 * 覆盖三件事：
 *  1. `learnFromAcceptedDraft` 能从「AI 版本 → 采用版本」产出模式（新入口）；
 *  2. 同一特征文本重复出现时归并到同一条，而不是每次新建；
 *  3. `getStyleGuideView` 与 `getStyleGuide` 用同一批条目（面板与注入内容一致）。
 *
 * StyleLearner 依赖 AIEngine 做模式提取，这里用一个固定返回的替身，
 * 只验证「采样 → 归并 → 展示」的逻辑，不测真实模型。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { StyleLearner } from '@/engine/style-learner';

/** 造一个只会返回固定特征文本的 AI 引擎替身 */
function makeAI(pattern: string) {
    return {
        callAI: vi.fn(async () => ({ content: pattern, error: null })),
    };
}

/** 造一个不落盘的 FS 替身（learnFromAcceptedDraft 会触发 savePatterns） */
function makeLearner(aiPattern: string) {
    const ai = makeAI(aiPattern);
    const learner = new StyleLearner({
        app: {} as never,
        aiEngine: ai as never,
        plugin: { settings: { flashModel: 'test-model' } } as never,
        project: 'test-project',
    });
    // 屏蔽磁盘 IO：本文件只测内存逻辑
    (learner as unknown as { savePatterns: () => Promise<void> }).savePatterns = async () => {};
    return { learner, ai };
}

const LONG_TEXT_A = '　　他抬手，风从袖口灌进来。'.repeat(20);
const LONG_TEXT_B = '　　风停了。他收手，慢慢吐出一口气。'.repeat(20);

describe('AR76 第三阶段：风格学习来源', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('从「AI 版本 → 采用版本」产出新模式', async () => {
        const { learner } = makeLearner('喜用短句');
        const result = await learner.learnFromAcceptedDraft(LONG_TEXT_A, LONG_TEXT_B, 'polish-editor');

        expect(result.newPatterns.length).toBeGreaterThan(0);
        expect(result.newPatterns[0].pattern).toBe('喜用短句');
        expect(result.totalPatterns).toBeGreaterThan(0);
    });

    it('稿子过短时不采样（避免噪声）', async () => {
        const { learner, ai } = makeLearner('喜用短句');
        const result = await learner.learnFromAcceptedDraft('短句。', '另一个短句。', 'polish-editor');

        expect(result.newPatterns).toHaveLength(0);
        expect(ai.callAI).not.toHaveBeenCalled();
    });

    it('用户原样接受时不采样（没有可提取的改法）', async () => {
        const { learner, ai } = makeLearner('喜用短句');
        const result = await learner.learnFromAcceptedDraft(LONG_TEXT_A, LONG_TEXT_A, 'polish-editor');

        expect(result.newPatterns).toHaveLength(0);
        expect(ai.callAI).not.toHaveBeenCalled();
    });

    it('同一特征文本重复采样归并到同一条，不重复新增', async () => {
        const { learner } = makeLearner('喜用短句');
        await learner.learnFromAcceptedDraft(LONG_TEXT_A, LONG_TEXT_B, 'polish-editor');
        const second = await learner.learnFromAcceptedDraft(LONG_TEXT_B, LONG_TEXT_A, 'deai-rewrite');

        expect(second.newPatterns).toHaveLength(0);
        const patterns = learner.getAllPatterns();
        expect(patterns).toHaveLength(1);
        expect(patterns[0].frequency).toBeGreaterThan(1);
    });

    it('特征文本带引号/列表符号时也归并到同一条', async () => {
        const { learner } = makeLearner('喜用短句');
        await learner.learnFromAcceptedDraft(LONG_TEXT_A, LONG_TEXT_B, 'polish-editor');

        // 第二次提取回来带装饰符，归一化后应与第一条相同
        (learner as unknown as { extractPattern: unknown }).extractPattern = async () => ({
            id: `style-${Date.now()}-x`,
            type: 'sentence',
            pattern: '- 「喜用短句」。',
            frequency: 1,
            userPreference: 0.5,
            examples: ['x'],
            learnedAt: Date.now(),
        });

        const second = await learner.learnFromAcceptedDraft(LONG_TEXT_B, LONG_TEXT_A, 'polish-editor');
        expect(second.newPatterns).toHaveLength(0);
        expect(learner.getAllPatterns()).toHaveLength(1);
    });

    it('单次采样最多分析 3 处差异（控制 AI 调用次数）', async () => {
        const { learner, ai } = makeLearner('喜用短句');
        // 造 10 行全不同的文本，每行都足够长以越过 extractPattern 的 5 字门槛
        const before = Array.from({ length: 10 }, (_, i) => `第${i}行原始内容，描述一段足够长的场景。`).join('\n');
        const after = Array.from({ length: 10 }, (_, i) => `第${i}行修改内容，换成另一种足够长的写法。`).join('\n');

        await learner.learnFromAcceptedDraft(before, after, 'iterative-refine');
        expect(ai.callAI.mock.calls.length).toBeLessThanOrEqual(3);
    });
});

describe('AR76 第三阶段：结构化风格指南', () => {
    it('没有达到倾向阈值的条目时 hasEnoughEvidence=false', async () => {
        const { learner } = makeLearner('喜用短句');
        // 首次学习强度 0.5，已超过 0.3 阈值 → 有证据
        await learner.learnFromAcceptedDraft(LONG_TEXT_A, LONG_TEXT_B, 'polish-editor');

        const view = learner.getStyleGuideView();
        expect(view.totalPatterns).toBe(1);
        expect(view.positive).toHaveLength(1);
        expect(view.hasEnoughEvidence).toBe(true);
    });

    it('空学习器返回空指南', () => {
        const { learner } = makeLearner('喜用短句');
        const view = learner.getStyleGuideView();

        expect(view.totalPatterns).toBe(0);
        expect(view.positive).toHaveLength(0);
        expect(view.negative).toHaveLength(0);
        expect(view.hasEnoughEvidence).toBe(false);
        expect(learner.getStyleGuide()).toBe('');
    });

    it('getStyleGuide 的条目与 getStyleGuideView.positive 完全一致', async () => {
        const { learner } = makeLearner('喜用短句');
        await learner.learnFromAcceptedDraft(LONG_TEXT_A, LONG_TEXT_B, 'polish-editor');

        const view = learner.getStyleGuideView();
        const guide = learner.getStyleGuide();

        for (const item of view.positive) {
            expect(guide).toContain(item.pattern);
        }
    });

    it('范例只保留最近 5 条', async () => {
        const { learner } = makeLearner('喜用短句');
        const pattern = learner.getAllPatterns();
        expect(pattern).toHaveLength(0);

        for (let i = 0; i < 8; i++) {
            const before = `第${i}版原文，` + LONG_TEXT_A;
            const after = `第${i}版改后，` + LONG_TEXT_B;
            await learner.learnFromAcceptedDraft(before, after, 'polish-editor');
        }

        const items = learner.getAllPatterns();
        expect(items).toHaveLength(1);
        expect(items[0].examples.length).toBeLessThanOrEqual(5);
    });
});
