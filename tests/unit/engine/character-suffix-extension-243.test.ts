import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * AR77 缺陷 243：「姓+名 vs 名」被「只差 1 字」约束挡住。
 *
 * ## 现象（第十轮完整拆解）
 *
 * 报告里同时有 `### 百微` 和 `### 北山百微` —— 同一角色被拆成两条。
 * 频次实测：百微 558 次、北山百微 501 次（前者只提名，后者姓+名）。
 *
 * ## 根因
 *
 * `isSameCharacter` 的判据（缺陷 169 加）：
 *
 * ```ts
 * if (minLen >= 2 && longer.length - shorter.length === 1) { ... }
 * ```
 *
 * 「北山百微」(4 字) 与「百微」(2 字) 差 **2 字**，不满足 `=== 1` → 不合并。
 * 而它们的包含关系成立（`北山百微`.endsWith(`百微`) = true）。
 *
 * ## 修复
 *
 * 后缀匹配时允许差 2 字（姓+名 vs 名的典型形态）：
 *
 * ```ts
 * const diffAllowed = diffLen === 1 || (isSuffixExtension && diffLen === 2);
 * ```
 *
 * 实测安全性：全文里满足「endsWith 且差 2 字」的候选对只有这一组。
 */

const ROOT = process.cwd();

describe('AR77-243 长度差判据', () => {
    /** 复现修复后的判据 */
    function diffAllowed(longer: string, shorter: string): boolean {
        const isSuffixExtension = longer.endsWith(shorter);
        const diffLen = longer.length - shorter.length;
        return diffLen === 1 || (isSuffixExtension && diffLen === 2);
    }

    it('后缀差 2 字：北山百微 vs 百微 → 允许', () => {
        expect(diffAllowed('北山百微', '百微')).toBe(true);
    });

    it('前缀差 1 字：万魔之主 vs 万魔之 → 允许', () => {
        expect(diffAllowed('万魔之主', '万魔之')).toBe(true);
    });

    it('既非前缀也非后缀 → 不允许', () => {
        // 注意：diffAllowed 只判长度差，前缀/后缀由外层 contains 判据兜住。
        // 这里用「差 2 字且非后缀」验证不会被本条放宽。
        expect(diffAllowed('纪一川啊', '纪宁')).toBe(false);
    });

    it('差 2 字但不是后缀 → 不允许（避免放宽过多）', () => {
        expect(diffAllowed('纪宁儿啊', '纪宁')).toBe(false);
    });

    it('差 3 字及以上 → 不允许', () => {
        expect(diffAllowed('北山百微之', '百微')).toBe(false);
    });
});

describe('AR77-243 源码已接入', () => {
    it('isSameCharacter 里有 diffAllowed 判据', () => {
        const src = readFileSync(
            join(ROOT, 'engine/deconstructors/character-deconstructor.ts'),
            'utf8',
        );
        expect(src).toContain('AR77 缺陷 243');
        expect(src).toContain('const isSuffixExtension = longer.endsWith(shorter);');
        expect(src).toContain('const diffAllowed = diffLen === 1 || (isSuffixExtension && diffLen === 2);');
        expect(src).toContain('if (minLen >= 2 && diffAllowed) {');
    });
});
