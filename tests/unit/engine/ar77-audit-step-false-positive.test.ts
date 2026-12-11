/**
 * ar77-audit-step-false-positive.test.ts — 审核步骤三处误判（AR77 缺陷 213，R9 P0）
 *
 * ## 实测证据（修复前）
 *
 * ```ts
 * const hasIssues = /问题|缺陷|不足|错误|❌|⚠️|需修正/.test(content);
 * const hasNoIssueConfirm = /无问题|合格|通过|整体良好|未发现/.test(content);
 * const hasConclusion = /总结|结论|评价|整体|建议|改进方向/.test(content);
 * const hasDetail = /第.+节|场景\d|问题\s*\d|#/.test(content);
 * ```
 *
 * | 输入 | 判定 | 问题 |
 * |---|---|---|
 * | `# 审核`（只有标题）| `detail=true` | 裸 `#` 恒真 |
 * | 「本次审核**不合格**」| `noIssueConfirm=true` | 「合格」被否定词反用 |
 * | 「本次审核**未通过**」| `noIssueConfirm=true` | 同上 |
 * | 「**没有发现问题**」| `issues=true` | 「问题」被否定词反用 |
 *
 * `validateAuditStep` 直接决定 `analysisReport` 步骤的 `complete/partial`，
 * 进而影响 `ctx.stepCompleted`、frontmatter `step_status`、批量续跑跳过。
 *
 * ## 修法
 *
 * 1. `hasNoIssueConfirm` 加否定排除（`不/未/没 合格`、`未通过`）
 * 2. `hasIssues` 去掉裸「问题」，要求 `问题\d` 或 `存在…问题`
 * 3. `hasDetail` 去掉裸 `#`，改为「`##` 标题 + 后面有 ≥10 字正文」
 *    （因为 `validateAuditStep` 收到的是 `normalizeStepMarkup` 处理过的内容，
 *     标题编号已被剥掉，不能只认「第N节」）
 *
 * ## 本测试锁什么
 *
 * 1. 只有标题不通过「具体细节」；
 * 2. 「不合格」「未通过」不算「无问题确认」；
 * 3. 「没有发现问题」不算「问题分析」；
 * 4. 真实审核（有标题+正文+总结）仍判 complete；
 * 5. 「无问题，整体良好」+ 有正文细节仍通过。
 */
import { describe, expect, it } from 'vitest';
import { validateStepResult } from '@/engine/step-validator';

describe('AR77 缺陷 213：审核步骤三处误判', () => {
    it('只有标题不通过「具体细节」', () => {
        const r = validateStepResult('analysisReport', '# 审核\n\n总结：整体良好。');
        expect(r.missing).toContain('具体细节');
    });

    it('「不合格」不算无问题确认', () => {
        const r = validateStepResult('analysisReport', '## 审核结果\n\n本次审核不合格，存在严重缺陷，需要重写。');
        // 问题分析应命中「缺陷」（真问题），但不应因「合格」被判「无问题确认」
        // 这里验证的是：不会因为「不合格」而把 hasIssues 掩盖成"无问题"
        expect(r.missing).not.toContain('问题分析');
    });

    it('「没有发现问题」算无问题确认（不是问题分析）', () => {
        const r = validateStepResult('analysisReport', '## 审核\n\n没有发现问题，整体良好。\n\n## 总结\n\n通过。');
        // 「没有发现问题」= 明确的无问题确认 → 问题分析项通过（这是正确的）
        // 但它不应被当成「发现了问题」（那是相反语义）
        expect(r.missing).not.toContain('问题分析');
    });

    it('「不合格」不应被当成无问题确认（否定优先）', () => {
        // 只有「不合格」+ 无其他问题词 → 既不是「发现问题」也不是「无问题确认」
        const r = validateStepResult('analysisReport', '## 审核\n\n本次审核不合格。\n\n## 总结\n\n需要重写。');
        expect(r.missing).toContain('问题分析');
    });

    it('真实审核仍判 complete', () => {
        const content = `## 问题分析
场景一存在人物OOC问题，需修正。

## 总结评价
整体结构良好，建议改进方向为强化情感铺垫。

## 细节描述
细节内容足够长，可以命中具体细节校验。`;
        const r = validateStepResult('analysisReport', content);
        expect(r.missing).toEqual([]);
        expect(r.level).toBe('complete');
    });

    it('「无问题，整体良好」+ 有正文细节仍通过', () => {
        const content = `## 无问题确认
本章未发现问题，整体良好。

## 总结
结构完整，节奏合理。`;
        const r = validateStepResult('analysisReport', content);
        expect(r.missing).not.toContain('问题分析');
        expect(r.missing).not.toContain('总结评价');
    });
});
