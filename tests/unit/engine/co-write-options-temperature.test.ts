/**
 * 协同写作温度分档测试（2026-12-02）
 *
 * auto：按动作取 body-generation / rewrite / planning 档位；
 * manual：沿用用户滑杆值；旧设置未写 mode 时按是否偏离 0.7 推断。
 */
import { describe, expect, it } from 'vitest';
import {
    resolveCoWriteTemperature,
    resolveCoWriteTemperatureMode,
    type CoWriteOptionsSettings,
} from '../../../engine/co-writer/co-write-options';

const base: CoWriteOptionsSettings = {};

describe('协同写作温度模式', () => {
    it('未设置模式时：0.7 视为自动', () => {
        expect(resolveCoWriteTemperatureMode({ ...base, coWriteTemperature: 0.7 })).toBe('auto');
        expect(resolveCoWriteTemperatureMode(base)).toBe('auto');
    });

    it('未设置模式时：偏离 0.7 视为手动', () => {
        expect(resolveCoWriteTemperatureMode({ ...base, coWriteTemperature: 1.1 })).toBe('manual');
        expect(resolveCoWriteTemperatureMode({ ...base, coWriteTemperature: 0.3 })).toBe('manual');
    });

    it('显式模式优先于推断', () => {
        expect(resolveCoWriteTemperatureMode({ ...base, coWriteTemperature: 1.1, coWriteTemperatureMode: 'auto' })).toBe('auto');
        expect(resolveCoWriteTemperatureMode({ ...base, coWriteTemperature: 0.7, coWriteTemperatureMode: 'manual' })).toBe('manual');
    });
});

describe('协同写作温度取值', () => {
    it('自动模式按动作取档', () => {
        expect(resolveCoWriteTemperature(base, 'body')).toBe(0.8);
        expect(resolveCoWriteTemperature(base, 'rewrite')).toBe(0.6);
        expect(resolveCoWriteTemperature(base, 'planning')).toBe(0.7);
    });

    it('自动模式保留候选温度微调', () => {
        expect(resolveCoWriteTemperature(base, 'body', 0.1)).toBeCloseTo(0.9);
        expect(resolveCoWriteTemperature(base, 'rewrite', -0.05)).toBeCloseTo(0.55);
    });

    it('手动模式沿用用户值并叠加微调', () => {
        const manual: CoWriteOptionsSettings = { coWriteTemperature: 1.1, coWriteTemperatureMode: 'manual' };
        expect(resolveCoWriteTemperature(manual, 'body')).toBe(1.1);
        expect(resolveCoWriteTemperature(manual, 'rewrite', 0.1)).toBeCloseTo(1.2);
    });

    it('结果夹在 0–2', () => {
        expect(resolveCoWriteTemperature({ coWriteTemperature: 2, coWriteTemperatureMode: 'manual' }, 'body', 0.5)).toBe(2);
        expect(resolveCoWriteTemperature({ coWriteTemperature: 0, coWriteTemperatureMode: 'manual' }, 'body', -0.5)).toBe(0);
    });
});
