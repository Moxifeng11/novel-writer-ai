/**
 * ar77-llm-cache-scope-287.test.ts — LLM 判定缓存必须带模型作用域，清缓存必须清全（AR77 缺陷 287）
 *
 * ## 问题
 *
 * - `verifyCache` 键 = 候选名 + `textSample.slice(0, 400)`——不含模型 / prompt 版本；
 * - `aliasPairCache` 键 = 仅 `短名|长名`——连文本都不含，换书/换模型都会复用旧判定；
 * - `clearLLMCache()` 只清 `verifyCache` + `titleCache`，漏了 `aliasPairCache` 等 13 个缓存；
 * - `ensureLlmEnhancer()` 在已有实例时直接 return——设置里换模型/供应商后本会话继续用旧实例。
 *
 * ## 现场证据（2026-12-21）
 *
 * 运行中 `scheduler.llmEnhancer.aliasPairCache` 里仍挂着上一轮的三对判定：
 * `罗睺/罗睺神 same=true 0.78`、`白袍/白袍少年 same=false`、`白袍/白袍老者 same=false`。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LLMEnhancer, type LLMCaller } from '../../../engine/llm-enhancer';

const ROOT = process.cwd();
const enhSrc = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');
const schedSrc = readFileSync(join(ROOT, 'engine/deconstruction-scheduler.ts'), 'utf8');

describe('AR77-287 LLM 判定缓存作用域', () => {
    it('所有缓存键经 scopedCacheKey（含模型/温度/上限）', () => {
        expect(enhSrc).toContain('AR77 缺陷 287');
        expect(enhSrc).toContain('private scopedCacheKey(raw: string): string {');
        expect(enhSrc).toContain('const scope = `${this.options.llmModel ?? \'\'}');
        // 不允许再有裸 simpleHash 作为缓存键
        expect(enhSrc).not.toContain('const cacheKey = this.simpleHash(');
        const scopedCalls = (enhSrc.match(/const cacheKey = this\.scopedCacheKey\(/g) ?? []).length;
        expect(scopedCalls).toBeGreaterThanOrEqual(14);
    });

    it('clearLLMCache 清全部判定缓存（含 aliasPairCache）', () => {
        const idx = enhSrc.indexOf('clearLLMCache(): void {');
        const block = enhSrc.slice(idx, idx + 1400);
        expect(block).toContain('this.verifyCache.clear();');
        expect(block).toContain('this.aliasPairCache.clear();');
        expect(block).toContain('this.relationCache.clear();');
        expect(block).toContain('this.showTellReviewCache.clear();');
    });

    it('ensureLlmEnhancer 在模型/供应商/端点变化时重建并清缓存', () => {
        const idx = schedSrc.indexOf('private ensureLlmEnhancer(): void {');
        const block = schedSrc.slice(idx, idx + 2600);
        expect(block).toContain('llmEnhancerKey');
        expect(block).toContain('this.llmEnhancer.clearLLMCache();');
        expect(block).toContain('LLM 增强配置已变化，重建增强器并清空旧缓存');
        expect(block).not.toContain('if (this.llmEnhancer) return;');
    });

    it('rerunBook 清 LLM 判定缓存', () => {
        const idx = schedSrc.indexOf('async rerunBook(');
        const block = schedSrc.slice(idx, idx + 1500);
        expect(block).toContain('this.llmEnhancer?.clearLLMCache();');
    });
});

describe('AR77-287 行为：不同模型不共用缓存', () => {
    it('verifyAliasPairs 换模型必须重新调用', async () => {
        const calls: string[] = [];
        const mk = (model: string): LLMCaller => ({
            callAI: async (_s, _u, m) => {
                calls.push(String(m));
                return { content: '[{"shortName":"罗睺","longName":"罗睺神","samePerson":true,"confidence":0.78}]' };
            },
        });
        const a = new LLMEnhancer(mk('model-a'), { llmModel: 'model-a' });
        const b = new LLMEnhancer(mk('model-b'), { llmModel: 'model-b' });
        const text = '罗睺神道：“罗睺在此。”罗睺神点头。罗睺看着远方。'.repeat(3);
        await a.verifyAliasPairs(['罗睺', '罗睺神'], text);
        await b.verifyAliasPairs(['罗睺', '罗睺神'], text);
        expect(calls).toEqual(['model-a', 'model-b']);
    });

    it('同一模型同一文本命中缓存，不再重复调用', async () => {
        let count = 0;
        const caller: LLMCaller = {
            callAI: async () => {
                count += 1;
                return { content: '[{"shortName":"罗睺","longName":"罗睺神","samePerson":true,"confidence":0.78}]' };
            },
        };
        const e = new LLMEnhancer(caller, { llmModel: 'model-a' });
        const text = '罗睺神道：“罗睺在此。”罗睺神点头。'.repeat(3);
        await e.verifyAliasPairs(['罗睺', '罗睺神'], text);
        await e.verifyAliasPairs(['罗睺', '罗睺神'], text);
        expect(count).toBe(1);
        e.clearLLMCache();
        await e.verifyAliasPairs(['罗睺', '罗睺神'], text);
        expect(count).toBe(2);
    });

    it('换文本后别名对缓存失效（旧键只含名字）', async () => {
        const seen: string[] = [];
        const caller: LLMCaller = {
            callAI: async (_s, u) => {
                seen.push(u);
                return { content: '[{"shortName":"白袍","longName":"白袍老者","samePerson":false,"confidence":0.8}]' };
            },
        };
        const e = new LLMEnhancer(caller, { llmModel: 'model-a' });
        await e.verifyAliasPairs(['白袍', '白袍老者'], '白袍老者站在山巅。白袍随风。'.repeat(3));
        await e.verifyAliasPairs(['白袍', '白袍老者'], '另一本书里白袍是少年。白袍老者是掌门。'.repeat(3));
        expect(seen.length).toBe(2);
    });
});
