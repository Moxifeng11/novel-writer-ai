/**
 * api-error-display.ts — AI 网络错误的上屏收敛（纯函数）
 *
 * 供应商 SDK/fetch 的原始错误（`fetch failed` / `ECONNREFUSED` / HTML 网关页）
 * 直接进 UI 对用户没有意义。这里只做展示层替换：原始文本由调用方先写日志，
 * 已中文/已结构化（aborted、engineMsg 文案）的消息原样返回，保证幂等。
 */

import { resolveUiMessage, uiMessage } from './ui-message';

/**
 * 错误展示选项。
 */
export interface ApiErrorDisplayOptions {
    /** 请求端点（用于提取主机名，不展示 query/密钥） */
    endpoint?: string;
}

const NETWORK_ERROR_PATTERN = /(fetch failed|failed to fetch|networkerror|err_network|err_connection|econnrefused|econnreset|enotfound|eai_again|etimedout|socket hang up|cors|net::err_|certificate|ssl)/i;
const HTTP_ERROR_PATTERN = /HTTP\s+(\d{3})(?:\s*\([^)]*\))?\s*:?\s*([\s\S]*)/i;

/**
 * 端点展示脱敏：去掉 query/hash 与 userinfo，避免 URL 里的凭据进入日志/诊断报告。
 *
 * @param endpoint - 原始端点
 * @returns 只保留 origin + pathname 的展示文本
 */
export function sanitizeEndpointForDisplay(endpoint: string): string {
    const raw = String(endpoint || '').trim();
    if (!raw) return '';
    try {
        const url = new URL(raw);
        return `${url.origin}${url.pathname}`;
    } catch {
        return raw.replace(/[?#].*$/, '');
    }
}

/**
 * 从服务端错误体提取短消息：JSON 的 error/message/detail；HTML 返回空。
 *
 * @param raw - 原始响应体
 * @param maxLen - 最大长度
 * @returns 可上屏短消息
 */
export function summarizeErrorBody(raw: string, maxLen = 160): string {
    const text = String(raw || '').trim();
    if (!text) return '';
    if (/<html|<!doctype/i.test(text)) return '';
    try {
        const parsed = JSON.parse(text) as unknown;
        if (parsed && typeof parsed === 'object') {
            const obj = parsed as Record<string, unknown>;
            const err = obj.error;
            const message = typeof err === 'string'
                ? err
                : (err && typeof err === 'object' ? (err as Record<string, unknown>).message : undefined);
            const detail = typeof message === 'string' ? message
                : typeof obj.message === 'string' ? obj.message
                    : typeof obj.detail === 'string' ? obj.detail
                        : '';
            if (detail) return detail.slice(0, maxLen);
        }
    } catch {
        // silent-ok: 非 JSON 错误体按纯文本摘要
    }
    return text.slice(0, maxLen);
}

/**
 * 把原始 API 错误转成用户可读文案。
 *
 * @param message - 原始错误
 * @param options - 展示选项
 * @returns 展示文案（无法识别时原样返回）
 */
export function formatApiErrorForDisplay(message: string, options: ApiErrorDisplayOptions = {}): string {
    const raw = String(message || '').trim();
    if (!raw || raw === 'aborted') return raw;
    // 已经本地化/结构化的错误不再二次处理
    if (/[\u4e00-\u9fff]/.test(raw)) return raw;
    if (NETWORK_ERROR_PATTERN.test(raw)) {
        let host = '';
        try {
            host = options.endpoint ? new URL(options.endpoint).host : '';
        } catch {
            host = '';
        }
        return resolveUiMessage(uiMessage('engineMsg.conn.networkError', '', {
            detail: host || 'network',
        }));
    }
    const http = raw.match(HTTP_ERROR_PATTERN);
    if (http) {
        const status = Number(http[1]);
        const detail = summarizeErrorBody(http[2] || '');
        const labelKey = status === 401 || status === 403 ? 'engineMsg.api.authFailed'
            : status === 402 ? 'engineMsg.api.quota'
                : status === 404 ? 'engineMsg.api.notFound'
                    : status === 408 ? 'engineMsg.api.requestTimeout'
                        : status === 429 ? 'engineMsg.api.rateLimited'
                            : status >= 500 ? 'engineMsg.api.serverError'
                                : 'engineMsg.api.requestFailed';
        const label = resolveUiMessage(uiMessage(labelKey, ''));
        return resolveUiMessage(uiMessage('engineMsg.conn.httpError', '', {
            label,
            status,
            detail: detail || '-',
        }));
    }
    if (/API\s*返回格式异常|invalid\s+(json|response)|<!doctype|<html/i.test(raw)) {
        return resolveUiMessage(uiMessage('engineMsg.conn.formatAbnormal', ''));
    }
    return raw;
}
