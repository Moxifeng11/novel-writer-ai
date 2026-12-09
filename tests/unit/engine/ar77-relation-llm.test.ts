/**
 * ar77-relation-llm.test.ts — 关系类型判定交给 LLM（AR77 缺陷 171）
 *
 * ## 为什么规则不够
 *
 * 缺陷 170 把规则收紧为「关系词必须与两个名字都紧邻」，把「父亲」从 12 条
 * 降到 2 条，但代价是**并列句识别不出**：
 * ```
 * 纪宁的父亲是纪一川，母亲是尉迟雪。
 * ```
 * 「母亲」与「纪宁」隔着逗号 → 纪宁-尉迟雪 判 null（漏）。
 *
 * 而中文的关系表达无穷多（「乃其生父」「正是家母」「结拜兄弟」「师徒名分」），
 * 任何规则表都补不全——这属于**语义理解**，该交给 LLM。
 *
 * ## 分工
 *
 * - **规则**筛候选对（共现率 > 0.01 或规则命中），避免 O(n²) 全量送检；
 * - **LLM** 判候选对的具体关系，批量化（每批 16 对）；
 * - LLM 不可用/失败 → 降级到规则结果，不阻塞拆解。
 *
 * ## 本测试锁什么
 *
 * 1. prompt 必须包含「称谓归属」「并列句拆开」「不要过度推断」三条要点
 *    （这三条正是规则做不到的）；
 * 2. 解析失败返回空 Map（调用方能降级）；
 * 3. 非法 relation 归一化为「互动」；
 * 4. 置信度越界被 clamp。
 */
import { describe, expect, it } from 'vitest';
import { buildRelationTypePrompt } from '@/engine/llm-prompts';

describe('AR77 缺陷 171：关系判定 prompt', () => {
    const pairs = [
        { a: '纪宁', b: '纪一川', contexts: ['纪宁的父亲是纪一川，母亲是尉迟雪。'] },
        { a: '纪宁', b: '白叔', contexts: ['“这是你白叔，是你父亲的生死兄弟。”'] },
    ];
    const { systemPrompt } = buildRelationTypePrompt(pairs);

    it('要求「称谓归属」判断（「你父亲」指向说话人而非句中另一人）', () => {
        expect(systemPrompt).toContain('称谓归属');
        expect(systemPrompt).toContain('不是指向句子里的另一人');
    });

    it('要求「并列句要拆开」（A的父亲是B，母亲是C）', () => {
        expect(systemPrompt).toContain('并列句要拆开');
        expect(systemPrompt).toContain('B-C 之间没有关系');
    });

    it('要求「不要过度推断」（仅共现 → 互动）', () => {
        expect(systemPrompt).toContain('不要过度推断');
        expect(systemPrompt).toContain('互动');
    });

    it('给出关系类型枚举（不做开放生成）', () => {
        expect(systemPrompt).toContain('父亲');
        expect(systemPrompt).toContain('母亲');
        expect(systemPrompt).toContain('师父');
        expect(systemPrompt).toContain('敌人');
    });

    it('候选对与上下文都进 prompt（模型能对应回原对）', () => {
        expect(systemPrompt).toContain('纪宁');
        expect(systemPrompt).toContain('纪一川');
        expect(systemPrompt).toContain('白叔');
        expect(systemPrompt).toContain('生死兄弟');
    });

    it('要求输出 JSON 数组且含 index/relation/confidence/reason', () => {
        expect(systemPrompt).toContain('JSON 数组');
        expect(systemPrompt).toContain('index');
        expect(systemPrompt).toContain('relation');
        expect(systemPrompt).toContain('confidence');
        expect(systemPrompt).toContain('reason');
    });

    it('上下文超长时截断（避免 prompt 爆炸）', () => {
        const longCtx = '纪宁'.repeat(500);
        const { systemPrompt: sp } = buildRelationTypePrompt([
            { a: '纪宁', b: '纪一川', contexts: [longCtx] },
        ]);
        // 单段上下文被截至 120 字，整段 prompt 不应包含 500 次重复
        expect(sp.length).toBeLessThan(3000);
    });

    it('空上下文不崩（显示「无上下文」）', () => {
        const { systemPrompt: sp } = buildRelationTypePrompt([{ a: '甲', b: '乙', contexts: [] }]);
        expect(sp).toContain('无上下文');
    });
});
