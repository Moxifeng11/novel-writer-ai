/**
 * 上下文体检弹窗生命周期测试（2026-12-02）
 *
 * 关闭后迟到的统计结果不得再往已分离的 contentEl 里画表。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeEl } from './support/fake-dom';
import { ContextMetricsModal } from '../../../ui/context-metrics-modal';

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(r => { resolve = r; });
    return { promise, resolve };
}

describe('ContextMetricsModal — 关闭竞态', () => {
    afterEach(() => vi.restoreAllMocks());

    it('加载中关闭后，迟到的统计结果不再渲染', async () => {
        const gate = deferred<{
            beforeChars: number; afterChars: number; report: string; legacyFiles: number; sceneIndex: number;
        }>();
        const modal = Object.create(ContextMetricsModal.prototype) as {
            contentEl: FakeEl;
            loadSeq: number;
            plugin: unknown;
            project: string;
            onOpen(): void;
            onClose(): void;
        };
        modal.contentEl = new FakeEl('div');
        modal.loadSeq = 0;
        modal.project = '测试项目';
        modal.plugin = {
            measureContextMetrics: () => gate.promise,
            getLastInjectionLedger: () => null,
        };

        modal.onOpen();
        modal.onClose();
        gate.resolve({ beforeChars: 100, afterChars: 50, report: 'r', legacyFiles: 2, sceneIndex: 1 });
        await gate.promise;
        await Promise.resolve();
        await Promise.resolve();

        expect(modal.contentEl.children).toHaveLength(0);
    });
});
