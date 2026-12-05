/**
 * fake-dom.ts — ui/views 纯 DOM 构建器的测试替身（DSH-20261112-07）
 *
 * `ui/views` 下的 `buildXxx` 构建器只用到 Obsidian 对 HTMLElement 的扩展
 * （createDiv / createSpan / createEl / addClass / addEventListener），
 * 不需要 jsdom。这里给出最小实现，测试即可断言「分支为真时 DOM 真的长出来」。
 *
 * 用法：
 * ```ts
 * import { FakeEl, stubCreateDiv } from './support/fake-dom';
 * beforeEach(() => stubCreateDiv());
 * afterEach(() => vi.unstubAllGlobals());
 * ```
 */

/** `data-foo-bar` → `fooBar`（HTML dataset 语义） */
function datasetKey(attrName: string): string {
    return attrName.slice(5).replace(/-([a-z])/g, (_m, ch: string) => ch.toUpperCase());
}

/** 通用假元素（Obsidian HTMLElement 扩展子集） */
export class FakeEl {
    tagName: string;
    className = '';
    textContent = '';
    /** <select>/<input> 的当前值（真实 DOM 的 HTMLSelectElement.value 语义） */
    value = '';
    innerHTML = '';
    attr: Record<string, string> = {};
    /** `data-*` 的 camelCase 视图；与 setAttribute/getAttribute 双向同步 */
    dataset: Record<string, string> = {};
    children: FakeEl[] = [];
    /** 父节点（remove() 需要从父的 children 里摘掉自己） */
    parent: FakeEl | null = null;
    listeners = new Map<string, Array<(e: unknown) => void>>();
    /**
     * 内联样式（真实运行时是 CSSStyleDeclaration）。
     *
     * 支持两种写法：`el.style.color = 'red'` 与 `el.style.setProperty('--x', '1')`
     * ——后者是自定义属性（CSS 变量）的唯一写法，替身必须同样支持，
     * 否则组件只能退回 setAttribute('style')，而项目禁止静态内联样式。
     */
    style: Record<string, string> & {
        setProperty: (name: string, value: string) => void;
        getPropertyValue: (name: string) => string;
    };

    constructor(tag = 'div') {
        this.tagName = tag;
        const store: Record<string, string> = {};
        Object.defineProperty(store, 'setProperty', {
            value: (name: string, value: string) => { store[name] = String(value); },
            enumerable: false,
        });
        Object.defineProperty(store, 'getPropertyValue', {
            value: (name: string) => store[name] ?? '',
            enumerable: false,
        });
        this.style = store as FakeEl['style'];
    }

    get classList(): {
        add: (...cls: string[]) => void;
        remove: (...cls: string[]) => void;
        contains: (cls: string) => boolean;
        toggle: (cls: string, force?: boolean) => void;
    } {
        const self = this;
        return {
            add: (...cls: string[]) => {
                const set = new Set(self.className.split(' ').filter(Boolean));
                cls.forEach(c => set.add(c));
                self.className = [...set].join(' ');
            },
            remove: (...cls: string[]) => {
                const set = new Set(self.className.split(' ').filter(Boolean));
                cls.forEach(c => set.delete(c));
                self.className = [...set].join(' ');
            },
            contains: (cls: string) => self.className.split(' ').includes(cls),
            toggle: (cls: string, force?: boolean) => {
                const shouldAdd = force === undefined ? !self.classList.contains(cls) : force;
                if (shouldAdd) self.classList.add(cls);
                else self.classList.remove(cls);
            },
        };
    }

    /** 兼容 sanitizeHTMLToDom 替身返回的 { html } 片段：按字符串拼接 */
    appendChild<T>(child: T): T {
        const fragment = child as unknown as { html?: unknown };
        if (!(child instanceof FakeEl) && typeof fragment?.html === 'string') {
            this.innerHTML += fragment.html;
            return child;
        }
        const el = child as unknown as FakeEl;
        if (el instanceof FakeEl) el.parent = this;
        this.children.push(el);
        return child;
    }

