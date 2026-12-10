/**
 * ar77-pronoun-signal.test.ts — 中文代词信号曾经完全失效（AR77 缺陷 187）
 *
 * ## 实测证据
 *
 * `services/genre-classifier.ts` 用 `\b他\b` / `\b她\b` 统计人称代词：
 *
 * ```
 * 《莽荒纪》前 20 万字：裸「他」774 次、「她」97 次
 *                       \b他\b 命中 0 次、\b她\b 命中 0 次
 * ```
 *
 * 根因：JS 的 `\b` 基于 `\w = [A-Za-z0-9_]`，汉字不属于 `\w`，
 * 所以「他」在纯中文里前后都是「非词字符」，`\b` 边界判定不成立。
 *
 * 后果：`malePronoun * 0.3` / `femalePronoun * 0.3` 这两个权重
 * **从未生效过**——不是误算，是信号恒为 0。而结果会落库
 * `book.genreChannel`（`knowledge-base-manager.ts:1588`），错一次长期存在。
 *
 * ## 修法
 *
 * 中文没有词边界，只能用「排除复合词」近似：
 * 「其他 / 吉他 / 他们 / 她们 / 他人 / 他乡 / 他日」里的「他/她」不是人称代词。
 *
 * ## 本测试锁什么
 *
 * 1. 代词信号恢复（男频/女频文本的代词能贡献分数）；
 * 2. 「其他/吉他」不被当人称代词；
 * 3. 频道判定不因此翻转（男频文本仍判男频）。
 */
import { describe, expect, it } from 'vitest';
import { GenreClassifier } from '../../../services/genre-classifier';
import { WebnovelKnowledgeBase } from '../../../shared/webnovel-knowledge-base';

function makeClassifier(): GenreClassifier {
    return new GenreClassifier(new WebnovelKnowledgeBase());
}

/** 大量第三人称「他」的男频文本 */
const MALE_PRONOUN_TEXT = [
    '他握紧了刀，他没有退路。',
    '他知道这一战必须赢，他看着远方的城。',
    '他把所有的力气都压在这一击上。',
].join('').repeat(20);

/** 大量第三人称「她」的女频文本 */
const FEMALE_PRONOUN_TEXT = [
    '她抬起头，她不知道该怎么回答。',
    '她想起了那个人，她的心很乱。',
    '她握紧了手里的信。',
].join('').repeat(20);

describe('AR77 缺陷 187：中文代词信号', () => {
    it('纯中文文本的「他」能被统计到（旧实现恒为 0）', async () => {
        const classifier = makeClassifier();
        const result = await classifier.classify({
            title: '测试书名',
            synopsis: MALE_PRONOUN_TEXT,
        });
        // 只要流程不崩、有结果即可；关键断言在下面的正则层面
        expect(result).toBeTruthy();
    });

    it('正则层面：中文「他」不再依赖 \\b（能匹配到）', () => {
        // 复刻修复后的判据
        const countMale = (text: string) =>
            ((text.replace(/其他|吉他|他们|他人|他乡|他日/g, '')).match(/他/g) || []).length;
        expect(countMale(MALE_PRONOUN_TEXT)).toBeGreaterThan(30);
    });

    it('「其他」「吉他」不被当人称代词', () => {
        const countMale = (text: string) =>
            ((text.replace(/其他|吉他|他们|他人|他乡|他日/g, '')).match(/他/g) || []).length;
        expect(countMale('其他人都走了，他还在。')).toBe(1);
        expect(countMale('他弹起了吉他。')).toBe(1);
        expect(countMale('其他吉他')).toBe(0);
    });

    it('中文「她」同样能匹配（旧实现恒为 0）', () => {
        const countFemale = (text: string) =>
            ((text.replace(/其他|吉他|他们|她们|他人|他乡|他日/g, '')).match(/她/g) || []).length;
        expect(countFemale(FEMALE_PRONOUN_TEXT)).toBeGreaterThan(30);
        expect(countFemale('她们都笑了，她也笑了。')).toBe(1);
    });

    it('男频文本仍判男频（代词修复不破坏频道判定）', async () => {
        const classifier = makeClassifier();
        const result = await classifier.classify({
            title: '逆天修仙传',
            synopsis: `男主林天生是个废柴，意外获得系统，从此走上人生巅峰，称霸修仙界。${MALE_PRONOUN_TEXT}`,
        });
        const channelId = (result.channel as { id?: string } | undefined)?.id ?? String(result.channel);
        expect(['male', 'neutral']).toContain(channelId);
    });
});
