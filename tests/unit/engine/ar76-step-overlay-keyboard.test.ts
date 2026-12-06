/**
 * ar76-step-overlay-keyboard.test.ts — 步骤浮层的键盘 / 读屏语义（AR76 第三阶段）
 *
 * 缺陷：消痕改写、迭代精修、逐轮选择三个浮层共用 `createStepOverlay`，
 * 旧实现只创建两个裸 div：没有 `role="dialog"`、按 Esc 关不掉、
 * 打开后焦点留在背后页签，键盘用户必须 Tab 穿过整页才够得着「✕」。
 *
 * 这里锁住修复后的契约：
 *  1. 浮层是 dialog + aria-modal，面板可聚焦；
 *  2. Esc 关闭（且不再冒泡给外层）；
 *  3. 关闭按钮有可读的 aria-label；
 *  4. 关闭后焦点回到打开前的元素。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeEl } from '../ui/support/fake-dom';

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

import { StepModalController } from '@/engine/step-modal-controller';

/** 造一个提供 closest / ownerDocument / isConnected 的宿主元素 */
function makeHost(): { root: FakeEl; previousFocus: FakeEl; workspace: FakeEl } {
    const workspace = new FakeEl('div');
    workspace.addClass('novel-writer-fw-content');

    const previousFocus = new FakeEl('button');
    (previousFocus as unknown as { focus: () => void }).focus = () => {
        focusCalls.push(previousFocus);
    };

    const root = new FakeEl('div');
    (root as unknown as { closest: (sel: string) => FakeEl | null }).closest = (sel: string) => (
        workspace.hasClass(sel.replace(/^\./, '')) ? workspace : null
    );
    // createStepOverlay 读的是 closest() 返回的 workspace.ownerDocument，
    // 不是传入元素自己的，两处都要挂上
    const doc = { activeElement: previousFocus };
    (root as unknown as { ownerDocument: unknown }).ownerDocument = doc;
    (workspace as unknown as { ownerDocument: unknown }).ownerDocument = doc;

    // 浮层会被 append 到 workspace，remove() 之后 fake 元素没有 isConnected 语义，
    // 显式补一个「在树上」的标记位；remove 时置 false。
    return { root, previousFocus, workspace };
}

const focusCalls: FakeEl[] = [];

/** 最小依赖：本用例只走 createStepOverlay，不触发任何 AI / 落盘 */
function makeController() {
    return new StepModalController({} as never, {
        getAIEngine: () => ({}) as never,
        getPlugin: () => ({ app: {}, settings: {} }) as never,
        saveStepResult: async () => true,
        callbacks: {
            showNotice: () => {}, showSuccess: () => {}, showError: () => {},
            showWarning: () => {}, showProgress: () => {}, hideProgress: () => {},
            showDeaiTwoPhaseModal: () => {}, showRefineTwoPhaseModal: () => {},
            showRoundSelectModal: () => {},
        },
    });
}

describe('AR76 第三阶段：步骤浮层键盘可访问性', () => {
    beforeEach(() => {
        focusCalls.length = 0;
        vi.stubGlobal('getComputedStyle', () => ({ position: 'relative' }));
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('浮层带 dialog 语义，面板可聚焦', () => {
        const { root } = makeHost();
        const { overlay, panel } = makeController().createStepOverlay(root as never);

        expect(overlay.getAttribute('role')).toBe('dialog');
        expect(overlay.getAttribute('aria-modal')).toBe('true');
        expect(overlay.getAttribute('tabindex')).toBe('-1');
        expect(panel.getAttribute('tabindex')).toBe('-1');
    });

    it('关闭按钮有可读的 aria-label', () => {
        const { root } = makeHost();
        const { panel } = makeController().createStepOverlay(root as never);

        const buttons = panel.querySelectorAll('.novel-writer-fw-step-overlay-close');
        const closeBtn = buttons[0] as unknown as FakeEl;
        expect(closeBtn).toBeTruthy();
        expect(closeBtn?.getAttribute('aria-label')).toBeTruthy();
    });

    it('Esc 关闭浮层并阻止冒泡', () => {
        const { root, workspace } = makeHost();
        const { overlay } = makeController().createStepOverlay(root as never);
        expect(workspace.querySelectorAll('.novel-writer-fw-step-overlay')).toHaveLength(1);

        let stopPropagationCalled = false;
        (overlay as unknown as FakeEl).dispatch('keydown', {
            key: 'Escape',
            stopPropagation: () => { stopPropagationCalled = true; },
        });

        expect(workspace.querySelectorAll('.novel-writer-fw-step-overlay')).toHaveLength(0);
        expect(stopPropagationCalled).toBe(true);
    });

    it('非 Esc 按键不会关闭浮层', () => {
        const { root, workspace } = makeHost();
        const { overlay } = makeController().createStepOverlay(root as never);

        (overlay as unknown as FakeEl).dispatch('keydown', { key: 'a' });

        expect(workspace.querySelectorAll('.novel-writer-fw-step-overlay')).toHaveLength(1);
    });

    it('关闭后焦点回到打开前的元素', () => {
        const { root, previousFocus, workspace } = makeHost();
        // isConnected 在真实 DOM 由浏览器维护；fake 元素显式补 true 代表「仍在树上」
        (previousFocus as unknown as { isConnected: boolean }).isConnected = true;

        const { panel } = makeController().createStepOverlay(root as never);
        const buttons = panel.querySelectorAll('.novel-writer-fw-step-overlay-close');
        const closeBtn = buttons[0] as unknown as FakeEl;
        closeBtn.click();

        expect(workspace.querySelectorAll('.novel-writer-fw-step-overlay')).toHaveLength(0);
        expect(focusCalls).toContain(previousFocus);
    });

    it('打开新的浮层时替换掉旧的（不会叠两层）', () => {
        const { root, workspace } = makeHost();
        const controller = makeController();
        controller.createStepOverlay(root as never);
        controller.createStepOverlay(root as never);

        expect(workspace.querySelectorAll('.novel-writer-fw-step-overlay')).toHaveLength(1);
    });
});
