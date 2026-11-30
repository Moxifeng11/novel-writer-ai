import { describe, expect, it } from 'vitest';
import { hasUsableAiCredentials, resolveRequestApiKey } from '../../../shared/ai-credentials';

describe('ai-credentials — 生成前守卫（云端密钥或本地免密钥端点）', () => {
    it('配置了密钥即可用，与端点无关', () => {
        expect(hasUsableAiCredentials({ apiKey: 'sk-xxx', apiEndpoint: 'https://api.example.com/v1' })).toBe(true);
    });

    it('空密钥 + 空端点不可用', () => {
        expect(hasUsableAiCredentials({ apiKey: '', apiEndpoint: '' })).toBe(false);
        expect(hasUsableAiCredentials({ apiKey: '   ', apiEndpoint: '  ' })).toBe(false);
        expect(hasUsableAiCredentials(undefined)).toBe(false);
    });

    it('空密钥 + 本地端点可用（Ollama 无需密钥）', () => {
        expect(hasUsableAiCredentials({ apiKey: '', apiEndpoint: 'http://localhost:11434/v1/chat/completions' })).toBe(true);
        expect(hasUsableAiCredentials({ apiKey: '', apiEndpoint: 'http://127.0.0.1:1234/v1' })).toBe(true);
    });

    it('空密钥 + 云端端点不可用', () => {
        expect(hasUsableAiCredentials({ apiKey: '', apiEndpoint: 'https://api.openai.com/v1' })).toBe(false);
    });

    it('自定义 provider 显式标记 local 时，非 localhost 端点也可用', () => {
        const settings = {
            apiKey: '',
            apiEndpoint: 'http://192.168.1.20:8000/v1',
            customProviders: [{ id: 'lan-ollama', endpoint: 'http://192.168.1.20:8000/v1', sourceType: 'local' as const }],
        };
        expect(hasUsableAiCredentials(settings)).toBe(true);
    });

    it('provider 标记 cloud 时不因 localhost 字样误判', () => {
        const settings = {
            apiKey: '',
            apiEndpoint: 'https://localhost.example.com/v1',
            customProviders: [{ id: 'proxy', endpoint: 'https://localhost.example.com/v1', sourceType: 'cloud' as const }],
        };
        expect(hasUsableAiCredentials(settings)).toBe(false);
    });
});

describe('hasUsableAiCredentials — 供应商级密钥（2026-10-29）', () => {
    const provider = { id: 'deepseek', endpoint: 'https://api.deepseek.com/v1', sourceType: 'cloud' as const };

    it('apiKey 为空但 providerKeys 有该供应商密钥 → 视为已配置', () => {
        expect(hasUsableAiCredentials({
            apiKey: '',
            apiEndpoint: provider.endpoint,
            providerKeys: { deepseek: 'sk-per-provider' },
            customProviders: [provider],
        })).toBe(true);
    });

    it('两者都为空且非本地端点 → 未配置', () => {
        expect(hasUsableAiCredentials({
            apiKey: '',
            apiEndpoint: provider.endpoint,
            providerKeys: {},
            customProviders: [provider],
        })).toBe(false);
    });

    it('本地端点无需密钥', () => {
        expect(hasUsableAiCredentials({
            apiKey: '',
            apiEndpoint: 'http://localhost:11434/v1',
            customProviders: [{ id: 'ollama', endpoint: 'http://localhost:11434/v1', sourceType: 'local' }],
        })).toBe(true);
    });
});

describe('resolveRequestApiKey — 凭据必须跟随端点', () => {
    const A = { id: 'a', endpoint: 'https://a.example.com/v1', sourceType: 'cloud' as const };
    const B = { id: 'b', endpoint: 'https://b.example.com/v1', sourceType: 'cloud' as const };
    const settings = {
        apiKey: 'sk-a',
        apiEndpoint: A.endpoint,
        providerKeys: { a: 'sk-a', b: 'sk-b' },
        customProviders: [A, B],
    };

    it('显式空 Key + 另一个端点：绝不回退当前供应商 Key', () => {
        expect(resolveRequestApiKey(settings, B.endpoint, '')).toBe('');
    });

    it('未显式传 Key + 另一个端点：只认该供应商自己的 Key', () => {
        expect(resolveRequestApiKey(settings, B.endpoint)).toBe('sk-b');
        expect(resolveRequestApiKey({ ...settings, providerKeys: { a: 'sk-a' } }, B.endpoint)).toBe('');
    });

    it('未显式传 Key + 当前端点：全局 Key 优先，缺失时回落供应商 Key', () => {
        expect(resolveRequestApiKey(settings, A.endpoint)).toBe('sk-a');
        expect(resolveRequestApiKey({ ...settings, apiKey: '' }, A.endpoint)).toBe('sk-a');
    });

    it('显式非空 Key 始终优先', () => {
        expect(resolveRequestApiKey(settings, B.endpoint, 'sk-explicit')).toBe('sk-explicit');
    });
});
