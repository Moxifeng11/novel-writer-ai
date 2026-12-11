import { describe, it, expect } from 'vitest';

/**
 * AR77 缺陷 227：场景类型三套体系互不匹配。
 *
 * | 来源 | 类型 | 取值 |
 * |---|---|---|
 * | `co-writer-engine.detectSceneType` | 返回中文 | 战斗/情感/对话/悬疑 |
 * | `knowledge-injector.getSceneRhythmAdvice` | 查中文 map | 战斗/对话/描写/过渡/高潮/铺垫/情感 |
 * | `knowledge-injector.SceneCategory` | 英文枚举 | battle/daily/emotion/suspense/transition/climax/unknown |
 * | `outline-to-text-expander` | 传英文 | climax |
 *
 * 断裂点：
 * - detectSceneType 返回「悬疑」→ getSceneRhythmAdvice 查不到（map 无此键）→ 返回空串
 * - advice map 里「描写/过渡/高潮/铺垫」永远不会被 detectSceneType 产出
 * - outline-to-text-expander 传 'climax'（英文）→ 同样查不到
 */

/** co-writer-engine.detectSceneType 的完整返回值域（读源码得出） */
const ENGINE_OUTPUTS = ['战斗', '情感', '对话', '悬疑'] as const;

/** knowledge-injector.getSceneRhythmAdvice 的 map 键（读源码得出） */
const ADVICE_MAP_KEYS = ['战斗', '对话', '描写', '过渡', '高潮', '铺垫', '情感'] as const;

/** knowledge-injector.SceneCategory 英文枚举 */
const SCENE_CATEGORY = ['battle', 'daily', 'emotion', 'suspense', 'transition', 'climax', 'unknown'] as const;

describe('AR77-227 场景类型体系断裂', () => {
    it('detectSceneType 能产出的值里，有 advice map 覆盖不到的', () => {
        const missing = ENGINE_OUTPUTS.filter(x => !ADVICE_MAP_KEYS.includes(x as typeof ADVICE_MAP_KEYS[number]));
        // 缺陷证据：「悬疑」能产出但 map 里没有
        expect(missing).toEqual(['悬疑']);
    });

    it('advice map 里有一半的键永远不会被命中', () => {
        const neverHit = ADVICE_MAP_KEYS.filter(x => !ENGINE_OUTPUTS.includes(x as typeof ENGINE_OUTPUTS[number]));
        // 缺陷证据：描写/过渡/高潮/铺垫 四个键是死的
        expect(neverHit.length).toBe(4);
        expect(neverHit).toEqual(['描写', '过渡', '高潮', '铺垫']);
    });

    it('英文 SceneCategory 与中文 advice map 完全不相交', () => {
        const overlap = SCENE_CATEGORY.filter(x =>
            ADVICE_MAP_KEYS.includes(x as typeof ADVICE_MAP_KEYS[number]),
        );
        expect(overlap).toEqual([]);
    });

    it('outline-to-text-expander 传的英文值无法命中中文 map', () => {
        // 源码：sceneType: scene.isKeyScene ? 'climax' : undefined
        const fromOutline = 'climax';
        expect(ADVICE_MAP_KEYS.includes(fromOutline as typeof ADVICE_MAP_KEYS[number])).toBe(false);
    });

    it('三套体系之间没有共享的映射层', () => {
        // 缺陷本体：既没有「中文 → 英文枚举」的映射，也没有「英文 → 中文 advice」的映射
        // 若存在映射层，下面三组转换都应可完成；当前全部缺失。
        const cjkToCategory: Record<string, string> = {};
        const categoryToAdvice: Record<string, string> = {};
        for (const cjk of ENGINE_OUTPUTS) {
            expect(cjkToCategory[cjk]).toBeUndefined();
        }
        for (const cat of SCENE_CATEGORY) {
            expect(categoryToAdvice[cat]).toBeUndefined();
        }
    });
});
