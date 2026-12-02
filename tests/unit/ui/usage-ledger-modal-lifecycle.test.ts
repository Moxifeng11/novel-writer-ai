/**
 * DSH-20261202-02：用量账本弹窗在 load 完成前关闭时，
 * 迟到的 onOpen 续体不得再订阅账本，否则订阅泄漏、回调打到已销毁弹窗。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { App } from 'obsidian';
import type NovelWriterPlugin from '@/main';
import { stubDocument } from './support/fake-dom';

const mocks = vi.hoisted(() => ({ getUsageLedger: vi.fn() }));
vi.mock('@/services/usage-ledger', () => ({
    getUsageLedger: mocks.getUsageLedger,
    dailyTrend: () => [],
    pricingSourceByModel: () => ({}),
}));

import { UsageLedgerModal } from '@/ui/usage-ledger-modal';

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => { resolve = done; });
    return { promise, resolve };
}

describe('UsageLedgerModal 异步加载生命周期', () => {
    beforeEach(() => {
        stubDocument();
        mocks.getUsageLedger.mockReset();
    });

    afterEach(() => {
        delete (globalThis as { document?: unknown }).document;
    });

    it('加载完成前关闭弹窗时不再补订阅', async () => {
        const loading = deferred<void>();
        const subscribe = vi.fn(() => () => {});
        mocks.getUsageLedger.mockReturnValue({
            load: () => loading.promise,
            subscribe,
            list: () => [],
            summary: () => ({
                okCalls: 0,
                failedCalls: 0,
                totalTokens: 0,
                promptTokens: 0,
                completionTokens: 0,
                durationMs: 0,
                costYuan: 0,
                byModel: [],
                byProject: [],
                bySource: [],
            }),
            clear: vi.fn(),
        });

        const modal = new UsageLedgerModal({} as App, {} as NovelWriterPlugin);
        const opening = modal.onOpen();

        // 用户没等加载完就关掉弹窗。
        modal.onClose();
        expect(modal.contentEl.children).toHaveLength(0);

        loading.resolve();
        await opening;

        expect(subscribe).not.toHaveBeenCalled();
    });
});
