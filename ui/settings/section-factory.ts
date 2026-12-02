/**
 * section-factory.ts — 设置分区唯一装配表
 *
 * 背景：`ui/settings-tab.ts` 与 `ui/mini-settings-modal.ts` 曾各自实现同一批
 * API/协同/写作/外观设置；字段校验与保存语义在两边漂移。这里把「tab → 分区类」
 * 的映射收敛成一份，两个宿主只负责外壳（设置页/弹窗）。
 */
import { t } from '@/i18n';
import { SettingsSection, type SettingsSectionHost } from './section-base';
import { ApiSection } from './api-section';
import { SetupSection } from './setup-section';
import { KnowledgeSection } from './knowledge-section';
import { FingerprintSection } from './fingerprint-section';
import { DeconstructionSection } from './deconstruction-section';
import { ForeshadowSection } from './foreshadow-section';
import {
    CoWriteSection,
    WritingSection,
    TemplateSection,
    AppearanceSection,
    ProjectLibrarySection,
    LayoutSection,
} from './writing-sections';
import {
    PerformanceSection,
    RulesSection,
    AboutSection,
    RecognitionSection,
    SuggestionsSection,
} from './general-sections';
import { AgentBackendSection } from './agent-section';
import { McpSection } from './mcp-section';
import { ModeSection } from './mode-section';

/** 一个设置页签的装配描述 */
export interface SettingsTabDefinition {
    id: string;
    label: string;
    /** primary = 常用；advanced = 高级（默认折叠） */
    group: 'primary' | 'advanced';
    create: (host: SettingsSectionHost) => SettingsSection;
}

/**
 * 设置的一级分组（v4.96）：20 个 tab 收敛为 6 个功能域。
 *
 * 为什么：平铺 tab 扫视成本高，且顺序无语义分组
 * （「Agent 后端」在最末、「模板管理」夹在建议设置与指纹库之间）。
 * 一级只留 6 个功能域，二级才是具体 tab。
 */
/**
 * 一级分组建构器。
 *
 * `label` 写成 getter：设置页在语言切换后会整页重开，getter 保证每次读取
 * 都取到当前语言的文案；若在这里直接算成字符串，切换语言后分组名不会变。
 */
function group(id: string, labelKey: string, tabs: readonly string[]): { id: string; label: string; tabs: readonly string[] } {
    return {
        id,
        get label(): string { return t(labelKey); },
        tabs,
    };
}

/** 一级分组 → 二级 tab 归属（6 个功能域，2026-12-02 精简为 17 个页签） */
export const SETTINGS_GROUPS: ReadonlyArray<{ id: string; label: string; tabs: readonly string[] }> = [
    group('connect', 'settings.group.connect', ['setup', 'api', 'agent', 'mcp']),
    group('writing', 'settings.group.writing', ['cowrite', 'writing', 'modes', 'suggestions']),
    // 2026-12-02 精简：recognition 并入 rules（都属「识别/判定口径」）
    group('rules', 'settings.group.rules', ['rules', 'foreshadow']),
    group('knowledge', 'settings.group.knowledge', ['knowledge', 'deconstruction', 'template', 'fingerprint']),
    // 2026-12-02 精简：layout 并入 appearance（都属界面观感）
    group('ui', 'settings.group.ui', ['appearance']),
    // 2026-12-02 精简：projects 并入 performance（都属运维诊断）
    group('ops', 'settings.group.ops', ['performance', 'about']),
];

/** 页签构造器：`label` 同样是 getter，理由见 `group()` */
function tab(
    id: string,
    labelKey: string,
    group: 'primary' | 'advanced',
    create: (host: SettingsSectionHost) => SettingsSection,
): SettingsTabDefinition {
    return {
        id,
        get label(): string { return t(labelKey); },
        group,
        create,
    };
}

/**
 * 组合分区：把一个页签渲染成「主分区 + 追加分区」。
 *
 * 2026-12-02 页签精简用：`layout`/`recognition`/`projects` 三个低频页签并入同组首页签，
 * 但直接在被并入的 Section 里 `new OtherSection()` 会造成模块循环导入
 * （writing-sections ↔ general-sections 互相依赖）。在装配表这一层组合最干净。
 */
class CombinedSection extends SettingsSection {
    private readonly sections: SettingsSection[];

