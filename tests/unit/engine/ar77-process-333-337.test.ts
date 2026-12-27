/**
 * ar77-process-333-337.test.ts — 六次「过程级」缺陷 333–337
 *
 * 基于 task_mxy1d5o1_1n0w7q2s（174 角色）与探针 r110/r121/r124/r125/r126 结果：
 *
 * | # | 现象 | 根因 |
 * |---|---|---|
 * | 333 | 刑天(616) 从 174 人名单消失 | discovery 第 380 批 verify 返回漏答 → 该候选 source 仍是 rule → 补发现按「未获 LLM 结论=未通过」永久剔除；直接重放该批时刑天=0.91 |
 * | 334 | 吃惊(347) 仍在名单（探针 r125：同批 LLM 实际判 0.05） | 证据没有谓语用法信号；「很吃惊/有些吃惊/吃惊了」占比 0.44，其余 174 角色 ≤0.06 |
 * | 335 | 纪宁↔余薇 被 LLM 判「师兄 0.82」而不是「恋人」 | 关系上下文按关键词字面去重：「师姐」与「师兄」同属同门却占满 2 个名额，把「道侣/妻子」挤到第 3 句 |
 * | 336 | 易波(521) 主名、易波帝君(178) 被并入；绯雪(595) 主名、绯雪城主(471) 被并入 | 主名按总次数选——短名计数被更长名吞掉后虚高（易波 521 里 477 次是 易波帝君/易波界/易波城） |
 * | 337 | 语料复核在用户切到 opencode 后仍打到 DeepSeek 官网（HTTP 402），整批失败 → 吃惊/小雨进入语料单元 | verifyCorpusCharacters 只传模型名，不传 resolveLlmCallOptions 的端点/密钥 |
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CharacterDeconstructor } from '../../../engine/deconstructors/character-deconstructor';
import { LLMEnhancer } from '../../../engine/llm-enhancer';
import { extractCandidateEvidence } from '../../../shared/character-evidence';
import { buildCharacterVerifyPromptWithEvidence } from '../../../engine/llm-prompts';

const ROOT = process.cwd();
const deconSrc = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');
const segSrc = readFileSync(join(ROOT, 'engine/scheduler-segment-integration.ts'), 'utf8');
const enhSrc = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');
const schedSrc = readFileSync(join(ROOT, 'engine/deconstruction-scheduler.ts'), 'utf8');
const promptSrc = readFileSync(join(ROOT, 'engine/llm-prompts.ts'), 'utf8');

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

describe('AR77-333 角色校验漏答重试（刑天 616 次消失）', () => {
    it('源码：verifyCharactersWithLLM 记录漏答/失败批候选并在批次结束后单独重试', () => {
        expect(enhSrc).toContain('AR77 缺陷 333');
        expect(enhSrc).toContain('const missingByBatch = new Map<number, typeof evidence>();');
        expect(enhSrc).toContain('const collectMissing = (batchIndex: number, parsed: CharacterVerifyResult[]): void => {');
        expect(enhSrc).toContain('const markBatchMissing = (batchIndex: number): void => {');
        expect(enhSrc).toContain('角色校验漏答/失败批 ${missingItems.length} 个候选，单独重试');
        expect(enhSrc).toContain('角色校验漏答重试后仍缺');
    });

    it('行为：整批返回错误（解析失败/异常）→ 该批候选进入重试批并补回', async () => {
        const calls: string[] = [];
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => {
                calls.push(user);
                // 第一次请求：整批返回解析失败（模拟垃圾词导致输出截断）
                if (calls.length === 1) return { content: '不是 JSON' } as never;
                // 重试请求：小批返回正确结论
                return {
                    content: JSON.stringify([{ name: '刑天', isCharacter: 0.91, reason: '真神道祖' }]),
                } as never;
            },
        } as never);
        const cands = ['刑天', '垃圾词'].map(n => ({
            name: n, aliases: [], confidence: 0.5, source: 'rule' as const, evidence: [],
            mentionCount: 100, firstAppearance: 0, lastAppearance: 1,
        }));
        const res = await enhancer.verifyCharactersWithLLM(cands, '刑天点头。垃圾词。');
        expect(calls.length).toBe(2);
        expect(calls[1]).toContain('刑天');
        const xt = res.find(r => r.name === '刑天');
        expect(xt?.source).toBe('llm');
        expect(xt?.confidence ?? 0).toBeGreaterThan(0.5);
    });

    it('行为：模型漏答某批一个候选 → 单独重试把该候选补回（source=llm）', async () => {
        const calls: string[] = [];
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => {
                calls.push(user);
                // 第一次请求（20 人批）：漏掉「刑天」，其余都答
                if (calls.length === 1) {
                    return {
                        content: JSON.stringify([
                            { name: '铁木占', isCharacter: 0.9, reason: '姓名' },
                        ]),
                    } as never;
                }
                // 第二次请求（漏答重试批）：只送漏掉的「刑天」
                return {
                    content: JSON.stringify([{ name: '刑天', isCharacter: 0.91, reason: '真神道祖' }]),
                } as never;
            },
        } as never);
        const names = ['刑天', '铁木占'];
        const cands = names.map(n => ({
            name: n, aliases: [], confidence: 0.5, source: 'rule' as const, evidence: [],
            mentionCount: 100, firstAppearance: 0, lastAppearance: 1,
        }));
        const res = await enhancer.verifyCharactersWithLLM(cands, '刑天点头。铁木占道。');
        expect(calls.length).toBe(2);
        expect(calls[1]).toContain('刑天');
        expect(calls[1]).not.toContain('铁木占');
        const xt = res.find(r => r.name === '刑天');
        expect(xt?.source).toBe('llm');
        expect(xt?.confidence ?? 0).toBeGreaterThan(0.5);
        const tm = res.find(r => r.name === '铁木占');
        expect(tm?.source).toBe('llm');
    });

    it('行为：没有漏答时不发额外重试请求', async () => {
        let calls = 0;
        const enhancer = new LLMEnhancer({
            callAI: async () => {
                calls += 1;
                return {
                    content: JSON.stringify([
                        { name: '甲', isCharacter: 0.9, reason: '人' },
                        { name: '乙', isCharacter: 0.9, reason: '人' },
                    ]),
                } as never;
            },
        } as never);
        const cands = ['甲', '乙'].map(n => ({
            name: n, aliases: [], confidence: 0.5, source: 'rule' as const, evidence: [],
            mentionCount: 100, firstAppearance: 0, lastAppearance: 1,
        }));
        const res = await enhancer.verifyCharactersWithLLM(cands, '甲点头。乙道。');
        expect(calls).toBe(1);
        expect(res.every(r => r.source === 'llm')).toBe(true);
    });
});

describe('AR77-334 谓语用法分布（吃惊 347 次）', () => {
    it('行为：程度副词/否定词前缀或了/得/地后缀 → predicativeRatio 高并挂 distribution', () => {
        const text = '他很吃惊。有些吃惊。吃惊了。众人吃惊。';
        const [ev] = extractCandidateEvidence(text, ['吃惊']);
        expect(ev.distribution).toBeDefined();
        expect(ev.distribution!.predicativeRatio ?? 0).toBeGreaterThanOrEqual(0.7);
    });

    it('行为：正常人名（无谓语用法）不挂 distribution', () => {
        const text = '纪宁点头。纪宁笑道。纪宁看着远方。';
        const [ev] = extractCandidateEvidence(text, ['纪宁']);
        expect(ev.distribution).toBeUndefined();
    });

    it('prompt 渲染谓语用法占比并含判据', () => {
        const { userPrompt, systemPrompt } = buildCharacterVerifyPromptWithEvidence([
            {
                name: '吃惊', snippets: ['他很吃惊。'], totalOccurrences: 100,
                distribution: { quoteRatio: 0.04, sentenceStartRatio: 0.01, standaloneQuoteRatio: 0, predicativeRatio: 0.44 },
            },
        ]);
        expect(userPrompt).toContain('谓语用法');
        expect(userPrompt).toContain('44%');
        expect(systemPrompt).toContain('谓语用法占比高');
        expect(systemPrompt).toContain('不是人名');
    });
});

describe('AR77-335 关系上下文按语义组去重（纪宁↔余薇 恋人→师兄）', () => {
    it('源码：collectPairContextsEvenly 用 relationKeywordBetween 的 group 去重', () => {
        expect(deconSrc).toContain('AR77 缺陷 335');
        expect(deconSrc).toContain('private relationGroupOf(keyword: string): string {');
        expect(deconSrc).toContain('const usedGroups = new Set<string>();');
        expect(deconSrc).toContain('if (usedGroups.has(item.group)) continue;');
    });

    it('行为：relationGroupOf 把同义关系词归到同一组', () => {
        const dc: any = new CharacterDeconstructor();
        expect(dc.relationGroupOf('师姐')).toBe('同门');
        expect(dc.relationGroupOf('师兄')).toBe('同门');
        expect(dc.relationGroupOf('妻子')).toBe('恋人');
        expect(dc.relationGroupOf('道侣')).toBe('恋人');
        expect(dc.relationGroupOf('父亲')).toBe('亲子');
        expect(dc.relationGroupOf('母亲')).toBe('亲子');
    });

    it('行为：两句同门称谓不再占满名额，道侣句能进入前 2', () => {
        const dc: any = new CharacterDeconstructor();
        const text = [
            '余薇师姐和纪宁并肩走来。',
            '纪宁师兄、余薇师姐都很厉害。',
            '那纪宁的道侣余薇，我也挺喜欢。',
            '纪宁看了眼余薇。',
        ].join('\n');
        const positionsOf = (n: string): number[] => {
            const out: number[] = [];
            let i = 0;
            while ((i = text.indexOf(n, i)) !== -1) { out.push(i); i += n.length; }
            return out;
        };
        const ctx = dc.collectPairContextsEvenly(text, '纪宁', '余薇', positionsOf, 3) as string[];
        expect(ctx.length).toBe(3);
        expect(ctx.some(s => s.includes('道侣余薇'))).toBe(true);
    });
});

describe('AR77-336 别名主名按独立出现次数选（易波/绯雪/三清）', () => {
    it('源码：两条路径都按 standaloneCount 比较主名（341 起独立次数取自 extractCandidateEvidence）', () => {
        const shared = readFileSync(join(ROOT, 'shared/alias-merge.ts'), 'utf8');
        expect(deconSrc).toContain('AR77 缺陷 336');
        expect(deconSrc).toContain('AR77 缺陷 341');
        expect(deconSrc).toContain('extractCandidateEvidence(text, aliasNames');
        expect(segSrc).toContain('AR77 缺陷 336');
        expect(segSrc).toContain('AR77 缺陷 341');
        expect(segSrc).toContain('extractCandidateEvidence(textSample, aliasNames');
        expect(deconSrc).toContain('buildAliasMergePlan');
        expect(segSrc).toContain('buildAliasMergePlan');
        expect(shared).toContain('const shortStandalone = standaloneCount.get(m.shortName) ?? appearanceOf.get(m.shortName) ?? 0;');
    });

    it('行为：分段路径 —— 短名计数大部分被长名吞掉时选长名为主名（绯雪城主）', async () => {
        const { vi } = await import('vitest');
        const { SchedulerSegmentIntegration } = await import('../../../engine/scheduler-segment-integration');
        const dc = new CharacterDeconstructor();
        const reconcile = vi.fn(async (text: string, result: any) => dc.reconcileDerivedFields(text, result));
        const workerManager = { getCharacterDeconstructor: () => ({ reconcileDerivedFields: reconcile }) } as any;
        const integration = new SchedulerSegmentIntegration(workerManager);
        // 绯雪 595 次：长名 绯雪城主 471 次；独立 绯雪 只剩 124 次
        // AR77 缺陷 341：后接词要多样化——若全部同一个后缀（「绯雪城主点头」×471），
        // extractCandidateEvidence 的 1–2 字扩展会把 100% 位置当覆盖 → independent=0。
        const VAR = ['点头', '笑道', '看着', '转身', '说道', '抬头', '摇头', '皱眉', '走来', '坐下', '冷笑', '低声'];
        const rep = (name: string, n: number): string => {
            let s = '';
            for (let i = 0; i < n; i++) s += name + VAR[i % VAR.length] + '。';
            return s;
        };
        const text = rep('绯雪城主', 471) + rep('绯雪', 124);
        const enhancer: any = {
            verifyCharactersWithLLM: async (cands: any[]) => cands.map(c => ({ ...c, confidence: 0.95 })),
            verifyAliasPairs: async () => [
                { shortName: '绯雪', longName: '绯雪城主', samePerson: true, confidence: 0.9 },
            ],
        };
        const result = {
            characters: [
                mkChar('char_0', '绯雪', { appearanceCount: 595, mentionCount: 595 }),
                mkChar('char_1', '绯雪城主', { appearanceCount: 471, mentionCount: 471 }),
            ],
            relations: [],
            stats: { totalCharacters: 2, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        };
        const out = await (integration as any).verifyCombinedCharacters(result, text, enhancer) as any;
        const names = out.characters.map((c: any) => c.name);
        // 独立次数：绯雪 124 < 绯雪城主 471 → 主名应为 绯雪城主（旧规则按总次数 595>471 会选 绯雪）
        expect(names).toContain('绯雪城主');
        expect(names).not.toContain('绯雪');
        const main = out.characters.find((c: any) => c.name === '绯雪城主');
        expect(main.aliases).toContain('绯雪');
    });
});

describe('AR77-337 语料复核必须走用户选择的供应商/端点', () => {
    it('源码：verifyCorpusCharacters 解析 callOptions 并传给 callAI', () => {
        expect(schedSrc).toContain('AR77 缺陷 337');
        expect(schedSrc).toContain('const corpusCallOptions = this.resolveLlmCallOptions(settings.llmModel);');
        expect(schedSrc).toContain('corpusCallOptions,');
        expect(schedSrc).toContain('语料复核跳过：本地模型不支持结构化输出');
    });
});
