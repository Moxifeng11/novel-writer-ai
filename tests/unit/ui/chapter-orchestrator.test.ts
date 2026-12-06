import { describe, expect, it, vi } from 'vitest';
import {
    ChapterOrchestrator,
    buildChapterRunPlan,
    countRemainingChapterActions,
    type ChapterOrchestratorDeps,
} from '../../../ui/full-writer/chapter-orchestrator';
import type { ChapterStateManager } from '../../../ui/states/chapter-state-manager';

const PLANNING = ['infoPlan', 'plotDistill', 'outline', 'emotionPlan', 'sceneExpand'];

function completed(keys: string[] = []): Set<string> {
    return new Set(['context', ...keys]);
}

describe('buildChapterRunPlan — 一键编排决策', () => {
    it('推荐模式全缺规划：合并规划 1 次 + 正文/质量/分析 = 4 次 AI', () => {
        const plan = buildChapterRunPlan(completed(), '', '', { mode: 'recommended' });
        expect(plan.useCombinedPlanning).toBe(true);
        expect(plan.missingPlanning).toEqual(PLANNING);
        expect(plan.aiCalls).toBe(4);
        expect(plan.plannedActions).toBe(4);
        expect(plan.runSettlement).toBe(false);
    });

    it('部分规划缺失：只补缺失步骤，不合并', () => {
        const plan = buildChapterRunPlan(completed(['infoPlan', 'outline']), '', '', { mode: 'recommended' });
        expect(plan.useCombinedPlanning).toBe(false);
        expect(plan.missingPlanning).toEqual(['plotDistill', 'emotionPlan', 'sceneExpand']);
        expect(plan.aiCalls).toBe(6); // 3 规划 + 正文 + 质量 + 分析
    });

    it('正文已结算 / 分析无指令时不重复结算', () => {
        const plan = buildChapterRunPlan(
            completed([...PLANNING, 'bodyGeneration', 'qualityControl', 'analysisReport']),
            '---\nstatus: settled\n---\n# 第1章\n',
            '普通报告',
        );
        expect(plan.runSettlement).toBe(false);
        expect(plan.aiCalls).toBe(0);
    });

    it('分析含指令且正文未结算时才结算', () => {
        const plan = buildChapterRunPlan(
            completed([...PLANNING, 'bodyGeneration', 'qualityControl', 'analysisReport']),
            '---\nstatus: written\n---\n# 第1章\n',
            'UPDATE_CHARACTER: [[甲]] | 状态 | 受伤',
        );
        expect(plan.runSettlement).toBe(true);
        expect(plan.aiCalls).toBe(0);
    });

    it('countRemainingChapterActions 与 plan 一致', () => {
        expect(countRemainingChapterActions(completed(), '', '')).toBe(4);
    });
});

function makeHarness(options: { contextCompletes?: boolean } = {}) {
    const contextCompletes = options.contextCompletes !== false;
    const state = {
        stepCompleted: completed(),
        stepResults: {} as Record<string, string>,
        stepMissing: {} as Record<string, string[]>,
        currentStepIndex: 1,
    } as unknown as ChapterStateManager;

    const stepRunner = {
        executePlanningCombined: vi.fn(async () => {
            for (const key of PLANNING) {
                state.stepCompleted.add(key);
                state.stepResults[key] = `${key} content`;
            }
            return { success: true };
        }),
        executeStepsSequential: vi.fn(async (keys: string[]) => {
            for (const key of keys) {
                state.stepCompleted.add(key);
                state.stepResults[key] = key === 'analysisReport'
                    ? 'UPDATE_CHARACTER: [[甲]] | 状态 | 受伤'
                    : `${key} content`;
            }
        }),
    };

    const settle = vi.fn(async () => {
        state.stepCompleted.add('settlement');
    });

    const deps: ChapterOrchestratorDeps = {
        stepRunner: stepRunner as never,
        state,
        makeCtx: () => ({
            setCurrentStepIndex: (v: number) => { state.currentStepIndex = v; },
            getAbortController: () => null,
        } as never),
        loadContext: vi.fn(async () => {
            // 缺陷 104 用例：加载失败时不标记 context 完成（缺必做输入）
            if (contextCompletes) state.stepCompleted.add('context');
        }),
        render: vi.fn(async () => {}),
        getTabContent: () => ({}) as HTMLElement,
        settle,
        showNotice: vi.fn(),
        showError: vi.fn(),
        showSuccess: vi.fn(),
    };
    return { state, stepRunner, settle, deps };
}

