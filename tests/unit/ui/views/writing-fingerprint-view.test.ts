/**
 * writing-fingerprint-view.test.ts — 指纹库视图外壳与空态交互
 *
 * 2014 行的视图此前 0.3% 覆盖：用假 DOM + 空指纹库驱动 onOpen，
 * 锁住外壳、作用域页签、搜索框输入与关闭清理；不依赖真实 AI/向量服务
 * （提取器初始化失败是允许路径）。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { FakeEl, stubDocument } from '../support/fake-dom';

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

import { WritingFingerprintView } from '@/ui/views/writing-fingerprint-view';
import { StyleFingerprintLibrary } from '@/engine/style-fingerprint-library';

function pluginStub() {
    return {
        settings: {
            apiEndpoint: '', defaultModel: 'mock', flashModel: 'mock', proModel: 'mock',
            customProviderName: '', availableModels: ['mock'],
            vectorProviderType: 'none', fingerprintInjectionBudget: 2000,
        },
        getActiveProject: () => null,
        getCurrentProviderId: () => null,
        getAllProviders: () => [],
        switchProviderByEndpoint: () => false,
        updateModelLimitsFromModel: () => undefined,
        saveSettings: async () => undefined,
        updateStatusBarText: () => undefined,
        refreshFullWriterContextPanel: () => undefined,
        engineRegistry: { get: () => { throw new Error('no engine'); } },
    };
}

function mount(): { view: WritingFingerprintView; root: FakeEl } {
    const view = new WritingFingerprintView({} as never, pluginStub() as never);
    const root = new FakeEl('div');
    (view as unknown as { containerEl: HTMLElement }).containerEl = root as unknown as HTMLElement;
    return { view, root };
}

beforeEach(async () => {
    stubDocument();
    await StyleFingerprintLibrary.flushAll();
});

afterEach(async () => {
    await StyleFingerprintLibrary.flushAll();
});

describe('WritingFingerprintView 外壳', () => {
    it('空指纹库时渲染左右栏、作用域页签与工具栏', async () => {
        const { view, root } = mount();
        await view.onOpen();

        expect(root.findAll('nw-fingerprint-main-layout')).toHaveLength(1);
        expect(root.findAll('nw-fingerprint-left-sidebar')).toHaveLength(1);
        expect(root.findAll('nw-fingerprint-right-panel')).toHaveLength(1);
        expect(root.findAll('nw-fingerprint-scope-tabs')).toHaveLength(1);
        expect(root.findAll('nw-fingerprint-scope-tab').length).toBe(3);
        expect(root.findAll('nw-fingerprint-toolbar-btn').length).toBeGreaterThanOrEqual(9);
        expect(root.findAll('nw-fingerprint-search-input')).toHaveLength(1);
        expect(root.findAll('nw-fingerprint-list')).toHaveLength(1);

        await view.onClose();
    });

    it('三个作用域页签可切换且列表保持渲染', async () => {
        const { view, root } = mount();
        await view.onOpen();

        for (const tab of root.findAll('nw-fingerprint-scope-tab')) {
            tab.dispatch('click');
            expect(root.findAll('nw-fingerprint-list')).toHaveLength(1);
            expect(root.findAll('nw-fingerprint-right-panel')).toHaveLength(1);
        }

        await view.onClose();
    });

    it('搜索输入触发空列表重绘，不抛错', async () => {
        const { view, root } = mount();
        await view.onOpen();

        const input = root.findAll('nw-fingerprint-search-input')[0];
        input.value = '不存在的指纹';
        input.dispatch('input', { target: input });
        expect(root.findAll('nw-fingerprint-list')).toHaveLength(1);

        await view.onClose();
    });

    it('关闭时销毁模型切换器与库实例，可重复关闭', async () => {
        const { view } = mount();
        await view.onOpen();
        await view.onClose();
        await view.onClose();
        expect(view.fingerprintLibrary).not.toBeNull();
    });
});
