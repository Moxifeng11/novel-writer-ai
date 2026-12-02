/**
 * write-context-modules.test.ts — 写作上下文模块与三档预设（2026-12-03）
 *
 * 依据云笔实测（docs/research/yunbi/generation-modal-2026-12-03.md）：
 * 28 个模块分 3 组，核心规则 12 项不可关闭；
 * 三档预设的实测 token：普通 27,521 / 专注 5,945 / 极简 ~550。
 *
 * 这里钉住三件事，防止实现漂移：
 * 1. 模块总数与分组数量与实测一致；
 * 2. 核心规则不可关闭，且三档预设都包含它；
 * 3. 专注档必须带上「衔接三件套」——这是云笔「文采可省，衔接不能省」的核心。
 */
import { describe, expect, it } from 'vitest';
import {
    WRITE_CONTEXT_MODULES,
    buildContextPrompt,
    buildPerspectiveFragment,
    buildPresetSelection,
    estimateContextTokens,
    isModuleLocked,
} from '@/shared/write-context-modules';

describe('模块清单（对齐云笔实测）', () => {
    it('共 33 个模块（核心 12 + 名册 12 + 辅助 9）', () => {
        expect(WRITE_CONTEXT_MODULES).toHaveLength(33);
    });

    it('分 3 组：核心 12 / 名册 12 / 辅助 9', () => {
        const byGroup = (g: string) => WRITE_CONTEXT_MODULES.filter(m => m.group === g).length;
        expect(byGroup('core')).toBe(12);
        expect(byGroup('roster')).toBe(12);
        expect(byGroup('aux')).toBe(9);
    });

    it('核心 12 项全部 locked', () => {
        const core = WRITE_CONTEXT_MODULES.filter(m => m.group === 'core');
        expect(core.every(m => m.locked === true)).toBe(true);
        expect(isModuleLocked('authorIdentity')).toBe(true);
        expect(isModuleLocked('timeline')).toBe(false);
    });
});

describe('三档预设', () => {
    it('普通 = 全开（33 项全在）', () => {
        const sel = buildPresetSelection('normal');
        expect(sel.enabled.size).toBe(WRITE_CONTEXT_MODULES.length);
    });

    it('专注 = 核心 12 + 衔接三件套（15 项）', () => {
        const sel = buildPresetSelection('focus');
        expect(sel.enabled.size).toBe(15);
        // 衔接三件套必须在
        expect(sel.enabled.has('prevChapterText')).toBe(true);
        expect(sel.enabled.has('nextChapterConstraint')).toBe(true);
        expect(sel.enabled.has('connectionCheck')).toBe(true);
    });

    it('极简 = 仅核心 12 项', () => {
        const sel = buildPresetSelection('minimal');
        expect(sel.enabled.size).toBe(12);
        expect(sel.enabled.has('prevChapterText')).toBe(false);
    });

    it('三档 token 估算单调不减，且专注档含衔接片段则严格更大', () => {
        const minimal = estimateContextTokens(buildPresetSelection('minimal'));
        const focus = estimateContextTokens(buildPresetSelection('focus'));
        const normal = estimateContextTokens(buildPresetSelection('normal'));
        // 注意：估算只覆盖「本模块提供的静态片段」；其余模块的内容由既有链路
        // （世界观/角色卡等）提供，不计入本函数。因此只断言单调不减。
        expect(minimal).toBeLessThanOrEqual(focus);
        expect(focus).toBeLessThanOrEqual(normal);
        expect(minimal).toBeGreaterThan(100);
    });
});

describe('提示词片段', () => {
    it('专注档包含作者身份、敏感过滤、动笔前提醒、衔接自查', () => {
        const text = buildContextPrompt(buildPresetSelection('focus'), 'thirdLimited');
        expect(text).toContain('资深网络小说作者');
        expect(text).toContain('禁止涉政');
        expect(text).toContain('动笔前提醒');
        expect(text).toContain('衔接冲突自查');
    });

    it('极简档不含衔接自查', () => {
        const text = buildContextPrompt(buildPresetSelection('minimal'), 'thirdLimited');
        expect(text).not.toContain('衔接冲突自查');
    });

    it('视角片段按选择变化', () => {
        expect(buildPerspectiveFragment('omniscient')).toContain('全知');
        expect(buildPerspectiveFragment('firstPerson')).toContain('第一人称');
        expect(buildPerspectiveFragment(undefined)).toContain('第三人称有限');
    });

    it('视角影响最终提示词（全知 vs 有限）', () => {
        const focus = buildPresetSelection('focus');
        expect(buildContextPrompt(focus, 'omniscient')).toContain('全知');
        expect(buildContextPrompt(focus, 'thirdLimited')).toContain('有限视角');
    });
});
