/**
 * ar77-process-310-315.test.ts — 二次过程级缺陷 310–315
 *
 * 基于 task_mxx1wuro_pe0x5qdc（161 角色）全文核对：
 *
 * | # | 现象 | 根因 |
 * |---|---|---|
 * | 310 | growthStages 745/843、arc 1063/1158 条句子不含角色名；appearance 66 人 / background 101 人混入他人句子 | 窗口（±80~120 字）包含名字 ≠ 抽出的**句子**包含名字——`extractSentence` 只按关键词切句 |
 * | 311 | 纪宁能力出现「用剑 / 逃命 / 传说中 / 两条 / 数个方面 / 水府一切」（实为虞祁 / 小青 / 北冥道君等） | 同 310 的窗口误配 + `isValidAbilityName` 放过数词开头、方位/元话语尾 |
 * | 312 | 161 角色仅 99 条关系、88 人零关系；纪宁↔纪一川同句 146 次却缺失；补发现 38 人全孤立 | reconcile 只重算旧边权重，从不按全文补建缺失边 |
 * | 313 | 纪宁↔余薇权重 0.19（全文同句 508 次）；反向共现率 0.056 vs 0.948（差 17 倍） | 单向分母（totalA）——角色按 mentionCount 排序，A 恒为主角 |
 * | 314 | LLM 关系上下文出现「章节目录 第七卷 第四十一章 余薇和纪宁（本卷终章）」 | 1548 条 `章节目录` 行未被句级扫描排除（analyze/reconcile/verifyCombinedCharacters） |
 * | 315 | 重建后 ~300 边，但 LLM 关系分类硬上限 80 → 纪宁↔纪一川(rank 99)/夏皇(133)/女娲(132) 永不分类 | 上限与全量图规模不匹配，且未优先覆盖主角边 |
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CharacterDeconstructor } from '../../../engine/deconstructors/character-deconstructor';
import { blankChapterTitleLines } from '../../../shared/text-utils';

const ROOT = process.cwd();
const deconSrc = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');
const segSrc = readFileSync(join(ROOT, 'engine/scheduler-segment-integration.ts'), 'utf8');

describe('AR77-310 句子归属：抽出的句子必须含角色名', () => {
    it('源码含 extractOwnedSentence 并替换 5 处窗口判据', () => {
        expect(deconSrc).toContain('AR77 缺陷 310');
        expect(deconSrc).toContain('private extractOwnedSentence(');
        expect(deconSrc).toContain('this.extractOwnedSentence(context, keyword, name)');
        expect(deconSrc).toContain('this.extractOwnedSentence(context, keyword, char.name)');
    });

    it('行为：growthStages 只保留同句含该角色的句子（不再收同窗口别人的句子）', () => {
        const dc: any = new CharacterDeconstructor();
        const text = '纪宁点头。张三突破成功。李四也突破了。';
        const stages = dc.extractGrowthStages(text, '纪宁', text.length);
        const stageList = stages as Array<{ description: string }>;
        for (const s of stageList) expect(s.description).toContain('纪宁');
        expect(stageList.some(s => s.description.includes('张三'))).toBe(false);
    });

    it('行为：extractAbilities 不把别人的能力安在纪宁头上', () => {
        const dc: any = new CharacterDeconstructor();
        const text = '纪宁擅长防守。王小虎擅长用剑。纪宁又说了一句。';
        const abilities = dc.extractAbilities(text, '纪宁');
        expect(abilities).toContain('防守');
        expect(abilities).not.toContain('用剑');
    });

    it('行为：extractBackground 只返回含角色名的句子', () => {
        const dc: any = new CharacterDeconstructor();
        const text = '纪宁点头。王五出身名门。纪宁笑了笑。';
        const bg = dc.extractBackground(text, '纪宁');
        expect(bg === undefined || bg.includes('纪宁')).toBe(true);
        expect(bg === undefined || !bg.includes('王五')).toBe(true);
    });
});

describe('AR77-311 能力名校验：拒绝数词开头与元话语/泛指', () => {
    it('源码增强 isValidAbilityName 判据', () => {
        expect(deconSrc).toContain('AR77 缺陷 311');
        expect(deconSrc).toContain('传说|听说|据说|已经');
        expect(deconSrc).toContain('方面|种类|部分');
    });

    it('行为：噪声词被拒，真实能力名保留', () => {
        const dc: any = new CharacterDeconstructor();
        for (const bad of ['两条', '两条道', '传说中', '数个方面', '水府一切', '哪些']) {
            expect(dc.isValidAbilityName(bad), `应拒绝「${bad}」`).toBe(false);
        }
        for (const ok of ['防守', '阵法', '隐匿气息', '剑术']) {
            expect(dc.isValidAbilityName(ok), `应保留「${ok}」`).toBe(true);
        }
    });
});

describe('AR77-312 全文关系图重建', () => {
    it('源码含 rebuildRelationsFromFullText 并在 reconcile 中调用', () => {
        expect(deconSrc).toContain('AR77 缺陷 312');
        expect(deconSrc).toContain('rebuildRelationsFromFullText(');
        expect(deconSrc).toContain('this.rebuildRelationsFromFullText(');
    });

    it('行为：同句共现 >=2 次的一对在全文重建后成为关系边，并保留旧的具体类型', () => {
        const dc = new CharacterDeconstructor();
        const text = [
            '纪宁和纪一川一起走了。',
            '纪一川看着纪宁笑了。',
            '纪宁和纪一川并肩而行。',
            '余薇独自坐着。',
        ].join('\n');
        const chars: any[] = [
            { id: 'char_0', name: '纪宁', aliases: [], role: 'protagonist' },
            { id: 'char_1', name: '纪一川', aliases: [], role: 'supporting' },
            { id: 'char_2', name: '余薇', aliases: [], role: 'minor' },
        ];
        const rebuilt = dc.rebuildRelationsFromFullText(text, chars, [
            { fromId: 'char_0', toId: 'char_1', type: '父亲', weight: 0.1 },
        ]);
        const edge = rebuilt.find(r => r.fromId === 'char_0' && r.toId === 'char_1');
        expect(edge).toBeDefined();
        expect(edge!.type).toBe('父亲');
        expect(edge!.weight).toBeGreaterThan(0);
        expect(edge!.weight).toBeLessThanOrEqual(1);
        // 余薇与纪宁无同句共现且无旧边 → 不建边
        expect(rebuilt.some(r => (r.fromId === 'char_2' || r.toId === 'char_2'))).toBe(false);
    });
});

describe('AR77-313 关系强度双向对称', () => {
    it('源码 calculateRelationStrength 与 calculateCoOccurrence 均取双向最大', () => {
        expect(deconSrc).toContain('AR77 缺陷 313');
        expect(deconSrc).toContain('const directed = (from: string, to: string)');
        expect(deconSrc).toContain('const cooccurrenceRatio = Math.max(a.coRatio, b.coRatio);');
    });

    it('行为：A 出现 100 次 B 出现 5 次时，两方向强度一致且按 B 侧共现率计算', () => {
        const dc: any = new CharacterDeconstructor();
        const text = '纪宁看着余薇。'.repeat(5) + '纪宁独自走了。'.repeat(95);
        const ab = dc.calculateRelationStrength(text, '纪宁', '余薇', text.length);
        const ba = dc.calculateRelationStrength(text, '余薇', '纪宁', text.length);
        expect(ab).toBeCloseTo(ba, 10);
        // 旧单向公式：从纪宁出发只有 5/100=0.05，权重极低；对称后余薇侧 5/5=1 → 明显更高
        expect(ab).toBeGreaterThan(0.5);
        expect(dc.calculateCoOccurrence(text, '纪宁', '余薇', text.length))
            .toBeCloseTo(dc.calculateCoOccurrence(text, '余薇', '纪宁', text.length), 10);
    });
});

describe('AR77-314 目录行「章节目录 第X章」不得进入正文句级扫描', () => {
    it('blankChapterTitleLines 等长空白化目录行', () => {
        const raw = '章节目录 第七卷 第四十一章 余薇和纪宁（本卷终章）\r\n\r\n纪宁点头。';
        const blanked = blankChapterTitleLines(raw);
        expect(blanked.length).toBe(raw.length);
        expect(blanked.includes('余薇')).toBe(false);
        expect(blanked.includes('纪宁点头')).toBe(true);
        expect(blanked.includes('\r\n')).toBe(true);
    });

    it('analyze/reconcile/verifyCombinedCharacters 入口都调用 blankChapterTitleLines', () => {
        expect(deconSrc).toContain('blankChapterTitleLines');
        expect(segSrc).toContain('blankChapterTitleLines(rawText)');
        // reconcile 里同样处理
        const rc = deconSrc.indexOf('async reconcileDerivedFields(');
        const block = deconSrc.slice(rc, rc + 1200);
        expect(block).toContain('text = blankChapterTitleLines(text);');
    });

    it('行为：目录行里的「纪宁和余薇」不产生关系历史与共现上下文', () => {
        const dc: any = new CharacterDeconstructor();
        const raw = '章节目录 第七卷 第四十一章 余薇和纪宁（本卷终章）\n\n两人各自走开。';
        const text = blankChapterTitleLines(raw);
        const hist = dc.extractRelationHistory(text, '纪宁', '余薇', text.length);
        expect(hist.length).toBe(0);
        const ctx = dc.collectPairContextsEvenly(text, '纪宁', '余薇', (n: string) => {
            const out: number[] = [];
            let i = 0;
            while ((i = text.indexOf(n, i)) !== -1) { out.push(i); i += n.length; }
            return out;
        }, 3);
        expect(ctx.length).toBe(0);
    });
});

describe('AR77-315 LLM 关系分类上限 200 + 主角边优先', () => {
    it('源码上限 200 且排序时主角边优先', () => {
        expect(deconSrc).toContain('AR77 缺陷 315');
        // AR77 缺陷 325：上限 200 → 500（464 条边全量送审）
        expect(deconSrc).toContain('const MAX_LLM_RELATION_PAIRS = 500;');
        expect(deconSrc).toContain('const touchesMain = (r: CharacterRelation): number =>');
    });

    it('行为：主角低权重边仍优先送审（旧 Top-80 纯权重排序会漏掉）', async () => {
        const dc = new CharacterDeconstructor();
        const characters: any[] = [{ id: 'char_0', name: '纪宁', aliases: [], role: 'protagonist', relationships: [] }];
        const relations: Array<{ fromId: string; toId: string; type: string; weight: number }> = [];
        const textParts: string[] = ['纪宁点点头。'];
        for (let i = 1; i <= 90; i += 1) {
            characters.push({ id: `char_${i}`, name: `配角${i}`, aliases: [], role: 'minor', relationships: [] });
            textParts.push(`配角${i}看着配角${i === 90 ? 1 : i + 1}。`);
        }
        for (let i = 1; i < 90; i += 1) {
            relations.push({ fromId: `char_${i}`, toId: `char_${i + 1}`, type: '互动', weight: 0.9 });
        }
        // 主角边权重极低（0.05），按权重排在 90 名之外
        relations.push({ fromId: 'char_0', toId: 'char_89', type: '互动', weight: 0.05 });
        const text = textParts.join('\n');
        let sentPairs: Array<{ a: string; b: string }> = [];
        const enhancer: any = {
            classifyRelationsWithLLM: async (pairs: Array<{ a: string; b: string; contexts: string[] }>) => {
                sentPairs = pairs.map(p => ({ a: p.a, b: p.b }));
                return new Map();
            },
        };
        await dc.refineRelationTypesWithLLM(text, {
            characters,
            relations,
            stats: { totalCharacters: characters.length, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        } as never, enhancer);
        expect(sentPairs.length).toBeGreaterThan(0);
        expect(sentPairs.some(p => p.a === '纪宁' || p.b === '纪宁')).toBe(true);
    });
});
