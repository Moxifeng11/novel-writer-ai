/**
 * ar77-fm-block-list.test.ts — frontmatter 块列表必须能解析（AR77 缺陷 129）
 *
 * ## 真实复现
 *
 * 真实项目第 2 章正文的 frontmatter 是标准 YAML 块列表：
 * ```yaml
 * 涉及人物:
 *   - 阿福
 *   - 沈默
 * ```
 *
 * 轻结算走 `parseFrontmatterFromText`（逐行 `^([^:]+):\s*(.*)$`）：
 * 首行取到键 `涉及人物` → 值为空串；后续 `  - 阿福` 不匹配该正则 → **整段丢弃**。
 * 于是 `parseFmList('')` 返回 `[]`，`uniqueChars` 为空，
 * **一个实体都不更新**，但界面仍报「✅ 轻结算完成（8888 字）」，
 * 正文 `status` 也被改成 `settled`。
 *
 * 这是「假成功 + 数据未落」的组合缺陷：用户以为结算过了，实体出场状态其实没动。
 */
import { describe, expect, it } from 'vitest';
import { parseFrontmatterFromText, parseFmList } from '@/engine/settlement/report-parser';

/** 真实第 2 章 frontmatter 形态 */
const REAL_BODY = [
    '---',
    'tags:',
    '  - 正文',
    '  - nw/正文',
    '卷: 第1卷',
    '章: 第2章',
    'status: settled',
    'word_count: 8707',
    'writing_mode: continue',
    '涉及人物:',
    '  - 阿福',
    '  - 沈默',
    '涉及地点: []',
    '涉及势力: []',
    '涉及物品功法: []',
    'step_status: generated',
    '---',
    '',
    '# 第2章',
    '',
    '　　正文内容。',
].join('\n');

describe('AR77：frontmatter 块列表解析', () => {
    it('真实第 2 章形态：涉及人物解析出 2 个名字', () => {
        const fm = parseFrontmatterFromText(REAL_BODY);
        const chars = parseFmList(fm['涉及人物']);
        expect(chars).toEqual(['阿福', '沈默']);
    });

    it('tags 块列表同样能解析', () => {
        const fm = parseFrontmatterFromText(REAL_BODY);
        expect(parseFmList(fm['tags'])).toEqual(['正文', 'nw/正文']);
    });

    it('行内 JSON 数组形态不受影响', () => {
        const fm = parseFrontmatterFromText(REAL_BODY);
        expect(parseFmList(fm['涉及地点'])).toEqual([]);
        expect(fm['涉及地点']).toBe('[]');
    });

    it('紧跟块列表后的下一个键不会被吞进列表', () => {
        const body = ['---', '涉及人物:', '  - 甲', '  - 乙', '涉及地点:', '  - 某地', '---'].join('\n');
        const fm = parseFrontmatterFromText(body);
        expect(parseFmList(fm['涉及人物'])).toEqual(['甲', '乙']);
        expect(parseFmList(fm['涉及地点'])).toEqual(['某地']);
    });

    it('空值键后面没有列表项时保持空（不伪造值）', () => {
        const body = ['---', '涉及人物:', '卷: 第1卷', '---'].join('\n');
        const fm = parseFrontmatterFromText(body);
        expect(fm['涉及人物']).toBeUndefined();
        expect(fm['卷']).toBe('第1卷');
    });

    it('列表项带引号时去引号', () => {
        const body = ['---', '涉及人物:', '  - "沈默"', "  - '阿福'", '---'].join('\n');
        const fm = parseFrontmatterFromText(body);
        expect(parseFmList(fm['涉及人物'])).toEqual(['沈默', '阿福']);
    });

    it('CRLF 正文同样可解析', () => {
        const fm = parseFrontmatterFromText(REAL_BODY.replace(/\n/g, '\r\n'));
        expect(parseFmList(fm['涉及人物'])).toEqual(['阿福', '沈默']);
    });

    it('没有 frontmatter 时返回空对象', () => {
        expect(parseFrontmatterFromText('# 只有正文')).toEqual({});
    });
});
