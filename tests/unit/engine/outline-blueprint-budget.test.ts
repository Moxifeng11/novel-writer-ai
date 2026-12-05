/**
 * outline-blueprint-budget.test.ts — 蓝图请求的输出预算上限（AR68 缺陷 90）
 *
 * 真实事故：用户把 maxOutput 配到 131072，蓝图请求直接沿用该值；SenseNova flash 类模型
 * 在「长提示词 + 巨大输出预算」下单次请求 300 秒仍未返回，全书规划永远停在 Phase 1。
 *
 * 契约：蓝图 JSON 请求的输出预算不得超过 4096 token（够用即可），且不放大用户配置。
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../main', () => ({ default: class NovelWriterPlugin {} }));

import { OutlineGenerator } from '@/engine/ai-outline-generator';

function setup(maxOutput: number) {
    const calls: Array<{ maxTokens?: number }> = [];
    const plugin = {
        settings: { flashModel: 'flash', defaultModel: 'flash', proModel: 'pro', maxOutput },
        app: { vault: { getAbstractFileByPath: () => null } },
        engineRegistry: { get: () => { throw new Error('no engine'); } },
    };
    const apiClient = {
        callAI: vi.fn(async (_s: string, _u: string, _m?: string, _t?: number, maxTokens?: number) => {
            calls.push({ maxTokens });
            return {
                content: JSON.stringify({
                    turningPoints: [{ name: 'x', expectedVolume: 1 }],
                    requiredForeshadows: [],
                    factionTimeline: [],
                    characterTimeline: [],
                    expectedChapterRanges: [[1, 60]],
                }),
                error: '',
            };
        }),
    };
    return { gen: new OutlineGenerator(plugin as never, apiClient as never), calls };
}

describe('蓝图输出预算', () => {
    it('用户配置 131072 时，蓝图请求被压到 4096', async () => {
        const { gen, calls } = setup(131072);
        await gen.generateGlobalBlueprint('世界观', '', 1, 60);
        expect(calls).toHaveLength(1);
        expect(calls[0].maxTokens).toBe(4096);
    });

    it('用户配置小于上限时保持用户值', async () => {
        const { gen, calls } = setup(2048);
        await gen.generateGlobalBlueprint('世界观', '', 1, 60);
        expect(calls[0].maxTokens).toBe(2048);
    });
});
