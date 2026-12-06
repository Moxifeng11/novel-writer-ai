/**
 * ar76-rhythm-segmentation.test.ts — 节奏分析的分段粒度（缺陷 118）
 *
 * 真实事故：第 1 章正文 5,191 字，「节奏分析」面板给出的结论与正文页观感差距极大。
 *
 * 根因：`RhythmAnalyzer#analyze` 只按「空行」分段（`text.split(/\n{2,}/)`），
 * 但中文小说正文的默认格式是**单换行 + 全角空格缩进**（`　　`），空行极少。
 * 实测该章按空行只切出 **2 段**（12 字 + 5,178 字），真实段落是 **43 段**
 * （`text.split('\n')` 的非空行数）。一段 5,178 字的"段落"算出的
 * avgSentenceLen / density / pace 全部失真，结论自然与正文观感无关。
 *
 * 契约：
 *   - 单换行缩进格式 → 每行一段；
 *   - 空行分隔格式 → 每块一段；
 *   - 混用格式 → 两种都切；
 *   - 段落数应与肉眼所见一致（不再把整章压成一两段）。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { RhythmAnalyzer } from '../../../engine/rhythm-analyzer';

const root = path.resolve(__dirname, '../../..');

/** 取私有的分段函数做行为断言（不改可见性） */
function splitParagraphs(text: string): string[] {
    const analyzer = new RhythmAnalyzer();
    return (analyzer as unknown as { splitParagraphs(t: string): string[] }).splitParagraphs(text);
}

describe('正文分段粒度', () => {
    it('单换行 + 全角缩进：每行一段', () => {
        const text = '　　第一段内容。\n　　第二段内容。\n　　第三段内容。';
        expect(splitParagraphs(text)).toEqual(['第一段内容。', '第二段内容。', '第三段内容。']);
    });

    it('空行分隔：每块一段', () => {
        const text = '第一段。\n\n第二段。\n\n第三段。';
        expect(splitParagraphs(text)).toEqual(['第一段。', '第二段。', '第三段。']);
    });

    it('混用：块内再按行切', () => {
        const text = '　　第一行。\n　　第二行。\n\n　　第三行。';
        expect(splitParagraphs(text)).toEqual(['第一行。', '第二行。', '第三行。']);
    });

    it('真实章节：段落数接近肉眼所见（不再压成一两段）', () => {
        const sample = path.join(root, 'tests/fixtures/rhythm-sample-chapter.md');
        // 夹具不存在时用等价结构合成，保证测试自足
        const text = fs.existsSync(sample)
            ? fs.readFileSync(sample, 'utf8')
            : Array.from({ length: 40 }, (_, i) => `　　第${i + 1}段正文内容，用于模拟真实章节的段落密度。`).join('\n');
        const byLine = text.split(/\r?\n/).filter(line => line.trim().length > 0).length;
        const paragraphs = splitParagraphs(text);
        expect(paragraphs.length).toBeGreaterThanOrEqual(Math.min(byLine, 20));
        // 关键回归：绝不能把整章压成 1-2 段
        expect(paragraphs.length).toBeGreaterThan(2);
    });

    it('CRLF 换行同样正确切分', () => {
        const text = '　　第一段。\r\n　　第二段。\r\n　　第三段。';
        expect(splitParagraphs(text)).toEqual(['第一段。', '第二段。', '第三段。']);
    });
});

describe('analyze 使用新分段', () => {
    it('analyze 不再只按空行分段', () => {
        const src = fs.readFileSync(path.join(root, 'engine/rhythm-analyzer.ts'), 'utf8');
        expect(src).not.toMatch(/const paragraphs = text\.split\(\/\\n\{2,\}\/\)/);
        expect(src).toContain('this.splitParagraphs(text)');
    });

    it('短正文仍返回空分析（<100 字保护不变）', async () => {
        const analysis = await new RhythmAnalyzer().analyze('太短');
        expect(analysis.segments.length).toBe(0);
    });

    it('40 段正文能产出多个 segment（旧实现只会有 1 个）', async () => {
        const text = Array.from({ length: 40 }, (_, i) => `　　第${i + 1}段，他握紧残灯继续向前走，脚步声在夜里格外清晰。`).join('\n');
        const analysis = await new RhythmAnalyzer().analyze(text);
        expect(analysis.segments.length).toBeGreaterThan(10);
    });
});
