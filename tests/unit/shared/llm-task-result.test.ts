import { describe, it, expect } from 'vitest';
import {
    readScoreField,
    readTextField,
    readStringArrayField,
    summarizeValidation,
    extractJsonArray,
} from '../../../shared/llm-task-result';

/**
 * AR77 缺陷 225：LLM 结构化产出的校验口径。
 *
 * 这些测试全部来自真实模型行为与真实代码缺陷：
 * - `item.scores?.marketHeat || 70` 把合法 0 分吞成 70
 * - 字符串 "88" 让下游求和变成字符串拼接
 * - 越界值不做夹紧，雷达图画出画布外
 * - `{"ideas":[...]}` 形态旧解析器拿不到外层键
 */

describe('AR77-225 readScoreField', () => {
    it('合法分数原样返回', () => {
        expect(readScoreField(88, 70)).toEqual({ value: 88, verdict: 'ok' });
        expect(readScoreField(0, 70)).toEqual({ value: 0, verdict: 'ok' });
        expect(readScoreField(100, 70)).toEqual({ value: 100, verdict: 'ok' });
    });

    it('0 分不被 || 吞成兜底值（真实缺陷）', () => {
        const r = readScoreField(0, 70);
        expect(r.value).toBe(0);
        expect(r.verdict).toBe('ok');
    });

    it('字符串数字被接受（模型常见输出）', () => {
        expect(readScoreField('88', 70)).toEqual({ value: 88, verdict: 'ok' });
        expect(readScoreField(' 92 ', 70)).toEqual({ value: 92, verdict: 'ok' });
    });

    it('缺失走兜底并标 missing', () => {
        expect(readScoreField(undefined, 70)).toMatchObject({ value: 70, verdict: 'missing' });
        expect(readScoreField(null, 70)).toMatchObject({ value: 70, verdict: 'missing' });
        expect(readScoreField('', 70)).toMatchObject({ value: 70, verdict: 'missing' });
    });

    it('非有限数标 invalid', () => {
        expect(readScoreField(NaN, 70)).toMatchObject({ value: 70, verdict: 'invalid' });
        expect(readScoreField(Infinity, 70)).toMatchObject({ value: 70, verdict: 'invalid' });
        expect(readScoreField(true, 70)).toMatchObject({ verdict: 'invalid' });
        expect(readScoreField({}, 70)).toMatchObject({ verdict: 'invalid' });
        expect(readScoreField('abc', 70)).toMatchObject({ verdict: 'invalid' });
    });

    it('越界夹紧到边界并标 invalid（不是回退兜底）', () => {
        // 150 说明模型想给高分，夹到 100 比回退 70 更接近原意
        expect(readScoreField(150, 70)).toMatchObject({ value: 100, verdict: 'invalid' });
        expect(readScoreField(-20, 70)).toMatchObject({ value: 0, verdict: 'invalid' });
    });
});

describe('AR77-225 readTextField', () => {
    it('正常字符串返回 ok', () => {
        expect(readTextField('重生修仙', 'coreConcept')).toEqual({
            value: '重生修仙',
            check: { field: 'coreConcept', verdict: 'ok' },
        });
    });

    it('空白串按 missing 处理', () => {
        expect(readTextField('   ', 'x').check.verdict).toBe('missing');
        expect(readTextField('', 'x').check.verdict).toBe('missing');
    });

    it('非字符串标 invalid', () => {
        expect(readTextField(123, 'x').check.verdict).toBe('invalid');
        expect(readTextField([], 'x').check.verdict).toBe('invalid');
    });
});

describe('AR77-225 readStringArrayField', () => {
    it('去空白、去空项、去重、限长', () => {
        const r = readStringArrayField([' 书名一 ', '', '书名一', '书名二', '书名三'], 'titleCandidates', 2);
        expect(r.value).toEqual(['书名一', '书名二']);
        expect(r.check.verdict).toBe('ok');
    });

    it('非数组标 invalid', () => {
        expect(readStringArrayField('书名', 'x', 3).check.verdict).toBe('invalid');
    });

    it('全空数组标 missing', () => {
        expect(readStringArrayField(['', '  '], 'x', 3).check.verdict).toBe('missing');
    });
});

describe('AR77-225 summarizeValidation', () => {
    it('全部 ok 为 verified', () => {
        const r = summarizeValidation([
            { field: 'a', verdict: 'ok' },
            { field: 'b', verdict: 'ok' },
        ], ['a', 'b']);
        expect(r.trust).toBe('verified');
    });

    it('必填 missing 为 partial', () => {
        const r = summarizeValidation([
            { field: 'a', verdict: 'ok' },
            { field: 'b', verdict: 'missing' },
        ], ['a', 'b']);
        expect(r.trust).toBe('partial');
        expect(r.rejectReason).toContain('b');
    });

    it('任一 invalid 为 rejected', () => {
        const r = summarizeValidation([
            { field: 'a', verdict: 'ok' },
            { field: 'b', verdict: 'invalid', reason: '越界' },
        ], ['a']);
        expect(r.trust).toBe('rejected');
        expect(r.rejectReason).toContain('越界');
    });

    it('非必填 missing 不降级', () => {
        const r = summarizeValidation([
            { field: 'a', verdict: 'ok' },
            { field: 'opt', verdict: 'missing' },
        ], ['a']);
        expect(r.trust).toBe('verified');
    });
});

describe('AR77-225 extractJsonArray', () => {
    it('裸数组', () => {
        expect(extractJsonArray('[{"a":1}]')).toEqual([{ a: 1 }]);
    });

    it('包在对象里取第一个数组值（旧解析器拿不到外层键）', () => {
        expect(extractJsonArray('{"ideas":[{"a":1},{"a":2}]}')).toEqual([{ a: 1 }, { a: 2 }]);
    });

    it('带说明文字', () => {
        expect(extractJsonArray('好的，以下是创意：\n[{"a":1}]')).toEqual([{ a: 1 }]);
    });

    it('```json 围栏', () => {
        expect(extractJsonArray('```json\n[{"a":1}]\n```')).toEqual([{ a: 1 }]);
    });

    it('无法解析返回 null（不是空数组）', () => {
        expect(extractJsonArray('抱歉，我无法生成')).toBeNull();
        expect(extractJsonArray('')).toBeNull();
        expect(extractJsonArray('[{"a":1}')).toBeNull();
    });
});
