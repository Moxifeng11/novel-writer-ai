import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * AR77 缺陷 227（修复后）：场景类型三套体系必须能互通。
 *
 * 修复前：
 * - `detectSceneType` 返回「悬疑」→ `getSceneRhythmAdvice` 查不到 → 空串
 * - advice map 的「描写/过渡/高潮/铺垫」永远不会被命中
 * - `outline-to-text-expander` 传英文 'climax' → 查不到
 *
 * 修复：新增 `normalizeSceneTypeKey`，把中文/英文写法统一映射到 map 键。
 *
 * 这里用源码断言（函数是模块私有），配合 `scene-type-mismatch.test.ts` 的
 * 缺陷锁定测试一起看。
 */

const SRC = readFileSync(
    join(process.cwd(), 'engine/knowledge-injector.ts'),
    'utf8',
);

describe('AR77-227 修复后：场景类型归一', () => {
    it('存在 normalizeSceneTypeKey 归一函数', () => {
        expect(SRC).toContain('function normalizeSceneTypeKey(');
    });

    it('归一函数覆盖全部英文枚举', () => {
        const enums = ['battle', 'daily', 'emotion', 'suspense', 'transition', 'climax'];
        for (const e of enums) {
            expect(SRC).toContain(`${e}:`);
        }
    });

    it('归一函数覆盖 detectSceneType 的全部中文产出', () => {
        const cjk = ['战斗', '情感', '对话', '悬疑'];
        for (const c of cjk) {
            expect(SRC).toContain(`'${c}'`);
        }
    });

    it('getSceneRhythmAdvice 已补上「悬疑」条目', () => {
        // 缺陷本体：detectSceneType 会返回「悬疑」，但 map 里没有
        expect(SRC).toContain("'悬疑': '悬疑场景节奏要张弛有度");
    });

    it('getSceneRhythmAdvice 不再直接按原始 sceneType 查表', () => {
        // 旧实现：return adviceMap[sceneType] || '';
        expect(SRC).not.toContain('return adviceMap[sceneType] ||');
        // 新实现：先归一
        expect(SRC).toContain('const key = normalizeSceneTypeKey(sceneType);');
    });

    it('英文 climax 能映射到中文「高潮」', () => {
        // 源码里 climax 对应的中文值
        const idx = SRC.indexOf('climax:');
        expect(idx).toBeGreaterThan(-1);
        const snippet = SRC.slice(idx, idx + 30);
        expect(snippet).toContain('高潮');
    });
});
