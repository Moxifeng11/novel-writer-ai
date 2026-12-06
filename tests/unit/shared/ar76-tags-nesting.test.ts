/**
 * ar76-tags-nesting.test.ts — 实体卡 tags 四层嵌套的自愈（缺陷 116）
 *
 * 真实事故：`01-世界架构/人物/沈默.md` 的 frontmatter 是
 *   `tags: [[[[人物, nw/实体/人物]]]]`
 * 而结算模板本身写的是 `tags: [人物, nw/实体/人物]` —— 说明是某条写入路径
 * 把「已经是 YAML 数组字面量的字符串」再当数组元素包了一层，反复写入层层累积。
 *
 * 影响：`getTags()` 返回嵌套数组，所有依赖标签的扫描（实体归类、看板生成、
 * wiki-link 迁移、关系同步）全部失效。
 *
 * 契约：
 *   - 读侧 `Frontmatter#getTags()` 递归展平，任意深度嵌套都能还原；
 *   - 写侧 `setFrontmatterArray()` 归一化输入，不再产生新嵌套；
 *   - 正常扁平数组/字符串不受影响。
 */
import { describe, expect, it } from 'vitest';
import { Frontmatter } from '../../../engine/repository/domain/value-objects/frontmatter';
import { setFrontmatterArray } from '../../../shared/frontmatter';

describe('读侧：getTags 展平嵌套', () => {
    it('四层嵌套还原成扁平数组', () => {
        const fm = Frontmatter.from({ tags: [[[['人物', 'nw/实体/人物']]]] });
        expect(fm.getTags()).toEqual(['人物', 'nw/实体/人物']);
    });

    it('YAML 残留字符串也能解析（带方括号/引号/逗号）', () => {
        const fm = Frontmatter.from({ tags: ['["人物", "nw/实体/人物"]'] });
        expect(fm.getTags()).toEqual(['人物', 'nw/实体/人物']);
    });

    it('正常扁平数组不受影响', () => {
        const fm = Frontmatter.from({ tags: ['人物', 'nw/实体/人物'] });
        expect(fm.getTags()).toEqual(['人物', 'nw/实体/人物']);
    });

    it('逗号分隔字符串仍可用（旧口径）', () => {
        const fm = Frontmatter.from({ tags: '人物, nw/实体/人物' });
        expect(fm.getTags()).toEqual(['人物', 'nw/实体/人物']);
    });

    it('去重且保留顺序', () => {
        const fm = Frontmatter.from({ tags: ['人物', ['人物', 'nw/实体/人物']] });
        expect(fm.getTags()).toEqual(['人物', 'nw/实体/人物']);
    });

    it('空值返回空数组', () => {
        expect(Frontmatter.from({}).getTags()).toEqual([]);
        expect(Frontmatter.from({ tags: [] }).getTags()).toEqual([]);
        expect(Frontmatter.from({ tags: null }).getTags()).toEqual([]);
    });
});

describe('写侧：setFrontmatterArray 不再产生嵌套', () => {
    const doc = `---\ntags: [人物]\n姓名: 沈默\n---\n\n# 沈默\n`;

    it('传入嵌套数组时落盘为扁平 JSON 数组', () => {
        const out = setFrontmatterArray(doc, 'tags', [[['人物', 'nw/实体/人物']]] as unknown as string[]);
        expect(out).toContain('tags: ["人物","nw/实体/人物"]');
        expect(out).not.toContain('[[[');
    });

    it('传入带 YAML 残留的字符串时归一化', () => {
        const out = setFrontmatterArray(doc, 'tags', ['["人物", "nw/实体/人物"]']);
        expect(out).toContain('tags: ["人物","nw/实体/人物"]');
    });

    it('覆盖已有的四层嵌套坏值', () => {
        const broken = `---\ntags: [[[[人物, nw/实体/人物]]]]\n姓名: 沈默\n---\n\n# 沈默\n`;
        const out = setFrontmatterArray(broken, 'tags', ['人物', 'nw/实体/人物']);
        expect(out).toContain('tags: ["人物","nw/实体/人物"]');
        expect(out).not.toContain('[[[[');
    });

    it('正常扁平输入行为不变', () => {
        const out = setFrontmatterArray(doc, 'tags', ['人物', 'nw/实体/人物']);
        expect(out).toContain('tags: ["人物","nw/实体/人物"]');
    });
});
