/**
 * ar77-relationship-delta-accumulate.test.ts — 关系增量必须累加（AR77 缺陷 205）
 *
 * ## 实测证据（修复前，用真函数跑）
 *
 * ```ts
 * const push = (dimension, delta) => {
 *   if (!result.some(item => item.dimension === dimension)) result.push({ dimension, delta });
 * };
 * if (/决裂|背叛|仇恨|反目/.test(text)) { push('resentment', 6); push('trust', -5); }
 * else if (/敌对|冲突|怀疑|争执/.test(text)) { ... }
 * else if (/师徒|拜师|.../) { push('trust', 2); }
 * else if (/信任|亲近|结盟|并肩|相救|帮助/.test(text)) { push('trust', 3); }
 * ```
 *
 * 两处 bug 叠加：
 *
 * 1. **`push` 只保留首个值** —— 同一维度的后续增量被丢弃；
 * 2. **`else if` 链互斥** —— 只走第一个命中的分支。
 *
 * | 输入 | 修复前 | 应得 |
 * |---|---|---|
 * | 他背叛了我，但后来我信任了他 | trust **-5** | trust **-2**（-5+3）|
 * | 师徒反目，从此决裂 | trust **-5** | trust **-3**（-5+2）|
 *
 * 后果：关系变化被单方面判为恶化，后续的和解信号完全丢失。
 *
 * ## 修法
 *
 * 改为累加：所有命中的信号都 `add()`，正负抵消后返回净增量；
 * 净增量为 0 的维度不输出。
 *
 * ## 本测试锁什么
 *
 * 1. 「背叛后信任」的 trust 是净负值而非 -5；
 * 2. 「师徒反目」的 trust 是 -3（-5+2）；
 * 3. 纯负面仍得 -5；
 * 4. 纯正面仍得 +3；
 * 5. 正负完全抵消时不输出该维度。
 */
import { describe, expect, it } from 'vitest';
import { qualitativeDeltas } from '@/engine/relationship-change-queue';

function deltaOf(text: string, dimension: string): number | undefined {
    return qualitativeDeltas(text).find(d => d.dimension === dimension)?.delta;
}

describe('AR77 缺陷 205：关系增量累加', () => {
    it('「背叛后信任」的 trust 是净负值而非 -5', () => {
        const d = deltaOf('他背叛了我，但后来我信任了他。', 'trust');
        expect(d).toBe(-2);
    });

    it('「师徒反目」的 trust 是 -3（-5+2）', () => {
        const d = deltaOf('师徒反目，从此决裂。', 'trust');
        expect(d).toBe(-3);
    });

    it('纯负面仍得 -5', () => {
        expect(deltaOf('他背叛了我。', 'trust')).toBe(-5);
    });

    it('纯正面仍得 +3', () => {
        expect(deltaOf('他们并肩作战。', 'trust')).toBe(3);
    });

    it('resentment 也会累加（背叛 +6，冲突 +2）', () => {
        const d = deltaOf('他背叛了我，我们之间充满冲突。', 'resentment');
        expect(d).toBe(8);
    });

    it('正负完全抵消时不输出该维度', () => {
        // -5（背叛）+ 3（信任）+ 2（师徒）= 0
        const result = qualitativeDeltas('他背叛了我，但后来我信任了他，我们是师徒。');
        expect(result.some(d => d.dimension === 'trust')).toBe(false);
    });

    it('多维度信号都能同时输出', () => {
        const result = qualitativeDeltas('他背叛了我，我既恐惧又依赖她。');
        const dims = result.map(d => d.dimension);
        expect(dims).toContain('resentment');
        expect(dims).toContain('fear');
        expect(dims).toContain('dependence');
    });

    it('无信号返回空数组', () => {
        expect(qualitativeDeltas('他走在路上。')).toEqual([]);
    });
});
