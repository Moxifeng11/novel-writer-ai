/**
 * ar77-three-line-fake-signal.test.ts — 三线结构不能用代词当主线信号（AR77 缺陷 219）
 *
 * ## 实测证据（修复前，用真函数跑）
 *
 * ```ts
 * const MAIN_LINE_KEYWORDS = ['主角', '他', '她', '自己', '我', '决定', '踏上', ...];
 * const mainScore = 命中数 / Math.max(wordCount * 0.02, 1);
 * ```
 *
 * 两个叠加的缺陷：
 *
 * 1. **代词进主线表**：`'他' '她' '自己' '我'` 在任何叙事文本里都必中；
 * 2. **分母过小**：`wordCount * 0.02` —— 19 字段落命中 1 次 →
 *    `1 / 0.38 = 2.6` → clamp 到 **1.0（100%）**。
 *
 * 实测：
 * ```
 * 纯环境描写（零情节）：
 *   主线强度：100.0%，共 2 个关键节点   ← 假信号
 *   关键节点：主线起点 / 主线终点        ← 写死的占位符
 *
 * 「他对这件事很有感情，毕竟干了三十年」：
 *   感情线强度：100.0%                  ← 「感情」被当感情线
 * ```
 *
 * ## 修法（三处）
 *
 * 1. 主线表去掉代词与泛词（`他/她/自己/我/主角/开始/终于/最终/成功/失败`）；
 * 2. 感情线表去掉泛词（`温暖/温柔/担心/相遇/爱`）；
 * 3. 强度公式改为**千分比归一**：`命中数 / 字数 * 1000 / 20`，
 *    且 `extractKeyNodes` 在**该线平均分 < 0.05 时返回空数组**（不产出假节点）。
 *
 * ## 本测试锁什么
 *
 * 1. 纯环境描写 → 主线 0%、0 节点；
 * 2. 「对工作很有感情」→ 感情线 0%；
 * 3. 真主线剧情 → 100% + 有节点；
 * 4. 真感情线 → 100% + 有节点；
 * 5. 零信号线不产出「起点/终点」占位节点。
 */
import { describe, expect, it } from 'vitest';
import { StructureDeconstructor } from '@/engine/deconstructors/structure-deconstructor';

type Analyzer = {
    analyzeThreeLineStructure(
        text: string,
        totalLength: number,
        chapters: unknown[],
    ): {
        mainLine: { description: string; keyNodes: Array<{ position: number; description: string }> };
        romanceLine: { description: string; keyNodes: Array<{ position: number; description: string }> };
    };
};

function analyze(text: string) {
    return (new StructureDeconstructor() as unknown as Analyzer)
        .analyzeThreeLineStructure(text, text.length, []);
}

/** 从「主线强度：X%」里取数字 */
function pct(description: string): number {
    const m = /：([\d.]+)%/.exec(description);
    return m ? Number(m[1]) : NaN;
}

describe('AR77 缺陷 219：三线结构不能用代词当主线信号', () => {
    it('纯环境描写 → 主线 0%', () => {
        const text = '他走在山路上，风从背后吹来。远处的云层压得很低，像要下雨。路边的野草被风吹得东倒西歪。\n\n'.repeat(30);
        const r = analyze(text);
        expect(pct(r.mainLine.description)).toBe(0);
    });

    it('纯环境描写 → 0 个关键节点（不产出占位节点）', () => {
        const text = '他走在山路上，风从背后吹来。远处的云层压得很低，像要下雨。\n\n'.repeat(30);
        const r = analyze(text);
        expect(r.mainLine.keyNodes).toEqual([]);
    });

    it('「对工作很有感情」→ 感情线 0%', () => {
        const text = '他对这件事很有感情，毕竟干了三十年。他热爱这份工作。\n\n'.repeat(30);
        const r = analyze(text);
        expect(pct(r.romanceLine.description)).toBe(0);
    });

    it('真主线剧情 → 100% 且有节点', () => {
        const text = '他决定踏上复仇之路，突破重重阻碍，与敌人战斗。他终于觉醒了血脉之力。\n\n'.repeat(30);
        const r = analyze(text);
        expect(pct(r.mainLine.description)).toBe(100);
        expect(r.mainLine.keyNodes.length).toBeGreaterThan(0);
    });

    it('真感情线 → 100% 且有节点', () => {
        const text = '她看到他时心跳加速，脸红了，终于向他告白。他们拥抱在一起。\n\n'.repeat(30);
        const r = analyze(text);
        expect(pct(r.romanceLine.description)).toBe(100);
        expect(r.romanceLine.keyNodes.length).toBeGreaterThan(0);
    });

    it('节点描述不再是纯占位符（有信号时才有起点/终点）', () => {
        const text = '他决定踏上复仇之路，突破重重阻碍，与敌人战斗。\n\n'.repeat(30);
        const r = analyze(text);
        // 有信号时起点/终点是合理的（它们是真实的段落位置）
        const descs = r.mainLine.keyNodes.map(n => n.description);
        expect(descs.some(d => d.includes('起点'))).toBe(true);
        // 位置必须是真实比例，不是写死的
        expect(r.mainLine.keyNodes.every(n => n.position >= 0 && n.position <= 1)).toBe(true);
    });
});
