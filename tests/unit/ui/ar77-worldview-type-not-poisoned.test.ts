/**
 * ar77-worldview-type-not-poisoned.test.ts — 题材分类不能自我毒化（AR77 缺陷 208）
 *
 * ## 实测证据（修复前，用真函数跑）
 *
 * ```ts
 * for (const { keys, type } of typePatterns) {
 *   for (const k of keys) {
 *     if (text.includes(k)) { result.worldType = type; break; }
 *   }
 * }
 * result.forbiddenElements = forbiddenMap[result.worldType] || '';
 * ```
 *
 * 全文 `includes` 首个命中，**不区分「是」与「禁止」**：
 *
 * ```
 * 科幻稿：
 *   # 星环纪元
 *   时代背景：公元 2387 年，人类已殖民三个星系。
 *   力量体系：基因改造与神经接口。
 *   ## 禁忌
 *   禁止：飞剑、仙气、修仙体系、魔法。
 *
 * → worldType = 修仙
 * → forbiddenElements = "手机、电脑、汽车、飞机、现代科技产品、现代通讯设备"
 * ```
 *
 * 也就是说：**一本科幻小说被告知「这个世界没有现代科技」**，
 * 而这条禁忌会被注入 `body-v4-prompts.ts:19` 的生成 prompt。
 * 作者写了「禁止修仙」，系统读成「这是修仙世界」并反向禁掉现代科技 —— 自我毒化。
 *
 * ## 修法
 *
 * 1. 优先读结构化字段（`题材：X` / `类型：X`）；
 * 2. 回退关键词时，先**剥掉「禁止/禁忌/避免/不要/不得」段落**再扫；
 * 3. 补齐科幻词（星系/基因改造/飞船/太空/机器人/人工智能）——
 *    实测科幻稿常写「殖民三个星系」而不出现「科幻」二字。
 *
 * ## 本测试锁什么
 *
 * 1. 科幻稿的「禁忌：修仙体系」不再把题材判成修仙；
 * 2. 科幻稿能正确识别为科幻（星系/基因改造）；
 * 3. 修仙稿的「禁忌：手机电脑」不再把题材判成都市；
 * 4. 结构化字段「题材：X」优先于关键词；
 * 5. 真的没有任何题材词时判空（不瞎猜）。
 */
import { describe, expect, it } from 'vitest';
import { extractWorldviewMeta } from '@/ui/utils/worldview-utils';

const SCIFI_WITH_FORBIDDEN = `# 星环纪元

时代背景：公元 2387 年，人类已殖民三个星系。

力量体系：基因改造与神经接口。

## 禁忌
禁止：飞剑、仙气、修仙体系、魔法。
`;

const XIANXIA_WITH_FORBIDDEN = `# 九霄

题材：修仙

时代背景：上古洪荒。

力量体系：炼气、筑基、金丹、元婴。

## 禁忌
禁止：手机、电脑、现代科技。
`;

describe('AR77 缺陷 208：题材分类不能自我毒化', () => {
    it('科幻稿的「禁忌：修仙体系」不再把题材判成修仙', () => {
        const r = extractWorldviewMeta(SCIFI_WITH_FORBIDDEN);
        expect(r.worldType).not.toBe('修仙');
    });

    it('科幻稿能正确识别为科幻（星系 / 基因改造）', () => {
        const r = extractWorldviewMeta(SCIFI_WITH_FORBIDDEN);
        expect(r.worldType).toBe('科幻');
    });

    it('科幻稿的禁忌要素不是「现代科技产品」（自我毒化的核心症状）', () => {
        const r = extractWorldviewMeta(SCIFI_WITH_FORBIDDEN);
        expect(r.forbiddenElements).not.toContain('手机');
        expect(r.forbiddenElements).not.toContain('现代科技产品');
        // 应该禁的是修仙要素
        expect(r.forbiddenElements).toContain('飞剑');
    });

    it('修仙稿的「禁忌：手机电脑」不再把题材判成都市', () => {
        const r = extractWorldviewMeta(XIANXIA_WITH_FORBIDDEN);
        expect(r.worldType).not.toBe('都市异能');
    });

    it('结构化字段「题材：修仙」优先于关键词扫描', () => {
        const r = extractWorldviewMeta(XIANXIA_WITH_FORBIDDEN);
        expect(r.worldType).toBe('修仙');
    });

    it('完全无题材词时判空（不瞎猜）', () => {
        const r = extractWorldviewMeta('# 无名\n\n一个关于山与海的故事。\n');
        expect(r.worldType).toBe('');
        expect(r.forbiddenElements).toBe('');
    });

    it('「## 禁忌」整段被剔除，但段前的题材信号保留', () => {
        const text = `# 测试

类型：奇幻

## 禁忌
禁止：科幻、机甲、飞船。
`;
        const r = extractWorldviewMeta(text);
        expect(r.worldType).toBe('奇幻');
    });
});
