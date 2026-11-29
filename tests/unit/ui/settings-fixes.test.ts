/**
 * settings-fixes.test.ts — 设置模块审计修复的回归
 *
 * 覆盖三处真实缺陷：
 * 1. 角色识别顶部层开关与分组 enabled 必须同步（否则开了 LLM 也不运行）；
 * 2. 取消全部模型时不得清空 availableModels / 改写默认模型；
 * 3. 日期展示跟随界面语言，不再固定 zh-CN。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n';
import { RecognitionSection } from '@/ui/settings/general-sections';
import { ApiSection } from '@/ui/settings/api-section';
import { formatDateTime } from '@/ui/fingerprint-utils';
import type { SettingsSectionHost } from '@/ui/settings/section-base';

type LayerSync = {
    syncRecognitionLayer(layer: 'rule' | 'vector' | 'llm', enabled: boolean): void;
    restoreRecognitionParams(layer: 'vector' | 'llm'): void;
};
type ModelSync = { syncAvailableModels(providerId: string): void };

function makeHost(settings: Record<string, unknown>, extra: Record<string, unknown> = {}): SettingsSectionHost {
    const plugin = {
        settings,
        engineRegistry: { getOrNull: () => null, get: () => null },
        ...extra,
    };
    return {
        app: {} as never,
        plugin: plugin as never,
        refresh: vi.fn(),
        reopen: vi.fn(),
    };
}

describe('角色识别层开关同步', () => {
    it('开启/关闭 LLM 层同时更新 characterRecognitionLayers 与 llmLayer.enabled', () => {
        const settings: Record<string, unknown> = {
            characterRecognitionLayers: ['rule'],
            llmLayer: { enabled: false, verifyBatchSize: 20, titleBatchSize: 8, minConfidence: 0.3 },
        };
        const section = new RecognitionSection(makeHost(settings)) as unknown as LayerSync;

        section.syncRecognitionLayer('llm', true);
        expect(settings.characterRecognitionLayers).toContain('llm');
        expect((settings.llmLayer as { enabled: boolean }).enabled).toBe(true);

        section.syncRecognitionLayer('llm', false);
        expect(settings.characterRecognitionLayers).not.toContain('llm');
        expect((settings.llmLayer as { enabled: boolean }).enabled).toBe(false);
    });

    it('开启/关闭向量层同时更新 layers 与 vectorLayer.enabled', () => {
        const settings: Record<string, unknown> = {
            characterRecognitionLayers: ['rule'],
            vectorLayer: { enabled: true, semanticFilterThreshold: 0.5, mergeSimilarityThreshold: 0.85 },
        };
        const section = new RecognitionSection(makeHost(settings)) as unknown as LayerSync;

        section.syncRecognitionLayer('vector', true);
        expect(settings.characterRecognitionLayers).toContain('vector');
        expect((settings.vectorLayer as { enabled: boolean }).enabled).toBe(true);

        section.syncRecognitionLayer('vector', false);
        expect(settings.characterRecognitionLayers).not.toContain('vector');
        expect((settings.vectorLayer as { enabled: boolean }).enabled).toBe(false);
    });

    it('恢复默认参数只重置阈值/批大小，不改变层开关', () => {
        const settings: Record<string, unknown> = {
            characterRecognitionLayers: ['rule'],
            vectorLayer: { enabled: false, semanticFilterThreshold: 0.9, mergeSimilarityThreshold: 0.95 },
            llmLayer: { enabled: true, verifyBatchSize: 5, titleBatchSize: 2, minConfidence: 0.9 },
        };
        const section = new RecognitionSection(makeHost(settings)) as unknown as LayerSync;

        section.restoreRecognitionParams('vector');
        expect(settings.vectorLayer).toMatchObject({
            enabled: false,
            semanticFilterThreshold: 0.5,
            mergeSimilarityThreshold: 0.85,
        });

        section.restoreRecognitionParams('llm');
        expect(settings.llmLayer).toMatchObject({
            enabled: true,
            verifyBatchSize: 20,
            titleBatchSize: 8,
            minConfidence: 0.3,
        });
    });
});

describe('availableModels 同步', () => {
    it('全部模型被取消勾选时保留旧可用列表与默认模型', () => {
        const settings: Record<string, unknown> = {
            customProviders: [{ id: 'p', models: ['a', 'b'], disabledModels: ['a', 'b'] }],
            availableModels: ['old-model'],
            defaultModel: 'old-model',
            flashModel: 'old-model',
            proModel: 'old-model',
        };
        const section = new ApiSection(makeHost(settings, {
            getCurrentProviderId: () => 'p',
        })) as unknown as ModelSync;

        section.syncAvailableModels('p');

        expect(settings.availableModels).toEqual(['old-model']);
        expect(settings.defaultModel).toBe('old-model');
    });

    it('存在启用模型时用启用列表并修正失效默认模型', () => {
        const settings: Record<string, unknown> = {
            customProviders: [{ id: 'p', models: ['a', 'b'], disabledModels: ['a'] }],
            availableModels: ['old-model'],
            defaultModel: 'old-model',
            flashModel: 'old-model',
            proModel: 'old-model',
        };
        const section = new ApiSection(makeHost(settings, {
            getCurrentProviderId: () => 'p',
        })) as unknown as ModelSync;

        section.syncAvailableModels('p');

        expect(settings.availableModels).toEqual(['b']);
        expect(settings.defaultModel).toBe('b');
        expect(settings.flashModel).toBe('b');
        expect(settings.proModel).toBe('b');
    });
});

describe('日期展示跟随界面语言', () => {
    const ts = Date.UTC(2026, 0, 2, 3, 4, 5);

    beforeEach(() => { setLocale('zh-CN'); });
    afterEach(() => { setLocale('zh-CN'); });

    it('en-US 下不再固定使用 zh-CN 格式', () => {
        setLocale('en-US');
        expect(formatDateTime(ts)).toBe(new Date(ts).toLocaleString('en-US'));
    });

    it('zh-CN 下保持中文格式', () => {
        expect(formatDateTime(ts)).toBe(new Date(ts).toLocaleString('zh-CN'));
    });
});
