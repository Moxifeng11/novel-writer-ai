/**
 * ar77-reconcile-derived-285.test.ts — 过滤后必须重算派生字段（AR77 缺陷 285）
 *
 * ## 现象（用户指出：是否用了旧数据判断）
 *
 * 检查缓存中的最终 164 角色结果，确认**名单是新的、派生字段全是旧的**：
 *
 * | 字段 | 缓存中的值 | 应为 |
 * |---|---|---|
 * | `characters` | 164 | ✅ 新名单 |
 * | `relations` | 2296（2143 条两端已不在名单） | 仅存活边 153 |
 * | `character.relationships` | 2712 个指向已删角色 | 过滤后重建 |
 * | `relationDetails` | 30 条（25 条孤儿，char_12 ↔ char_17） | 按新名单重建 |
 * | `networkCentrality` | 26 个角色（最后一段） | 164 个角色 |
 * | `hubCharacters` | 余薇、孔至尊、白衣纪宁 | 仅现存角色 |
 * | `stats.avgAppearancePerCharacter` | 34.94 | 258.96（42470/164） |
 *
 * ## 根因
 *
 * 1. `combineCharacterResults` 用 `...results[results.length - 1]` 直接继承
 *    **最后一个分块**的 networkStats / networkCentrality / relationDetails。
 * 2. `verifyCombinedCharacters` 过滤角色后没有重算任何派生字段。
 *
 * ## 修复
 *
 * `CharacterDeconstructor.reconcileDerivedFields(text, result)`：
 * 重算 relations / relationships / relationDetails / networkStats /
 * networkCentrality / voiceFingerprint / importance / stats。
 * `verifyCombinedCharacters` 在角色名单变化后调用它。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const deconSrc = readFileSync(
    join(ROOT, 'engine/deconstructors/character-deconstructor.ts'),
    'utf8',
);
const segSrc = readFileSync(join(ROOT, 'engine/scheduler-segment-integration.ts'), 'utf8');
const wmSrc = readFileSync(join(ROOT, 'engine/deconstruction-worker-manager.ts'), 'utf8');

describe('AR77-285 reconcileDerivedFields 实现', () => {
    it('CharacterDeconstructor 有 reconcileDerivedFields 方法', () => {
        expect(deconSrc).toContain('AR77 缺陷 285');
        expect(deconSrc).toContain('async reconcileDerivedFields(');
    });

    it('relations 只保留两端存活的边、去自环', () => {
        expect(deconSrc).toContain('if (!idSet.has(r.fromId) || !idSet.has(r.toId)) continue;');
        expect(deconSrc).toContain('if (r.fromId === r.toId) continue;');
    });

    it('character.relationships 从存活 relations 重建', () => {
        expect(deconSrc).toContain('for (const c of characters) c.relationships = [];');
        expect(deconSrc).toContain('targetId: b.id, targetName: b.name, type: r.type');
    });

    it('重算 networkStats / networkCentrality / voiceFingerprint / stats', () => {
        const idx = deconSrc.indexOf('async reconcileDerivedFields(');
        // AR77 缺陷 296-301 后函数变长：取到下一个方法声明为止，避免固定窗口截断断言
        const nextMethod = deconSrc.indexOf('private recomputeRolesForReconciledList(', idx);
        const block = deconSrc.slice(idx, nextMethod > idx ? nextMethod : idx + 12000);
        expect(block).toContain('this.calculateNetworkStats(characters, liveRelations)');
        expect(block).toContain('this.analyzeNetworkCentrality(text, paragraphs, characters)');
        expect(block).toContain('this.analyzeVoiceFingerprint(text, characters)');
        expect(block).toContain('this.calculateStats(characters)');
    });

    it('主名从新的 protagonist 取', () => {
        expect(deconSrc).toContain("characters.find(c => c.role === 'protagonist') ?? result.mainCharacter");
    });
});

describe('AR77-285 verifyCombinedCharacters 调用重算', () => {
    it('名单变化后调用 reconcileDerivedFields', () => {
        expect(segSrc).toContain('AR77 缺陷 285');
        // AR77 缺陷 332：调用改为多行并传入 { minAppearances: 5 }
        expect(segSrc).toContain('dc.reconcileDerivedFields(');
        expect(segSrc).toContain('{ minAppearances: 5 }');
        expect(segSrc).toContain('const changed = finalChars.length !== originalCount');
    });

    it('重算前打 warn 日志（可观测）', () => {
        expect(segSrc).toContain('重算派生字段（${originalCount} → ${finalChars.length} 个角色）');
    });

    it('重算失败不崩任务', () => {
        const idx = segSrc.indexOf('AR77 缺陷 285');
        const block = segSrc.slice(idx, idx + 6000);
        expect(block).toContain('派生字段重算失败，保留原统计值');
    });

    it('workerManager 暴露 getCharacterDeconstructor', () => {
        expect(wmSrc).toContain('getCharacterDeconstructor(): CharacterDeconstructor | null');
    });
});