describe('ChapterOrchestrator — 推荐模式', () => {
    it('一次运行完成 5 规划 + 正文 + 质量 + 分析 + 结算，共 4 次 AI', async () => {
        const h = makeHarness();
        const orchestrator = new ChapterOrchestrator(h.deps);

        const result = await orchestrator.run({ mode: 'recommended' });

        expect(result.status).toBe('completed');
        expect(result.aiCalls).toBe(4);
        expect(h.stepRunner.executePlanningCombined).toHaveBeenCalledTimes(1);
        expect(h.stepRunner.executeStepsSequential).toHaveBeenCalledTimes(3); // body / quality / analysis
        expect(h.settle).toHaveBeenCalledTimes(1);
        for (const key of [...PLANNING, 'bodyGeneration', 'qualityControl', 'analysisReport', 'settlement']) {
            expect(h.state.stepCompleted.has(key), key).toBe(true);
        }
    });

    it('逐步模式不调用合并规划，规划 5 次 + 正文/质量/分析 = 8 次 AI', async () => {
        const h = makeHarness();
        const orchestrator = new ChapterOrchestrator(h.deps);

        const result = await orchestrator.run({ mode: 'step' });

        expect(result.status).toBe('completed');
        expect(result.aiCalls).toBe(8);
        expect(h.stepRunner.executePlanningCombined).not.toHaveBeenCalled();
        expect(h.stepRunner.executeStepsSequential).toHaveBeenCalledTimes(8);
    });

    it('某步失败时停在失败步骤，不继续正文/结算', async () => {
        const h = makeHarness();
        h.stepRunner.executeStepsSequential.mockImplementation(async (keys: string[]) => {
            if (keys.includes('bodyGeneration')) throw new Error('body failed');
            for (const key of keys) h.state.stepCompleted.add(key);
        });
        const orchestrator = new ChapterOrchestrator(h.deps);

        const result = await orchestrator.run({ mode: 'recommended' });

        expect(result.status).toBe('failed');
        expect(result.failedStep).toBe('bodyGeneration');
        expect(h.settle).not.toHaveBeenCalled();
        expect(h.state.stepCompleted.has('qualityControl')).toBe(false);
    });

    it('可重试错误会自动重试一次（重试不被 running 守卫短路）', async () => {
        const h = makeHarness();
        h.deps.retryDelayMs = 0;
        let bodyAttempts = 0;
        h.stepRunner.executeStepsSequential.mockImplementation(async (keys: string[]) => {
            if (keys.includes('bodyGeneration')) {
                bodyAttempts += 1;
                if (bodyAttempts === 1) throw new Error('request timeout after 30s');
            }
            for (const key of keys) h.state.stepCompleted.add(key);
        });
        const orchestrator = new ChapterOrchestrator(h.deps);

        const result = await orchestrator.run({ mode: 'recommended' });

        expect(result.status).toBe('completed');
        expect(bodyAttempts).toBe(2);
        expect(h.deps.showError).not.toHaveBeenCalledWith(expect.stringContaining('已有章节生成任务在运行'), expect.anything());
    });

    it('不可重试错误只跑一次，不自动重试', async () => {
        const h = makeHarness();
        h.deps.retryDelayMs = 0;
        let bodyAttempts = 0;
        h.stepRunner.executeStepsSequential.mockImplementation(async (keys: string[]) => {
            if (keys.includes('bodyGeneration')) {
                bodyAttempts += 1;
                throw new Error('invalid api key');
            }
            for (const key of keys) h.state.stepCompleted.add(key);
        });
        const orchestrator = new ChapterOrchestrator(h.deps);

        const result = await orchestrator.run({ mode: 'recommended' });

        expect(result.status).toBe('failed');
        expect(bodyAttempts).toBe(1);
    });
});

