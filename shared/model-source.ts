/**
 * model-source.ts — 模型源类型定义与解析
 *
 * v4.11 架构底座：统一「云端 / 本地」模型源抽象。
 * cloud=云端 API（豆包/Gemini/DeepSeek/SenseNova），
 * local=本地推理服务（Ollama / LM Studio / vLLM 等 OpenAI 兼容端点）。
 */

/** 模型源类型：cloud=云端 API，local=本地推理服务 */
export type ModelSourceType = 'cloud' | 'local';

/** 模型源类型的最小描述（用于解析，避免引入 CustomProvider 完整类型） */
export interface ModelSourceLike {
    id: string;
    endpoint: string;
    sourceType?: ModelSourceType;
}

/**
 * 解析模型源类型。
 * 优先使用显式 sourceType 字段；旧数据缺失时按 id/endpoint 启发式兜底，保证向后兼容。
 * @param provider - 提供方
  * @returns ModelSourceType 实例
 */
/**
 * 端点是否指向本机/私网（provider 未显式声明 sourceType 时的启发式）。
 *
 * 2026-11-28 修真实缺陷（判定口径漂移）：api-connectivity-service 原来自带一个
 * 只认 localhost/127.0.0.1/0.0.0.0/::1 的 isLocalEndpoint，而本文件认私网段：
 * 192.168.1.8:11434 的 Ollama 在拆解链路判 local、在连通性探测判 cloud，
 * 后者因「无 key」直接报错。两个调用方现共用本函数，口径唯一。
 *
 * @param endpoint - 端点 URL（允许无协议前缀）
 * @returns 是否本机/私网端点
 * @example
 * isPrivateNetworkEndpoint('http://192.168.1.8:11434/v1') // true
 * isPrivateNetworkEndpoint('https://api.example.com/v1') // false
 */
export function isPrivateNetworkEndpoint(endpoint: string): boolean {
    const raw = String(endpoint || '').toLowerCase().trim();
    if (!raw) return false;
    const hostPort = (raw.includes('://') ? raw.split('://')[1] : raw).split('/')[0];
    const host = hostPort.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
    if (!host) return false;
    return (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '0.0.0.0' ||
        host === '::1' ||
        host.endsWith('.local') ||
        /^10\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    );
}

export function resolveProviderSourceType(provider: ModelSourceLike): ModelSourceType {
    if (provider.sourceType === 'local' || provider.sourceType === 'cloud') {
        return provider.sourceType;
    }
    return provider.id === 'ollama' || isPrivateNetworkEndpoint(provider.endpoint) ? 'local' : 'cloud';
}

/**
 * 模型名是否像本地推理模型。
 *
 * 用于「LLM 增强必须云端」这类硬约束：即使模型没有登记在 provider 里，
 * 也能识别 `deepseek-r1:7b`、`ollama/llama3`、`localhost:11434/...` 这类写法。
 *
 * @param model - 模型名
 * @returns 像本地模型返回 true
 */
export function looksLikeLocalModelName(model: string): boolean {
    const name = String(model || '').toLowerCase();
    if (!name) return false;
    if (/ollama|lmstudio|llama\s*\.?cpp|vllm|text-generation-webui/.test(name)) return true;
    if (/localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|:11434/.test(name)) return true;
    // `xxx:7b` / `xxx:13b` / `xxx:70b-instruct`：Ollama 的尺寸标签
    return /:\d+(?:\.\d+)?b(?:[-_.]|$)/.test(name);
}

/** 可参与 LLM 增强的云端模型选项 */
export interface CloudModelOption {
    model: string;
    providerId: string;
    providerName: string;
    endpoint: string;
    apiKey: string;
}

/** listCloudLlmModels 的入参（只依赖设置里的 provider 快照） */
export interface CloudModelSettings {
    customProviders?: Array<{
        id: string;
        name?: string;
        endpoint: string;
        sourceType?: ModelSourceType;
        models?: string[];
        disabledModels?: string[];
    }>;
    providerKeys?: Record<string, string>;
}

/**
 * 列出可用于「LLM 增强」的云端模型。
 *
 * 拆分用途：
 * - 向量模型（bge-m3）必须本地，属于 embedding，不走这里；
 * - LLM 增强要求严格 JSON 结构化输出，只能用云端模型，本地模型会被
 *   provider sourceType 与模型名启发式双重排除。
 *
 * @param settings - 设置快照
 * @returns 云端模型选项（按 provider 名、模型名排序，同模型去重）
 */
export function listCloudLlmModels(settings: CloudModelSettings): CloudModelOption[] {
    const options: CloudModelOption[] = [];
    const seen = new Set<string>();
    for (const provider of settings.customProviders || []) {
        if (resolveProviderSourceType(provider) !== 'cloud') continue;
        const disabled = new Set(provider.disabledModels || []);
        for (const model of provider.models || []) {
            const id = String(model || '').trim();
            if (!id || disabled.has(id) || looksLikeLocalModelName(id) || seen.has(id)) continue;
            seen.add(id);
            options.push({
                model: id,
                providerId: provider.id,
                providerName: provider.name || provider.id,
                endpoint: provider.endpoint,
                apiKey: settings.providerKeys?.[provider.id] || '',
            });
        }
    }
    return options.sort((a, b) => (
        a.providerName.localeCompare(b.providerName) || a.model.localeCompare(b.model)
    ));
}

/**
 * 按关键词过滤云端模型选项（供应商名 + 模型名，大小写不敏感）。
 *
 * @param options - 云端模型选项
 * @param keyword - 搜索词；空串返回原数组
 * @returns 过滤后的选项
 */
export function filterCloudModels(options: CloudModelOption[], keyword: string): CloudModelOption[] {
    const kw = String(keyword || '').trim().toLowerCase();
    if (!kw) return options;
    return options.filter(option => (
        `${option.providerName} ${option.model}`.toLowerCase().includes(kw)
    ));
}
