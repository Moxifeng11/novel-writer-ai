/**
 * command-ui-executor-distill-writeback.test.ts — AR39 批量蒸馏回写失败提示
 *
 * 缺陷：writeback 模式下批量蒸馏回写权威数据部分失败时，
 * 旧实现只提示「批量蒸馏完成」，用户不知道哪些章没回写。
 * 这里用 mock 的 distill-run-service 直接驱动执行器真实分支。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const noticeCalls = vi.hoisted(() => [] as Array<{ message: unknown; timeout?: number | undefined }>);
const distillMocks = vi.hoisted(() => ({
    scan: vi.fn(),
    run: vi.fn(),
}));

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

vi.mock('obsidian', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    class RecordingNotice {
        message: unknown;
        timeout?: number;
        constructor(message: unknown, timeout?: number) {
            this.message = message;
            this.timeout = timeout;
            noticeCalls.push({ message, timeout });
        }
        setMessage(message: unknown): this {
            this.message = message;
            return this;
        }
        hide(): void {}
    }
    return { ...actual, Notice: RecordingNotice };
});

vi.mock('@/ui/components/progress/operation-confirm-modal', () => ({
    OperationConfirmModal: { confirm: vi.fn(async () => true) },
}));

vi.mock('@/engine/distill-run-service', () => ({
    scanDistill: distillMocks.scan,
    runDistill: distillMocks.run,
}));

import { CommandUiExecutor } from '@/ui/command-ui-executor';
import { CommandIds } from '@/shared/command-ids';

function makeExecutor(project: string) {
    const plugin = {
        getWorkbenchContext: () => undefined,
        getActiveProject: () => project,
        settings: {},
    };
    return new CommandUiExecutor({
        app: { vault: {} },
        plugin,
        getVersionService: () => null,
    } as never);
}

function noticesContaining(text: string) {
    return noticeCalls.filter(c => typeof c.message === 'string' && c.message.includes(text));
}

describe('command-ui-executor 批量蒸馏 writeback 失败提示（AR39）', () => {
    afterEach(() => {
        noticeCalls.length = 0;
        distillMocks.scan.mockReset();
        distillMocks.run.mockReset();
    });

    it('回写部分失败时提示失败章数与原因，不再报「批量蒸馏完成」', async () => {
        distillMocks.scan.mockResolvedValue({
            summary: { missing: 2, stale: 0, failed: 0 },
            pending: [
                { path: '长篇小说/书A/正文/第1章_正文.md', chapterName: '第1章' },
                { path: '长篇小说/书A/正文/第2章_正文.md', chapterName: '第2章' },
            ],
        });
        distillMocks.run.mockResolvedValue({
            ok: true, pending: 2, saved: 2, failed: 0, cancelled: false, errors: [],
            writebackApplied: true, writebackAppliedCount: 0, writebackFailed: 2,
            writebackErrors: ['第1章: 摘要写入失败', '第2章: 人物卡写入失败'],
        });

        const executor = makeExecutor('长篇小说/书A');
        await executor.executeCommand(CommandIds.RUN_DISTILL_BATCH);

        const partial = noticesContaining('回写权威数据有 2 章失败');
        expect(partial).toHaveLength(1);
        expect(partial[0].message).toContain('第1章: 摘要写入失败');
        expect(partial[0].message).toContain('第2章: 人物卡写入失败');
        expect(partial[0].timeout).toBe(12000);
        expect(noticesContaining('批量蒸馏完成：成功')).toHaveLength(0);
    });

    it('回写全部成功时仍提示成功（回归）', async () => {
        distillMocks.scan.mockResolvedValue({
            summary: { missing: 1, stale: 0, failed: 0 },
            pending: [{ path: '长篇小说/书A/正文/第1章_正文.md', chapterName: '第1章' }],
        });
        distillMocks.run.mockResolvedValue({
            ok: true, pending: 1, saved: 1, failed: 0, cancelled: false, errors: [],
            writebackApplied: true, writebackAppliedCount: 1, writebackFailed: 0,
            writebackErrors: [],
        });

        const executor = makeExecutor('长篇小说/书A');
        await executor.executeCommand(CommandIds.RUN_DISTILL_BATCH);

        expect(noticesContaining('批量蒸馏完成：成功 1 章')).toHaveLength(1);
        expect(noticesContaining('回写权威数据有')).toHaveLength(0);
    });
});
