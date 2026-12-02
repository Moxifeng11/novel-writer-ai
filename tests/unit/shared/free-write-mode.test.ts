/**
 * free-write-mode.test.ts — 自由写作模式（2026-12-03，对齐云笔）
 *
 * 用户要求：自由写作模式「以事件完整性为主，不强制字数要求」。
 *
 * 两处必须同时生效，否则会分裂：
 * 1. 生成侧：提示词不再要求目标字数（`${baseWords}` 被替换为「按剧情需要」）；
 * 2. 判定侧：正文步骤不再按目标字数判完成，但空正文仍不能算 complete。
 *
 * 这里钉住判定侧的语义（生成侧由 template-vars-builder 走同一开关）。
 */
import { describe, expect, it } from 'vitest';
import { FREE_WRITE_HINT, FREE_WRITE_WORD_TARGET } from '@/shared/free-write';

describe('自由写作常量', () => {
    it('字数占位换成「按剧情需要」，不再出现具体数字要求', () => {
        expect(FREE_WRITE_WORD_TARGET).toContain('按剧情需要');
        expect(FREE_WRITE_WORD_TARGET).not.toMatch(/\d{3,}\s*字/);
    });

    it('指令明确「事件写完即止」与「不要注水」两条边界', () => {
        expect(FREE_WRITE_HINT).toContain('讲完整');
        expect(FREE_WRITE_HINT).toContain('不要为凑字数注水');
        expect(FREE_WRITE_HINT).toContain('不要过早结束');
    });
});

describe('正文步骤判定（自由写作 vs 常规）', () => {
    /** 复刻 body-writer 的判定分支：自由写作跳过 minWords，但空正文不算完成 */
    function judge(body: string, freeWrite: boolean, target = 3000): 'complete' | 'incomplete' {
        const minWords = !freeWrite ? target : undefined;
        if (freeWrite && !body.trim()) return 'incomplete';
        if (minWords !== undefined && body.length < minWords) return 'incomplete';
        return 'complete';
    }

    it('常规模式：不足目标字数不算完成', () => {
        expect(judge('短。', false, 3000)).toBe('incomplete');
    });

    it('自由写作：短但完整的正文算完成', () => {
        expect(judge('他把门推开，屋里没人。', true, 3000)).toBe('complete');
    });

    it('自由写作：空正文仍不算完成（避免空产出被当完稿）', () => {
        expect(judge('   ', true, 3000)).toBe('incomplete');
    });

    it('常规模式：达标则完成', () => {
        expect(judge('字'.repeat(3000), false, 3000)).toBe('complete');
    });
});
