/**
 * outline-cancel-signal.test.ts — 全书规划可取消（AR67 缺陷 89）
 *
 * 真实事故：点「生成全书规划」后 571 秒仍停在 Phase 1，关闭弹窗也无法中止，
 * 后台请求继续跑、继续计费，用户只能干等。
 *
 * 契约：generateOutline 接受 AbortSignal；已取消时不再发起任何 AI 调用，
 * 并返回可读的「已取消」错误。
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../main', () => ({ default: class NovelWriterPlugin {} }));

import { OutlineGenerator } from '@/engine/ai-outline-generator';

function makeGenerator(callAI: ReturnType<typeof vi.fn>) {
    const plugin = {
        settings: {
            flashModel: 'flash-model',
            defaultModel: 'default-model',
            proModel: 'pro-model',
            maxOutput: 4096,
        },
        app: { vault: { getAbstractFileByPath: () => null } },
        engineRegistry: { get: () => { throw new Error('no engine'); } },
    };
    const apiClient = { callAI };
    return new OutlineGenerator(plugin as never, apiClient as never);
}

const BASE_SETTINGS = {
    totalWords: '100000',
    volumes: 3,
    wordsPerChapter: '2500',
    theme: '',
    genre: '仙侠',
};

describe('generateOutline 取消语义', () => {
    it('传入已中止的 signal 时不发起任何 AI 调用，并返回已取消', async () => {
        const callAI = vi.fn(async () => ({ content: '', error: 'should-not-be-called' }));
        const gen = makeGenerator(callAI);
        const ac = new AbortController();
        ac.abort();

        const result = await gen.generateOutline('世界观', BASE_SETTINGS as never, undefined, undefined, undefined, undefined, ac.signal);

        expect(callAI).not.toHaveBeenCalled();
        expect(result.error).toBeTruthy();
        expect(String(result.error)).toMatch(/取消|abort/i);
    });

    it('生成过程中被中止时，后续阶段不再调用 AI', async () => {
        let calls = 0;
        const callAI = vi.fn(async () => {
            calls++;
            // 第一次调用期间用户取消
            ac.abort();
            return { content: '{"turningPoints":[],"requiredForeshadows":[],"factionTimeline":[],"characterTimeline":[],"expectedChapterRanges":[[1,33],[34,66],[67,100]]}', error: '' };
        });
        const gen = makeGenerator(callAI);
        const ac = new AbortController();

        const result = await gen.generateOutline('世界观', BASE_SETTINGS as never, undefined, undefined, undefined, undefined, ac.signal);

        // 取消后不应继续逐卷生成（首轮之后不应再调用）
        expect(calls).toBeLessThanOrEqual(3);
        expect(result.error).toBeTruthy();
    });
});

describe('PlanBookModal 关闭时中止', () => {
    it('源码层契约：onClose 调用 _planAbort.abort，生成时传入 signal', async () => {
        const fs = await import('node:fs');
        const path = await import('node:path');
        const root = path.resolve(__dirname, '../../..');
        const src = fs.readFileSync(path.join(root, 'ui/plan-book-modal.ts'), 'utf8');
        expect(src).toContain('this._planAbort?.abort()');
        expect(src).toMatch(/generateOutline\([\s\S]*this\._planAbort\.signal/);
        expect(src).toContain("generatingElapsed");
    });
});
