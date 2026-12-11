/**
 * ar77-prose-merge-speaker-vs-scene.test.ts — 对话后只合并「说话人神态」，不合并「场景描写」（AR77 缺陷 218，R6 P1）
 *
 * ## 实测证据（修复前，用真函数跑）
 *
 * ```ts
 * if (prevDialogue && (isSpeechTag(next) || (!nextDialogue && nextChars <= 60))) { 合并 }
 * ```
 *
 * `isSpeechTag` 只做 `SPEECH_VERB_RE.test(trimmed)` —— 段落里任意位置出现「道」就算。
 * 「街道上没有人」含「道」→ 被判对话归属 → 并入上一段对话。
 *
 * | 输入 | 判定 | 应得 |
 * |---|---|---|
 * | 「“站直了。”」+「沈铁山的声音压得极低…」 | 合并 | 合并 ✓（说话人神态）|
 * | 「“走吧。”」+「街道上没有人，只有风穿过回廊的声音。」 | **合并** | 不合并（场景描写）|
 * | 「“走吧。”」+ 长叙述（≤60 字）| **合并** | 不合并 |
 *
 * 后两条会把场景描写塞进对话段，改变说话人归属的视觉呈现。
 * `naturalParagraphMode` 默认 true，影响**全部 AI 正文**。
 *
 * ## 修法（三处）
 *
 * 1. `isSpeechTag`：单字动词必须**紧邻引号**（`说道：` / `问“` / `”他说`）；
 *    多字归属词（低声/沉声/补了一句…）直接放行。
 * 2. `shouldMerge` 的对话后分支：短叙述必须含**句首说话人指代 + 声音/语气/神情**。
 * 3. `shouldMerge` 的动作节拍分支：去掉 `isSpeechTag(prev)` 要求 ——
 *    动作节拍（「沈铁山没回头。」）本来就不含说话动词。
 *
 * ## 本测试锁什么
 *
 * 1. 说话人神态仍合并（不误伤）；
 * 2. 场景描写不合并；
 * 3. 长叙述不合并；
 * 4. 动作节拍 + 对话仍合并（不误伤）；
 * 5. 「沈铁山的声音压得极低」与「风穿过回廊的声音」都含「声音」，
 *    靠**句首指代**区分（这是本轮的关键判据）。
 */
import { describe, expect, it } from 'vitest';
import { naturalizeBodyText } from '@/shared/prose-naturalizer';

function merged(text: string): number {
    return naturalizeBodyText(text).mergedParagraphs;
}

describe('AR77 缺陷 218：对话后只合并说话人神态', () => {
    it('说话人神态仍合并（不误伤）', () => {
        expect(merged('“站直了。”\n沈铁山的声音压得极低，从牙缝里往外挤。')).toBe(1);
    });

    it('场景描写不合并', () => {
        expect(merged('“走吧。”\n街道上没有人，只有风穿过回廊的声音。')).toBe(0);
    });

    it('长叙述不合并', () => {
        expect(merged('“走吧。”\n街道上没有人，只有风穿过回廊的声音，远处还传来几声犬吠，夜色很深了。')).toBe(0);
    });

    it('动作节拍 + 对话仍合并（不误伤）', () => {
        expect(merged('沈铁山没回头。\n“三年攒的。”')).toBe(1);
    });

    it('代词 + 声音 仍合并', () => {
        expect(merged('“走吧。”\n他的声音很低。')).toBe(1);
    });

    it('「声音」在句中（非句首指代）不合并', () => {
        // 「风穿过回廊的声音」——「声音」是回廊的，不是说话人的
        expect(merged('“走吧。”\n风穿过回廊的声音很轻。')).toBe(0);
    });
});
