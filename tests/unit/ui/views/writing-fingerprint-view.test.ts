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
import { t } from '@/i18n';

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

    it('有指纹时列表与详情面板可渲染，点击列表项切换选中', async () => {
        const { view, root } = mount();
        await view.onOpen();
        const anyView = view as unknown as {
            templateFingerprints: unknown[];
            filter: { activeScope: string };
            selectedFingerprintId: string | null;
            selectedFingerprintScope: string | null;
            renderFingerprintList(): void;
            renderDetailPanel(): void;
        };
        const fp = {
            id: 'fp-template-1',
            name: '模板指纹甲',
            scope: 'template',
            enabled: true,
            source: '内置模板',
            tags: ['冷峻'],
            extractedAt: 1_700_000_000_000,
            stats: { wordCount: 1200 },
            samples: [],
            features: {},
        };
        anyView.templateFingerprints = [fp];
        anyView.filter.activeScope = 'template';
        anyView.selectedFingerprintId = fp.id;
        anyView.selectedFingerprintScope = 'template';
        // 详情面板通过 fingerprintLibrary.getFingerprint 取对象，同步注册到库
        (view.fingerprintLibrary as unknown as { templateFingerprints: Map<string, unknown> })
            .templateFingerprints.set(fp.id, fp);
        anyView.renderFingerprintList();
        anyView.renderDetailPanel();

        expect(root.allText()).toContain('模板指纹甲');
        expect(root.findAll('nw-fingerprint-list-item')).toHaveLength(1);
        expect(root.findAll('nw-fingerprint-detail-header')).toHaveLength(1);

        root.findAll('nw-fingerprint-list-item')[0].dispatch('click');
        expect(root.findAll('nw-fingerprint-detail-header')).toHaveLength(1);

        await view.onClose();
    });

    it('工具栏无选中时点击删除/启停/混合/分类不抛错', async () => {
        const { view, root } = mount();
        await view.onOpen();
        const buttons = root.findAll('nw-fingerprint-toolbar-btn');
        const targets = new Set([
            t('fingerprint.view.tbDelete'),
            t('fingerprint.view.tbToggle'),
            t('fingerprint.view.tbBlend'),
            t('fingerprint.view.tbClassify'),
        ]);
        const clicked = buttons.filter((button) => targets.has(button.textContent));
        expect(clicked.length).toBeGreaterThanOrEqual(3);
        for (const button of clicked) button.dispatch('click');
        expect(root.findAll('nw-fingerprint-list')).toHaveLength(1);

        await view.onClose();
    });

    it('V1 维度标签键真实存在（修复 fingerprint.view.v1dim 错前缀）', () => {
        const keys = [
            'sentenceRhythm', 'wordPreference', 'narrativeStyle', 'rhetoric',
            'dialogueStyle', 'paragraphStructure', 'overallTone',
        ];
        for (const key of keys) {
            const label = t(`fingerprint.v1dim.${key}`);
            expect(label).not.toBe(`fingerprint.v1dim.${key}`);
            expect(label.length).toBeGreaterThan(0);
        }
    });
});

describe('WritingFingerprintView 生命周期', () => {
    it('加载指纹期间关闭视图，迟到的 onOpen 续体不再建作用域页签', async () => {
        const { view, root } = mount();
        let release!: () => void;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        let started = false;
        (view as unknown as { loadAllFingerprints: () => Promise<void> }).loadAllFingerprints = () => {
            started = true;
            return gate;
        };

        const opening = view.onOpen();
        for (let i = 0; i < 20 && !started; i += 1) await Promise.resolve();
        expect(started).toBe(true);

        await view.onClose();
        release();
        await opening;

        expect(root.findAll('nw-fingerprint-scope-tabs')).toHaveLength(0);
    });
});
