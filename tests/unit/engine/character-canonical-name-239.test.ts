import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * AR77 缺陷 239：合并同一角色时主名选错（把真名降级成别名）。
 *
 * ## 实测（《莽荒纪》第五轮拆解）
 *
 * 报告里出现 `### 万魔之`，其「别名」一栏写着「万魔之主、万魔之」——
 * 说明 `mergeDuplicateCharacters` 已经正确判定这两个是同一角色，
 * 但**主名选了短的那个**。
 *
 * 频次实测：
 * | 短名 | 次数 | 完整名 | 次数 |
 * |---|---|---|---|
 * | 万魔之 | 313 | 万魔之主 | 311 |
 * | 百微 | 558 | 北山百微 | 501 |
 *
 * 旧逻辑 `if (charA.mentionCount >= charB.mentionCount)` 按出现次数选主名，
 * 短名次数常常略多（因为「万魔之」也能独立成句），于是真名被降级。
 */

/** 复现修复后的选主逻辑 */
function pickCanonical(
    a: { name: string; mentionCount: number },
    b: { name: string; mentionCount: number },
): string {
    const shorter = a.name.length <= b.name.length ? a : b;
    const longer = a.name.length > b.name.length ? a : b;
    const isExtension = (
        longer.name.startsWith(shorter.name) || longer.name.endsWith(shorter.name)
    ) && longer.mentionCount >= shorter.mentionCount * 0.8;
    if (isExtension) return longer.name;
    return a.mentionCount >= b.mentionCount ? a.name : b.name;
}

describe('AR77-239 主名选择：优先完整名', () => {
    it('前缀扩展：万魔之 → 万魔之主', () => {
        expect(pickCanonical(
            { name: '万魔之', mentionCount: 313 },
            { name: '万魔之主', mentionCount: 311 },
        )).toBe('万魔之主');
    });

    it('后缀扩展：百微 → 北山百微（姓+名 被截成名）', () => {
        expect(pickCanonical(
            { name: '百微', mentionCount: 558 },
            { name: '北山百微', mentionCount: 501 },
        )).toBe('北山百微');
    });

    it('次数差距大时不选长名（低频长名是真名的碎片）', () => {
        // 纪宁 43,929 vs 纪宁儿 5 —— 差 8000 倍，纪宁儿 是碎片
        expect(pickCanonical(
            { name: '纪宁', mentionCount: 43929 },
            { name: '纪宁儿', mentionCount: 5 },
        )).toBe('纪宁');
        // 尉迟雪 358 vs 尉迟雪一 8 —— 差 44 倍
        expect(pickCanonical(
            { name: '尉迟雪', mentionCount: 358 },
            { name: '尉迟雪一', mentionCount: 8 },
        )).toBe('尉迟雪');
    });

    it('无扩展关系时仍按出现次数', () => {
        expect(pickCanonical(
            { name: '纪宁', mentionCount: 100 },
            { name: '余薇', mentionCount: 50 },
        )).toBe('纪宁');
    });

    it('孟忻 / 孟忻则：短名是真名（长名低频）', () => {
        expect(pickCanonical(
            { name: '孟忻', mentionCount: 53 },
            { name: '孟忻则', mentionCount: 3 },
        )).toBe('孟忻');
    });
});

describe('AR77-240 主名对象必须是 rootName 对应的角色', () => {
    it('mergedMap 用 nameToChar 取主对象，不用遍历到的 char', () => {
        const src = readFileSync(
            join(process.cwd(), 'engine/deconstructors/character-deconstructor.ts'),
            'utf8',
        );
        expect(src).toContain('AR77 缺陷 240');
        expect(src).toContain('const preferred = nameToChar.get(rootName) ?? char;');
        // AR77 缺陷 251：被并成员的名字**不再**自动写进别名。
        // 旧逻辑 `char.name === rootName ? preferred.aliases : [...preferred.aliases, char.name]`
        // 会把「余薇师/余薇等/余薇转…」这类碎片全塞进 aliases。
        // 现在只有 findAliases 的显式句式（又名/又称/外号）+ LLM 确认的同人短名进别名。
        expect(src).toContain('const initialAliases = [...preferred.aliases];');
        expect(src).not.toContain('const initialAliases = char.name === rootName');
    });
});

describe('AR77-239 源码已接入', () => {
    it('union 里有 isExtension 判据（前缀 + 后缀）', () => {
        const src = readFileSync(
            join(process.cwd(), 'engine/deconstructors/character-deconstructor.ts'),
            'utf8',
        );
        expect(src).toContain('AR77 缺陷 239');
        expect(src).toContain('longer.name.startsWith(shorter.name) || longer.name.endsWith(shorter.name)');
        expect(src).toContain('longer.mentionCount >= shorter.mentionCount * 0.8');
        // 主名选择必须走 isExtension 分支
        expect(src).toContain('const keepA = isExtension');
    });
});
