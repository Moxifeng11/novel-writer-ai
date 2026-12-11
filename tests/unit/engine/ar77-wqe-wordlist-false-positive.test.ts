/**
 * ar77-wqe-wordlist-false-positive.test.ts — WQE 三处词表误判（AR77 缺陷 201）
 *
 * ## 实测证据（修复前）
 *
 * | 输入 | 结果 | 问题 |
 * |---|---|---|
 * | 「林风看着云逸，江雨站在旁边」×10 | `environmentMentions: 30` | 三个人名都含单字环境词，正文零环境描写 |
 * | 「他平静地坐着」×10 | `positiveEmotions: 20` | 「平静/安宁」是低唤醒中性 |
 * | 结尾「他回到家里，然后睡了」 | `endingStrength: 65%` | 「然后/之后/但是/却」几乎每章结尾都有 |
 *
 * 这三处都进 `quality-score-engine` 的维度分，最终影响 `quality_passed`。
 *
 * ## 修法
 *
 * 1. `ENVIRONMENT_WORDS` 去掉单字 `风/雨/雪/雷/电/云/雾/烟`，
 *    改为 `风声/雨声/雷声/闪电/云雾/烟雾/雾气`；
 * 2. `EMOTION_WORDS_POSITIVE` 去掉「平静」「安宁」；
 * 3. `ENDING_HOOK_PATTERNS` 去掉普通连接词 `但是/然而/可是/却/然后/之后/随后/接下来`，
 *    保留真钩子信号（不料/没想到/突然/悬念/明天）；
 * 4. `OPENING_HOOK_PATTERNS` 去掉裸「系统」（计算机系统/公安系统）。
 *
 * ## 本测试锁什么
 *
 * 1. 人名含单字环境词不再加环境分；
 * 2. 「平静/安宁」不再算正向情绪；
 * 3. 结尾「然后」不再算钩子；
 * 4. 真环境描写 / 真正向情绪 / 真钩子仍能识别（不误伤）。
 */
import { describe, expect, it } from 'vitest';
import { WritingQualityEngine } from '@/engine/writing-quality-engine';

function evalOf(text: string) {
    return new WritingQualityEngine().evaluate(text);
}

/** 三人名重复，正文无环境描写 */
const NAMES_ONLY = '林风看着云逸，江雨站在旁边。他们三个人都没有说话，气氛有些沉重。\n\n'.repeat(10);

/** 只有「平静/安宁」 */
const CALM_ONLY = '他平静地坐着，什么也不想，屋里很安静。安宁。\n\n'.repeat(10);

/** 结尾是普通连接词 */
const PLAIN_ENDING = ('他走在路上，看着远方的山。'.repeat(8) + '\n\n他回到家里，然后睡了。\n\n').repeat(6);

describe('AR77 缺陷 201：WQE 三处词表误判', () => {
    it('人名含单字环境词不再加环境分', () => {
        const r = evalOf(NAMES_ONLY);
        expect(Number(r.atmosphereQuality.details.environmentMentions)).toBe(0);
    });

    it('「平静/安宁」不再算正向情绪', () => {
        const r = evalOf(CALM_ONLY);
        expect(Number(r.atmosphereQuality.details.positiveEmotions)).toBe(0);
    });

    it('结尾「然后」不再算钩子', () => {
        const r = evalOf(PLAIN_ENDING);
        // 旧实现 65%，新实现回落到基线 50%
        expect(Number(String(r.structureQuality.details.endingStrength).replace('%', ''))).toBeLessThanOrEqual(50);
    });

    it('真环境描写仍能识别（不误伤）', () => {
        const text = '月光洒在雪地上，风声穿过树林，雾气弥漫。\n\n'.repeat(10);
        const r = evalOf(text);
        expect(Number(r.atmosphereQuality.details.environmentMentions)).toBeGreaterThan(0);
    });

    it('真正向情绪仍能识别', () => {
        const text = '他开心地笑了，心里充满幸福和满足。\n\n'.repeat(10);
        const r = evalOf(text);
        expect(Number(r.atmosphereQuality.details.positiveEmotions)).toBeGreaterThan(0);
    });

    it('真钩子（没想到/悬念）仍能识别', () => {
        const text = ('他走在路上。'.repeat(8) + '\n\n没想到，那个秘密终于浮出水面。\n\n').repeat(6);
        const r = evalOf(text);
        expect(Number(String(r.structureQuality.details.endingStrength).replace('%', ''))).toBeGreaterThan(50);
    });

    it('裸「系统」不再算开篇金手指钩子', () => {
        const text = ('他打开电脑，检查了一下操作系统。'.repeat(10) + '\n\n').repeat(4);
        const r = evalOf(text);
        // 不含「穿越/重生/觉醒/金手指」时不应因「系统」加分
        expect(Number(String(r.structureQuality.details.openingAttraction).replace('%', ''))).toBeLessThan(60);
    });
});
