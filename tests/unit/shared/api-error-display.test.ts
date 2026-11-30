import { describe, expect, it } from 'vitest';
import { formatApiErrorForDisplay, sanitizeEndpointForDisplay, summarizeErrorBody } from '../../../shared/api-error-display';

describe('api-error-display', () => {
    it('网络错误不把原始英文发给 UI', () => {
        const out = formatApiErrorForDisplay('fetch failed', { endpoint: 'https://api.example.com/v1' });
        expect(out).not.toContain('fetch failed');
        expect(out).toContain('api.example.com');
    });

    it('HTTP 错误只保留状态、标签与短消息', () => {
        const out = formatApiErrorForDisplay(
            'HTTP 429: {"error":{"message":"rate limit exceeded for model"}}',
            { endpoint: 'https://api.example.com/v1' },
        );
        expect(out).toContain('429');
        expect(out).toContain('rate limit exceeded');
        expect(out).not.toContain('{');
    });

    it('HTML 网关页不会原样上屏', () => {
        const out = formatApiErrorForDisplay('HTTP 502: <!DOCTYPE html><html>bad gateway</html>');
        expect(out).not.toContain('<html');
        expect(out).toContain('502');
    });

    it('aborted 与已中文消息保持不变（幂等）', () => {
        expect(formatApiErrorForDisplay('aborted')).toBe('aborted');
        expect(formatApiErrorForDisplay('网络错误：host')).toBe('网络错误：host');
    });

    it('summarizeErrorBody 提取 JSON message，HTML 返回空', () => {
        expect(summarizeErrorBody('{"error":{"message":"bad key"}}')).toBe('bad key');
        expect(summarizeErrorBody('<html>oops</html>')).toBe('');
    });
});

describe('sanitizeEndpointForDisplay', () => {
    it('丢弃 query/hash/userinfo，只保留 origin+pathname', () => {
        expect(sanitizeEndpointForDisplay('https://user:pass@api.example.com/v1/chat?key=secret#x'))
            .toBe('https://api.example.com/v1/chat');
    });

    it('非法 URL 至少丢掉 query/hash', () => {
        expect(sanitizeEndpointForDisplay('api.example.com/v1?key=secret')).toBe('api.example.com/v1');
    });
});
