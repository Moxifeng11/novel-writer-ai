/**
 * ar77-style-overall-llm.test.ts — 风格归类必须消费 LLM 结论（AR77 缺陷 173）
 *
 * ## 真实现象
 *
 * `buildStylePrompt` 原本只让 LLM 输出 `styleKeywords` / `rhetoricFeatures`：
 * ```json
 * {"styleKeywords":["古风","武侠","简练"],"rhetoricFeatures":["比喻"]}
 * ```
 * 但这两个字段在 `StyleAnalysisResult` 里**没有任何消费方**——
 * `enhanceResult` 的浅合并把它们塞进结果，然后没人读。
 *
 * 而真正的风格结论 `overallStyle.primaryStyle` 一直由规则版产出：
 * ```
 * primaryStyle: "苍茫"   ← 题材关键词命中
 * confidence: 1          ← 规则硬给 1.0（其实没有「把握」这个概念）
 * ```
 *
 * 即：**LLM 的结论被写进结果但没人读，用户看到的是关键词频率拼出来的标签。**
 *
 * ## 修复
 *
 * 1. prompt 直接输出 `primaryStyle` / `secondaryStyle` / `confidence`；
 * 2. `applyLlmOverallStyle` 把它们合并进 `overallStyle`（LLM 有结论就用 LLM 的，
 *    缺字段或 confidence < 0.3 时保留规则结果）；
 * 3. `styleScores` 保留规则版分布（LLM 不产分布）。
 *
 * ## 真实效果
 *
 * | | 修复前 | 修复后 |
 * |---|---|---|
 * | primaryStyle | 苍茫（关键词命中）| **快节奏**（LLM）|
 * | secondaryStyle | — | **白描** |
 * | confidence | 1（规则硬给）| **0.72**（LLM 自评）|
 */
import { describe, expect, it } from 'vitest';
import { getDimensionPrompt } from '@/engine/llm-prompts';

describe('AR77 缺陷 173：风格 prompt 必须产出 overallStyle 字段', () => {
    const { systemPrompt } = getDimensionPrompt('style', '他抬头望向苍茫的山峦。');

    it('要求输出 primaryStyle（不再是只有 styleKeywords）', () => {
        expect(systemPrompt).toContain('primaryStyle');
    });

    it('要求输出 secondaryStyle 与 confidence', () => {
        expect(systemPrompt).toContain('secondaryStyle');
        expect(systemPrompt).toContain('confidence');
    });

    it('明确 primaryStyle 要概括「整体行文倾向」而非罗列特征', () => {
        expect(systemPrompt).toContain('整体行文倾向');
    });

    it('要求拿不准给低 confidence（避免硬贴标签）', () => {
        expect(systemPrompt).toContain('拿不准');
        expect(systemPrompt).toMatch(/0\.4/);
    });

    it('styleKeywords 保留为补充字段（向后兼容既有消费方）', () => {
        expect(systemPrompt).toContain('styleKeywords');
        expect(systemPrompt).toContain('补充说明');
    });
});
