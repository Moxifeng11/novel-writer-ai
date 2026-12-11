/**
 * ar77-foreshadow-recovered-negation.test.ts — 「尚未回收」不能被判已回收（AR77 缺陷 210，R6 P0）
 *
 * ## 实测证据（修复前）
 *
 * ```ts
 * const recovered = instr.uf
 *     .filter(u => /已揭示|回收|revealed/i.test(u.value))   // ← 子串匹配
 *     .map(u => ({ name: u.name, changeType: 'recovered' as const, context: u.value }));
 * ```
 *
 * | 状态值 | 判定 |
 * |---|---|
 * | 已揭示 | recovered ✓ |
 * | **尚未回收** | **recovered ✗** |
 * | **待回收** | **recovered ✗** |
 * | **未回收** | **recovered ✗** |
 * | **not revealed** | **recovered ✗** |
 *
 * 后果：用户点「应用变更」后，`applyForeshadowChanges` 调
 * `moveForeshadowToRevealedInContent` —— **未回收的伏笔被搬进「已揭示」区**，
 * 直接写坏项目里的伏笔库文件。
 *
 * ## 修法
 *
 * 1. 先排除否定语境：`尚未|未|没|待` + 英文 `not|never|unrevealed`
 * 2. 再精确匹配完成态：`已揭示|已回收|\brevealed\b`
 * 3. 英文用词边界（`\brevealed\b`），避免 `sun`/`sunday` 之类误伤
 *
 * ## 本测试锁什么
 *
 * 1. 四种否定写法全部判未回收；
 * 2. 两种完成态判已回收；
 * 3. 带章节号注记的完成态仍判已回收；
 * 4. 英文 not revealed / unrevealed 判未回收；
 * 5. 「回收中」不判已回收（进行时不是完成态）。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * 从源码里抽出 isRecovered 的实现并求值。
 *
 * 为什么这样测：`isRecovered` 是 `analyzeFromReport` 内的局部函数，
 * 无法直接 import。用源码抽取保证锁的是真代码而不是复制品。
 */
function extractIsRecovered(): (value: string) => boolean {
    const src = readFileSync('engine/analysis-report-engine.ts', 'utf8');
    const start = src.indexOf('const isRecovered = (value: string): boolean => {');
    if (start < 0) throw new Error('未找到 isRecovered');
    const end = src.indexOf('\n        };', start);
    if (end < 0) throw new Error('未找到 isRecovered 结束');
    const body = src.slice(start, end + '\n        };'.length);
    // 去掉类型注解后求值
    const js = body
        .replace('const isRecovered = (value: string): boolean => {', 'return (value) => {')
        .replace(/\n        };$/, '\n        };');
    // eslint-disable-next-line no-new-func
    return new Function(`${js}`)() as (value: string) => boolean;
}

const isRecovered = extractIsRecovered();

describe('AR77 缺陷 210：「尚未回收」不能被判已回收', () => {
    it('「尚未回收」判未回收', () => {
        expect(isRecovered('尚未回收')).toBe(false);
    });

    it('「待回收」判未回收', () => {
        expect(isRecovered('待回收')).toBe(false);
    });

    it('「未回收」判未回收', () => {
        expect(isRecovered('未回收')).toBe(false);
    });

    it('「not revealed」判未回收', () => {
        expect(isRecovered('not revealed')).toBe(false);
    });

    it('「已揭示」判已回收', () => {
        expect(isRecovered('已揭示')).toBe(true);
    });

    it('「已回收」判已回收', () => {
        expect(isRecovered('已回收')).toBe(true);
    });

    it('「已揭示（第 30 章）」判已回收', () => {
        expect(isRecovered('已揭示（第 30 章）')).toBe(true);
    });

    it('「revealed」判已回收', () => {
        expect(isRecovered('revealed')).toBe(true);
    });

    it('「回收中」不判已回收（进行时不是完成态）', () => {
        expect(isRecovered('回收中')).toBe(false);
    });

    it('「unrevealed」判未回收', () => {
        expect(isRecovered('unrevealed')).toBe(false);
    });

    it('空值判未回收', () => {
        expect(isRecovered('')).toBe(false);
    });
});
