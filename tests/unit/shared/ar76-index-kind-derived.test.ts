/**
 * ar76-index-kind-derived.test.ts — 派生文件必须在「类别」层也被排除（AR76 缺陷 119 其二）
 *
 * ## 为什么这个测试必须存在
 *
 * 真实运行时验证发现：只修 `typeFromPath()` 不足以让「出场记录」从设定实体图消失。
 * 链条是：
 *   1. `extractIndexFields()` 用 `typeFromPath()` 算 `type` → 修好后为 `other` ✅
 *   2. `inferIndexKind()` 仍按路径片段算 `kind` → `01-世界架构/人物/出场记录.md`
 *      因「人物」目录被判成 `character` ❌
 *   3. `cardTypeOf()` = `entry.type ? ENTITY_TO_CARD[type] : KIND_TO_TYPE[kind]`
 *      —— `'other'` 不在 `ENTITY_TO_CARD`，于是 return null？不，`'other'` 是**真值**，
 *      查表得到 undefined，`?? ` 只是 nullish 兜底……实际代码是
 *      `if (entry.type) return ENTITY_TO_CARD[entry.type] ?? null;` → 返回 null（对了）
 *
 * 但实测设定实体图里仍有「出场记录」卡，说明上游 `fields.type` 可能为空字符串
 * 或索引来自旧构建。无论如何，「kind 层没有排除派生文件」本身就是一个真实缺口：
 * 任何依赖 `kind` 的消费方（`entriesOfKind()`、统计、看板）都会把派生文件算进去。
 *
 * 这里把 `inferIndexKind` 与 `buildProjectIndex` 两条路径都锁死。
 */
import { describe, it, expect } from 'vitest';
import { inferIndexKind, buildProjectIndex, isDerivedOrTemplateFile } from '@/shared/project-index-model';

const PROJECT = '长篇小说/归墟执灯录';

describe('AR76：inferIndexKind 排除派生 / 模板文件', () => {
    it('人物目录下的出场记录不算 character', () => {
        expect(inferIndexKind(`${PROJECT}/01-世界架构/人物/出场记录.md`)).toBe('other');
    });

    it('00-系统模板下的模板文件不算 setting', () => {
        expect(inferIndexKind(`${PROJECT}/00-系统模板/世界观模板.md`)).toBe('other');
        expect(inferIndexKind(`${PROJECT}/00-系统模板/文笔风格模板.md`)).toBe('other');
    });

    it('世界架构根下的文笔风格模板不算 setting', () => {
        expect(inferIndexKind(`${PROJECT}/01-世界架构/文笔风格模板.md`)).toBe('other');
    });

    it('派生看板不算实体类别', () => {
        expect(inferIndexKind(`${PROJECT}/04-项目总控/时间线看板.md`)).toBe('other');
        expect(inferIndexKind(`${PROJECT}/04-项目总控/伏笔库.md`)).toBe('other');
        expect(inferIndexKind(`${PROJECT}/04-项目总控/承诺账本.md`)).toBe('other');
    });

    it('真实实体卡不受影响', () => {
        expect(inferIndexKind(`${PROJECT}/01-世界架构/人物/沈默.md`)).toBe('character');
        expect(inferIndexKind(`${PROJECT}/01-世界架构/地点/归墟渊.md`)).toBe('location');
        expect(inferIndexKind(`${PROJECT}/01-世界架构/势力/沈家.md`)).toBe('faction');
        expect(inferIndexKind(`${PROJECT}/01-世界架构/物品/残灯.md`)).toBe('item');
    });
});

describe('AR76：buildProjectIndex 的 type 与 kind 同时排除派生文件', () => {
    it('出场记录：type 与 kind 都不进实体类别', () => {
        const index = buildProjectIndex(PROJECT, [
            { path: `${PROJECT}/01-世界架构/人物/出场记录.md`, name: '出场记录', size: 100, mtime: 1 },
            { path: `${PROJECT}/01-世界架构/人物/沈默.md`, name: '沈默', size: 100, mtime: 1 },
        ]);

        const derived = index.entries.find(e => e.path.includes('出场记录'));
        const real = index.entries.find(e => e.path.includes('沈默'));

        expect(derived?.kind).toBe('other');
        expect(derived?.type).toBe('other');
        expect(real?.kind).toBe('character');
    });

    it('带 tags 的派生文件仍被排除（标签不能覆盖派生判据）', () => {
        const index = buildProjectIndex(PROJECT, [{
            path: `${PROJECT}/00-系统模板/世界观模板.md`,
            name: '世界观模板',
            size: 100,
            mtime: 1,
            fields: { tags: ['世界观'] },
        }]);

        expect(index.entries[0].kind).toBe('other');
        expect(index.entries[0].type).toBe('other');
    });
});

describe('AR76：isDerivedOrTemplateFile 三组判据', () => {
    it('精确名 / 关键词 / 路径段 任一命中即排除', () => {
        expect(isDerivedOrTemplateFile(`${PROJECT}/x/信息债看板.md`, '信息债看板')).toBe(true);
        expect(isDerivedOrTemplateFile(`${PROJECT}/x/某模板.md`, '某模板')).toBe(true);
        expect(isDerivedOrTemplateFile(`${PROJECT}/00-系统模板/任意名.md`, '任意名')).toBe(true);
        expect(isDerivedOrTemplateFile(`${PROJECT}/.pending/任意名.md`, '任意名')).toBe(true);
    });

    it('普通实体卡不误伤', () => {
        expect(isDerivedOrTemplateFile(`${PROJECT}/01-世界架构/人物/阿福.md`, '阿福')).toBe(false);
        expect(isDerivedOrTemplateFile(`${PROJECT}/01-世界架构/设定库/修炼体系.md`, '修炼体系')).toBe(false);
    });
});
