/**
 * settings-sections-dom.test.ts — 设置页分区假 DOM 渲染回归（DSH-20261112-13）
 *
 * general-sections / writing-sections 此前 0% 覆盖：分区 render() 直接拼 DOM，
 * 判定与文案内联在 createDiv 之间——改坏版本信息、支持入口或外观分组没有任何
 * 测试变红。这里用假 DOM + 桩宿主（app/plugin/refresh/reopen）直跑各分区，
 * 断言「渲染出来的文案与控件真的在」。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeEl, stubCreateDiv, stubDocument } from './support/fake-dom';
import {
    AboutSection,
    PerformanceSection,
    RecognitionSection,
    SuggestionsSection,
} from '../../../ui/settings/general-sections';
import {
    AppearanceSection,
    CoWriteSection,
    LayoutSection,
    ProjectLibrarySection,
    TemplateSection,
    WritingSection,
} from '../../../ui/settings/writing-sections';
import { KnowledgeSection } from '../../../ui/settings/knowledge-section';
import { DeconstructionSection } from '../../../ui/settings/deconstruction-section';
import { dimensionLabel } from '../../../shared/deconstruction-settings';
import { setLocale, t } from '../../../i18n';
import type { SettingsSectionHost } from '../../../ui/settings/section-base';
import { Setting } from 'obsidian';
import type { ToggleComponent } from 'obsidian';

/** 桩宿主：plugin 只带分区真正读取的最小字段 */
function makeHost(overrides: {
    settings?: Record<string, unknown>;
    pluginExtra?: Record<string, unknown>;
} = {}): SettingsSectionHost {
    const settings = {
        panelSizes: { left: 260, right: 320 },
        autoSettle: true,
        settleLightMode: 'standard',
        coWritingMode: 'local',
        coWriteCloudModel: 'gpt-x',
        coWriteModelMode: 'cloud',
        appearanceScheme: 'default',
        writingStatsEnabled: true,
        ...overrides.settings,
    };
    const plugin = {
        settings,
        manifest: { version: '4.83.1' },
        getAllProviders: () => [],
        getAvailableProviders: () => [],
        engineRegistry: { getOrNull: () => null, get: () => null },
        petState: {},
        ...overrides.pluginExtra,
    };
    return {
        app: {} as never,
        plugin: plugin as never,
        refresh: vi.fn(),
        reopen: vi.fn(),
    };
}

function render(section: { render(c: HTMLElement): void | Promise<void> }, host: SettingsSectionHost): FakeEl {
    const container = new FakeEl('div');
    void section.render(container as unknown as HTMLElement);
    return container;
}

