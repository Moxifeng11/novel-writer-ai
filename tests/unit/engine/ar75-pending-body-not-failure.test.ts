/**
 * ar75-pending-body-not-failure.test.ts — 待确认正文不是失败（AR75 缺陷 110）
 *
 * 真实事故：第 2 章点「一键完成」，正文 8,517 字生成后进入 `.pending/` 待确认区
 * （正文确认开关的保护：先给用户采用/弃用，不直接覆盖正式文件）。这是**设计行为**，
 * 但编排器把它当成「必做步骤未完成」，抛出「bodyGeneration 未达到完成标准」并中断整条链：
 *   - 文案把「等你确认」误导成「生成质量不达标」，用户会去重跑 → 再进一次待确认区、重复计费；
 *   - 后续质量控制/分析报告/结算全部不执行。
 *
 * 契约：
 *   - StepRunner 在待确认分支把 stepKey 记入 `ctx.pendingConfirmSteps`；
 *   - 编排器识别该集合，改为明确提示「去待确认区采用或弃用」并停下；
 *   - 每轮运行重建集合，避免上一轮残留导致误判。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const runner = fs.readFileSync(path.join(root, 'engine/step-runner.ts'), 'utf8');
const orchestrator = fs.readFileSync(path.join(root, 'ui/full-writer/chapter-orchestrator.ts'), 'utf8');
const defs = fs.readFileSync(path.join(root, 'engine/step-definitions.ts'), 'utf8');

describe('待确认正文的处理', () => {
    it('StepRunCtx 暴露 pendingConfirmSteps', () => {
        expect(defs).toMatch(/pendingConfirmSteps\?: Set<string>/);
    });

    it('StepRunner 在待确认分支登记步骤键', () => {
        expect(runner).toMatch(/ctx\.pendingConfirmSteps\?\.add\(stepKey\)/);
    });

    it('编排器识别待确认并给出采用/弃用指引，而不是「未达到完成标准」', () => {
        expect(orchestrator).toMatch(/ctx\.pendingConfirmSteps\?\.has\(stepKey\)/);
        expect(orchestrator).toMatch(/t\('fullwriter\.co\.awaitingConfirm'/);
        // 待确认分支必须在 belowStandard 之前，否则仍会先抛「未达到完成标准」
        const pendingIdx = orchestrator.indexOf("ctx.pendingConfirmSteps?.has(stepKey)");
        const belowIdx = orchestrator.indexOf("t('fullwriter.bp.belowStandard'");
        expect(pendingIdx).toBeGreaterThan(0);
        expect(belowIdx).toBeGreaterThan(pendingIdx);
    });

    it('每轮运行重建集合，避免上一轮残留', () => {
        expect(orchestrator).toMatch(/ctx\.pendingConfirmSteps = new Set<string>\(\)/);
    });
});

describe('待确认在 UI 层也不显示为错误', () => {
    const store = fs.readFileSync(path.join(root, 'ui/full-writer/execution-run-store.ts'), 'utf8');
    const view = fs.readFileSync(path.join(root, 'ui/full-writer-view.ts'), 'utf8');

    it('recordFailure 对 pending 降为 warning 级', () => {
        expect(store).toMatch(/const pending = failure\.kind === 'pending';/);
        expect(store).toMatch(/level: pending \? 'warning' : 'error'/);
    });

    it('运行结束对待确认分支写「等待采用」而不是「章节生成中断」', () => {
        expect(view).toMatch(/failedStep\?\.kind === 'pending'/);
        expect(view).toMatch(/t\('fullwriter\.co\.awaitingConfirmNotice'/);
        // pending 分支必须在 genInterrupted 之前
        const pendingIdx = view.indexOf("failedStep?.kind === 'pending'");
        const interruptedIdx = view.indexOf("t('fullwriter.genInterrupted'");
        expect(pendingIdx).toBeGreaterThan(0);
        expect(interruptedIdx).toBeGreaterThan(pendingIdx);
    });
});
