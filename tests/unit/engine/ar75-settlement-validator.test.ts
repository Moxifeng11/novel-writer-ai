/**
 * ar75-settlement-validator.test.ts — 结算表完成判定（AR75 缺陷 108）
 *
 * 真实事故：第 1 章结算真实成功——正文 frontmatter `status: settled`、
 * 结算表 `结算状态: completed` / `settlement_mode: full`、通知「新创 17 项，更新 2 项」——
 * 但工作台「章节结算」显示 `◐ 部分完成`、缺失项「内容不足」，`stepCompleted` 无 `settlement`。
 *
 * 根因：结算没登记专用校验器，落到通用文本分支（纯内容 > 500 字才算完成）。
 * 结算表是表格产物，本章仅 3 个新建人物、0 个人物/伏笔更新时全文约 486 字符，
 * 真实的成功结算被篇幅门槛判成不完整。
 *
 * 契约：结算完成与否看 `结算状态`，不看篇幅；明确 pending/failed 仍判未完成。
 */
import { describe, expect, it } from 'vitest';
import { validateStepResult } from '../../../engine/step-validator';

const SETTLED_TABLE = `---
tags: [结算表]
卷: "第1卷"
章: "第1章"
结算时间: 2026-12-06T02:43:21.182Z
结算状态: completed
settlement_mode: full
---

# 第1章 结算表

## 更新状态
- 人物状态更新：0 人
- 伏笔状态更新：0 个

## 新建元素
- 新建人物：3 个
`;

describe('结算表校验', () => {
    it('短小的成功结算表判为 complete（不再因 <500 字误判）', () => {
        const verdict = validateStepResult('settlement', SETTLED_TABLE);
        expect(verdict.level).toBe('complete');
        expect(verdict.missing).toEqual([]);
    });

    it('结算状态 pending 仍判未完成（不假绿）', () => {
        const pending = SETTLED_TABLE.replace('结算状态: completed', '结算状态: pending');
        const verdict = validateStepResult('settlement', pending);
        expect(verdict.level).not.toBe('complete');
        expect(verdict.missing).toContain('结算状态未完成');
    });

    it('结算状态 completed 但缺模式与产物段落：不判 complete', () => {
        const partial = `---
结算状态: completed
---

# 第1章 结算表
`;
        const verdict = validateStepResult('settlement', partial);
        expect(verdict.level).not.toBe('complete');
        expect(verdict.missing.length).toBeGreaterThan(0);
    });

    it('其他步骤仍走原有校验（未误伤质量控制）', () => {
        const verdict = validateStepResult('qualityControl', '内容不足');
        expect(verdict.level).not.toBe('complete');
    });

    it('frontmatter 被剥离时（ChapterStateManager 的实际输入）仍能判完成', () => {
        // chapter-state-manager.ts:217 传进来的是 pureBody，不含 frontmatter
        const pureBody = SETTLED_TABLE.replace(/^---[\s\S]*?---/, '').trim();
        const verdict = validateStepResult('settlement', pureBody);
        expect(verdict.level).toBe('complete');
    });

    it('剥离 frontmatter 后若无具体计数（只有空表头）不判完成', () => {
        const skeleton = `# 第1章 结算表

## 更新状态
- 人物状态更新：
- 伏笔状态更新：

## 新建元素
- 新建人物：
`;
        const verdict = validateStepResult('settlement', skeleton);
        expect(verdict.level).not.toBe('complete');
    });
});
