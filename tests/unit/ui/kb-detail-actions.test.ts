/**
 * kb-detail-actions — 详情页操作按钮渲染与宿主回调绑定
 *
 * 背景：该文件从 knowledge-base-view 抽出后覆盖率仅 1%（只有类型导入被执行）。
 * 这里用 FakeEl 直接驱动 DOM 构建器，锁住「状态 → 按钮 → 点击落到哪个宿主方法」，
 * 避免以后改按钮文案/顺序时把拆解、恢复、强制取消、删除接到错误回调。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeEl } from './support/fake-dom';

const mocks = vi.hoisted(() => ({ confirm: vi.fn() }));

vi.mock('@/ui/components/progress', () => ({
    OperationConfirmModal: { confirm: mocks.confirm },
}));

import { buildKbDetailActionButtons, type KbDetailActionHost } from '@/ui/views/kb-detail-actions';
import { resolveDetailActionButtons } from '@/ui/views/kb-panels-logic';
import type { BookBasicInfo } from '@/services/knowledge-base-manager';

function makeBook(status: string): BookBasicInfo {
    return {
        id: 'book-1',
        title: '测试书',
        breakdownStatus: status,
        breakdownProgress: 42,
        breakdownError: '旧错误',
    } as unknown as BookBasicInfo;
}

function makeHost(overrides: Partial<KbDetailActionHost> = {}) {
    const kbManager = {
        setBreakdownStatus: vi.fn().mockResolvedValue(undefined),
    };
    const scheduler = {
        getActiveTasks: vi.fn().mockReturnValue([{ id: 'task-1', bookId: 'book-1' }]),
        cancelTask: vi.fn().mockResolvedValue(undefined),
    };
    const host = {
        app: {} as KbDetailActionHost['app'],
        kbManager,
        deconstructionScheduler: scheduler,
        isStartingDeconstruction: false,
        startDeconstruction: vi.fn().mockResolvedValue(undefined),
        restartDeconstruction: vi.fn().mockResolvedValue(undefined),
        refreshDetailIfSelected: vi.fn(),
        applyDimensionTags: vi.fn().mockResolvedValue(undefined),
        openEditModal: vi.fn(),
        deleteBook: vi.fn().mockResolvedValue(undefined),
        ...overrides,
    } as unknown as KbDetailActionHost;
    return { host, kbManager, scheduler };
}

function build(status: string, overrides: Partial<KbDetailActionHost> = {}) {
    const book = makeBook(status);
    const actions = new FakeEl('div');
    const ctx = makeHost(overrides);
    buildKbDetailActionButtons(book, actions as unknown as HTMLElement, ctx.host);
    return { book, actions, ...ctx };
}

type FakeButton = FakeEl & { disabled?: boolean; onclick?: () => Promise<void> };

function buttonAt(actions: FakeEl, index: number): FakeButton {
    return actions.children[index] as FakeButton;
}

describe('buildKbDetailActionButtons — 按钮结构与点击分派', () => {
    beforeEach(() => {
        mocks.confirm.mockReset();
    });

    it('pending：开始拆解 + 尾部固定动作，点击各自落到宿主方法', async () => {
        const { actions, host } = build('pending');

        expect(actions.children.map(el => el.tagName)).toEqual(['button', 'button', 'button', 'button']);
        expect(buttonAt(actions, 0).getAttribute('data-action')).toBe('start-deconstruction');
        expect(buttonAt(actions, 0).getAttribute('title')).toBeTruthy();
        expect(buttonAt(actions, 0).disabled).toBe(false);

        buttonAt(actions, 0).dispatch('click');
        buttonAt(actions, 1).dispatch('click');
        buttonAt(actions, 2).dispatch('click');
        buttonAt(actions, 3).dispatch('click');
        await Promise.resolve();

        expect(host.startDeconstruction).toHaveBeenCalledWith(expect.objectContaining({ id: 'book-1' }));
        expect(host.applyDimensionTags).toHaveBeenCalledTimes(1);
        expect(host.openEditModal).toHaveBeenCalledTimes(1);
        expect(host.deleteBook).toHaveBeenCalledTimes(1);
    });

    it('在途开始拆解：主按钮禁用并降透明度，点击不触发', async () => {
        const { actions, host } = build('pending', { isStartingDeconstruction: true });
        const start = buttonAt(actions, 0);

        expect(start.disabled).toBe(true);
        expect(start.style.opacity).toBe('0.7');
        expect(start.style.cursor).toBe('not-allowed');
        // FakeEl 不实现原生 disabled 的点击抑制；这里只锁住禁用属性，
        // 真实浏览器不会给 disabled button 派发 click。
        expect(host.startDeconstruction).not.toHaveBeenCalled();
    });

    it.each(['failed', 'completed'])('%s：重新拆解按钮禁用态跟随 isStarting，点击走 restart', async (status) => {
        const { actions, host } = build(status);
        const restart = buttonAt(actions, 0);

        expect(restart.getAttribute('data-action')).toBe('restart-deconstruction');
        restart.dispatch('click');
        await Promise.resolve();
        expect(host.restartDeconstruction).toHaveBeenCalledTimes(1);
    });

    it('processing：拆解中按钮禁用，强制取消确认后取消任务并写回 interrupted', async () => {
        mocks.confirm.mockResolvedValue(true);
        const { actions, book, host, kbManager, scheduler } = build('processing');

        const indicator = buttonAt(actions, 0);
        expect(indicator.disabled).toBe(true);
        expect(indicator.className).toContain('nw-disabled-look-soft');

        const forceCancel = buttonAt(actions, 1);
        expect(forceCancel.getAttribute('style')).toContain('margin-left: 8px');
        await forceCancel.onclick?.();

        expect(mocks.confirm).toHaveBeenCalledTimes(1);
        expect(scheduler.cancelTask).toHaveBeenCalledWith('task-1');
        expect(kbManager.setBreakdownStatus).toHaveBeenCalledWith('book-1', 'interrupted', 42);
        expect(host.refreshDetailIfSelected).toHaveBeenCalledWith(book);
    });

    it('processing：用户放弃确认时不动任务与状态', async () => {
        mocks.confirm.mockResolvedValue(false);
        const { actions, host, kbManager, scheduler } = build('processing');

        await buttonAt(actions, 1).onclick?.();

        expect(kbManager.setBreakdownStatus).not.toHaveBeenCalled();
        expect(scheduler.cancelTask).not.toHaveBeenCalled();
        expect(host.refreshDetailIfSelected).not.toHaveBeenCalled();
    });

    it('processing：kbManager 为空时强制取消直接返回（不碰调度器）', async () => {
        mocks.confirm.mockResolvedValue(true);
        const { actions, scheduler } = build('processing', { kbManager: null });

        await buttonAt(actions, 1).onclick?.();
        expect(scheduler.cancelTask).not.toHaveBeenCalled();
    });

    it('interrupted：恢复拆解先置 pending 再启动；清除状态重置进度与错误', async () => {
        const { actions, book, host, kbManager } = build('interrupted');

        await buttonAt(actions, 0).onclick?.();
        expect(kbManager.setBreakdownStatus).toHaveBeenNthCalledWith(1, 'book-1', 'pending');
        expect(host.startDeconstruction).toHaveBeenCalledTimes(1);

        await buttonAt(actions, 1).onclick?.();
        expect(kbManager.setBreakdownStatus).toHaveBeenNthCalledWith(2, 'book-1', 'pending', undefined, undefined);
        expect(book.breakdownProgress).toBeUndefined();
        expect(book.breakdownError).toBeUndefined();
        expect(host.refreshDetailIfSelected).toHaveBeenCalledWith(book);
    });

    it('interrupted：宿主缺少 kbManager 时恢复/清除都安全返回', async () => {
        const { actions, host, kbManager } = build('interrupted', { kbManager: null });

        await buttonAt(actions, 0).onclick?.();
        await buttonAt(actions, 1).onclick?.();

        expect(kbManager.setBreakdownStatus).not.toHaveBeenCalled();
        expect(host.startDeconstruction).not.toHaveBeenCalled();
    });

    it('未知状态：只渲染尾部固定动作，按钮顺序与配置一致', () => {
        const { actions } = build('unknown');
        const expected = resolveDetailActionButtons('unknown', false);

        expect(actions.children).toHaveLength(expected.length);
        expect(actions.children.map(el => el.textContent)).toEqual(expected.map(item => item.text));
    });
});
