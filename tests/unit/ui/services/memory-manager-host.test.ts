/**
 * memory-manager-host.test.ts — 记忆管理项目级宿主
 *
 * 钉住两件事：快照确实由 StyleLearner + PreferenceMemory 组装；
 * 新增偏好以 explicit 来源写入，而不是只弹窗不落盘。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    snapshot: null as Record<string, unknown> | null,
    context: null as Record<string, unknown> | null,
    handler: null as ((category: string, key: string, value: string) => Promise<void>) | null,
    opened: false,
    record: vi.fn(async () => {}),
    load: vi.fn(async () => {}),
    success: vi.fn(),
    error: vi.fn(),
    learner: vi.fn(async () => ({
        getStyleGuide: () => '少用形容词',
        getAllPatterns: () => [{ type: 'tone', pattern: '短句', frequency: 3, userPreference: 0.8 }],
    })),
}));

vi.mock('@/engine/preference-memory', () => ({
    PreferenceMemory: class {
        loadPreferences = state.load;
        generatePreferencePrompt = () => '【用户写作偏好】';
        getAllPreferences = () => [
            { category: 'style', key: '旧偏好', confidence: 0.99, lastUpdated: Date.now() - 30 * 24 * 60 * 60 * 1000 },
            { category: 'style', key: '近期偏好', confidence: 0.4, lastUpdated: Date.now() - 60 * 1000 },
        ];
        recordPreference = state.record;
    },
}));

vi.mock('@/ui/cowrite/memory-manager-modal', () => ({
    MemoryManagerModal: class {
        constructor(
            _app: unknown,
            snapshot: Record<string, unknown>,
            handler: typeof state.handler,
            context: Record<string, unknown>,
        ) {
            state.snapshot = snapshot;
            state.handler = handler;
            state.context = context;
        }
        open(): void { state.opened = true; }
    },
}));

vi.mock('@/ui/components/notice-helpers', () => ({
    showSuccessNotice: state.success,
    showErrorNotice: state.error,
}));

import { openProjectMemoryManager } from '@/ui/services/memory-manager-host';

function makePlugin(settings: Record<string, unknown> = {}) {
    return { engineRegistry: { getStyleLearner: state.learner }, settings } as never;
}

describe('openProjectMemoryManager', () => {
    beforeEach(() => {
        state.snapshot = null;
        state.context = null;
        state.handler = null;
        state.opened = false;
        state.record.mockClear();
        state.load.mockClear();
        state.success.mockClear();
        state.error.mockClear();
        state.learner.mockClear();
    });

    it('按项目加载风格与偏好，打开弹窗并透传快照', async () => {
        await openProjectMemoryManager({} as never, makePlugin(), '长篇小说/书A');

        expect(state.learner).toHaveBeenCalledWith('长篇小说/书A');
        expect(state.load).toHaveBeenCalledTimes(1);
        expect(state.opened).toBe(true);
        expect(state.snapshot).toMatchObject({
            styleGuide: '少用形容词',
            preferencePrompt: '【用户写作偏好】',
        });
    });

    it('偏好按近期使用优先排序（低置信近期项在旧高置信项之前）', async () => {
        await openProjectMemoryManager({} as never, makePlugin(), '长篇小说/书A');

        const preferences = (state.snapshot?.preferences ?? []) as Array<{ key: string }>;
        expect(preferences.map(p => p.key)).toEqual(['近期偏好', '旧偏好']);
    });

    it('传入章节名时把章节上下文交给弹窗', async () => {
        await openProjectMemoryManager({} as never, makePlugin(), '长篇小说/书A', '第3章');

        expect(state.context).toMatchObject({ chapterName: '第3章' });
        expect(typeof state.context?.now).toBe('number');
        expect(state.context?.recentWindowMs).toBe(14 * 24 * 60 * 60 * 1000);
    });

    it('设置 memoryRecentWindowDays=0 时关闭近期置顶窗口', async () => {
        await openProjectMemoryManager(
            {} as never,
            makePlugin({ memoryRecentWindowDays: 0 }),
            '长篇小说/书A',
            '第3章',
        );

        expect(state.context?.recentWindowMs).toBe(0);
    });

    it('新增偏好以 explicit 写入并提示成功', async () => {
        await openProjectMemoryManager({} as never, makePlugin(), '长篇小说/书A');

        expect(state.handler).toBeTypeOf('function');
        await state.handler?.('style', '短句', '动作句优先');

        expect(state.record).toHaveBeenCalledWith('style', '短句', '动作句优先', 'explicit');
        expect(state.success).toHaveBeenCalledTimes(1);
    });

    it('组装失败时提示错误且不打开弹窗', async () => {
        state.learner.mockRejectedValueOnce(new Error('registry down'));

        await openProjectMemoryManager({} as never, makePlugin(), '长篇小说/书A');

        expect(state.opened).toBe(false);
        expect(state.error).toHaveBeenCalledTimes(1);
        expect(state.error.mock.calls[0][0]).toContain('registry down');
    });
});
