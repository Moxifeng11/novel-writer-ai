/**
 * model-picker-popover.test.ts — 工作台模型选择弹层的键盘/读屏可访问性（AR60）
 *
 * 缺陷：弹层里的供应商头/模型行/返回/管理入口都是 div + click，没有
 * role/tabindex/Enter，打开后焦点不进入、关闭后不回触发器 → 纯键盘用户
 * 无法在工作台切换模型，读屏器读不到可选项。
 *
 * 这里锁住修复后的四条契约：dialog 语义、选项可聚焦、Enter 等价点击、Escape 回焦。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeEl } from './support/fake-dom';
import { openModelPickerPopover } from '@/ui/model-picker-popover';
import type NovelWriterPlugin from '@/main';

type FakeDoc = FakeEl & {
    body: FakeEl;
    defaultView: { innerHeight: number; innerWidth: number };
};

function makeDoc(): FakeDoc {
    const doc = new FakeEl('document') as FakeDoc;
    doc.body = new FakeEl('body');
    doc.defaultView = { innerHeight: 800, innerWidth: 1200 };
    return doc;
}

function makePlugin(): NovelWriterPlugin {
    const providers = [{
        id: 'p1',
        name: 'Provider One',
        endpoint: 'https://api.example.com/v1',
        models: ['m1', 'm2'],
        sourceType: 'cloud',
        isPreset: true,
    }];
    return {
        settings: {
            apiEndpoint: 'https://api.example.com/v1',
            defaultModel: 'm1',
            flashModel: 'm1',
            proModel: 'm1',
            thinkingIntensity: 35,
            thinkingLevel: 'medium',
            customProviderName: '自定义',
            availableModels: ['m1', 'm2'],
        },
        getCurrentProviderId: () => 'p1',
        getEnabledProviders: () => providers,
        getAllProviders: () => providers,
        saveSettings: async () => undefined,
        switchProviderByEndpoint: () => true,
        updateModelLimitsFromModel: () => undefined,
        updateStatusBarText: () => undefined,
        refreshFullWriterContextPanel: () => undefined,
    } as unknown as NovelWriterPlugin;
}

describe('openModelPickerPopover 可访问性', () => {
    let doc: FakeDoc;
    let originalRaf: unknown;

    beforeEach(() => {
        doc = makeDoc();
        (globalThis as unknown as { document: FakeDoc }).document = doc;
        originalRaf = (globalThis as unknown as { requestAnimationFrame?: unknown }).requestAnimationFrame;
        (globalThis as unknown as { requestAnimationFrame: (cb: () => void) => number }).requestAnimationFrame = (cb) => {
            cb();
            return 0;
        };
    });

    afterEach(() => {
        (globalThis as unknown as { requestAnimationFrame?: unknown }).requestAnimationFrame = originalRaf;
        delete (globalThis as unknown as { document?: unknown }).document;
        vi.restoreAllMocks();
    });

    function open() {
        const anchor = new FakeEl('button');
        (anchor as unknown as { doc: FakeDoc }).doc = doc;
        const handle = openModelPickerPopover(anchor as unknown as HTMLElement, makePlugin());
        const root = doc.body.findAll('nw-model-picker')[0];
        return { anchor, handle, root };
    }

    function trackFocus(): FakeEl[] {
        const focused: FakeEl[] = [];
        vi.spyOn(FakeEl.prototype, 'focus').mockImplementation(function (this: FakeEl) {
            focused.push(this);
            return this;
        });
        return focused;
    }

    it('打开后：根节点是 dialog，选项可聚焦，焦点进入第一项', () => {
        const focused = trackFocus();
        const { handle, root } = open();

        expect(root).toBeTruthy();
        expect(root.getAttribute('role')).toBe('dialog');
        expect(root.getAttribute('aria-label')).toBe('选择 API 供应商与模型');

        const rows = root.findAll('nw-model-picker-row');
        expect(rows.length).toBe(2);
        for (const row of rows) {
            expect(row.getAttribute('role')).toBe('button');
            expect(row.getAttribute('tabindex')).toBe('0');
        }
        const header = root.findAll('nw-model-picker-provider')[0];
        expect(header.getAttribute('role')).toBe('button');
        expect(header.getAttribute('tabindex')).toBe('0');

        expect(focused.length).toBeGreaterThan(0);
        expect(focused[0].getAttribute('tabindex')).toBe('0');
        handle.close();
    });

    it('模型行按 Enter 等价点击（选中当前模型会关闭弹层）', () => {
        const focused = trackFocus();
        const { anchor, root } = open();

        const active = root.findAll('nw-model-picker-row').find((row) => row.className.includes('is-active'));
        expect(active).toBeTruthy();
        active!.dispatch('keydown', { key: 'Enter' });

        expect(doc.body.findAll('nw-model-picker').length).toBe(0);
        expect(focused).toContain(anchor);
    });

    it('供应商头按 Enter 进入供应商面板，面板项同样可聚焦', () => {
        const { handle, root } = open();

        const header = root.findAll('nw-model-picker-provider')[0];
        header.dispatch('keydown', { key: 'Enter' });

        expect(root.findAll('nw-model-picker-back').length).toBe(1);
        expect(root.findAll('nw-model-picker-row').length).toBe(1);
        expect(root.findAll('nw-model-picker-manage').length).toBe(1);
        for (const cls of ['nw-model-picker-back', 'nw-model-picker-row', 'nw-model-picker-manage']) {
            const el = root.findAll(cls)[0];
            expect(el.getAttribute('role')).toBe('button');
            expect(el.getAttribute('tabindex')).toBe('0');
        }
        handle.close();
    });

    it('Escape 关闭弹层并把焦点还给触发器', () => {
        const focused = trackFocus();
        const { anchor, root } = open();

        doc.dispatch('keydown', { key: 'Escape' });

        expect(doc.body.findAll('nw-model-picker').length).toBe(0);
        expect(root.parent).toBeNull();
        expect(focused).toContain(anchor);
    });
});
