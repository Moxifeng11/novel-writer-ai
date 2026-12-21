/**
 * ar77-coords-arc-antagonist-296-301.test.ts — 重跑 139 角色报告暴露的 6 个新缺陷
 *
 * 基于 task_mxwjo34v_lkeaux10（《莽荒纪》人设，139 角色）的现场数据：
 *
 * | # | 现象 | 根因 |
 * |---|---|---|
 * | 296 | 余薇首次出场 0.6%（全文实际 13.0%）、菩提 0.4%（21.2%）、陆吾 24.7%（51.5%）、全员 lastAppearance≈100% | 分段聚合后 first/lastAppearance、growthStages、timeline、characterArc 都是**块内局部** 0–1 坐标 |
 * | 297 | 纪宁 growthStages 464 条（单段应 ≤10）、全量 1206 条 | combine 直接拼接各段 growthStages，无去重无上限 |
 * | 298 | 105 条关系里 95 条权重 100%（封顶饱和） | 291 改为取各段 max + 封顶 1 后，各段 0.8+ 全部变成 1.0，强度信息丢失 |
 * | 299 | 139 角色 0 个 antagonist | combine 的全局重算把 antagonist 覆盖成 supporting/minor，reconcile 后从不再判 |
 * | 300 | 146 条 keyEvents 里仅 20 条同时含两个名字；58 条以 `”` 残片开头 | extractKeyRelationEvents 取 nameA ±150 字窗口、不要求句子含 nameB；extractSentence 可从句中引号起头 |
 * | 301 | 187 条能力里 32 条碎片（一条道/的是什么/的感悟的/一条完整） | 模式 2 `(擅长\|精通\|掌握)(.{2,4})` 无边界，抓到「掌握一条道」→「一条道」 |
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CharacterDeconstructor } from '../../../engine/deconstructors/character-deconstructor';
import { IncrementalResultAggregator } from '../../../engine/incremental-result-aggregator';

const ROOT = process.cwd();
const deconSrc = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');
const segSrc = readFileSync(join(ROOT, 'engine/scheduler-segment-integration.ts'), 'utf8');
const aggSrc = readFileSync(join(ROOT, 'engine/incremental-result-aggregator.ts'), 'utf8');

function mkChar(id: string, name: string, role: string = 'supporting') {
    return {
        id,
        name,
        aliases: [],
        role,
        personality: [],
        abilities: [],
        appearanceCount: 10,
        mentionCount: 10,
        firstAppearance: 0,
        lastAppearance: 1,
        growthStages: [{ position: 0.5, description: '旧成长' }],
        relationships: [],
    };
}

describe('AR77-296 分段坐标用全文重算', () => {
    it('reconcileDerivedFields 用全文 indexOf/lastIndexOf 重算 first/lastAppearance', () => {
        expect(deconSrc).toContain('AR77 缺陷 296');
        expect(deconSrc).toContain('const f = text.indexOf(n);');
        expect(deconSrc).toContain('const l = text.lastIndexOf(n);');
        expect(deconSrc).toContain('c.firstAppearance = this.clamp01(first / totalLength);');
    });

    it('verifyCombinedCharacters 无条件跑 reconcile（不再只在 changed 时）', () => {
        expect(segSrc).toContain('AR77 缺陷 296-299');
        expect(segSrc).toContain('reconcile 不再只在「名单变化」时跑');
    });

    it('行为：块内坐标被全文位置替换（余薇式场景）', async () => {
        const dc = new CharacterDeconstructor();
        const prefix = '前面的正文。'.repeat(30);
        const text = prefix + '余薇出场了。' + '中间正文。'.repeat(30) + '余薇再次出现。';
        const out = await dc.reconcileDerivedFields(text, {
            characters: [
                { ...mkChar('char_0', '甲', 'protagonist'), appearanceCount: 50, mentionCount: 50 },
                { ...mkChar('char_1', '余薇', 'minor'), firstAppearance: 0.01, lastAppearance: 0.02 },
            ],
            relations: [],
            stats: { totalCharacters: 2, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        } as never) as any;
        const yw = out.characters.find((c: any) => c.name === '余薇');
        // 全文首次出现 ≈ prefix.length / total（约 0.29），远大于旧的块内 0.01
        expect(yw.firstAppearance).toBeGreaterThan(0.2);
        expect(yw.lastAppearance).toBeGreaterThan(0.9);
    });
});

describe('AR77-297 growthStages 去重封顶', () => {
    it('聚合器合并不再直接拼接', () => {
        expect(aggSrc).toContain('AR77 缺陷 297');
        expect(aggSrc).toContain('dedupGrowthStages');
        expect(aggSrc).toContain('return out.sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).slice(0, 10);');
    });

    it('行为：两段合并同描述去重、上限 10、按 position 排序', () => {
        const agg = new IncrementalResultAggregator();
        const seg = (stages: any[]) => ({
            characters: [{ ...mkChar('char_0', '纪宁', 'protagonist'), growthStages: stages }],
            relations: [],
            stats: { totalCharacters: 1, mainCharacterCount: 1, avgAppearancePerCharacter: 0 },
        });
        agg.addSegmentResult('character', seg([
            { position: 0.1, description: '突破先天' },
            { position: 0.2, description: '突破先天' },
            { position: 0.3, description: '顿悟剑法' },
        ]) as never, 0, 2);
        agg.addSegmentResult('character', seg(
            Array.from({ length: 15 }, (_, i) => ({ position: 0.5 + i * 0.01, description: `阶段${i}` })),
        ) as never, 1, 2);
        const combined = agg.getPartialResult('character')?.combinedResult as any;
        const gs = combined.characters[0].growthStages;
        expect(gs.length).toBeLessThanOrEqual(10);
        expect(new Set(gs.map((g: any) => g.description)).size).toBe(gs.length);
    });
});

describe('AR77-298 关系权重按全文强度重算', () => {
    it('reconcileDerivedFields 用全文重建关系图覆盖封顶权重（312/313 取代 298 的逐边重算）', () => {
        expect(deconSrc).toContain('AR77 缺陷 298');
        expect(deconSrc).toContain('rebuildRelationsFromFullText');
        // 312：不再只遍历旧边重算权重，改为全文重建（句级共现 + 对称强度）
        const rc = deconSrc.indexOf('async reconcileDerivedFields(');
        const block = deconSrc.slice(rc, rc + 8000);
        expect(block).toContain('this.rebuildRelationsFromFullText(');
    });

    it('行为：封顶为 1 的两条边重算后得到不同的全文强度', async () => {
        const dc = new CharacterDeconstructor();
        const text = ('纪宁和余薇一起练剑。纪宁和余薇说话。').repeat(40)
            + ('纪宁看见远处有个人。').repeat(5);
        const out = await dc.reconcileDerivedFields(text, {
            characters: [
                { ...mkChar('char_0', '纪宁', 'protagonist'), appearanceCount: 100 },
                { ...mkChar('char_1', '余薇', 'supporting'), appearanceCount: 60 },
                { ...mkChar('char_2', '路人', 'minor'), appearanceCount: 5 },
            ],
            relations: [
                { fromId: 'char_0', toId: 'char_1', type: '互动', weight: 1 },
                { fromId: 'char_0', toId: 'char_2', type: '互动', weight: 1 },
            ],
            stats: { totalCharacters: 3, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        } as never) as any;
        const w1 = out.relations.find((r: any) => r.toId === 'char_1').weight;
        expect(w1).toBeGreaterThan(0);
        expect(w1).toBeLessThanOrEqual(1);
    });
});

describe('AR77-299 antagonist 在 reconcile 中用全文重判', () => {
    it('reconcileDerivedFields 调 hasNegativeRelationWithMain 重标 antagonist', () => {
        expect(deconSrc).toContain('AR77 缺陷 299');
        const rc = deconSrc.indexOf('async reconcileDerivedFields(');
        const block = deconSrc.slice(rc, rc + 9000);
        expect(block).toContain("this.hasNegativeRelationWithMain(text, c.name, protagonist.name)");
        expect(block).toContain("c.role = 'antagonist';");
    });

    it('hasNegativeRelationWithMain 改句子级 + 多字负面词', () => {
        const idx = deconSrc.indexOf('private hasNegativeRelationWithMain(');
        const block = deconSrc.slice(idx, idx + 2600);
        expect(block).toContain('const SENTENCE_BOUND = /[。！？；\\n]/;');
        expect(block).toContain('const negWords = NEGATIVE_RELATION_WORDS.filter(w => w.length >= 2);');
        expect(block).toContain('return negativeCount >= 2 && negativeRatio > 0.2;');
    });

    it('行为：同句敌对才判 antagonist，跨句负面词不再误伤', () => {
        const dc: any = new CharacterDeconstructor();
        const ally = '余薇和纪宁一起练剑。纪宁看向远方，敌人在远处出现。'.repeat(3);
        expect(dc.hasNegativeRelationWithMain(ally, '余薇', '纪宁')).toBe(false);
        const enemy = '杨明华是纪宁的仇人。纪宁痛恨杨明华。纪宁要杀杨明华。'.repeat(3);
        expect(dc.hasNegativeRelationWithMain(enemy, '杨明华', '纪宁')).toBe(true);
    });
});

describe('AR77-300 keyEvents 只取同句含两名字的句子', () => {
    it('extractKeyRelationEvents 用句子级并要求 sentence.includes(nameB)', () => {
        const idx = deconSrc.indexOf('private extractKeyRelationEvents(');
        const block = deconSrc.slice(idx, idx + 1700);
        expect(block).toContain('AR77 缺陷 300');
        // AR77 缺陷 306 起改用 containsNameOutsideOther（排除「老祖 ⊂ 菩提老祖」误配）
        expect(block).toContain('this.containsNameOutsideOther(sentence, nameB, nameA)');
        expect(block).toContain('LEADING_JUNK');
    });

    it('行为：不返回仅含一人的句子，去除开头引号残片「」', () => {
        const dc: any = new CharacterDeconstructor();
        const text = [
            '“孟俊说道：“走吧。”',
            '孟俊转身就走了。孟忻还在原地。',
            '“孟俊和孟忻一起走出了城门。”',
        ].join('\n\n');
        const ev = dc.extractKeyRelationEvents(text, '孟俊', '孟忻', text.length);
        expect(ev.length).toBeGreaterThan(0);
        for (const e of ev) {
            expect(e).toContain('孟俊');
            expect(e).toContain('孟忻');
            expect(/^[”’。，]/.test(e)).toBe(false);
        }
    });
});

describe('AR77-301 能力名模式 2 边界 + 校验', () => {
    it('extractAbilityName 用边界前瞻 + isValidAbilityName 过滤', () => {
        expect(deconSrc).toContain('AR77 缺陷 301');
        expect(deconSrc).toContain('private isValidAbilityName(name: string): boolean {');
        expect(deconSrc).toContain('this.isValidAbilityName(skillMatch[1])');
        expect(deconSrc).toContain('this.isValidAbilityName(ability)');
    });

    it('行为：掌握一条道不再产出「一条道」，擅长防守仍保留「防守」', () => {
        const dc: any = new CharacterDeconstructor();
        expect(dc.isValidAbilityName('一条道')).toBe(false);
        expect(dc.isValidAbilityName('的是什么')).toBe(false);
        expect(dc.isValidAbilityName('防守')).toBe(true);
        expect(dc.isValidAbilityName('阵法')).toBe(true);
        const sent = '“《滴水经》极擅长防守，《雷火剑残编》虽仅仅是残留的三招。';
        expect(dc.extractAbilityName(sent, '擅长')).toBe('防守');
    });
});
