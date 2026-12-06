/**
 * ar76-setting-consistency.test.ts — 设定卡与正文主角一致性（AR76 第二阶段）
 *
 * 真实事故：项目 `苏夜.md` 的 `身份: 主角`（核心动机「查明母亲温蘅失踪」），
 * 但第 1 章正文 **19 处「沈默」、0 处「苏夜」**，出场记录也是沈默。
 * 质控报告第 3 条写了 `❌ 主角身份严重矛盾`，但修订只改正文表面、结算照样跑完
 * ——用户看到的是「设定卡和正文完全对不上」。
 *
 * 本模块在正文落盘后立刻做确定性校验：人物卡声明的主角名 vs 正文实际出现，
 * 不一致就报 high，让用户和编排器都能看到。
 */
import { describe, expect, it } from 'vitest';
import {
    checkSettingConsistency,
    collectDeclaredProtagonists,
    countMentions,
    hasBlockingConsistencyIssue,
} from '../../../engine/setting-consistency';

const SUYE_CARD = { 姓名: '苏夜', 身份: '主角' };
const AFU_CARD = { 姓名: '阿福', 身份: '配角' };

describe('主角名收集', () => {
    it('认出「主角」', () => {
        expect(collectDeclaredProtagonists([SUYE_CARD, AFU_CARD])).toEqual(['苏夜']);
    });

    it('「主人公」也算', () => {
        expect(collectDeclaredProtagonists([{ 姓名: '甲', 身份: '主人公' }])).toEqual(['甲']);
    });

    it('身份是数组时也能认', () => {
        expect(collectDeclaredProtagonists([{ 姓名: '乙', 身份: ['主角', '复仇者'] }])).toEqual(['乙']);
    });

    it('没有主角声明返回空数组', () => {
        expect(collectDeclaredProtagonists([AFU_CARD])).toEqual([]);
        expect(collectDeclaredProtagonists(undefined)).toEqual([]);
    });

    it('多个主角全部收集（群像文）', () => {
        expect(collectDeclaredProtagonists([
            { 姓名: '甲', 身份: '主角' },
            { 姓名: '乙', 身份: '主角' },
        ])).toEqual(['甲', '乙']);
    });
});

describe('名字出现次数', () => {
    it('统计所有出现', () => {
        expect(countMentions('沈默抬头。沈默没说话。沈默走了。', '沈默')).toBe(3);
    });

    it('不重叠计数', () => {
        expect(countMentions('哈哈哈', '哈哈')).toBe(1);
    });

    it('空值安全', () => {
        expect(countMentions('', '沈默')).toBe(0);
        expect(countMentions('正文', '')).toBe(0);
    });
});

describe('一致性检查（复现真实事故）', () => {
    const realBody = '沈默抬起头。沈默握紧残灯，沈默朝归墟渊狂奔。';

    it('人物卡主角是苏夜、正文全是沈默 → 报 high', () => {
        const issues = checkSettingConsistency({ characters: [SUYE_CARD, AFU_CARD], bodyText: realBody });
        expect(issues).toHaveLength(1);
        expect(issues[0].code).toBe('protagonist-missing');
        expect(issues[0].severity).toBe('high');
        expect(issues[0].params.declared).toContain('苏夜');
    });

    it('正文出现主角 → 不报问题', () => {
        const issues = checkSettingConsistency({
            characters: [SUYE_CARD],
            bodyText: '苏夜抬起头，苏夜握紧残灯。',
        });
        expect(issues).toEqual([]);
    });

    it('没有任何主角声明 → medium 提示（不阻断）', () => {
        const issues = checkSettingConsistency({ characters: [AFU_CARD], bodyText: realBody });
        expect(issues[0].code).toBe('no-protagonist-declared');
        expect(issues[0].severity).toBe('medium');
    });

    it('群像：只出现部分主角 → medium 提示未出现的', () => {
        const issues = checkSettingConsistency({
            characters: [{ 姓名: '甲', 身份: '主角' }, { 姓名: '乙', 身份: '主角' }],
            bodyText: '甲走了出去。',
        });
        expect(issues[0].code).toBe('protagonist-partial');
        expect(issues[0].severity).toBe('medium');
        expect(issues[0].params.missing).toContain('乙');
    });

    it('minMentions 可收紧（至少要出现 2 次）', () => {
        const issues = checkSettingConsistency({
            characters: [SUYE_CARD],
            bodyText: '苏夜抬头。',
            minMentions: 2,
        });
        expect(issues[0].code).toBe('protagonist-missing');
    });
});

describe('阻断判定', () => {
    it('high 视为阻断', () => {
        expect(hasBlockingConsistencyIssue([
            { code: 'protagonist-missing', severity: 'high', message: '', params: { declared: [], present: [], missing: [] } },
        ])).toBe(true);
    });

    it('只有 medium 不阻断', () => {
        expect(hasBlockingConsistencyIssue([
            { code: 'no-protagonist-declared', severity: 'medium', message: '', params: { declared: [], present: [], missing: [] } },
        ])).toBe(false);
    });

    it('空数组不阻断', () => {
        expect(hasBlockingConsistencyIssue([])).toBe(false);
    });
});
