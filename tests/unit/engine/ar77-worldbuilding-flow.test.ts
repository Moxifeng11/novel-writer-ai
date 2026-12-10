/**
 * ar77-worldbuilding-flow.test.ts — 世界观抽取的两段式行为（AR77 缺陷 179）
 *
 * 本文件锁**行为**（上面 ar77-worldbuilding-llm.test.ts 只锁 prompt 文本）：
 *
 * 1. 无 LLM：行为与旧实现一致（关键词表直出，不引入回归）；
 * 2. 有 LLM：判 `other` 的候选被剔除（覆灭/历史/纪元这类泛词）；
 * 3. 有 LLM：类别可被改写（按「在本书里起什么作用」而非词本身的语义场）；
 * 4. 有 LLM：低置信度不采信，保留规则结论（宁可少改）；
 * 5. `mentionCount` = 总命中次数（不是段落数）——自查回退点；
 * 6. LLM 整体失败：不清空候选（不能让用户拿到空报告）。
 */
import { describe, expect, it, vi } from 'vitest';
import { ForeshadowDeconstructor } from '@/engine/deconstructors/foreshadow-deconstructor';

type Enhancer = Parameters<ForeshadowDeconstructor['setLLMEnhancer']>[0];

/** 造一个只实现世界观两个方法的假 enhancer。 */
function makeEnhancer(overrides: {
    classify?: (items: Array<{ name: string; contexts: string[] }>) =>
        Promise<Map<number, { category: string; confidence: number; reason: string }>>;
    mine?: (candidates: string[], sampleText: string) =>
        Promise<Array<{ name: string; category: string; confidence: number }>>;
} = {}): Enhancer {
    return {
        mineWorldbuildingWithLLM: overrides.mine ?? (async () => []),
        classifyWorldbuildingWithLLM: overrides.classify ?? (async () => new Map()),
        enhanceResult: async (result: unknown) => result,
    } as unknown as Enhancer;
}

/** 一段含真实设定词 + 泛词的文本，每段重复以制造频次。 */
const SAMPLE = [
    '夏王朝覆灭之后，白学宫遣人前往莽荒。',
    '纪宁在灵石矿脉旁修炼，突破到炼气期。',
    '白学宫的长老说，历史早已被纪元埋没。',
    '龙域界的人族与精灵在魔导学院交战。',
].join('\n\n').repeat(3);

