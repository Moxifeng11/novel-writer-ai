/**
 * ar77-plot-completion-metaphor-conflict.test.ts — 比喻不是伏笔，转折不是冲突（AR77 缺陷 203）
 *
 * ## 实测证据（修复前）
 *
 * ```ts
 * const foreshadowPatterns = [
 *   /据说|传闻|传说|没人知道|.../,
 *   /仿佛|似乎|好像|隐约|依稀/,        // ← 比喻/推测词
 *   /心里暗想|心中一动|若有所思/,
 * ];
 * const conflictPatterns = [
 *   /但是|然而|可是|却|不料|没想到/,     // ← 转折连词
 *   /突然|忽然|就在这时/,               // ← 动作起始标记
 *   ...
 * ];
 * ```
 *
 * | 输入 | 结果 | 问题 |
 * |---|---|---|
 * | 「他仿佛看见了什么，似乎有些熟悉，隐约记得」×12 | `detectedForeshadows: 1` | 比喻被算伏笔 |
 * | 「然而天亮了。但是他没回来。可是她还在等」×12 | `conflictIndicators: 1` | 转折连词被算冲突 |
 *
 * ## 修法
 *
 * 1. `foreshadowPatterns` 去掉 `仿佛|似乎|好像|隐约|依稀`；
 * 2. `conflictPatterns` 去掉 `但是|然而|可是|却` 与 `突然|忽然|就在这时`。
 *
 * ## 本测试锁什么
 *
 * 1. 纯比喻不产生伏笔计数；
 * 2. 纯转折不产生冲突计数；
 * 3. 真伏笔信号（据说/那件事/总有一天）仍识别；
 * 4. 真冲突信号（对峙/危机）仍识别。
 */
import { describe, expect, it } from 'vitest';
import { PlotCompletionEngine } from '@/engine/plot-completion-engine';

function evalOf(text: string) {
    return new PlotCompletionEngine().evaluate(text);
}

describe('AR77 缺陷 203：比喻不是伏笔，转折不是冲突', () => {
    it('纯比喻不产生伏笔计数', () => {
        const text = '他仿佛看见了什么，似乎有些熟悉，隐约记得那个画面。\n\n'.repeat(12);
        const r = evalOf(text);
        expect(Number(r.foreshadowProgress.details.detectedForeshadows)).toBe(0);
    });

    it('纯转折不产生冲突计数', () => {
        const text = '然而天亮了。但是他没回来。可是她还在等。\n\n'.repeat(12);
        const r = evalOf(text);
        expect(Number(r.plotTraction.details.conflictIndicators)).toBe(0);
    });

    it('真伏笔信号仍识别（据说/那件事/总有一天）', () => {
        const text = '据说那里埋着东西。那件事他一直记得。总有一天会揭晓。\n\n'.repeat(12);
        const r = evalOf(text);
        expect(Number(r.foreshadowProgress.details.detectedForeshadows)).toBeGreaterThan(0);
    });

    it('真冲突信号仍识别（对峙/危机/战斗）', () => {
        const text = '双方对峙，危机逼近，战斗一触即发。\n\n'.repeat(12);
        const r = evalOf(text);
        expect(Number(r.plotTraction.details.conflictIndicators)).toBeGreaterThan(0);
    });

    it('真意外信号仍识别（不料/没想到）', () => {
        const text = '不料他早已知道。没想到事情会这样。\n\n'.repeat(12);
        const r = evalOf(text);
        expect(Number(r.plotTraction.details.conflictIndicators)).toBeGreaterThan(0);
    });
});
