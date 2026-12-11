import { describe, it, expect } from 'vitest';
import {
    WRITE_CONTEXT_MODULES,
    buildContextPrompt,
    buildPresetSelection,
    buildEffectiveModuleIds,
    findDeadModuleIds,
    type WriteContextPreset,
    type WriteContextSelection,
} from '../../../shared/write-context-modules';

/**
 * AR77 缺陷 226：上下文模块开关改了，prompt 一个字节都不变。
 *
 * `buildContextPrompt` 只对**有 `fragment` 字段**的模块产出文本：
 * ```ts
 * for (const module of WRITE_CONTEXT_MODULES) {
 *     if (!selection.enabled.has(module.id)) continue;
 *     if (module.id === 'perspective') { ...; continue; }
 *     if (module.fragment) parts.push(module.fragment);
 * }
 * ```
 * 没有 `fragment` 的模块即使被 `enabled` 选中，也只是被 `continue` 跳过。
 *
 * 本文件**锁定当前缺陷状态**，修复后应同步更新断言（见每个测试的注释）。
 */

function only(ids: string[]): WriteContextSelection {
    return { enabled: new Set(ids) };
}

const PRESETS: WriteContextPreset[] = ['minimal', 'focus', 'normal'];

describe('AR77-226 模块开关与 prompt 的因果关系', () => {
    it('有 fragment 的模块单独启用时必须产出文本', () => {
        const empty = buildContextPrompt(only([]), 'thirdLimited');
        const live: string[] = [];
        for (const m of WRITE_CONTEXT_MODULES) {
            if (m.id === 'perspective') continue;
            const prompt = buildContextPrompt(only([m.id]), 'thirdLimited');
            if (prompt !== empty) live.push(m.id);
        }
        const expected = WRITE_CONTEXT_MODULES
            .filter(m => m.id !== 'perspective' && typeof m.fragment === 'string' && m.fragment.length > 0)
            .map(m => m.id);
        expect(live.sort()).toEqual(expected.sort());
    });

    it('perspective 单独启用时产出视角片段', () => {
        const empty = buildContextPrompt(only([]), 'thirdLimited');
        const p = buildContextPrompt(only(['perspective']), 'thirdLimited');
        expect(p).not.toBe(empty);
        expect(p).toContain('第三人称');
    });

    it('无 fragment 的模块单独启用时 prompt 不变（缺陷本体）', () => {
        const empty = buildContextPrompt(only([]), 'thirdLimited');
        const dead = findDeadModuleIds('normal');
        expect(dead.length).toBeGreaterThan(20);
        for (const id of dead) {
            expect(buildContextPrompt(only([id]), 'thirdLimited')).toBe(empty);
        }
    });
});

describe('AR77-226 三档预设的实际差异', () => {
    it('记录当前真实状态：normal 与 focus 的 prompt 完全相同（缺陷）', () => {
        const normal = buildContextPrompt(buildPresetSelection('normal'), 'thirdLimited');
        const focus = buildContextPrompt(buildPresetSelection('focus'), 'thirdLimited');
        const minimal = buildContextPrompt(buildPresetSelection('minimal'), 'thirdLimited');

        const effective = {
            minimal: buildEffectiveModuleIds('minimal'),
            focus: buildEffectiveModuleIds('focus'),
            normal: buildEffectiveModuleIds('normal'),
        };

        expect(effective.minimal.length).toBeGreaterThan(0);
        // 缺陷证据：normal 与 focus 生效集合相同
        expect(effective.normal.slice().sort()).toEqual(effective.focus.slice().sort());
        // 因此 prompt 也相同
        expect(normal).toBe(focus);
        // minimal 只含核心，与 focus 有差异（focus 多了 connectionCheck）
        expect(minimal).not.toBe(focus);
    });

    it('死开关规模：normal 档 32 个启用里至少 20 个不产出文本', () => {
        const dead = findDeadModuleIds('normal');
        const enabled = buildPresetSelection('normal').enabled;
        expect(enabled.size).toBeGreaterThan(dead.length);
        expect(dead.length).toBeGreaterThanOrEqual(20);
    });

    it('locked 核心模块里多数是无 fragment 的死开关', () => {
        const locked = WRITE_CONTEXT_MODULES.filter(m => m.locked === true);
        const deadIds = new Set(findDeadModuleIds('minimal'));
        const deadLocked = locked.filter(m => deadIds.has(m.id)).map(m => m.id);
        // 当前真实状态：locked 里只有 authorIdentity/contentFilter/preWritingReminder
        // 有 fragment，其余 6+ 个不产出静态文本
        expect(deadLocked.length).toBeGreaterThanOrEqual(6);
    });
});

describe('AR77-226 诊断函数自身', () => {
    it('buildEffectiveModuleIds 非空且都是合法 id', () => {
        const allIds = new Set(WRITE_CONTEXT_MODULES.map(m => m.id));
        for (const preset of PRESETS) {
            const ids = buildEffectiveModuleIds(preset);
            expect(ids.length).toBeGreaterThan(0);
            for (const id of ids) expect(allIds.has(id)).toBe(true);
        }
    });

    it('buildEffectiveModuleIds 与 findDeadModuleIds 互补', () => {
        for (const preset of PRESETS) {
            const enabled = [...buildPresetSelection(preset).enabled];
            const effective = buildEffectiveModuleIds(preset);
            const dead = findDeadModuleIds(preset);
            // 启用集合 = 生效集合 + 死集合（perspective 归入生效）
            expect(new Set([...effective, ...dead]).size).toBe(new Set(enabled).size);
            expect(effective.filter(id => dead.includes(id))).toEqual([]);
        }
    });
});
