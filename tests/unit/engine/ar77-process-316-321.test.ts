/**
 * ar77-process-316-321.test.ts — 过程级缺陷 316–321
 *
 * 基于 task_mxx854am_b71kysfy（172 角色）真实结果核对：
 *
 * | # | 现象 | 根因 |
 * |---|---|---|
 * | 316 | 纪宁 abilities 含「部落大权 / 治病 / 莲花法术」（实为江三思 / 木晓真人 / 九莲） | `extractOwnedSentence` 只验「同句含名」，未判分句主语/引语说话人 |
 * | 317 | 补发现 40 个角色 abilities/appearance/background 全空（40/40） | `discoverMissingCharactersFromFullText` 只填统计字段，reconcile 不重算这三项 |
 * | 318 | growthNodes 117/643 条不含角色名；growthStages 重复 106、growthNodes 重复 162 | 截断 `substring(0,30)` 切掉名字；同句多关键词命中生成重复条目 |
 * | 319 | 49 人性格同时带「易怒/温和」旧统计标签 + LLM 标签；72 人未送审 | `refinePersonalitiesWithLLM` 把 LLM 标签与旧标签合并；上限 100 |
 * | 320 | 补发现角色排在名单末尾（出场 3058 的北冥在 132 位）；性别复核只送前 120 | reconcile 未重排；`refineGendersWithLLM` 按数组顺序 slice(0,120) |
 * | 321 | 172 人混入万神/魔手/溯风/应龙/叶真人/江仙人 6 个子串假名 | `dropSlicedStrings` 删掉「短名+称谓」完整名只留片段；片段单独送审被 LLM 放行 |
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CharacterDeconstructor } from '../../../engine/deconstructors/character-deconstructor';
import { mineFrequentStrings } from '../../../engine/deconstructors/entity-mining';

const ROOT = process.cwd();
const deconSrc = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');

function mkChar(id: string, name: string, extra: Record<string, unknown> = {}) {
    return {
        id,
        name,
        aliases: [],
        role: 'minor',
        personality: [] as string[],
        abilities: [] as string[],
        appearanceCount: 1,
        mentionCount: 1,
        firstAppearance: 0,
        lastAppearance: 1,
        growthStages: [],
        relationships: [],
        ...extra,
    };
}

describe('AR77-316 能力归属按分句主语/引语说话人', () => {
    it('源码含 isKeywordOwnedByRole 与 buildNameRegex 并在 extractAbilities 中调用', () => {
        expect(deconSrc).toContain('AR77 缺陷 316');
        expect(deconSrc).toContain('private isKeywordOwnedByRole(');
        expect(deconSrc).toContain('this.isKeywordOwnedByRole(sentence, keyword, name, namesRe)');
    });

    it('行为：他人句子里提到纪宁，能力不归纪宁', () => {
        const dc = new CharacterDeconstructor();
        const roster = ['纪宁', '木晓真人', '江三思', '九莲'];
        const text = [
            '木晓真人看纪宁表情，不由感叹：“我并不擅长治病，不过我也去看看。”',
            '江三思摇头，“将来一旦等他掌握部落大权，以他对纪宁的仇恨，恐怕不妙。”',
            '九莲说道，“这三个月我的莲花法术进步颇大，纪宁师弟的确厉害。”',
            '纪宁擅长防守。',
        ].join('\n');
        const abilities = (dc as any).extractAbilities(text, '纪宁', roster) as string[];
        expect(abilities).toContain('防守');
        expect(abilities).not.toContain('治病');
        expect(abilities).not.toContain('部落大权');
        expect(abilities).not.toContain('莲花法术');
        // 说话人自己的句子能力仍归说话人
        const mu = (dc as any).extractAbilities(text, '木晓真人', roster) as string[];
        expect(mu).toContain('治病');
    });

    it('行为：叙述句「擅长攻伐的纪宁」仍归纪宁（clause-after）', () => {
        const dc = new CharacterDeconstructor();
        const text = '对一个本来就是擅长攻伐的纪宁而言，这是前所未有的历练。';
        const abilities = (dc as any).extractAbilities(text, '纪宁', ['纪宁']) as string[];
        expect(abilities).toContain('攻伐');
    });
});

describe('AR77-317 reconcile 用全文补齐 abilities/appearance/background', () => {
    it('源码在 reconcile 中重算三项并传 rosterNames', () => {
        expect(deconSrc).toContain('AR77 缺陷 296/297/317');
        expect(deconSrc).toContain('c.abilities = this.extractAbilities(text, c.name, rosterNames);');
        expect(deconSrc).toContain('c.appearance = this.extractAppearance(text, c.name);');
        expect(deconSrc).toContain('c.background = this.extractBackground(text, c.name);');
    });

    it('行为：空字段的补发现角色在 reconcile 后被补齐', async () => {
        const dc = new CharacterDeconstructor();
        const text = [
            '纪宁擅长防守。纪宁面容清秀。纪宁出身高贵。',
            '纪宁点头。纪宁笑道。纪宁看着远方。',
        ].join('\n');
        const out = await dc.reconcileDerivedFields(text, {
            characters: [
                mkChar('discovered_0', '纪宁', { role: 'protagonist', appearanceCount: 10 }),
            ],
            relations: [],
            stats: { totalCharacters: 1, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        } as never) as any;
        const c = out.characters[0];
        expect(c.abilities).toContain('防守');
        expect(String(c.appearance ?? '')).toContain('面容');
        expect(String(c.background ?? '')).toContain('出身');
    });
});

describe('AR77-318 growth 截断保留角色名 + 同句去重', () => {
    it('源码含 clipSentenceKeepingName 并在 growthNodes/goals/growthStages 处使用', () => {
        expect(deconSrc).toContain('AR77 缺陷 318');
        expect(deconSrc).toContain('private clipSentenceKeepingName(');
        expect(deconSrc).toContain('this.clipSentenceKeepingName(sentence, char.name, 30)');
        expect(deconSrc).toContain('this.clipSentenceKeepingName(sentence, name, 30)');
    });

    it('行为：名字在 30 字之后时，截断后的 event 仍含角色名', () => {
        const dc: any = new CharacterDeconstructor();
        const prefix = '这是一段很长的铺垫文字用来把角色名字推到三十个字之后去吧啦啦啦啦啦';
        const text = `${prefix}纪宁突破了。`;
        const nodes = dc.extractGrowthNodes(text, { name: '纪宁' } as never, text.length) as Array<{ event: string }>;
        expect(nodes.length).toBeGreaterThan(0);
        expect(nodes[0].event).toContain('纪宁');
        expect(nodes[0].event.length).toBeLessThanOrEqual(33);
    });

    it('行为：同一句命中多个成长关键词只保留一条 growthNodes 与 growthStages', () => {
        const dc: any = new CharacterDeconstructor();
        const text = '纪宁突破并晋升了。';
        const nodes = dc.extractGrowthNodes(text, { name: '纪宁' } as never, text.length) as Array<{ event: string }>;
        expect(nodes.length).toBe(1);
        const stages = dc.extractGrowthStages(text, '纪宁', text.length) as Array<{ description: string }>;
        expect(stages.length).toBe(1);
    });
});

describe('AR77-319 性格复核替换旧统计标签 + 全量送审', () => {
    it('源码中 personality 不再与旧标签合并、上限 300', () => {
        expect(deconSrc).toContain('AR77 缺陷 319');
        expect(deconSrc).toContain('const MAX_PERSONALITY_REVIEW = 300;');
        // AR77 缺陷 322：LLM 有结论但空标签/低置信 → 清空旧统计标签（merged = []）
        expect(deconSrc).toContain('const merged = trusted ? Array.from(new Set(labels)).slice(0, 4) : [];');
    });

    it('行为：LLM 标签替换「易怒/温和」旧统计标签', async () => {
        const dc = new CharacterDeconstructor();
        const result = {
            characters: [
                mkChar('char_0', '纪宁', { personality: ['易怒', '温和'], appearanceCount: 100 }),
            ],
            relations: [],
            stats: { totalCharacters: 1, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        };
        const enhancer = {
            verifyPersonalityWithLLM: async () => new Map([
                ['纪宁', { personality: ['沉稳', '重情义'], confidence: 0.9 }],
            ]),
        };
        const out = await dc.refinePersonalitiesWithLLM('纪宁点头。纪宁笑道。', result as never, enhancer as never) as any;
        expect(out.characters[0].personality).toEqual(['沉稳', '重情义']);
        expect(out.characters[0].personality).not.toContain('易怒');
    });
});

describe('AR77-320 复核按出场次数排序 + reconcile 名单重排', () => {
    it('源码 reconcile 末尾按 appearanceCount 降序排序', () => {
        expect(deconSrc).toContain('AR77 缺陷 320');
        expect(deconSrc).toContain('characters.sort((a, b) => Number(b.appearanceCount ?? 0) - Number(a.appearanceCount ?? 0));');
    });

    it('行为：reconcile 后高出场角色排在前面', async () => {
        const dc = new CharacterDeconstructor();
        const text = '纪宁点头。'.repeat(20) + '路人甲点头。';
        const out = await dc.reconcileDerivedFields(text, {
            characters: [
                mkChar('char_0', '路人甲', { appearanceCount: 1 }),
                mkChar('char_1', '纪宁', { appearanceCount: 20 }),
            ],
            relations: [],
            stats: { totalCharacters: 2, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        } as never) as any;
        expect(out.characters[0].name).toBe('纪宁');
    });

    it('行为：性别复核按出场次数降序送审（高出场排第一）', async () => {
        const dc = new CharacterDeconstructor();
        const result = {
            characters: [
                mkChar('char_0', '路人甲', { appearanceCount: 1 }),
                mkChar('char_1', '纪宁', { appearanceCount: 100 }),
            ],
            relations: [],
            stats: { totalCharacters: 2, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        };
        let sentFirst = '';
        const enhancer = {
            verifyGendersWithLLM: async (items: Array<{ name: string }>) => {
                sentFirst = items[0]?.name ?? '';
                return new Map();
            },
        };
        await dc.refineGendersWithLLM('纪宁点头。路人甲点头。', result as never, enhancer as never);
        expect(sentFirst).toBe('纪宁');
    });
});

describe('AR77-321 补发现保留完整名 + 主导扩展提升', () => {
    it('mineFrequentStrings 支持 keepSlices 保留切片候选', () => {
        const text = '北冥独自走了。'.repeat(40) + '北冥道君点头。'.repeat(20);
        const without = mineFrequentStrings(text, { minCount: 5 });
        const withSlices = mineFrequentStrings(text, { minCount: 5, keepSlices: true });
        // 旧行为：北冥 60 次 vs 北冥道君 20 次，1.5 倍门槛把完整名当切片删掉
        expect(without.some(c => c.word === '北冥道君')).toBe(false);
        expect(withSlices.some(c => c.word === '北冥道君')).toBe(true);
    });

    it('行为：完整名「北冥道君」进入补发现候选（不再只剩片段「北冥」）', () => {
        const dc = new CharacterDeconstructor();
        const text = '北冥独自走了。'.repeat(40)
            + '北冥道君点头。'.repeat(20)
            + '北冥道君说道：“走吧。”'.repeat(10);
        const found = dc.discoverMissingCharactersFromFullText(text, [mkChar('char_0', '纪宁') as never], 100);
        const names = found.map(c => c.name);
        expect(names).toContain('北冥道君');
    });

    it('源码保留 keepSlices 并含两轮主导扩展提升', () => {
        expect(deconSrc).toContain('AR77 缺陷 321');
        expect(deconSrc).toContain('keepSlices: true');
        expect(deconSrc).toContain('for (let round = 0; round < 2; round += 1)');
    });
});
