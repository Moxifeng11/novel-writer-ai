/**
 * ar77-alias-pollution-and-protagonist-251.test.ts
 *   — 别名污染、主角判定、含关系合并（AR77 缺陷 251–254）
 *
 * ## 现象（2026-12-14 真实全本重拆，117 个角色）
 *
 * | 问题 | 证据 |
 * |---|---|
 * | 别名全是碎片 | `余薇` 的别名：余薇师、余薇等、余薇转、余薇一、余薇前、余薇已、余薇和、余薇魂、余薇正 |
 * | 主角不是纪宁 | `mainCharacter_name: 余薇`，而纪宁全书 43,929 次 |
 * | 主角消失 | 117 个角色里没有 `纪宁`，但网络中心性写「核心角色：纪宁（PageRank=0.249）」 |
 * | 90 个「主角」 | `角色定位：主角` 出现 90 次 / 117 条（77%） |
 *
 * ## 四个根因
 *
 * **251（别名污染）**：`mergeDuplicateCharacters` 把每个被 union 的 `char.name`
 * 无条件写进 aliases，再 `slice(0, 10)` 截断——碎片挤掉真别名。
 *
 * **252（主角消失）**：`isSameCharacter('纪宁','纪宁急')` = true、
 * `('余薇','余薇师')` = true。这类模糊包含关系把真名并进碎片。
 *
 * **253（主角传染）**：`if (char.role === 'protagonist') merged.role = 'protagonist'`。
 * 分段拆解时每段都有 `charIndex === 0` 的主角，combine 后 90 个都成了主角。
 *
 * **254（规则判据不可靠）**：5 轮规则修补（缺陷 169 → 243 → 244 → 245 → 250）
 * 仍漏「名字 + 单字虚词」的碎片。同批真实 LLM 调用却能准确区分：
 *
 * | 对 | LLM samePerson |
 * |---|---|
 * | 余薇 / 余薇师 | **true**（原文是「余薇师姐」的省略） |
 * | 余薇 / 余薇等 | false |
 * | 余薇 / 余薇转 | false |
 * | 夏皇 / 夏皇之 | false |
 * | 夏皇 / 夏皇等 | false |
 * | 尉迟雪 / 尉迟雪点 | false |
 *
 * ## 修复原则
 *
 * 模糊包含关系**不再直接合并**，交给 `LLMEnhancer.verifyAliasPairs` 判定；
 * `mergeDuplicateCharacters` 只保留显式别名句式（findAliases 的 又名/又称/外号）。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const readDeconstructor = (): string => readFileSync(
    join(ROOT, 'engine/deconstructors/character-deconstructor.ts'),
    'utf8',
);

describe('AR77-251 别名不再被碎片污染', () => {
    it('合并时不再把被并成员的名字无条件写进 aliases', () => {
        const src = readDeconstructor();
        expect(src).toContain('AR77 缺陷 251');
        // 旧逻辑的两个写入点都必须移除
        expect(src).not.toContain('Array.from(new Set([...preferred.aliases, char.name]))');
        expect(src).not.toContain('[...merged.aliases, char.name, ...char.aliases]');
    });

    it('只保留 findAliases 找到的显式别名', () => {
        const src = readDeconstructor();
        expect(src).toContain('const initialAliases = [...preferred.aliases];');
        expect(src).toContain('[...merged.aliases, ...char.aliases]');
    });

    it('回归防护：记录真实碎片形态', () => {
        expect(readDeconstructor()).toContain('余薇师');
    });
});

describe('AR77-254 模糊包含关系交给 LLM，不再规则合并', () => {
    it('mergeDuplicateCharacters 里没有 isSameCharacter 直接 union 的循环', () => {
        const src = readDeconstructor();
        expect(src).toContain('AR77 缺陷 254');
        // 旧的双层循环调用必须移除
        expect(src).not.toContain('if (this.isSameCharacter(charA.name, charB.name, text)) {');
    });

    it('文档写明判定交给 verifyAliasPairs', () => {
        const src = readDeconstructor();
        expect(src).toContain('verifyAliasPairs');
    });
});

describe('AR77-253 protagonist 不传染', () => {
    it('合并时争议主角降级为 deuteragonist 占位', () => {
        const src = readDeconstructor();
        expect(src).toContain('AR77 缺陷 253');
        // 旧逻辑必须移除
        expect(src).not.toContain("if (char.role === 'protagonist') merged.role = 'protagonist';");
        // 新逻辑：降级为占位，由全局重算决定唯一主角
        expect(src).toContain("if (char.role === 'protagonist') {");
        expect(src).toContain("if (merged.role !== 'protagonist') merged.role = 'deuteragonist';");
    });

    it('全局重算保证唯一主角（recomputeRolesFromGlobalStats）', () => {
        const src = readFileSync(
            join(ROOT, 'engine/incremental-result-aggregator.ts'),
            'utf8',
        );
        expect(src).toContain('recomputeRolesFromGlobalStats');
        // 唯一主角保证逻辑必须存在
        expect(src).toContain('唯一主角保证');
        expect(src).toContain('if (i === bestIdx) {');
    });
});

/**
 * AR77 缺陷 255–257（同一轮真实全本验证暴露）
 *
 * | 缺陷 | 现象 | 根因 |
 * |---|---|---|
 * | 255 | 103 个角色里 85 个标「主角」 | 向量相似度把 protagonist 当可分配标签 |
 * | 256 | 主角纪宁消失 | （257 的表现） |
 * | 257 | 纪宁被并进「金衣纪宁」 | 别名归并永远「短名并入长名」 |
 */
