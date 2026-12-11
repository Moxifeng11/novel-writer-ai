/**
 * ar77-appearance-change-not-conflict.test.ts — 外貌「变化」不是矛盾（AR77 缺陷 198）
 *
 * ## 问题
 *
 * `APPEARANCE_CONTRADICTIONS` 把「黑发」与「白发」列为互斥对，
 * 命中即报 **severity: high / confidence: 0.9**，并让 `passed=false`。
 *
 * 但外貌变化有大量**合法**场景：
 * - 功法反噬 / 寿元耗尽（修仙常见）
 * - 一夜白头 / 岁月流逝
 * - 伪装 / 易容 / 染发
 *
 * ## 修法（精确豁免，不动门禁）
 *
 * 句中出现**转换语素**（变/成/染/化作/转为/竟然/转眼/一夜/已是/如今/渐渐/慢慢）
 * → 视为合法变化，不报。
 *
 * **保留 high 严重度**：无转换语素的直接矛盾（设定「一头黑发」正文
 * 「一头金发」）确实是硬冲突，既有 B6 门禁（`character-consistency-b6.test.ts`）
 * 依赖它使 `passed=false`。首版把严重度整体降到 medium 被该门禁测试拦下，
 * 已回滚为「只豁免转换场景」。
 *
 * ## 本测试锁什么
 *
 * 1. 「黑发变白发」「一夜白头」「竟已成雪白」不报；
 * 2. 无转换语素的直接矛盾仍报 **high / 0.9**（门禁不退化）；
 * 3. 建议文案提示「若是功法反噬/伪装等变化，请在文中写明」。
 */
import { describe, expect, it } from 'vitest';
import { CharacterConsistencyChecker } from '@/engine/character-consistency-checker';

type Checker = {
    checkAppearance(
        text: string,
        character: { name: string; appearance: string; abilities?: string },
        allNames: string[],
    ): Promise<Array<{ type: string; severity: string; description: string; confidence: number; suggestion: string }>>;
};

function makeChecker(): Checker {
    return new CharacterConsistencyChecker() as unknown as Checker;
}

const CHAR = { name: '林昭', appearance: '黑发，身材高大', abilities: '剑法' };

describe('AR77 缺陷 198：外貌变化不是矛盾', () => {
    it('「黑发变白」不报（转换语素）', async () => {
        const text = '林昭的黑发变白，像是被抽走了所有生气。';
        const issues = await makeChecker().checkAppearance(text, CHAR, ['林昭']);
        expect(issues.filter(i => i.type === 'appearance')).toEqual([]);
    });

    it('「一夜白头」不报', async () => {
        const text = '林昭一夜白头，众人看了都心惊。';
        const issues = await makeChecker().checkAppearance(text, CHAR, ['林昭']);
        expect(issues.filter(i => i.type === 'appearance')).toEqual([]);
    });

    it('「头发竟已成雪白」不报（竟然 + 成）', async () => {
        const text = '林昭的头发竟已成雪白，他自己都不敢照镜子。';
        const issues = await makeChecker().checkAppearance(text, CHAR, ['林昭']);
        expect(issues.filter(i => i.type === 'appearance')).toEqual([]);
    });

    it('「渐渐花白」不报（渐渐）', async () => {
        const text = '这些年过去，林昭的头发渐渐花白。';
        const issues = await makeChecker().checkAppearance(text, CHAR, ['林昭']);
        expect(issues.filter(i => i.type === 'appearance')).toEqual([]);
    });

    it('无转换语素的直接矛盾仍报 high / 0.9（门禁不退化）', async () => {
        const text = '林昭站在那里，一头白发在风里飘。';
        const issues = await makeChecker().checkAppearance(text, CHAR, ['林昭']);
        const appearance = issues.filter(i => i.type === 'appearance');
        expect(appearance.length).toBeGreaterThan(0);
        expect(appearance[0].severity).toBe('high');
        expect(appearance[0].confidence).toBe(0.9);
    });

    it('建议文案提示「若是功法反噬/伪装等变化，请在文中写明」', async () => {
        const text = '林昭站在那里，一头白发在风里飘。';
        const issues = await makeChecker().checkAppearance(text, CHAR, ['林昭']);
        const appearance = issues.filter(i => i.type === 'appearance');
        expect(appearance[0].suggestion).toContain('功法反噬');
        expect(appearance[0].suggestion).toContain('写明');
    });
});
