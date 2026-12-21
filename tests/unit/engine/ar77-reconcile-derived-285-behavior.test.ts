/**
 * ar77-reconcile-derived-285-behavior.test.ts — reconcileDerivedFields 行为测试（AR77 缺陷 285）
 *
 * 构造「过滤前」的脏数据（孤儿边、删掉的角色仍被引用、旧 hub / 旧 centrality /
 * 旧 stats），调用 reconcileDerivedFields 后断言全部派生字段与角色表一致。
 */
import { describe, expect, it } from 'vitest';
import { CharacterDeconstructor } from '../../../engine/deconstructors/character-deconstructor';

function mkChar(id: string, name: string, appearanceCount: number, role: 'protagonist' | 'minor' = 'minor') {
    return {
        id,
        name,
        aliases: [],
        role,
        personality: [],
        abilities: [],
        appearanceCount,
        mentionCount: appearanceCount,
        firstAppearance: 0,
        lastAppearance: 1,
        growthStages: [],
        relationships: [] as Array<{ targetId: string; targetName: string; type: string }>,
    };
}

describe('AR77-285 reconcileDerivedFields 行为', () => {
    it('孤儿边/自环/重复边被清掉，relationships 重建，stats 与 centrality 对齐', async () => {
        const dc = new CharacterDeconstructor();
        const text = [
            '纪宁点头。纪宁笑道。纪宁看着余薇。',
            '余薇点头。余薇笑道。纪宁和余薇一起走了。',
            '夏皇道：“纪宁来了。”纪宁回答夏皇。',
            '纪宁走进山门。余薇跟在身后。夏皇看着他们。',
        ].join('\n');
        const characters = [
            mkChar('char_0', '纪宁', 10, 'protagonist'),
            mkChar('char_1', '余薇', 6),
            mkChar('char_2', '夏皇', 4),
        ];
        const relations = [
            { fromId: 'char_0', toId: 'char_1', type: '互动', weight: 0.9 },
            { fromId: 'char_0', toId: 'char_2', type: '互动', weight: 0.8 },
            { fromId: 'char_1', toId: 'char_2', type: '互动', weight: 0.4 },
            // 脏数据：指向已删角色
            { fromId: 'char_0', toId: 'char_99', type: '互动', weight: 0.9 },
            { fromId: 'char_98', toId: 'char_1', type: '互动', weight: 0.9 },
            // 自环
            { fromId: 'char_0', toId: 'char_0', type: '互动', weight: 0.3 },
        ];
        const dirty = {
            characters,
            mainCharacter: characters[0],
            relations,
            relationDetails: [{ fromId: 'char_0', toId: 'char_99', type: '互动', strength: 99, keyEvents: [] }],
            networkStats: { protagonistCentrality: 12, networkDensity: 9.9, hubCharacters: ['余薇', '孔至尊'], averageDegree: 2.3 },
            networkCentrality: { centrality: [{ characterName: '孔至尊' }], description: '共 26 个角色' },
            voiceFingerprint: { characters: [{ characterName: '已删角色' }], distinctness: 1, description: '旧' },
            stats: { totalCharacters: 999, mainCharacterCount: 1, avgAppearancePerCharacter: 34.94 },
        } as never;
        const out = await dc.reconcileDerivedFields(text, dirty) as any;

        // relations：只剩 3 条存活边
        expect(out.relations.length).toBe(3);
        const ids = new Set(out.characters.map((c: any) => c.id));
        for (const r of out.relations) {
            expect(ids.has(r.fromId)).toBe(true);
            expect(ids.has(r.toId)).toBe(true);
            expect(r.fromId).not.toBe(r.toId);
        }

        // relationships 重建，无已删目标
        for (const c of out.characters) {
            for (const rel of c.relationships) {
                expect(ids.has(rel.targetId)).toBe(true);
            }
        }
        expect(out.characters[0].relationships.length).toBe(2);

        // stats 与新角色表一致。
        // AR77 缺陷 302 起 reconcile 用全文重数计数：该文本 纪宁 7 次 / 余薇 5 次 / 夏皇 3 次
        expect(out.stats.totalCharacters).toBe(3);
        expect(out.stats.avgAppearancePerCharacter).toBeCloseTo((7 + 5 + 3) / 3, 1);

        // centrality / hub 不再含已删角色
        const ncNames = out.networkCentrality.centrality.map((x: any) => x.characterName);
        expect(ncNames).not.toContain('孔至尊');
        expect(ncNames.sort()).toEqual(['余薇', '夏皇', '纪宁'].sort());
        expect(out.networkStats.hubCharacters).not.toContain('孔至尊');
        // 每个 hub 都是现存角色名
        const liveNames = new Set(out.characters.map((c: any) => c.name));
        for (const hub of out.networkStats.hubCharacters) expect(liveNames.has(hub)).toBe(true);

        // relationDetails 全部指向存活角色
        for (const rd of out.relationDetails) {
            expect(ids.has(rd.fromId)).toBe(true);
            expect(ids.has(rd.toId)).toBe(true);
        }

        // voiceFingerprint 重建后不含已删角色
        for (const f of out.voiceFingerprint.characters) {
            expect(f.characterName).not.toBe('已删角色');
        }
    });
});
