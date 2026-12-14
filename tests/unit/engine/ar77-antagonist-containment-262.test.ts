/**
 * ar77-antagonist-containment-262.test.ts — 名字包含主角名不可能是反派（AR77 缺陷 262）
 *
 * ## 现象（真实报告《莽荒纪》）
 *
 * ```
 * | 白衣纪宁 | 反派 | 路人角色 | 89 | 89 | 3.3% | 99.0% |
 * ```
 *
 * `白衣纪宁` 是纪宁的一个形态（第 100 次出现），纯从语义看不可能
 * 是主角的对立面。
 *
 * ## 根因
 *
 * `hasNegativeRelationWithMain(text, '白衣纪宁', '纪宁')`：
 *
 * ```ts
 * if (context.includes(mainName)) { coOccurrenceCount++; ... }
 * ```
 *
 * `charName.includes(mainName)` → 每次出现「白衣纪宁」都命中「纪宁」子串，
 * 于是 100% 共现；150 字窗口里必然能找到负面词 → negativeRatio > 0.3。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const src = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');

describe('AR77-262 包含关系不判反派', () => {
    it('hasNegativeRelationWithMain 先检查包含关系', () => {
        const idx = src.indexOf('private hasNegativeRelationWithMain(');
        expect(idx).toBeGreaterThan(0);
        const block = src.slice(idx, idx + 1400);
        expect(block).toContain('AR77 缺陷 262');
        expect(block).toContain('if (charName.includes(mainName) || mainName.includes(charName)) {');
        expect(block).toContain('return false;');
    });

    it('包含检查在共现循环之前（否则等于没修）', () => {
        const idx = src.indexOf('private hasNegativeRelationWithMain(');
        const block = src.slice(idx, idx + 1400);
        const checkIdx = block.indexOf('if (charName.includes(mainName)');
        const loopIdx = block.indexOf('while ((idx = text.indexOf(charName, idx)) !== -1)');
        expect(checkIdx).toBeGreaterThan(0);
        expect(loopIdx).toBeGreaterThan(checkIdx);
    });

    it('注释记录真实案例（白衣纪宁 89 次被判反派）', () => {
        const idx = src.indexOf('AR77 缺陷 262');
        const block = src.slice(idx, idx + 600);
        expect(block).toContain('白衣纪宁');
        expect(block).toContain('antagonist');
    });
});
