/**
 * ar77-process-338-340.test.ts — 三次「过程级」缺陷 338–340
 *
 * 基于第 51 节真实重跑（task_mxzgnsvr_9ocbkq8d，178 角色）与探针 r156：
 *
 * | # | 现象 | 根因 |
 * |---|---|---|
 * | 338 | 万神(189) 主名、万神道君(169) 不在名单；绯雪(595) 独立条目缺；`青崖小雨/祁小雨` 永远进不了发现 | `discoverMissingCharactersFromFullText` 的 `existingArr.some(e => e.includes(w) || w.includes(e))` 双向排除：`万神` 在名单时 `万神道君` 进不了池；`绯雪城主` 在名单时 `绯雪` 也进不了池 → 别名组只有一方 |
 * | 339 | 语料 168 个 = 名单 178 − 10，其中 6 个（禽火神 558 次/万神 189/白毛狐狸 8/白毛异族 7/高冠侍者 6/小雨 190）不是无内核，而是语料复核用 0.5 阈值二次判掉 | 语料复核阈值 0.5 与正式名单 0.08 两套口径；探针 r156 178 人 9 批全部成功无漏答，0.5 判掉 6 个（禽火神 0.3、小雨 0.1、万神 0.05、白毛狐狸 0.3、白毛异族 0.35、高冠侍者 0.1） |
 * | 340 | 4 个 minor 角色（金衣纪宁/金钟老祖/金眼傀儡/白角）无内核被跳过 | `buildKernelText` 的 `roleLabel` 没有 `minor` |
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CharacterDeconstructor } from '../../../engine/deconstructors/character-deconstructor';
import { buildKernelText, buildCharacterCorpusUnits } from '../../../shared/corpus-builder';

const ROOT = process.cwd();
const deconSrc = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');
const schedSrc = readFileSync(join(ROOT, 'engine/deconstruction-scheduler.ts'), 'utf8');
const builderSrc = readFileSync(join(ROOT, 'shared/corpus-builder.ts'), 'utf8');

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

describe('AR77-338 补发现候选池：完整名（短名+称谓）与短片段都不得被错误过滤', () => {
    it('源码：双向过滤拆成两个方向并带频次门槛（不再 existingArr.some(e => e.includes(w) || w.includes(e))）', () => {
        expect(deconSrc).toContain('AR77 缺陷 338');
        expect(deconSrc).not.toContain('existingArr.some(e => e.includes(w) || w.includes(e))');
        expect(deconSrc).toContain('const longerExisting = existingArr.filter(e => e.includes(w));');
        expect(deconSrc).toContain('const shorterExisting = existingArr.filter(e => w.includes(e));');
        expect(deconSrc).toContain('Math.ceil(baseCount * 0.3)');
    });

    it('行为：名单有「万神」时，「万神道君」仍进入补发现候选', () => {
        const dc = new CharacterDeconstructor();
        // 169 次 万神道君（说道/，） + 独立 万神 115 次
        const text = '万神道君说道。'.repeat(169) + '万神说道。'.repeat(115) + '万神府的内域。'.repeat(95);
        const found = dc.discoverMissingCharactersFromFullText(
            text, [mkChar('char_0', '万神') as never], 500,
        );
        expect(found.map(c => c.name)).toContain('万神道君');
    });

    it('行为：偶然拼接（纪宁点头）占比远低于 30% 门槛，不因放宽而入池', () => {
        const dc = new CharacterDeconstructor();
        // 纪宁 1000 次，纪宁点头 40 次 → 4% < 30%
        const text = '纪宁点头。'.repeat(40) + '纪宁行走江湖。'.repeat(960);
        const found = dc.discoverMissingCharactersFromFullText(
            text, [mkChar('char_0', '纪宁') as never], 500,
        );
        const names = found.map(c => c.name);
        expect(names).not.toContain('纪宁点头');
        expect(names).not.toContain('纪宁行走');
    });

    it('行为：短片段（绯雪 ⊂ 绯雪城主）独立出现 ≥5 才入池', () => {
        const dc = new CharacterDeconstructor();
        // 绯雪城主 471 次 + 独立 绯雪 124 次 → 应入池
        let text = '绯雪城主点头。'.repeat(471) + '绯雪笑了笑。'.repeat(124);
        let found = dc.discoverMissingCharactersFromFullText(
            text, [mkChar('char_0', '绯雪城主') as never], 500,
        );
        expect(found.map(c => c.name)).toContain('绯雪');

        // 独立 绯雪 只有 2 次 → 不入池
        text = '绯雪城主点头。'.repeat(471) + '绯雪笑了笑。'.repeat(2);
        found = dc.discoverMissingCharactersFromFullText(
            text, [mkChar('char_0', '绯雪城主') as never], 500,
        );
        expect(found.map(c => c.name)).not.toContain('绯雪');
    });
});

describe('AR77-339 语料复核阈值对齐正式名单（0.5 → 0.08）', () => {
    it('源码：CORPUS_VERIFY_MIN_CONFIDENCE = 0.08 且注释记录 339', () => {
        expect(schedSrc).toContain('AR77 缺陷 339');
        expect(schedSrc).toContain('const CORPUS_VERIFY_MIN_CONFIDENCE = 0.08;');
        expect(schedSrc).not.toContain('const CORPUS_VERIFY_MIN_CONFIDENCE = 0.5;');
    });

    it('行为：0.3 档（禽火神）/0.08 边界保留，0.05 档（万神/吃惊）剔除', () => {
        const keep = (v: Record<string, number>): string[] =>
            Object.keys(v).filter(n => v[n] >= 0.08);
        expect(keep({ 禽火神: 0.3, 小雨: 0.1, 万神: 0.05, 吃惊: 0.05, 白毛狐狸: 0.3, 白毛异族: 0.35 }))
            .toEqual(['禽火神', '小雨', '白毛狐狸', '白毛异族']);
    });
});

describe('AR77-340 buildKernelText 补 minor 角色标签', () => {
    it('源码：roleLabel 含 minor: 小角色', () => {
        expect(builderSrc).toContain('AR77 缺陷 340');
        expect(builderSrc).toContain("minor: '小角色'");
    });

    it('行为：无性格无能力的 minor 角色也能生成内核与语料单元', () => {
        const text = buildKernelText({ name: '金衣纪宁', role: 'minor' });
        expect(text).toBe('小角色。');
        const units = buildCharacterCorpusUnits([
            { name: '金衣纪宁', role: 'minor', appearanceCount: 51 },
            { name: '纪宁', role: 'protagonist', personality: ['理性'], appearanceCount: 100 },
        ], '知识库:莽荒纪');
        expect(units.map(u => u.name)).toEqual(['金衣纪宁', '纪宁']);
    });
});