describe('ChapterOrchestrator — 上下文门禁与结算引导（AR75 缺陷 104-105）', () => {
    it('上下文加载后仍缺必做输入：停止执行，不再跑正文/质量/结算', async () => {
        const h = makeHarness({ contextCompletes: false });
        h.state.stepMissing = { context: ['人物状态'] };
        // 注意：不能用 completed() 助手——它默认把 context 算成已完成；
        // 这里模拟「规划与正文都在，但上下文仍未就绪」的真实事故现场。
        h.state.stepCompleted = new Set([...PLANNING, 'bodyGeneration']);
        h.state.stepResults.bodyGeneration = '---\nstatus: written\n---\n# 第1章\n';
        const orchestrator = new ChapterOrchestrator(h.deps);

        const result = await orchestrator.run({ mode: 'recommended' });

        expect(result.status).toBe('failed');
        expect(result.failedStep).toBe('context');
        expect(h.deps.showError).toHaveBeenCalledWith(expect.stringContaining('人物状态'), expect.anything());
        expect(h.stepRunner.executeStepsSequential).not.toHaveBeenCalled();
        expect(h.settle).not.toHaveBeenCalled();
    });

    it('上下文补齐但正文「涉及人物」为空：提示先重生成正文（缺陷 104 的人味根因提示）', async () => {
        const h = makeHarness();
        h.state.stepCompleted = new Set([...PLANNING, 'bodyGeneration']);
        h.state.stepResults.bodyGeneration = '---\n涉及人物: []\nstatus: written\n---\n# 第1章\n';
        h.deps.showWarning = vi.fn();
        const orchestrator = new ChapterOrchestrator(h.deps);

        await orchestrator.run({ mode: 'recommended' });

        expect(h.deps.showWarning).toHaveBeenCalledWith(expect.stringContaining('重新生成正文'), expect.anything());
    });

    it('规划补齐失败时：提示里带上该模块的具体缺失小节（缺陷 113）', async () => {
        const h = makeHarness();
        // 规划全部缺失，且 outline 的校验明细是「结尾钩子」
        h.state.stepCompleted = new Set(['context']);
        h.state.stepMissing = { outline: ['结尾钩子'] };
        // 合并规划只补上 infoPlan，outline 依旧不完整
        h.stepRunner.executePlanningCombined.mockImplementation(async () => {
            h.state.stepCompleted.add('infoPlan');
            h.state.stepCompleted.add('plotDistill');
            h.state.stepCompleted.add('emotionPlan');
            h.state.stepCompleted.add('sceneExpand');
            return { success: true };
        });
        // 补齐缺失模块的那一次也不让 outline 过
        h.stepRunner.executeStepsSequential.mockImplementation(async (keys: string[]) => {
            for (const key of keys) {
                if (key === 'outline') continue;
                h.state.stepCompleted.add(key);
            }
        });
        const orchestrator = new ChapterOrchestrator(h.deps);

        const result = await orchestrator.run({ mode: 'recommended' });

        expect(result.status).toBe('failed');
        expect(result.failedStep).toBe('outline');
        expect(h.deps.showError).toHaveBeenCalledWith(
            expect.stringContaining('结尾钩子'),
            expect.anything(),
        );
    });

    it('分析报告无可应用指令且正文未结算：显式提示未结算及补救路径', async () => {        const h = makeHarness();
        h.state.stepCompleted = completed([...PLANNING, 'bodyGeneration']);
        h.state.stepResults.bodyGeneration = '---\nstatus: written\n---\n# 第1章\n';
        h.deps.showWarning = vi.fn();
        h.stepRunner.executeStepsSequential.mockImplementation(async (keys: string[]) => {
            for (const key of keys) {
                h.state.stepCompleted.add(key);
                // 分析报告只有普通文字、没有 UPDATE_/NEW_/RELATION 等指令
                h.state.stepResults[key] = `${key} content`;
            }
        });
        const orchestrator = new ChapterOrchestrator(h.deps);

        const result = await orchestrator.run({ mode: 'recommended' });

        expect(result.status).toBe('completed');
        expect(h.settle).not.toHaveBeenCalled();
        expect(h.deps.showWarning).toHaveBeenCalledWith(expect.stringContaining('未结算'), expect.anything());
    });

    it('分析报告含指令且正文未结算：正常执行结算，不弹未结算提示', async () => {
        const h = makeHarness();
        h.state.stepCompleted = completed([...PLANNING, 'bodyGeneration']);
        h.state.stepResults.bodyGeneration = '---\nstatus: written\n---\n# 第1章\n';
        h.deps.showWarning = vi.fn();
        h.stepRunner.executeStepsSequential.mockImplementation(async (keys: string[]) => {
            for (const key of keys) {
                h.state.stepCompleted.add(key);
                h.state.stepResults[key] = key === 'analysisReport'
                    ? 'UPDATE_CHARACTER: [[甲]] | 状态 | 受伤'
                    : `${key} content`;
            }
        });
        const orchestrator = new ChapterOrchestrator(h.deps);

        const result = await orchestrator.run({ mode: 'recommended' });

        expect(result.status).toBe('completed');
        expect(h.settle).toHaveBeenCalledTimes(1);
        expect(h.deps.showWarning).not.toHaveBeenCalled();
    });
});

describe('ChapterOrchestrator — 单步看门狗', () => {
    it('步骤长时间无响应时超时中止，不再无限滞留', async () => {
        const h = makeHarness();
        h.deps.stepTimeoutMs = 20;
        h.stepRunner.executeStepsSequential = vi.fn(() => new Promise(() => undefined)) as never;
        const orchestrator = new ChapterOrchestrator(h.deps);
        const ctx = { setCurrentStepIndex: vi.fn(), getAbortController: () => null };

        await expect(
            (orchestrator as unknown as {
                runOneStep: (key: string, ctx: unknown, tab: unknown) => Promise<void>;
            }).runOneStep('bodyGeneration', ctx, {}),
        ).rejects.toThrow('超时');
    });

    it('可选步骤超时只 abort 当前步骤，不抛整轮（后续步骤可继续）', async () => {
        const h = makeHarness();
        h.deps.stepTimeoutMs = 20;
        h.stepRunner.executeStepsSequential = vi.fn(async () => new Promise<void>(() => undefined)) as never;
        const orchestrator = new ChapterOrchestrator(h.deps);
        const ctx = {
            setCurrentStepIndex: vi.fn(),
            getAbortController: () => new AbortController(),
        };

        await expect(
            (orchestrator as unknown as {
                runOneStep: (key: string, ctx: unknown, tab: unknown) => Promise<void>;
            }).runOneStep('qualityControl', ctx, {}),
        ).resolves.toBeUndefined();
    });
});
