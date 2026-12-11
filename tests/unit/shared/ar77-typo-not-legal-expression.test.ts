/**
 * ar77-typo-not-legal-expression.test.ts — 合法表达不能被当错别字（AR77 缺陷 216，R6 P1）
 *
 * ## 实测证据（修复前，用真函数跑）
 *
 * ```ts
 * ['不能自己', '不能自已'], ['做为', '作为'], ['帐号', '账号'],
 * ```
 *
 * | 输入 | 判定 | 问题 |
 * |---|---|---|
 * | 他**不能自己**站起来，需要人扶。 | 不能自己→不能自已 | 合法表达（无法独自）|
 * | 这件事**不能自己**决定。 | 同上 | 同上 |
 * | **做为**一名剑客，他很称职。 | 做为→作为 | 口语/历史文合法 |
 * | 他打开**帐号**看了一眼。 | 帐号→账号 | 两岸用词差异 |
 *
 * `findCommonTypos` 的结果进 `writing-quality-engine.evaluateLanguage`，
 * 影响 `overallScore`，最终可能让 `quality_passed` 变成 false（短篇/剧本单元）。
 *
 * ## 修法
 *
 * 1. **`不能自己` 加上下文约束**：只有后接「地/得/了/句末标点」时才是成语用法
 *    （「激动得不能自己」→ 应改「不能自已」）；
 *    后接动词（站起来/决定/完成）时是合法表达。
 * 2. **删掉「做为/帐号/帐户」**：两岸用词与口语差异，不是错别字。
 *
 * ## 本测试锁什么
 *
 * 1. 「不能自己站起来」「不能自己决定」不报；
 * 2. 「不能自己。」「不能自己地」「不能自己得」仍报（成语用法）；
 * 3. 「做为」「帐号」不报；
 * 4. 真错别字（饮鸠止渴/鞭辟入理）仍报。
 */
import { describe, expect, it } from 'vitest';
import { findCommonTypos } from '@/shared/typo-rules';

describe('AR77 缺陷 216：合法表达不能被当错别字', () => {
    it('「不能自己站起来」不报（合法表达：无法独自）', () => {
        expect(findCommonTypos('他不能自己站起来，需要人扶。')).toHaveLength(0);
    });

    it('「不能自己决定」不报', () => {
        expect(findCommonTypos('这件事不能自己决定。')).toHaveLength(0);
    });

    it('「不能自己。」仍报（成语用法）', () => {
        const hits = findCommonTypos('他激动得不能自己。');
        expect(hits.some(h => h.wrong === '不能自己')).toBe(true);
    });

    it('「不能自己地」仍报', () => {
        const hits = findCommonTypos('他不能自己地颤抖起来。');
        expect(hits.some(h => h.wrong === '不能自己')).toBe(true);
    });

    it('「做为」不报（口语/历史文合法）', () => {
        expect(findCommonTypos('做为一名剑客，他很称职。')).toHaveLength(0);
    });

    it('「帐号」「帐户」不报（两岸用词差异）', () => {
        expect(findCommonTypos('他打开帐号看了一眼。')).toHaveLength(0);
        expect(findCommonTypos('登录你的帐户。')).toHaveLength(0);
    });

    it('真错别字仍报（饮鸠止渴 / 鞭辟入理）', () => {
        const hits = findCommonTypos('这种饮鸠止渴的做法，论述鞭辟入理。');
        expect(hits.map(h => h.wrong).sort()).toEqual(['饮鸠止渴', '鞭辟入理'].sort());
    });
});
