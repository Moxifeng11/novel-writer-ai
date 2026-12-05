/**
 * model-timeout-sensenova.test.ts — 长输出模型的超时配置（AR66 缺陷 88）
 *
 * 真实事故：sensenova-6.8-flash-lite 未登记在 MODEL_TIMEOUT_MAP，走默认 120s；
 * 生成 2 张完整人物卡实测 400s+，必然超时，且超时后提示「结果未知、已停止自动重试」，
 * 用户等了七分钟什么也没得到。
 *
 * 契约：SenseNova 6.7/6.8 系列至少给 300s；未登记模型仍走默认值。
 */
import { describe, expect, it } from 'vitest';
import { getTimeoutForModel, MODEL_TIMEOUT_DEFAULT_MS } from '@/shared/thresholds';

describe('getTimeoutForModel — SenseNova 长输出模型', () => {
    it('sensenova-6.8 系列给到 300s', () => {
        expect(getTimeoutForModel('sensenova-6.8-flash-lite')).toBe(300_000);
        expect(getTimeoutForModel('sensenova-6.8-flash')).toBe(300_000);
    });

    it('sensenova-6.7 系列同样给到 300s', () => {
        expect(getTimeoutForModel('sensenova-6.7-flash-lite')).toBe(300_000);
    });

    it('未登记模型仍走默认超时', () => {
        expect(getTimeoutForModel('totally-unknown-model')).toBe(MODEL_TIMEOUT_DEFAULT_MS);
    });

    it('已登记的短超时模型不受影响', () => {
        expect(getTimeoutForModel('deepseek-v4-flash')).toBe(60_000);
    });
});
