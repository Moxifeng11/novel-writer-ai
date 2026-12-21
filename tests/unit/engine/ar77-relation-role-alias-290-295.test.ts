/**
 * ar77-relation-role-alias-290-295.test.ts — 重跑 146 角色报告暴露的 6 个新缺陷
 *
 * 基于 task_mxwffeno_yrd07zvf（《莽荒纪》人设，146 角色）的现场数据：
 *
 * | # | 现象 | 根因 |
 * |---|---|---|
 * | 290 | 129 条关系里 **125 条「互动」**（96.9%） | 分块统计走 Worker 无 llmEnhancer，analyzeRelations 的 LLM 关系判定被跳过；combine 后没补 |
 * | 291 | 关系强度 **600%**；同一对出现 A→B 与 B→A 两条；同对同时「师兄」+「互动」 | 合并按有向 `fromId->toId::type` 去重，权重跨段直接相加 |
 * | 292 | 146 角色 = 1 主角 + 145「小角色」；143「路人角色」 | role/importance 用 value/top 线性归一化，主角 26160 vs 第二名 1258 → 其余全贴近 0 |
 * | 293 | 关系历史满是「暧昧→情侣」（孟俊↔孟忻 等毫无恋爱证据的配对） | extractRelationHistory 取 ±120 字窗口，窗口内含两名字 + 关键词即命中 |
 * | 294 | 纪宁别名数据层仍有「想走？/什么?/不对。/呼。」 | findAliases 的 `“[^”]+”.*?即NAME` 正则跨句匹配「纪宁当即」，且不过滤标点 |
 * | 295 | 语料 97 条里 72 条能力含「才能」（「如此才能」「才能真正」） | generic 预设 abilityKeywords 含「才能/能力」元词；「XX才能」判据不区分名词与副词「才+能」 |
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CharacterDeconstructor } from '../../../engine/deconstructors/character-deconstructor';
import { IncrementalResultAggregator } from '../../../engine/incremental-result-aggregator';
import {
    computeCharacterScoreTops,
    computeCharacterRoleScore,
    computeCharacterImportanceScores,
    logNormalize,
    roleFromScore,
} from '../../../shared/character-scoring';

const ROOT = process.cwd();
const deconSrc = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');
const segSrc = readFileSync(join(ROOT, 'engine/scheduler-segment-integration.ts'), 'utf8');
const aggSrc = readFileSync(join(ROOT, 'engine/incremental-result-aggregator.ts'), 'utf8');

describe('AR77-290 合并后 LLM 关系类型复核', () => {
    it('CharacterDeconstructor 有 refineRelationTypesWithLLM 与均匀采样上下文', () => {
        expect(deconSrc).toContain('AR77 缺陷 290');
        expect(deconSrc).toContain('async refineRelationTypesWithLLM(');
        expect(deconSrc).toContain('private collectPairContextsEvenly(');
    });

    it('verifyCombinedCharacters 在归并/重算后调用 refineRelationTypesWithLLM', () => {
        expect(segSrc).toContain('AR77 缺陷 290');
        expect(segSrc).toContain('dc.refineRelationTypesWithLLM(');
        expect(segSrc).toContain('合并后关系类型复核开始');
    });

    it('行为：LLM 判出「恋人/母亲」后写回 relations 与 character.relationships', async () => {
        const dc = new CharacterDeconstructor();
        const text = '纪宁和余薇结为道侣。纪宁的母亲是尉迟雪。';
        const result = {
            characters: [
                { id: 'char_0', name: '纪宁', aliases: [], role: 'protagonist', appearanceCount: 100, mentionCount: 100, relationships: [{ targetId: 'char_1', targetName: '余薇', type: '互动' }, { targetId: 'char_2', targetName: '尉迟雪', type: '互动' }], personality: [], abilities: [], growthStages: [] },
                { id: 'char_1', name: '余薇', aliases: [], role: 'minor', appearanceCount: 50, mentionCount: 50, relationships: [{ targetId: 'char_0', targetName: '纪宁', type: '互动' }], personality: [], abilities: [], growthStages: [] },
                { id: 'char_2', name: '尉迟雪', aliases: [], role: 'minor', appearanceCount: 30, mentionCount: 30, relationships: [{ targetId: 'char_0', targetName: '纪宁', type: '互动' }], personality: [], abilities: [], growthStages: [] },
            ],
            relations: [
                { fromId: 'char_0', toId: 'char_1', type: '互动', weight: 0.9 },
                { fromId: 'char_0', toId: 'char_2', type: '互动', weight: 0.8 },
            ],
            relationDetails: [
                { fromId: 'char_0', toId: 'char_1', type: '互动', strength: 1, keyEvents: [] },
            ],
            stats: { totalCharacters: 3, mainCharacterCount: 1, avgAppearancePerCharacter: 1 },
        } as never;
        const enhancer = {
            classifyRelationsWithLLM: async () => new Map([
                [0, { relation: '恋人', confidence: 0.95 }],
                [1, { relation: '母亲', confidence: 0.9 }],
            ]),
        } as never;
        const out = await dc.refineRelationTypesWithLLM(text, result, enhancer) as any;
        const rel = (a: string, b: string): any => out.relations.find((r: any) =>
            (r.fromId === a && r.toId === b) || (r.fromId === b && r.toId === a));
        expect(rel('char_0', 'char_1').type).toBe('恋人');
        expect(rel('char_0', 'char_2').type).toBe('母亲');
        expect(out.characters.find((c: any) => c.id === 'char_0').relationships.map((x: any) => x.type)).toContain('恋人');
        expect(out.characters.find((c: any) => c.id === 'char_1').relationships.map((x: any) => x.type)).toContain('恋人');
        expect(out.relationDetails[0].type).toBe('恋人');
    });
});

describe('AR77-291 无向对去重 + 权重封顶 1', () => {
    it('聚合器 mergeCharacterRelations 无向合并并封顶', () => {
        expect(aggSrc).toContain('AR77 缺陷 291');
        expect(aggSrc).toContain('const pairKey = (a: string, b: string): string =>');
        expect(aggSrc).toContain('Math.min(1, Math.max(0, Number(rel.weight ?? 0)))');
    });

    it('reconcileDerivedFields 同样无向合并 + 封顶', () => {
        expect(deconSrc).toContain('const pairKeyOf = (a: string, b: string): string =>');
        expect(deconSrc).toContain('&& r.type !== \'互动\'');
    });

    it('行为：A→B 与 B→A 合并成一条，权重不超 1，类型优先具体关系', () => {
        const agg = new IncrementalResultAggregator();
        const seg = (relations: any[]) => ({
            characters: [
                { name: '甲', aliases: [], appearanceCount: 100, mentionCount: 100, relationships: [], role: 'minor', personality: [], abilities: [], growthStages: [] },
                { name: '乙', aliases: [], appearanceCount: 80, mentionCount: 80, relationships: [], role: 'minor', personality: [], abilities: [], growthStages: [] },
            ],
            relations,
            stats: { totalCharacters: 2, mainCharacterCount: 1, avgAppearancePerCharacter: 0 },
        });
        agg.addSegmentResult('character', seg([
            { fromId: 'char_0', toId: 'char_1', type: '互动', weight: 0.6 },
        ]) as never, 0, 2);
        agg.addSegmentResult('character', seg([
            { fromId: 'char_1', toId: 'char_0', type: '师兄', weight: 0.7 },
        ]) as never, 1, 2);
        const combined = agg.getPartialResult('character')?.combinedResult as any;
        expect(combined.relations.length).toBe(1);
        expect(combined.relations[0].type).toBe('师兄');
        expect(combined.relations[0].weight).toBeLessThanOrEqual(1);
    });
});

describe('AR77-292 角色评分改对数刻度', () => {
    it('shared/character-scoring 提供对数归一化与共享评分', () => {
        expect(logNormalize(1258, 26160)).toBeGreaterThan(0.5);
        expect(logNormalize(0, 100)).toBe(0);
        expect(logNormalize(100, 100)).toBe(1);
        expect(roleFromScore(0.5)).toBe('deuteragonist');
        expect(roleFromScore(0.3)).toBe('supporting');
        expect(roleFromScore(0.05)).toBe('minor');
    });

    it('聚合器与拆解器都改用共享对数评分', () => {
        expect(aggSrc).toContain('computeCharacterScoreTops');
        expect(aggSrc).toContain('computeCharacterRoleScore');
        expect(aggSrc).toContain('computeCharacterImportanceScores');
        expect(deconSrc).toContain('computeCharacterRoleScore(c, tops)');
        expect(deconSrc).toContain('computeCharacterImportanceScores(c, topsWithRelations)');
    });

    it('行为：主角 26160 次、第二名 1258 次时，第二名不再塌缩成 minor', () => {
        // 复现《莽荒纪》分布：1 个主角 + 若干配角
        const rows = [
            { appearanceCount: 26160, dialogueCount: 1501, perspectiveCount: 390, keyEventCount: 2861, relationships: new Array(29).fill(0) },
            { appearanceCount: 1258, dialogueCount: 61, perspectiveCount: 13, keyEventCount: 165, relationships: new Array(16).fill(0) },
            { appearanceCount: 1116, dialogueCount: 106, perspectiveCount: 12, keyEventCount: 167, relationships: new Array(10).fill(0) },
            { appearanceCount: 300, dialogueCount: 20, perspectiveCount: 2, keyEventCount: 30, relationships: new Array(4).fill(0) },
            { appearanceCount: 20, dialogueCount: 1, perspectiveCount: 0, keyEventCount: 1, relationships: [] },
        ];
        const tops = computeCharacterScoreTops(rows);
        const scores = rows.map(r => computeCharacterRoleScore(r, tops));
        expect(scores[0]).toBeCloseTo(1, 5);
        expect(roleFromScore(scores[1])).toBe('deuteragonist');
        expect(roleFromScore(scores[2])).toBe('deuteragonist');
        expect(roleFromScore(scores[4])).toBe('minor');

        const imp = rows.map(r => computeCharacterImportanceScores(r, tops));
        expect(imp[0].tier).toBe('protagonist');
        expect(imp[1].tier).not.toBe('extra');
        expect(imp[2].tier).not.toBe('extra');
    });
});

describe('AR77-293 关系历史改句子+紧邻判据', () => {
    it('源码记录 293 并改用句子边界 + 紧邻窗口', () => {
        expect(deconSrc).toContain('AR77 缺陷 293');
        expect(deconSrc).toContain('HISTORY_MAX_GAP');
        expect(deconSrc).toContain('nearestGap');
        expect(deconSrc).not.toContain('const contextWindow = 120;\n        for (const { keyword, from, to } of changeEvents)');
    });

    it('行为：同场景无紧邻的两人不再产出「暧昧→情侣」；真实紧邻句保留', () => {
        const dc: any = new CharacterDeconstructor();
        const text = [
            '孟俊在城里喝茶，忽然想到孟忻还在山上。',
            '他们两个都很喜欢热闹，孟俊和孟忻一前一后走了出去。',
            '纪宁和余薇结为道侣。',
        ].join('\n\n');
        const h1 = dc.extractRelationHistory(text, '孟俊', '孟忻', text.length);
        expect(h1.some((h: any) => h.toType === '情侣')).toBe(false);
        const h2 = dc.extractRelationHistory(text, '纪宁', '余薇', text.length);
        expect(h2.some((h: any) => h.toType === '情侣')).toBe(true);
    });
});

describe('AR77-294 findAliases 收紧正则 + 汉字过滤', () => {
    it('源码有同句限定与 isAliasName 汉字过滤', () => {
        expect(deconSrc).toContain('AR77 缺陷 294');
        expect(deconSrc).toContain('const isAliasName = (a: string): boolean =>');
        expect(deconSrc).toContain('(?:即|即是)');
    });

    it('行为：对白碎片「想走？」不再成为别名，真别名保留', () => {
        const dc: any = new CharacterDeconstructor();
        const text = '“想走？”一直和巴蛇近身厮杀的纪宁当即一声大吼。“什么?”随即纪宁暗自叹息。“不对。”纪宁看着远处。“呼。”纪宁吐出一口气。';
        expect(dc.findAliases(text, '纪宁')).toEqual([]);
        const real = '纪宁，又名“石头”，是好人。';
        expect(dc.findAliases(real, '纪宁')).toEqual(['石头']);
    });
});

describe('AR77-295 能力词去元词 + 「XX才能」区分名词/副词', () => {
    it('generic 预设不再包含「才能/能力」元词', () => {
        const generic = JSON.parse(readFileSync(join(ROOT, 'engine/genre/genre-presets/generic.genre.json'), 'utf8'));
        expect(generic.abilityKeywords).not.toContain('才能');
        expect(generic.abilityKeywords).not.toContain('能力');
        expect(generic.abilityKeywords).toContain('擅长');
    });

    it('「XX才能」只有名词用法才提取（名词后接标点/和/的；副词后接动词跳过）', async () => {
        const dc: any = new CharacterDeconstructor();
        const nounSentence = '帝林展现出了卓越的军事才能。';
        expect(dc.extractAbilityName(nounSentence, '才能')).toBe('军事才能');
        const advSentence = '如此才能长久，纪宁才能维持冷静。';
        expect(dc.extractAbilityName(advSentence, '才能')).toBe('');
    });
});
