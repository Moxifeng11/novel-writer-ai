/**
 * secret-value.ts — 存储态密钥的边界判定（S3-4 安全 r3）。
 *
 * 设置里的密钥在启用口令后以 `aes256:` / `aes256v2:` 密文形式存在；锁定态下
 * `decryptWithoutPrompt` 会原样返回密文。密文**绝不能**当凭据发给任何服务：
 * 既会静默 401，也等于把可离线爆破的密文交给第三方日志。
 */

/**
 * 值是否为存储态密文（v1/v2）。
 *
 * @param value - 设置里的原始值
 * @returns 是否为 `aes256:` / `aes256v2:` 前缀的密文
 */
export function isStoredCiphertext(value: unknown): boolean {
    if (typeof value !== 'string') return false;
    return /^aes256v2:|^aes256:/.test(value.trim());
}

/**
 * 网络边界取密钥：密文一律视为「未解锁」，返回空串由调用方按未配置处理。
 *
 * @param value - 设置里的原始值
 * @returns 可直接用于请求头的明文密钥；密文/空值返回 ''
 */
export function usableSecret(value: unknown): string {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text || isStoredCiphertext(text)) return '';
    return text;
}

/** 明确承载凭据的 header 名（大小写不敏感） */
const SENSITIVE_HEADER_NAMES = new Set([
    'authorization',
    'proxy-authorization',
    'cookie',
    'set-cookie',
    'x-api-key',
    'api-key',
    'apikey',
    'x-auth-token',
    'x-access-token',
    'x-refresh-token',
    'x-goog-api-key',
    'x-amz-security-token',
    'x-dashscope-api-key',
    'openai-api-key',
    'anthropic-api-key',
    'x-opencode-api-key',
]);

/**
 * header 是否属于「需要加密/脱敏」的凭据。
 *
 * @param name - header 名
 * @param value - header 值（可选；用于识别 Bearer/Basic 等值形态）
 * @returns 是否需要保护
 */
export function isSensitiveHeader(name: string, value?: string): boolean {
    const lower = String(name || '').trim().toLowerCase();
    if (!lower) return false;
    if (SENSITIVE_HEADER_NAMES.has(lower)) return true;
    if (/(^|[-_])(token|secret|password|credential|api[-_]?key|auth|key)([-_]|$)/i.test(lower)) return true;
    if (typeof value === 'string' && /^(?:bearer|basic|token)\s+\S+/i.test(value.trim())) return true;
    return false;
}
