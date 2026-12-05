/**
 * step-runner writeback：单章结算回写权威数据时，部分失败必须提示（AR39）
 *
 * `applyDistillBackflow` 可以「部分成功」：返回 backflowErrors（协议回写失败明细）。
 * 旧实现只在计数合计 > 0 时提示 backflowDone，backflowErrors 被忽略——
 * 关系/承诺/人物卡其实没写全，用户却看到「已回写权威数据」。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const applyMock = vi.hoisted(() => vi.fn());
vi.mock('../../../engine/distill-apply-service', () => ({ applyDistillBackflow: applyMock }));
vi.mock('../../../main', () => ({ default: class NovelWriterPlugin {} }));

import { App } from 'obsidian';
import { StepRunner } from '../../../engine/step-runner';
import { buildDistillRecord, serializeDistillRecord } from '../../../shared/distill-records';
import { parseDistillLines } from '../../../shared/distill-contract';
import { distillRecordPathForBody } from '../../../shared/paths';

const PROJECT = '长篇小说/书A';
const BODY = PROJECT + '/03-大纲与章节/正文/第1卷/第1章_正文.md';
const RAW = 'C|第5章 雨夜|主角夺回剑谱|有人在山门外等他|山门开启来人是师兄|我这把剑不认第二个人';

function makeHarness() {
    const app = new App();
    const callbacks = {
        showError: vi.fn(),
        showSuccess: vi.fn(),
        showNotice: vi.fn(),
        hideProgress: vi.fn(),
    };
    const plugin = {
        settings: { distillBackflowMode: 'writeback' },
        engineRegistry: { get: () => null },
        aiEngine: {},
    };
    const runner = new StepRunner(app as never, plugin as never, callbacks as never);
    return { app, runner, callbacks };
}

function seedSidecar(app: App): void {
    const record = buildDistillRecord(
        parseDistillLines(RAW),
        '第1章',
        1,
        { errors: [], warnings: [] },
        '2026-12-05T00:00:00.000Z',
    );
    const vault = app.vault as unknown as { _seedFile(p: string, c: string): unknown };
    vault._seedFile(distillRecordPathForBody(BODY), serializeDistillRecord(record));
}

function runApplyWriteback(runner: StepRunner): Promise<void> {
    const privateRunner = runner as unknown as {
        applyWritebackFromSidecar(
            ctx: { project: string; chapterNum: number; chapterName: string },
            bodyPath: string,
        ): Promise<void>;
    };
    return privateRunner.applyWritebackFromSidecar(
        { project: PROJECT, chapterNum: 1, chapterName: '第1章' },
        BODY,
    );
}

function baseResult() {
    return {
        digestPath: 'digest',
        appliedItems: 1,
        backfillApplied: 0,
        backfillSkipped: 0,
        outlineApplied: 0,
        outlineSkipped: 0,
        characterApplied: 1,
        promiseApplied: 0,
        timelineApplied: 0,
        sceneVisitsApplied: 0,
        relationshipApplied: 0,
    };
}

describe('单章 writeback 回写结果提示（AR39）', () => {
    beforeEach(() => applyMock.mockReset());

    it('backflowErrors 非空时提示失败明细，而不是只报回写完成', async () => {
        const { app, runner, callbacks } = makeHarness();
        seedSidecar(app);
        applyMock.mockResolvedValue({ ...baseResult(), backflowErrors: ['人物卡写入失败'] });
        await runApplyWriteback(runner);
        const messages = callbacks.showNotice.mock.calls.map((call: unknown[]) => String(call[0])).join('\n');
        expect(messages).toContain('人物卡写入失败');
        expect(messages).not.toContain('已回写权威数据');
    });

    it('回写完全成功时仍提示完成条数（回归）', async () => {
        const { app, runner, callbacks } = makeHarness();
        seedSidecar(app);
        applyMock.mockResolvedValue(baseResult());
        await runApplyWriteback(runner);
        const messages = callbacks.showNotice.mock.calls.map((call: unknown[]) => String(call[0])).join('\n');
        expect(messages).toContain('已回写权威数据');
        expect(messages).toContain('人物 1 项');
    });
});
