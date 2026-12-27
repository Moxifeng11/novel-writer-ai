/**
 * ar77-process-343.test.ts — 缺陷 343：mined 的 minCount（5M 字书 ≈129 次）
 * 把「短名 + 称谓」的低频完整名全部挡在补发现之外。
 *
 * 现场（task_my0o3ri1_0k6qa2vl，171 角色）：
 * - 名单里只有半截短名：`林宗主`(31)、`金钟`(90)、`白邬`(43)、`陆吾`(41)；
 * - 全文实际出现的完整称呼：`东林宗主`(31)、`金钟老祖`(28)、`白邬祖神`(21)、`陆吾真神`(19)
 *   —— 频次都 < mineFrequentStrings 的自适应 minCount（5.18M 字 → round(len/40000)=129），
 *   永远进不了 mined 池 → 338 的 aliasRelated 分支也看不到它们（它只遍历 mined）。
 * - 探针 r169：`东林宗主` 0.77、`金钟老祖` 0.74 是角色；`林宗主` 0.05、`金钟` 0.05 是片段。
 *
 * 修：在 mined 循环之后加「短名扩展扫描」——对现有中低频短名（5–500 次、≤3 字）做
 * 1–2 字前后扩展，扩展词频次 ≥ max(5, ceil(短名数×0.3)) 且不在 existing 中 → aliasRelated
 * （与 338 同路：不占 limit、追加主池之后；是不是角色仍由 LLM 判）。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CharacterDeconstructor } from '../../../engine/deconstructors/character-deconstructor';

const ROOT = process.cwd();
const deconSrc = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');

describe('AR77-343 mined minCount 挡住的低频完整称呼（短名扩展扫描）', () => {
    it('源码：discoverMissingCharactersFromFullText 含短名扩展扫描并注释 343', () => {
        expect(deconSrc).toContain('AR77 缺陷 343');
        const idx = deconSrc.indexOf('discoverMissingCharactersFromFullText(');
        const seg = deconSrc.slice(idx, idx + 6000);
        expect(seg).toContain('const minCount = Math.max(5, Math.ceil(ec * 0.3));');
        expect(seg).toContain('aliasRelated.add(w);');
    });

    it('行为：大文本下 minCount>低频完整名 → 扩展扫描仍把「东林宗主」送进补发现候选', () => {
        const dc = new CharacterDeconstructor();
        // 构造 1.5M 字文本：minCount = round(1500000/40000) = 38 >
        // 「东林宗主」31 次 → 进不了 mined；但扩展扫描应把它加入 aliasRelated。
        // 填充词用无意义重复句（不影响 mined 中该词的计数）。
        const filler = '甲乙丙丁戊己庚辛壬癸。'.repeat(130000); // 1.43M 字
        const body = '东林宗主说道。'.repeat(31) + '林宗主说道。'.repeat(0);
        const text = filler + body;
        const found = dc.discoverMissingCharactersFromFullText(
            text, [{ name: '林宗主', aliases: [], id: 'char_0' } as never], 400,
        );
        const names = found.map(c => c.name);
        // 东林宗主 通过扩展扫描进入候选（频次 31 ≥ max(5, ceil(31×0.3)=10)）
        expect(names).toContain('东林宗主');
    }, 180000);
});
