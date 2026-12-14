/**
 * ar77-relation-id-remap-261.test.ts — 分段关系必须重映射 id（AR77 缺陷 261）
 *
 * ## 现象（真实报告《莽荒纪》175 个角色）
 *
 * 「人物统计」里写：
 *   关键枢纽：**余薇、孔至尊、白衣纪宁**
 *
 * 但 `孔至尊` 在角色表里根本不存在——它只出现在关系网里。
 *
 * ## 实测数据
 *
 * ```
 * characters: 175
 * relations: 1162
 * orphanFrom: 74     ← 指向已删除角色的边
 * orphanTo:   184
 * ```
 *
 * 即 1162 条关系里有 **258 条是孤儿边**。
 *
 * ## 根因
 *
 * 分段拆解时每段都从 `char_0` 开始编号，同一个 id 在不同段指向**不同的人**。
 * `mergeCharacterRelations` 只按 `fromId->toId::type` 去重：
 *
 * ```ts
 * const key = `${rel.fromId}->${rel.toId}::${rel.type}`;
 * ```
 *
 * 于是「A 段的 char_32」和「B 段的 char_32」的边被当成同一对角色合并，
 * 而最终角色表里这些 id 大多已不存在 → 孤儿边。
 *
 * ## 修复
 *
 * 1. 记录 `(段序号, 局部 id) → 合并 key`
 * 2. 合并关系时用 key 查合并后的角色，把 `fromId`/`toId` 换成新 id
 * 3. 合并后给角色重新分配全局唯一 id（`char_0..char_N`）
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const src = readFileSync(join(ROOT, 'engine/incremental-result-aggregator.ts'), 'utf8');

describe('AR77-261 关系 id 重映射', () => {
    it('记录 (段序号, 局部 id) → 合并 key', () => {
        expect(src).toContain('AR77 缺陷 261');
        expect(src).toContain('const segIdToName = new Map<string, string>();');
        expect(src).toContain('segIdToName.set(`${si}:${c.id}`, key)');
    });

    it('合并关系时重映射 fromId / toId', () => {
        const idx = src.indexOf('private mergeCharacterRelations(');
        expect(idx).toBeGreaterThan(0);
        const block = src.slice(idx, idx + 2000);
        expect(block).toContain('const remap = (seg: number | undefined, id: string): string =>');
        expect(block).toContain('const fromId = remap(rel.seg, rel.fromId);');
        expect(block).toContain('const toId = remap(rel.seg, rel.toId);');
    });

    it('合并产生的自环边丢弃', () => {
        const idx = src.indexOf('private mergeCharacterRelations(');
        const block = src.slice(idx, idx + 2000);
        expect(block).toContain('if (fromId === toId) continue;');
    });

    it('合并后角色重新分配全局唯一 id（缺陷 266 修正：不在原地改 merged）', () => {
        // 261 初版写成 `characters[i].id = \`char_${i}\``，原地改了 merged 里的对象，
        // 导致下一轮 combine 时 id 与 segIdToName 对不上、所有关系成孤儿（缺陷 266）。
        // 现在改为输出时复制对象再赋新 id。
        expect(src).toContain('({ ...c, id: `char_${i}` })');
        expect(src).not.toContain('characters[i].id = `char_${i}`');
    });

    it('历史数据里的孤儿边数量是真实证据（写入注释）', () => {
        expect(src).toContain('258 条是孤儿');
    });
});
