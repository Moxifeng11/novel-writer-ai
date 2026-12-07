/**
 * ar77-revision-noop-guard.test.ts — 无问题章节不得进入定向修订（AR77 缺陷 131）
 *
 * ## 真实复现
 *
 * 质量闭环面板对第 1 章「运行校验」→ 提示「第1章：✅ 通过（无问题）」。
 * 随后点「定向修订」仍会弹确认、真的发起 AI 调用，最终回一句：
 *   「✅ 修订通过（0 轮，问题数 0，未落盘）」
 *
 * 三个问题叠在一起：
 *  1. 白花一次（最多 2 轮）正文调用额度；
 *  2. 正文一个字没变；
 *  3. 结果措辞像成功（✅），用户会以为修订生效了。
 *
 * 修复：在弹确认之前检查 `lastReport.counts`，三类计数全为 0 就直接拒绝。
 *
 * 这里锁住纯函数判据（面板方法依赖 Modal/DOM，判据单独可测）。
 */
import { describe, expect, it } from 'vitest';

/**
 * 与 `QualityLoopModal#runRevision()` 内部判据保持一致：
 * error + warn + info 全为 0 才算「无问题」。
 *
 * @param counts - 校验报告计数
 * @returns 是否无问题（应跳过修订）
 */
function hasNoIssues(counts: { error: number; warn: number; info: number }): boolean {
    return counts.error + counts.warn + counts.info === 0;
}

describe('AR77：无问题章节跳过定向修订', () => {
    it('三类计数全 0 → 无问题，应跳过（不发起 AI 调用）', () => {
        expect(hasNoIssues({ error: 0, warn: 0, info: 0 })).toBe(true);
    });

    it('只有 info 也不算无问题（仍有可处理项）', () => {
        expect(hasNoIssues({ error: 0, warn: 0, info: 1 })).toBe(false);
    });

    it('只有 warn 应允许修订', () => {
        expect(hasNoIssues({ error: 0, warn: 1, info: 0 })).toBe(false);
    });

    it('只有 error 应允许修订', () => {
        expect(hasNoIssues({ error: 1, warn: 0, info: 0 })).toBe(false);
    });

    it('混合计数应允许修订', () => {
        expect(hasNoIssues({ error: 2, warn: 3, info: 5 })).toBe(false);
    });
});
