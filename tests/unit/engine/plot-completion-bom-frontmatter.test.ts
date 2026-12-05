/**
 * AR58 缺陷 76：情节完成度引擎的 frontmatter 剥离只认 LF，BOM/CRLF 正文把 frontmatter 算进字数。
 *
 * `engine/plot-completion-engine.ts#evaluate`：
 *
 *   const cleanText = text.replace(/^---\n[\s\S]*?\n---\n?/, '').trim();
 *   const wordCount = cleanText.length;
 *   if (wordCount < PLOT_COMPLETION_MIN_EVALUABLE_CHARS) return this.getEmptyResult(wordCount);
 *
 * 两个问题：
 *  1. `^---\n` 遇 BOM 直接不匹配 → 整段 frontmatter 留在 cleanText；
 *  2. `\n---\n?` 的闭合行只认 LF，CRLF 文件在闭合处不匹配 → 同样剥不掉。
 *
 * 后果：`wordCount` 把 frontmatter 一起算进去。前引面板 B 的「无法评估」门槛是 50 字，
 * 一段只有 20 字的正文 + 40 字 frontmatter 就会越过门槛，进入正常评分，
 * 得到虚高的完成度（且面板显示的字数也不对）。
 *
 * 输入来源：`ui/monitor-panel-b.ts#runCompletionEval` 用 `this.currentChapterText`，
 * 由 `CoWritingView` 传入编辑器内容；外部编辑器打开过的正文会带 CRLF/BOM。
 */
import { describe, expect, it } from 'vitest';
import { PlotCompletionEngine } from '@/engine/plot-completion-engine';
import { PLOT_COMPLETION_MIN_EVALUABLE_CHARS } from '@/shared/thresholds';

const BODY = '他把剑收回鞘里，转身走进雨里。';  // 18 字，低于 50 门槛
const LONG_FM = [
    '---',
    'title: 第1章 试炼',
    'status: settled',
    'tags: [正文, nw/章节/正文]',
    'word_count: 3200',
    '备注: 这是一段很长的 frontmatter，用来把总字符数推过下限门槛',
    '---',
    '',
].join('\n');

/** 把 LF 文本转 CRLF */
const toCrlf = (s: string): string => s.replace(/\n/g, '\r\n');

function evaluateWordCount(text: string): number {
    const engine = new PlotCompletionEngine();
    return engine.evaluate(text).wordCount;
}

describe('AR58 情节完成度引擎剥离 frontmatter 时须容忍 BOM/CRLF（缺陷 76）', () => {
    it('LF 正文：wordCount 不含 frontmatter（基准）', () => {
        const wc = evaluateWordCount(`${LONG_FM}${BODY}`);
        expect(wc).toBe(BODY.length);
    });

    it('CRLF 正文：wordCount 不含 frontmatter', () => {
        const wc = evaluateWordCount(toCrlf(`${LONG_FM}${BODY}`));
        expect(wc).toBe(BODY.length);
    });

    it('BOM 正文：wordCount 不含 frontmatter', () => {
        const wc = evaluateWordCount(`\uFEFF${LONG_FM}${BODY}`);
        expect(wc).toBe(BODY.length);
    });

    it('BOM + CRLF 正文：wordCount 不含 frontmatter', () => {
        const wc = evaluateWordCount(`\uFEFF${toCrlf(`${LONG_FM}${BODY}`)}`);
        expect(wc).toBe(BODY.length);
    });

    it('短稿 + 长 frontmatter 不得越过「可评估」门槛（BOM 场景）', () => {
        const text = `\uFEFF${LONG_FM}${BODY}`;
        // 正文 18 字 < 50：必须判定为不可评估（wordCount 保持真实正文长度）
        expect(evaluateWordCount(text)).toBeLessThan(PLOT_COMPLETION_MIN_EVALUABLE_CHARS);
    });

    it('短稿 + 长 frontmatter 不得越过门槛（CRLF 场景）', () => {
        const text = toCrlf(`${LONG_FM}${BODY}`);
        expect(evaluateWordCount(text)).toBeLessThan(PLOT_COMPLETION_MIN_EVALUABLE_CHARS);
    });

    it('无 frontmatter 的正文不受影响（回归）', () => {
        expect(evaluateWordCount(BODY)).toBe(BODY.length);
        expect(evaluateWordCount(toCrlf(BODY))).toBe(BODY.length);
    });
});

describe('AR58 姊妹引擎 cleanText 同样须容忍 BOM（缺陷 76 同族）', () => {
    it('QualityScoreEngine：BOM 正文的 wordCount 不含 frontmatter', async () => {
        const { QualityScoreEngine } = await import('@/engine/quality/quality-score-engine');
        const engine = new QualityScoreEngine();
        const text = `\uFEFF${LONG_FM}${BODY.repeat(10)}`;
        const result = await engine.evaluate(text);
        expect(result.wordCount).toBe(BODY.repeat(10).length);
    });

    it('QualityScoreEngine：CRLF 正文的 wordCount 不含 frontmatter（既有能力回归）', async () => {
        const { QualityScoreEngine } = await import('@/engine/quality/quality-score-engine');
        const engine = new QualityScoreEngine();
        const text = toCrlf(`${LONG_FM}${BODY.repeat(10)}`);
        const result = await engine.evaluate(text);
        expect(result.wordCount).toBe(BODY.repeat(10).length);
    });

    it('QualityScoreEngine：无 frontmatter 的 BOM 正文不受影响（回归）', async () => {
        const { QualityScoreEngine } = await import('@/engine/quality/quality-score-engine');
        const engine = new QualityScoreEngine();
        const body = BODY.repeat(10);
        const result = await engine.evaluate(`\uFEFF${body}`);
        expect(result.wordCount).toBe(body.length);
    });
});
