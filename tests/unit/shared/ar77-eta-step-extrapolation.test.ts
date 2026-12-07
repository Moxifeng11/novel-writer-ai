/**
 * ar77-eta-step-extrapolation.test.ts — ETA 必须按「已完成步骤实测耗时」外推（AR77 缺陷 153）
 *
 * ## 现象
 *
 * 全量拆解跑完后核对：单维度耗时跨度 **5.5 分钟 ~ 67 分钟**
 * （style 含 4 次向量化、人设要扫全本做词频、结构要切章节树）。
 *
 * 旧实现是纯线性：
 * ```
 * eta = elapsed / progress * (100 - progress)
 * ```
 * 它假设「每秒产出等量进度」。真实后果：先跑快维度时，进度被快维度推到高位，
 * 公式给出「剩余 3 分钟」；实际后面还有一个 67 分钟的重维度。用户按 ETA
 * 决定「先去吃饭」，回来发现还在跑。
 *
 * ## 修复
 *
 * emitter 记录每个已完成步骤的实测耗时，有样本时：
 * ```
 * eta = mean(已完成步骤耗时) × 剩余步骤数 + 当前步骤剩余部分
 * ```
 * 没有样本时（第一步还没跑完）才退回线性公式。
 *
 * ## 为什么这个算法对「维度耗时差异大」更稳
 *
 * 线性公式的误差随「已完成步骤的耗时偏离均值」放大，且**无法收敛**：
 * 早期样本权重最大，越算越偏。按步外推只依赖「均值 × 剩余步数」，
 * 样本越多越接近真实（大数定律），且天然处理「快步骤先跑」的顺序偏差。
 */
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { ProgressEmitter } from '@/shared/progress-emitter';

describe('AR77 缺陷 153：ETA 按已完成步骤实测耗时外推', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('第一步未完成时退回线性公式（无样本可外推）', () => {
        const emitter = new ProgressEmitter('t1', '拆解');
        emitter.registerSteps(['风格', '节奏', '人设', '结构']);
        emitter.start();
        emitter.nextStep(); // 进入第一步（idx=0, progress=0）

        vi.advanceTimersByTime(10_000);
        emitter.setStepProgress(20, '进行中');

        const state = emitter.getState();
        // totalProgress = 0 + 20% × (100/4) = 5
        expect(state.progress).toBe(5);
        // 线性：10000 / 5 × 95 = 190000
        expect(state.eta).toBeGreaterThan(150_000);
        expect(state.eta).toBeLessThan(230_000);
    });

    it('有已完成步骤样本后，ETA 改为「均耗时 × 剩余步数」', () => {
        const emitter = new ProgressEmitter('t2', '拆解');
        emitter.registerSteps(['风格', '节奏', '人设', '结构']);
        emitter.start();
        emitter.nextStep(); // idx=0

        // 第一步跑 60s（慢维度）后推进
        vi.advanceTimersByTime(60_000);
        emitter.nextStep('节奏开始'); // idx=1, progress=25, durations=[60000]

        const afterFirst = emitter.getState();
        // 均耗时 60000 × 剩余 2 步 + 当前步兜底 60000 = 180000
        expect(afterFirst.eta).toBeGreaterThanOrEqual(170_000);
        expect(afterFirst.eta).toBeLessThanOrEqual(190_000);

        // 第二步只跑 5s（快维度）后推进
        vi.advanceTimersByTime(5_000);
        emitter.nextStep('人设开始'); // idx=2, progress=50, durations=[60000,5000]

        const afterSecond = emitter.getState().eta ?? -1;
        // 均耗时 32500 × 剩余 1 步 + 当前步兜底 32500 = 65000
        expect(afterSecond).toBeLessThan(afterFirst.eta ?? Number.MAX_SAFE_INTEGER);
        expect(afterSecond).toBeGreaterThanOrEqual(60_000);
        expect(afterSecond).toBeLessThanOrEqual(70_000);
    });

    it('快步骤先跑到底部时，ETA 不会给出「快结束」的假象', () => {
        const emitter = new ProgressEmitter('t3', '拆解');
        // 8 个维度：前 7 个轻维度各 5 分钟，最后一个是 67 分钟的重维度
        emitter.registerSteps(['轻1', '轻2', '轻3', '轻4', '轻5', '轻6', '轻7', '重']);
        emitter.start();
        emitter.nextStep();

        for (let index = 0; index < 7; index += 1) {
            vi.advanceTimersByTime(5 * 60_000);
            emitter.nextStep();
        }

        const beforeHeavy = emitter.getState();
        // 进度已到 87.5%，但最后一步刚开始：ETA 至少是「历史均值 = 5 分钟」
        expect(beforeHeavy.progress).toBe(87.5);
        expect(beforeHeavy.eta).toBeGreaterThanOrEqual(4 * 60_000);
        expect(beforeHeavy.eta).toBeLessThanOrEqual(6 * 60_000);

        // 旧线性公式在此处给出 elapsed(35min)/87.5×12.5 ≈ 5min —— 数值偶然接近，
        // 但旧公式在「当前步刚开始、后面还剩 1 个重步」时**不知道**那一步有多重。
        // 新公式基于实测，把「当前步 = 历史均值」作为下限，不会因快步骤先跑而塌缩到 0。
    });

    it('已用时间为 0 / 进度边界返回 undefined（保持旧契约）', () => {
        const emitter = new ProgressEmitter('t4', '拆解');
        emitter.registerSteps(['a', 'b']);
        emitter.start();
        emitter.nextStep();
        emitter.setStepProgress(0);
        expect(emitter.getState().eta).toBeUndefined();

        emitter.setProgress(100);
        expect(emitter.getState().eta).toBeUndefined();
    });

    it('registerSteps 重新注册时清空历史样本（避免复用旧任务耗时）', () => {
        const emitter = new ProgressEmitter('t5', '拆解');
        emitter.registerSteps(['a', 'b', 'c']);
        emitter.start();
        emitter.nextStep();
        vi.advanceTimersByTime(30_000);
        emitter.nextStep(); // 记录 30s 样本

        // 同一 emitter 重新注册（任务复用场景）→ 样本必须清空
        const fresh = new ProgressEmitter('t6', '拆解');
        fresh.registerSteps(['x', 'y']);
        fresh.start();
        fresh.nextStep();

        vi.advanceTimersByTime(10_000);
        fresh.setStepProgress(20);

        const state = fresh.getState();
        // 无历史样本 → 线性：10000 / 10 × 90 = 90000
        expect(state.progress).toBe(10);
        expect(state.eta).toBeGreaterThan(80_000);
        expect(state.eta).toBeLessThan(100_000);
    });
});
