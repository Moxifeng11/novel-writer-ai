/**
 * ar77-reconcile-order-289.test.ts — 核验顺序与派生字段口径（AR77 缺陷 289）
 *
 * ## 问题
 *
 * 1. `reconcileDerivedFields` 重算了 importance / relations / network 等，
 *    但没有重算 `role`（角色定位）——过滤/别名归并后名单与计数已变，role 仍是旧值。
 * 2. 分段路径的 `verifyCombinedCharacters` 整体被 `options.llmEnabled && options.llmEnhancer`
 *    门住：关闭 LLM 时 241 碎片归并、284 全文频次重校、285 派生重算全不执行。
 * 3. 别名归并发生在 reconcile 之前，只把计数累加到主名，**没有改 relations 端点**——
 *    loser 的 id 不在新名单 → reconcile 把指向它的边当孤儿全部删除。
 * 4. `keep.size === 0` 时 `return result` 直接返回 combine 原始结果，丢掉 241/284/285。
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CharacterDeconstructor } from '../../../engine/deconstructors/character-deconstructor';
import { SchedulerSegmentIntegration } from '../../../engine/scheduler-segment-integration';

const ROOT = process.cwd();
const segSrc = readFileSync(join(ROOT, 'engine/scheduler-segment-integration.ts'), 'utf8');
const deconSrc = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');

function mkChar(id: string, name: string, appearanceCount: number, extra: Record<string, unknown> = {}) {
    return {
        id,
        name,
        aliases: [],
        role: 'minor',
        personality: [],
        abilities: [],
        appearanceCount,
        mentionCount: appearanceCount,
        firstAppearance: 0,
        lastAppearance: 1,
        growthStages: [],
        relationships: [] as Array<{ targetId: string; targetName: string; type: string }>,
        dialogueCount: 0,
        perspectiveCount: 0,
        keyEventCount: 0,
        ...extra,
    };
}

describe('AR77-289 reconcileDerivedFields 重算 role', () => {
    it('源码有 recomputeRolesForReconciledList 并在 reconcile 内调用', () => {
        expect(deconSrc).toContain('AR77 缺陷 289');
        expect(deconSrc).toContain('private recomputeRolesForReconciledList(');
        const rc = deconSrc.indexOf('async reconcileDerivedFields(');
        // 函数因 302-308 变长：窗口取到下一个方法声明为止
        const nextMethod = deconSrc.indexOf('private dropSubstringDuplicateCharacters(', rc);
        const block = deconSrc.slice(rc, nextMethod > rc ? nextMethod : rc + 16000);
        expect(block).toContain('this.recomputeRolesForReconciledList(characters);');
    });

    it('行为：过滤后只剩 2 人时，高分者唯一主角、另一人按阈值分档', async () => {
        const dc = new CharacterDeconstructor();
        // AR77 缺陷 302 起 reconcile 用全文重数：纪宁 100 次、余薇 2 次，差距悬殊 → 余薇落 minor
        const text = '纪宁点头。'.repeat(50) + '纪宁笑道。'.repeat(50) + '余薇看着纪宁。'.repeat(2);
        const characters = [
            mkChar('char_0', '纪宁', 100, { role: 'minor', dialogueCount: 50, perspectiveCount: 20, keyEventCount: 30 }),
            mkChar('char_1', '余薇', 10, { role: 'minor', dialogueCount: 0, perspectiveCount: 0, keyEventCount: 0 }),
        ];
        const out = await dc.reconcileDerivedFields(text, {
            characters,
            relations: [],
            stats: { totalCharacters: 2, mainCharacterCount: 0, avgAppearancePerCharacter: 0 },
        } as never) as any;
        expect(out.characters.find((c: any) => c.name === '纪宁').role).toBe('protagonist');
        expect(out.characters.find((c: any) => c.name === '余薇').role).toBe('minor');
        expect(out.stats.mainCharacterCount).toBe(1);
        expect(out.mainCharacter?.name).toBe('纪宁');
    });
});

describe('AR77-289 verifyCombinedCharacters 不再被 LLM 开关门控', () => {
    it('两处调用都只在 dimension === character 时进入，enhancer 可空', () => {
        expect(segSrc).toContain('options.llmEnabled && options.llmEnhancer ? options.llmEnhancer : undefined');
        expect(segSrc).not.toContain("if (dimension === 'character' && options.llmEnabled && options.llmEnhancer)");
        // AR77 缺陷 314：参数 textSample 改名 rawText（内部 blankChapterTitleLines → textSample）
        expect(segSrc).toContain('private async verifyCombinedCharacters<T>(\n        result: T,\n        rawText: string,\n        enhancer?: LLMEnhancer,\n    ): Promise<T> {');
    });

    it('keep.size === 0 分支不再 return result（保留归并校准后的名单）', () => {
        expect(segSrc).not.toContain('if (keep.size === 0) return result;');
        expect(segSrc).toContain('角色校验全部判否，保留全文归并/校准后的统计名单');
        expect(segSrc).toContain('角色校验把名单清空，保留全文归并/校准后的统计名单');
    });

    it('别名归并同步重映射 relations 端点（loser → winner）', () => {
        expect(segSrc).toContain('AR77 缺陷 289');
        expect(segSrc).toContain('const remapId = (id: string): string => {');
        expect(segSrc).toContain('if (newFromId !== r.fromId || newToId !== r.toId) relationsRemapped = true;');
        expect(segSrc).toContain('relationsRemapped');
    });
});

describe('AR77-289 行为：关闭 LLM 时仍做归并/频次校准/派生重算', () => {
    it('字符维度 + 无 enhancer：碎片被归并、低于 5 次候选被剔除、派生字段被重算', async () => {
        const dc = new CharacterDeconstructor();
        const reconcile = vi.fn(async (text: string, result: any) => dc.reconcileDerivedFields(text, result));
        const workerManager = {
            getCharacterDeconstructor: () => ({ reconcileDerivedFields: reconcile }),
        } as any;
        const integration = new SchedulerSegmentIntegration(workerManager);

        // 文本里「夏皇」200 次 + 碎片「夏皇摇头」2 次 → 归并；低频「路人甲」2 次 → 频次校准剔除
        const text = '夏皇摇头道，'.repeat(2) + '夏皇点头。'.repeat(200);
        const result = {
            characters: [
                { id: 'char_0', name: '夏皇', aliases: [], role: 'protagonist', appearanceCount: 200, mentionCount: 200, relationships: [] },
                { id: 'char_1', name: '夏皇摇头', aliases: [], role: 'minor', appearanceCount: 2, mentionCount: 2, relationships: [] },
                { id: 'char_2', name: '路人甲', aliases: [], role: 'minor', appearanceCount: 2, mentionCount: 2, relationships: [] },
            ],
            relations: [
                { fromId: 'char_0', toId: 'char_1', type: '互动', weight: 0.9 },
                { fromId: 'char_0', toId: 'char_2', type: '互动', weight: 0.2 },
            ],
            voiceFingerprint: { characters: [{ characterName: '夏皇' }, { characterName: '夏皇摇头' }], distinctness: 1, description: 'x' },
            stats: { totalCharacters: 3, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        };

        const out = await (integration as any).verifyCombinedCharacters(result, text, undefined) as any;
        const names = out.characters.map((c: any) => c.name);
        expect(names).toContain('夏皇');
        expect(names).not.toContain('夏皇摇头');
        expect(names).not.toContain('路人甲');
        expect(reconcile).toHaveBeenCalledTimes(1);
        // relations 里指向已删/归并角色的边不得留在重算前的结果里
        expect(out.voiceFingerprint.characters.map((f: any) => f.characterName)).not.toContain('夏皇摇头');
    });

    it('LLM 全判否时保留归并校准后的名单而不是 combine 原始结果', async () => {
        const dc = new CharacterDeconstructor();
        const reconcile = vi.fn(async (text: string, result: any) => dc.reconcileDerivedFields(text, result));
        const workerManager = {
            getCharacterDeconstructor: () => ({ reconcileDerivedFields: reconcile }),
        } as any;
        const integration = new SchedulerSegmentIntegration(workerManager);
        const enhancer = {
            verifyCharactersWithLLM: async (cands: any[]) => cands.map(c => ({ ...c, confidence: 0.01 })),
            verifyAliasPairs: async () => [],
        } as any;

        const text = '夏皇摇头道，'.repeat(2) + '夏皇点头。'.repeat(200) + '余薇笑道。'.repeat(50);
        const result = {
            characters: [
                { id: 'char_0', name: '夏皇', aliases: [], appearanceCount: 200, mentionCount: 200, relationships: [] },
                { id: 'char_1', name: '夏皇摇头', aliases: [], appearanceCount: 2, mentionCount: 2, relationships: [] },
                { id: 'char_2', name: '余薇', aliases: [], appearanceCount: 50, mentionCount: 50, relationships: [] },
            ],
            relations: [],
            stats: { totalCharacters: 3, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        };
        const out = await (integration as any).verifyCombinedCharacters(result, text, enhancer) as any;
        const names = out.characters.map((c: any) => c.name);
        // 归并后的结果保留（碎片不在），而不是 return result 把碎片带回来
        expect(names).toContain('夏皇');
        expect(names).toContain('余薇');
        expect(names).not.toContain('夏皇摇头');
    });
});

describe('AR77-289 别名归并重映射 relations 端点（行为）', () => {
    it('白袍老者并入白袍后，指向被并角色的边改挂到主名', async () => {
        const dc = new CharacterDeconstructor();
        const reconcile = vi.fn(async (text: string, result: any) => dc.reconcileDerivedFields(text, result));
        const workerManager = {
            getCharacterDeconstructor: () => ({ reconcileDerivedFields: reconcile }),
        } as any;
        const integration = new SchedulerSegmentIntegration(workerManager);
        // 「白袍」独立出现更多（90 > 60）→ keepShort=true → loser=白袍老者(char_2)、winner=白袍(char_1)。
        // AR77 缺陷 336：主名按独立出现次数选，所以文本里 白袍 的独立出现要真的多于 白袍老者。
        const text = '纪宁看着白袍老者。白袍老者点头。白袍站在山巅。白袍点头。白袍看着远方。'.repeat(30);
        const enhancer = {
            verifyCharactersWithLLM: async (cands: any[]) => cands.map(c => ({ ...c, confidence: 0.95 })),
            verifyAliasPairs: async () => [
                { shortName: '白袍', longName: '白袍老者', samePerson: true, confidence: 0.9 },
            ],
        } as any;
        const result = {
            characters: [
                { id: 'char_0', name: '纪宁', aliases: [], appearanceCount: 100, mentionCount: 100, relationships: [] },
                { id: 'char_1', name: '白袍', aliases: [], appearanceCount: 90, mentionCount: 90, relationships: [] },
                { id: 'char_2', name: '白袍老者', aliases: [], appearanceCount: 60, mentionCount: 60, relationships: [] },
            ],
            relations: [
                { fromId: 'char_0', toId: 'char_1', type: '互动', weight: 0.8 },
                { fromId: 'char_0', toId: 'char_2', type: '互动', weight: 0.5 },
            ],
            stats: { totalCharacters: 3, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        };
        const out = await (integration as any).verifyCombinedCharacters(result, text, enhancer) as any;
        const names = out.characters.map((c: any) => c.name);
        expect(names).toContain('白袍');
        expect(names).not.toContain('白袍老者');
        // char_2 被并入 char_1：原 char_0→char_2 的边必须改挂到 char_1，并与已有边合并权重
        const byId = new Map(out.characters.map((c: any) => [c.id, c]));
        for (const r of out.relations) {
            expect(byId.has(r.fromId)).toBe(true);
            expect(byId.has(r.toId)).toBe(true);
        }
        const toMain = out.relations.filter((r: any) => r.toId === 'char_1');
        expect(toMain.length).toBe(1);
        // AR77 缺陷 291/298：权重语义是 0–1 的关系强度，由全文 calculateRelationStrength
        // 重算（不再把两条边的权重相加成 1.3）。该测试文本下 纪宁↔白袍 全文强度 = 0.87。
        expect(toMain[0].weight).toBeGreaterThan(0.8);
        expect(toMain[0].weight).toBeLessThanOrEqual(1);
    });
});
