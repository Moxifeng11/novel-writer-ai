/**
 * ar77-commercial-key-mapping.test.ts — LLM 返回中文 label 时仍能匹配到 key（AR77 缺陷 193）
 *
 * ## 真实运行时证据（Ollama qwen2.5:7b，2026-12-11）
 *
 * 注入 LLM 后跑真实文本，**耗时 101ms → 12,702ms**（LLM 确实被调了 12 秒），
 * 但 10 个子分**一个都没变**：
 *
 * ```
 * subBase: openingConflict 53.46 / infoDensity 100 / emotionalImpact 19.69 ...
 * subLlm:  openingConflict 53.46 / infoDensity 100 / emotionalImpact 19.69 ...  ← 完全相同
 * ```
 *
 * ## 根因：prompt 列表里只有中文 label，模型把 label 当 key 返回
 *
 * ```ts
 * // buildCommercialReviewPrompt 的列表行（旧）
 * return `${item.label}（规则分 ${item.ruleScore}）`;   // 「开篇冲突（规则分 53）」
 *
 * // reviewCommercialWithLLM 的过滤（旧）
 * const validKeys = new Set(items.map(i => i.key));       // openingConflict / infoDensity ...
 * .filter(item => validKeys.has(item.key));               // 「开篇冲突」不在其中 → 全丢
 * ```
 *
 * 实测模型返回：
 * ```json
 * [{"key":"开篇冲突","verdict":"strong","reason":"..."},
 *  {"key":"信息密度","verdict":"reasonable","reason":"..."},
 *  {"key":"情感冲击","verdict":"weak","reason":"..."}]
 * ```
 *
 * ## 修法（两层）
 *
 * 1. **prompt 侧**：列表行带 `key="openingConflict"`，明确要求原样返回 key；
 * 2. **代码侧**：`keyByLabel` 双向映射，中文 label 与英文 key 都接受，
 *    统一归一到英文 key —— 给不听话的模型兜底。
 *
 * ## 本测试锁什么
 *
 * 1. prompt 里同时出现英文 key 与中文 label；
 * 2. prompt 明确要求「原样返回 key」；
 * 3. 10 个 key 全部出现在 prompt 中。
 */
import { describe, expect, it } from 'vitest';
import { buildCommercialReviewPrompt } from '@/engine/llm-prompts';

const ITEMS = [
    { key: 'openingConflict', label: '开篇冲突', ruleScore: 53.46, evidence: [] },
    { key: 'infoDensity', label: '信息密度', ruleScore: 100, evidence: [] },
    { key: 'protagonistGoal', label: '主角目标', ruleScore: 33.23, evidence: [] },
    { key: 'goldenFinger', label: '金手指', ruleScore: 41.15, evidence: [] },
    { key: 'chapterHooks', label: '章节钩子', ruleScore: 54.16, evidence: [] },
    { key: 'characterImmersion', label: '人物代入感', ruleScore: 48.45, evidence: [] },
    { key: 'worldviewAttraction', label: '世界观吸引力', ruleScore: 57.79, evidence: [] },
    { key: 'dialogueQuality', label: '对话质量', ruleScore: 25.16, evidence: [] },
    { key: 'suspenseIntensity', label: '悬念强度', ruleScore: 45.41, evidence: [] },
    { key: 'emotionalImpact', label: '情感冲击', ruleScore: 19.69, evidence: [] },
];

describe('AR77 缺陷 193：商业复核的 key 映射', () => {
    const { systemPrompt, userPrompt } = buildCommercialReviewPrompt(ITEMS, '前三章原文节选');

    it('prompt 里同时出现英文 key 与中文 label', () => {
        const all = systemPrompt + userPrompt;
        for (const item of ITEMS) {
            expect(all, `应含 key ${item.key}`).toContain(item.key);
            expect(all, `应含 label ${item.label}`).toContain(item.label);
        }
    });

    it('列表行以 key="xxx" 的形式标注（模型能照抄）', () => {
        const all = systemPrompt + userPrompt;
        expect(all).toContain('key="openingConflict"');
        expect(all).toContain('key="emotionalImpact"');
    });

    it('明确要求「原样返回 key」（不是 label）', () => {
        const all = systemPrompt + userPrompt;
        expect(all).toMatch(/key.*原样返回|原样返回.*key/);
    });

    it('要求每项都输出 key', () => {
        const all = systemPrompt + userPrompt;
        expect(all).toContain('key:');
    });

    it('十个 key 一个不漏', () => {
        const all = systemPrompt + userPrompt;
        const missing = ITEMS.filter(i => !all.includes(i.key)).map(i => i.key);
        expect(missing).toEqual([]);
    });
});
