/**
 * ar77-subplot-negation.test.ts — 「不设支线」不能判为有支线（AR77 缺陷 188）
 *
 * ## 真实现象
 *
 * ```ts
 * function hasSubplot(text: string): boolean {
 *     return SUBLINE_MARKERS.some(marker => text.includes(marker));  // 支线/番外/外传/侧线
 * }
 * ```
 *
 * 大纲里写「**本卷不设支线**」「第 3 卷无支线」「支线暂缓」时，
 * 子串匹配到「支线」→ `hasSubplot = true` → 立刻触发两条误报：
 *
 * - critical「第 N 卷支线内容缺少与主线的因果连接」
 * - warning「支线伏笔与主线关联薄弱」
 *
 * 这两条会驱动 `ai-outline-generator` 的定向修复循环
 * （改写整卷大纲 → 再校验 → 再报），**白白烧掉多轮 AI 调用**。
 *
 * ## 修法
 *
 * 命中标记后先看它**前面 8 个字有没有否定**：
 * 不设 / 没有 / 无 / 暂不 / 不含 / 去掉 / 取消 / 省去 / 略去 / 暂无 / 不安排 / 不写。
 *
 * ## 本测试锁什么
 *
 * 1. 「本卷不设支线」「无支线」「支线暂缓」→ false；
 * 2. 「本卷支线围绕复仇展开」→ true（不误伤）；
 * 3. 「番外/外传/侧线」同样适用否定判据。
 */
import { describe, expect, it } from 'vitest';
import { hasSubplot } from '@/engine/cross-volume-outline-validator';

describe('AR77 缺陷 188：支线标记必须先排除否定', () => {
    it('「本卷不设支线」不判为有支线', () => {
        expect(hasSubplot('第1卷 主线推进。本卷不设支线，全部篇幅用于主线冲突。')).toBe(false);
    });

    it('「无支线」不判为有支线', () => {
        expect(hasSubplot('第2卷 本卷无支线。')).toBe(false);
    });

    it('「支线暂缓」不判为有支线', () => {
        expect(hasSubplot('第1卷 主线推进。支线暂缓，先聚焦主线。')).toBe(false);
    });

    it('「不安排支线」「不写番外」不判为有支线', () => {
        expect(hasSubplot('本卷不安排支线内容。')).toBe(false);
        expect(hasSubplot('本卷不写番外。')).toBe(false);
    });

    it('真写支线仍判 true（不误伤）', () => {
        expect(hasSubplot('第1卷 支线围绕复仇展开，主角追踪仇人。')).toBe(true);
    });

    it('番外 / 外传 / 侧线 同样受否定判据约束', () => {
        expect(hasSubplot('本卷无番外。')).toBe(false);
        expect(hasSubplot('本卷没有外传。')).toBe(false);
        expect(hasSubplot('本卷暂不写侧线。')).toBe(false);
        // 正向
        expect(hasSubplot('本卷附赠番外一篇。')).toBe(true);
    });

    it('完全没有标记 → false', () => {
        expect(hasSubplot('第1卷 主角踏上旅途，遇到强敌，最终突破。')).toBe(false);
    });
});
