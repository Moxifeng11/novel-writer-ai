import { describe, it, expect } from 'vitest';
import {
    buildEffectiveModuleIds,
    buildPresetSelection,
    findDeadModuleIds,
    type WriteContextPreset,
} from '../../../shared/write-context-modules';
import { t } from '../../../i18n';

/**
 * AR77 缺陷 226：设置面板的档位说明文案必须如实反映「实际生效」。
 *
 * 旧文案：「普通模式全开会显著增加 token 消耗」—— 实测 focus 与 normal
 * 的 prompt 完全相同（都是 1,426 字节），这句话是纯误导。
 */

const PRESETS: WriteContextPreset[] = ['minimal', 'focus', 'normal'];

describe('AR77-226 设置面板说明文案', () => {
    it('文案插值能填上 effective / enabled / dead / tokens', () => {
        for (const preset of PRESETS) {
            const selection = buildPresetSelection(preset);
            const effective = buildEffectiveModuleIds(preset).length;
            const enabled = selection.enabled.size;
            const dead = Math.max(0, enabled - effective);

            const text = t('settings.writing.contextPresetDesc', {
                tokens: 1234,
                effective,
                enabled,
                dead,
            });

            // 不能残留未替换的占位符
            expect(text).not.toContain('{tokens}');
            expect(text).not.toContain('{effective}');
            expect(text).not.toContain('{enabled}');
            expect(text).not.toContain('{dead}');

            // 必须出现具体数字
            expect(text).toContain(String(enabled));
            expect(text).toContain(String(effective));
            expect(text).toContain('1234');
        }
    });

    it('文案不再声称「普通模式全开会显著增加 token 消耗」', () => {
        const text = t('settings.writing.contextPresetDesc', {
            tokens: 1,
            effective: 1,
            enabled: 1,
            dead: 0,
        });
        // 旧误导文案的关键词不应再出现
        expect(text).not.toContain('全开会显著增加');
        expect(text).not.toContain('costs far more');
    });

    it('focus 与 normal 的 effective / dead 数字如实反映缺陷', () => {
        const focusEffective = buildEffectiveModuleIds('focus').length;
        const normalEffective = buildEffectiveModuleIds('normal').length;
        const normalDead = findDeadModuleIds('normal').length;

        // 两档实际生效模块数相同（这就是缺陷本体，文案如实显示）
        expect(normalEffective).toBe(focusEffective);
        // normal 档有大量死开关
        expect(normalDead).toBeGreaterThan(20);
    });
});
