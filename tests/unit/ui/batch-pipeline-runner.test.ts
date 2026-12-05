import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../main', () => ({
    default: class NovelWriterPlugin {},
    DEFAULT_PROVIDERS: {},
    resolveProviderSourceType: () => 'cloud',
}));

import {
    BATCH_STEP_MAX_ATTEMPTS,
    shouldRetryBatchStep,
} from '../../../ui/full-writer/batch-step-retry';
import { BATCH_STEP_KEYS, buildBatchTargets, isBodySettled } from '../../../ui/full-writer/batch-targets';
import { ALL_FULL_STEPS } from '../../../engine/step-definitions';
import { BatchPipelineRunner } from '../../../ui/full-writer/batch-pipeline-runner';
import { ENGINE_NAMES } from '../../../engine/engine-registry';

describe('buildBatchTargets', () => {
    it('按起始章与数量生成连续目标', () => {
        const targets = buildBatchTargets('第2卷', 2, 11, 3);
        expect(targets.map(t => t.chapterNum)).toEqual([11, 12, 13]);
        expect(targets.map(t => t.chapterName)).toEqual(['第11章', '第12章', '第13章']);
        expect(targets.every(t => t.volume === '第2卷' && t.volumeNum === 2)).toBe(true);
    });

    it('起始章小于 1 时收敛到 1', () => {
        const targets = buildBatchTargets('第1卷', 1, 0, 2);
        expect(targets.map(t => t.chapterNum)).toEqual([1, 2]);
    });

    it('数量为 0 或负数时返回空数组', () => {
        expect(buildBatchTargets('第1卷', 1, 1, 0)).toEqual([]);
        expect(buildBatchTargets('第1卷', 1, 1, -5)).toEqual([]);
    });
});

describe('BATCH_STEP_KEYS', () => {
    it('每个批量步骤都能在 11 步定义中找到，且顺序递增', () => {
        const indexes = BATCH_STEP_KEYS.map(key => {
            const step = ALL_FULL_STEPS.find(s => s.key === key);
            expect(step, `步骤 ${key} 未在 ALL_FULL_STEPS 中定义`).toBeTruthy();
            return step!.index;
        });
        const sorted = [...indexes].sort((a, b) => a - b);
        expect(indexes).toEqual(sorted);
    });

    it('批量流程不包含仅 UI 可执行的结算步骤', () => {
        // 结算由 BatchPipelineRunner.settle 直接调用 SettlementEngine，
        // 不走 StepRunner 的自动步骤（需要工作台容器）
        expect(BATCH_STEP_KEYS).not.toContain('settlement');
        expect(BATCH_STEP_KEYS).toContain('bodyGeneration');
        expect(BATCH_STEP_KEYS).toContain('analysisReport');
    });
});

describe('isBodySettled — 批量断点续跑不得重复结算', () => {
    const body = (status: string) => `---\nstatus: ${status}\ntags:\n  - 正文\n---\n\n正文内容`;

    it('settled / 已结算 / 已完稿 / 已完成 / done 都判定为已结算', () => {
        expect(isBodySettled(body('settled'))).toBe(true);
        expect(isBodySettled(body('已结算'))).toBe(true);
        expect(isBodySettled(body('已完稿'))).toBe(true);
        expect(isBodySettled(body('已完成'))).toBe(true);
        expect(isBodySettled(body('done'))).toBe(true);
    });

    it('written / draft / pending 不算已结算', () => {
        expect(isBodySettled(body('written'))).toBe(false);
        expect(isBodySettled(body('draft'))).toBe(false);
        expect(isBodySettled(body('pending'))).toBe(false);
    });

    it('没有 frontmatter 或空正文不算已结算', () => {
        expect(isBodySettled('正文里提到 status: settled 也不算')).toBe(false);
        expect(isBodySettled('')).toBe(false);
        expect(isBodySettled(undefined)).toBe(false);
    });

    it('正文里出现同名状态不误判（只看 frontmatter）', () => {
        const text = `---\nstatus: written\n---\n\n他写道：status: settled`;
        expect(isBodySettled(text)).toBe(false);
    });
});

describe('shouldRetryBatchStep — 单步失败重试', () => {
    it('已产出内容时不重试', () => {
        expect(shouldRetryBatchStep({ produced: true, cancelled: false, attempts: 1 })).toBe(false);
    });

    it('取消后不重试', () => {
        expect(shouldRetryBatchStep({ produced: false, cancelled: true, attempts: 1 })).toBe(false);
    });

    it('空产出时首次失败重试一次，达到上限后停止', () => {
        expect(shouldRetryBatchStep({ produced: false, cancelled: false, attempts: 1 })).toBe(true);
        expect(shouldRetryBatchStep({ produced: false, cancelled: false, attempts: BATCH_STEP_MAX_ATTEMPTS })).toBe(false);
    });

    it('看门狗超时后不重试（controller 已 abort，重试只会得到「已取消」）', () => {
        expect(shouldRetryBatchStep({ produced: false, cancelled: false, attempts: 1, timedOut: true })).toBe(false);
    });
});

describe('BatchPipelineRunner.settle — 结算产物失败必须回传（AR28）', () => {
    const ctx = {
        stepResults: {
            analysisReport: 'UPDATE_CHAR: 林舟',
            bodyGeneration: '---\nstatus: written\n---\n正文内容',
        },
        chapDir: '书甲/03-大纲与章节/正文/第1卷',
    };
    const target = { chapterName: '第1章', volume: '第1卷', chapterNum: 1 };
    const makeRunner = (generateNarrativeOverview: () => Promise<string>): BatchPipelineRunner => {
        const plugin = {
            engineRegistry: {
                get: (name: string) => (name === ENGINE_NAMES.SETTLEMENT_ENGINE
                    ? { settle: async () => ({ created: 2, updated: 1, chars: [] }), generateNarrativeOverview }
                    : {}),
            },
        };
        // writeVaultText 需要带 adapter 的最小 App（无索引能力时退回 adapter.write）
        const app = { vault: { adapter: { mkdir: async () => undefined, write: async () => undefined } } };
        return new BatchPipelineRunner(app as never, plugin as never);
    };
    const callSettle = (runner: BatchPipelineRunner): Promise<string[]> => {
        const whitebox = runner as unknown as {
            settle: (project: string, context: unknown, chapterTarget: unknown) => Promise<string[]>;
        };
        return whitebox.settle('书甲', ctx, target);
    };

    it('叙事总览写入失败时返回 warning，而不是只打日志', async () => {
        const runner = makeRunner(async () => { throw new Error('总览读取台账失败'); });

        const warnings = await callSettle(runner);

        expect(warnings.join('; ')).toContain('叙事总览写入失败');
        expect(warnings.join('; ')).toContain('总览读取台账失败');
    });

    it('产物全部写入成功时没有 warning', async () => {
        const runner = makeRunner(async () => '# 叙事总览');

        await expect(callSettle(runner)).resolves.toEqual([]);
    });
});
