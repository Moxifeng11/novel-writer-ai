/**
 * ar77-negation-guard.test.ts — 否定判断不能只靠词表（AR77 缺陷 186）
 *
 * ## 实测证据（修复前）
 *
 * `matchAny(raw, NEGATION_WORDS)` 是子串匹配，`CONFIRM_WORDS` 里有「确认」：
 *
 * ```
 * 输入           CONFIRM  NEGATION  结果
 * 不确认            ✓        ✗      ❌ 直接创建/覆盖项目
 * 不确认创建         ✓        ✗      ❌ 直接创建/覆盖项目
 * ```
 *
 * 「不创建」正好在 NEGATION_WORDS 里所以没事，但「不确认」不在——
 * 这类缺口**补不完**：中文否定有无限种写法
 *（不确认 / 不太想 / 先不了 / 还是算了吧 / 暂时不建）。
 *
 * ## 这不是普通误判
 *
 * `buildIntent()` 之后是 `collect()` → 上层创建/覆盖项目，**不可逆写操作**。
 *
 * ## 修法：结构判据
 *
 * 新增 `hasNegationPrefix(raw)`：不看「含不含某个否定词」，
 * 看**否定语素出现在哪、修饰什么**：
 * 1. 句首否定副词（不/没/别/勿/莫/甭/未）
 * 2. 否定 + 程度（不太/不怎么/不大/不够）
 * 3. 否定 + 能愿（不想/不要/不能/不会/不敢/不愿/不必/不用/不打算/暂时不/先不）
 * 4. 句尾否定（不了/算了/再说吧）
 * 5. 否定语素紧跟确认动词（不确认/不想创建/别开始）
 *
 * ## 本测试走真实会话流程
 *
 * `GuideAgentEngine` 需要依次填完槽位才进入确认阶段，
 * 因此这里复刻「长篇 → 原创 → 填满槽位 → 确认」的完整路径。
 */
import { describe, expect, it } from 'vitest';
import { GuideAgentEngine } from '../../../engine/agent/conversation-engine';

/** 走到「确认创建」阶段：长篇 → 原创 → 一路 auto 填槽 */
async function reachConfirmStage(): Promise<GuideAgentEngine> {
    const engine = new GuideAgentEngine({ projects: [], activeProject: null });
    engine.start();
    await engine.handle('长篇小说');
    await engine.handle('原创');
    // 用 auto 填完剩余槽位（引擎本身支持「自动」）
    for (let i = 0; i < 20; i += 1) {
        const turn = await engine.handle('自动');
        const chips = turn.messages.flatMap(m => m.chips ?? []).map(c => c.label).join('|');
        if (chips.includes('确认')) break;
    }
    return engine;
}

describe('AR77 缺陷 186：否定不能被确认词子串吃掉', () => {
    it('「不确认」不能触发创建（旧实现会 → 不可逆建项目）', async () => {
        const engine = await reachConfirmStage();
        const turn = await engine.handle('不确认');
        expect(String(turn.intent?.kind ?? '')).not.toContain('create');
    });

    it('「不确认创建」不能触发创建（旧实现会）', async () => {
        const engine = await reachConfirmStage();
        const turn = await engine.handle('不确认创建');
        expect(String(turn.intent?.kind ?? '')).not.toContain('create');
    });

    it('「不太确认」不能触发创建', async () => {
        const engine = await reachConfirmStage();
        const turn = await engine.handle('不太确认');
        expect(String(turn.intent?.kind ?? '')).not.toContain('create');
    });

    it('「先不吧」不能触发创建', async () => {
        const engine = await reachConfirmStage();
        const turn = await engine.handle('先不吧');
        expect(String(turn.intent?.kind ?? '')).not.toContain('create');
    });

    it('「暂时不建」不能触发创建', async () => {
        const engine = await reachConfirmStage();
        const turn = await engine.handle('暂时不建');
        expect(String(turn.intent?.kind ?? '')).not.toContain('create');
    });

    it('「确认创建」仍触发创建（不误伤）', async () => {
        const engine = await reachConfirmStage();
        const turn = await engine.handle('确认创建');
        expect(String(turn.intent?.kind ?? '')).toContain('create');
    });

    it('「好」仍触发创建（单字确认不误伤）', async () => {
        const engine = await reachConfirmStage();
        const turn = await engine.handle('好');
        expect(String(turn.intent?.kind ?? '')).toContain('create');
    });
});
