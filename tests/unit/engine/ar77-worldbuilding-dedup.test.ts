/**
 * ar77-worldbuilding-dedup.test.ts — 世界观设定条目不能重复、不能斜杠拼接（AR77 缺陷 165）
 *
 * ## 真实输出发现
 *
 * 《莽荒纪》的 `伏笔库.md` 里「世界观设定」113 条，其中：
 * ```
 * 草原   ← 出现 7 次
 * 观     ← 出现 10 次
 * 观/草原 / 家族/观 / 河流/草原 / 纪元/历史/崛起  ← 斜杠拼接 6+ 条
 * 覆灭   ← 出现 4 次
 * ```
 * 真实具名设定只有约 20 条。
 *
 * ## 两处根因
 *
 * 1. `extractWorldbuilding` 按**位置邻近**把关键词聚簇，每个簇直接产出一条。
 *    同一实体出现在不同段落 → 多个簇 → 多条重复。
 * 2. 簇名用 `keywordsArr.slice(0, 3).join('/')` 拼接，于是：
 *    - 同一组词换个顺序就成「另一个条目」（`观/家族` vs `家族/观`）；
 *    - 单字泛义词混进名字。
 *
 * ## 修复
 *
 * - **按 name 全局合并**：首次位置取最早、提及次数累加、章节去重合并；
 * - **名字取簇内出现次数最多的关键词**（次数相同取更长者），不再拼接；
 * - 单字条目直接丢弃（中文单字几乎都是词素，构不成具名设定）。
 */
import { describe, expect, it } from 'vitest';
import { ForeshadowDeconstructor } from '@/engine/deconstructors/foreshadow-deconstructor';

describe('AR77 缺陷 165：世界观设定条目去重', () => {
    const deconstructor = new ForeshadowDeconstructor();

    /** 构造含有大量重复设定词的长文本（模拟真实书稿） */
    function buildText(rounds: number): string {
        const block = [
            '他走过草原，草原尽头是一片丛林。',
            '丛林深处有座城池，城池的城门紧闭。',
            '城门上方刻着家族徽记，那是王都的家族。',
            '王都之外是山谷，山谷里有山洞和池塘。',
            '池塘边能看见大海与岛屿，河流从山脉流下。',
        ].join('\n\n');
        return Array.from({ length: rounds }, () => block).join('\n\n');
    }

    it('同一设定在多段出现只产出一条（草原不重复）', async () => {
        const result = await deconstructor.extractWorldbuilding(buildText(6));
        const names = (result.entries ?? []).map(e => e.name);
        const duplicates = names.filter((n, i) => names.indexOf(n) !== i);
        expect(duplicates).toEqual([]);
        expect(result.totalEntries).toBe(new Set(names).size);
    });

    it('条目名不含斜杠（不再拼 `观/草原`）', async () => {
        const result = await deconstructor.extractWorldbuilding(buildText(6));
        const withSlash = (result.entries ?? []).filter(e => e.name.includes('/'));
        expect(withSlash).toEqual([]);
    });

    it('单字条目被丢弃（不再有「观」）', async () => {
        const result = await deconstructor.extractWorldbuilding(buildText(6));
        const single = (result.entries ?? []).filter(e => e.name.length < 2);
        expect(single).toEqual([]);
    });

    it('合并后提及次数累加（不是只保留一次）', async () => {
        const result = await deconstructor.extractWorldbuilding(buildText(6));
        const grassland = (result.entries ?? []).find(e => e.name === '草原');
        expect(grassland).toBeTruthy();
        // 每轮出现 2 次 × 6 轮 = 12
        expect(grassland!.mentionCount).toBeGreaterThanOrEqual(10);
    });

    it('真实具名设定仍然保留（不误杀）', async () => {
        const result = await deconstructor.extractWorldbuilding(buildText(6));
        const names = (result.entries ?? []).map(e => e.name);
        for (const expected of ['草原', '丛林', '城池', '山谷']) {
            expect(names, `应保留「${expected}」`).toContain(expected);
        }
    });

    it('短文本（少于一轮）不崩，条目数合理', async () => {
        const result = await deconstructor.extractWorldbuilding('他走过草原，远处是山脉。');
        expect(result.totalEntries).toBeGreaterThanOrEqual(1);
        expect((result.entries ?? []).every(e => e.name.length >= 2)).toBe(true);
    });
});
