/**
 * dom-window.ts — 跨窗口（popout）安全的 document 级监听
 *
 * Obsidian 允许把标签页（ItemView）与 Modal 放进第二窗口；此时全局 `document`
 * 仍指向主窗口，绑定在上面的 pointermove/mousedown/click 收不到 popout 内的事件，
 * 表现为「浮窗拖不动 / 点击外部不收下拉」。
 *
 * 统一从宿主元素解析所属文档：Obsidian 给 Node 注入了 `doc`（= 所属文档，元素被
 * 移动到新窗口后会跟着更新），拿不到时回退标准 `ownerDocument`。绑定与解绑都走
 * 同一个 Document，避免 add/remove 落在不同文档造成泄漏。
 */

/** 可解析所属文档的宿主元素形状（`doc` 是 Obsidian 对 Node 的运行时增强） */
export interface DocAnchor {
    /** Obsidian 注入：节点当前所属 document */
    doc?: Document;
    /** 标准 DOM：节点所属 document（未插入文档时为 null） */
    ownerDocument?: Document | null;
    /** Obsidian 1.6+：节点当前所属窗口；1.4.4 不存在，需回退 doc.defaultView */
    win?: Window;
}

/**
 * resolveNodeDoc：解析宿主元素当前所属的 document。
 *
 * @param anchor - 宿主元素（或任何带 doc / ownerDocument 的节点状对象）
 * @returns 所属 document；两者都取不到时返回 null
 */
export function resolveNodeDoc(anchor: DocAnchor | null | undefined): Document | null {
    if (!anchor) return null;
    return anchor.doc ?? anchor.ownerDocument ?? null;
}

/**
 * createDetachedElement：在指定 document 上创建**游离**元素（不挂到 Document）。
 *
 * 不能用 `doc.createEl()` / `doc.createDiv()` / `doc.createSpan()`：Obsidian 的
 * Document 级 create* 会把节点 append 到 Document 本身，而 Document 只允许一个
 * 根元素，运行时必然抛 `HierarchyRequestError: Only one element on document allowed`。
 * 需要挂载时由调用方显式 `parent.appendChild(el)`。
 *
 * @param doc - 元素所属 document（popout 安全）
 * @param tag - 标签名
 * @returns 游离元素
 *
 * @example
 * ```ts
 * const input = createDetachedElement(doc, 'input');
 * doc.body.appendChild(input);
 * ```
 */
export function createDetachedElement<K extends keyof HTMLElementTagNameMap>(
    doc: Document,
    tag: K,
): HTMLElementTagNameMap[K] {
    return doc.createElement(tag);
}

/**
 * resolveNodeWindow：解析宿主元素当前所属窗口（兼容 1.4.4 无 el.win）。
 *
 * @param anchor - 宿主元素
 * @returns 所属窗口；取不到时回退全局 window
 */
export function resolveNodeWindow(anchor: DocAnchor | null | undefined): Window {
    const candidate = anchor;
    // 取不到 el.win / defaultView 时退回当前全局 window（插件只在有 window 的宿主里运行，
    // 测试环境由 tests/setup.ts 提供 window 垫片）
    return candidate?.win ?? resolveNodeDoc(anchor)?.defaultView ?? window;
}

/**
 * onNodeDoc：在宿主元素所属的 document 上绑定监听，返回解绑函数。
 *
 * 返回的 disposer 用**同一个** document 解绑，因此可以在 `onClose` / `destroy`
 * 里安全调用；宿主不在任何文档中（测试替身/游离节点）时返回 noop。
 *
 * @param anchor - 宿主元素（决定绑定到哪个窗口的文档）
 * @param type - 事件名（如 click / mousedown / pointermove）
 * @param handler - 事件处理函数
 * @param options - 透传给 addEventListener 的选项
 * @returns 解绑函数
 *
 * @example
 * ```ts
 * const dispose = onNodeDoc(this.containerEl, 'pointermove', (ev) => this.drag(ev));
 * // onClose / destroy 中：
 * dispose();
 * ```
 */
export function onNodeDoc<K extends keyof DocumentEventMap>(
    anchor: DocAnchor | null | undefined,
    type: K,
    handler: (ev: DocumentEventMap[K]) => void,
    options?: AddEventListenerOptions | boolean,
): () => void {
    const doc = resolveNodeDoc(anchor);
    if (!doc) return () => undefined;
    doc.addEventListener(type, handler as EventListener, options);
    return () => doc.removeEventListener(type, handler as EventListener, options);
}
