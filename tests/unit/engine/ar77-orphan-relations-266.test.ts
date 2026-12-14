/**
 * ar77-orphan-relations-266.test.ts — 孤儿关系边（AR77 缺陷 266–268）
 *
 * ## 现象（2026-12-14 全本报告）
 *
 * | 指标 | 修复 261 前 | 修复 261 后 |
 * |---|---|---|
 * | 角色数 | 175 | **499** |
 * | 关系数 | 1162 | **2296** |
 * | 孤儿边 | 258 | **1035** |
 *
 * 关键枢纽仍然写「余薇、孔至尊、白衣纪宁」——孔至尊不在角色表。
 * 关系表渲染成 `| 金剑 | - | 互动 | 100% |`。
 *
 * ## 缺陷 266：原地改 id 破坏了跨轮次一致性
 *
 * `combineCharacterResults` 被 `addSegmentResult` **反复调用**（每加一段重算一次）。
 * 我的 261 修复里 `characters[i].id = \`char_${i}\`` 原地修改了 `merged` 里的对象，
 * 下一轮 combine 时那些对象 id 已变成全局序号，而新一段的 `segIdToName`
 * 记的是段内局部 id —— 两边对不上，**所有关系都成孤儿**。
 *
 * 修法：输出时复制对象再赋新 id，`merged` 保持原样。
 *
 * ## 缺陷 267：渲染层不过滤孤儿边
 *
 * `toChar?.name || '-'` 把脏数据直接摆给用户。
 *
 * ## 缺陷 268：度统计给不存在的 id 建条目
 *
 * `degreeMap.set(rel.fromId, ...)` 无条件写入 → `hubCharacters` 捞出已删除角色。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const aggSrc = readFileSync(join(ROOT, 'engine/incremental-result-aggregator.ts'), 'utf8');
const deconSrc = readFileSync(
    join(ROOT, 'engine/deconstructors/character-deconstructor.ts'),
    'utf8',
);

describe('AR77-266 不原地改 merged 里的 id', () => {
    it('输出时复制对象再赋新 id', () => {
        expect(aggSrc).toContain('AR77 缺陷 261/266');
        expect(aggSrc).toContain('const characters = sortedEntries.map(([, c], i) => ({ ...c, id: `char_${i}` }));');
    });

    it('旧的原地改法必须移除', () => {
        expect(aggSrc).not.toContain('characters[i].id = `char_${i}`;');
    });

    it('单次排序同时驱动 characters 与 key 映射（避免错位）', () => {
        expect(aggSrc).toContain('const sortedEntries = Array.from(merged.entries())');
        expect(aggSrc).toContain('sortedEntries.forEach(([key], i) => {');
    });

    it('关系重映射用复制后的新角色表', () => {
        expect(aggSrc).toContain('keyToNewChar.set(key, characters[i]);');
        expect(aggSrc).toContain('keyToNewChar,');
    });

    it('注释记录 1035 条孤儿边的真实数据', () => {
        expect(aggSrc).toContain('1035 条');
    });
});

describe('AR77-267 渲染层过滤孤儿边', () => {
    it('渲染前用 charById 过滤', () => {
        expect(deconSrc).toContain('AR77 缺陷 267');
        expect(deconSrc).toContain('const liveRelations = result.relations.filter(');
        expect(deconSrc).toContain('charById.has(r.fromId) && charById.has(r.toId)');
    });

    it('不再输出 `-` 占位', () => {
        expect(deconSrc).not.toContain("fromChar?.name || '-'");
    });
});

describe('AR77-268 度统计只算有效边', () => {
    it('degreeMap 写入前检查两端存在', () => {
        expect(deconSrc).toContain('AR77 缺陷 268');
        expect(deconSrc).toContain('if (!degreeMap.has(rel.fromId) || !degreeMap.has(rel.toId)) continue;');
    });

    it('密度用有效边数（不是原始关系数）', () => {
        expect(deconSrc).toContain('const networkDensity = this.round2((edgeCount / maxPossibleEdges) * 100);');
    });

    it('注释记录关键枢纽输出不存在角色的真实案例', () => {
        expect(deconSrc).toContain('孔至尊');
    });
});
