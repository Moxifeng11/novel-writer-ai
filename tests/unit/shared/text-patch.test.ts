/**
 * text-patch 单测（通用局部替换）
 */

import { describe, expect, it } from 'vitest';
import { applyTextPatch, applyTextPatchAt, validateTextPatch } from '@/shared/text-patch';

describe('applyTextPatch', () => {
    it('唯一匹配被替换', () => {
        const result = applyTextPatch('A\n旧句子\nB', '旧句子', '新句子');
        expect(result.changed).toBe(true);
        expect(result.content).toBe('A\n新句子\nB');
    });

    it('newText 为空即删除该段', () => {
        expect(applyTextPatch('A\n删掉\nB', '删掉\n', '').content).toBe('A\nB');
    });

    it('找不到原文 → 报错', () => {
        const result = applyTextPatch('原文', '不存在', 'x');
        expect(result.changed).toBe(false);
        expect(result.error).toContain('找不到');
    });

    it('多处匹配 → 拒绝并要求更长上下文', () => {
        const result = applyTextPatch('同\n同', '同', 'x');
        expect(result.changed).toBe(false);
        expect(result.error).toContain('多次');
    });

    it('新旧相同 → 不产生变更', () => {
        const result = applyTextPatch('abc', 'abc', 'abc');
        expect(result.changed).toBe(false);
        expect(result.content).toBe('abc');
    });

    it('空 oldText → 报错', () => {
        expect(applyTextPatch('a', '', 'b').error).toContain('不能为空');
    });
});

describe('validateTextPatch', () => {
    it('合法通过', () => {
        expect(validateTextPatch({ oldText: 'a', newText: 'b' })).toBeNull();
    });

    it('空 oldText 拒绝', () => {
        expect(validateTextPatch({ oldText: ' ', newText: 'b' })).toContain('oldText');
    });

    it('newText 非字符串拒绝', () => {
        expect(validateTextPatch({ oldText: 'a', newText: 2 })).toContain('newText');
    });

    it('非对象拒绝', () => {
        expect(validateTextPatch(null)).toContain('对象');
    });
});
describe('applyTextPatchAt（已知偏移的替换，AR29）', () => {
    it('重复文本按偏移只改指定的一处', () => {
        const content = '同一句。\n同一句。\n';
        const result = applyTextPatchAt(content, '同一句。', '改后。', content.indexOf('同一句。', 1));
        expect(result.changed).toBe(true);
        expect(result.content).toBe('同一句。\n改后。\n');
    });

    it('偏移处文本与片段不一致 → 拒绝并说明原因', () => {
        const result = applyTextPatchAt('甲乙丙', '乙', 'x', 0);
        expect(result.changed).toBe(false);
        expect(result.error).toContain('不一致');
        expect(result.content).toBe('甲乙丙');
    });

    it('偏移越界 → 拒绝', () => {
        const result = applyTextPatchAt('甲乙丙', '乙', 'x', 9);
        expect(result.changed).toBe(false);
        expect(result.error).toContain('越界');
    });

    it('负偏移 → 拒绝（未知偏移不能当首次出现用）', () => {
        const result = applyTextPatchAt('甲乙丙', '乙', 'x', -1);
        expect(result.changed).toBe(false);
        expect(result.error).toContain('越界');
    });

    it('newText 为空即删除该段', () => {
        expect(applyTextPatchAt('A\n删掉\nB', '删掉\n', '', 2).content).toBe('A\nB');
    });

    it('替换文本含 $&/$1 时按字面写入（不做替换模式展开）', () => {
        const result = applyTextPatchAt('原文甲。', '原文', '改写$&$1后', 0);
        expect(result.changed).toBe(true);
        expect(result.content).toBe('改写$&$1后甲。');
    });

    it('新旧相同 → 不产生变更', () => {
        const result = applyTextPatchAt('abc', 'abc', 'abc', 0);
        expect(result.changed).toBe(false);
        expect(result.content).toBe('abc');
    });

    it('空 oldText → 报错', () => {
        expect(applyTextPatchAt('a', '', 'b', 0).error).toContain('不能为空');
    });
});