    /**
     * @param host - 分区宿主
     * @param sections - 依次渲染的分区
     */
    constructor(host: SettingsSectionHost, sections: SettingsSection[]) {
        super(host);
        this.sections = sections;
        this.anyAsync = sections.some(section => section.asyncLoad);
        // 基类把 asyncLoad 声明为 readonly 属性：在构造期赋值才能让宿主读到。
        (this as unknown as { asyncLoad: boolean }).asyncLoad = this.anyAsync;
    }

    /** 任一子分区是异步的，整体就按异步处理（宿主据此加「刷新」条）。 */
    private readonly anyAsync: boolean;

    /**
     * 依次渲染全部分区。
     *
     * @param container - 容器元素
     */
    async render(container: HTMLElement): Promise<void> {
        for (const section of this.sections) {
            await section.render(container);
        }
    }
}

/**
 * 把主分区与若干追加分区组合成一个分区。
 *
 * @param primary - 主分区构造器
 * @param extras - 追加分区构造器（顺序即渲染顺序）
 * @returns 组合后的分区构造器
 */
function combine(
    primary: (host: SettingsSectionHost) => SettingsSection,
    ...extras: Array<(host: SettingsSectionHost) => SettingsSection>
): (host: SettingsSectionHost) => SettingsSection {
    return (host) => new CombinedSection(host, [primary(host), ...extras.map(make => make(host))]);
}

/** 唯一设置页签表（顺序即界面顺序；2026-12-02 精简：recognition/layout/projects 已并入同组页签） */
export const SETTINGS_TAB_DEFINITIONS: ReadonlyArray<SettingsTabDefinition> = [
    tab('setup', 'settings.tab.setup', 'primary', host => new SetupSection(host)),
    tab('api', 'settings.tab.api', 'primary', host => new ApiSection(host)),
    tab('cowrite', 'settings.tab.cowrite', 'primary', host => new CoWriteSection(host)),
    tab('writing', 'settings.tab.writing', 'primary', host => new WritingSection(host)),
    tab('modes', 'settings.tab.modes', 'primary', host => new ModeSection(host)),
    tab('suggestions', 'settings.tab.suggestions', 'advanced', host => new SuggestionsSection(host)),
    tab('template', 'settings.tab.template', 'advanced', host => new TemplateSection(host)),
    tab('fingerprint', 'settings.tab.fingerprint', 'advanced', host => new FingerprintSection(host)),
    tab('knowledge', 'settings.tab.knowledge', 'primary', host => new KnowledgeSection(host)),
    tab('deconstruction', 'settings.tab.deconstruction', 'advanced', host => new DeconstructionSection(host)),
    tab('foreshadow', 'settings.tab.foreshadow', 'primary', host => new ForeshadowSection(host)),
    tab('rules', 'settings.tab.rules', 'primary', combine(
        host => new RulesSection(host),
        host => new RecognitionSection(host),
    )),
    tab('appearance', 'settings.tab.appearance', 'primary', combine(
        host => new AppearanceSection(host),
        host => new LayoutSection(host),
    )),
    tab('performance', 'settings.tab.performance', 'advanced', combine(
        host => new PerformanceSection(host),
        host => new ProjectLibrarySection(host),
    )),
    tab('agent', 'settings.tab.agent', 'primary', host => new AgentBackendSection(host)),
    tab('mcp', 'settings.tab.mcp', 'primary', host => new McpSection(host)),
    tab('about', 'settings.tab.about', 'primary', host => new AboutSection(host)),
];

/**
 * 已合并页签 → 目标页签（保留旧深链与搜索关键词的可达性）。
 *
 * `layout` 并入 `appearance`、`recognition` 并入 `rules`、`projects` 并入 `performance`，
 * 但这三个 id 仍可能出现在：书签、文档说明、`settingsTab` 持久化值、搜索关键词表。
 * 宿主打开未知 tab 时先查这张表跳转，避免「点了链接落到空白页」。
 */
export const LEGACY_TAB_REDIRECT: Readonly<Record<string, string>> = {
    layout: 'appearance',
    recognition: 'rules',
    projects: 'performance',
};

/**
 * 按 id 创建分区实例。
 *
 * @param id - 页签 id
 * @param host - 宿主
 * @returns 分区或 null
 */
export function createSettingsSection(id: string, host: SettingsSectionHost): SettingsSection | null {
    const definition = SETTINGS_TAB_DEFINITIONS.find(item => item.id === id);
    return definition ? definition.create(host) : null;
}
