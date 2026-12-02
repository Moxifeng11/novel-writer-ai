/**
 * model-picker.test.ts — 「渠道 → 模型」选择器纯逻辑（2026-12-02）
 *
 * 背景：控制台原来只在 local/cloud 之间二态翻转，云端固定用 coWriteCloudProvider，
 * 已接入的多渠道多模型没有选择入口（用户反馈「多模型只能用这一个」）。
 *
 * 这里锁定四条最容易回归的约束：
 * 1. 所有可用渠道都要出现（含预设渠道，不只是自定义）；
 * 2. 隐藏渠道 / 无模型渠道不进列表；
 * 3. 本地渠道排前面；
 * 4. 切到本地时必须清空云端字段，避免下次打开高亮错项。
 */
import { describe, expect, it } from 'vitest';
import {
    buildPickerChannels,
    buildPickerButtonLabel,
    buildSelectionPatch,
    resolvePickerSelection,
    type PickerProvider,
} from '@/ui/co-writing/model-picker';

const providers: PickerProvider[] = [
    { id: 'deepseek', name: 'DeepSeek 官网', models: ['deepseek-v4-flash', 'deepseek-v4-pro'], sourceType: 'cloud' },
    { id: 'volc', name: '火山方舟', models: ['doubao-pro'], sourceType: 'cloud' },
    { id: 'ollama', name: 'Ollama', models: ['qwen2.5:7b'], sourceType: 'local' },
];

describe('buildPickerChannels', () => {
    it('预设渠道与自定义渠道都出现（不是只有自定义）', () => {
        const channels = buildPickerChannels(providers);
        expect(channels.map((c) => c.id)).toEqual(['ollama', 'deepseek', 'volc']);
    });

    it('隐藏渠道不出现', () => {
        const channels = buildPickerChannels([
            ...providers,
            { id: 'hidden-one', name: '隐藏', models: ['x'], isHidden: true },
        ]);
        expect(channels.some((c) => c.id === 'hidden-one')).toBe(false);
    });

    it('没有模型的渠道不出现（选了也没法用）', () => {
        const channels = buildPickerChannels([
            ...providers,
            { id: 'empty', name: '空渠道', models: [] },
        ]);
        expect(channels.some((c) => c.id === 'empty')).toBe(false);
    });

    it('本地渠道排在云端前面', () => {
        const channels = buildPickerChannels([
            { id: 'c1', name: '云端1', models: ['m'], sourceType: 'cloud' },
            { id: 'l1', name: '本地1', models: ['m'], sourceType: 'local' },
        ]);
        expect(channels[0].id).toBe('l1');
        expect(channels[0].isLocal).toBe(true);
    });

    it('非法输入返回空列表而不是抛错', () => {
        expect(buildPickerChannels(undefined)).toEqual([]);
        expect(buildPickerChannels([])).toEqual([]);
        expect(buildPickerChannels([null as unknown as PickerProvider])).toEqual([]);
    });
});

describe('resolvePickerSelection', () => {
    it('云端模式读出渠道与模型', () => {
        expect(resolvePickerSelection({
            coWriteModelMode: 'cloud',
            coWriteCloudProvider: 'deepseek',
            coWriteCloudModel: 'deepseek-v4-pro',
        })).toEqual({ isLocal: false, providerId: 'deepseek', model: 'deepseek-v4-pro' });
    });

    it('本地模式读出本地模型，且不带云端渠道', () => {
        expect(resolvePickerSelection({
            coWriteModelMode: 'local',
            coWriteModel: 'qwen2.5:7b',
            coWriteCloudProvider: 'deepseek',
        })).toEqual({ isLocal: true, providerId: '', model: 'qwen2.5:7b' });
    });

    it('缺省模式按本地处理', () => {
        expect(resolvePickerSelection({}).isLocal).toBe(true);
    });
});