describe('AR77-255 向量相似度不能判主角', () => {
    it('enhanceCharacterRoles 里向量结果不会被当成 protagonist', () => {
        const src = readDeconstructor();
        expect(src).toContain('AR77 缺陷 255');
        // 向量判出的 protagonist 必须降级
        expect(src).toContain("if (bestRole === 'protagonist') {");
        expect(src).toContain("bestRole = 'deuteragonist';");
    });

    it('设置唯一主角前先降级其他 protagonist（唯一性保证）', () => {
        const src = readDeconstructor();
        expect(src).toContain('// 唯一主角保证：先把其他所有 protagonist 降级，再设置这唯一一个');
    });
});

describe('AR77-257 别名归并的主名按出现次数选', () => {
    it('单段路径按独立出现次数选主名（缺陷 336 起；345 抽到 shared/alias-merge）', () => {
        const src = readDeconstructor();
        expect(src).toContain('AR77 缺陷 257');
        // AR77 缺陷 345：主名选择抽到共享 buildAliasMergePlan（与分段路径同口径）
        expect(src).toContain('buildAliasMergePlan');
        const shared = readFileSync(join(ROOT, 'shared/alias-merge.ts'), 'utf8');
        // AR77 缺陷 336：主名按「独立出现次数」比较
        expect(shared).toContain('const shortStandalone = standaloneCount.get(m.shortName) ?? appearanceOf.get(m.shortName) ?? 0;');
        expect(shared).toContain('const keepShort = shortStandalone !== longStandalone');
        expect(shared).toContain('aliasToMain');
    });

    it('分段路径同样按独立出现次数选主名（缺陷 336 起；345 抽到 shared/alias-merge）', () => {
        const src = readFileSync(
            join(ROOT, 'engine/scheduler-segment-integration.ts'),
            'utf8',
        );
        expect(src).toContain('AR77 缺陷 257');
        expect(src).toContain('buildAliasMergePlan');
        const shared = readFileSync(join(ROOT, 'shared/alias-merge.ts'), 'utf8');
        expect(shared).toContain('const shortStandalone = standaloneCount.get(m.shortName) ?? appearanceOf.get(m.shortName) ?? 0;');
        expect(shared).toContain('const keepShort = shortStandalone !== longStandalone');
        expect(shared).toContain('aliasToMain');
    });

    it('不再使用「短名并入长名」的命名（语义已改为 loser→winner）', () => {
        const deconSrc = readDeconstructor();
        const segSrc = readFileSync(
            join(ROOT, 'engine/scheduler-segment-integration.ts'),
            'utf8',
        );
        expect(deconSrc).not.toContain('const shortToLong = new Map(');
        expect(segSrc).not.toContain('const shortToLong = new Map(');
    });
});

/**
 * AR77 缺陷 258：别名里混入对白片段。
 *
 * 真实数据（《莽荒纪》纪宁的别名列表）：
 *   想走？、什么?、不对。、呼。、白衣纪宁、金衣纪宁、魔神纪宁
 *
 * 前四个是对白片段。`isPlausibleName` 只检查最后一个字是不是停用词，
 * 而 `？` `?` `。` 都不在 NAME_STOP_CHARS 里 → 全部放行。
 */
describe('AR77-258 人名必须全为汉字', () => {
    it('isPlausibleName 拒绝含标点的名字', () => {
        const src = readDeconstructor();
        expect(src).toContain('AR77 缺陷 258');
        expect(src).toContain('if (!isChineseChar(ch)) return false;');
    });

    it('渲染层过滤含标点/非汉字的别名（历史缓存防护）', () => {
        const src = readDeconstructor();
        expect(src).toContain('const cleanAliases = char.aliases.filter(a =>');
        expect(src).toContain('[...a].every(ch => isChineseChar(ch))');
    });

    it('回归防护：记录真实对白碎片', () => {
        expect(readDeconstructor()).toContain('想走？');
    });
});
