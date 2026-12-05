/**
 * menu-anchor.ts — 原生 Menu 的键盘/读屏安全定位。
 *
 * 真实鼠标点击的 MouseEvent 带 `detail>=1` 与指针坐标；键盘 Enter/Space 与读屏器
 * 合成的 click 是 `detail=0`、`clientX/Y=0`。直接 `showAtMouseEvent` 会把菜单开到
 * 窗口左上角 `(0,0)`，远离触发按钮。这里统一判定：只有真实指针点击跟随鼠标，
 * 其余（键盘、读屏合成 click、无事件）锚定到触发元素下方。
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
    if (ev && ev.type === 'click' && (ev as MouseEvent).detail > 0) {
        menu.showAtMouseEvent(ev as MouseEvent);
        return;
    }
    const rect = anchor?.getBoundingClientRect();
    menu.showAtPosition(
        { x: rect?.left ?? 0, y: rect?.bottom ?? 0 },
        resolveNodeDoc(anchor) ?? undefined,
    );
}
