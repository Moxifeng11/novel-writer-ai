/**
 * ar77-process-345.test.ts — 缺陷 345：厄孔至尊被链式归并挂成纪宁别名。
 *
 * 现场（task_my0qrlxb_1wh0d8tt，170 角色，《莽荒纪》人设）：
 * - 报告 纪宁 别名 = 白衣纪宁、金衣纪宁、魔神纪宁、北冥兄、北冥道君、北冥、**厄孔至尊**；
 * - 厄孔至尊 156 次独立角色，run174 时曾是独立条目（155 次）。
 *
 * 根因（两条判定 + 传递性 resolve）：
 * 1. `verifySemanticAliasPairs` 生成候选对「北冥 vs 厄孔至尊」，唯一证据句：
 *    「我觉得就叫北冥至尊！」厄孔至尊连道。 —— 标记词「就叫」距两名 ≤12 字；
 *    模型判 samePerson=true 0.8（「厄孔至尊自称北冥至尊」）；
 * 2. 另一对「北冥 vs 纪宁」判 true 0.99（正确）→ aliasToMain: 北冥→纪宁；
 * 3. `resolve()` 链式归并：厄孔至尊→北冥→纪宁，被挂进 纪宁 的 aliases。
 *
 * 修（两条防线）：
 * A. 语义别名证据补「同句共现」句（最多 3 句首/中/尾）＋ systemPrompt 判据 6/7：
 *    提议称号不代表同人；两人各自独立互动 → 不同人；
 * B. 链式归并安全闸：`buildAliasMergePlan.findChained()` 列出 A→B→C 嫌疑，
 *    用 `verifyChainedAliasPairs` 直接复核 A ↔ C（共现句证据），不通过 `drop()`。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LLMEnhancer } from '../../../engine/llm-enhancer';
import { CharacterDeconstructor } from '../../../engine/deconstructors/character-deconstructor';
import { buildAliasMergePlan } from '../../../shared/alias-merge';

const ROOT = process.cwd();
const enhSrc = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');
const segSrc = readFileSync(join(ROOT, 'engine/scheduler-segment-integration.ts'), 'utf8');
const deconSrc = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');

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

describe('AR77-345A 语义别名证据补共现句 + 提议称号判据', () => {
    it('源码：SEMANTIC_ALIAS_SYSTEM_PROMPT 含判据 6（提议称号）与 7（各自独立互动）', () => {
        expect(enhSrc).toContain('AR77 缺陷 345');
        expect(enhSrc).toContain('SEMANTIC_ALIAS_SYSTEM_PROMPT');
        // 判据 6：提议称号
        expect(enhSrc).toContain('这只是提议的称号，不代表句子里出现的两个名字是同一个人');
        // 判据 7：两人各自独立互动
        expect(enhSrc).toContain('不同人');
    });

    it('行为：verifySemanticAliasPairs 的 prompt 同时含标记句与同句共现句', async () => {
        let captured = '';
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => {
                captured = user;
                return {
                    content: JSON.stringify([
                        { shortName: '北冥', longName: '厄孔至尊', samePerson: false, confidence: 0.95, reason: '两人独立互动', aliasKind: '无' },
                    ]),
                } as never;
            },
        } as never);
        const text = '“我觉得就叫北冥至尊！”厄孔至尊连道。\n'
            + '“北冥，这位就是厄孔至尊。”\n'
            + '厄孔至尊和北冥都看向四周。\n';
        await enhancer.verifySemanticAliasPairs(['北冥', '厄孔至尊'], text);
        // 标记句保留
        expect(captured).toContain('我觉得就叫北冥至尊');
        // 共现句进入 prompt → 模型能看到两人独立互动
        expect(captured).toContain('这位就是厄孔至尊');
        expect(captured).toContain('都看向四周');
    });
});

describe('AR77-345B 链式归并安全闸（A→B→C 必须直接复核 A↔C）', () => {
    it('行为：北冥↔纪宁（真）+ 北冥↔厄孔至尊（假）→ 厄孔至尊 不被并进 纪宁', async () => {
        const { vi } = await import('vitest');
        const { SchedulerSegmentIntegration } = await import('../../../engine/scheduler-segment-integration');
        const dc = new CharacterDeconstructor();
        const reconcile = vi.fn(async (text: string, result: any) => dc.reconcileDerivedFields(text, result));
        const workerManager = { getCharacterDeconstructor: () => ({ reconcileDerivedFields: reconcile }) } as any;
        const integration = new SchedulerSegmentIntegration(workerManager);

        const text = '北冥点头。'.repeat(40) + '北冥道君点头。'.repeat(30)
            + '厄孔至尊点头。'.repeat(20) + '纪宁点头。'.repeat(60);
        let chainReviewed: string[] = [];
        const enhancer = {
            verifyCharactersWithLLM: async (cands: any[]) => cands.map(c => ({ ...c, confidence: 0.95, source: 'llm' })),
            verifyAliasPairs: async () => [],
            verifySemanticAliasPairs: async () => [
                { shortName: '北冥', longName: '纪宁', samePerson: true, confidence: 0.99 },
                { shortName: '北冥', longName: '厄孔至尊', samePerson: true, confidence: 0.8 },
            ],
            verifyChainedAliasPairs: async (_names: string[], pairs: Array<{ name: string; root: string }>) => {
                chainReviewed = pairs.map(p => `${p.name}→${p.root}`);
                // 只确认 北冥↔纪宁；厄孔至尊↔纪宁 直接复核否决
                return new Set(['北冥|纪宁']);
            },
        } as any;
        const result = {
            characters: [
                mkChar('char_0', '纪宁', { appearanceCount: 60 }),
                mkChar('char_1', '北冥', { appearanceCount: 40 }),
                mkChar('char_2', '厄孔至尊', { appearanceCount: 20 }),
            ],
            relations: [],
            stats: { totalCharacters: 3, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        };
        const out = await (integration as any).verifyCombinedCharacters(result, text, enhancer) as any;
        const names = out.characters.map((c: any) => c.name);
        // 链式嫌疑被送直接复核：厄孔至尊→纪宁（经 北冥）
        expect(chainReviewed).toContain('厄孔至尊→纪宁');
        // 复核否决 → 厄孔至尊 保留为独立角色
        expect(names).toContain('厄孔至尊');
        // 正确的 北冥→纪宁 合并仍生效
        expect(names).toContain('纪宁');
        expect(names).not.toContain('北冥');
        const jining = out.characters.find((c: any) => c.name === '纪宁');
        expect(jining.aliases).toContain('北冥');
        expect(jining.aliases).not.toContain('厄孔至尊');
    });

    it('行为：链式复核确认（北冥道君→北冥→纪宁）→ 正常并入 纪宁 的别名', async () => {
        const { vi } = await import('vitest');
        const { SchedulerSegmentIntegration } = await import('../../../engine/scheduler-segment-integration');
        const dc = new CharacterDeconstructor();
        const reconcile = vi.fn(async (text: string, result: any) => dc.reconcileDerivedFields(text, result));
        const workerManager = { getCharacterDeconstructor: () => ({ reconcileDerivedFields: reconcile }) } as any;
        const integration = new SchedulerSegmentIntegration(workerManager);

        const text = '北冥点头。'.repeat(40) + '北冥道君点头。'.repeat(30) + '纪宁点头。'.repeat(60);
        const enhancer = {
            verifyCharactersWithLLM: async (cands: any[]) => cands.map(c => ({ ...c, confidence: 0.95, source: 'llm' })),
            verifyAliasPairs: async () => [],
            verifySemanticAliasPairs: async () => [
                { shortName: '北冥', longName: '纪宁', samePerson: true, confidence: 0.99 },
                { shortName: '北冥', longName: '北冥道君', samePerson: true, confidence: 0.99 },
            ],
            verifyChainedAliasPairs: async () => new Set(['北冥道君|纪宁']),
        } as any;
        const result = {
            characters: [
                mkChar('char_0', '纪宁', { appearanceCount: 60 }),
                mkChar('char_1', '北冥', { appearanceCount: 40 }),
                mkChar('char_2', '北冥道君', { appearanceCount: 30 }),
            ],
            relations: [],
            stats: { totalCharacters: 3, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        };
        const out = await (integration as any).verifyCombinedCharacters(result, text, enhancer) as any;
        const names = out.characters.map((c: any) => c.name);
        expect(names).toContain('纪宁');
        expect(names).not.toContain('北冥');
        expect(names).not.toContain('北冥道君');
        const jining = out.characters.find((c: any) => c.name === '纪宁');
        expect(jining.aliases).toEqual(expect.arrayContaining(['北冥', '北冥道君']));
    });

    it('源码：两条归并路径都走 buildAliasMergePlan + verifyChainedAliasPairs + plan.drop', () => {
        expect(segSrc).toContain('buildAliasMergePlan(merges, standaloneCount, appearanceOf)');
        expect(segSrc).toContain('verifyChainedAliasPairs(');
        expect(segSrc).toContain('plan.drop(s.name)');
        expect(deconSrc).toContain('buildAliasMergePlan(merges, standaloneCount, appearanceOf)');
        expect(deconSrc).toContain('verifyChainedAliasPairs(');
        expect(deconSrc).toContain('plan.drop(s.name)');
    });
});

describe('AR77-345C buildAliasMergePlan 链式识别与 drop', () => {
    it('findChained 只列出 A→B→C 的链式边（直接判定不算）', () => {
        const plan = buildAliasMergePlan(
            [
                { shortName: '北冥', longName: '纪宁' },
                { shortName: '北冥', longName: '厄孔至尊' },
            ],
            new Map([['纪宁', 100], ['北冥', 40], ['厄孔至尊', 20]]),
            new Map([['纪宁', 100], ['北冥', 40], ['厄孔至尊', 20]]),
        );
        const chained = plan.findChained();
        expect(chained).toHaveLength(1);
        expect(chained[0]).toEqual({ name: '厄孔至尊', via: '北冥', root: '纪宁' });
        expect(plan.keepCharacter('厄孔至尊')).toBe(false);
    });

    it('drop 后 厄孔至尊 恢复独立（keepCharacter=true），北冥→纪宁 不受影响', () => {
        const plan = buildAliasMergePlan(
            [
                { shortName: '北冥', longName: '纪宁' },
                { shortName: '北冥', longName: '厄孔至尊' },
            ],
            new Map([['纪宁', 100], ['北冥', 40], ['厄孔至尊', 20]]),
            new Map([['纪宁', 100], ['北冥', 40], ['厄孔至尊', 20]]),
        );
        plan.drop('厄孔至尊');
        expect(plan.keepCharacter('厄孔至尊')).toBe(true);
        expect(plan.keepCharacter('北冥')).toBe(false);
        expect(plan.resolve('北冥')).toBe('纪宁');
        expect(plan.findChained()).toEqual([]);
    });

    it('主名选择仍按独立出现次数（341/336 不回归）：赤明 60 独立 < 赤明道祖 344', () => {
        const plan = buildAliasMergePlan(
            [{ shortName: '赤明', longName: '赤明道祖' }],
            new Map([['赤明', 60], ['赤明道祖', 344]]),
            new Map([['赤明', 800], ['赤明道祖', 344]]),
        );
        expect(plan.resolve('赤明')).toBe('赤明道祖');
        expect(plan.aliasToMain.get('赤明')).toBe('赤明道祖');
    });
});
