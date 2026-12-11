/**
 * ar77-foreshadow-name-not-filler.test.ts — 伏笔名不能是普通词（AR77 缺陷 211，R6 P0）
 *
 * ## 实测证据（修复前，用真函数跑）
 *
 * ```ts
 * const patterns = [
 *   { pattern: /那东西/g }, { pattern: /神秘人/g }, { pattern: /黑衣人/g },
 *   { pattern: /传说中的[^，。；！？\s]{1,6}/g },   // ← 会把动作也切进去
 *   { pattern: /据说/g }, { pattern: /传闻/g }, { pattern: /那件事/g },
 *   { pattern: /当年的事/g }, { pattern: /总有一天/g },
 *   { pattern: /三年后/g }, { pattern: /五年后/g },
 * ];
 * const content = match[0];   // ← 直接拿匹配文本当伏笔名
 * ```
 *
 * 输入 7 句普通叙述，产出 7 条「伏笔」：
 * ```
 * 据说 / 传闻 / 总有一天 / 三年后 / 那件事 / 神秘人
 * 传说中的剑客出现在渡        ← 把动作也切进去了
 * ```
 *
 * 这些会被 `appendForeshadowToContent` **无条件写进伏笔库**，
 * 用户点一次「应用变更」就多出 7 条噪声伏笔。
 *
 * ## 修法
 *
 * 1. **泛词不作为伏笔名**（据说/传闻/总有一天/三年后/五年后/那件事/当年的事）——
 *    它们只能证明「这段可能埋了伏笔」，不能证明「伏笔叫什么」。
 *    改为合并成 1 条「疑似伏笔」，`name` 留空。
 * 2. `传说中的X` 只取 X，且 X 必须通过 `looksLikeNoun` 校验（排除动词/虚词结尾）。
 * 3. **写入侧**：`name` 为空的条目不写入伏笔库（只用于报告提示）。
 *
 * ## 本测试锁什么
 *
 * 1. 7 句普通叙述不再产出 7 条具名伏笔；
 * 2. 泛词合并成 1 条无名「疑似」；
 * 3. 「传说中的剑客」只取「剑客」，不含动作；
 * 4. 神秘人/黑衣人仍作为具名条目保留；
 * 5. 无名条目不会被写入伏笔库（`appendForeshadowToContent` 前有 name 守卫）。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { AnalysisReportEngine } from '@/engine/analysis-report-engine';

type Detector = {
    detectNewForeshadows(text: string, ch: number): Array<{ name: string; changeType: string; context: string }>;
};

function makeDetector(): Detector {
    return new AnalysisReportEngine(
        {} as never,
        { callAI: async () => ({ content: '[]' }) } as never,
        {} as never,
    ) as unknown as Detector;
}

const FILLER_TEXT = [
    '据说这座山里有妖怪。',
    '传闻那个村子早就没人了。',
    '总有一天我会回来。',
    '三年后，他终于回来了。',
    '那件事一直压在他心里。',
    '神秘人站在雨里。',
    '传说中的剑客出现在渡口。',
].join('\n\n');

describe('AR77 缺陷 211：伏笔名不能是普通词', () => {
    it('7 句普通叙述不再产出 7 条具名伏笔', () => {
        const r = makeDetector().detectNewForeshadows(FILLER_TEXT, 7);
        const named = r.filter(f => f.name && f.name.trim());
        // 修复前是 7 条；修复后只剩「神秘人」+「剑客」这类具名
        expect(named.length).toBeLessThanOrEqual(3);
    });

    it('「据说」「传闻」「总有一天」不再作为伏笔名', () => {
        const r = makeDetector().detectNewForeshadows(FILLER_TEXT, 7);
        const names = r.map(f => f.name);
        expect(names).not.toContain('据说');
        expect(names).not.toContain('传闻');
        expect(names).not.toContain('总有一天');
        expect(names).not.toContain('三年后');
        expect(names).not.toContain('那件事');
    });

    it('泛词合并成 1 条无名「疑似」', () => {
        const r = makeDetector().detectNewForeshadows(FILLER_TEXT, 7);
        const unnamed = r.filter(f => !f.name || !f.name.trim());
        expect(unnamed.length).toBe(1);
        expect(unnamed[0].context).toContain('疑似伏笔');
    });

    it('「传说中的剑客」只取「剑客」，不含动作', () => {
        const r = makeDetector().detectNewForeshadows('传说中的剑客出现在渡口。', 3);
        const names = r.map(f => f.name);
        expect(names).toContain('剑客');
        // 旧实现会产出「传说中的剑客出现在渡」
        expect(names.some(n => n.includes('出现在'))).toBe(false);
    });

    it('神秘人仍作为具名条目保留', () => {
        const r = makeDetector().detectNewForeshadows('神秘人站在雨里。', 1);
        expect(r.map(f => f.name)).toContain('神秘人');
    });

    it('写入侧有 name 守卫（无名条目不落库）', () => {
        const src = readFileSync('engine/analysis-report-engine.ts', 'utf8');
        // 在 appendForeshadowToContent 调用前必须有 name 非空判断
        const idx = src.indexOf('appendForeshadowToContent(content, {');
        expect(idx).toBeGreaterThan(0);
        const before = src.slice(Math.max(0, idx - 400), idx);
        expect(before).toContain('f.name');
        expect(before).toMatch(/if\s*\(\s*!f\.name/);
    });
});
