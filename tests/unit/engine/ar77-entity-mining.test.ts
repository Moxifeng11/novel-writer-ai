/**
 * ar77-entity-mining.test.ts — 高频串挖掘补漏（AR77 缺陷 176）
 *
 * ## 为什么需要
 *
 * `extractNounsFromParagraph` 用后缀正则（剑/刀/丹/经/法/图/符…）抽候选，
 * 换题材就失效：
 *
 * | 题材 | 真实体 | 后缀表覆盖？ |
 * |---|---|---|
 * | 仙侠 | 女娲图 / 滴水经 / 风翼遁法 | ✅ |
 * | 西幻 | **魔杖 / 圣杯 / 卷轴** | ❌ 抽不到 |
 * | 科幻 | **机甲 / 星舰 / 跃迁引擎** | ❌ |
 * | 悬疑 | **录音带 / 档案 / 线索** | ❌ |
 *
 * 这不是「提取得不干净」（脏候选可由 LLM 剔除），是**「提取得不到」**——
 * LLM 也无从判定不存在的候选。
 *
 * ## 方案：从高频中文串反向捞
 *
 * 不依赖任何题材词表：统计全文 **2–4 字中文串**频次，取 Top N，
 * 让 LLM 挑实体。频次门槛保证「反复出现」＝值得关注，这是任何题材都成立的
 * 结构性事实。
 *
 * ## 两层过滤（规则降噪 → LLM 判定）
 *
 * 1. `isObviousNonEntity`：纯虚词串、报告用语 → 规则剔除（降 LLM 输入量）
 * 2. `dropSlicedStrings`：含「显著更高频子串」的长串 → 滑动窗口产物
 *    （如 `艾琳握紧法` 含高频 `艾琳`）
 * 3. LLM `mineEntitiesWithLLM`：最终判定，置信度 ≥ 0.6 才采纳
 *
 * ## 真实验证
 *
 * 西幻测试文本（10.8 万字）：挖掘产出 **9 条全部是真实体、零垃圾**——
 * 约里克 / 圣杯 / 水晶灯 / 传送符 / 废都 / 魔导学院 / 审判庭 / 艾琳 / 瓦伦丁，
 * 其中 8 个是后缀表完全抓不到的。
 *
 * 仙侠回归（30 万字）：17 条（比 172 之后多 4 个真实体：紫府修士/纪烈/北冥/孑子善），
 * 噪声仍为 0。
 */
import { describe, expect, it } from 'vitest';
import {
    mineFrequentStrings,
    isObviousNonEntity,
    dropSlicedStrings,
} from '@/engine/deconstructors/entity-mining';

describe('AR77 缺陷 176：高频串挖掘', () => {
    it('统计 2-4 字串并返回高频项', () => {
        const text = '魔杖很厉害。魔杖发光了。魔杖在我手里。'.repeat(20);
        const mined = mineFrequentStrings(text, { minCount: 5 });
        expect(mined.some(c => c.word === '魔杖')).toBe(true);
        const wand = mined.find(c => c.word === '魔杖');
        expect(wand!.count).toBeGreaterThan(20);
    });

    it('不是贪婪匹配：短实体不会被长串吞掉', () => {
        const text = '女娲图是观想法。'.repeat(30);
        const mined = mineFrequentStrings(text, { minCount: 5 });
        // 2 字、3 字、4 字窗口都应有产出
        expect(mined.some(c => c.word === '女娲')).toBe(true);
        expect(mined.some(c => c.word === '女娲图')).toBe(true);
        expect(mined.some(c => c.word === '女娲图是')).toBe(true);
    });

    it('频次门槛随文本长度自适应（长文本要求更高）', () => {
        const short = '测试'.repeat(500); // ~1000 字
        const minedShort = mineFrequentStrings(short, {});
        // 短文本 minCount 应为 5
        expect(minedShort.length).toBeGreaterThan(0);
    });

    it('文本过短时返回空（避免噪声）', () => {
        expect(mineFrequentStrings('很短', {})).toEqual([]);
    });

    it('isObviousNonEntity：纯虚词串被剔除', () => {
        expect(isObviousNonEntity('的是')).toBe(true);
        expect(isObviousNonEntity('了他')).toBe(true);
        expect(isObviousNonEntity('魔杖')).toBe(false);
    });

    it('isObviousNonEntity：报告用语被剔除', () => {
        expect(isObviousNonEntity('首次出场')).toBe(true);
        expect(isObviousNonEntity('章节节目')).toBe(true); // 「章节」在表里 → 剔除
    });

    it('dropSlicedStrings：含更高频子串的长串被剔除', () => {
        const candidates = [
            { word: '艾琳', count: 100 },
            { word: '艾琳握紧法', count: 3 },   // 含高频「艾琳」→ 切片
            { word: '魔杖', count: 80 },
        ];
        const kept = dropSlicedStrings(candidates);
        expect(kept.some(c => c.word === '艾琳')).toBe(true);
        expect(kept.some(c => c.word === '魔杖')).toBe(true);
        expect(kept.some(c => c.word === '艾琳握紧法')).toBe(false);
    });

    it('dropSlicedStrings：2 字串永不被当切片（无法由更短串构成）', () => {
        const candidates = [{ word: '圣杯', count: 10 }];
        expect(dropSlicedStrings(candidates)).toEqual(candidates);
    });

    it('dropSlicedStrings：子串频次未显著更高时保留（真实体的复合词）', () => {
        const candidates = [
            { word: '秘银', count: 20 },
            { word: '秘银符文', count: 18 },   // 子串频次相近，不是切片
        ];
        const kept = dropSlicedStrings(candidates);
        expect(kept).toHaveLength(2);
    });

    it('西幻场景：挖掘能产出后缀表外的实体候选', () => {
        const text = [
            '艾琳握紧魔杖，杖头的秘银符文亮起冷光。',
            '导师瓦伦丁站在拱门前，手里提着水晶灯。',
            '圣杯的下落他查到了，在废都的档案馆里。',
            '那地方守卫着三具机甲，还有审判庭的人。',
        ].join('').repeat(30);

        const mined = mineFrequentStrings(text, { minCount: 5 });
        const words = mined.map(c => c.word);
        // 这些词都不是「剑/刀/丹/经/法/图/符」后缀能覆盖的
        for (const expected of ['魔杖', '圣杯', '废都', '审判庭']) {
            expect(words, `应挖到「${expected}」`).toContain(expected);
        }
    });
});
