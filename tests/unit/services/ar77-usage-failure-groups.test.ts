/**
 * ar77-usage-failure-groups.test.ts — 用量账本失败原因聚合（AR77 缺陷 126）
 *
 * ## 缺陷
 *
 * 账本里每条失败记录都完整保存了 `error`（实测样本：
 * `HTTP 401: Authentication Fails, Your api key: ****eSsg is invalid`），
 * 但界面只显示「N 失败」这个数字——真实库里有 180 条失败，用户完全不知道
 * 「为什么失败」，也就不知道该改密钥、等额度还是查网络。
 *
 * 这里锁住分类与聚合的判据：
 *  1. 稳定错误片段 → 对应类别；
 *  2. 认不出的错误归 `other`（不猜，避免给出错误指引）；
 *  3. 聚合按「越需要用户立刻处理越靠前」排序，并保留一条代表性原文；
 *  4. 成功记录不参与聚合。
 */
import { describe, expect, it } from 'vitest';
import { classifyUsageFailure, summarizeUsageFailures, type UsageRecord } from '@/services/usage-ledger';

/** 造一条最小可用记录 */
function rec(overrides: Partial<UsageRecord>): UsageRecord {
    return {
        id: `r-${Math.random().toString(36).slice(2, 8)}`,
        at: Date.now(),
        source: 'ai',
        model: 'deepseek-flash',
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        durationMs: 10,
        status: 'error',
        ...overrides,
    } as UsageRecord;
}

describe('AR77：失败原因分类', () => {
    it('401 / 无效密钥 → auth', () => {
        expect(classifyUsageFailure(rec({
            status: 'error',
            error: 'HTTP 401: {"error":{"message":"Authentication Fails, Your api key: ****eSsg is invalid"}}',
        }))).toBe('auth');
        expect(classifyUsageFailure(rec({ status: 'error', error: 'HTTP 403 Forbidden' }))).toBe('auth');
    });

    it('本地密钥未解锁 → key-locked（必须先于 auth）', () => {
        expect(classifyUsageFailure(rec({
            status: 'error',
            error: 'API 密钥未解锁：请在口令框中输入加密口令后重试',
        }))).toBe('key-locked');
    });

    it('余额/配额不足 → quota', () => {
        expect(classifyUsageFailure(rec({ status: 'error', error: 'insufficient_quota: balance too low' }))).toBe('quota');
        expect(classifyUsageFailure(rec({ status: 'error', error: 'Your credit is not enough' }))).toBe('quota');
    });

    it('429 → rate-limit', () => {
        expect(classifyUsageFailure(rec({ status: 'error', error: 'HTTP 429 Too Many Requests' }))).toBe('rate-limit');
    });

    it('超时 → timeout', () => {
        expect(classifyUsageFailure(rec({ status: 'error', error: 'Request timed out after 120000ms' }))).toBe('timeout');
        expect(classifyUsageFailure(rec({ status: 'error', error: 'ETIMEDOUT' }))).toBe('timeout');
    });

    it('网络不可达 → network', () => {
        expect(classifyUsageFailure(rec({ status: 'error', error: 'fetch failed: ECONNREFUSED' }))).toBe('network');
        expect(classifyUsageFailure(rec({ status: 'error', error: 'socket hang up' }))).toBe('network');
    });

    it('5xx → server', () => {
        expect(classifyUsageFailure(rec({ status: 'error', error: 'HTTP 502 Bad Gateway' }))).toBe('server');
        expect(classifyUsageFailure(rec({ status: 'error', error: '503 service unavailable' }))).toBe('server');
    });

    it('用户取消按 status 判定，不受 error 文本影响', () => {
        expect(classifyUsageFailure(rec({ status: 'aborted', error: 'HTTP 401' }))).toBe('aborted');
    });

    it('认不出的错误归 other（不猜）', () => {
        expect(classifyUsageFailure(rec({ status: 'error', error: 'something weird happened' }))).toBe('other');
        expect(classifyUsageFailure(rec({ status: 'error', error: '' }))).toBe('other');
    });
});

describe('AR77：失败原因聚合', () => {
    it('按类别计数，并按「越紧急越靠前」排序', () => {
        const records = [
            rec({ status: 'error', error: 'HTTP 401 invalid key' }),
            rec({ status: 'error', error: 'HTTP 401 invalid key' }),
            rec({ status: 'error', error: 'HTTP 502 bad gateway' }),
            rec({ status: 'error', error: 'weird thing' }),
        ];

        const groups = summarizeUsageFailures(records);

        expect(groups.map(g => g.kind)).toEqual(['auth', 'server', 'other']);
        expect(groups[0].count).toBe(2);
        expect(groups[1].count).toBe(1);
    });

    it('每组保留一条代表性错误原文', () => {
        const groups = summarizeUsageFailures([
            rec({ status: 'error', error: 'HTTP 401: Authentication Fails, Your api key is invalid' }),
        ]);

        expect(groups).toHaveLength(1);
        expect(groups[0].sample).toContain('Authentication Fails');
    });

    it('成功记录不参与聚合', () => {
        const groups = summarizeUsageFailures([
            rec({ status: 'ok' }),
            rec({ status: 'ok' }),
        ]);

        expect(groups).toHaveLength(0);
    });

    it('无失败时返回空数组（界面据此不渲染区块）', () => {
        expect(summarizeUsageFailures([])).toEqual([]);
    });

    it('混合记录只统计失败项', () => {
        const groups = summarizeUsageFailures([
            rec({ status: 'ok' }),
            rec({ status: 'error', error: 'HTTP 429 too many requests' }),
            rec({ status: 'ok' }),
            rec({ status: 'aborted' }),
        ]);

        const byKind = Object.fromEntries(groups.map(g => [g.kind, g.count]));
        expect(byKind['rate-limit']).toBe(1);
        expect(byKind['aborted']).toBe(1);
        expect(groups.reduce((n, g) => n + g.count, 0)).toBe(2);
    });
});
