/**
 * settings-sections-smoke.test.ts — 此前没有渲染回归的 6 个设置页签
 *
 * 设置页 20 个页签里，Setup / Foreshadow / Fingerprint / Agent / MCP / Mode
 * 只有实现没有冒烟测试；这里用最小桩宿主跑一遍 render()，保证
 * 「打开设置页不炸、关键文案在」。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeEl, stubCreateDiv, stubDocument } from './support/fake-dom';
import type { SettingsSectionHost } from '../../../ui/settings/section-base';
import { SetupSection } from '../../../ui/settings/setup-section';
import { ForeshadowSection } from '../../../ui/settings/foreshadow-section';
import { FingerprintSection } from '../../../ui/settings/fingerprint-section';
import { AgentBackendSection } from '../../../ui/settings/agent-section';
import { McpSection } from '../../../ui/settings/mcp-section';
import { ModeSection } from '../../../ui/settings/mode-section';
import { RulesSection } from '../../../ui/settings/general-sections';
import { setLocale } from '../../../i18n';

vi.mock('@/services/rules-service', () => ({
    RulesService: {
        getInstance: () => ({
            checkRulesVersion: async () => ({ sourcePath: 'vault/rules.md', version: '3.6.0' }),
            isRulesFilePresent: async () => false,
            getWritingRules: async () => '',
            invalidateCache: () => undefined,
        }),
    },
}));

vi.mock('@/engine/style-fingerprint-library', () => ({
    StyleFingerprintLibrary: {
        get: () => ({
            loadTemplate: async () => [],
            loadGlobal: async () => [],
            loadProject: async () => [],
            setProject: () => undefined,
        }),
    },
}));

function makeHost(settings: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): SettingsSectionHost {
    const plugin = {
        settings,
        manifest: { version: '4.97.5' },
        _foreshadowConfigManager: { getAllTypes: () => [] },
        runSetupReadiness: async () => ({
            usable: true,
            counts: { ok: 3, warn: 0, missing: 0 },
            items: [{ status: 'ok', label: 'API', detail: 'ready' }],
        }),
        getActiveProject: () => null,
        ...extra,
    };
    return {
        app: {} as never,
        plugin: plugin as never,
        refresh: vi.fn(),
        reopen: vi.fn(),
    };
}

async function render(
    section: { render(c: HTMLElement): void | Promise<void> },
    host: SettingsSectionHost,
): Promise<FakeEl> {
    const root = new FakeEl('div');
    await section.render(root as unknown as HTMLElement);
    return root as unknown as FakeEl;
}

beforeEach(() => {
    setLocale('zh-CN');
    stubCreateDiv();
    stubDocument();
});

afterEach(() => {
    setLocale('zh-CN');
    vi.unstubAllGlobals();
});

describe('设置页签冒烟（此前无渲染回归）', () => {
    it('SetupSection：自检清单与自动模板开关', async () => {
        const host = makeHost();
        const root = await render(new SetupSection(host), host);
        expect(root.allText()).toContain('首启');
        expect(root.allText()).toContain('自检');
    });

    it('ForeshadowSection：未揭示上限与类型配置空态', async () => {
        const host = makeHost({ maxUnrevealedForeshadow: 20 });
        const root = await render(new ForeshadowSection(host), host);
        expect(root.allText()).toContain('伏笔');
        expect(root.allText()).toContain('最大未揭示');
    });

    it('FingerprintSection：统计词表 + 三级指纹空态', async () => {
        const host = makeHost({ extraAiHighFreqWords: [], styleKeywordOverrides: {} });
        const root = await render(new FingerprintSection(host), host);
        expect(root.allText()).toContain('指纹');
        expect(root.allText()).toContain('AI 高频词');
    });

    it('AgentBackendSection：写入审批下拉', async () => {
        const host = makeHost({ agentWriteApproval: 'ask' });
        const root = await render(new AgentBackendSection(host), host);
        expect(root.allText()).toContain('Agent');
        expect(root.allText()).toContain('写入确认');
    });

    it('McpSection：空列表提示与管理入口', async () => {
        const host = makeHost({ mcpServers: [] });
        const root = await render(new McpSection(host), host);
        expect(root.allText()).toContain('MCP');
        expect(root.allText().length).toBeGreaterThan(10);
    });

    it('ModeSection：三类模式路径与规格', async () => {
        const host = makeHost();
        const root = await render(new ModeSection(host), host);
        const text = root.allText();
        expect(text).toContain('长篇');
        expect(text).toContain('短篇');
        expect(text).toContain('剧本');
    });

    it('RulesSection：规则来源/版本状态与实验分组', async () => {
        const host = makeHost({ experimentGroup: '' });
        const root = await render(new RulesSection(host), host);
        expect(root.allText()).toContain('规则');
        expect(root.allText()).toContain('3.6.0');
    });
});
