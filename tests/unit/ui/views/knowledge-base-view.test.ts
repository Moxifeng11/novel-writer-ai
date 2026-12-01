/**
 * knowledge-base-view.test.ts — 知识库视图外壳与页签契约
 *
 * 3278 行的视图此前 0.13% 覆盖：这里用假 DOM + 空知识库桩驱动 onOpen，
 * 锁住四条主路径：外壳渲染、四个主页签可切换、书籍页签渠道导航、
 * 页签构建器与 i18n 键（中英各一份）。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { FakeEl, stubDocument } from '../support/fake-dom';

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

import {
    KnowledgeBaseView,
    mainTabs,
    bookDetailTabs,
    bookDimensionLabels,
} from '@/ui/views/knowledge-base-view';
import { setLocale } from '@/i18n';

function pluginStub() {
    return {
        settings: {
            apiEndpoint: '', defaultModel: 'mock', flashModel: 'mock', proModel: 'mock',
            customProviderName: '', availableModels: ['mock'],
            vectorProviderType: 'none', fingerprintInjectionBudget: 2000,
        },
        knowledgeBaseManager: null,
        deconstructionScheduler: null,
        knowledgeVectorStore: null,
        getActiveProject: () => null,
        getCurrentProviderId: () => null,
        getAllProviders: () => [],
        switchProviderByEndpoint: () => false,
        updateModelLimitsFromModel: () => undefined,
        saveSettings: async () => undefined,
        updateStatusBarText: () => undefined,
        refreshFullWriterContextPanel: () => undefined,
        openPluginSettings: () => true,
        openFullWriterView: () => undefined,
        openCoWritingFromActiveContext: () => undefined,
        executeCommand: () => true,
        engineRegistry: { get: () => { throw new Error('no engine'); } },
    };
}

function mount(): { view: KnowledgeBaseView; root: FakeEl } {
    const view = new KnowledgeBaseView({} as never, pluginStub() as never);
    const root = new FakeEl('div');
    (view as unknown as { containerEl: HTMLElement }).containerEl = root as unknown as HTMLElement;
    return { view, root };
}

beforeEach(() => {
    stubDocument();
});

afterEach(() => {
    setLocale('zh-CN');
});

describe('KnowledgeBaseView 外壳', () => {
    it('无知识库时渲染左右栏与空态，不抛错', async () => {
        const { view, root } = mount();
        await view.onOpen();

        expect(root.allText()).toContain('知识库');
        expect(root.findAll('nw-kb-main-layout')).toHaveLength(1);
        expect(root.findAll('nw-kb-left-sidebar')).toHaveLength(1);
        expect(root.findAll('nw-kb-right-panel')).toHaveLength(1);
        expect(root.findAll('nw-kb-nav-item')).toHaveLength(5);
        // 空知识库：书籍页签 + 渠道筛选仍在（空态由列表区承担）
        expect(root.findAll('nw-kb-channel-tab')).toHaveLength(4);

        await view.onClose();
    });

    it('五个主页签都可切换，最终回到书籍页签', async () => {
        const { view, root } = mount();
        await view.onOpen();

        const nav = root.findAll('nw-kb-nav-item');
        expect(nav.map((item) => item.allText())).toEqual(
            expect.arrayContaining([expect.stringContaining('参考书籍')]),
        );
        for (const item of nav) {
            item.dispatch('click');
            expect(root.findAll('nw-kb-right-content')).toHaveLength(1);
        }
        nav[0].dispatch('click');
        expect(root.findAll('nw-kb-channel-tab')).toHaveLength(4);

        await view.onClose();
    });

    it('页签切换会重绘侧栏，不累积旧的模型切换器节点', async () => {
        const { view, root } = mount();
        await view.onOpen();
        const before = root.findAll('nw-kb-nav-row').length;
        for (const item of root.findAll('nw-kb-nav-item')) item.dispatch('click');
        expect(root.findAll('nw-kb-nav-row').length).toBe(before);

        await view.onClose();
    });
});

describe('知识库页签构建器（i18n）', () => {
    it('主页签固定五项且键稳定', () => {
        expect(mainTabs().map((tab) => tab.key)).toEqual(['books', 'config', 'tasks', 'stats', 'corpus']);
        expect(mainTabs().every((tab) => tab.icon.length > 0 && tab.label.length > 0)).toBe(true);
    });

    it('书籍详情页签覆盖十个维度', () => {
        expect(Object.keys(bookDetailTabs())).toEqual([
            'overview', 'style', 'rhythm', 'technique', 'structure',
            'character', 'foreshadow', 'commercial', 'readability', 'tags',
        ]);
    });

    it('拆解维度标签与拆解引擎维度一一对应', () => {
        expect(Object.keys(bookDimensionLabels())).toEqual([
            'style', 'rhythm', 'technique', 'structure',
            'character', 'foreshadow', 'commercial', 'readability',
        ]);
    });

    it('语料库构建前先对齐向量库：懒加载未就绪时也能拿到样本', async () => {
        const order: string[] = [];
        const { view } = mount();
        const plugin = (view as unknown as { plugin: Record<string, unknown> }).plugin;
        plugin.knowledgeVectorStore = {
            reloadIfChanged: vi.fn(async () => { order.push('reload'); return true; }),
            getAllSamples: vi.fn(() => { order.push('samples'); return []; }),
        };

        // 走真实构建入口：先 reloadIfChanged 再读内存快照，否则本次会话没检索过就会空手而归
        await (view as unknown as { buildCorpusFromVectors: (b: unknown) => Promise<void> })
            .buildCorpusFromVectors({ disabled: false });

        expect(order).toEqual(['reload', 'samples']);
    });

    it('英文资源下页签可正确解析', () => {
        setLocale('en-US');
        const labels = bookDetailTabs();
        expect(labels.overview.length).toBeGreaterThan(0);
        expect(labels.overview).not.toBe('knowledgebase.dim.overview');
        expect(mainTabs().map((tab) => tab.key)).toEqual(['books', 'config', 'tasks', 'stats', 'corpus']);
    });
});