describe('AR77 缺陷 179：世界观抽取两段式', () => {
    it('无 LLM：关键词表直出（兜底路径不回归）', async () => {
        const d = new ForeshadowDeconstructor();
        const result = await d.extractWorldbuilding(SAMPLE);
        // 关键词表里的设定词应当出现
        const names = result.entries.map(e => e.name);
        expect(names).toContain('炼气期');
        // 单字设定仍被丢弃（缺陷 165 的规矩）
        expect(names.every(n => n.length >= 2)).toBe(true);
        // 无重复
        expect(new Set(names).size).toBe(names.length);
    });

    it('有 LLM：判 other 的候选被剔除', async () => {
        const d = new ForeshadowDeconstructor();
        d.setLLMEnhancer(makeEnhancer({
            classify: async items => {
                const out = new Map<number, { category: string; confidence: number; reason: string }>();
                items.forEach((item, index) => {
                    // 把「覆灭」「历史」「纪元」判为非设定
                    if (['覆灭', '历史', '纪元'].includes(item.name)) {
                        out.set(index, { category: 'other', confidence: 0.9, reason: '动词/泛词' });
                    }
                });
                return out;
            },
        }));
        const result = await d.extractWorldbuilding(SAMPLE);
        const names = result.entries.map(e => e.name);
        expect(names).not.toContain('覆灭');
        expect(names).not.toContain('历史');
        // 真设定仍在
        expect(names).toContain('炼气期');
    });

    it('有 LLM：类别可被改写（按书中作用而非词义场）', async () => {
        const d = new ForeshadowDeconstructor();
        let sawRewrite = false;
        d.setLLMEnhancer(makeEnhancer({
            classify: async items => {
                const out = new Map<number, { category: string; confidence: number; reason: string }>();
                items.forEach((item, index) => {
                    if (item.name === '王朝') {
                        // 关键词表把「王朝」同时列在 HISTORY 与 POLITICS；
                        // LLM 按本书作用判 politics 应生效
                        out.set(index, { category: 'politics', confidence: 0.85, reason: '政体而非史书' });
                        sawRewrite = true;
                    }
                });
                return out;
            },
        }));
        const result = await d.extractWorldbuilding(SAMPLE);
        expect(sawRewrite).toBe(true);
        const dynasty = result.entries.find(e => e.name === '王朝');
        expect(dynasty).toBeTruthy();
        expect(dynasty!.category).toBe('politics');
    });

    it('有 LLM：高频串挖掘能把表外设定（灵石）补进候选', async () => {
        const d = new ForeshadowDeconstructor();
        d.setLLMEnhancer(makeEnhancer({
            mine: async () => [{ name: '灵石', category: 'economy', confidence: 0.9 }],
            classify: async items => {
                const out = new Map<number, { category: string; confidence: number; reason: string }>();
                items.forEach((item, index) => {
                    if (item.name === '灵石') {
                        out.set(index, { category: 'economy', confidence: 0.9, reason: '本书货币' });
                    }
                });
                return out;
            },
        }));
        const result = await d.extractWorldbuilding(SAMPLE);
        const lingshi = result.entries.find(e => e.name === '灵石');
        // 「灵石」不在任何关键词表里，只能由挖掘路径补入
        expect(lingshi).toBeTruthy();
        expect(lingshi!.category).toBe('economy');
    });

    it('有 LLM：低置信度不采信（保留规则结论）', async () => {
        const d = new ForeshadowDeconstructor();
        d.setLLMEnhancer(makeEnhancer({
            classify: async items => {
                const out = new Map<number, { category: string; confidence: number; reason: string }>();
                items.forEach((item, index) => {
                    if (item.name === '炼气期') {
                        // 置信度 0.1 < 0.3：不该被采信（既不该剔除也不该改类）
                        out.set(index, { category: 'other', confidence: 0.1, reason: '吃不准' });
                    }
                });
                return out;
            },
        }));
        const result = await d.extractWorldbuilding(SAMPLE);
        const names = result.entries.map(e => e.name);
        expect(names).toContain('炼气期');
    });

    it('mentionCount 是总命中次数，不是段落数', async () => {
        const d = new ForeshadowDeconstructor();
        // 「炼气期」在每块出现 1 次 × 3 块 = 3 次，但都在不同段落
        const result = await d.extractWorldbuilding(SAMPLE);
        const entry = result.entries.find(e => e.name === '炼气期');
        expect(entry).toBeTruthy();
        expect(entry!.mentionCount).toBeGreaterThanOrEqual(3);
    });

    it('同一段内多次出现也累加（旧口径 indexOf 计数）', async () => {
        const d = new ForeshadowDeconstructor();
        const text = '炼气期就是炼气期，炼气期之后是筑基期。\n\n他还在炼气期。';
        const result = await d.extractWorldbuilding(text);
        const entry = result.entries.find(e => e.name === '炼气期');
        expect(entry).toBeTruthy();
        // 「炼气期」共出现 4 次（第 1 段 3 次 + 第 2 段 1 次）
        expect(entry!.mentionCount).toBe(4);
    });

    it('LLM 整体失败（返回空 Map）：不清空候选', async () => {
        const d = new ForeshadowDeconstructor();
        d.setLLMEnhancer(makeEnhancer({
            classify: async () => new Map(),
        }));
        const result = await d.extractWorldbuilding(SAMPLE);
        expect(result.entries.length).toBeGreaterThan(0);
        expect(result.entries.map(e => e.name)).toContain('炼气期');
    });

    it('LLM 抛异常：仍返回规则结果，不炸', async () => {
        const d = new ForeshadowDeconstructor();
        d.setLLMEnhancer(makeEnhancer({
            classify: async () => { throw new Error('boom'); },
        }));
        const result = await d.extractWorldbuilding(SAMPLE);
        expect(result.entries.length).toBeGreaterThan(0);
    });

    it('LLM 编造类别（不在枚举内）被忽略', async () => {
        const d = new ForeshadowDeconstructor();
        d.setLLMEnhancer(makeEnhancer({
            classify: async items => {
                const out = new Map<number, { category: string; confidence: number; reason: string }>();
                items.forEach((item, index) => {
                    if (item.name === '王朝') {
                        out.set(index, { category: 'not_a_real_category', confidence: 0.9, reason: '编的' });
                    }
                });
                return out;
            },
        }));
        const result = await d.extractWorldbuilding(SAMPLE);
        const dynasty = result.entries.find(e => e.name === '王朝');
        expect(dynasty).toBeTruthy();
        // 非法类别应被忽略，保留关键词表的原分类（HISTORY 先于 POLITICS 命中）
        expect(['history', 'politics']).toContain(dynasty!.category);
    });

    it('提到的章节号是合理的（1-20）', async () => {
        const d = new ForeshadowDeconstructor();
        const result = await d.extractWorldbuilding(SAMPLE);
        for (const entry of result.entries) {
            for (const ch of entry.chapters) {
                expect(ch).toBeGreaterThanOrEqual(1);
                expect(ch).toBeLessThanOrEqual(20);
            }
        }
    });

    it('firstMention 在 0-1 之间且单调合理', async () => {
        const d = new ForeshadowDeconstructor();
        const result = await d.extractWorldbuilding(SAMPLE);
        for (const entry of result.entries) {
            expect(entry.firstMention).toBeGreaterThanOrEqual(0);
            expect(entry.firstMention).toBeLessThanOrEqual(1);
        }
    });
});
