/**
 * ar77-broken-flow-sequence.test.ts — 非法 flow sequence 自愈（AR77 缺陷 130）
 *
 * ## 真实复现
 *
 * 真实项目 `01-世界架构/人物/沈默.md` 的 frontmatter 是：
 * ```
 * tags: [["人物", "\"nw/实体/人物\""]]
 * ```
 *
 * Obsidian 解析时报：
 * ```
 * Flow sequence in block collection must be sufficiently indented and end with a ]
 * at line 2, column 1
 * ```
 *
 * 后果不是「标签读不出来」这么轻：**该文件的任何 frontmatter 写入都会抛错**。
 * 真实表现是轻结算对该角色永久 `lightPartial`（阿福更新成功、沈默失败），
 * 用户只看到「部分更新失败」却不知为何。
 *
 * 这类畸形只可能来自旧版写入器（把「已经是数组字面量的字符串」再包一层），
 * 语义等价于扁平标签数组，可以安全重建为合法 YAML。
 */
import { describe, expect, it } from 'vitest';
import { repairBrokenFlowSequences } from '@/shared/file-system-port';

describe('AR77：非法 flow sequence 自愈', () => {
    it('真实坏数据：嵌套数组 + 转义引号 → 重建为块列表', () => {
        const text = [
            '---',
            'tags: [["人物", "\\"nw/实体/人物\\""]]',
            '姓名: 沈默',
            '---',
            '',
            '# 沈默',
        ].join('\n');

        const fixed = repairBrokenFlowSequences(text);

        expect(fixed).toContain('tags:\n  - 人物\n  - nw/实体/人物');
        expect(fixed).toContain('姓名: 沈默');
        expect(fixed).not.toContain('[[');
    });

    it('合法 flow sequence 不动（避免误伤正常数据）', () => {
        const text = ['---', 'tags: ["人物","nw/实体/人物"]', '姓名: 沈默', '---'].join('\n');
        expect(repairBrokenFlowSequences(text)).toBe(text);
    });

    it('块列表形态不动', () => {
        const text = ['---', 'tags:', '  - 人物', '  - nw/实体/人物', '---'].join('\n');
        expect(repairBrokenFlowSequences(text)).toBe(text);
    });

    it('坏数据里其它字段原样保留', () => {
        const text = [
            '---',
            'tags: [["人物", "\\"nw/实体/人物\\""]]',
            '姓名: 沈默',
            '当前状态: 膝盖旧伤崩裂渗血',
            '---',
        ].join('\n');

        const fixed = repairBrokenFlowSequences(text);
        expect(fixed).toContain('姓名: 沈默');
        expect(fixed).toContain('当前状态: 膝盖旧伤崩裂渗血');
    });

    it('CRLF 正文保持 CRLF', () => {
        const text = ['---', 'tags: [["人物", "\\"nw/实体/人物\\""]]', '姓名: 沈默', '---'].join('\r\n');
        const fixed = repairBrokenFlowSequences(text);
        expect(fixed).toContain('\r\n');
        expect(fixed).toContain('  - 人物');
    });

    it('没有 frontmatter 时原样返回', () => {
        const text = '# 只有正文\ntags: [["a","b"]]';
        expect(repairBrokenFlowSequences(text)).toBe(text);
    });

    it('空 flow sequence 保持空数组', () => {
        const text = ['---', 'tags: [[]]', '姓名: 甲', '---'].join('\n');
        const fixed = repairBrokenFlowSequences(text);
        expect(fixed).toContain('tags: []');
    });

    it('多键同时畸形时逐个修复', () => {
        const text = [
            '---',
            'tags: [["人物", "\\"nw/实体/人物\\""]]',
            '别名: [["甲", "\\"乙\\""]]',
            '姓名: 沈默',
            '---',
        ].join('\n');
        const fixed = repairBrokenFlowSequences(text);
        expect(fixed).toContain('tags:\n  - 人物\n  - nw/实体/人物');
        expect(fixed).toContain('别名:\n  - 甲\n  - 乙');
    });
});
