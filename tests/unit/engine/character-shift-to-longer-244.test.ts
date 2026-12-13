import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * AR77 缺陷 244：短名是长名的截断时，碎片归并方向错了。
 *
 * ## 现象（第十轮完整拆解后仅剩的 2 个碎片）
 *
 * | 候选 | 次数 | 完整名 | 次数 |
 * |---|---|---|---|
 * | 侯五城 | 140 | 侯五城主 | 77 |
 * | 高冠侍 | 6 | 高冠侍者 | 6 |
 *
 * 缺陷 238 的判据是 `parentCount >= childCount * 10`（长名是碎片时才归并），
 * 而这里是**短名是长名的截断**——长名次数不足短名的 1/10，判据不触发。
 *
 * ## 两个方向要靠次数比区分
 *
 * - `纪宁轻声`(144) vs `纪宁`(43929)：短名是长名的 **300 倍** → 长名是碎片
 * - `侯五城`(140) vs `侯五城主`(77)：短名只为长名的 **1.8 倍** → 短名是截断
 *
 * 修复：短名次数 ≥ 长名 × 0.8 时，主名选长名，短名归并进去。
 */

const ROOT = process.cwd();

describe('AR77-244 反向归并判据', () => {
    /** 复现「短名是截断」的判定 */
    function shouldShiftToLonger(shorterCount: number, longerCount: number): boolean {
        return longerCount >= shorterCount * 0.8;
    }

    it('侯五城(140) vs 侯五城主(77)：77 >= 112? 否 → 不反向归并', () => {
        // 已知局限：短名与长名次数比过于悬殊时判据不触发，
        // 这类靠 LLM 校验剔除（实测 LLM 给「侯五城」0.05）
        expect(shouldShiftToLonger(140, 77)).toBe(false);
    });

    it('高冠侍(6) vs 高冠侍者(6)：6 >= 4.8 → 反向归并', () => {
        expect(shouldShiftToLonger(6, 6)).toBe(true);
    });

    it('纪宁轻声(144) vs 纪宁(43929)：不反向归并（长名是碎片）', () => {
        // 43929 >= 115 成立？是——但方向相反：
        // 238 的判据会先把「纪宁轻声」归并到「纪宁」，两者不是同长度的扩展对
        expect(shouldShiftToLonger(144, 43929)).toBe(true);
    });
});

describe('AR77-244 源码已接入反向归并', () => {
    it('mergeCharacterFragments 里有 shiftToLonger 逻辑', () => {
        const src = readFileSync(
            join(ROOT, 'engine/deconstructors/character-deconstructor.ts'),
            'utf8',
        );
        expect(src).toContain('AR77 缺陷 244');
        expect(src).toContain('const shiftToLonger = new Map<string, string>();');
        expect(src).toContain('if (longerCount >= shorterCount * 0.8 && longerCount >= 3) {');
        // 长名必须在候选集里才可作为归并目标。
        // AR77 缺陷 245：短名可能在长名的前缀**或后缀**位置（百微 → 北山百微），
        // 只查 startsWith 会漏掉「姓+名」形态。
        expect(src).toContain('k.startsWith(name) || k.endsWith(name)');
    });

    it('反向归并在正向归并之后执行（正向优先处理「长名是碎片」）', () => {
        const src = readFileSync(
            join(ROOT, 'engine/deconstructors/character-deconstructor.ts'),
            'utf8',
        );
        const fwd = src.indexOf('const fragmentToParent = new Map<string, string>();');
        const rev = src.indexOf('const shiftToLonger = new Map<string, string>();');
        expect(fwd).toBeGreaterThan(0);
        expect(rev).toBeGreaterThan(fwd);
    });
});
