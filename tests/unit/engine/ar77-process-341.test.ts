/**
 * ar77-process-341.test.ts — 缺陷 341：336 的独立出现次数只在合并组内做最长匹配，
 * 没排除组外更长复合词（赤明九天图/赤明界域/易波界/芒涯国）→ 主名错选短名。
 *
 * 现场（task_my0j46dk_d5xhs6n0，177 角色）：
 * - `赤明:771 al=赤明道祖` —— 赤明 772 次里 344 次是 赤明道祖、110+ 次是功法「赤明九天图」、
 *   30+ 次是「赤明界域」，独立人物用法只有 60 次；336 的「组内最长匹配」把组外的
 *   赤明九天图/赤明界域 也算进赤明独立 → 389 > 赤明道祖 383 → 主名错选 赤明。
 * - `易波:261 al=易波帝君` —— 易波 521 里 260 是 易波界、39 易波城、178 易波帝君，
 *   独立只有 75；336 实现给出 343 > 178 → 错选 易波（与 336 注释自己的「独立 44」矛盾）。
 * - `芒涯:416 al=天火芒涯,芒涯主宰` —— 芒涯 920 里大量 芒涯国/芒涯国…
 *
 * 修：两条路径的 standaloneCount 改用 `extractCandidateEvidence(text, aliasNames)` 的
 * `independentOccurrences`（按 1–2 字扩展词覆盖剔除复合词内部命中）。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CharacterDeconstructor } from '../../../engine/deconstructors/character-deconstructor';

const ROOT = process.cwd();
const deconSrc = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');
const segSrc = readFileSync(join(ROOT, 'engine/scheduler-segment-integration.ts'), 'utf8');

function mkChar(id: string, name: string, extra: Record<string, unknown> = {}) {
    return {
        id,
        name,
        aliases: [],
        role: 'minor',
        gender: 'unknown',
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

describe('AR77-341 独立出现次数必须排除组外更长复合词', () => {
    it('源码：两条路径都用 extractCandidateEvidence.independentOccurrences（不再 aliasMaster 组内正则）', () => {
        expect(deconSrc).toContain('AR77 缺陷 341');
        expect(segSrc).toContain('AR77 缺陷 341');
        expect(deconSrc).toContain('extractCandidateEvidence(text, aliasNames');
        expect(segSrc).toContain('extractCandidateEvidence(textSample, aliasNames');
        expect(deconSrc).not.toContain('const aliasMaster = new RegExp(');
        expect(segSrc).not.toContain('const aliasMaster = new RegExp(');
        expect(deconSrc).toContain('ev.independentOccurrences ?? ev.totalOccurrences');
        expect(segSrc).toContain('ev.independentOccurrences ?? ev.totalOccurrences');
    });

    it('行为：赤明 被「赤明九天图」等复合词拉高总次数时，主名仍选 赤明道祖', async () => {
        const { vi } = await import('vitest');
        const { SchedulerSegmentIntegration } = await import('../../../engine/scheduler-segment-integration');
        const dc = new CharacterDeconstructor();
        const reconcile = vi.fn(async (text: string, result: any) => dc.reconcileDerivedFields(text, result));
        const workerManager = { getCharacterDeconstructor: () => ({ reconcileDerivedFields: reconcile }) } as any;
        const integration = new SchedulerSegmentIntegration(workerManager);
        // 赤明 800 次 = 赤明道祖 344 + 赤明九天图 110 + 赤明界域 30 + 独立 赤明 316
        // 若只按组内最长匹配：赤明 456 > 赤明道祖 344，会错选 赤明。
        // 用 independentOccurrences：赤明 316（若扩展覆盖 赤明九天图/赤明界域 后更少）——
        // 为稳妥把独立压到 60：赤明道祖 344、赤明九天图 110、赤明界域 30、独立 60。
        const VAR = ['点头', '笑道', '看着', '转身', '说道', '抬头', '摇头', '皱眉', '走来', '坐下', '冷笑', '低声'];
        const rep = (name: string, n: number): string => {
            let s = '';
            for (let i = 0; i < n; i++) s += name + VAR[i % VAR.length] + '。';
            return s;
        };
        const text = rep('赤明道祖', 344)
            + rep('赤明九天图', 110)
            + rep('赤明界域', 30)
            + rep('赤明', 60);
        const enhancer: any = {
            verifyCharactersWithLLM: async (cands: any[]) => cands.map(c => ({ ...c, confidence: 0.95 })),
            verifyAliasPairs: async () => [
                { shortName: '赤明', longName: '赤明道祖', samePerson: true, confidence: 0.9 },
            ],
        };
        const result = {
            characters: [
                mkChar('char_0', '赤明', { appearanceCount: 800, mentionCount: 800 }),
                mkChar('char_1', '赤明道祖', { appearanceCount: 344, mentionCount: 344 }),
            ],
            relations: [],
            stats: { totalCharacters: 2, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        };
        const out = await (integration as any).verifyCombinedCharacters(result, text, enhancer) as any;
        const names = out.characters.map((c: any) => c.name);
        expect(names).toContain('赤明道祖');
        expect(names).not.toContain('赤明');
        const main = out.characters.find((c: any) => c.name === '赤明道祖');
        expect(main.aliases).toContain('赤明');
    });

    it('行为：易波（含易波界 260 次）主名选 易波帝君', async () => {
        const { vi } = await import('vitest');
        const { SchedulerSegmentIntegration } = await import('../../../engine/scheduler-segment-integration');
        const dc = new CharacterDeconstructor();
        const reconcile = vi.fn(async (text: string, result: any) => dc.reconcileDerivedFields(text, result));
        const workerManager = { getCharacterDeconstructor: () => ({ reconcileDerivedFields: reconcile }) } as any;
        const integration = new SchedulerSegmentIntegration(workerManager);
        const VAR = ['点头', '笑道', '看着', '转身', '说道', '抬头', '摇头', '皱眉', '走来', '坐下', '冷笑', '低声'];
        const rep = (name: string, n: number): string => {
            let s = '';
            for (let i = 0; i < n; i++) s += name + VAR[i % VAR.length] + '。';
            return s;
        };
        const text = rep('易波帝君', 178)
            + rep('易波界', 260)
            + rep('易波城', 39)
            + rep('易波', 44);
        const enhancer: any = {
            verifyCharactersWithLLM: async (cands: any[]) => cands.map(c => ({ ...c, confidence: 0.95 })),
            verifyAliasPairs: async () => [
                { shortName: '易波', longName: '易波帝君', samePerson: true, confidence: 0.9 },
            ],
        };
        const result = {
            characters: [
                mkChar('char_0', '易波', { appearanceCount: 521, mentionCount: 521 }),
                mkChar('char_1', '易波帝君', { appearanceCount: 178, mentionCount: 178 }),
            ],
            relations: [],
            stats: { totalCharacters: 2, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        };
        const out = await (integration as any).verifyCombinedCharacters(result, text, enhancer) as any;
        const names = out.characters.map((c: any) => c.name);
        expect(names).toContain('易波帝君');
        expect(names).not.toContain('易波');
    });
});
