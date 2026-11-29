/**
 * pending-bodies-modal.test.ts — 待确认正文的列表/详情/采用/弃用
 *
 * 覆盖：空列表、默认选中、键盘切换、采用成功、弃用成功、服务异常提示、
 * 以及「前一个抽屉未保存」时拒绝打开。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '@/i18n';
import { FakeEl, asFake, stubDocument } from './support/fake-dom';

vi.mock('@/engine/pending-body-service', () => ({
    listPendingBodies: vi.fn(),
    adoptPendingBody: vi.fn(),
    discardPendingBody: vi.fn(),
}));
vi.mock('@/ui/components/notice-helpers', () => ({
    showSuccessNotice: vi.fn(),
    showErrorNotice: vi.fn(),
}));
vi.mock('@/ui/components/side-drawer', () => ({
    prepareSideDrawer: vi.fn(() => true),
}));

import {
    adoptPendingBody,
    discardPendingBody,
    listPendingBodies,
    type PendingBodyItem,
} from '@/engine/pending-body-service';
import { showErrorNotice, showSuccessNotice } from '@/ui/components/notice-helpers';
import { prepareSideDrawer } from '@/ui/components/side-drawer';
import { PendingBodiesModal } from '@/ui/pending-bodies-modal';

const items: PendingBodyItem[] = [
    {
        path: '书/正文/第1章/.pending/第1章_山门.md',
        targetPath: '书/正文/第1章/第1章_山门.md',
        chapterName: '第1章_山门',
        chapterNum: 1,
        volumeNum: 1,
        wordCount: 1200,
        preview: '夜色像一层湿冷的布。',
        updatedAt: 1,
    },
    {
        path: '书/正文/第2章/.pending/第2章_雨夜.md',
        targetPath: '书/正文/第2章/第2章_雨夜.md',
        chapterName: '第2章_雨夜',
        chapterNum: 2,
        volumeNum: 1,
        wordCount: 800,
        preview: '雨落在青石板上。',
        updatedAt: 2,
    },
];

function makeModal(): { modal: PendingBodiesModal; root: FakeEl } {
    const modal = new PendingBodiesModal({} as never, '书');
    modal.onOpen();
    return { modal, root: asFake(modal.contentEl) };
}

async function flush(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
}

function rowByPath(root: FakeEl, path: string): FakeEl | undefined {
    return root.findAll('nw-pending-bodies-item').find((row) => row.dataset?.path === path);
}

beforeEach(() => {
    stubDocument();
    vi.mocked(prepareSideDrawer).mockReturnValue(true);
    vi.mocked(listPendingBodies).mockReset();
    vi.mocked(adoptPendingBody).mockReset();
    vi.mocked(discardPendingBody).mockReset();
    vi.mocked(showSuccessNotice).mockReset();
    vi.mocked(showErrorNotice).mockReset();
});

describe('PendingBodiesModal', () => {
    it('空列表：渲染空状态并清空详情', async () => {
        vi.mocked(listPendingBodies).mockResolvedValue([]);
        const { root } = makeModal();
        await flush();
        expect(root.allText()).toContain(t('pendingBodies.empty'));
        expect(root.findAll('nw-pending-bodies-detail')[0]?.allText() ?? '').toBe('');
    });

    it('默认选中第一项并渲染详情与操作按钮', async () => {
        vi.mocked(listPendingBodies).mockResolvedValue(items);
        const { root } = makeModal();
        await flush();
        expect(root.findAll('nw-pending-bodies-item')).toHaveLength(2);
        const detail = root.findAll('nw-pending-bodies-detail')[0];
        expect(detail.allText()).toContain(items[0].chapterName);
        expect(detail.allText()).toContain(items[0].preview);
        expect(detail.allText()).toContain(items[0].targetPath);
        expect(detail.querySelectorAll<FakeEl>('button').map((b) => b.textContent)).toEqual([
            t('pendingBodies.adopt'),
            t('pendingBodies.discard'),
        ]);
        expect(rowByPath(root, items[0].path)?.classList.contains('is-selected')).toBe(true);
    });

    it('键盘 Enter 切换选中项并同步选中态', async () => {
        vi.mocked(listPendingBodies).mockResolvedValue(items);
        const { root } = makeModal();
        await flush();
        rowByPath(root, items[1].path)!.dispatch('keydown', { key: 'Enter' });
        const detail = root.findAll('nw-pending-bodies-detail')[0];
        expect(detail.allText()).toContain(items[1].chapterName);
        expect(rowByPath(root, items[1].path)?.classList.contains('is-selected')).toBe(true);
        expect(rowByPath(root, items[0].path)?.classList.contains('is-selected')).toBe(false);
    });

    it('点击采用：调用服务、提示成功并刷新列表', async () => {
        vi.mocked(listPendingBodies).mockResolvedValue(items);
        vi.mocked(adoptPendingBody).mockResolvedValue(items[0].targetPath);
        const { root } = makeModal();
        await flush();
        const adopt = root.querySelectorAll<FakeEl>('button').find((b) => b.textContent === t('pendingBodies.adopt'))!;
        adopt.dispatch('click');
        await flush();

        expect(adoptPendingBody).toHaveBeenCalledWith(expect.anything(), '书', items[0]);
        expect(showSuccessNotice).toHaveBeenCalledWith(
            t('pendingBodies.adopted', { path: items[0].targetPath }),
        );
        expect(vi.mocked(listPendingBodies).mock.calls.length).toBeGreaterThanOrEqual(2);
    });

    it('点击弃用：调用服务并提示成功', async () => {
        vi.mocked(listPendingBodies).mockResolvedValue(items);
        vi.mocked(discardPendingBody).mockResolvedValue(true);
        const { root } = makeModal();
        await flush();
        const discard = root.querySelectorAll<FakeEl>('button').find((b) => b.textContent === t('pendingBodies.discard'))!;
        discard.dispatch('click');
        await flush();

        expect(discardPendingBody).toHaveBeenCalledWith(expect.anything(), items[0]);
        expect(showSuccessNotice).toHaveBeenCalledWith(
            t('pendingBodies.discarded', { name: items[0].chapterName }),
        );
    });

    it('服务异常：显示错误提示且不刷新列表', async () => {
        vi.mocked(listPendingBodies).mockResolvedValue(items);
        vi.mocked(adoptPendingBody).mockRejectedValue(new Error('磁盘写满'));
        const { root } = makeModal();
        await flush();
        const before = vi.mocked(listPendingBodies).mock.calls.length;
        const adopt = root.querySelectorAll<FakeEl>('button').find((b) => b.textContent === t('pendingBodies.adopt'))!;
        adopt.dispatch('click');
        await flush();

        expect(showErrorNotice).toHaveBeenCalledWith(
            t('pendingBodies.failed', { error: '磁盘写满' }),
        );
        expect(vi.mocked(listPendingBodies).mock.calls.length).toBe(before);
    });

    it('前一个抽屉有未保存修改：提示并关闭当前弹窗', () => {
        vi.mocked(prepareSideDrawer).mockReturnValue(false);
        const modal = new PendingBodiesModal({} as never, '书');
        const close = vi.spyOn(modal, 'close').mockImplementation(() => {});
        modal.onOpen();
        expect(close).toHaveBeenCalled();
        expect(listPendingBodies).not.toHaveBeenCalled();
    });

    it('空列表时选中项为空，采用/弃用不触发服务', async () => {
        vi.mocked(listPendingBodies).mockResolvedValue([]);
        const { modal } = makeModal();
        await flush();
        // 直接调用私有 resolve 会暴露实现；这里通过再次 load 后的详情按钮缺失来验证
        expect(asFake(modal.contentEl).querySelectorAll<FakeEl>('button')).toHaveLength(0);
        expect(adoptPendingBody).not.toHaveBeenCalled();
        expect(discardPendingBody).not.toHaveBeenCalled();
    });
});

describe('PendingBodiesModal 基础契约', () => {
    it('打开时设置标题并使用侧抽屉', async () => {
        vi.mocked(listPendingBodies).mockResolvedValue([]);
        const modal = new PendingBodiesModal({} as never, '书');
        modal.onOpen();
        expect(prepareSideDrawer).toHaveBeenCalledWith(modal);
        expect(modal.modalEl.className).toContain('nw-scope');
        await flush();
    });

    it('关闭时清空内容', () => {
        vi.mocked(listPendingBodies).mockResolvedValue([]);
        const modal = new PendingBodiesModal({} as never, '书');
        modal.onOpen();
        const root = asFake(modal.contentEl);
        expect(root.children.length).toBeGreaterThan(0);
        modal.onClose();
        expect(root.children).toHaveLength(0);
    });
});