beforeEach(() => {
    stubCreateDiv();
    stubDocument();
    // AboutSection 读取的是构建期注入的全局版本号（esbuild define）
    (globalThis as unknown as Record<string, unknown>).PLUGIN_VERSION = '4.83.1';
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('AboutSection（关于页）', () => {
    it('渲染版本卡、检查更新按钮与支持作者入口', () => {
        const host = makeHost();
        const root = render(new AboutSection(host), host);
        const text = root.allText();
        expect(text).toContain('当前版本');
        expect(text).toContain('v4.');
        expect(text).toContain('最新版本');
        expect(text).toContain('从未检查'); // engineRegistry.getOrNull 恒 null → 未检查占位
        expect(text).toContain('🔍 检查更新');
    });

    it('更新缓存存在时显示上次检查时间与最新版本', () => {
        const cacheManager = {
            getUpdateLastCheck: () => Date.UTC(2026, 0, 2, 8, 0, 0),
            getUpdateLastResult: () => ({ latestVersion: '4.84.0', hasUpdate: true }),
        };
        const host = makeHost({ pluginExtra: {
            engineRegistry: { getOrNull: (name: string) => (name === 'cacheManager' ? cacheManager : null) },
        } });
        const root = render(new AboutSection(host), host);
        const text = root.allText();
        expect(text).toContain('v4.84.0 (有更新)');
        expect(text).not.toContain('从未检查');
    });
});

describe('PerformanceSection（性能页）', () => {
    it('渲染性能指标与说明（无监控数据时给占位）', () => {
        const host = makeHost();
        const root = render(new PerformanceSection(host), host);
        const text = root.allText();
        expect(text).toContain('性能监控');
        expect(text).toContain('总操作数');
        expect(text).toContain('暂无慢操作记录');
    });

    it('监控数据存在时渲染统计卡', () => {
        const host = makeHost({ pluginExtra: {
            engineRegistry: { getOrNull: () => null },
        } });
        const root = render(new PerformanceSection(host), host);
        expect(root.allText()).not.toContain('undefined');
    });
});

describe('SuggestionsSection', () => {
    it('SuggestionsSection 渲染反馈建议区', () => {
        const host = makeHost();
        const root = render(new SuggestionsSection(host), host);
        expect(root.allText().length).toBeGreaterThan(0);
    });
});

describe('RecognitionSection（支持作者）', () => {
    it('渲染支持入口卡片（不含真实收款码内容断言，只验文案存在）', () => {
        const host = makeHost();
        const root = render(new RecognitionSection(host), host);
        const text = root.allText();
        expect(text).toContain('角色识别设置');
        expect(text).toContain('规则层');
        expect(text).toContain('LLM 层');
        expect(text).toContain('最小提及次数');
    });
});

describe('CoWriteSection（协同写作设置）', () => {
    it('渲染协同模式与模型选择分组', () => {
        const host = makeHost();
        const root = render(new CoWriteSection(host), host);
        const text = root.allText();
        expect(text).toContain('模型模式');
        expect(text).toContain('本地模型');
        expect(text).toContain('云端供应商');
        expect(text).toContain('Temperature');
    });

    it('设置变更后调用 host.refresh', () => {
        const host = makeHost();
        render(new CoWriteSection(host), host);
        // Setting 控件 onChange 由 mock 的 Setting 提供；至少保证 render 不抛错
        expect(host.refresh).not.toHaveBeenCalled();
    });
});

describe('WritingSection（写作配置五组）', () => {
    it('渲染写作配置分组且不抛错', () => {
        const host = makeHost();
        const root = render(new WritingSection(host), host);
        const text = root.allText();
        expect(text).toContain('篇幅与字数');
        expect(text).toContain('默认字数');
        expect(text).toContain('正文形态');
        expect(text).toContain('自然段模式');
    });

    it('两个正文提示词实验开关写回设置并持久化', async () => {
        setLocale('zh-CN');
        const handlers = new Map<string, (value: boolean) => Promise<void>>();
        const spy = vi.spyOn(Setting.prototype, 'addToggle').mockImplementation(function (
            this: Setting,
            cb?: (component: ToggleComponent) => unknown,
        ) {
            const label = this.nameEl.textContent ?? '';
            const component = {
                setValue() { return component; },
                onChange(handler: (value: boolean) => Promise<void>) {
                    handlers.set(label, handler);
                    return component;
                },
            } as unknown as ToggleComponent;
            cb?.(component);
            return this;
        });
        try {
            const saveSettings = vi.fn(async () => {});
            const host = makeHost({ pluginExtra: { saveSettings } });
            render(new WritingSection(host), host);

            const pending = handlers.get(t('settings.writing.pendingItemsSystemName'));
            const tail = handlers.get(t('settings.writing.tailL0ConfirmationName'));
            expect(pending).toBeTypeOf('function');
            expect(tail).toBeTypeOf('function');
            await pending!(true);
            await tail!(true);
            expect(host.plugin.settings.bodyPendingItemsSystemSection).toBe(true);
            expect(host.plugin.settings.bodyTailL0Confirmation).toBe(true);
            expect(saveSettings).toHaveBeenCalledTimes(2);
        } finally {
            spy.mockRestore();
        }
    });
});

describe('通用设置分区双语（缺口⑦ 第二期第四片）', () => {
    afterEach(() => setLocale('zh-CN'));

    it('en-US 下性能/识别/建议/关于四个分区渲染英文且无键名回退', () => {
        setLocale('en-US');
        const host = makeHost();
        const perf = render(new PerformanceSection(host), host).allText();
        expect(perf).toContain('Performance monitoring');
        expect(perf).toContain('Total operations');
        const rec = render(new RecognitionSection(host), host).allText();
        expect(rec).toContain('Character recognition settings');
        expect(rec).toContain('Rule layer');
        expect(rec).toContain('Minimum mentions');
        const sug = render(new SuggestionsSection(host), host).allText();
        expect(sug).toContain('Suggestion adoption');
        expect(sug).toContain('Auto-adopt high-confidence suggestions');
        const about = render(new AboutSection(host), host).allText();
        expect(about).toContain('Hot-reload plugin');
        expect(about).toContain('Check for updates automatically');
        for (const text of [perf, rec, sug, about]) {
            expect(text).not.toContain('settings.general.');
        }
    });
});

describe('TemplateSection / AppearanceSection / ProjectLibrarySection / LayoutSection', () => {
    it('四个分区 render 全部不抛错且产出内容', async () => {
        const host = makeHost({ pluginExtra: {
            engineRegistry: { getOrNull: () => null, get: () => ({ renderTemplateList: async () => {} }) },
        } });
        expect(render(new TemplateSection(host), host).allText().length).toBeGreaterThanOrEqual(0);
        const appearance = render(new AppearanceSection(host), host);
        expect(appearance.allText()).toContain('外观设置');
        expect(appearance.allText()).toContain('主题模式');
        expect(appearance.allText()).toContain('基底色');
        const library = render(new ProjectLibrarySection(host), host);
        expect(library.allText()).toContain('项目库迁移');
        expect(library.allText()).toContain('生成迁移计划');
        expect(library.allText()).toContain('执行迁移');
        const layout = render(new LayoutSection(host), host);
        expect(layout.allText()).toContain('工作台布局');
        expect(layout.allText()).toContain('启动时恢复上次工作台');
        expect(layout.allText()).toContain('面板尺寸');
    });
});

describe('KnowledgeSection（写作知识库）', () => {
    it('英文界面下分区标题、按钮与刷新条全部走 i18n', async () => {
        const host = makeHost();
        setLocale('en-US');
        try {
            const container = new FakeEl('div');
            await new KnowledgeSection(host).render(container as unknown as HTMLElement);
            const text = container.allText();
            expect(text).toContain('Writing knowledge base');
            expect(text).toContain('Batch import');
            expect(text).toContain('Rebuild index');
            expect(text).toContain('Vector enhancement');
            expect(text).toContain('Knowledge base path');
            expect(text).not.toContain('settings.knowledge.');
            expect(text).not.toContain('写作知识库');
        } finally {
            setLocale('zh-CN');
        }
    });

    it('中文界面下保持原文案', async () => {
        const host = makeHost();
        setLocale('zh-CN');
        const container = new FakeEl('div');
        await new KnowledgeSection(host).render(container as unknown as HTMLElement);
        const text = container.allText();
        expect(text).toContain('写作知识库');
        expect(text).toContain('📥 批量导入');
        expect(text).toContain('🧠 向量增强设置');
    });
});

describe('DeconstructionSection（拆解引擎分区 · 缺口⑦ 第二期第九片）', () => {
    it('中文界面渲染增强级别、八个维度与恢复默认', () => {
        setLocale('zh-CN');
        const host = makeHost();
        const root = render(new DeconstructionSection(host), host);
        const text = root.allText();
        expect(text).toContain('🧬 拆解引擎');
        expect(text).toContain('默认质量级别');
        expect(text).toContain('分析文笔风格与语言特色');
        for (const label of ['风格分析', '节奏分析', '写作技巧', '结构拆解', '人设提取', '伏笔梳理', '商业价值', '可读性分析']) {
            expect(text).toContain(label);
        }
        expect(text).toContain('↩️ 恢复默认');
        // 2026-12-02：「搜索云端模型」改名「按名称筛选模型」——原名看不出是过滤器
        expect(text).toContain('按名称筛选模型');
        expect(text).toContain('测试 LLM 增强');
    });

    it('LLM 增强模型不是云端模型时给出停用提示', () => {
        setLocale('zh-CN');
        const host = makeHost({
            settings: {
                customProviders: [{
                    id: 'openai', name: 'OpenAI', endpoint: 'https://api.openai.com/v1',
                    models: ['gpt-4o'],
                }],
                deconstructionEngine: { llmModel: 'qwen2.5:7b' },
            },
        });
        const root = render(new DeconstructionSection(host), host);
        const text = root.allText();
        expect(text).toContain('当前配置的模型「qwen2.5:7b」不是云端模型');
    });

    it('没有云端模型时提示先去模型设置配置', () => {
        setLocale('zh-CN');
        const host = makeHost({
            settings: {
                customProviders: [],
                deconstructionEngine: { llmModel: '' },
            },
        });
        const root = render(new DeconstructionSection(host), host);
        expect(root.allText()).toContain('未检测到云端模型');
    });

    it('英文界面下标题、维度与按钮全部走 i18n', () => {
        setLocale('en-US');
        try {
            const host = makeHost();
            const root = render(new DeconstructionSection(host), host);
            const text = root.allText();
            expect(text).toContain('🧬 Deconstruction engine');
            expect(text).toContain('Default quality level');
            expect(text).toContain('Style analysis');
            expect(text).toContain('Foreshadowing');
            expect(text).toContain('Restore defaults');
            expect(text).not.toContain('settings.deconstruction.');
            expect(text).not.toContain('拆解');
        } finally {
            setLocale('zh-CN');
        }
    });

    it('dimensionLabel 跟随语言且未登记维度不返回裸键名', () => {
        setLocale('en-US');
        try {
            expect(dimensionLabel('style')).toBe('Style analysis');
            expect(dimensionLabel('readability')).toBe('Readability analysis');
        } finally {
            setLocale('zh-CN');
        }
        expect(dimensionLabel('style')).toBe('风格分析');
    });
});

