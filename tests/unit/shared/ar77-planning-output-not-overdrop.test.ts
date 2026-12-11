/**
 * ar77-planning-output-not-overdrop.test.ts — 清单体正文不能被当规划丢弃（AR77 缺陷 209）
 *
 * ## 实测证据（修复前）
 *
 * ```ts
 * return leaked
 *     || markerHits >= 2
 *     || (headings >= 1 && bullets + numbered >= 2)
 *     || bullets + numbered >= 6        // ← 单条件成立就丢
 *     || labelTitle;
 * ```
 *
 * | 输入 | 判定 | 问题 |
 * |---|---|---|
 * | 真规划（`### 分析与规划` + 3 条 + `写作总计`）| true | 正确 |
 * | 正文含 6 条短列表（`- 他走了` …）| **true** | 清单体正文被丢弃 |
 *
 * `isPlanningOutput` 返回 true 时，`co-writer-engine.ts:1464/1598`
 * **直接丢弃整个候选**，用户在协同写作界面只看到「模型输出的是分析/规划而非正文，请重试」。
 * 分镜式短句、清单体叙事在网文里都合法。
 *
 * ## 修法
 *
 * `bullets + numbered >= 6` 改为**三条件同时成立**：
 * 1. 列表项 ≥ 6
 * 2. 列表项平均长度 < 15 字（规划项是短标签，正文项是句子）
 * 3. 全文句读 `。！？` < 3 个（规划用列表代替句子）
 *
 * ## 本测试锁什么
 *
 * 1. 真规划仍判 true（拦截不退化）；
 * 2. 清单体正文（带句号）不再被判 true；
 * 3. 纯规划列表（短标签无句号）仍判 true；
 * 4. 带章节标题的正文不误判；
 * 5. 场景标签开头的正文不误判。
 */
import { describe, expect, it } from 'vitest';
import { isPlanningOutput } from '@/shared/api-response-utils';

describe('AR77 缺陷 209：清单体正文不能被当规划丢弃', () => {
    it('真规划仍判 true（拦截不退化）', () => {
        const planning = [
            '### 分析与规划',
            '**设定分析：** 本章需要紧张开场。',
            '- 人物动机：主角要复仇',
            '- 情感线索：愤怒转冷静',
            '- 具体建议：先写雨夜',
            '写作总计：1500 字',
        ].join('\n');
        expect(isPlanningOutput(planning)).toBe(true);
    });

    it('清单体正文（每项带句号）不再被判 true', () => {
        const proseList = [
            '- 他走了。',
            '- 她没有拦。',
            '- 门关上了。',
            '- 灯灭了。',
            '- 雨停了。',
            '- 天亮了。',
        ].join('\n');
        expect(isPlanningOutput(proseList)).toBe(false);
    });

    it('纯规划列表（短标签、无句号）仍判 true', () => {
        const realPlanningList = [
            '- 设定分析',
            '- 人物动机',
            '- 情感线索',
            '- 具体建议',
            '- 当前章节问题',
            '- 背景氛围',
        ].join('\n');
        expect(isPlanningOutput(realPlanningList)).toBe(true);
    });

    it('带章节标题的正文不误判', () => {
        const text = [
            '## 第七章 夜雨',
            '',
            '沈默推开门，风灌进来，吹得桌上的灯焰晃了晃。',
            '他站在门口没有动，看着屋里那个背对他的人影。',
            '「你回来了。」那人没有回头，声音很轻。',
        ].join('\n\n');
        expect(isPlanningOutput(text)).toBe(false);
    });

    it('场景标签开头的正文不误判', () => {
        const text = [
            '**场景：碎砂渡口**',
            '',
            '沈默推开门，风灌进来。',
            '他站在门口没有动。',
            '「你回来了。」',
        ].join('\n\n');
        expect(isPlanningOutput(text)).toBe(false);
    });

    it('长列表正文（每项都是完整句子）不误判', () => {
        const text = Array.from({ length: 8 }, (_, i) =>
            `- 他第${i + 1}次推开门，风从走廊尽头灌进来，吹得灯焰晃了晃。`).join('\n');
        expect(isPlanningOutput(text)).toBe(false);
    });

    it('空文本判 true（原行为不变）', () => {
        expect(isPlanningOutput('')).toBe(true);
    });
});
