/**
 * menu-anchor.test.ts — 原生菜单键盘/读屏安全定位（AR62）
 *
 * 缺陷：真实按钮的键盘 Enter/Space 会合成 `detail=0`、`clientX/Y=0` 的 click；
 * 旧实现直接 `Menu.showAtMouseEvent(evt)` 会把菜单开到窗口左上角 (0,0)。
 * 这里锁住共享定位助手与各入口的接线：
 * - 真实指针点击（detail>0）仍跟随鼠标；
 * - 键盘/读屏合成 click（detail=0）锚定到触发元素下方；
 * - popout 窗口传入宿主 document。
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { FakeEl } from './support/fake-dom';
import { showMenuAtEvent } from '@/ui/components/menu-anchor';

const root = path.resolve(__dirname, '../../..');

function read(rel: string): string {
    return fs.readFileSync(path.join(root, rel), 'utf8');
}

function makeMenu() {
    return {
        showAtMouseEvent: vi.fn(),
        showAtPosition: vi.fn(),
    };
}

function makeAnchor(): FakeEl {
    const anchor = new FakeEl('button');
    anchor.getBoundingClientRect = () => ({
        left: 40, top: 100, width: 120, height: 24,
        right: 160, bottom: 124, x: 40, y: 100,
        toJSON: () => ({}),
    }) as DOMRect;
    return anchor;
}

describe('showMenuAtEvent — 指针与键盘分流', () => {
    it('真实指针点击（detail>0）跟随鼠标位置', () => {
        const menu = makeMenu();
        const anchor = makeAnchor();
        const ev = { type: 'click', detail: 1, clientX: 12, clientY: 34 };

        showMenuAtEvent(menu, ev as unknown as MouseEvent, anchor as unknown as HTMLElement);

        expect(menu.showAtMouseEvent).toHaveBeenCalledTimes(1);
        expect(menu.showAtMouseEvent.mock.calls[0][0]).toBe(ev);
        expect(menu.showAtPosition).not.toHaveBeenCalled();
    });

    it('键盘/读屏合成 click（detail=0、坐标 0）锚定触发元素下方', () => {
        const menu = makeMenu();
        const anchor = makeAnchor();
        const ev = { type: 'click', detail: 0, clientX: 0, clientY: 0 };

        showMenuAtEvent(menu, ev as unknown as MouseEvent, anchor as unknown as HTMLElement);

        expect(menu.showAtMouseEvent).not.toHaveBeenCalled();
        expect(menu.showAtPosition).toHaveBeenCalledTimes(1);
        expect(menu.showAtPosition.mock.calls[0][0]).toEqual({ x: 40, y: 124 });
    });

    it('无事件时按键盘路径锚定，并把宿主 document 传给 popout 菜单', () => {
        const menu = makeMenu();
        const anchor = makeAnchor();
        const fakeDoc = { fake: true };
        (anchor as unknown as { doc?: unknown }).doc = fakeDoc;

        showMenuAtEvent(menu, undefined, anchor as unknown as HTMLElement);

        expect(menu.showAtMouseEvent).not.toHaveBeenCalled();
        expect(menu.showAtPosition).toHaveBeenCalledTimes(1);
        expect(menu.showAtPosition.mock.calls[0][0]).toEqual({ x: 40, y: 124 });
        expect(menu.showAtPosition.mock.calls[0][1]).toBe(fakeDoc);
    });

    it('鼠标右键 contextmenu（带坐标）跟随指针', () => {
        const menu = makeMenu();
        const anchor = makeAnchor();
        const ev = { type: 'contextmenu', clientX: 12, clientY: 34 };

        showMenuAtEvent(menu, ev as unknown as MouseEvent, anchor as unknown as HTMLElement);

        expect(menu.showAtMouseEvent).toHaveBeenCalledTimes(1);
        expect(menu.showAtMouseEvent.mock.calls[0][0]).toBe(ev);
        expect(menu.showAtPosition).not.toHaveBeenCalled();
    });

    it('键盘 Shift+F10 的 contextmenu（坐标 0）锚定触发元素下方', () => {
        const menu = makeMenu();
        const anchor = makeAnchor();
        const ev = { type: 'contextmenu', clientX: 0, clientY: 0 };

        showMenuAtEvent(menu, ev as unknown as MouseEvent, anchor as unknown as HTMLElement);

        expect(menu.showAtMouseEvent).not.toHaveBeenCalled();
        expect(menu.showAtPosition).toHaveBeenCalledTimes(1);
        expect(menu.showAtPosition.mock.calls[0][0]).toEqual({ x: 40, y: 124 });
    });
});

describe('真实按钮菜单入口已接入共享定位（AR62 接线）', () => {
    it.each([
        ['ui/manage-providers-modal.ts', 'showMenuAtEvent(menu, event, moreBtn)'],
        ['ui/settings/api-section.ts', 'showMenuAtEvent(menu, event, moreBtn)'],
        ['ui/model-quick-switcher.ts', 'showMenuAtEvent(providerMenu, evt, anchor)'],
        ['ui/full-writer/settings-menu.ts', 'showMenuAtEvent(menu, event, anchor)'],
        ['ui/full-writer/project-selector-controller.ts', 'showMenuAtEvent(menu, e, moreBtn)'],
        ['ui/full-writer/project-selector-controller.ts', 'showMenuAtEvent(menu, ev, item)'],
        ['ui/agent-workbench-view.ts', 'showMenuAtEvent(menu, ev, this.projectChipEl)'],
    ])('%s 走 showMenuAtEvent', (rel, call) => {
        expect(read(rel)).toContain(call);
    });

    it('工作台设置按钮把触发元素传给菜单（不再只有事件）', () => {
        expect(read('ui/full-writer/title-bar-controller.ts'))
            .toContain('openWorkbenchSettingsMenu(this.deps.app, this.deps.plugin, event, settingsBtn)');
    });
});
