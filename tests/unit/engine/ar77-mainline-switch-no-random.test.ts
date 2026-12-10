/**
 * ar77-mainline-switch-no-random.test.ts — 主线/支线不能靠随机数（AR77 缺陷 182）
 *
 * ## 真实现象
 *
 * ```ts
 * const isMain = Math.random() > 0.5;
 * switches.push({ type: isMain ? 'main' : 'sub', description: `...${isMain ? '主线' : '支线'}剧情` });
 * ```
 *
 * 结果直接写进《节奏分析.md》的「## 主线支线切换点」表格：
 *
 * ```
 * | 位置 | 类型 | 描述 |
 * | 22.4% | 主线 | 场景切换（另一边）：主线剧情 |
 * | 37.1% | 支线 | 场景切换（与此同时）：支线剧情 |
 * ```
 *
 * **同一份文本每次拆解结果不同** —— 这不是「名单误判」，
 * 是把随机数当结论，比词表误判更严重（词表至少可复现）。
 *
 * ## 修法
 *
 * 改为可解释的段落权重判据（切换前后各 3 段的平均长度比）。
 * 信号不足时给 `'unknown'`，报告里写「无法判定」——不猜。
 *
 * ## 本测试锁什么
 *
 * 1. 同一输入多次运行结果**完全一致**（随机性彻底消除）；
 * 2. 段落权重明显偏向一侧时能得到 main/sub；
 * 3. 权重无明显差异时给 unknown（不编结论）；
 * 4. 报告渲染对 unknown 输出「无法判定」而不是二选一。
 */
import { describe, expect, it } from 'vitest';
import { RhythmDeconstructor } from '@/engine/deconstructors/rhythm-deconstructor';

type Internals = {
    detectMainThreadSwitches(
        paragraphs: string[],
        fullText: string,
        totalLength: number,
    ): Array<{ position: number; type: 'main' | 'sub' | 'unknown'; description: string }>;
};

function makeInternals(): Internals {
    return new RhythmDeconstructor() as unknown as Internals;
}

/** 段落长度均匀（权重无差异 → 应判 unknown） */
function uniformParagraphs(rounds: number): string[] {
    const paras: string[] = [];
    for (let i = 0; i < rounds; i += 1) {
        paras.push(`与此同时，他走进了那间屋子，屋里的光很暗。`);
    }
    return paras;
}

describe('AR77 缺陷 182：主线切换不能靠 Math.random', () => {
    it('同一输入多次运行结果完全一致（随机性彻底消除）', () => {
        const d = makeInternals();
        const paras = uniformParagraphs(20);
        const text = paras.join('\n\n');
        const runs = Array.from({ length: 5 }, () => d.detectMainThreadSwitches(paras, text, text.length));
        const serialized = runs.map(r => JSON.stringify(r.map(s => s.type)));
        // 5 次结果必须完全相同
        expect(new Set(serialized).size).toBe(1);
    });

    it('段落权重无明显差异时判 unknown（不编结论）', () => {
        const d = makeInternals();
        const paras = uniformParagraphs(20);
        const text = paras.join('\n\n');
        const switches = d.detectMainThreadSwitches(paras, text, text.length);
        expect(switches.length).toBeGreaterThan(0);
        for (const s of switches) {
            expect(s.type).toBe('unknown');
        }
    });

    it('切换后段落明显更长时判 main', () => {
        const d = makeInternals();
        const paras: string[] = [];
        // 前面 6 段短
        for (let i = 0; i < 6; i += 1) paras.push('他走了。');
        // 第 7 段是切换点，之后段落明显更长
        paras.push('与此同时，他推开了那扇沉重的木门，门后是一片被时间遗忘的庭院。');
        for (let i = 0; i < 6; i += 1) {
            paras.push('庭院里长满了荒草，石阶上落着一层厚厚的灰，风从回廊尽头吹过来，带着潮湿的霉味。');
        }
        const text = paras.join('\n\n');
        const switches = d.detectMainThreadSwitches(paras, text, text.length);
        const atSwitch = switches[0];
        expect(atSwitch).toBeTruthy();
        expect(atSwitch!.type).toBe('main');
    });

    it('切换后段落明显更短时判 sub', () => {
        const d = makeInternals();
        const paras: string[] = [];
        for (let i = 0; i < 6; i += 1) {
            paras.push('庭院里长满了荒草，石阶上落着一层厚厚的灰，风从回廊尽头吹过来，带着潮湿的霉味。');
        }
        paras.push('与此同时，他转身离开，脚步很快。');
        for (let i = 0; i < 6; i += 1) paras.push('他走了。');
        const text = paras.join('\n\n');
        const switches = d.detectMainThreadSwitches(paras, text, text.length);
        const atSwitch = switches[0];
        expect(atSwitch).toBeTruthy();
        expect(atSwitch!.type).toBe('sub');
    });

    it('描述文案不含随机结论（主线/支线二选一之外有第三态）', () => {
        const d = makeInternals();
        const paras = uniformParagraphs(20);
        const text = paras.join('\n\n');
        const switches = d.detectMainThreadSwitches(paras, text, text.length);
        // unknown 时描述必须写明「无法判定」，而不是随便说是主线还是支线
        const unknownSwitch = switches.find(s => s.type === 'unknown');
        expect(unknownSwitch).toBeTruthy();
        expect(unknownSwitch!.description).toContain('无法判定');
    });

    it('段落数太少时返回空数组（不与噪声纠缠）', () => {
        const d = makeInternals();
        expect(d.detectMainThreadSwitches(['a', 'b'], 'a\n\nb', 4)).toEqual([]);
    });
});
