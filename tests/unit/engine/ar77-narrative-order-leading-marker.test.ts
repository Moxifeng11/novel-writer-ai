/**
 * ar77-narrative-order-leading-marker.test.ts — 叙事顺序不能看「段落任意位置命中」（AR77 缺陷 191）
 *
 * ## 实测证据（《莽荒纪》前 50 万字）
 *
 * ```
 * 倒叙标记命中 213 次 / 预叙标记命中 243 次 → orderType = 'mixed'
 * 段落任意位置命中 136 段 → 段首 8 字内命中仅 32 段（收紧 76%）
 * ```
 *
 * 噪声样例（都不是叙事闪回）：
 * ```
 * 遥看着，远处的牛角山一如往昔，平静的很。      ← 比喻
 * 「一川，还记得当年你初露峥嵘，我答应追随你」    ← 对话里的提及
 * 旁边的女奴拿的就是书吧？我曾经见过游商…        ← 对话里的回忆
 * ```
 *
 * 更根本的问题：一本 500 万字的书几乎必然「既有倒叙又有预叙」，
 * `orderType = 'mixed'` 这个结论**没有信息量**。
 *
 * ## 修法
 *
 * 1. 标记必须出现在**段首 8 字内**才算叙事层的时间跳转
 *    （`NARRATIVE_MARKER_LEAD_WINDOW`）；
 * 2. 同一段只算**一次**（旧实现按命中次数累加，一段 3 个标记记 3 次）。
 *
 * ## 本测试锁什么
 *
 * 1. 段中出现标记不产生 flashback/flashforward；
 * 2. 段首标记才产生；
 * 3. 同一段多个标记只记一次；
 * 4. 全篇无段首标记时 orderType = 'chronological'。
 */
import { describe, expect, it } from 'vitest';
import { StructureDeconstructor } from '@/engine/deconstructors/structure-deconstructor';

type Internals = {
    analyzeNarrativeTemporality(
        text: string,
        totalLength: number,
    ): {
        order: {
            type: string;
            flashbacks: Array<{ position: number; description: string }>;
            flashforwards: Array<{ position: number; description: string }>;
        };
    };
};

function makeInternals(): Internals {
    return new StructureDeconstructor() as unknown as Internals;
}

function run(text: string) {
    return makeInternals().analyzeNarrativeTemporality(text, text.length);
}

describe('AR77 缺陷 191：叙事标记必须在段首', () => {
    it('段中出现的「往昔」不产生 flashback（比喻不是闪回）', () => {
        const text = [
            '远处的牛角山一如往昔，平静的很。',
            '他走着，看着，什么也没说。',
            '风从山谷里吹过来，带着凉意。',
        ].join('\n\n');
        const r = run(text);
        expect(r.order.flashbacks.length).toBe(0);
        expect(r.order.type).toBe('chronological');
    });

    it('段首的「那年」产生 flashback', () => {
        const text = [
            '那时，他还在那个小村子里。',
            '他每天上山砍柴，日子过得很苦。',
            '那时的他不知道，命运已经转了个弯。',
        ].join('\n\n');
        const r = run(text);
        // 「三年前」不在标记表里，但「那时」在段首
        expect(r.order.flashbacks.length).toBeGreaterThan(0);
    });

    it('段中对话里的回忆不算 flashback', () => {
        const text = [
            '纪宁看着婴儿：“一川，还记得当年你初露峥嵘，我答应追随你。”',
            '老人笑了笑，没有说话。',
            '窗外的雨还在下。',
        ].join('\n\n');
        const r = run(text);
        expect(r.order.flashbacks.length).toBe(0);
    });

    it('同一段里出现多个倒叙标记只记一次（旧实现按次数累加）', () => {
        const text = [
            '那时从前的事他记得很清楚，回忆像潮水一样涌来。',
            '他每天上山砍柴，日子过得很苦。',
        ].join('\n\n');
        const r = run(text);
        // 第 1 段段首「那时」命中，段中还有「从前」「回忆」——只应记 1 次
        expect(r.order.flashbacks.length).toBe(1);
    });

    it('段首的「多年后」产生 flashforward', () => {
        const text = [
            '多年后，他回到了这个地方。',
            '一切都变了，只有那棵树还在。',
            '他站了很久。',
        ].join('\n\n');
        const r = run(text);
        expect(r.order.flashforwards.length).toBeGreaterThan(0);
        expect(r.order.type).toBe('proleptic');
    });

    it('全篇无段首标记 → chronological（不再轻易判 mixed）', () => {
        const text = [
            '他推开门走进去，屋里很暗。',
            '桌上放着一封信，他拿起来看。',
            '信上只有一句话，他看了很久。',
            '窗外传来鸟叫，天快亮了。',
        ].join('\n\n');
        const r = run(text);
        expect(r.order.type).toBe('chronological');
        expect(r.order.flashbacks.length).toBe(0);
        expect(r.order.flashforwards.length).toBe(0);
    });

    it('短句开头带标记仍能识别（不因窗口过窄而漏）', () => {
        const text = '那时冬天，雪下得很大。\n\n他躲在屋里不敢出门。';
        const r = run(text);
        expect(r.order.flashbacks.length).toBe(1);
    });
});
