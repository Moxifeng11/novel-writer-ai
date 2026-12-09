/**
 * ar77-relation-adjacency.test.ts — 亲属关系必须「词与两人都紧邻」（AR77 缺陷 170）
 *
 * ## 真实现象
 *
 * 真实 517 万字书稿的人设报告里，30 条关系中有 **12 条「父亲」+ 9 条「母亲」**——
 * 书里根本没有这么多亲子对。典型误判原文：
 * ```
 * 「这是你白叔，是你父亲的生死兄弟，对你也有救命之恩。」  → 纪宁-白叔：父亲
 * 「母亲，还有你白叔，会在上面看着你。」                  → 纪宁-白叔：母亲
 * ```
 *
 * ## 根因
 *
 * 旧判据：A 与 B 在 **150 字窗口**内共现 + 窗口里出现过亲属词 → 判成该关系。
 * 「窗口里出现父亲」完全不代表「A 是 B 的父亲」——**词归属到错的人**。
 *
 * ## 修复：词必须与**两个名字都紧邻**
 *
 * 1. 先把上下文收窄到**句子**（不跨 `。！？；`）；
 * 2. 关系词与 nameA、nameB **各自**之间至多 4 个非标点字符；
 * 3. 两条同时成立才判该关系。
 *
 * 这样「纪宁的父亲是纪一川」正确识别；而「母亲是尉迟雪」这段因为与「纪宁」
 * 隔着逗号，不会被错配给「纪宁-纪一川」这一对。
 *
 * 设计取向是**宁可漏报不误报**：并列句（`A 的父亲是 B，母亲是 C`）里的
 * 第二对目前判 null——漏一个关系，总好过造出一堆错关系。
 */
import { describe, expect, it } from 'vitest';
import { CharacterDeconstructor } from '@/engine/deconstructors/character-deconstructor';

type Internals = {
    detectRelationType(text: string, nameA: string, nameB: string): string | null;
};

function make(): Internals {
    return new CharacterDeconstructor() as unknown as Internals;
}

describe('AR77 缺陷 170：亲属关系归属判据', () => {
    it('「纪宁的父亲是纪一川」→ 纪宁-纪一川 = 父亲', () => {
        const text = '纪宁的父亲是纪一川，母亲是尉迟雪。';
        expect(make().detectRelationType(text, '纪宁', '纪一川')).toBe('父亲');
    });

    it('缺陷 170 的真实误判形态：不把「父亲」错配给白叔', () => {
        const text = '“这是你白叔，是你父亲的生死兄弟，对你也有救命之恩。”';
        const result = make().detectRelationType(text, '纪宁', '白叔');
        // 「父亲」与「白叔」不紧邻（中间隔着「的生死兄弟」）→ 不该判父亲
        expect(result).not.toBe('父亲');
    });

    it('缺陷 170 的第二形态：不把「母亲」错配给已判过的另一对', () => {
        const text = '纪宁的父亲是纪一川，母亲是尉迟雪。';
        // 纪一川-尉迟雪 之间没有亲属词紧邻两个名字
        expect(make().detectRelationType(text, '纪一川', '尉迟雪')).toBeNull();
    });

    it('紧邻两字形态：「纪宁看着父亲纪一川」→ 父亲', () => {
        const text = '纪宁看着父亲纪一川练剑。';
        expect(make().detectRelationType(text, '纪宁', '纪一川')).toBe('父亲');
    });

    it('名字在前、关系词在后也算紧邻：「父亲纪一川对纪宁说」', () => {
        const text = '父亲纪一川对纪宁说：好好练。';
        expect(make().detectRelationType(text, '纪宁', '纪一川')).toBe('父亲');
    });

    it('跨句不判（关系词在下一句）', () => {
        const text = '纪宁看向纪一川。父亲沉默着。';
        // 关系词与两名字不在同一句内 → 不判
        expect(make().detectRelationType(text, '纪宁', '纪一川')).not.toBe('父亲');
    });

    it('师徒关系同样按紧邻判：「纪宁的师父是崔府君」', () => {
        const text = '纪宁的师父是崔府君。';
        expect(make().detectRelationType(text, '纪宁', '崔府君')).toBe('师父');
    });

    it('两名字相距过远（超过 4 字符间隔）不判', () => {
        const text = '纪宁的父亲当年在很远很远的地方见过纪一川。';
        // 「父亲」与「纪一川」之间隔了多个字符 → 不该判
        expect(make().detectRelationType(text, '纪宁', '纪一川')).toBeNull();
    });
});
