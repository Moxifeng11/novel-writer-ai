/**
 * ar77-dialogue-quote-detection.test.ts — 全角引号必须被认出（AR77 缺陷 181）
 *
 * ## 真实数据（《莽荒纪》全本 3,655,346 汉字）
 *
 * ```
 * 正文 “ = 63,983     ” = 63,975
 * 直引号 " = 8        「 = 30
 *
 * 旧实现 dialogueCount = 1   ← 漏掉 100% 的对白
 * ```
 *
 * ## 两处叠加的根因
 *
 * 1. 正则 `marker + '["「『]'` **不认全角双引号 “”**（网文标准写法）；
 * 2. 要求引号**紧跟**动词 → `淡淡道：“……”` 遇到冒号就断。
 *
 * ## 后果（会落盘成结论）
 *
 * `dialogueRatio ≈ 0` → `pace = actions / desc` 失真 →
 * rhythmScore（dialogue 20%）与 characterScore（dialogue 25%）双双被压低 →
 * `quality_passed` 写进 frontmatter（65/70 门槛）。
 *
 * ## 修法
 *
 * 主判据改为**数引号对**（复用 `novel-analyzer.ts` 已验证的 quotePairs），
 * 归属动词降级为补充信号（`attributedDialogueRatio`）。
 */
import { describe, it, expect } from 'vitest';
import { WritingQualityEngine } from '../../../engine/writing-quality-engine';

/** 造一段用全角引号的对白密集正文（模拟真实网文） */
function curlyDialogueText(rounds: number): string {
    const block = [
        '“你来了。”他抬起头，声音很轻。',
        '“我来了。”她说，“路上下了雨。”',
        '“那就坐下吧。”他指了指对面的椅子，',
        '“有些事，该说清楚了。”窗外的雨声渐渐大了起来。',
    ].join('\n\n');
    return Array.from({ length: rounds }, () => block).join('\n\n');
}

describe('AR77 缺陷 181：全角引号对白识别', () => {
    it('全角引号对白被统计（旧实现为 0）', () => {
        const engine = new WritingQualityEngine();
        const result = engine.evaluate(curlyDialogueText(10));
        const rhythm = result.rhythmQuality;
        const ratio = String(rhythm.details.dialogueRatio ?? '');
        // dialogueRatio 形如 "12%"；旧实现是 "0%"
        expect(ratio).not.toBe('0%');
        const numeric = parseFloat(ratio);
        expect(numeric).toBeGreaterThan(0);
    });

    it('角引号「」同样被识别', () => {
        const engine = new WritingQualityEngine();
        const text = '「你来了。」他抬起头。\n\n「我来了。」她说。\n\n'.repeat(8);
        const result = engine.evaluate(text);
        const rhythm = result.rhythmQuality;
        expect(parseFloat(String(rhythm.details.dialogueRatio))).toBeGreaterThan(0);
    });

    it('无对白的纯叙述文本 dialogueRatio 为 0（不误判）', () => {
        const engine = new WritingQualityEngine();
        const text = '他走在山路上，风从背后吹来。远处的云层压得很低，像要下雨。\n\n'.repeat(10);
        const result = engine.evaluate(text);
        const rhythm = result.rhythmQuality;
        expect(String(rhythm.details.dialogueRatio)).toBe('0%');
    });

    it('归属动词比例被暴露（新增字段有消费方）', () => {
        const engine = new WritingQualityEngine();
        const result = engine.evaluate(curlyDialogueText(10));
        const rhythm = result.rhythmQuality;
        // 有对白时必须给出归属比例，否则该字段是死字段
        expect(rhythm.details.attributedDialogueRatio).toBeDefined();
    });

    it('描述密度不再由虚词驱动（的/了/是/在 不算描写）', () => {
        const engine = new WritingQualityEngine();
        // 大量虚词但无描写
        const functionWordText = '他的是在了有很都就又的的是在了有很都就又。\n\n'.repeat(12);
        const result = engine.evaluate(functionWordText);
        const rhythm = result.rhythmQuality;
        // 旧实现里 descRatio 就是虚词密度，会明显大于 0
        expect(Number(rhythm.details.descriptionDensity)).toBe(0);
    });

    it('真描写文本仍有描述密度', () => {
        const engine = new WritingQualityEngine();
        const descText = '风仿佛刀子一样割在脸上，远处的山影像野兽一般蹲伏着。\n\n'.repeat(12);
        const result = engine.evaluate(descText);
        const rhythm = result.rhythmQuality;
        expect(Number(rhythm.details.descriptionDensity)).toBeGreaterThan(0);
    });
});
