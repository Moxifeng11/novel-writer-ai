/**
 * dynamic-usage-audit.test.ts — 非字面量 t() 的常量来源审计
 *
 * check:i18n 已覆盖 labelKey 属性、模板字面量与三元字面量；本文件补
 * “键存在常量数组/映射里”的入口：字体预设、保存状态、开书步骤、
 * 拆解维度说明、提示词状态。全部用 hasMessage 验证 zh 资源真实存在。
 */
import { describe, expect, it } from 'vitest';
import { hasMessage } from '../../../i18n';
import { SYSTEM_FONT_PRESETS } from '../../../services/font-manager';
import { saveStateLabel, type SaveState } from '@/ui/co-writing/save-state';
import { OPENING_EXPLORE_STEPS } from '../../../shared/opening-explore';

const DECONSTRUCTION_DESC_KEYS = [
    'settings.deconstruction.dimensionDescStyle',
    'settings.deconstruction.dimensionDescRhythm',
    'settings.deconstruction.dimensionDescTechnique',
    'settings.deconstruction.dimensionDescStructure',
    'settings.deconstruction.dimensionDescCharacter',
    'settings.deconstruction.dimensionDescForeshadow',
    'settings.deconstruction.dimensionDescCommercial',
    'settings.deconstruction.dimensionDescReadability',
];

const PROMPT_STATUS_KEYS = [
    'settings.promptManager.statusDraft',
    'settings.promptManager.statusRunning',
    'settings.promptManager.statusPaused',
    'settings.promptManager.statusCompleted',
];

const MODE_DOC_KEYS = [
    'modeDoc.fallbackTitle',
    'modeDoc.titleStoryCore',
    'modeDoc.titleOutlineShort',
    'modeDoc.titleBible',
    'modeDoc.titleOutlineScript',
    'modeDoc.titleStoryboard',
    'modeDoc.descStoryCore',
    'modeDoc.descOutline',
    'modeDoc.descBible',
    'modeDoc.descStoryboard',
];

describe('hasMessage 基线', () => {
    it('已知键 true，未知键 false（测试本身有效）', () => {
        expect(hasMessage('common.cancel')).toBe(true);
        expect(hasMessage('common.__definitely_missing__')).toBe(false);
    });
});

describe('非字面量 t() 的常量来源', () => {
    it('字体预设 labelKey 全部存在', () => {
        for (const preset of SYSTEM_FONT_PRESETS) {
            expect(hasMessage(preset.labelKey), preset.labelKey).toBe(true);
        }
    });

    it('协同保存状态文案全部存在（t(SAVE_STATE_KEYS[state])）', () => {
        const states: SaveState[] = ['saved', 'loaded', 'editing', 'saving', 'saveFailed', 'externallyModified'];
        for (const state of states) {
            const label = saveStateLabel(state);
            expect(label.length).toBeGreaterThan(0);
            expect(label, state).not.toContain('cowrite.save.');
        }
    });

    it('开书探讨 11 步的标题/引导/占位/想法键全部存在', () => {
        expect(OPENING_EXPLORE_STEPS).toHaveLength(11);
        for (const step of OPENING_EXPLORE_STEPS) {
            expect(hasMessage(step.titleKey), step.titleKey).toBe(true);
            expect(hasMessage(step.guideKey), step.guideKey).toBe(true);
            expect(hasMessage(step.placeholderKey), step.placeholderKey).toBe(true);
            for (const idea of step.ideaKeys) expect(hasMessage(idea), idea).toBe(true);
        }
    });

    it('拆解维度说明与提示词状态映射键存在', () => {
        for (const key of [...DECONSTRUCTION_DESC_KEYS, ...PROMPT_STATUS_KEYS]) {
            expect(hasMessage(key), key).toBe(true);
        }
    });

    it('模式文档标题/说明键存在', () => {
        for (const key of MODE_DOC_KEYS) expect(hasMessage(key), key).toBe(true);
    });

    it('写作模式模板键（settings.mode.spec.*.label）三种模式都存在', () => {
        for (const mode of ['long', 'short', 'script']) {
            expect(hasMessage(`settings.mode.spec.${mode}.label`), mode).toBe(true);
        }
    });
});
