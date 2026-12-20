import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CharacterDeconstructor } from '../../../engine/deconstructors/character-deconstructor';

/**
 * AR77 缺陷 241：分段拆解时碎片归并失效。
 *
 * ## 现象
 *
 * 第七轮完整拆解（366 万字，走分段路径）报告里仍有 13 个碎片：
 * 夏皇摇头、余薇则、卜英皱眉、孟岩默、金衣纪、白叔开口、熊笑眯眯、
 * 宁咧嘴一、孔秀正、孔秀忽、秋叶连、白衣姜君、纪留真连。
 *
 * 但同一个 `analyze()` 在**片段**上跑（不分段）时，碎片归并有效
 * （实测 `fragsPresent: []`）。
 *
 * ## 根因
 *
 * 分段拆解时每段独立调 `analyze()`，而 `mergeCharacterFragments` 用
 * **该段文本**统计出现次数。碎片与真名的 10 倍关系在单段内往往不成立：
 *
 * 实测 5 万字段：`夏皇摇头` 0 次、`夏皇` 0 次 —— 两者都不在该段。
 * 碎片是在**另一段**提取出来的，那段里「夏皇」的频率不足以满足判据。
 *
 * 于是碎片在各段都被保留，`combineResults` 拼接后成了最终名单。
 *
 * ## 修复
 *
 * 在 `SchedulerSegmentIntegration.verifyCombinedCharacters` 里，
 * 对合并后的角色表用**全文**再跑一次归并。
 */

const ROOT = process.cwd();

describe('AR77-241 片段内判据失效（根因验证）', () => {
    it('碎片与真名的 10 倍关系在 5 万字段内不成立', () => {
        // 模拟：某段只有碎片没有真名
        const seg = '夏皇摇头道，'.repeat(3);
        const count = (s: string, t: string): number => t.split(s).length - 1;
        expect(count('夏皇摇头', seg)).toBe(3);
        // 该段里「夏皇」只作为「夏皇摇头」的前缀出现
        expect(count('夏皇', seg)).toBe(3);
        // 3 >= 3*10 不成立 → 判据在该段失效
        expect(count('夏皇', seg) >= count('夏皇摇头', seg) * 10).toBe(false);
    });

    it('全文范围内判据成立', () => {
        // 模拟全文：碎片 3 次 + 真名额外 1200 次
        const full = '夏皇摇头道，'.repeat(3) + '夏皇点头。'.repeat(1200);
        const count = (s: string, t: string): number => t.split(s).length - 1;
        expect(count('夏皇', full)).toBeGreaterThanOrEqual(count('夏皇摇头', full) * 10);
        expect(count('夏皇', full)).toBeGreaterThanOrEqual(100);
    });
});

describe('AR77-241 归并方法可被外部调用', () => {
    it('mergeCharacterFragmentsInListStatic 是 static 且可用', () => {
        expect(typeof CharacterDeconstructor.mergeCharacterFragmentsInListStatic).toBe('function');

        // 构造：碎片 2 次，真名 200 次 → 应归并
        const text = '夏皇摇头道，'.repeat(2) + '夏皇点头。'.repeat(200);
        const names = ['夏皇', '夏皇摇头'];
        CharacterDeconstructor.mergeCharacterFragmentsInListStatic(text, names);
        expect(names).toContain('夏皇');
        expect(names).not.toContain('夏皇摇头');
    });

    it('mergeCharacterFragments 是 static 且可用', () => {
        expect(typeof CharacterDeconstructor.mergeCharacterFragments).toBe('function');
    });
});

describe('AR77-242 LLM 全通过时不得丢弃归并结果', () => {
    it('keep.size === candidates.length 时不再提前 return result', () => {
        const src = readFileSync(
            join(ROOT, 'engine/scheduler-segment-integration.ts'),
            'utf8',
        );
        expect(src).toContain('AR77 缺陷 242');
        // 旧的「全通过即返回」必须已改成「仅全判掉时返回」
        expect(src).not.toContain('if (keep.size === 0 || keep.size === candidates.length) return result;');
        // AR77 缺陷 289：全判掉时也不能 return result（会丢掉 241/284 的归并校准结果），
        // 改为保留归并/校准后的名单继续走派生字段重算。
        expect(src).toContain('if (keep.size === 0) {');
        expect(src).not.toContain('if (keep.size === 0) return result;');
        // AR77 缺陷 271：全通过时更不能提前返回（否则未送审的长尾会被丢弃）
        expect(src).not.toContain('keep.size === candidates.length) return result');
    });
});

describe('AR77-241 分段集成已接入全文归并', () => {
    it('verifyCombinedCharacters 里有 mergeCharacterFragmentsInListStatic 调用', () => {
        const src = readFileSync(
            join(ROOT, 'engine/scheduler-segment-integration.ts'),
            'utf8',
        );
        expect(src).toContain('AR77 缺陷 241');
        expect(src).toContain('CharacterDeconstructor.mergeCharacterFragmentsInListStatic');
        // 归并必须在 LLM 校验之前
        const mergeIdx = src.indexOf('mergeCharacterFragmentsInListStatic');
        const verifyIdx = src.indexOf('enhancer.verifyCharactersWithLLM');
        expect(mergeIdx).toBeGreaterThan(0);
        expect(verifyIdx).toBeGreaterThan(mergeIdx);
    });

    it('归并结果用于后续 candidates 与 filtered', () => {
        const src = readFileSync(
            join(ROOT, 'engine/scheduler-segment-integration.ts'),
            'utf8',
        );
        expect(src).toContain('const finalCharacters = afterMerge.length > 0 ? afterMerge : characters;');
        // AR77 缺陷 271/284 之后：候选来自 ranked（calibratedCharacters 的 Top-N，
        // calibratedCharacters 是 finalCharacters 按全文频次重校的结果），
        // filtered 也从 calibratedCharacters 派生，归并结果没有被绕过。
        expect(src).toContain('const calibratedCharacters = frequencyKept.length > 0 ? frequencyKept : finalCharacters;');
        expect(src).toContain('const ranked = calibratedCharacters');
        expect(src).toContain('const candidates: CharacterCandidate[] = toVerify.map');
        expect(src).toContain('const filtered = calibratedCharacters.filter');
    });
});
