/**
 * side-drawer.test.ts — 右侧抽屉单实例 / 脏状态阻止叠层
 *
 * 抽屉是「同一窗口只保留一个」的硬约束：这里用假 Modal 元素验证
 * 单实例替换、脏状态拒绝、关闭后从活跃集合移除三条分支，
 * 不依赖真实 Obsidian Modal 的定位/焦点实现。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Modal } from 'obsidian';

type Prepare = (modal: Modal, wide?: boolean) => boolean;

interface FakeModal {
    modalEl: {
        ownerDocument?: { querySelectorAll: () => Element[] };
        addClass: ReturnType<typeof vi.fn>;
    };
    close: ReturnType<typeof vi.fn>;
}

function makeModal(dirty: Element[] = [], withDocument = true): FakeModal {
    const modalEl = {
        ownerDocument: withDocument
            ? { querySelectorAll: vi.fn(() => dirty) }
            : undefined,
        addClass: vi.fn(),
    };
    return { modalEl, close: vi.fn() };
}

function asModal(fake: FakeModal): Modal {
    return fake as unknown as Modal;
}

let prepareSideDrawer: Prepare;

beforeEach(async () => {
    vi.resetModules();
    ({ prepareSideDrawer } = await import('../../../../ui/components/side-drawer') as { prepareSideDrawer: Prepare });
});

describe('prepareSideDrawer', () => {
    it('首个抽屉：标记侧抽屉样式并保留关闭实现', () => {
        const a = makeModal();
        const closeSpy = a.close;
        expect(prepareSideDrawer(asModal(a))).toBe(true);
        expect(a.modalEl.addClass).toHaveBeenCalledWith('nw-side-drawer');
        expect(a.modalEl.addClass).not.toHaveBeenCalledWith('nw-drawer--wide');
        expect(closeSpy).not.toHaveBeenCalled();
    });

    it('wide=true 时追加 720px 宽档类名', () => {
        const wide = makeModal();
        expect(prepareSideDrawer(asModal(wide), true)).toBe(true);
        expect(wide.modalEl.addClass).toHaveBeenCalledWith('nw-drawer--wide');
    });

    it('打开第二个抽屉会关闭前一个（单实例）', () => {
        const a = makeModal();
        const b = makeModal();
        const closeSpy = a.close;
        prepareSideDrawer(asModal(a));
        expect(prepareSideDrawer(asModal(b))).toBe(true);
        expect(closeSpy).toHaveBeenCalledTimes(1);
        expect(b.modalEl.addClass).toHaveBeenCalledWith('nw-side-drawer');
    });

    it('存在其它未保存抽屉时拒绝打开，且不关闭任何抽屉', () => {
        const a = makeModal();
        const b = makeModal();
        const closeSpy = a.close;
        prepareSideDrawer(asModal(a));
        const dirty = {} as Element;
        b.modalEl.ownerDocument!.querySelectorAll = vi.fn(() => [dirty]);

        expect(prepareSideDrawer(asModal(b))).toBe(false);
        expect(closeSpy).not.toHaveBeenCalled();
        expect(b.modalEl.addClass).not.toHaveBeenCalled();
    });

    it('脏元素就是当前抽屉自身时不算冲突', () => {
        const a = makeModal();
        a.modalEl.ownerDocument!.querySelectorAll = vi.fn(() => [a.modalEl as unknown as Element]);
        expect(prepareSideDrawer(asModal(a))).toBe(true);
    });

    it('关闭后从活跃集合移除，不再被后续抽屉重复关闭', () => {
        const a = makeModal();
        const b = makeModal();
        const closeSpy = a.close;
        prepareSideDrawer(asModal(a));
        (a as unknown as { close: () => void }).close();
        expect(closeSpy).toHaveBeenCalledTimes(1);

        expect(prepareSideDrawer(asModal(b))).toBe(true);
        expect(closeSpy).toHaveBeenCalledTimes(1);
    });

    it('没有 ownerDocument（旧 Mock/非常规窗口）时仍可打开', () => {
        const a = makeModal([], false);
        expect(prepareSideDrawer(asModal(a))).toBe(true);
        expect(a.modalEl.addClass).toHaveBeenCalledWith('nw-side-drawer');
    });
});
