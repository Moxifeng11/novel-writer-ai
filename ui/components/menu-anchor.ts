/**
 * menu-anchor.ts — 原生 Menu 的键盘/读屏安全定位。
 *
 * 真实鼠标点击的 MouseEvent 带 `detail>=1` 与指针坐标；键盘 Enter/Space、Shift+F10
 * 与读屏器合成的 click/contextmenu 是 `detail=0`、`clientX/Y=0`。直接 `showAtMouseEvent`
 * 会把菜单开到窗口左上角 `(0,0)`，远离触发元素。这里统一判定：只有带真实指针坐标的
 * click / contextmenu 跟随鼠标，其余（键盘、读屏合成、无事件）锚定到触发元素下方。
 */
import { resolveNodeDoc } from '@/shared/dom-window';

/** showMenuAtEvent 需要的最小菜单形状（真实 Menu 与测试替身都满足） */
export interface AnchoredMenu {
    showAtMouseEvent(evt: MouseEvent): unknown;
    showAtPosition(position: { x: number; y: number }, doc?: Document): unknown;
}

/**
 * 在事件来源处弹出原生菜单。
 *
 * @param menu - 原生 Menu（或同形状替身）
 * @param ev - 触发事件；缺省或非指针激活时按键盘路径处理
 * @param anchor - 触发元素；键盘/读屏激活时菜单锚定到它下方
 *
 * @example
 * ```ts
 * moreBtn.onclick = (ev) => showMenuAtEvent(menu, ev, moreBtn);
 * ```
 */
export function showMenuAtEvent(
    menu: AnchoredMenu,
    ev: Event | undefined,
    anchor: HTMLElement | null | undefined,
): void {
    const mouse = ev as MouseEvent | undefined;
    const pointerClick = ev?.type === 'click' && (mouse?.detail ?? 0) > 0;
    // 右键菜单：鼠标右键带坐标，键盘 Shift+F10 的 contextmenu 坐标为 0
    const pointerContext = ev?.type === 'contextmenu'
        && ((mouse?.clientX ?? 0) > 0 || (mouse?.clientY ?? 0) > 0);
    if (ev && (pointerClick || pointerContext)) {
        menu.showAtMouseEvent(ev as MouseEvent);
        return;
    }
    const rect = anchor?.getBoundingClientRect();
    menu.showAtPosition(
        { x: rect?.left ?? 0, y: rect?.bottom ?? 0 },
        resolveNodeDoc(anchor) ?? undefined,
    );
}
