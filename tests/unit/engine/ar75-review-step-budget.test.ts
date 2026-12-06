/**
 * ar75-review-step-budget.test.ts — 审查/分析步骤输出预算（AR75 缺陷 106）
 *
 * 真实事故：长篇第 1 章「质量控制」在 deepseek-flash 上跑到 8 分钟看门狗超时
 * （「步骤 qualityControl 超时（8 分钟），已中止请求」），同一模型的小请求 377ms 返回。
 * 根因是质量控制/分析报告沿用全局 maxOutput（实测配成 131072），巨大的输出预留
 * 让单次请求实际跑满。审查类报告只需几千字，必须按 8192 收敛。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const src = fs.readFileSync(path.join(root, 'engine/step-runner.ts'), 'utf8');

describe('审查/分析步骤输出预算', () => {
    it('定义审查类步骤上限 8192', () => {
        expect(src).toMatch(/REVIEW_STEP_MAX_OUTPUT_TOKENS\s*=\s*8_192/);
    });

    it('质量控制与分析报告都纳入收敛表', () => {
        expect(src).toMatch(/qualityControl:\s*REVIEW_STEP_MAX_OUTPUT_TOKENS/);
        expect(src).toMatch(/analysisReport:\s*REVIEW_STEP_MAX_OUTPUT_TOKENS/);
    });

    it('正文类仍保持 12000 上限', () => {
        expect(src).toMatch(/BODY_STEP_MAX_OUTPUT_TOKENS\s*=\s*12_000/);
        expect(src).toMatch(/bodyGeneration:\s*BODY_STEP_MAX_OUTPUT_TOKENS/);
    });

    it('未登记步骤沿用共享预算（不误伤规划）', () => {
        expect(src).toMatch(/const stepMaxOutput = stepCap\s*\?\s*Math\.min\(taskConfig\.maxOutput, stepCap\)\s*:\s*taskConfig\.maxOutput/);
    });
});
