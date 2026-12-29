/**
 * ar77-process-346-348.test.ts — 缺陷 346–348
 *
 * ## 346 角色合并遗漏（新候选通道）
 *
 * 176 角色名单里同一实体的多条并存：
 * | 对 | 共同点 | 原文 |
 * |---|---|---|
 * | 少炎农 ↔ 少炎公子 | 共享 2 字前缀「少炎」 | 「少炎公子‘少炎农’随身带……」 |
 * | 祁小雨 ↔ 青崖小雨 | 共享 2 字后缀「小雨」 | 「从今往后我祁小雨……从今往后叫青崖小雨！」 |
 * | 小青 ↔ 空青蛇 | 共享 1 字 + 同句共现 3 句 | 「小青原本也是我燕山的一空青蛇……」 |
 * | 龙鲸 ↔ 龙鲸妖王 | 包含关系（diff=2，本应在候选里） | 48 句共现 |
 * | 金钟 ↔ 金钟夭仙 | 包含关系（diff=2） | 11 句共现 |
 *
 * 前 3 对没有任何候选通道：verifyAliasPairs 只认「差 1–2 字前缀/后缀」，
 * verifySemanticAliasPairs 只认「同句有标记词」。新增「共享连续子串 / 高频共现共享字」
 * 作为候选入池（仍由 LLM 判定，不是规则拍板）。
 *
 * ## 347 泛称/境界词泄漏
 *
 * 176 名单里出现 `帝皇`(95)：独立出现 21 次（其余 126 次嵌在 金袍帝皇/黑袍帝皇），
 * 大多是「一方大世界的帝皇」这种泛称用法。verify 的规则 7 列了老祖/教主/神王 等，
 * 但没有列 帝皇/皇帝/大帝/陛下/殿下 等君权泛称 → LLM 在批内偶发放过（0.68–0.77）。
 * 修：规则 7 补君权/身份泛称列举 + 明确「除非与专名构成固定称呼」。
 *
 * ## 348 跨书泛化
 *
 * 《诡秘之主》实测：
 * - verify 对 克莱恩/奥黛丽/阿尔杰 等通过 0.77、境界词（序列/半神/天使/魔药）0.05 ✓
 * - `isPlausibleName` 拒绝带分隔符的西式名（克莱恩.莫雷蒂）→ 长译者名进不了候选；
 * - `mineFrequentStrings` 遇分隔符窗口就断 → 全名永远挖不到；
 * - `discoverMissingCharactersFromFullText` 的评分循环只切 2–4 个纯汉字 →
 *   西式名 score 恒为 0 → `v >= 1` 过滤掉。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LLMEnhancer } from '../../../engine/llm-enhancer';
import { mineFrequentStrings } from '../../../engine/deconstructors/entity-mining';
import { CharacterDeconstructor } from '../../../engine/deconstructors/character-deconstructor';

const ROOT = process.cwd();
const enhSrc = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');
const promptSrc = readFileSync(join(ROOT, 'engine/llm-prompts.ts'), 'utf8');
const deconSrc = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');
const miningSrc = readFileSync(join(ROOT, 'engine/deconstructors/entity-mining.ts'), 'utf8');

describe('AR77-346 新候选通道：共享连续子串 / 高频共现共享字', () => {
    it('源码：verifySemanticAliasPairs 含 shareContiguous 与 coShared 两条入池规则', () => {
        expect(enhSrc).toContain('AR77 缺陷 346');
        expect(enhSrc).toContain('const shareContiguous =');
        expect(enhSrc).toContain('const coShared = co >= 2 && shareChar(a, b);');
    });

    it('行为：共享 2 字前缀的「少炎农 / 少炎公子」进入候选（以前进不了）', async () => {
        let captured = '';
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => {
                captured = user;
                return { content: JSON.stringify([]) } as never;
            },
        } as never);
        const text = '少炎公子‘少炎农’随身带的护身宝物绝对是超过十件的。\n';
        await enhancer.verifySemanticAliasPairs(['少炎农', '少炎公子'], text);
        expect(captured).toContain('「少炎公子」 vs 「少炎农」');
    });

    it('行为：共享 2 字后缀的「祁小雨 / 青崖小雨」进入候选', async () => {
        let captured = '';
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => {
                captured = user;
                return { content: JSON.stringify([]) } as never;
            },
        } as never);
        const text = '可久荷师傅对我恩重如山，从今往后，我祁小雨和你们祁氏再无关联，我从今往后叫青崖小雨！\n';
        await enhancer.verifySemanticAliasPairs(['祁小雨', '青崖小雨'], text);
        expect(captured).toContain('「祁小雨」 vs 「青崖小雨」');
    });

    it('行为：共享 1 字 + 同句共现 ≥2 的「小青 / 空青蛇」进入候选', async () => {
        let captured = '';
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => {
                captured = user;
                return { content: JSON.stringify([]) } as never;
            },
        } as never);
        const text = '小青原本也是我燕山的一空青蛇。\n纪宁为了出名，让小青都恢复成空青蛇模样了。\n';
        await enhancer.verifySemanticAliasPairs(['小青', '空青蛇'], text);
        expect(captured).toContain('「小青」 vs 「空青蛇」');
    });

    it('行为：无共同字且无共现的两个名字不进候选（不放大噪声）', async () => {
        let captured = '';
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => {
                captured = user;
                return { content: JSON.stringify([]) } as never;
            },
        } as never);
        const text = '纪宁点头。余薇笑道。两人站在那里。\n';
        await enhancer.verifySemanticAliasPairs(['纪宁', '余薇'], text);
        expect(captured).not.toContain('「纪宁」 vs 「余薇」');
    });
});

describe('AR77-347 泛称/境界词：verify prompt 规则 7 补君权泛称', () => {
    it('源码：规则 7 含 帝皇/皇帝/大帝/陛下/殿下 等君权泛称与固定称呼例外', () => {
        expect(promptSrc).toContain('AR77 缺陷 347');
        expect(promptSrc).toContain('帝皇、皇帝、大帝、陛下');
        expect(promptSrc).toContain('除非与专名构成固定称呼（金袍帝皇、黑袍帝皇、大夏皇帝）');
    });

    it('源码：境界示例跨题材（炼气期/元婴期/半神/天使/序列/魔药/灵根/斗气）', () => {
        expect(promptSrc).toContain('炼气期、元婴期、半神、天使');
        expect(promptSrc).toContain('序列、魔药、灵根、斗气、神魂');
    });
});

describe('AR77-348 西式译名（名.姓）：isPlausibleName / mining / discovery', () => {
    it('isPlausibleName 接受 名.姓 形式，仍拒绝其它标点', () => {
        const dc = new CharacterDeconstructor();
        const fn = (dc as any).isPlausibleName.bind(dc);
        expect(fn('克莱恩.莫雷蒂')).toBe(true);
        expect(fn('奥黛丽.霍尔')).toBe(true);
        // 其它标点仍拒绝
        expect(fn('想走？')).toBe(false);
        expect(fn('什么?')).toBe(false);
        expect(fn('不对。')).toBe(false);
        // 纯中文名仍限 2–4 字
        expect(fn('纪宁')).toBe(true);
        expect(fn('高冠侍者')).toBe(true);
        expect(fn('一段很长的中文句子')).toBe(false);
    });

    it('mineFrequentStrings 能把「克莱恩.莫雷蒂」挖成候选', () => {
        const sample = '克莱恩.莫雷蒂走了。'.repeat(60);
        const mined = mineFrequentStrings(sample, { maxCandidates: 200, keepSlices: true });
        const words = mined.map(m => m.word);
        expect(words).toContain('克莱恩.莫雷蒂');
    });

    it('discoverMissingCharactersFromFullText 能找到带分隔符的西式名（有得分通道）', () => {
        const dc = new CharacterDeconstructor();
        const text = '克莱恩.莫雷蒂走了。克莱恩.莫雷蒂说道。'.repeat(30);
        const found = dc.discoverMissingCharactersFromFullText(text, [], 100);
        expect(found.map(c => c.name)).toContain('克莱恩.莫雷蒂');
    });

    it('源码：discovery 评分对含分隔符候选单独给分（说话/动作动词邻接）', () => {
        expect(deconSrc).toContain('AR77 缺陷 348');
        expect(deconSrc).toContain("if (!/[.·．•]/.test(w)) continue;");
        expect(miningSrc).toContain('AR77 缺陷 348');
        expect(miningSrc).toContain('const sepIdx = buf.search(/[.·．•]/);');
    });
});

describe('AR77-346 补：链式安全闸对「无共现证据」的链式对不否决（保留原归并）', () => {
    it('源码：verifyChainedAliasPairs 区分 pairsWithEvidence / pairsWithoutEvidence，无证据对加入 confirmed', () => {
        expect(enhSrc).toContain('const pairsWithEvidence = pairs.filter(');
        expect(enhSrc).toContain('const pairsWithoutEvidence = pairs.filter(');
        expect(enhSrc).toContain('for (const p of pairsWithoutEvidence)');
        expect(enhSrc).toContain('无同句共现证据，保留链式归并');
    });

    it('行为：无共现句的链式对不被 LLM 抽样否决（confirmed 含该 key，不触发 LLM 调用）', async () => {
        // 小明/小明王 之间没有任何同句共现 → 链式对「小明王↔小红」不该被 LLM 判 false 后 drop
        let llmCalls = 0;
        const enhancer = new LLMEnhancer({
            callAI: async () => {
                llmCalls += 1;
                return { content: JSON.stringify([]) } as never;
            },
        } as never);
        // 构造链式：小明 → 小红（有共现句）、小红 → 小明王（无共现句，只有小红单独句子）
        const text = '小明和小红一起走了。\n小明看着小红。\n小红点头。\n';
        const confirmed = await enhancer.verifyChainedAliasPairs(
            ['小明', '小明王', '小红'],
            [{ name: '小明王', root: '小红' }],
            text,
        );
        // 无共现证据 → 保留（确认）
        expect(confirmed.has('小明王|小红')).toBe(true);
        expect(llmCalls).toBe(0);
    });
});