    /** 原生 HTMLElement.remove()：从父节点摘除自己（播放条关闭时用到） */
    remove(): void {
        const parent = this.parent;
        if (!parent) return;
        parent.children = parent.children.filter(child => child !== this);
        this.parent = null;
    }

    /** Obsidian mock 的 Setting 走 settingEl.append(...)（DOM ParentNode.append 语义） */
    append(...nodes: Array<unknown>): void {
        for (const node of nodes) {
            if (typeof node === 'string') this.textContent += node;
            else this.appendChild(node);
        }
    }

    /** 链式文案/按钮/图标方法（Obsidian HTMLElement 扩展，mock 的 Setting 会调） */
    setText(text: string): this {
        this.textContent = text;
        return this;
    }

    setButtonText(text: string): this {
        this.textContent = text;
        return this;
    }

    focus(): this {
        return this;
    }

    /** 原生 click()：先触发 onclick，再派发 click 监听器（文件选择器等依赖 click 打开） */
    click(): void {
        const ev = { type: 'click', detail: 0, preventDefault: () => undefined, stopPropagation: () => undefined };
        const inline = (this as unknown as { onclick?: (e: unknown) => void }).onclick;
        if (typeof inline === 'function') inline.call(this, ev);
        this.dispatch('click', ev);
    }

    setTooltip(_text: string): this {
        return this;
    }

    setIcon(_icon: string): this {
        return this;
    }

    toggleClass(cls: string, force?: boolean): this {
        const shouldAdd = force === undefined ? !this.className.split(' ').includes(cls) : force;
        if (shouldAdd) {
            const set = new Set(this.className.split(' ').filter(Boolean));
            set.add(cls);
            this.className = [...set].join(' ');
        } else {
            this.className = this.className.split(' ').filter(c => c !== cls).join(' ');
        }
        return this;
    }

    /** Obsidian HTMLElement 扩展：hasClass 是 classList.contains 的语义别名 */
    hasClass(cls: string): boolean {
        return this.className.split(' ').includes(cls);
    }

    /** 支持 `.class` / `tag` / 逗号分隔组合（attachChartInteractions 的选择器形态） */
    querySelectorAll<T = FakeEl>(selector: string): T[] {
        const hits: FakeEl[] = [];
        const parts = selector.split(',').map(s => s.trim()).filter(Boolean);
        const match = (el: FakeEl): boolean => parts.some(part => {
            if (part.startsWith('.')) return el.className.split(' ').includes(part.slice(1));
            if (part.startsWith('#')) return el.getAttribute('id') === part.slice(1);
            return el.tagName === part;
        });
        const walk = (el: FakeEl): void => {
            for (const c of el.children) {
                if (match(c)) hits.push(c);
                walk(c);
            }
        };
        walk(this);
        return hits as unknown as T[];
    }

    querySelector<T = FakeEl>(selector: string): T | null {
        return this.querySelectorAll<T>(selector)[0] ?? null;
    }

    getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
        return { left: 0, top: 0, width: 400, height: 300 };
    }

    setAttribute(name: string, value: string): void {
        if (name === 'class') this.className = value;
        else {
            this.attr[name] = value;
            if (name.startsWith('data-')) this.dataset[datasetKey(name)] = value;
        }
    }

    /** Obsidian HTMLElement 扩展：setAttr 是 setAttribute 的别名 */
    setAttr(name: string, value: string): this {
        this.setAttribute(name, value);
        return this;
    }

    getAttribute(name: string): string | null {
        if (name === 'class') return this.className;
        if (name.startsWith('data-')) return this.dataset[datasetKey(name)] ?? null;
        return this.attr[name] ?? null;
    }

    removeAttribute(name: string): void {
        if (name === 'class') this.className = '';
        else if (name.startsWith('data-')) delete this.dataset[datasetKey(name)];
        else delete this.attr[name];
    }

    addClass(cls: string): this {
        const set = new Set(this.className.split(' ').filter(Boolean));
        set.add(cls);
        this.className = [...set].join(' ');
        return this;
    }

    removeClass(cls: string): this {
        this.className = this.className.split(' ').filter((item) => item && item !== cls).join(' ');
        return this;
    }

    addEventListener(type: string, fn: (e: unknown) => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
    }

    removeEventListener(type: string, fn: (e: unknown) => void): void {
        const list = this.listeners.get(type);
        if (!list) return;
        this.listeners.set(type, list.filter((item) => item !== fn));
    }

    dispatch(type: string, event: Record<string, unknown> = {}): void {
        for (const fn of this.listeners.get(type) ?? []) {
            fn({ preventDefault() {}, stopPropagation() {}, ...event });
        }
    }

    empty(): this {
        this.children = [];
        this.textContent = '';
        return this;
    }

    createDiv(o?: { cls?: string; text?: string; attr?: Record<string, string> }): FakeEl {
        return this.child('div', o);
    }

    createSpan(o?: { cls?: string; text?: string; attr?: Record<string, string> }): FakeEl {
        return this.child('span', o);
    }

    createEl(tag: string, o?: { cls?: string; text?: string; attr?: Record<string, string> }): FakeEl {
        return this.child(tag, o);
    }

    /** 按类名查找（含自身与整棵子树） */
    findAll(cls: string): FakeEl[] {
        const hits: FakeEl[] = [];
        const walk = (el: FakeEl): void => {
            if (el.className.split(' ').includes(cls)) hits.push(el);
            el.children.forEach(walk);
        };
        walk(this);
        return hits;
    }

    /** 整棵子树的文本拼接（断言「有没有这段文案」用） */
    allText(): string {
        return this.textContent + this.children.map(c => ' ' + c.allText()).join('');
    }

    private child(tag: string, o?: { cls?: string; text?: string; attr?: Record<string, string> }): FakeEl {
        const el = new FakeEl(tag);
        el.parent = this;
        if (o?.cls) el.className = o.cls;
        if (o?.text !== undefined) el.textContent = o.text;
        if (o?.attr) for (const [k, v] of Object.entries(o.attr)) el.setAttribute(k, v);
        this.children.push(el);
        return el;
    }
}

/**
 * 把 Obsidian 的全局 `createDiv` 补到 globalThis。
 *
 * 构建器里裸调用的 `createDiv(...)` 在真实运行时来自 Obsidian 的全局扩展，
 * 单测环境必须显式提供；`vi.unstubAllGlobals()` 可撤销。
 */
export function stubCreateDiv(): void {
    (globalThis as unknown as Record<string, unknown>).createDiv =
        (o?: { cls?: string; text?: string; attr?: Record<string, string> }) => new FakeEl('div').createDiv(o);
}

/**
 * 把最小 `document` 补到 globalThis（createElement + Obsidian 注入的 createEl/createDiv/createSpan）。
 *
 * 图表交互（svg-charts.createTooltip）等运行时路径会裸调 `document.createElement`；
 * 跨窗口渲染路径（co-writing-view / polish-editor / tts-player）改用 `doc.createDiv()` 等
 * Obsidian 扩展方法，因此这里一并提供，返回 FakeEl 使其落入假元素树，可被 querySelector 找到。
 */
export function stubDocument(): void {
    const make = (tag: string) => new FakeEl(tag);
    (globalThis as unknown as Record<string, unknown>).document = {
        createElement: make,
        createEl: make,
        createDiv: () => new FakeEl('div'),
        createSpan: () => new FakeEl('span'),
        createDocumentFragment: () => new FakeEl('fragment'),
    };
}

/** 把容器断言用的根节点（FakeEl 与 HTMLElement 互转） */
export function asFake(el: unknown): FakeEl {
    return el as FakeEl;
}
