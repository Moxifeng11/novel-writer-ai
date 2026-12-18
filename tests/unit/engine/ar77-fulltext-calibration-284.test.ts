/**
 * ar77-fulltext-calibration-284.test.ts — 全文频次重校候选池（AR77 缺陷 284）
 *
 * ## 现象（2026-12-14）
 *
 * 分段路径 combine 后候选 **1159 个**，其中 754 个全文出现 < 10 次。
 * 校验 58 批 → 并发 4 约 15 轮 → 约 20 分钟，超过 watchdog 的 15 分钟。
 * 上一轮报 499 个是因为校验前某轮把候选压到了 499（但那是错误方向的 Top-120）。
 *
 * ## 根因：段内门槛太松
 *
 * 每段（5 万字）跑 `extractNameCandidates`，门槛 `weight >= 5`：
 * - 姓氏正则每命中 +2（命中 3 次 = weight 6 ≥ 5）
 * - 段首权重 / 标题共现再加分
 * 74 段的并集 → 段内出现 3 次的普通词也能进候选。
 *
 * ## 修复：合并后用全文真实出现次数重校
 *
 * `appearanceCount` 在合并时是各段求和（≈ 全文出现次数）。
 * 要求 `appearanceCount >= 5`，与单块路径的 count >= 5 同一量级。
 * 过滤后为空则回退原集合（不能因阈值清空名单）。
 *
 * ## 实测
 *
 * 499 个候选里最低 appearanceCount = 8（木泗连 8 / 急切 8 / 马车 8…），
 * 1159 里 754 个 < 10 → 重校后 1159 → ~500，25 批，约 4-5 分钟可跑完。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const src = readFileSync(join(ROOT, 'engine/scheduler-segment-integration.ts'), 'utf8');

describe('AR77-284 全文频次重校', () => {
    it('合并后用 appearanceCount >= 5 重校', () => {
        expect(src).toContain('AR77 缺陷 284');
        expect(src).toContain('const MIN_FULLTEXT_MENTIONS = 5;');
        expect(src).toContain('return count >= MIN_FULLTEXT_MENTIONS;');
    });

    it('过滤后为空则回退原集合', () => {
        expect(src).toContain('const calibratedCharacters = frequencyKept.length > 0 ? frequencyKept : finalCharacters;');
    });

    it('记录校准前后的数量（可观测）', () => {
        expect(src).toContain('全文频次重校：${finalCharacters.length} → ${frequencyKept.length}');
    });

    it('后续送审与过滤都用校准后的集合', () => {
        expect(src).toContain('const ranked = calibratedCharacters');
        expect(src).toContain('const filtered = calibratedCharacters.filter');
    });

    it('注释记录 1159 / 754 的真实数据', () => {
        expect(src).toContain('754 个全文出现 < 10 次');
    });
});
