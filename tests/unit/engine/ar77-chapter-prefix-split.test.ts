/**
 * ar77-chapter-prefix-split.test.ts — 章节行带导出前缀时仍须分章（AR77 缺陷 166）
 *
 * ## 真实现象
 *
 * 517 万字书稿的 `商业价值.md` 里「各章详情」：
 * ```
 * | 第一章 | 0 | 0 | 0 | ✅ 正常 |
 * | 第二章 | 0 | - | 0 | 目标清晰度: 0 |
 * | 第三章 | 0 | - | 0 |  |
 * ```
 * 73 万字的书不可能每章 0 字。
 *
 * ## 根因
 *
 * `splitChapters` 的正则要求 `^第N章` **严格在行首**：
 * ```ts
 * const chapterRegex = new RegExp(`^第[一-龥\d]+[章部卷回折]`, 'gm');
 * ```
 * 但真实书稿（导出工具产物）的分章行是 `章节目录 第一章 地府` ——
 * 「第」前面有 5 个字符的标记。实测 1580 个章节行**一个都匹配不到**，
 * `splitChapters` 返回空 → `validateGoldenThreeChapters` 早退返回空结果
 * → 三个 wordCount 全 0。
 *
 * ## 修法（不用白名单）
 *
 * 允许章节标记前有**短前缀**（≤12 字符），但同时要求整行像**标题行**：
 * - 长度 ≤ 40
 * - 不含句读/引号（`。！？；，、“”"'’`）
 *
 * 后两条排除正文里偶然出现的「第N章」。实测该书正文里确实有
 * `    "就这。"黑牙指...第N章...` 这类句子，若不排除会被误当章节起点。
 *
 * 另外章节起始位置取「第」的位置而非前缀起点，避免章节正文带上导出标记。
 */
import { describe, expect, it } from 'vitest';
import { CommercialDeconstructor } from '@/engine/deconstructors/commercial-deconstructor';

type Internals = {
    splitChapters(text: string): Array<{ startIndex: number; endIndex: number; index: number }>;
};

function makeDeconstructor(): Internals {
    return new CommercialDeconstructor() as unknown as Internals;
}

describe('AR77 缺陷 166：章节行带导出前缀', () => {
    it('行首严格「第N章」仍正常分章（不回归）', () => {
        const text = [
            '第一章 起始',
            '内容一'.repeat(50),
            '第二章 发展',
            '内容二'.repeat(50),
            '第三章 高潮',
            '内容三'.repeat(50),
        ].join('\n');

        const chapters = makeDeconstructor().splitChapters(text);
        expect(chapters).toHaveLength(3);
        expect(chapters[0].startIndex).toBe(0);
    });

    it('带「章节目录 」前缀的分章行也能识别（真实书稿形态）', () => {
        const text = [
            '章节目录 第一章 地府',
            '内容一'.repeat(50),
            '章节目录 第二章 投胎',
            '内容二'.repeat(50),
            '章节目录 第三章 降生',
            '内容三'.repeat(50),
        ].join('\n');

        const chapters = makeDeconstructor().splitChapters(text);
        expect(chapters).toHaveLength(3);
    });

    it('章节正文不含导出前缀（startIndex 指向「第」）', () => {
        const text = [
            '章节目录 第一章 地府',
            '正文内容'.repeat(30),
        ].join('\n');

        const chapters = makeDeconstructor().splitChapters(text);
        expect(chapters).toHaveLength(1);
        const chapterText = text.slice(chapters[0].startIndex, chapters[0].endIndex);
        expect(chapterText.startsWith('第一章')).toBe(true);
        expect(chapterText.includes('章节目录')).toBe(false);
    });

    it('正文句子里提到「第N章」不被当作章节起点', () => {
        const text = [
            '第一章 起始',
            '内容一'.repeat(50),
            '他翻到书的最后，看到“第1580章 大结局”这几个字，忽然笑了。',
            '内容二'.repeat(50),
            '第二章 发展',
            '内容三'.repeat(50),
        ].join('\n');

        const chapters = makeDeconstructor().splitChapters(text);
        // 只应有 2 个真章节；句子里的「第1580章」被标题行判据排除
        expect(chapters).toHaveLength(2);
    });

    it('过长的行即使含「第N章」也不当章节（标题行判据）', () => {
        const longMention = '这是一段很长的正文说明' + '内容'.repeat(30) + '第1580章 出现在这里但这不是标题';
        const text = [
            '第一章 起始',
            '内容一'.repeat(50),
            longMention,
            '内容二'.repeat(50),
        ].join('\n');

        const chapters = makeDeconstructor().splitChapters(text);
        expect(chapters).toHaveLength(1);
    });

    it('无任何章节标记时返回空数组（保持原有契约）', () => {
        const text = '这是一段没有任何章节标记的连续文本。'.repeat(20);
        expect(makeDeconstructor().splitChapters(text)).toEqual([]);
    });
});
