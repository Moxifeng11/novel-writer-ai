/**
 * ar77-cultivation-similarity.test.ts — 同义硬编码会误合并角色（AR77 缺陷 184）
 *
 * ## 问题
 *
 * `semanticSimilarity` 里有一条：
 *
 * ```ts
 * const CULTIVATION_WORDS = new Set(['修炼', '修练', '修行', '修持']);
 * if (CULTIVATION_WORDS.has(normA) && CULTIVATION_WORDS.has(normB)) {
 *   similarity = Math.max(similarity, 0.85);
 * }
 * ```
 *
 * 调用链：
 * ```
 * semanticSimilarity
 *   → CharacterDeconstructor.calculateNameSimilarity
 *   → isSameCharacter（阈值 0.85）
 *   → mergeDuplicateCharacters
 * ```
 *
 * 于是「修炼」与「修行」会被当成**同一个角色的别名**。
 * 这两词共用「修」字，Jaccard 本来就是 1/3 ≈ 0.33，
 * 抬到 0.85 等于凭空保证「同义」——同义判断本就不该由 4 词表担保。
 *
 * ## 修法
 *
 * 删除这条硬编码。需要判同义时走 LLM（已有 `classifyRelationsWithLLM`）。
 *
 * ## 本测试锁什么
 *
 * 1. 「修炼」「修行」「修持」「修练」两两相似度不再被抬到 0.85；
 * 2. 真正相近的名字（如 纪宁 / 纪宁儿）仍维持高相似度（不误伤原有能力）。
 */
import { describe, expect, it } from 'vitest';
import { SemanticAnalyzer } from '@/engine/semantic-analyzer';

describe('AR77 缺陷 184：修炼类同义硬编码已移除', () => {
    it('「修炼」与「修行」不再被强制判为 0.85 相似', () => {
        const sim = SemanticAnalyzer.semanticSimilarity('修炼', '修行');
        expect(sim).toBeLessThan(0.85);
    });

    it('「修炼」与「修持」不再被强制判为 0.85 相似', () => {
        const sim = SemanticAnalyzer.semanticSimilarity('修炼', '修持');
        expect(sim).toBeLessThan(0.85);
    });

    it('「修练」与「修炼」不再被强制判为 0.85 相似', () => {
        const sim = SemanticAnalyzer.semanticSimilarity('修练', '修炼');
        expect(sim).toBeLessThan(0.85);
    });

    it('四词两两组合全部低于合并阈值 0.85', () => {
        const words = ['修炼', '修练', '修行', '修持'];
        for (let i = 0; i < words.length; i += 1) {
            for (let j = i + 1; j < words.length; j += 1) {
                const sim = SemanticAnalyzer.semanticSimilarity(words[i], words[j]);
                expect(sim, `${words[i]} vs ${words[j]}`).toBeLessThan(0.85);
            }
        }
    });

    it('真正相近的短名仍保持相似（不误伤原有能力）', () => {
        // 共享两字：Jaccard = 2/3 ≈ 0.67 → ×0.9 ≈ 0.6
        const sim = SemanticAnalyzer.semanticSimilarity('纪宁', '纪宁儿');
        expect(sim).toBeGreaterThan(0.3);
    });

    it('完全相同的名字相似度为 1（原有行为保留）', () => {
        expect(SemanticAnalyzer.semanticSimilarity('纪宁', '纪宁')).toBe(1);
    });
});
