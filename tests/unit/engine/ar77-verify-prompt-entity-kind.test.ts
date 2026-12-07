/**
 * ar77-verify-prompt-entity-kind.test.ts — 人名校验 prompt 必须区分「实体种类」（AR77 缺陷 155）
 *
 * ## 用户指出的问题
 *
 * > 「很多人设，夏王朝。万象真，白学宫这些都不是真角色，是被其他词语裁切成这样的。
 * >  实际是势力名字或者境界名称的一部分。这些也不能忽略。」
 *
 * ## 先试错的方案：后缀名单
 *
 * 我第一版加了一份「势力/地理/境界后缀表」（王朝/学宫/界/世界/之主…）。
 * 用户当场否掉：「不能直接使用名单」。而且它确实不成立：
 *   - 测试立刻暴露漏判——`金实物`（材质名）、`万象真`（「万象真人」被切断）都不在后缀表里；
 *   - 换题材就全失效（西幻的「王庭」「教廷」、科幻的「舰队」「殖民地」、武侠的「山庄」…）；
 *   - 与前面「导入书籍不要用黑名单」是同一个教训：**枚举永远补不全**。
 *
 * ## 现在的做法：让 LLM 判断「实体种类」
 *
 * 旧 prompt 只问「是不是人物角色名」，模型对「夏王朝」这种看起来像名字的词会判是。
 * 新 prompt 明确要求判断「是否为某个**具体的个人角色**」，并逐类列出不算的情形：
 * 势力/组织、地点/地理单元、境界/功法/物品、被切断的碎片、普通名词。
 *
 * 判据从「枚举后缀」变成「让模型理解实体种类」——不依赖题材，也不需要维护名单。
 *
 * ## 真实效果（《莽荒纪》922 个候选，Top 120 送检）
 *
 * | | 旧 prompt | 新 prompt |
 * |---|---|---|
 * | 落库单元 | 344（未校验） | **44** |
 * | 夏王朝 / 万象真 / 白学宫 | 全部在 | **全部剔除** |
 * | 周围 / 范围 / 高空中 | 全部在 | **全部剔除** |
 *
 * 保留的是真角色：纪宁 / 余薇 / 苏尤姬 / 夏皇 / 崔府君 / 赤明道祖 / 惜月郡主…
 */
import { describe, expect, it } from 'vitest';
import { buildCharacterVerifyPrompt } from '@/engine/llm-prompts';

describe('AR77：人名校验 prompt 的实体种类区分', () => {
    const { systemPrompt, userPrompt } = buildCharacterVerifyPrompt(
        ['纪宁', '夏王朝', '白学宫'],
        '纪宁看向夏王朝的方向，白学宫的人还没到。',
    );

    it('要求判断「是否为具体个人角色」而不是「是否像名字」', () => {
        expect(systemPrompt).toContain('具体的个人角色');
    });

    it('明确列出「势力/组织名」不算个人角色', () => {
        expect(systemPrompt).toMatch(/势力\/组织名/);
        expect(systemPrompt).toContain('王朝');
        expect(systemPrompt).toContain('学宫');
    });

    it('明确列出「地点/地理单元」不算个人角色', () => {
        expect(systemPrompt).toMatch(/地点\/地理单元名/);
        expect(systemPrompt).toContain('界域');
        expect(systemPrompt).toContain('秘境');
    });

    it('明确列出「境界/功法/物品」不算个人角色', () => {
        expect(systemPrompt).toMatch(/境界\/功法\/物品/);
    });

    it('明确列出「被切断的词语碎片」不算个人角色', () => {
        expect(systemPrompt).toContain('被切断的词语碎片');
        // 用真实案例说明，避免模型抽象理解
        expect(systemPrompt).toContain('万象真');
        expect(systemPrompt).toContain('万象真人');
    });

    it('明确列出「普通名词/方位词/副词」不算个人角色', () => {
        expect(systemPrompt).toContain('周围');
        expect(systemPrompt).toContain('方位词');
    });

    it('提示「出现次数多 ≠ 是角色」（势力名在长篇里出现更频繁）', () => {
        expect(systemPrompt).toContain('出现很多次不代表它是角色');
    });

    it('要求 reason 说明「是什么」，便于人工复核', () => {
        expect(systemPrompt).toContain('说明它「是什么」');
    });

    it('候选名原样进入 user prompt（模型要能对应回原词）', () => {
        expect(userPrompt).toContain('纪宁');
        expect(userPrompt).toContain('夏王朝');
        expect(userPrompt).toContain('白学宫');
    });

    it('不依赖任何「后缀白名单」式的硬编码判据', () => {
        // 关键回归：prompt 里可以**举例**，但不能是「以这些后缀结尾就排除」的规则表
        expect(systemPrompt).not.toMatch(/以此结尾|结尾是|endsWith/);
    });
});
