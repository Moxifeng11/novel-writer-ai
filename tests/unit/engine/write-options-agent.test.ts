/**
 * write-options-agent.test.ts — 写作生成选项的 Agent 入口（2026-12-03）
 *
 * 背景：第二批三个控件（续写衔接 / 内容侧重 / 节奏）此前只能从设置页改，
 * Agent 无法操作——按用户拍板的口径 A 属缺陷。本测试锁定：
 *
 * 1. 工具真的注册进工具集（不是只有纯函数）；
 * 2. `set_write_options` 真的改到设置并持久化；
 * 3. 非法输入被拒绝且不写入（不能静默吞掉）；
 * 4. 部分更新语义：只改传入的键；
 * 5. `pacing` 空串 = 清除，不传 = 不动（两者必须区分）；
 * 6. 权限分级：`set_write_options` 是 write 而非 dangerous（按 harness 既有分级）。
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../main', () => ({
    default: class NovelWriterPlugin {},
}));

import { createHostTools } from '../../../engine/agent/harness/host-tools';
import type { AgentContext, AgentWriteOptions, GuideAgentPort } from '../../../engine/agent/agent-types';
import type { HarnessMemoryState } from '../../../engine/agent/harness/harness-types';

const CTX: AgentContext = { projects: ['长篇小说/测试书'], activeProject: '长篇小说/测试书' };

/** 内存版设置（模拟 data.json） */
function makeSettings() {
    return {
        continuationMode: 'bodyText' as 'bodyText' | 'outlineSummary' | undefined,
        contentFocus: [] as string[],
        writingPace: undefined as 'fast' | 'medium' | 'slow' | undefined,
    };
}

function makePort(settings: ReturnType<typeof makeSettings>, overrides: Partial<GuideAgentPort> = {}) {
    const saveCalls: number[] = [];
    const read = (): AgentWriteOptions => ({
        continuationMode: settings.continuationMode === 'outlineSummary' ? 'outlineSummary' : 'bodyText',
        contentFocus: settings.contentFocus ?? [],
        pacing: settings.writingPace ?? null,
    });
    const port: GuideAgentPort = {
        createProject: async () => ({ created: false, projectId: '', fileCount: 0 }),
        openWizard: async () => true,
        openStorySettings: () => true,
        openFullWriter: () => true,
        openPreResearch: () => true,
        getWriteOptions: read,
        setWriteOptions: async (patch) => {
            // 复刻端口实现的关键语义：只改出现的键；pacing 空串=清除
            const rejected: Array<{ field: string; value: unknown; reason: string }> = [];
            if (patch.continuationMode !== undefined) {
                if (patch.continuationMode === 'bodyText' || patch.continuationMode === 'outlineSummary') {
                    settings.continuationMode = patch.continuationMode;
                } else {
                    rejected.push({ field: 'continuationMode', value: patch.continuationMode, reason: '只能是 bodyText / outlineSummary' });
                }
            }
            if (patch.contentFocus !== undefined) {
                const valid = ['battle', 'dialogue', 'psychology', 'environment', 'plot', 'romance', 'daily', 'suspense'];
                const ok = patch.contentFocus.filter(id => valid.includes(id));
                const bad = patch.contentFocus.filter(id => !valid.includes(id));
                if (bad.length > 0) rejected.push({ field: 'contentFocus', value: bad, reason: '未知侧重项' });
                settings.contentFocus = ok;
            }
            if (patch.pacing !== undefined) {
                if (patch.pacing === '') settings.writingPace = undefined;
                else if (patch.pacing === 'fast' || patch.pacing === 'medium' || patch.pacing === 'slow') settings.writingPace = patch.pacing;
                else rejected.push({ field: 'pacing', value: patch.pacing, reason: '只能是 fast / medium / slow，或空串清除' });
            }
            saveCalls.push(Date.now());
            return { options: read(), rejected };
        },
        ...overrides,
    };
    return { port, settings, saveCalls };
}

function makeTools(port: GuideAgentPort, memory: HarnessMemoryState = { slots: {} }) {
    const tools = createHostTools({ port, ctx: CTX, memory, plan: { steps: [] } });
    const find = (name: string) => {
        const tool = tools.find(t => t.name === name);
        if (!tool) throw new Error(`missing tool ${name}`);
        return tool;
    };
    return { tools, find };
}

describe('工具注册（防「只写纯函数没接线」）', () => {
    it('get_write_options 与 set_write_options 都真的出现在工具集里', () => {
        const { port } = makePort(makeSettings());
        const { tools } = makeTools(port);
        const names = tools.map(t => t.name);
        expect(names).toContain('get_write_options');
        expect(names).toContain('set_write_options');
    });

    it('读工具是 sideEffect=none（只读不弹确认）', () => {
        const { port } = makePort(makeSettings());
        const { find } = makeTools(port);
        expect(find('get_write_options').sideEffect).toBe('none');
    });

    it('写工具是 sideEffect=write 而非 dangerous（按 harness 既有分级，不额外加严）', () => {
        const { port } = makePort(makeSettings());
        const { find } = makeTools(port);
        expect(find('set_write_options').sideEffect).toBe('write');
        expect(find('set_write_options').kind).toBe('write-setting');
    });

    it('写工具声明了三个可选参数，无必填（支持部分更新）', () => {
        const { port } = makePort(makeSettings());
        const { find } = makeTools(port);
        const tool = find('set_write_options');
        expect(Object.keys(tool.parameters).sort()).toEqual(['contentFocus', 'continuationMode', 'pacing']);
        expect(tool.required).toEqual([]);
    });
});

