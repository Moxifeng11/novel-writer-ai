/**
 * activatable.ts — 让非 button 的可点击项具备键盘/读屏语义的共享助手。
 *
 * 工作台项目卡、分组折叠头、模型选择弹层等用 div 承载点击动作（便于 flex 排版），
 * 但不能因此丢失可访问性：统一补 role=button + tabindex=0 + Enter/Space，
 * 避免每处各写一套（AR60 弹层与 AR61 项目导航共用同一实现）。
 */

/**
 * 让非 button 的可点击项可被键盘操作。
 *
 * @param el - 承载点击行为的元素
 * @param onActivate - 点击 / Enter / Space 触发的动作（收到原始事件，供菜单锚定等场景使用）
 *
 * @example
 * ```ts
 * makeActivatable(card, () => selectProject(project));
 * ```
 */
export function makeActivatable(el: HTMLElement, onActivate: (ev: Event) => void): void {
    el.setAttr('role', 'button');
    el.setAttr('tabindex', '0');
    el.addEventListener('click', onActivate);
    el.addEventListener('keydown', (ev: KeyboardEvent) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            onActivate(ev);
        }
    });
}
