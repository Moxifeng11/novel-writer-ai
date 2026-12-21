/**
 * ar77-process-302-308.test.ts — 「过程级」缺陷 302–309（分段统计链 / 性别 / 遗漏角色 / 性格 / 包含污染 / 泛称放行 / 零匹配角色 / 性别回落）
 *
 * 基于 task_mxwne735_h8xt9ey2（148 角色）与全文重算对照：
 *
 * | # | 现场数据 | 根因 |
 * |---|---|---|
 * | 302 | 纪宁报告 26160 次 vs 全文 43929；菩提 155 vs 1236；纪一川 120 vs 755；罗睺 42 vs 139；dialogueCount/perspectiveCount/keyEventCount 同样少计 | 分段每段独立 `extractNameCandidates` + `countCharacterMentions`：名字没进该段候选池则该段不计数；reconcile 只重算 first/lastAppearance |
 * | 303 | 性别 116 male / 3 female / 25 unknown：尉迟雪 male、苏尤姬/九莲 unknown、吕祖 female | detectGender 取 ±50 字窗口数「他/她/称谓」——窗口里的「他」常指别人 |
 * | 304 | 纪宁/九莲/菩提/少炎农等无姓氏字角色在部分段不进候选池；女娲/九尘/三清/后羿/刑天/应龙 完全消失 | SURNAMES 静态 116 姓 + Worker 无 LLM 时 appendMinedNameCandidates 直接 return |
 * | 305 | 148 角色只有 59 个有性格标签，且几乎全是「易怒/温和」 | 统计版只靠 5 条 behaviorTraits 单字命中（怒/微笑…），无 LLM 归纳 |
 * | 306 | `老祖` 与 `菩提` 各占一条；关系历史 老祖↔菩提 出现「认识→师徒」「朋友→暧昧」 | 短名是长名子串时仍当独立角色；关系历史/keyEvent 的 `sentence.includes(name)` 把「菩提老祖」当成「老祖」的出现 |
 * | 307 | 发现候选里 师姐/教主/母亲/族长/神王/师尊/城主/府主 等泛称被放行 | 只按 confidence 判定，未检查 source==='llm'——LLM 未答/批失败时保留原始统计置信度 1.0 |
 * | 308 | `万月尊主` 0 次出场却在名单/弧光里 | 更短并列名 `波万月` 在正则交替中先匹配走字符，长名全文 0 匹配；reconcile 没剔除 0 次角色 |
 * | 309 | 158 角色重跑后 31 个 unknown（尉迟雪/菩提/纪一川 统计已判 female/male 却被改回 unknown） | `refineGendersWithLLM` 无条件用 LLM 判定覆盖统计值，LLM 看 3 句证据常给 unknown |
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CharacterDeconstructor } from '../../../engine/deconstructors/character-deconstructor';
import { readFileSync as rf } from 'node:fs';

const ROOT = process.cwd();
const deconSrc = rf(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');
const segSrc = rf(join(ROOT, 'engine/scheduler-segment-integration.ts'), 'utf8');
const enhSrc = rf(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');
const promptSrc = rf(join(ROOT, 'engine/llm-prompts.ts'), 'utf8');

function mkChar(id: string, name: string, extra: Record<string, unknown> = {}) {
    return {
        id,
        name,
        aliases: [],
        role: 'minor',
        gender: 'unknown' as 'male' | 'female' | 'unknown',
        personality: [] as string[],
        abilities: [] as string[],
        appearanceCount: 0,
        mentionCount: 0,
        firstAppearance: 0,
        lastAppearance: 1,
        growthStages: [],
        relationships: [],
        ...extra,
    };
}

describe('AR77-302 全文重数角色计数', () => {
    it('reconcileDerivedFields 调用 recountCharacterCountsFromFullText', () => {
        expect(deconSrc).toContain('AR77 缺陷 302');
        expect(deconSrc).toContain('recountCharacterCountsFromFullText(text: string, characters: Character[])');
        expect(deconSrc).toContain('this.recountCharacterCountsFromFullText(text, characters);');
    });

    it('行为：多段重复的名字按全文精确计数，不再受分段候选池影响', async () => {
        const dc = new CharacterDeconstructor();
        const text = [
            '纪宁看着远方。',
            '菩提道：“纪宁来了。”',
            '纪宁笑道：“我来了。”',
            '菩提摇头。',
            '纪宁决定离开。',
        ].join('\n');
        // 模拟分段聚合给的严重少计（旧的块内计数）
        const out = await dc.reconcileDerivedFields(text, {
            characters: [
                mkChar('char_0', '纪宁', { appearanceCount: 1, mentionCount: 1 }),
                mkChar('char_1', '菩提', { appearanceCount: 1, mentionCount: 1 }),
            ],
            relations: [],
            stats: { totalCharacters: 2, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        } as never) as any;
        const jn = out.characters.find((c: any) => c.name === '纪宁');
        const pt = out.characters.find((c: any) => c.name === '菩提');
        expect(jn.appearanceCount).toBe(4);
        expect(jn.mentionCount).toBe(4);
        expect(jn.dialogueCount).toBe(1); // 纪宁笑道
        expect(pt.appearanceCount).toBe(2);
        expect(pt.dialogueCount).toBe(1); // 菩提道：
        // 剧情关键词（决定）±100 字窗口内 → 纪宁 至少 1 次
        expect(jn.keyEventCount).toBeGreaterThanOrEqual(1);
    });

    it('别名不重复计数：主名 + 别名按最长匹配各算一次', async () => {
        const dc = new CharacterDeconstructor();
        const text = '纪宁点头。白衣纪宁笑道。纪宁摇头。';
        const chars = [mkChar('char_0', '纪宁', { aliases: ['白衣纪宁'] })];
        dc.recountCharacterCountsFromFullText(text, chars as never);
        expect(chars[0].appearanceCount).toBe(3);
    });
});

describe('AR77-303 性别句内归属 + 形态/称谓', () => {
    it('源码含句子级代词归属与形态词尾', () => {
        expect(deconSrc).toContain('AR77 缺陷 303');
        expect(deconSrc).toContain('recomputeGendersFromFullText');
        expect(deconSrc).toContain('FEMALE_NAME_SUFFIX');
        expect(deconSrc).toContain('PRONOUN_EXCLUDE_NEXT');
    });

    it('行为：尉迟雪式「她」句判 female，排除「其他/他们」', async () => {
        const dc = new CharacterDeconstructor();
        const text = [
            '余薇看着吕祖，她点了点头。',
            '余薇笑道：“她来了。”',
            '尉迟雪怒了，她看着儿子。'.repeat(3),
            '尉迟雪说道：“其他人都走吧。”',
            '尉迟惜月笑了，她很开心。'.repeat(3),
            '尉迟惜月又说：“他们走了。”',
        ].join('\n');
        const chars = [
            mkChar('char_0', '吕祖'),
            mkChar('char_1', '尉迟雪'),
            mkChar('char_2', '尉迟惜月'),
            mkChar('char_3', '纪宁'),
        ];
        // 句首主语是 余薇，吕祖不是句首主语：不应因同句「她」被误判
        dc.recomputeGendersFromFullText(text, chars as never);
        expect(chars.find(c => c.name === '尉迟雪')!.gender).toBe('female');
        expect(chars.find(c => c.name === '尉迟惜月')!.gender).toBe('female');
    });

    it('行为：名字形态词尾直接定性别（郡主/女将 → female；老者/公子 → male）', () => {
        const dc = new CharacterDeconstructor();
        const text = '惜月郡主点头。金甲女将看来。白发老者走来。白衣少年抬头。';
        const chars = [
            mkChar('char_0', '惜月郡主'),
            mkChar('char_1', '金甲女将'),
            mkChar('char_2', '白发老者'),
            mkChar('char_3', '白衣少年'),
        ];
        dc.recomputeGendersFromFullText(text, chars as never);
        expect(chars[0].gender).toBe('female');
        expect(chars[1].gender).toBe('female');
        expect(chars[2].gender).toBe('male');
        expect(chars[3].gender).toBe('male');
    });
});

describe('AR77-304 全文补发现遗漏角色（无姓氏表）', () => {
    it('源码含 discoverMissingCharactersFromFullText 并在合并后被调用', () => {
        expect(deconSrc).toContain('AR77 缺陷 304');
        expect(deconSrc).toContain('discoverMissingCharactersFromFullText(');
        expect(segSrc).toContain('discoverMissingCharactersFromFullText');
        expect(segSrc).toContain('全文补发现角色');
    });

    it('行为：无姓氏字名字经言语邻接 + 高频进入候选；已存在名字不重复', () => {
        const dc = new CharacterDeconstructor();
        const line = '九莲笑道：“走吧。”九莲看着远方。';
        const text = line.repeat(12) + '纪宁点头。'.repeat(12);
        const existing = [mkChar('char_0', '纪宁')];
        const found = dc.discoverMissingCharactersFromFullText(text, existing as never, 50);
        expect(found.map(c => c.name)).toContain('九莲');
        expect(found.map(c => c.name)).not.toContain('纪宁');
        const jl = found.find(c => c.name === '九莲')!;
        expect(jl.appearanceCount).toBe(24);
        expect(jl.dialogueCount).toBe(12);
    });

    it('发现的角色需要 LLM 复核通过才加入名单（verifyCombinedCharacters 路径）', () => {
        // verifyCombinedCharacters 里 discover 后调用 verifyCharactersWithLLM，
        // 只保留 confidence >= LLM_VERIFY_MIN_CONFIDENCE 的新名字
        expect(segSrc).toContain('acceptedNames');
        expect(segSrc).toContain('verifyCharactersWithLLM(dCandidates, textSample)');
        expect(segSrc).toContain('LLM_VERIFY_MIN_CONFIDENCE');
    });
});

describe('AR77-305 性格标签 LLM 复核', () => {
    it('源码/增强器/prompt 三处就位', () => {
        expect(enhSrc).toContain('verifyPersonalityWithLLM');
        expect(deconSrc).toContain('refinePersonalitiesWithLLM');
        expect(segSrc).toContain('refinePersonalitiesWithLLM');
        expect(promptSrc).toContain('buildCharacterPersonalityPrompt');
        expect(promptSrc).toContain('性格标签');
    });

    it('行为：LLM 返回的标签合并进角色 personality，低置信度不覆盖', async () => {
        const dc = new CharacterDeconstructor();
        const result = {
            characters: [
                mkChar('char_0', '纪宁', { personality: ['易怒'], appearanceCount: 100 }),
                mkChar('char_1', '路人', { personality: [], appearanceCount: 1 }),
            ],
            relations: [],
            stats: { totalCharacters: 2, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        };
        const enhancer = {
            verifyPersonalityWithLLM: async () => new Map([
                ['纪宁', { personality: ['沉稳', '重情义'], confidence: 0.9 }],
                ['路人', { personality: ['开朗'], confidence: 0.2 }],
            ]),
        };
        const out = await dc.refinePersonalitiesWithLLM('纪宁点头。纪宁笑道。', result as never, enhancer as never) as any;
        expect(out.characters[0].personality).toContain('沉稳');
        expect(out.characters[0].personality).toContain('重情义');
        expect(out.characters[1].personality).toEqual([]);
    });
});

describe('AR77-309 LLM unknown 不得覆盖统计已确定性别', () => {
    it('源码对 unknown 早退，只允许 male↔female 改判', () => {
        expect(deconSrc).toContain('AR77 缺陷 309');
        expect(deconSrc).toContain("if (verdict.gender === 'unknown') return c;");
    });

    it('行为：统计 female 的角色被 LLM 判 unknown 不被覆盖；male→female 可改判', async () => {
        const dc = new CharacterDeconstructor();
        const result = {
            characters: [
                mkChar('char_0', '尉迟雪', { gender: 'female' }),
                mkChar('char_1', '某甲', { gender: 'male' }),
            ],
            relations: [],
            stats: { totalCharacters: 2, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        };
        const enhancer = {
            verifyGendersWithLLM: async () => new Map([
                ['尉迟雪', { gender: 'unknown', confidence: 0.9 }],
                ['某甲', { gender: 'female', confidence: 0.8 }],
            ]),
        };
        const out = await dc.refineGendersWithLLM('尉迟雪看着远方。某甲点头。', result as never, enhancer as never) as any;
        expect(out.characters.find((c: any) => c.name === '尉迟雪').gender).toBe('female');
        expect(out.characters.find((c: any) => c.name === '某甲').gender).toBe('female');
    });
});

describe('AR77-307 发现候选必须由 LLM 明确通过', () => {
    it('verifyCombinedCharacters 补发现只接受 source === llm 的结论', () => {
        expect(segSrc).toContain('AR77 缺陷 307');
        expect(segSrc).toContain("v.source === 'llm' && (v.confidence ?? 0) >= LLM_VERIFY_MIN_CONFIDENCE");
        expect(segSrc).toContain('未获 LLM 结论（按未通过处理）');
    });
});

describe('AR77-308 全文零匹配角色剔除', () => {
    it('源码含 zero-drop 逻辑', () => {
        expect(deconSrc).toContain('AR77 缺陷 308');
        expect(deconSrc).toContain('全文零次匹配角色剔除');
    });

    it('行为：recount 后 0 次的名字被移除', async () => {
        const dc = new CharacterDeconstructor();
        const text = '纪宁点头。纪宁笑道。纪宁看着远方。';
        const out = await dc.reconcileDerivedFields(text, {
            characters: [
                mkChar('char_0', '纪宁'),
                mkChar('char_1', '桃夭'),
            ],
            relations: [],
            stats: { totalCharacters: 2, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        } as never) as any;
        expect(out.characters.map((c: any) => c.name)).toEqual(['纪宁']);
    });
});

describe('AR77-307 发现候选必须由 LLM 明确通过', () => {
    it('源码含 dropSubstringDuplicateCharacters（返回 id 重映射）与 containsNameOutsideOther', () => {
        expect(deconSrc).toContain('AR77 缺陷 306');
        expect(deconSrc).toContain('containsNameOutsideOther');
        expect(deconSrc).toContain('removedIdRemap');
    });

    it('行为：短名 95% 落在长名区间内时并入长名，关系端点改挂目标', async () => {
        const dc = new CharacterDeconstructor();
        const text = '黎星宫主点头。黎星宫主说道。黎星宫主走了。黎星宫主笑道。黎星宫主回头。黎星看着。';
        const out = await dc.reconcileDerivedFields(text, {
            characters: [
                mkChar('char_0', '黎星宫主', { appearanceCount: 5 }),
                mkChar('char_1', '黎星', { appearanceCount: 6 }),
                mkChar('char_2', '纪宁', { appearanceCount: 3 }),
            ],
            relations: [
                { fromId: 'char_2', toId: 'char_1', type: '互动', weight: 0.5 },
            ],
            stats: { totalCharacters: 3, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        } as never) as any;
        const names = out.characters.map((c: any) => c.name);
        expect(names).not.toContain('黎星');
        expect(names).toContain('黎星宫主');
        const master = out.characters.find((c: any) => c.name === '黎星宫主');
        expect(master.aliases).toContain('黎星');
        // 关系端点已改挂到主名
        for (const r of out.relations) {
            expect(r.toId).not.toBe('char_1');
            expect(r.fromId).not.toBe('char_1');
        }
    });

    it('行为：独立出现多的短名（老祖 vs 菩提老祖）不并入长名', () => {
        const dc: any = new CharacterDeconstructor();
        const chars = [
            mkChar('char_0', '菩提老祖'),
            mkChar('char_1', '老祖'),
        ];
        // 老祖 10 次里只有 2 次在「菩提老祖」里 → 不应合并
        const text = '菩提老祖说道。菩提老祖点头。' + '老祖笑道。'.repeat(8);
        dc.dropSubstringDuplicateCharacters(text, chars);
        expect(chars.map(c => c.name)).toContain('老祖');
    });

    it('关系历史 / keyEvents 不把「菩提老祖」里的「老祖」算作二人共现', async () => {
        const dc: any = new CharacterDeconstructor();
        const text = '菩提老祖喜欢她。菩提老祖是老祖。';
        const hist = dc.extractRelationHistory(text, '老祖', '菩提', text.length);
        expect(hist.some((h: any) => h.toType === '暧昧' || h.toType === '情侣')).toBe(false);
        const events = dc.extractKeyRelationEvents(text, '老祖', '菩提', text.length);
        expect(events.length).toBe(0);
    });
});
