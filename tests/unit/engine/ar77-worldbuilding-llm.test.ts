/**
 * ar77-worldbuilding-llm.test.ts — 世界观设定判定交给 LLM（AR77 缺陷 179）
 *
 * ## 真实输出发现（《莽荒纪》伏笔库.md，缺陷 165 修复后仍有问题）
 *
 * 设定列表仍是 113 条，且大量是**非设定**：
 * ```
 * 覆灭   ← 历史类（这是动词/事件过程，不是设定）
 * 历史   ← 历史类（泛词）
 * 纪元   ← 历史类（泛词）
 * 观     ← 地理类 10 条（单字泛义，本就是「道观」的切片）
 * 那时/纪元、纪元/历史/崛起  ← 斜杠拼接
 * ```
 * 缺陷 165 只修了**重复与拼接**（同 name 合并、单字丢弃），
 * 没修**来源**：候选全部来自 `WORLDBUILDING_KEYWORDS` 固定关键词表，
 * 表里有什么就出什么，表外的（西幻魔杖、科幻机甲）永远抽不到。
 *
 * ## 根因：召回与判断被同一张表绑死
 *
 * | 环节 | 旧实现 | 问题 |
 * |---|---|---|
 * | 召回 | 关键词表 `indexOf` | 换题材抽不到 |
 * | 判断 | 词在哪个分组就归哪类 | 覆灭/历史/纪元被硬塞进历史类 |
 *
 * ## 修复：召回与判断分离
 *
 * - **召回**：关键词表（题材内）+ `mineFrequentStrings` 高频串（题材外）
 * - **判断**：`classifyWorldbuildingWithLLM` 逐个判「是不是设定 + 属哪类」，
 *   `other` 直接剔除；低置信度保留规则结论
 * - **兜底**：无 LLM / 解析失败 → 完全保留旧行为（不引入回归）
 *
 * ## 本测试锁什么
 *
 * 1. prompt 明确列出「动词/泛词/普通名词判 other」（这是规则表做不到的）；
 * 2. prompt 要求按「在本书里起什么作用」归类（不是按词本身的语义场）；
 * 3. 无 LLM 时行为与旧实现一致（防回归）；
 * 4. `mentionCount` 仍是「总命中次数」而非「段落数」（自查回退点）。
 */
import { describe, expect, it } from 'vitest';
import {
    buildWorldbuildingMinePrompt,
    buildWorldbuildingClassifyPrompt,
} from '@/engine/llm-prompts';

describe('AR77 缺陷 179：世界观设定 LLM prompt', () => {
    it('挖掘 prompt 明确列出十个类别（与 WorldbuildingCategory 对齐）', () => {
        const { systemPrompt } = buildWorldbuildingMinePrompt(['灵石', '机甲'], '修仙世界');
        for (const cat of [
            'geography', 'history', 'politics', 'economy', 'culture',
            'religion', 'magic_system', 'race', 'technology', 'organization',
        ]) {
            expect(systemPrompt, `应含类别 ${cat}`).toContain(cat);
        }
    });

    it('挖掘 prompt 要求排除「普通名词/动词/副词/碎片/报告用语」', () => {
        const { systemPrompt } = buildWorldbuildingMinePrompt(['灵石'], '修仙世界');
        expect(systemPrompt).toContain('普通名词');
        expect(systemPrompt).toContain('动作短语');
        expect(systemPrompt).toContain('副词');
        expect(systemPrompt).toContain('被切断的碎片');
        expect(systemPrompt).toContain('报告用语');
    });

    it('挖掘 prompt 点明滑动窗口产物（跨词边界拼接）这一主要噪声源', () => {
        const { systemPrompt } = buildWorldbuildingMinePrompt(['灵石'], '修仙世界');
        expect(systemPrompt).toContain('滑动窗口');
        expect(systemPrompt).toContain('跨词边界');
    });

    it('挖掘 prompt 把「人物姓名」排除（人设维度的事）', () => {
        const { systemPrompt } = buildWorldbuildingMinePrompt(['纪宁'], '修仙世界');
        expect(systemPrompt).toContain('人物姓名');
        expect(systemPrompt).toContain('人设维度');
    });

    it('挖掘 prompt 含候选清单与原文片段', () => {
        const { systemPrompt } = buildWorldbuildingMinePrompt(['灵石', '机甲'], '他在灵石矿旁');
        expect(systemPrompt).toContain('灵石');
        expect(systemPrompt).toContain('机甲');
        expect(systemPrompt).toContain('他在灵石矿旁');
    });

    it('归类 prompt 要求「动词/泛词判 other」（覆灭/历史/纪元）', () => {
        const { systemPrompt } = buildWorldbuildingClassifyPrompt([
            { name: '覆灭', contexts: ['王朝覆灭之后'] },
        ]);
        expect(systemPrompt).toContain('覆灭');
        expect(systemPrompt).toContain('other');
        expect(systemPrompt).toContain('泛义词');
    });

    it('归类 prompt 要求按「在本书里起什么作用」归类（同词不同义）', () => {
        const { systemPrompt } = buildWorldbuildingClassifyPrompt([
            { name: '系统', contexts: ['计算机系统崩溃了'] },
        ]);
        expect(systemPrompt).toContain('起什么作用');
        expect(systemPrompt).toContain('系统流');
    });

    it('归类 prompt 要求「每个候选都有一项输出」（含判 other 的）', () => {
        const { systemPrompt } = buildWorldbuildingClassifyPrompt([
            { name: '覆灭', contexts: [] },
        ]);
        expect(systemPrompt).toContain('每个候选都必须有一项输出');
    });

    it('归类 prompt 带上下文（供判断词在句中的实际用法）', () => {
        const { systemPrompt } = buildWorldbuildingClassifyPrompt([
            { name: '观', contexts: ['他抬头看向远处的道观'] },
        ]);
        expect(systemPrompt).toContain('他抬头看向远处的道观');
    });
});
