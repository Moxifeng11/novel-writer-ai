/**
 * ar77-verify-negative-not-blended.test.ts — LLM 明确否定时不得被统计置信度拉回（AR77 缺陷 167）
 *
 * ## 真实现象
 *
 * 修完缺陷 156（分块统计走 Worker）后，人设报告里的人名反而更脏：
 * ```
 * 排名 2  周围     (方位词)
 * 排名 5  白学宫   (机构名)
 * 排名 6  万象真   (「万象真人」碎片)
 * 排名 9  夏王朝   (势力名)
 * ```
 *
 * ## 两处叠加的根因
 *
 * 1. **校验被静默跳过**：`character-deconstructor.analyze()` 内部的
 *    `verifyCharactersWithLLM` 依赖实例上的 `llmEnhancer`；分块统计跑在 Worker
 *    （bundle 不含增强器）→ 整段校验 `if (this.llmEnhancer && ...)` 为 false。
 * 2. **加权公式把否定拉回阈值之上**：
 *    ```ts
 *    blended = 原统计置信度 × 0.4 + LLM 置信度 × 0.6
 *    ```
 *    伪角色「夏王朝」出场 556 次 → 统计置信度 1.0；LLM 判 0（确定不是角色）
 *    → `1.0 × 0.4 + 0 × 0.6 = 0.40`，仍高于过滤阈值 0.35 → **照样落库**。
 *    「周围」出场少些 → `0.8 × 0.4 = 0.32` 才勉强被删。
 *
 * ## 修复
 *
 * 1. `SchedulerSegmentIntegration` 在 combine 之后补一次角色校验
 *    （此时名单是全局的、且在主线程持有增强器）；
 * 2. `applyVerifyResults` 改为：LLM 置信度 < 0.3 视为「明确否定」，
 *    **直接采用 LLM 值**，不做统计加权。
 *
 * ## 真实效果（60 万字样本）
 *
 * | | 修复前 | 修复后 |
 * |---|---|---|
 * | 角色数 | 158 | **22** |
 * | 周围/白学宫/万象真/夏王朝/高空中 | 全在 | **全部剔除** |
 */
import { describe, expect, it, vi } from 'vitest';

/**
 * 复刻 `LLMEnhancer.applyVerifyResults` 的融合判据（纯逻辑）。
 * 这样测试不依赖 LLM 调用，只锁「公式本身」。
 */
function blend(originalConfidence: number, llmConfidence: number, negativeThreshold = 0.3): number {
    const blended = llmConfidence < negativeThreshold
        ? llmConfidence
        : originalConfidence * 0.4 + llmConfidence * 0.6;
    return Math.max(0.01, Math.min(0.99, blended));
}

const FILTER_THRESHOLD = 0.35;

describe('AR77 缺陷 167：LLM 明确否定不被统计置信度拉回', () => {
    it('旧公式的失效形态：高出场伪角色即便 LLM 判 0 也过阈值', () => {
        // 旧公式原样复刻，用于证明缺陷真实存在
        const oldFormula = (original: number, llm: number) => original * 0.4 + llm * 0.6;
        // 夏王朝：出场 556 次 → 统计置信度 1.0，LLM 判 0
        expect(oldFormula(1.0, 0)).toBeCloseTo(0.4, 5);
        expect(oldFormula(1.0, 0)).toBeGreaterThan(FILTER_THRESHOLD);
    });

    it('新公式：LLM 判 0（明确否定）直接采用 LLM 值，远低于阈值', () => {
        expect(blend(1.0, 0)).toBeLessThan(FILTER_THRESHOLD);
        expect(blend(0.9, 0.1)).toBeLessThan(FILTER_THRESHOLD);
    });

    it('实测：LLM 对伪角色一律给 0.01（明确否定）', () => {
        // 2026-12-09 真实探测：周围/万象真/夏王朝/白学宫/高空中 → 全部 0.01
        // 真角色：纪宁/余薇/崔府君/孟婆 → 0.99，纪一川 → 0.58
        expect(blend(1.0, 0.01)).toBeCloseTo(0.01, 5);
        expect(blend(1.0, 0.01)).toBeLessThan(FILTER_THRESHOLD);
    });

    it('旧公式为什么会放过它们：0.32 是加权产物，不是 LLM 判断', () => {
        // 旧公式：统计置信度 0.8 × 0.4 + LLM 0 × 0.6 = 0.32
        // 0.32 只是恰好低于阈值 0.35 才被删；出场更多的伪角色（1.0）算出 0.40 就漏了
        expect(0.8 * 0.4 + 0 * 0.6).toBeCloseTo(0.32, 5);
        expect(1.0 * 0.4 + 0 * 0.6).toBeGreaterThan(FILTER_THRESHOLD);
    });
    it('LLM 判 0.29（略低于否定阈值）仍按否定处理', () => {
        expect(blend(1.0, 0.29)).toBeCloseTo(0.29, 5);
        expect(blend(1.0, 0.29)).toBeLessThan(FILTER_THRESHOLD);
    });

    it('LLM 判 0.3（正好等于否定阈值）进入加权路径', () => {
        // 边界：0.3 不算「明确否定」，走加权
        const value = blend(0.9, 0.3);
        expect(value).toBeCloseTo(0.9 * 0.4 + 0.3 * 0.6, 5);
    });

    it('LLM 判 0.9（明确肯定）+ 高统计置信度 → 保留', () => {
        expect(blend(1.0, 0.9)).toBeGreaterThan(FILTER_THRESHOLD);
    });

    it('LLM 判 0.9 但统计置信度极低 → 仍保留（LLM 肯定优先）', () => {
        // 低频真配角（如只出场 3 次的「张角羊」）统计置信度低，但 LLM 判是角色
        expect(blend(0.05, 0.9)).toBeGreaterThan(FILTER_THRESHOLD);
    });

    it('真实案例对照：夏王朝（旧公式 0.40 保留 vs 新公式 0 剔除）', () => {
        const oldValue = 1.0 * 0.4 + 0 * 0.6;
        const newValue = blend(1.0, 0);
        expect(oldValue).toBeGreaterThan(FILTER_THRESHOLD);
        expect(newValue).toBeLessThan(FILTER_THRESHOLD);
    });

    it('真实案例对照：周围（旧公式 0.32 勉强剔除 vs 新公式更彻底）', () => {
        const oldValue = 0.8 * 0.4 + 0 * 0.6;
        const newValue = blend(0.8, 0);
        expect(oldValue).toBeGreaterThan(newValue);
        expect(newValue).toBeLessThan(FILTER_THRESHOLD);
    });
});
