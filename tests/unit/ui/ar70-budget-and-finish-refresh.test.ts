/**
 * ar70-budget-and-finish-refresh.test.ts — 缺陷 91/92 的回归（AR70）
 *
 * 91：正文/修正类步骤的输出预算要按目标字数收敛，不能沿用供应商的 131072；
 * 92：编排器一次运行结束后必须回调宿主刷新 UI，否则超时/取消后状态栏停在旧进度。
 */
import { describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

describe('缺陷 91：正文步骤输出预算收敛', () => {
    const src = read('engine/step-runner.ts');

    it('定义正文类步骤输出上限常量', () => {
        expect(src).toContain('BODY_STEP_MAX_OUTPUT_TOKENS');
        expect(src).toMatch(/BODY_STEP_MAX_OUTPUT_TOKENS\s*=\s*12_000/);
    });

    it('正文/修正类步骤仍按 12000 收敛', () => {
        // AR75 缺陷 106 起收敛逻辑改为步骤级上限表（STEP_OUTPUT_CAP），
        // 正文/修正类断言改为查表项；审查类上限见 ar75-review-step-budget.test.ts。
        expect(src).toContain('STEP_OUTPUT_CAP');
        expect(src).toMatch(/bodyGeneration:\s*BODY_STEP_MAX_OUTPUT_TOKENS/);
        expect(src).toMatch(/fix:\s*BODY_STEP_MAX_OUTPUT_TOKENS/);
        expect(src).toMatch(/finalFix:\s*BODY_STEP_MAX_OUTPUT_TOKENS/);
        expect(src).toMatch(/Math\.min\(taskConfig\.maxOutput, stepCap\)/);
    });
});

describe('缺陷 92：运行结束后刷新 UI', () => {
    const orchestrator = read('ui/full-writer/chapter-orchestrator.ts');
    const view = read('ui/full-writer-view.ts');

    it('编排器暴露 onRunFinished 并在 finish 中触发', () => {
        expect(orchestrator).toContain('onRunFinished');
        expect(orchestrator).toMatch(/this\.deps\.onRunFinished\?\.\(\{ status, failedStep \}\)/);
    });

    it('宿主接线：结束后隐藏运行条并刷新阶段与内容', () => {
        expect(view).toMatch(/onRunFinished:\s*\(\)\s*=>\s*\{/);
        expect(view).toMatch(/hideChapterRunStrip\(\)/);
        expect(view).toMatch(/refreshProductionStage\(\)/);
        expect(view).toMatch(/renderTabContent\(\)/);
    });
});
