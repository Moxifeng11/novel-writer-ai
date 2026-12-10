/**
 * ar77-entity-type-llm.test.ts — 伏笔类型判定交给 LLM（AR77 缺陷 172）
 *
 * ## 为什么规则不够
 *
 * 旧实现是 7 层关键词/后缀匹配（`ITEM_SUFFIXES` 剑/刀/丹…、
 * `SKILL_SUFFIXES` 经/法/诀…、`SETTING_KEYWORDS` 秘境/禁地…、
 * `EVENT_KEYWORDS` 预言/诅咒…）。实测同时**误判**与**漏判**：
 *
 * | 候选 | 规则判定 | 实际 |
 * |---|---|---|
 * | `这令` | 硬塞某个类型 | 碎片（「这」+「令」）|
 * | `就已经` | 硬塞 | 副词短语 |
 * | `持着北冥剑` | item（撞上「剑」后缀）| 碎片（「持着」+「北冥剑」）|
 * | `一百黑白丹` | item（撞上「丹」）| 数量词短语 |
 * | `万象真` | character | 「万象真人」被切断 |
 *
 * 而且换题材后缀表就失效（西幻的「魔杖」「卷轴」不在表里）。
 *
 * ## 修复
 *
 * 规则只做**候选筛选**（按出现频率 + 段落数），类型判定交给 LLM。
 * LLM 判 `other` 的候选**直接剔除**——这正是规则做不到的：
 * 它必须给每个候选塞一个类型，没有「这不是个实体」这个选项。
 *
 * ## 真实效果（30 万字样本）
 *
 * | | 修复前 | 修复后 |
 * |---|---|---|
 * | 伏笔条目 | 19（含噪声）| **13** |
 * | 这令/就已经/持着北冥剑/一百黑白丹 | 在 | **全部剔除** |
 *
 * ## 本测试锁什么
 *
 * prompt 必须包含「碎片判 other」「数量词短语判 other」「普通名词判 other」
 * 这三条规则版没有的判据，且类型枚举包含 `other`。
 */
import { describe, expect, it } from 'vitest';
import { buildForeshadowTypePrompt } from '@/engine/llm-prompts';

describe('AR77 缺陷 172：实体类型判定 prompt', () => {
    const items = [
        { name: '纪宁', contexts: ['纪宁抬头看去'] },
        { name: '持着北冥剑', contexts: ['他持着北冥剑走了'] },
        { name: '一百黑白丹', contexts: ['吞下一百黑白丹'] },
    ];
    const { systemPrompt } = buildForeshadowTypePrompt(items);

    it('类型枚举包含 other（规则版没有这个选项）', () => {
        expect(systemPrompt).toContain('other');
        expect(systemPrompt).toContain('以上都不是');
    });

    it('明确要求「被切断的词碎片判 other」', () => {
        expect(systemPrompt).toContain('被切断的词碎片');
        expect(systemPrompt).toContain('万象真');
    });

    it('明确要求「数量词/量词短语判 other」', () => {
        expect(systemPrompt).toContain('数量词');
        expect(systemPrompt).toContain('一百黑白丹');
    });

    it('明确要求「普通名词/方位词/副词判 other」', () => {
        expect(systemPrompt).toContain('方位词');
        expect(systemPrompt).toContain('周围');
    });

    it('提示「出现多不代表是实体」', () => {
        expect(systemPrompt).toContain('出现很多次不代表');
    });

    it('候选与上下文都进 prompt', () => {
        expect(systemPrompt).toContain('纪宁');
        expect(systemPrompt).toContain('持着北冥剑');
        expect(systemPrompt).toContain('一百黑白丹');
    });

    it('要求输出 JSON 且含 index/type/confidence/reason', () => {
        expect(systemPrompt).toContain('JSON 数组');
        expect(systemPrompt).toContain('index');
        expect(systemPrompt).toContain('type');
        expect(systemPrompt).toContain('confidence');
    });

    it('上下文超长时截断', () => {
        const { systemPrompt: sp } = buildForeshadowTypePrompt([
            { name: '甲', contexts: ['字'.repeat(500)] },
        ]);
        expect(sp.length).toBeLessThan(2500);
    });
});
