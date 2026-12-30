/**
 * ar77-process-349-352.test.ts — 缺陷 349–352（AR77 对抗式审查第 58 轮）
 *
 * ## 349 青青(139)↔小青(611) 同人未并入
 * 原文「我叫你小青吧」「从今天起，我就叫纪青青」「小青，你当年…」「青青道：…」证同一人。
 * 第三候选通道要求「长度≥3 共享连续子串」或「同句共现≥2 且共享字」——青青/小青都是 2 字、
 * 同句共现只有 1 句（「木子朔、青青：“师弟，小青…”」）→ 从未进候选池。
 *
 * ## 350 金钟三条分裂（老祖 28 / 天仙 22 / 夭仙 11）
 * 三对经共享「金钟」通道进候选，但零标记句、零共现句 → prompt 里只有名字。
 * 实测：空证据时 LLM 靠「无原文佐证」判 false 0.4；同批补上各自证据句时判 true 0.86–0.96。
 *
 * ## 351 龙鲸(182) 消失 / 刑天 反复 missing
 * 龙鲸：verify 稳定判 0.05（「龙鲸出身」当物种名 + embeddedIn「龙鲸大妖 125 次」当碎片）。
 * 但独立句有「龙鲸的头颅忽然整个炸裂」「是龙鲸。」「龙鲸，我也给你们两条路」= 具体 individial。
 * 刑天：同批大量垃圾词时偶发 0.05，单独送审 0.77×3 稳定（616 次高频真角色）。
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LLMEnhancer } from '../../../engine/llm-enhancer';
import { buildCharacterVerifyPromptWithEvidence } from '../../../engine/llm-prompts';

const ROOT = process.cwd();
const enhSrc = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');
const promptSrc = readFileSync(join(ROOT, 'engine/llm-prompts.ts'), 'utf8');

function mkCand(name: string, extra: Record<string, unknown> = {}) {
    return {
        name,
        aliases: [],
        confidence: 0.5,
        source: 'rule' as const,
        evidence: [],
        mentionCount: 200,
        firstAppearance: 0,
        lastAppearance: 1,
        ...extra,
    };
}

describe('AR77-349 短名（2 字）同句共现 ≥1 + 共享字进入语义别名候选', () => {
    it('源码：第三通道有 shortCo 规则（a.length<=2 || b.length<=2 且共现≥1）', () => {
        expect(enhSrc).toContain('AR77 缺陷 349');
        expect(enhSrc).toContain('const shortCo = co >= 1 && shareChar(a, b) && (a.length <= 2 || b.length <= 2);');
        expect(enhSrc).toContain('if (!contiguous && !coShared && !shortCo) continue;');
    });

    it('行为：青青/小青（2 字、同句共现 1 句）进入候选 prompt', async () => {
        let captured = '';
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => {
                captured = user;
                return { content: '[]' } as never;
            },
        } as never);
        const text = '纪宁连传音给一旁的木子朔、青青：“师弟，小青，这龙鲸一旦化作原形定是天崩地裂。”\n';
        await enhancer.verifySemanticAliasPairs(['青青', '小青', '陈进'], text);
        expect(captured).toContain('「小青」 vs 「青青」');
    });

    it('行为：不同名且无共现的短名不进候选（不放大噪声）', async () => {
        let captured = '';
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => {
                captured = user;
                return { content: '[]' } as never;
            },
        } as never);
        await enhancer.verifySemanticAliasPairs(['纪宁', '余薇'], '纪宁点头。余薇笑道。两人站在那里。\n');
        expect(captured).not.toContain('「纪宁」 vs 「余薇」');
    });
});

describe('AR77-350 语义别名候选对「零证据」时补各自原文例句', () => {
    it('源码：候选对无标记句、无共现句时构造 ownPairs（「A」：/「B」：各 3 句）', () => {
        expect(enhSrc).toContain('AR77 缺陷 350');
        expect(enhSrc).toContain('const ownSentenceFor = (name: string): string[] => {');
        expect(enhSrc).toContain('const ownPairs = new Map<string, string[]>();');
        expect(enhSrc).toContain('if (own && own.length > 0)');
    });

    it('行为：金钟天仙/金钟老祖 零共现零标记词 → prompt 仍带两人的原文证据句', async () => {
        let captured = '';
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => {
                captured += user;
                return { content: '[]' } as never;
            },
        } as never);
        // 两句分别只有各自的名字，互不共现、也不含标记词
        const text = '金钟天仙自信的很。他曾经跟随少炎氏。\n金钟老祖的宝物厉害。' + '众人看戏。'.repeat(3) + '\n';
        await enhancer.verifySemanticAliasPairs(['金钟老祖', '金钟天仙'], text);
        // 两个名字的块都在，且各自带原文句（不再是只有名字的空证据）
        expect(captured).toContain('「金钟天仙」：');
        expect(captured).toContain('「金钟老祖」：');
        expect(captured).toContain('原文：金钟天仙自信的很。');
        expect(captured).toContain('原文：金钟老祖的宝物厉害。');
    });

    it('行为：已有标记句的候选对不被 ownPairs 替换（保留原标记句）', async () => {
        let captured = '';
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => {
                captured += user;
                return { content: '[]' } as never;
            },
        } as never);
        const text = '纪宁，道号北冥，人称北冥道君。\n';
        await enhancer.verifySemanticAliasPairs(['纪宁', '北冥'], text);
        expect(captured).toContain('「北冥」 vs 「纪宁」');
        expect(captured).toContain('原文：');
        expect(captured).not.toContain('「纪宁」：');
    });

    it('prompt：SEMANTIC_ALIAS_SYSTEM_PROMPT 含判据 8「同号异称/形近异写 = 同一人」', () => {
        expect(enhSrc).toContain('8. 同号异称 / 形近异写 = 同一人（AR77 缺陷 350）');
        expect(enhSrc).toContain('金钟老祖 / 金钟天仙 / 金钟夭仙');
        expect(enhSrc).toContain('玄机老祖 vs 金钟老祖');
    });
});

describe('AR77-351 verify prompt 规则 11/12：族名兼个体 / 嵌入他词不判碎片', () => {
    it('源码：规则 11（同词既作族名又作个体 → 判角色）与规则 12（独立人名不因嵌入他词判碎片）', () => {
        expect(promptSrc).toContain('AR77 缺陷 351');
        expect(promptSrc).toContain('11. **同词既作族名又作个体 → 判角色');
        expect(promptSrc).toContain('12. **独立人名不因嵌入他词而判碎片');
        expect(promptSrc).toContain('龙鲸的头颅忽然炸裂');
        expect(promptSrc).toContain('刑天');
    });

    it('prompt：构建后 systemPrompt 同时含两条新规则与原有规则 10', () => {
        const { systemPrompt } = buildCharacterVerifyPromptWithEvidence([
            { name: '龙鲸', snippets: ['龙鲸的头颅忽然炸裂。'], totalOccurrences: 232 },
        ]);
        expect(systemPrompt).toContain('同词既作族名又作个体');
        expect(systemPrompt).toContain('独立人名不因嵌入他词而判碎片');
        expect(systemPrompt).toContain('谓语用法占比高');
    });
});

describe('AR77-352 高频候选被判否决后单独复判（不因一次批次污染永久消失）', () => {
    it('源码：verifyCharactersWithLLM 含高频复判块（HIGH_FREQ_RETRY_MIN = 150，只对有 embeddedIn 的候选复判）', () => {
        expect(enhSrc).toContain('AR77 缺陷 352');
        expect(enhSrc).toContain('const HIGH_FREQ_RETRY_MIN = 150;');
        expect(enhSrc).toContain('只复判「有 embeddedIn（被更长词吞并）」的候选');
        expect(enhSrc).toContain('高频候选复判');
        // 复判批大小与首判一致（20）
        expect(enhSrc).toContain('const HIGH_FREQ_RETRY_BATCH = 20;');
    });

    it('行为：高频 + embeddedIn（刑天 617、indep 159←刑天神 448）首判 0.05 → 复判 0.8 → 采纳复判值', async () => {
        let call = 0;
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => {
                call += 1;
                // 首轮（批量）判 0.05；复判轮单独送审判 0.8
                const isRetry = user.includes('共 1 个');
                if (isRetry) {
                    return { content: JSON.stringify([{ name: '刑天', isCharacter: 0.8, reason: '人名' }]) } as never;
                }
                const names = ['刑天', '混沌', '天神'];
                const arr = names.map(n => ({ name: n, isCharacter: 0.05, reason: '伪' }));
                return { content: JSON.stringify(arr) } as never;
            },
        } as never);
        // 刑天独立句：每条后续字互不相同（避免单一 1–2 字扩展词覆盖 ≥10% 变成「碎片」），
        // 同时大量嵌入「刑天神」→ embeddedIn 生效且独立出现足够多
        let indepSentences = '';
        for (let i = 0; i < 160; i += 1) {
            indepSentences += `刑天${String.fromCharCode(0x4e00 + i)}道。\n`;
        }
        const text = indepSentences
            + '刑天神'.repeat(80)
            + '混沌一片。'.repeat(200)
            + '天神降临。'.repeat(200);
        const out = await enhancer.verifyCharactersWithLLM([
            mkCand('刑天', { mentionCount: 300 }),
            mkCand('混沌', { mentionCount: 200 }),
            mkCand('天神', { mentionCount: 200 }),
        ], text);
        // 刑天复判改判（≥0.5）；纯泛词 混沌/天神（无 embeddedIn）不复判、仍被否
        const xt = out.find(c => c.name === '刑天')!;
        const hun = out.find(c => c.name === '混沌')!;
        expect(xt.confidence).toBeGreaterThan(0.5);
        expect(hun.confidence).toBeLessThan(0.3);
        expect(call).toBeGreaterThanOrEqual(2);
    });

    it('行为：无 embeddedIn 的泛词（混沌 200 次）首判 0.05 不触发复判（省调用）', async () => {
        let calls = 0;
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => {
                calls += 1;
                return { content: JSON.stringify([{ name: '混沌', isCharacter: 0.05, reason: '体系词' }]) } as never;
            },
        } as never);
        const text = '混沌一片。'.repeat(300);
        const out = await enhancer.verifyCharactersWithLLM([mkCand('混沌', { mentionCount: 200 })], text);
        expect(out[0].confidence).toBeLessThan(0.3);
        expect(calls).toBe(1);
    });

    it('行为：低频候选（<150 次）被判 0.05 不触发复判（省调用）', async () => {
        let calls = 0;
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => {
                calls += 1;
                return { content: JSON.stringify([{ name: '木木', isCharacter: 0.05, reason: '伪' }]) } as never;
            },
        } as never);
        const text = '木木点头。'.repeat(10);
        const out = await enhancer.verifyCharactersWithLLM([mkCand('木木', { mentionCount: 10 })], text);
        expect(out[0].confidence).toBeLessThan(0.3);
        expect(calls).toBe(1);
    });
});