describe('buildSelectionPatch', () => {
    it('选云端渠道时写入渠道与模型', () => {
        expect(buildSelectionPatch('deepseek', 'deepseek-v4-pro', false)).toEqual({
            coWriteModelMode: 'cloud',
            coWriteCloudProvider: 'deepseek',
            coWriteCloudModel: 'deepseek-v4-pro',
        });
    });

    it('切到本地时清空云端残留（否则下次打开高亮错项）', () => {
        expect(buildSelectionPatch('ollama', 'qwen2.5:7b', true)).toEqual({
            coWriteModelMode: 'local',
            coWriteModel: 'qwen2.5:7b',
            coWriteCloudProvider: '',
            coWriteCloudModel: '',
        });
    });

    it('模型留空表示跟随渠道默认', () => {
        expect(buildSelectionPatch('deepseek', '', false).coWriteCloudModel).toBe('');
    });
});

describe('buildPickerButtonLabel', () => {
    const labels = { local: '🖥 本地', unset: '☁ 未配置', localModel: '🖥 本地模型' };

    it('云端显示渠道名 + 模型名', () => {
        expect(buildPickerButtonLabel(
            { coWriteModelMode: 'cloud', coWriteCloudProvider: 'deepseek', coWriteCloudModel: 'deepseek-v4-pro' },
            providers,
            labels,
        )).toBe('☁ DeepSeek 官网 · deepseek-v4-pro');
    });

    it('云端只选渠道未选模型时只显示渠道', () => {
        expect(buildPickerButtonLabel(
            { coWriteModelMode: 'cloud', coWriteCloudProvider: 'volc' },
            providers,
            labels,
        )).toBe('☁ 火山方舟');
    });

    it('云端未选渠道显示未配置', () => {
        expect(buildPickerButtonLabel({ coWriteModelMode: 'cloud' }, providers, labels))
            .toBe('☁ 未配置');
    });

    it('本地显示本地模型名', () => {
        expect(buildPickerButtonLabel(
            { coWriteModelMode: 'local', coWriteModel: 'qwen2.5:7b' },
            providers,
            labels,
        )).toBe('🖥 本地 · qwen2.5:7b');
    });

    it('本地未选模型时回退到「本地模型」文案', () => {
        expect(buildPickerButtonLabel({ coWriteModelMode: 'local' }, providers, labels))
            .toBe('🖥 本地 · 🖥 本地模型');
    });
});

/**
 * 2026-12-02 修：初版把弹层根类写成 `nw-model-picker`，与既有的「模型快切浮层」
 * （同样叫 `.nw-model-picker`，`position: fixed`）撞车，导致弹窗高度塌缩到 100px、
 * 内容被裁。这里钉住三点：类名隔离、按内容撑开、长列表可滚动。
 */
describe('弹层样式契约', () => {
    const css = (() => {
        const fs = require('node:fs') as typeof import('node:fs');
        const path = require('node:path') as typeof import('node:path');
        const root = path.resolve(__dirname, '../../..');
        return fs.readFileSync(path.join(root, 'styles.css'), 'utf8').replace(/\r\n/g, '\n');
    })();

    it('根类名用隔离前缀（避开既有同名快切浮层）', () => {
        // 既有 `.nw-model-picker` 是 position:fixed 的模型快切浮层；
        // 我们的弹层必须用独立前缀，否则高度会被那套 fixed 规则吃掉。
        expect(css).toContain('.nw-cw-picker {');
        expect(css).toContain('.modal.nw-scope.nw-cw-picker-modal');
        expect(css).not.toContain('.nw-cw-picker-modal .nw-model-picker');
    });

    it('弹窗按内容撑开，不再固定 height（旧值 100px 会裁内容）', () => {
        const block = css.match(/\.modal\.nw-scope\.nw-cw-picker-modal\s*\{[^}]*\}/)?.[0] || '';
        expect(block).toContain('height: auto');
        expect(block).not.toMatch(/height:\s*\d+px/);
    });

    it('模型列可滚动，长列表（如 32 个模型）不被裁', () => {
        const block = css.match(/\.nw-cw-picker-channels,[\s\S]{0,200}\{[^}]*\}/)?.[0] || '';
        expect(block).toContain('overflow-y: auto');
        expect(block).toContain('min-height: 0');
    });
});
