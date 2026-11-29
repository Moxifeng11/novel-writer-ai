/**
 * side-drawer.ts — 云笔式右侧抽屉的统一入口
 *
 * 复用 Obsidian Modal 的生命周期/焦点/Esc/关闭确认，只改变定位：
 * - 同一窗口同时只保留一个侧抽屉，避免地图/探讨/待确认层层叠；
 * - 旧抽屉通过原生关闭按钮退出，未保存确认等既有守卫照常生效。
 */
import type { Modal } from 'obsidian';

/** 当前存活的侧抽屉；直接 close，比点 DOM 关闭按钮可靠 */
const ACTIVE_DRAWERS = new Set<Modal>();

/**
 * 把 Modal 设为右侧抽屉，并关闭其他侧抽屉。
 *
 * @param modal - 当前弹窗
 * @param wide - 是否使用 720px 宽档（地图画布）
 * @returns 无
 * @example
 * prepareSideDrawer(this, true);
 */
export function prepareSideDrawer(modal: Modal, wide = false): boolean {
    const doc = modal.modalEl?.ownerDocument;
    const dirty = doc
        ? [...doc.querySelectorAll('.modal.nw-side-drawer.is-dirty')].filter((el) => el !== modal.modalEl)
        : [];
    if (dirty.length > 0) return false;
    for (const other of ACTIVE_DRAWERS) {
        if (other !== modal) other.close();
    }
    ACTIVE_DRAWERS.add(modal);
    modal.modalEl.addClass('nw-side-drawer');
    if (wide) modal.modalEl.addClass('nw-drawer--wide');
    const originalClose = modal.close.bind(modal);
    modal.close = () => {
        ACTIVE_DRAWERS.delete(modal);
        originalClose();
    };
    return true;
}
