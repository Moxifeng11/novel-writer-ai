/**
 * ai-max-tokens-server-limit.test.ts — 服务端 max_tokens 上限 400 的自动降档（AR65 缺陷 86）
 *
 * 真实事故：用户把自定义供应商的 maxOutput 配成 131072，而 SenseNova 服务端只接受
 * `field MaxTokens invalid, should be in [1, 65536]`。插件 `resolveMaxOutput` 直接采用
 * 用户配置值，`Math.min()` 夹紧后仍是 131072，于是正文写作的每一次调用都被 HTTP 400 拒绝，
 * 表现为整条写作链路不可用，而错误提示只说「检查 API 配置」。
 *
 * 契约：收到「参数越界」类 400 时，解析服务端给出的上限并以其重试一次；
 * 非参数越界的 400 维持原行为（直接失败，不重试）。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../../../main', () => ({
    default: class NovelWriterPlugin {
        settings = {};
        app = {};
    },
}));

import { AIApiClient } from '../../../engine/ai-api-client';

function makeClient(overrides: Record<string, unknown> = {}) {
    const plugin = {
        settings: {
            apiKey: 'test-key',
            apiEndpoint: 'https://token.example.cn/v1/chat/completions',
            defaultModel: 'test-model',
            availableModels: ['test-model'],
            enableAutoModelFallback: false,
            maxApiRetries: 3,
            promptCacheEnabled: false,
            maxContext: 262144,
            // 用户配置的错误上限：超过服务端 65536
            maxOutput: 131072,
            customProviders: [{
                id: 'p1',
                name: '测试供应商',
                endpoint: 'https://token.example.cn/v1/chat/completions',
                maxContext: 1_000_000,
                maxOutput: 131072,
                isDefault: false,
                models: ['test-model'],
            }],
            modelOverrides: {},
            ...overrides,
        },
        resolveModelLimits: () => ({ maxContext: 1_000_000, maxOutput: 131072 }),
        getCurrentProviderId: () => 'p1',
    };
    return new AIApiClient(plugin as never);
}

function okResponse(content = '正文内容') {
    return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
            choices: [{ message: { content }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
        }),
    };
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('服务端 max_tokens 上限', () => {
    it('超上限 400：解析服务端上限并降档重试，第二次成功', async () => {
        const sentMaxTokens: number[] = [];
        vi.stubGlobal('fetch', async (_url: string, init: { body?: string }) => {
            const body = JSON.parse(String(init?.body || '{}'));
            sentMaxTokens.push(Number(body.max_tokens));
            if (sentMaxTokens.length === 1) {
                return {
                    ok: false,
                    status: 400,
                    text: async () => JSON.stringify({
                        error: { message: 'field MaxTokens invalid, should be in [1, 65536]', type: 'InvalidParameter' },
                    }),
                };
            }
            return okResponse();
        });

        const client = makeClient();
        const result = await client.callAI('sys', 'user', undefined, 0.7, 131072, { bypassCache: true });

        expect(result.error).toBeFalsy();
        expect(result.content).toBe('正文内容');
        expect(sentMaxTokens).toHaveLength(2);
        expect(sentMaxTokens[0]).toBe(131072);
        expect(sentMaxTokens[1]).toBe(65536);
    });

    it('非参数越界的 400 不重试（避免无意义重复请求）', async () => {
        let calls = 0;
        vi.stubGlobal('fetch', async () => {
            calls++;
            return {
                ok: false,
                status: 400,
                text: async () => JSON.stringify({ error: { message: 'invalid request body' } }),
            };
        });

        const client = makeClient();
        const result = await client.callAI('sys', 'user', undefined, 0.7, 131072, { bypassCache: true });

        expect(result.error).toBeTruthy();
        expect(calls).toBe(1);
    });
});
