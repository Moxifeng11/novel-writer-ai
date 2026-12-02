/**
 * DSH-20261202-01：写作统计弹窗的知识引用是异步扫描，切换页签会重建 DOM。
 * 过期结果不得再向新容器追加，否则「📚 知识引用」会重复出现或混入旧页签数据。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { App } from 'obsidian';
import type NovelWriterPlugin from '@/main';
import type { StatsSummary } from '@/shared/writing-stats';
import { asFake, stubDocument } from './support/fake-dom';

const mocks = vi.hoisted(() => ({ collectKnowledgeUsage: vi.fn() }));
vi.mock('@/engine/knowledge-usage', () => ({
    collectKnowledgeUsage: mocks.collectKnowledgeUsage,
}));

import { WritingStatsModal } from '@/ui/writing-stats-modal';

function emptySummary(): StatsSummary {
    return {
        today: 0,
        week: 0,
        month: 0,
        total: 0,
        streak: 0,
        best: null,
        daily: [],
        weekly: [],
        monthly: [],
    };
}

function usageOf(book: string) {
    return {
        stepsTotal: 2,
        stepsWithRag: 1,
        hitRate: 0.5,
        totalSources: 3,
        byBook: [{ book, count: 2 }],
        byDimension: [{ dimension: 'style', count: 3 }],
        recent: [],
    };
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => { resolve = done; });
    return { promise, resolve };
}

function knowledgeHeadings(modal: WritingStatsModal): number {
    return asFake(modal.contentEl).children
        .filter(child => child.tagName === 'h3' && child.textContent === '📚 知识引用').length;
}

describe('WritingStatsModal 知识引用异步渲染', () => {
    beforeEach(() => {
        stubDocument();
        mocks.collectKnowledgeUsage.mockReset();
    });

    afterEach(() => {
        delete (globalThis as { document?: unknown }).document;
    });

    it('快速切换页签时丢弃过期扫描结果，不重复追加知识区块', async () => {
        const first = deferred<ReturnType<typeof usageOf>>();
        const second = deferred<ReturnType<typeof usageOf>>();
        mocks.collectKnowledgeUsage
            .mockReturnValueOnce(first.promise)
            .mockReturnValueOnce(second.promise);

        const plugin = {
            writingStats: {
                getReport: () => ({ global: emptySummary(), byProject: {} }),
            },
            settings: { dailyWordTarget: 0 },
            getActiveProject: () => '长篇小说/测试书',
        } as unknown as NovelWriterPlugin;

        const modal = new WritingStatsModal({} as App, plugin);
        modal.onOpen();

        // 切到「按周」：render 会重建 contentEl，并启动第二次异步扫描。
        const tabs = asFake(modal.contentEl).querySelectorAll('.nw-stats-tab');
        tabs[1].dispatch('click');
        expect(mocks.collectKnowledgeUsage).toHaveBeenCalledTimes(2);

        // 第一次扫描现在才返回：它属于被清空的上一代 DOM，必须丢弃。
        first.resolve(usageOf('旧书'));
        await Promise.resolve();
        await Promise.resolve();
        expect(knowledgeHeadings(modal)).toBe(0);

        // 第二次扫描返回：只应出现一个知识区块，且是当前页签的数据。
        second.resolve(usageOf('新书'));
        await Promise.resolve();
        await Promise.resolve();
        expect(knowledgeHeadings(modal)).toBe(1);
        expect(asFake(modal.contentEl).allText()).toContain('新书');
        expect(asFake(modal.contentEl).allText()).not.toContain('旧书');
    });
});