describe('读取当前选项', () => {
    it('返回规整后的三项', async () => {
        const settings = makeSettings();
        settings.continuationMode = 'outlineSummary';
        settings.contentFocus = ['battle'];
        settings.writingPace = 'fast';
        const { port } = makePort(settings);
        const { find } = makeTools(port);
        const result = await find('get_write_options').execute({}, {} as never);
        expect(result.ok).toBe(true);
        expect(result.content).toContain('大纲摘要模式');
        expect(result.content).toContain('battle');
        expect(result.content).toContain('fast');
    });

    it('未指定节奏时明确写「不干预」，不显示成 undefined', async () => {
        const { port } = makePort(makeSettings());
        const { find } = makeTools(port);
        const result = await find('get_write_options').execute({}, {} as never);
        expect(result.content).toContain('未指定');
        expect(result.content).not.toContain('undefined');
    });
});

describe('修改选项', () => {
    it('改节奏后设置真的变了并持久化', async () => {
        const { port, settings, saveCalls } = makePort(makeSettings());
        const { find } = makeTools(port);
        const result = await find('set_write_options').execute({ pacing: 'slow' }, {} as never);
        expect(result.ok).toBe(true);
        expect(settings.writingPace).toBe('slow');
        expect(saveCalls.length).toBe(1);
    });

    it('部分更新：只传 pacing 时不动另外两项', async () => {
        const settings = makeSettings();
        settings.continuationMode = 'outlineSummary';
        settings.contentFocus = ['battle'];
        const { port } = makePort(settings);
        const { find } = makeTools(port);
        await find('set_write_options').execute({ pacing: 'fast' }, {} as never);
        expect(settings.continuationMode).toBe('outlineSummary');
        expect(settings.contentFocus).toEqual(['battle']);
    });

    it('pacing 传空串 = 清除；不传 = 不动（两者必须区分）', async () => {
        const settings = makeSettings();
        settings.writingPace = 'fast';
        const { port } = makePort(settings);
        const { find } = makeTools(port);

        // 不传 pacing：保持 fast
        await find('set_write_options').execute({ continuationMode: 'bodyText' }, {} as never);
        expect(settings.writingPace).toBe('fast');

        // 传空串：清除
        await find('set_write_options').execute({ pacing: '' }, {} as never);
        expect(settings.writingPace).toBeUndefined();
    });

    it('contentFocus 传空数组 = 全部取消', async () => {
        const settings = makeSettings();
        settings.contentFocus = ['battle', 'suspense'];
        const { port } = makePort(settings);
        const { find } = makeTools(port);
        await find('set_write_options').execute({ contentFocus: [] }, {} as never);
        expect(settings.contentFocus).toEqual([]);
    });

    it('一个键都不传时明确报错，不静默成功', async () => {
        const { port, saveCalls } = makePort(makeSettings());
        const { find } = makeTools(port);
        const result = await find('set_write_options').execute({}, {} as never);
        expect(result.ok).toBe(false);
        expect(result.content).toContain('至少要传一个选项');
        expect(saveCalls.length).toBe(0);
    });

    it('contentFocus 不是数组时被拒绝且不写入', async () => {
        const { port, settings, saveCalls } = makePort(makeSettings());
        const { find } = makeTools(port);
        const result = await find('set_write_options').execute({ contentFocus: 'battle' }, {} as never);
        expect(result.ok).toBe(false);
        expect(settings.contentFocus).toEqual([]);
        expect(saveCalls.length).toBe(0);
    });
});

describe('非法输入', () => {
    it('非法 continuationMode 不写入，并在回报里列出被拒项', async () => {
        const { port, settings } = makePort(makeSettings());
        const { find } = makeTools(port);
        const result = await find('set_write_options').execute({ continuationMode: 'garbage' }, {} as never);
        expect(result.ok).toBe(false);
        expect(settings.continuationMode).toBe('bodyText');
        expect(result.content).toContain('被拒绝');
        expect(result.content).toContain('continuationMode');
    });

    it('混合输入：合法项写入，非法项被拒并回报（不是全丢）', async () => {
        const { port, settings } = makePort(makeSettings());
        const { find } = makeTools(port);
        const result = await find('set_write_options').execute({
            pacing: 'fast',
            contentFocus: ['battle', '不存在的项'],
        }, {} as never);
        expect(settings.writingPace).toBe('fast');
        expect(settings.contentFocus).toEqual(['battle']);
        expect(result.ok).toBe(false); // 有被拒项 → ok=false 让模型知道
        expect(result.content).toContain('不存在的项');
    });
});
