/**
 * ar77-timeline-fallback-not-any-sentence.test.ts — 时间线兜底不能把普通句子当事件（AR77 缺陷 212，R6 P1）
 *
 * ## 实测证据（修复前，用真函数跑）
 *
 * ```ts
 * const actionKeywords = /(闯入|到达|发现|击败|杀死|救出|逃离|相遇|告别|突破|觉醒|进入|离开)/;
 * if (actionKeywords.test(trimmed) || hasTime) {
 *     const importance = hasTime ? 'medium' : 'low';
 *     events.push({ ... });
 * }
 * ```
 *
 * 输入 4 句普通叙述，**全部**变成时间线事件（3 条 `medium` 会落盘）：
 * ```
 * [medium] 黄昏 | 黄昏时分，他推开那扇沉重的木门，发现桌上静静地躺着一封没有署名的信
 * [medium] 清晨 | 清晨的时候，他走进厨房给自己煮了一壶滚烫的浓茶，然后坐了下来
 * [low]    -    | 他走到窗边，发现院子里的那棵老槐树叶子已经黄了大半，落了一地
 * [medium] 傍晚 | 傍晚，她终于到达了那个位于山谷深处的小镇，街上几乎没有人
 * ```
 *
 * ## 修法
 *
 * 1. **必须有动作词**（时间词只是辅助定位，不能单独成立）
 * 2. 动作词去掉「发现」（环境观察不是事件）
 * 3. 兜底产出统一标 `low`（medium 只能由 AI 提取给出）
 *
 * ## 本测试锁什么
 *
 * 1. 纯环境/日常叙述不产事件；
 * 2. 真事件（闯入/交手/击败）仍产出；
 * 3. 兜底产出全部是 `low`（不冒充 medium）；
 * 4. 时间词单独出现不构成事件。
 */
import { describe, expect, it } from 'vitest';
import { AnalysisReportEngine } from '@/engine/analysis-report-engine';

type RuleExtractor = {
    extractTimelineByRule(text: string, ch: number): Array<{ event: string; time?: string; importance: string }>;
};

function makeExtractor(): RuleExtractor {
    return new AnalysisReportEngine(
        {} as never,
        { callAI: async () => ({ content: '[]' }) } as never,
        {} as never,
    ) as unknown as RuleExtractor;
}

const PLAIN_NARRATION = [
    '黄昏时分，他推开那扇沉重的木门，发现桌上静静地躺着一封没有署名的信。',
    '清晨的时候，他走进厨房给自己煮了一壶滚烫的浓茶，然后坐了下来。',
    '他走到窗边，发现院子里的那棵老槐树叶子已经黄了大半，落了一地。',
].join('');

const REAL_EVENTS = [
    '黄昏时分，他闯入那座废弃的祠堂，与守在那里的黑衣人交手。',
    '清晨，他终于到达了山门，击败了拦路的守卫。',
].join('');

describe('AR77 缺陷 212：时间线兜底不能把普通句子当事件', () => {
    it('纯环境/日常叙述不产事件', () => {
        const events = makeExtractor().extractTimelineByRule(PLAIN_NARRATION, 3);
        expect(events).toHaveLength(0);
    });

    it('真事件仍产出（闯入/交手/击败）', () => {
        const events = makeExtractor().extractTimelineByRule(REAL_EVENTS, 4);
        expect(events.length).toBeGreaterThan(0);
    });

    it('兜底产出全部是 low（不冒充 medium）', () => {
        const events = makeExtractor().extractTimelineByRule(REAL_EVENTS, 4);
        expect(events.every(e => e.importance === 'low')).toBe(true);
    });

    it('时间词单独出现不构成事件', () => {
        const text = '黄昏的时候，天边的云被染成了暗红色，风也渐渐停了，整个院子安静下来。';
        const events = makeExtractor().extractTimelineByRule(text, 1);
        expect(events).toHaveLength(0);
    });

    it('「发现」不再是事件词（环境观察不是事件）', () => {
        const text = '他推开门走进屋子，发现墙角的那只旧箱子已经积了厚厚一层灰。';
        const events = makeExtractor().extractTimelineByRule(text, 1);
        expect(events).toHaveLength(0);
    });
});
