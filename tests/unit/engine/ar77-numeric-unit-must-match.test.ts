/**
 * ar77-numeric-unit-must-match.test.ts — 数字比较必须校验单位（AR77 缺陷 217，R6 P1）
 *
 * ## 实测证据（修复前，用真函数跑）
 *
 * ```ts
 * const unitMatch = /(\d+|[零〇一二三四五六七八九十两]+)\s*(岁|年|月|日|天|个|人|万|千|百)?/.exec(s);
 * const unit = unitMatch?.[2];   // ← 提取了但从未使用
 * ...
 * const low = Math.max(na.low, nb.low);
 * const high = Math.min(na.high ?? na.low, nb.high ?? nb.low);
 * if (low <= high) return true;   // 只比数字区间
 * ```
 *
 * | 比较 | 判定 | 问题 |
 * |---|---|---|
 * | 三岁 vs 三个月 | **同义** | 单位不同 |
 * | 十五岁 vs 十五天 | **同义** | 同上 |
 * | 第3章 vs 第3节 | **同义** | 同上 |
 * | 三年 vs 三天 | **同义** | 同上 |
 *
 * `valuesLookEquivalent` 为 true 时，`audit-pipeline.ts:281` 会**跳过 LLM 复核**，
 * 候选被静默剔除 —— 真矛盾永远到不了判定层（召回层误杀）。
 *
 * ## 修法
 *
 * 1. 单位不同 → 直接判「不等价」（`unitConflict` 前置检查）
 * 2. 一方无单位仍可比较（「五个人」vs「五个」是同一事实的简写）
 * 3. 单位正则补齐「章/节/卷/回/次/层/级/阶/品/星」
 *
 * ## 本测试锁什么
 *
 * 1. 四种单位冲突全部判不等价；
 * 2. 「五个人 vs 五个」（一方无单位）仍判等价；
 * 3. 同单位数字重叠仍判等价（「十五六岁」vs「十六岁」）；
 * 4. 纯文本相同仍判等价。
 */
import { describe, expect, it } from 'vitest';
import { valuesLookEquivalent } from '@/engine/consistency/candidate-judge';

describe('AR77 缺陷 217：数字比较必须校验单位', () => {
    it('「三岁」vs「三个月」判不等价', () => {
        expect(valuesLookEquivalent('三岁', '三个月')).toBe(false);
    });

    it('「十五岁」vs「十五天」判不等价', () => {
        expect(valuesLookEquivalent('十五岁', '十五天')).toBe(false);
    });

    it('「第3章」vs「第3节」判不等价', () => {
        expect(valuesLookEquivalent('第3章', '第3节')).toBe(false);
    });

    it('「三年」vs「三天」判不等价', () => {
        expect(valuesLookEquivalent('三年', '三天')).toBe(false);
    });

    it('「五个人」vs「五个」仍判等价（一方无单位）', () => {
        expect(valuesLookEquivalent('五个人', '五个')).toBe(true);
    });

    it('同单位数字重叠仍判等价（十五六岁 vs 十六岁）', () => {
        expect(valuesLookEquivalent('十五六岁', '十六岁')).toBe(true);
    });

    it('纯文本相同仍判等价', () => {
        expect(valuesLookEquivalent('宁缺的侍女', '宁缺的侍女')).toBe(true);
    });

    it('同数字同单位仍判等价', () => {
        expect(valuesLookEquivalent('三岁', '三岁')).toBe(true);
    });
});
