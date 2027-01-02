/**
 * ar77-process-322-325.test.ts — 三次过程级缺陷 322–325
 *
 * 基于 task_mxxheyyk_fytzw5ib（199 角色）真实结果核对：
 *
 * | # | 现象 | 根因 |
 * |---|---|---|
 * | 322 | 8 人仍带「易怒/温和/开朗/理性」旧统计标签；29 人 characterArc.initialState.personality 仍为旧统计标签 | `refinePersonalitiesWithLLM` 在 LLM 返回空标签/低置信时保留旧统计值；且不更新弧光 |
 * | 323 | 片段 白袍(425)/江仙人(39)/大魔神(258)/黑莲(177)/刑天(168)/应龙(507)/通合(261) 仍被当角色 | `extractCandidateEvidence` 对「落在更长高频词内部」的命中一视同仁：江仙人 39 次里 38 次是巫江仙人；石兄 8 次里 7 次是青石兄 |
 * | 324 | 补发现/别名归并后出现 `石兄`(1 次) | 频次门槛 >=5 在补发现/归并/reconcile 之前执行；reconcile 全文重数后不再过滤 |
 * | 325 | 关系 464 条里 407 条互动；纪宁↔余薇/纪一川/木子朔/菩提全被判互动 | 关系上下文纯均匀采样 3 句（不含关系词句）；`buildRelationTypePrompt` 只渲染 2 句；上限 200 漏 264 条非主角边 |
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CharacterDeconstructor } from '../../../engine/deconstructors/character-deconstructor';
import { extractCandidateEvidence } from '../../../shared/character-evidence';
import { buildCharacterVerifyPromptWithEvidence, buildRelationTypePrompt } from '../../../engine/llm-prompts';

const ROOT = process.cwd();
const deconSrc = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');
const segSrc = readFileSync(join(ROOT, 'engine/scheduler-segment-integration.ts'), 'utf8');
const promptSrc = readFileSync(join(ROOT, 'engine/llm-prompts.ts'), 'utf8');

describe('AR77-322 性格复核：LLM 空标签/低置信清空旧统计标签 + 同步弧光', () => {
    it('源码含 trusted 判据与弧光同步', () => {
        expect(deconSrc).toContain('AR77 缺陷 322');
        // 2027-01-02：单点 confidence 阈值改为多信号准入（admitVerdict('personality', ...)）
        expect(deconSrc).toContain("const trusted = labels.length > 0 && admitVerdict('personality', {");
        expect(deconSrc).toContain('initialState: { ...c.characterArc.initialState, personality: merged.slice(0, 5) }');
    });

    it('行为：LLM 判空标签（低置信）→ 清空旧统计标签「易怒/温和」并同步弧光', async () => {
        const dc = new CharacterDeconstructor();
        const result = {
            characters: [
                {
                    id: 'char_0', name: '夏皇', aliases: [], role: 'supporting', appearanceCount: 100, mentionCount: 100,
                    personality: ['易怒', '温和'], abilities: [], growthStages: [], relationships: [],
                    characterArc: {
                        initialState: { personality: ['易怒', '温和'], abilities: [], goals: [] },
                        growthNodes: [], transformationType: 'stable',
                        finalState: { personality: ['易怒'], abilities: [] }, completeness: 0,
                    },
                },
            ],
            relations: [],
            stats: { totalCharacters: 1, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        };
        const enhancer = {
            verifyPersonalityWithLLM: async () => new Map([
                ['夏皇', { personality: [], confidence: 0.1 }],
            ]),
        };
        const out = await dc.refinePersonalitiesWithLLM('夏皇点头。夏皇看着远方。', result as never, enhancer as never) as any;
        expect(out.characters[0].personality).toEqual([]);
        expect(out.characters[0].characterArc.initialState.personality).toEqual([]);
        expect(out.characters[0].characterArc.finalState.personality).toEqual([]);
    });

    it('行为：LLM 未返回该角色 → 保留原值（未送审/漏答不清空）', async () => {
        const dc = new CharacterDeconstructor();
        const result = {
            characters: [
                { id: 'char_0', name: '甲', aliases: [], role: 'minor', appearanceCount: 10, mentionCount: 10, personality: ['易怒'], abilities: [], growthStages: [], relationships: [] },
                { id: 'char_1', name: '乙', aliases: [], role: 'minor', appearanceCount: 10, mentionCount: 10, personality: ['温和'], abilities: [], growthStages: [], relationships: [] },
            ],
            relations: [],
            stats: { totalCharacters: 2, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        };
        const enhancer = {
            verifyPersonalityWithLLM: async () => new Map([
                ['甲', { personality: ['沉稳'], confidence: 0.9 }],
            ]),
        };
        const out = await dc.refinePersonalitiesWithLLM('甲点头。乙点头。', result as never, enhancer as never) as any;
        expect(out.characters.find((c: any) => c.name === '甲').personality).toEqual(['沉稳']);
        expect(out.characters.find((c: any) => c.name === '乙').personality).toEqual(['温和']);
    });
});

describe('AR77-323 人名校验证据剔除「落在更长高频词内」的命中', () => {
    it('行为：江仙人 39 次里 38 次是巫江仙人 → 证据只剩独立出现句', () => {
        const text = '少炎农道：“这天仙，名叫巫江仙人！”'
            + '巫江仙人的法诀。'.repeat(37)
            + '江仙人点头。';
        const ev = extractCandidateEvidence(text, ['江仙人', '巫江仙人'], { maxSnippets: 3, maxSnippetChars: 120 });
        const jx = ev.find(e => e.name === '江仙人')!;
        expect(jx.totalOccurrences).toBe(39);
        expect(jx.independentOccurrences).toBe(1);
        expect(jx.embeddedIn?.some(r => r.name === '巫江仙人')).toBe(true);
        for (const s of jx.snippets) {
            // 证据里不应再出现「巫江仙人」里被吞掉的命中
            expect(s.includes('江仙人点头')).toBe(true);
        }
    });

    it('行为：无吞并词的普通角色不产生 independentOccurrences/embeddedIn', () => {
        const text = '纪宁点头。纪宁笑道。纪宁看着远方。';
        const [ev] = extractCandidateEvidence(text, ['纪宁']);
        expect(ev.totalOccurrences).toBe(3);
        expect(ev.independentOccurrences).toBeUndefined();
        expect(ev.embeddedIn).toBeUndefined();
    });

    it('prompt 渲染「仅独立出现 N 次、其余嵌在更长词里」提示与碎片判据', () => {
        const { userPrompt, systemPrompt } = buildCharacterVerifyPromptWithEvidence([
            {
                name: '江仙人', snippets: ['江仙人点头。'], totalOccurrences: 39,
                independentOccurrences: 1,
                embeddedIn: [{ name: '巫江仙人', occurrences: 38 }],
            },
        ]);
        expect(userPrompt).toContain('仅独立出现 1 次');
        expect(userPrompt).toContain('巫江仙人（38 次）');
        expect(systemPrompt).toContain('更长的固定称呼被切断');
    });
});

describe('AR77-324 最终频次复核后置（reconcile 之后）', () => {
    it('源码在 reconcile 之后按全文重数过滤 <5 并清理关系/声音指纹', () => {
        expect(segSrc).toContain('AR77 缺陷 324');
        expect(segSrc).toContain('MIN_FINAL_MENTIONS = 5');
        expect(segSrc).toContain('最终频次复核（reconcile 后）');
        const rc = segSrc.indexOf('派生字段重算完成');
        const freq = segSrc.indexOf('最终频次复核（reconcile 后）');
        expect(rc).toBeGreaterThan(0);
        expect(freq).toBeGreaterThan(rc);
    });
});

describe('AR77-325 关系复核：关键词优先上下文 + 渲染 3 句 + 上限 500', () => {
    it('源码：collectPairContextsEvenly 含关系词优先与 sentenceRelatesNames', () => {
        expect(deconSrc).toContain('AR77 缺陷 325');
        expect(deconSrc).toContain('private sentenceRelatesNames(');
        // AR77 缺陷 330：布尔首尾采样改为「关系词落在两名之间 + 按紧密度排序 + 不同类型优先」
        expect(deconSrc).toContain('private relationKeywordBetween(');
        expect(deconSrc).toContain('const rankedKw = kwSentences.slice().sort((a, b) => a.gap - b.gap);');
    });

    it('行为：有「妻子」关系词句时优先返回该句（而非纯均匀采样）', () => {
        const dc: any = new CharacterDeconstructor();
        const text = [
            '纪宁看了眼余薇。',
            '纪宁和余薇站在塔楼上。',
            '纪宁坐在最高处，身旁便是妻子余薇。',
            '纪宁吻了余薇。',
            '余薇点头。',
        ].join('');
        const positionsOf = (n: string): number[] => {
            const out: number[] = [];
            let i = 0;
            while ((i = text.indexOf(n, i)) !== -1) { out.push(i); i += n.length; }
            return out;
        };
        const ctx = dc.collectPairContextsEvenly(text, '纪宁', '余薇', positionsOf, 3) as string[];
        expect(ctx.length).toBe(3);
        expect(ctx.some(s => s.includes('妻子余薇'))).toBe(true);
    });

    it('prompt 渲染 3 句上下文（不再 slice(0,2) 丢第 3 句）', () => {
        expect(promptSrc).toContain('.slice(0, 3)');
        const { systemPrompt } = buildRelationTypePrompt([
            { a: '纪宁', b: '余薇', contexts: ['第一句', '第二句', '第三句含妻子余薇'] },
        ]);
        expect(systemPrompt).toContain('第三句含妻子余薇');
    });

    it('关系上限 500（全量覆盖 464 边）', () => {
        expect(deconSrc).toContain('const MAX_LLM_RELATION_PAIRS = 500;');
    });
});


describe('AR77-326 语义别名归并（道号/绰号/尊称）', () => {
    it('源码：llm-enhancer 含 verifySemanticAliasPairs，两条路径都接入', () => {
        const enhSrc = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');
        expect(enhSrc).toContain('AR77 缺陷 326');
        expect(enhSrc).toContain('async verifySemanticAliasPairs(');
        expect(segSrc).toContain('verifySemanticAliasPairs(names, textSample)');
        expect(deconSrc).toContain('verifySemanticAliasPairs(names, text)');
        expect(segSrc).toContain('语义别名判定返回');
    });

    it('行为：verifySemanticAliasPairs 只把「同句+标记词」的候选对送 LLM，且过滤 aliasKind=无', async () => {
        const { LLMEnhancer } = await import('../../../engine/llm-enhancer');
        let sentUser = '';
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => {
                sentUser = user;
                return {
                    content: JSON.stringify([
                        { shortName: '北冥', longName: '纪宁', samePerson: true, confidence: 0.92, reason: '纪宁道号北冥', aliasKind: '道号' },
                        { shortName: '白袍', longName: '纪宁', samePerson: true, confidence: 0.9, reason: '白袍纪宁', aliasKind: '无' },
                        { shortName: '纪一川', longName: '纪宁', samePerson: false, confidence: 0.99, reason: '父子', aliasKind: '无' },
                    ]),
                } as never;
            },
        } as never);
        const text = '纪宁缓缓道：“我之道号，就叫北冥吧。”'
            + '白袍纪宁点头。'
            + '纪一川是纪宁的父亲。'
            + '无关的话。';
        const res = await enhancer.verifySemanticAliasPairs(['纪宁', '北冥', '白袍', '纪一川'], text);
        // 北冥↔纪宁 通过（aliasKind=道号）；白袍↔纪宁 aliasKind=无 → 被过滤
        expect(res.some(r => r.samePerson && r.shortName === '北冥')).toBe(true);
        expect(res.some(r => r.shortName === '白袍')).toBe(false);
        // 父子句不含标记词 → 不应送审
        expect(sentUser).not.toContain('纪一川');
    });
});


describe('AR77-322 补：性格原本为空但弧光带旧标签也要同步清空', () => {
    it('行为：char.personality=[] 且 arc 带旧标签 → 弧光也被清空', async () => {
        const dc = new CharacterDeconstructor();
        const result = {
            characters: [
                {
                    id: 'char_0', name: '北冥', aliases: [], role: 'supporting', appearanceCount: 100, mentionCount: 100,
                    personality: [], abilities: [], growthStages: [], relationships: [],
                    characterArc: {
                        initialState: { personality: ['易怒'], abilities: [], goals: [] },
                        growthNodes: [], transformationType: 'stable',
                        finalState: { personality: ['温和'], abilities: [] }, completeness: 0,
                    },
                },
            ],
            relations: [],
            stats: { totalCharacters: 1, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        };
        const enhancer = {
            verifyPersonalityWithLLM: async () => new Map([
                ['北冥', { personality: [], confidence: 0.2 }],
            ]),
        };
        const out = await dc.refinePersonalitiesWithLLM('北冥点头。', result as never, enhancer as never) as any;
        expect(out.characters[0].characterArc.initialState.personality).toEqual([]);
        expect(out.characters[0].characterArc.finalState.personality).toEqual([]);
    });
});

describe('AR77-326 补：标记词必须紧邻两个名字（防引语称呼列表误并）', () => {
    it('源码含 nearAliasMarker 且扫描调用它', () => {
        const enhSrc = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');
        expect(enhSrc).toContain('private nearAliasMarker(');
        expect(enhSrc).toContain('this.nearAliasMarker(sent, found[x], found[y], MARKERS)');
    });

    it('行为：引语里并列称呼列表不成为候选对（三寿道人 vs 黄毛大熊）', async () => {
        const { LLMEnhancer } = await import('../../../engine/llm-enhancer');
        let sentUser = '';
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => { sentUser = user; return { content: '[]' } as never; },
        } as never);
        const text = '“黄毛大熊目光飘渺，回忆起过去，“他和盘古、女娲等认识，也指点过大鹏鸟一些晚辈，更曾经建立门派，大量的神魔在其门下听他讲道……所以主人的称呼，也多的很，有三寿道人、摘星道人、独臂神主、右手真神……”';
        await enhancer.verifySemanticAliasPairs(['黄毛大熊', '三寿道人'], text);
        expect(sentUser).not.toContain('三寿道人');
    });

    it('行为：紧邻关系词句仍保留（纪宁 道号 北冥）', async () => {
        const { LLMEnhancer } = await import('../../../engine/llm-enhancer');
        let sentUser = '';
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => { sentUser = user; return { content: '[]' } as never; },
        } as never);
        const text = '纪宁缓缓道：“我之道号，就叫北冥吧。”';
        await enhancer.verifySemanticAliasPairs(['纪宁', '北冥'], text);
        expect(sentUser).toContain('北冥');
        expect(sentUser).toContain('道号');
    });
});
