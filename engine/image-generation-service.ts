/**
 * image-generation-service.ts — OpenAI 兼容文生图（地图图片）
 *
 * 云笔的世界地图支持 AI 生成地图图片；本仓补同一条最小链路：
 * `POST <endpoint>/images/generations` → `data[0].b64_json` 或 `url`。
 *
 * 只支持显式配置的图片模型（settings.imageGenerationModel），默认关闭；
 * 不猜模型、不在失败时静默回退，避免把聊天模型当图片模型调用。
 */
import { requestUrl } from 'obsidian';
import { requestJson } from '@/shared/http-transport';
import { isStoredCiphertext, usableSecret } from '@/shared/secret-value';

/** 生图渠道配置 */
export interface ImageGenerationConfig {
    /** Base URL（如 https://api.openai.com/v1） */
    endpoint: string;
    /** API Key（本地端点可为空） */
    apiKey: string;
    /** 图片模型 ID */
    model: string;
    /** 尺寸（默认 1024x1024） */
    size?: string;
    /** 额外请求头 */
    headers?: Record<string, string>;
}

/** 生图结果 */
export interface GeneratedImage {
    /** 图片二进制 */
    data: ArrayBuffer;
    /** MIME（image/png / image/jpeg / image/webp） */
    mime: string;
}

/**
 * 生成一张图片。
 *
 * @param config - 渠道/模型配置
 * @param prompt - 提示词
 * @returns 图片二进制与 MIME
 * @throws 未配置模型、端点不支持、返回无图片或 HTTP 失败时抛出可读错误
 * @example
 * const img = await generateImage({ endpoint: 'https://api.openai.com/v1', apiKey: key, model: 'gpt-image-1' }, prompt);
 */
export async function generateImage(config: ImageGenerationConfig, prompt: string): Promise<GeneratedImage> {
    const endpoint = String(config.endpoint || '').trim();
    const model = String(config.model || '').trim();
    if (!endpoint) throw new Error('未配置图片生成端点');
    if (!model) throw new Error('未配置图片生成模型');
    const rawKey = String(config.apiKey || '').trim();
    if (isStoredCiphertext(rawKey)) {
        throw new Error('图片生成密钥处于加密锁定状态，请先在设置中解锁口令');
    }
    const apiKey = usableSecret(rawKey);
    // 自定义请求头同样可能是锁定态密文：必须在发请求前拦截，不能只检查 apiKey。
    for (const [name, value] of Object.entries(config.headers || {})) {
        if (isStoredCiphertext(value)) {
            throw new Error(`图片生成请求头「${name}」处于加密锁定状态，请先在设置中解锁口令`);
        }
    }
    const url = resolveImageEndpoint(endpoint);
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(config.headers || {}),
    };
    if (apiKey && !headers.Authorization) headers.Authorization = `Bearer ${apiKey}`;
    const response = await requestJson(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
            model,
            prompt,
            n: 1,
            size: config.size || '1024x1024',
            response_format: 'b64_json',
        }),
        timeoutMs: 180_000,
    });
    const text = await response.text();
    if (!response.ok) {
        throw new Error(`图片生成失败（HTTP ${response.status}）：${extractError(text)}`);
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new Error('图片生成返回不是 JSON');
    }
    const item = (parsed as { data?: Array<{ b64_json?: string; url?: string }> })?.data?.[0];
    if (!item) throw new Error('图片生成返回为空');
    if (item.b64_json) {
        return { data: base64ToArrayBuffer(item.b64_json), mime: detectMimeFromBase64(item.b64_json) };
    }
    if (item.url) {
        const file = await requestUrl({ url: item.url, method: 'GET' });
        return { data: file.arrayBuffer, mime: detectMimeFromUrl(item.url) };
    }
    throw new Error('图片生成返回既无 b64_json 也无 url');
}

/**
 * 推导 `/images/generations` 端点。
 *
 * 兼容三类配置：Base URL 以 `/v1`、`/v3`、`/api/v3` 结尾，或已是完整图片端点。
 *
 * @param endpoint - 用户配置的端点
 * @returns 实际请求 URL
 * @example
 * resolveImageEndpoint('https://api.openai.com/v1') // 'https://api.openai.com/v1/images/generations'
 */
export function resolveImageEndpoint(endpoint: string): string {
    let base = endpoint.trim().replace(/\/+$/, '');
    if (/\/images\/generations$/i.test(base)) return base;
    base = base.replace(/\/chat\/completions$/i, '');
    if (/\/v\d+(?:\.\d+)?$/i.test(base) || /\/api\/v\d+(?:\.\d+)?$/i.test(base)) {
        return `${base}/images/generations`;
    }
    return `${base}/v1/images/generations`;
}

/** 从错误响应里提取可读消息 */
function extractError(text: string): string {
    try {
        const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
        if (typeof parsed.error === 'string') return parsed.error;
        return parsed.error?.message || parsed.message || text.slice(0, 300);
    } catch {
        return text.slice(0, 300) || '空响应';
    }
}

/** base64 → ArrayBuffer */
function base64ToArrayBuffer(value: string): ArrayBuffer {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
}

/** base64 头识别图片类型 */
function detectMimeFromBase64(value: string): string {
    if (value.startsWith('/9j/')) return 'image/jpeg';
    if (value.startsWith('UklGR')) return 'image/webp';
    return 'image/png';
}

/** URL 扩展名识别图片类型 */
function detectMimeFromUrl(url: string): string {
    const lower = url.toLowerCase();
    if (lower.includes('.jpg') || lower.includes('.jpeg')) return 'image/jpeg';
    if (lower.includes('.webp')) return 'image/webp';
    return 'image/png';
}
