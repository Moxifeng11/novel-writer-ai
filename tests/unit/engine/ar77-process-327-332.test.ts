/**
 * ar77-process-327-332.test.ts — 五次「过程级」缺陷 327–332
 *
 * 基于 task_mxxsxkvc_vj0vlx77（182 角色）真实结果与全文对照：
 *
 * | # | 现象 | 根因 |
 * |---|---|---|
 * | 327 | rebuildRelationsFromFullText 的 escapeRe 字面量被 310-315 脚本改坏（replacement 里混入下一方法签名），含正则元字符的人名会让 new RegExp 抛错/错配 | 批量文本替换时 `$&` 展开事故（历史遗留，脚本扫描全仓仅此 1 处） |
 * | 328 | 应龙(507) 里 418 次是应龙卫（组织）、刑天(616) 里 448 次是刑天神（另一角色）、翼蛇(610) 里 304 次是翼蛇湖（地名）、孟婆(28) 里 13 次是孟婆汤 | 全文重数按最长匹配统计角色名，扩展复合词不区分「本人称呼 vs 地名/组织/功法/他人」 |
 * | 329 | 语义别名漏 姜君↔姜兄（「直接称呼我姜兄即可。」白衣姜君说道）；证据句被切成半句「“谢前辈。」 | 句界只认 `[。！？；\n]`，引号内句号把对话与归属语/后续叙述拆开 |
 * | 330 | 纪宁↔菩提 师父→互动、纪宁↔夏皇 敌人→互动 | 关系词布尔首尾采样：把「菩提老祖门下大师兄…纪宁」「夏皇的生死兄弟——应龙道祖」当强证据（第三人归属） |
 * | 331 | 谢前辈(22)/谢师傅(11)/谢公子(10) 仍被当角色；谢百微(6) 与北山百微 无对照 | 感谢语被姓氏正则切成候选；证据无「引号内/句首/独立成句」分布；related 只挂前后缀包含 |
 * | 332 | 频次门槛在 reconcile 之后才过滤 <5 角色，networkCentrality / hubCharacters 已按含被删角色的名单算完 | 缺陷 324 的过滤放在 reconcile 返回之后 |
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CharacterDeconstructor } from '../../../engine/deconstructors/character-deconstructor';
import { LLMEnhancer } from '../../../engine/llm-enhancer';
import { extractCandidateEvidence } from '../../../shared/character-evidence';
import { splitSentenceSpans, sentenceSpanAt } from '../../../shared/text-utils';
import { buildCharacterVerifyPromptWithEvidence, buildRelationTypePrompt, buildCompoundWordPrompt } from '../../../engine/llm-prompts';

const ROOT = process.cwd();
const deconSrc = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');
const segSrc = readFileSync(join(ROOT, 'engine/scheduler-segment-integration.ts'), 'utf8');
const enhSrc = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');
const promptSrc = readFileSync(join(ROOT, 'engine/llm-prompts.ts'), 'utf8');
const utilSrc = readFileSync(join(ROOT, 'shared/text-utils.ts'), 'utf8');

function mkChar(id: string, name: string, extra: Record<string, unknown> = {}) {
    return {
        id,
        name,
        aliases: [],
        role: 'minor',
        gender: 'unknown' as const,
        personality: [],
        abilities: [],
        appearanceCount: 0,
        mentionCount: 0,
        firstAppearance: 0,
        lastAppearance: 1,
        growthStages: [],
        relationships: [],
        ...extra,
    };
}

describe('AR77-327 rebuildRelationsFromFullText 的 escapeRe 字面量修复', () => {
    it('源码不再含被污染的 escapeRe 行（replacement 不得混入方法签名）', () => {
        expect(deconSrc).not.toContain("number {')");
        expect(deconSrc).not.toContain('\\    private calculateRelationStrength');
        // 全仓所有 escapeRe 定义都应是标准转义
        const lines = deconSrc.split(/\r?\n/).filter(l => l.includes('const escapeRe = (s: string)'));
        expect(lines.length).toBeGreaterThan(0);
        for (const line of lines) {
            expect(line).toContain("s.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')");
        }
    });

    it('行为：含正则元字符的角色名不抛错、不误匹配', () => {
        const dc = new CharacterDeconstructor();
        const text = '甲(乙看着丙。丙点头。甲(乙和丙一起走了。';
        const chars: any[] = [
            { id: 'char_0', name: '甲(乙', aliases: [], role: 'protagonist' },
            { id: 'char_1', name: '丙', aliases: [], role: 'supporting' },
        ];
        const rebuilt = dc.rebuildRelationsFromFullText(text, chars, []);
        const edge = rebuilt.find(r => r.fromId === 'char_0' && r.toId === 'char_1');
        expect(edge).toBeDefined();
        expect(edge!.weight).toBeGreaterThan(0);
    });
});

describe('AR77-328 复合词吞并：LLM 归类扩展词并排除计数/关系/性别', () => {
    it('源码：decon 含 collectCompoundCandidates / applyCompoundExclusions / refineCompoundWordsWithLLM，enhancer 含 classifyCompoundWordsWithLLM，prompt 含 buildCompoundWordPrompt', () => {
        expect(deconSrc).toContain('AR77 缺陷 328');
        expect(deconSrc).toContain('collectCompoundCandidates(');
        expect(deconSrc).toContain('applyCompoundExclusions(');
        expect(deconSrc).toContain('refineCompoundWordsWithLLM(');
        expect(enhSrc).toContain('async classifyCompoundWordsWithLLM(');
        expect(promptSrc).toContain('export function buildCompoundWordPrompt(');
        // 分段路径在 reconcile 之前调用
        const refineIdx = segSrc.indexOf('refineCompoundWordsWithLLM(');
        const reconcileIdx = segSrc.indexOf('dc.reconcileDerivedFields(');
        expect(refineIdx).toBeGreaterThan(0);
        expect(reconcileIdx).toBeGreaterThan(refineIdx);
    });

    it('行为：collectCompoundCandidates 列出「应龙卫」且排除已知角色名/子串', () => {
        const dc: any = new CharacterDeconstructor();
        const followers = ['来', '的', '都', '很', '在', '又', '也', '便', '已', '却'];
        const text = followers.map(f => `应龙卫${f}来了。`).join('') + '应龙来了。'.repeat(2) + '菩提老祖笑了。'.repeat(6);
        const chars: any[] = [
            mkChar('char_0', '应龙'),
            mkChar('char_1', '菩提'),
            mkChar('char_2', '菩提老祖'),
        ];
        const cands = dc.collectCompoundCandidates(text, chars) as Array<{ character: string; word: string; count: number; total: number; share: number }>;
        const yl = cands.find(c => c.character === '应龙' && c.word === '应龙卫');
        expect(yl).toBeDefined();
        expect(yl!.count).toBe(10);
        expect(yl!.total).toBe(12);
        // 菩提老祖 已是角色名，不应成为 菩提 的扩展候选
        expect(cands.some(c => c.character === '菩提' && c.word === '菩提老祖')).toBe(false);
    });

    it('行为：applyCompoundExclusions 只写入 sameReferent=false 且置信度≥0.6 的词', () => {
        const dc: any = new CharacterDeconstructor();
        const chars: any[] = [mkChar('char_0', '应龙'), mkChar('char_1', '通合')];
        const applied = dc.applyCompoundExclusions(chars, [
            { character: '应龙', word: '应龙卫', sameReferent: false, confidence: 0.95 },
            { character: '通合', word: '通合天仙', sameReferent: true, confidence: 0.95 },
            { character: '应龙', word: '应龙神山', sameReferent: false, confidence: 0.4 },
        ]);
        expect(applied).toBe(1);
        expect(chars[0].compoundExclusions).toEqual(['应龙卫']);
        expect(chars[1].compoundExclusions).toBeUndefined();
    });

    it('行为：recount 跳过排除复合词内部的命中（应龙 12 次 → 2 次）', () => {
        const dc = new CharacterDeconstructor();
        const text = '应龙卫来了。'.repeat(10) + '应龙来了。'.repeat(2);
        const chars: any[] = [mkChar('char_0', '应龙', { compoundExclusions: ['应龙卫'] })];
        dc.recountCharacterCountsFromFullText(text, chars as never);
        expect(chars[0].appearanceCount).toBe(2);
    });

    it('行为：refineCompoundWordsWithLLM 归类后写入排除表并按排除表重数', async () => {
        const dc = new CharacterDeconstructor();
        const followers = ['来', '的', '都', '很', '在', '又', '也', '便', '已', '却'];
        const text = followers.map(f => `应龙卫${f}来了。`).join('') + '应龙来了。'.repeat(2);
        const chars: any[] = [mkChar('char_0', '应龙', { appearanceCount: 12, mentionCount: 12 })];
        const enhancer: any = {
            classifyCompoundWordsWithLLM: async (items: Array<{ word: string }>) => items.map(i => ({
                character: '应龙',
                word: i.word,
                sameReferent: false,
                kind: '组织',
                confidence: 0.95,
                reason: '应龙卫是组织',
            })),
        };
        const applied = await dc.refineCompoundWordsWithLLM(text, chars as never, enhancer);
        expect(applied).toBeGreaterThan(0);
        expect(chars[0].compoundExclusions).toContain('应龙卫');
        dc.recountCharacterCountsFromFullText(text, chars as never);
        // 应龙卫 10 次被排除 → 只剩「应龙来了」2 次
        expect(chars[0].appearanceCount).toBe(2);
    });

    it('prompt 渲染复合词候选（角色/扩展词/占比/证据）', () => {
        const { systemPrompt, userPrompt } = buildCompoundWordPrompt([
            { character: '应龙', word: '应龙卫', count: 418, total: 507, snippets: ['大夏王朝的应龙卫来了。'] },
        ]);
        expect(userPrompt).toContain('应龙卫');
        expect(userPrompt).toContain('418 次');
        expect(userPrompt).toContain('大夏王朝的应龙卫来了。');
        expect(systemPrompt).toContain('sameReferent');
        expect(systemPrompt).toContain('地名');
        expect(systemPrompt).toContain('组织');
    });
});

describe('AR77-329 引号感知句界切分（对话 + 归属语）', () => {
    it('splitSentenceSpans：引号内句号不切断，对话与归属语是一句', () => {
        const spans = splitSentenceSpans('“谢前辈。”纪宁连感激道。下一句。');
        expect(spans.length).toBe(2);
        expect('“谢前辈。”纪宁连感激道。'.slice(spans[0].start, spans[0].end)).toBe('“谢前辈。”纪宁连感激道。');
        expect('“谢前辈。”纪宁连感激道。下一句。'.slice(spans[1].start, spans[1].end)).toBe('下一句。');
    });

    it('splitSentenceSpans：引号内句号后是引号/换行 → 在此结束；未闭合引号退回旧行为', () => {
        const a = '“谢前辈。”\n下一句。';
        const sa = splitSentenceSpans(a);
        expect(a.slice(sa[0].start, sa[0].end)).toBe('“谢前辈。”');
        const b = '“谢前辈。下一句。';
        const sb = splitSentenceSpans(b);
        expect(sb.length).toBe(2);
    });

    it('sentenceSpanAt：返回包含命中偏移的完整句子区间', () => {
        const t = '前缀。“谢前辈。”纪宁道。\n下一句。';
        const idx = t.indexOf('谢前辈');
        const sp = sentenceSpanAt(t, idx);
        expect(sp).not.toBeNull();
        expect(t.slice(sp!.start, sp!.end)).toBe('“谢前辈。”纪宁道。');
    });

    it('证据：对话句取整句（含归属语），不再只剩「“谢前辈。」', () => {
        const text = '“谢前辈。”纪宁连感激道。'.repeat(5);
        const [ev] = extractCandidateEvidence(text, ['谢前辈'], { maxSnippets: 3, maxSnippetChars: 120 });
        expect(ev.snippets.length).toBeGreaterThan(0);
        for (const s of ev.snippets) {
            expect(s).toContain('纪宁连感激道');
        }
    });

    it('语义别名：引号内称呼 + 归属语合并成一句后，姜君↔姜兄 成为候选对', async () => {
        let sentUser = '';
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => { sentUser = user; return { content: '[]' } as never; },
        } as never);
        const text = '“还有你也别称我前辈前辈的，直接称呼我姜兄即可。”白衣姜君说道。';
        await enhancer.verifySemanticAliasPairs(['姜君', '姜兄'], text);
        expect(sentUser).toContain('姜兄');
        expect(sentUser).toContain('姜君');
    });

    it('源码：关系重建 / 性别重判 / 语义别名 都接入 splitSentenceSpans', () => {
        expect(utilSrc).toContain('export function splitSentenceSpans(');
        expect(utilSrc).toContain('export function sentenceSpanAt(');
        // rebuildRelationsFromFullText 与 recomputeGendersFromFullText 使用共享切分
        const rebuildBlock = deconSrc.slice(deconSrc.indexOf('rebuildRelationsFromFullText('), deconSrc.indexOf('private calculateRelationStrength'));
        expect(rebuildBlock).toContain('splitSentenceSpans(text)');
        const genderBlock = deconSrc.slice(deconSrc.indexOf('recomputeGendersFromFullText('), deconSrc.indexOf('private findAliases'));
        expect(genderBlock).toContain('splitSentenceSpans(text)');
        expect(enhSrc).toContain('splitSentenceSpans(text)');
    });

    it('行为：性别重判跳过引号内的他/她（对白里的第三人称不算说话人性别）', () => {
        const dc = new CharacterDeconstructor();
        const text = [
            '余薇道：“他来了。”',
            '余薇道：“她来了。”',
            '余薇道：“他走了。”',
            '余薇道：“她走了。”',
        ].join('\n');
        const chars: any[] = [mkChar('char_0', '余薇')];
        dc.recomputeGendersFromFullText(text, chars as never);
        // 引号内「他/她」不归属余薇 → 无有效代词票 → unknown（而非 male/female 摇摆）
        expect(chars[0].gender).toBe('unknown');
    });
});

describe('AR77-330 关系上下文：关系词必须在两名之间 + 紧密度排序 + 第三人归属', () => {
    it('行为：relationKeywordBetween 只认「两名跨度内」的关系词', () => {
        const dc: any = new CharacterDeconstructor();
        const words = ['父亲', '兄弟', '家人', '妻子', '道侣'];
        // 夏皇的生死兄弟——应龙道祖：兄弟 在 夏皇 之后、纪宁 之前？句子「纪宁顿时想到夏皇的生死兄弟——应龙道祖」
        // 纪宁(0) ... 夏皇(6) ... 兄弟(10) → 兄弟 在 纪宁 与 夏皇 的跨度之外 → 不算
        const s1 = '纪宁顿时想到夏皇的生死兄弟——应龙道祖';
        expect(dc.relationKeywordBetween(s1, '纪宁', '夏皇', words)).toBeNull();
        // 「纪宁的父亲是纪一川」→ 父亲 在两名之间
        const s2 = '纪宁的父亲是纪一川';
        const r2 = dc.relationKeywordBetween(s2, '纪宁', '纪一川', words);
        expect(r2).not.toBeNull();
        expect(r2.keyword).toBe('父亲');
        // 「纪宁和他的父亲一起看着菩提」→ 父亲 在两名之间且 gap 更大
        const s3 = '纪宁和他的父亲一起看着菩提';
        const r3 = dc.relationKeywordBetween(s3, '纪宁', '菩提', words);
        expect(r3).not.toBeNull();
        expect(r3.gap).toBeGreaterThan(r2.gap);
    });

    it('行为：collectPairContextsEvenly 优先取紧密度高的真实关系句，不取第三人误归属句', () => {
        const dc: any = new CharacterDeconstructor();
        const text = [
            '纪宁顿时想到夏皇的生死兄弟——应龙道祖！',
            '纪宁和夏皇并肩而行。',
            '现在神魔们被夏皇的屠神卫追杀，现在敌人只有一个纪宁了。',
            '纪宁转身看向夏皇。',
            '夏皇点了点头。',
        ].join('\n');
        const positionsOf = (n: string): number[] => {
            const out: number[] = [];
            let i = 0;
            while ((i = text.indexOf(n, i)) !== -1) { out.push(i); i += n.length; }
            return out;
        };
        const ctx = dc.collectPairContextsEvenly(text, '纪宁', '夏皇', positionsOf, 3) as string[];
        expect(ctx.length).toBe(3);
        // 「夏皇的生死兄弟」句（兄弟在两名跨度外）不应被当作关系词优先句排在最前
        expect(ctx[0]).not.toContain('生死兄弟');
    });

    it('prompt：关系分类说明第三人归属（A 的兄弟是 C ≠ A 与 B 是兄弟）', () => {
        const { systemPrompt } = buildRelationTypePrompt([
            { a: '纪宁', b: '夏皇', contexts: ['纪宁顿时想到夏皇的生死兄弟——应龙道祖！'] },
        ]);
        expect(systemPrompt).toContain('第三人归属');
        expect(systemPrompt).toContain('夏皇的生死兄弟');
    });
});

describe('AR77-331 人名校验证据：引号/句首分布 + 感谢语判据 + 部分重合对照', () => {
    it('行为：感谢语候选带 distribution（引号内 100%、独立成句高）', () => {
        const text = '“谢前辈。”纪宁连感激道。'.repeat(5);
        const [ev] = extractCandidateEvidence(text, ['谢前辈']);
        expect(ev.distribution).toBeDefined();
        expect(ev.distribution!.quoteRatio).toBe(1);
        expect(ev.distribution!.standaloneQuoteRatio).toBe(1);
    });

    it('行为：正常叙事角色不挂 distribution（不污染 prompt）', () => {
        const text = '纪宁点头。纪宁笑道。纪宁看着远方。';
        const [ev] = extractCandidateEvidence(text, ['纪宁']);
        expect(ev.distribution).toBeUndefined();
    });

    it('prompt 渲染出现位置分布 + 感谢语判据', () => {
        const { userPrompt, systemPrompt } = buildCharacterVerifyPromptWithEvidence([
            {
                name: '谢前辈', snippets: ['“谢前辈。”纪宁连感激道。'], totalOccurrences: 22,
                distribution: { quoteRatio: 1, sentenceStartRatio: 0.55, standaloneQuoteRatio: 0.45 },
            },
        ]);
        expect(userPrompt).toContain('出现位置分布');
        expect(userPrompt).toContain('引号内 100%');
        expect(systemPrompt).toContain('感谢语');
        expect(systemPrompt).toContain('谢前辈');
    });

    it('行为：共享 2 字后缀的近似名挂 related（谢百微 ↔ 北山百微）', () => {
        const text = '谢百微公子道。北山百微公子道。'.repeat(3);
        const out = extractCandidateEvidence(text, ['谢百微', '北山百微']);
        const xbw = out.find(e => e.name === '谢百微');
        expect(xbw?.related?.some(r => r.name === '北山百微')).toBe(true);
    });
});

describe('AR77-332 频次门槛移入 reconcile（派生字段之前）', () => {
    it('源码：reconcileDerivedFields 支持 minAppearances 并在重数后、性别/关系之前过滤；scheduler 传 { minAppearances: 5 }', () => {
        expect(deconSrc).toContain('AR77 缺陷 332');
        expect(deconSrc).toContain('minAppearances?: number');
        expect(segSrc).toContain('{ minAppearances: 5 }');
        const rc = deconSrc.indexOf('async reconcileDerivedFields(');
        const freq = deconSrc.indexOf('频次门槛过滤（< ${minAppearances} 次）', rc);
        const recount = deconSrc.indexOf('this.recountCharacterCountsFromFullText(text, characters);', rc);
        const gender = deconSrc.indexOf('this.recomputeGendersFromFullText(text, characters);', rc);
        expect(recount).toBeGreaterThan(rc);
        expect(freq).toBeGreaterThan(recount);
        expect(gender).toBeGreaterThan(freq);
    });

    it('行为：reconcile 传入 minAppearances=5 时，<5 的角色不出现在 centrality/hub/relations/stats', async () => {
        const dc = new CharacterDeconstructor();
        const text = [
            '纪宁点头。纪宁笑道。纪宁看着远方。',
            '纪宁和余薇一起走了。余薇点头。余薇笑道。',
            '余薇看着纪宁。纪宁回答余薇。',
            '路人甲走过。',
        ].join('\n');
        const characters = [
            mkChar('char_0', '纪宁', { role: 'protagonist', appearanceCount: 10, mentionCount: 10 }),
            mkChar('char_1', '余薇', { appearanceCount: 6, mentionCount: 6 }),
            mkChar('char_2', '路人甲', { appearanceCount: 1, mentionCount: 1 }),
        ];
        const out = await dc.reconcileDerivedFields(text, {
            characters,
            relations: [
                { fromId: 'char_0', toId: 'char_1', type: '互动', weight: 0.9 },
                { fromId: 'char_0', toId: 'char_2', type: '互动', weight: 0.5 },
            ],
            stats: { totalCharacters: 3, mainCharacterCount: 1, avgAppearancePerCharacter: 5 },
        } as never, { minAppearances: 5 }) as any;
        expect(out.characters.map((c: any) => c.name).sort()).toEqual(['余薇', '纪宁'].sort());
        const ncNames = out.networkCentrality.centrality.map((x: any) => x.characterName);
        expect(ncNames).not.toContain('路人甲');
        expect(out.networkCentrality.nodes).not.toContain('路人甲');
        expect(out.networkStats.hubCharacters).not.toContain('路人甲');
        for (const r of out.relations) {
            expect(r.fromId).not.toBe('char_2');
            expect(r.toId).not.toBe('char_2');
        }
        expect(out.stats.totalCharacters).toBe(2);
    });
});
