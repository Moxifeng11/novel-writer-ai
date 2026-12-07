/**
 * ar77-coverage-disclosure.test.ts — 拆解覆盖量必须如实披露（AR77 缺陷 141）
 *
 * ## 真实复现
 *
 * 导入《莽荒纪》（366 万字）并拆解，产物齐全、状态 completed。
 * 但 `写作知识库/莽荒纪/拆解日志.md` 写着：
 * ```
 * 覆盖字数: 100000 字（采样模式，前 100000 字，原文 5177409 字）
 * ```
 * 而**详情页只显示「366 万字 / 已完成」**，完全不提只分析了前 10 万字（2.7%）。
 *
 * 用户会以为全书 366 万字都拆过了，实际 97.3% 的内容没进分析。
 * 拆解日志是隐藏在产品数据目录里的文件，正常用户不会去看。
 *
 * ## 修复
 *
 * 调度器在拆解完成时把 `analyzedWords` / `sampleMode` 写进 `BookBasicInfo`，
 * 详情页新增「分析覆盖」一行，采样时用提示色并给出百分比。
 */
import { describe, expect, it } from 'vitest';

/** 与 book-detail-renderer 的覆盖文案计算保持一致 */
function describeCoverage(input: { analyzedWords?: number; wordCount?: number; sampleMode?: boolean }): string | null {
    const { analyzedWords, wordCount, sampleMode } = input;
    if (analyzedWords === undefined || wordCount === undefined || wordCount <= 0) return null;
    const ratio = Math.max(0, Math.min(100, (analyzedWords / wordCount) * 100));
    const percent = ratio >= 99.5 ? '100' : ratio >= 1 ? ratio.toFixed(1) : ratio.toFixed(2);
    return sampleMode ? `sampled:${percent}` : 'full';
}

describe('AR77：拆解覆盖量披露', () => {
    it('真实莽荒纪数据：366 万字只分析 10 万 → 2.7%', () => {
        const text = describeCoverage({ analyzedWords: 100000, wordCount: 3662544, sampleMode: true });
        expect(text).toBe('sampled:2.7');
    });

    it('全本模式不显示百分比', () => {
        const text = describeCoverage({ analyzedWords: 50000, wordCount: 50000, sampleMode: false });
        expect(text).toBe('full');
    });

    it('未记录覆盖量时不出这一行（旧数据兼容）', () => {
        expect(describeCoverage({ wordCount: 50000 })).toBeNull();
        expect(describeCoverage({ analyzedWords: 1000 })).toBeNull();
    });

    it('全文字数为 0 时不出这一行（避免除零）', () => {
        expect(describeCoverage({ analyzedWords: 100, wordCount: 0 })).toBeNull();
    });

    it('恰好全本分析 → 100%', () => {
        const text = describeCoverage({ analyzedWords: 100000, wordCount: 100000, sampleMode: true });
        expect(text).toBe('sampled:100');
    });

    it('极低覆盖率仍给出两位小数（不显示 0%）', () => {
        // 1000 万字只分析 1 万字 = 0.1%
        const text = describeCoverage({ analyzedWords: 10000, wordCount: 10000000, sampleMode: true });
        // ratio < 1% 时用两位小数（0.10 而不是 0.1），避免看起来像「0%」
        expect(text).toBe('sampled:0.10');
    });

    it('覆盖率超过 100% 时钳到 100（数据异常不显示 120%）', () => {
        const text = describeCoverage({ analyzedWords: 200, wordCount: 100, sampleMode: true });
        expect(text).toBe('sampled:100');
    });
});
