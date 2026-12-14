
import type NovelWriterPlugin from '@/main';
import { computePromptHash } from './prompt-hash';
import { getPromptCache } from './prompt-cache';
import { AI_RETRY_BACKOFF_MS, AI_RATE_LIMIT_WAIT_MS, STREAM_SEMAPHORE_POLL_MS, ZAI_MAX_TOKENS, NOTICE_ERROR, NOTICE_CRITICAL, getTimeoutForModel } from '@/shared/thresholds';
import { calculateTokenBudget, getModelContextWindow, getModelMaxOutput } from '@/shared/token-estimator';
import { resolveProviderSourceType } from '@/shared/model-source';
import { resolveProviderHeaders, resolveThinkingCapability } from '@/shared/provider-ui-model';
import type { ThinkingMode } from '@/shared/task-model';
import type { APIResponse } from './ai-engine';

/**
 * 降级链最多尝试的模型数（含主模型）。
 *
 * 2026-11-28：从「遍历 provider 全部模型」收紧到 4。
 * 实测 opencode provider 有 32 个模型，混有已弃用（410）与地区不可用（403 RegionError）
 * 的条目；逐个撞过去会让用户以为「一直卡在调用」。宁可快速给出明确失败。
 */
const MAX_FALLBACK_MODELS = 4;

import type { Notifier } from '@/shared/types';
import { NOOP_NOTIFIER } from '@/shared/types';
import { performanceMonitor } from '@/services/performance-monitor';
import { notifyMaxTokensClamp } from '@/shared/degradation-notifier';
import { ensureLocalModelCapability } from '@/services/local-model-probe';
import { recordBudgetSnapshot } from '@/shared/budget-telemetry';
import { currentUsageScope, getUsageLedger } from '@/services/usage-ledger';
import { estimateCostYuan, lookupModelPricingWithSource } from '@/shared/model-pricing';
import { buildAuthHeaders, buildChatRequestBody, normalizeApiFormat, parseChatResponse, resolveRequestUrl, type ApiFormat } from '@/shared/api-format';
import { abortableDelay } from '@/shared/abortable';
import { formatApiErrorForDisplay, sanitizeEndpointForDisplay } from '@/shared/api-error-display';
import { resolveUiMessage, uiMessage } from '@/shared/ui-message';
import { createLogger } from '@/shared/logger';
import { resolveRequestApiKey } from '@/shared/ai-credentials';
import { clearPetActivity, markPetActivity } from '@/shared/pet-activity';
import { requestJson } from '@/shared/http-transport';
import { errorMessage, isEncryptedSecret, type AIApiJsonResponse, resolveEndpointSource } from './ai-api-client-shared';
import {
    callAIStream as runCallAIStream,
    callAIAsyncIterator as runCallAIAsyncIterator,
    type AIStreamHost,
} from './ai-api-stream';


const log = createLogger('AiApiClient');

/**
 * 从服务端 400 错误文本里解析 max_tokens 的合法上限。
 *
 * 实测样例（SenseNova）：`field MaxTokens invalid, should be in [1, 65536]`。
 * 只有能拿到明确上限时才降档重试，其余 400 保持原有快速失败语义。
 *
 * @param errorText - 服务端返回的错误正文
 * @returns 上限值；无法解析时返回 null
 *
 * @example
 * ```ts
 * extractServerMaxTokensLimit('{"error":{"message":"field MaxTokens invalid, should be in [1, 65536]"}}');
 * // => 65536
 * ```
 */
export function extractServerMaxTokensLimit(errorText: string): number | null {
    if (!errorText) return null;
    if (!/max_?tokens/i.test(errorText)) return null;
    // 匹配 [1, 65536] 形式的区间，取上界
    const range = errorText.match(/\[\s*\d+\s*,\s*(\d+)\s*\]/);
    if (range) {
        const upper = Number(range[1]);
        if (Number.isFinite(upper) && upper > 0) return upper;
    }
    // 匹配 "must be <= 65536" / "at most 65536" 类表述
    const atMost = errorText.match(/(?:at most|must be\s*<=?|小于等于|最大)\s*(\d+)/i);
    if (atMost) {
        const upper = Number(atMost[1]);
        if (Number.isFinite(upper) && upper > 0) return upper;
    }
    return null;
}


/**
 * 判断流式结果是否缺失 usage（DSH-20261113-25 ④）。
 *
 * 流式主路径（写章/共写/单元写作）的响应不携带 usage 帧，记账若照常
 * status:'ok' + 0 token 会把「未统计」伪装成正常用量。导出为纯函数便于单测。
 *
 * @param result - 模型响应
 * @returns true = 成功但缺 usage（应标记 usageUnavailable）
 *
 * @example
 * ```ts
 * usageUnavailableFor({ content: '正文' }); // => true（流式响应无 usage 帧）
 * usageUnavailableFor({ content: '正文', usage: { prompt: 1, completion: 2, total: 3 } }); // => false
 * ```
 */
export function usageUnavailableFor(result: { usage?: { prompt?: number; completion?: number; total?: number }; error?: string; content?: string }): boolean {
    return !result.usage && !result.error;
}

/**
 * AI API 客户端：并发控制、重试、token 统计与流式/非流式调用。
 *
 * @example
 * ```ts
 * const client = new AIApiClient(plugin);
 * const res = await client.callAI('你是资深网文编辑', '润色这段对话……', 'gpt-4o-mini');
 * if (res.error) console.error(res.error);
 * ```
 */
export class AIApiClient {
    private plugin: NovelWriterPlugin;
    private notifier: Notifier;
    private _sessionTokens = { input: 0, output: 0 };

    private static activeStreams = 0;
    /**
     * 非流式 callAI 的在途请求数（AR77 缺陷 232）。
     *
     * ## 为什么需要
     *
     * `activeStreams` 只统计**流式**请求；非流式 `callAI` 完全不受并发限制。
     * 拆解器的批处理（verify / relations 各并发 4）+ 维度并发（3）× 任务并发（2）
     * 叠加后可能同时打十几个请求，触发云端限流 —— 表现为**所有** AI 请求
     * （包括其他面板的）一起变慢或超时。
     *
     * 实测：366 万字拆解跑到 12% 时，连一个「只回复 ok」的 ping 都 30 秒无响应。
     *
     * 本计数器让非流式请求也走同一套配额。
     */
    private static activeCalls = 0;
    /** 等待配额的非流式请求队列 */
    private static callWaiters: Array<() => void> = [];
    private static readonly MAX_CONCURRENT_DEFAULT = 2;
    // AR77 缺陷 279 / 280：轻量模型的并发上限**保持 4**。
    //
    // ## 279 曾把它提到 8，280 实测推翻
    //
    // 8 并发下的逐请求延迟（sensenova-6.8-flash-lite，同一小 prompt）：
    //
    // | 请求 | 耗时 |
    // |---|---|
    // | 1, 3, 4, 5 | 2.5–2.7 秒 |
    // | 6, 7 | 5.6–5.9 秒 |
    // | 2 | **64.6 秒** |
    // | 8 | 9.9 秒后**失败**（所有模型均不可用） |
    //
    // 服务端在 8 并发时严重排队：单请求延迟从 2.5 秒恶化到 64.6 秒，
    // 且出现失败。提高并发**不会缩短总时间**——只会把延迟堆到个别请求上。
    //
    // 结论：4 是实测的稳定上限。要减少总耗时，只能减少批数或提高单批容量，
    // 而后者的上限由模型输出长度决定（50/批实测会截断）。
    private static readonly MAX_CONCURRENT_LIGHT = 4;
    private static readonly MAX_CONCURRENT_HEAVY = 1;
    private static rateLimitHits = 0;
    private static rateLimitBackoffUntil = 0;

    /**
     * 当前最大并发数。
     *
     * @param modelId - 模型 ID
     * @returns 并发数
     */
    /**
     * 申请一个非流式调用配额（AR77 缺陷 232）。
     *
     * 与流式请求共用 `getMaxConcurrent` 的口径，但用独立计数器：
     * 流式请求生命周期长（边生成边推），与非流式混用一个计数会互相饿死。
     *
     * @param model - 模型名（决定配额上限）
     * @param signal - 取消信号（排队中被取消则直接抛错，不占配额）
     */
    private static async acquireCallSlot(model: string | undefined, signal?: AbortSignal): Promise<void> {
        const limit = AIApiClient.getMaxConcurrent(model || '');
        // 标准信号量：满则排队，release 时唤醒队首。
        // 不在 waiter 里加超时兜底 —— 配额只会因 release 增加，
        // 超时强放会让 activeCalls 超过 limit，失去限流意义。
        while (AIApiClient.activeCalls >= limit) {
            if (signal?.aborted) throw new Error('aborted');
            await new Promise<void>(resolve => {
                AIApiClient.callWaiters.push(resolve);
                // 取消信号：排队期间被取消则自行出队并抛错（不占配额）
                if (signal) {
                    const onAbort = (): void => {
                        const i = AIApiClient.callWaiters.indexOf(resolve);
                        if (i >= 0) AIApiClient.callWaiters.splice(i, 1);
                        resolve();
                    };
                    signal.addEventListener('abort', onAbort, { once: true });
                }
            });
        }
        AIApiClient.activeCalls += 1;
    }

    /**
     * 归还一个非流式调用配额（AR77 缺陷 232）。
     */
    private static releaseCallSlot(): void {
        AIApiClient.activeCalls = Math.max(0, AIApiClient.activeCalls - 1);
        const next = AIApiClient.callWaiters.shift();
        if (next) next();
    }

    /**
     * 按模型名解析并发上限。
     *
     * 轻量模型（flash/mini/nano/haiku/本地 Ollama）允许更多并发，
     * 重型推理模型（reasoner/r1/opus/v4-pro）限 1；
     * 命中限流退避窗口时一律降到 1。
     *
     * @param modelId - 模型标识
     * @returns 允许的并发请求数
     */
    static getMaxConcurrent(modelId: string): number {
        const m = modelId.toLowerCase();
        // v6.3: 本地 Ollama 模型（如 qwen2.5:7b、deepseek-r1:7b）按轻量并发处理
        if (m.includes('qwen2.5') || m.includes('deepseek-r1:7b') || m.includes('ollama')) {
            return AIApiClient.MAX_CONCURRENT_LIGHT;
        }
        if (m.includes('reasoner') || m.includes('r1') || m.includes('opus') || m.includes('v4-pro')) {
            return AIApiClient.MAX_CONCURRENT_HEAVY;
        }
        if (m.includes('flash') || m.includes('mini') || m.includes('nano') || m.includes('haiku') || m.includes('air') || m.includes('1-8')) {
            return AIApiClient.MAX_CONCURRENT_LIGHT;
        }
        if (Date.now() < AIApiClient.rateLimitBackoffUntil) {
            return 1;
        }
        return AIApiClient.MAX_CONCURRENT_DEFAULT;
    }

    private static onRateLimitHit(): void {
        AIApiClient.rateLimitHits++;
        // AR77 缺陷 272：指数退避要**封顶且可恢复**。
        //
        // 真实事故（2026-12-14 拆解）：499 个候选 → 25 批并发请求打满限流，
        // `rateLimitHits` 一路涨到 5+，退避 `2^5 × 2s = 64s` 被截到 60s，
        // 且 `rateLimitBackoffUntil` 从来不清零 —— 直到下一次命中才更新。
        // 结果是并发长期停在 1，2 批请求串行跑了 68.5 秒（正常并发 4 只需 ~35s）。
        //
        // 修法：指数用 `hits - 1`（首次 2s、第二次 4s…最多 30s），
        // 避免一次抖动就把并发锁死一分钟。
        const exponent = Math.min(4, Math.max(0, AIApiClient.rateLimitHits - 1));
        const backoff = Math.min(2_000 * Math.pow(2, exponent), 30_000);
        AIApiClient.rateLimitBackoffUntil = Date.now() + backoff;
        log.warn(`[小说工坊] 速率限制命中 #${AIApiClient.rateLimitHits}，并发降至1，退避 ${backoff}ms`);
    }

    private static onRequestSuccess(): void {
        if (AIApiClient.rateLimitHits > 0) {
            // 连续成功时衰减更快（-1），让并发尽快恢复；
            // 归零时同步清空退避，避免「命中数已恢复但退避仍在」的错位。
            AIApiClient.rateLimitHits = Math.max(0, AIApiClient.rateLimitHits - 1);
            if (AIApiClient.rateLimitHits === 0) {
                AIApiClient.rateLimitBackoffUntil = 0;
            }
        }
    }

    get sessionTokens() { return { ...this._sessionTokens }; }

    /**
     * 重置会话 token 计数。
     */
    resetSessionTokens(): void {
        this._sessionTokens = { input: 0, output: 0 };
    }

    constructor(plugin: NovelWriterPlugin, notifier?: Notifier) {
        this.notifier = notifier || NOOP_NOTIFIER;
        this.plugin = plugin;
    }

    /**
     * 模型输出上限：优先使用用户在「模型覆盖」里配置的值，再回退静态能力表。
     * 只查静态表会把「deepseek-flash」这类自定义模型误判为默认 4096，
     * 导致长实体补全被静默截断。
     */
    private resolveMaxOutput(model: string, endpoint?: string): number {
        try {
            const limits = this.plugin.resolveModelLimits(model, endpoint);
            if (limits && Number.isFinite(limits.maxOutput) && limits.maxOutput > 0) {
                return limits.maxOutput;
            }
        } catch {
            // 插件未初始化时回退静态表
        }
        return getModelMaxOutput(model, resolveEndpointSource(endpoint));
    }

    /**
     * 上下文窗口同样优先使用用户「模型覆盖」。
     * 预算检查若只查静态表，未登记模型会被误判为 32K，长上下文请求被直接拒绝。
     */
    private resolveMaxContext(model: string, endpoint?: string): number {
        try {
            const limits = this.plugin.resolveModelLimits(model, endpoint);
            if (limits && Number.isFinite(limits.maxContext) && limits.maxContext > 0) {
                return limits.maxContext;
            }
        } catch {
            // 插件未初始化时回退静态表
        }
        return getModelContextWindow(model, resolveEndpointSource(endpoint));
    }

    private isDisconnectionError(error: unknown, statusCode?: number): boolean {
        if (statusCode === 500 || statusCode === 502 || statusCode === 503 || statusCode === 504) return true;
        if (statusCode === 408) return true;
        /**
         * 2026-11-28 修真实缺陷：**410 ModelDeprecated 之前被当成「4xx 不可恢复」直接失败**。
         *
         * 实测（生产冒烟）：流式调用降级到 `glm-5.2` 时服务端返回
         * `HTTP 410 ModelDeprecated: Model glm-5.2 has been deprecated. Use glm-5.3 instead.`
         * 这是**换模型就能自愈**的场景——provider 的模型清单里残留了已下线模型名，
         * 而降级链正好命中它，导致整个流式调用失败且不重试。
         *
         * 语义上 410 Gone 与 404 不同：404 是「路径错了」（重试无意义），
         * 410 在这个 API 上是「这个模型没了，请换一个」（降级有意义）。
         * 所以把 410 提到 4xx 拦截之前。
         */
        if (statusCode === 410) return true;
        /**
         * 2026-11-28 补：**403 RegionError 也应降级**。
         *
         * 实测：降级链换到某模型时返回
         * `HTTP 403 RegionError: This model is not available in your country`。
         * 这不是鉴权问题（鉴权失败是 401），而是「这个模型在本地区不提供」——
         * 换一个模型可能可用，所以应当继续降级而不是整体失败。
         *
         * 注意：真正的鉴权 403（invalid api key / forbidden）不该降级——
         * 那种情况换模型也没用，且会白打 N 次请求。
         * 这里只对明确的地区/可用性语义放开。
         */
        if (statusCode === 403) {
            const lower = errorMessage(error).toLowerCase();
            if (/region|country|not available|unsupported|not supported/i.test(lower)) return true;
            return false;
        }
        if (statusCode && statusCode >= 400 && statusCode < 500) return false;
        if (error && typeof error === 'object' && 'name' in error && (error as { name: string }).name === 'AbortError') return true;
        const msg = errorMessage(error).toLowerCase();
        if (msg.includes('fetch failed') || msg.includes('networkerror')
            || msg.includes('timeout') || msg.includes('econnrefused')
            || msg.includes('enotfound') || msg.includes('certificate')
            || msg.includes('ssl') || msg.includes('cloudflare')
            || msg.includes('502 bad gateway')) return true;
        return false;
    }

    /**
     * 网络层不可达（CORS 被拦、DNS 失败、本地服务未启动）。
     * 这类错误在同一端点上重试、切换模型都不会自愈；实测 mock 端点缺 CORS 头时，
     * 3 候选 × 2 模型 × 3 重试 × 降级链会打出 55 次请求，表现就是「一直卡在调用」。
     */
    private isUnreachableError(error: unknown): boolean {
        const msg = errorMessage(error).toLowerCase();
        return msg.includes('failed to fetch') || msg.includes('fetch failed')
            || msg.includes('econnrefused') || msg.includes('enotfound')
            || msg.includes('networkerror');
    }

    private getContinuityGuard(fromModel: string, toModel: string): string {
        return `\n⚠️ **模型切换通知**：因 [${fromModel}] 不可用，当前写作任务已切换至 [${toModel}]。\n请严格延续上文已写内容的**文笔风格、人物语气、情节走向**进行创作，避免风格突变。务必和前文保持无缝衔接。\n`;
    }

    private buildFallbackModels(
        effectiveModel: string,
        availableModels: string[],
        fallbackEnabled: boolean,
        includeAllWhenMissing: boolean = true
    ): string[] {
        const models: string[] = [effectiveModel];
        if (!fallbackEnabled) return models;

        /**
         * 2026-11-28 真实缺陷修复：降级链此前是「整个 provider 模型清单」，不设上限。
         *
         * 实测（生产冒烟）：opencode provider 有 32 个模型，其中混有已弃用（glm-5.2 → 410）
         * 和地区不可用（403 RegionError）的条目。流式调用会逐个撞过去，
         * 每次都要等超时/错误返回，用户体验是「一直卡在调用」。
         *
         * 现在截断到 MAX_FALLBACK_MODELS：主模型 + 最多 3 个备选。
         * 宁可快速给出明确失败，也不要静默尝试 32 次。
         */
        const room = Math.max(0, MAX_FALLBACK_MODELS - 1);
        const others = availableModels.filter(m => m !== effectiveModel);
        if (includeAllWhenMissing && !availableModels.includes(effectiveModel) && availableModels.length > 0) {
            return models.concat(availableModels.slice(0, room));
        }
        return models.concat(others.slice(0, room));
    }

    /** 构造请求体（统一 Ollama 原生 / OpenAI 兼容 / Anthropic Messages / Responses 四种格式） */
    private buildRequestBody(
        isOllamaNative: boolean,
        model: string,
        userPrompt: string,
        systemPrompt: string,
        temperature: number,
        maxTokens: number,
        stream: boolean,
        numCtx?: number  ,
        endpoint?: string,
        thinkingMode?: ThinkingMode,
        thinkingBudget?: number,
        format: ApiFormat = 'openai-chat',
    ): Record<string, unknown> {
        const safeMaxTokens = Math.min(maxTokens, ZAI_MAX_TOKENS);
        if (isOllamaNative) {
            // 未显式指定时按模型画像下发 num_ctx：不传会退回 Ollama 自身的默认窗口
            // （常见 2048/4096），超长 prompt 会被静默截断，表现为「设定丢失」。
            const effectiveNumCtx = numCtx ?? this.resolveMaxContext(model, endpoint);
            const ollamaOptions: Record<string, unknown> = {
                temperature,
                num_predict: safeMaxTokens,
                num_ctx: effectiveNumCtx,
            };
            const body: Record<string, unknown> = {
                model,
                prompt: userPrompt,
                system: systemPrompt,
                stream,
                options: ollamaOptions,
            };
            // Ollama 新版原生 API 支持 think；auto 时不发，交给服务端默认
            if (thinkingMode === 'on' || thinkingMode === 'off') {
                body.think = thinkingMode === 'on';
            }
            return body;
        }

        const thinkingOn = thinkingMode === 'on';
        const body = buildChatRequestBody(format, {
            model,
            systemPrompt,
            userPrompt,
            temperature,
            maxTokens: safeMaxTokens,
            stream,
            thinkingBudget: thinkingOn ? thinkingBudget : undefined,
        });

        // 思考参数只在用户显式开启时下发；auto 交给供应商默认，避免未知端点收到不支持的字段。
        // Anthropic 的 thinking 已由 buildChatRequestBody 按 budget_tokens 规则构造。
        if (thinkingOn && format === 'openai-chat') {
            const thinking = this.buildThinkingPayload(model, endpoint, thinkingBudget);
            if (thinking) Object.assign(body, thinking);
        }
        return body;
    }

    /**
     * 按供应商协议生成思考参数。
     * - OpenAI o 系列：reasoning_effort
     * - 火山/DeepSeek/SenseNova：thinking.type=enabled
     * - 未知供应商：不下发，避免 400
     */
    private buildThinkingPayload(
        model: string,
        endpoint: string | undefined,
        budget: number | undefined,
    ): Record<string, unknown> | null {
        // 下发形态必须与设置页的判定同源：旧实现两套逻辑（UI 说支持、运行时不下发），
        // 用户把强度调到高也看不到任何变化。
        const provider = this.plugin.settings.customProviders?.find(p => p.endpoint === endpoint);
        const capability = resolveThinkingCapability({
            endpoint: endpoint || '',
            apiFormat: provider?.apiFormat,
            sourceType: provider?.sourceType,
        }, model);
        const amount = budget && budget > 0 ? budget : 0;
        if (!capability.supported) return null;
        if (capability.kind === 'reasoning_effort') {
            const lowerEndpoint = (endpoint || '').toLowerCase();
            // OpenCode 只有 low/high/max，没有 medium；按预算落在两档内更安全
            const effort = lowerEndpoint.includes('opencode.ai')
                ? (amount > 8192 ? 'high' : amount > 0 ? 'low' : 'low')
                : amount > 8192 ? 'high' : amount > 2048 ? 'medium' : 'low';
            return { reasoning_effort: effort };
        }
        if (capability.kind === 'thinking') {
            const thinking: Record<string, unknown> = { type: 'enabled' };
            if (amount > 0) thinking.budget_tokens = amount;
            return { thinking };
        }
        return null;
    }

    private async handleRateLimit(currentModel: string, hasMoreModels: boolean, signal?: AbortSignal): Promise<'break' | 'continue' | 'aborted'> {
        AIApiClient.onRateLimitHit();
        if (hasMoreModels) {
            log.info(`[小说工坊] ${currentModel} 被限流，跳过到下一个模型`);
            return 'break';
        }
        if (!(await abortableDelay(AI_RATE_LIMIT_WAIT_MS, signal))) return 'aborted';
        return 'continue';
    }

    private shouldFallback(error: unknown, statusCode: number | undefined, hasMoreModels: boolean): boolean {
        if (!hasMoreModels) return false;
        return this.isDisconnectionError(error, statusCode);
    }

    /**
     * v6.3: 本地模型源（Ollama / LM Studio / vLLM 等）通常无需 API 密钥。
     * 仅当端点被判定为 local 且未配置任何密钥时豁免密钥守卫；云端端点行为完全不变。
     * （此前 callAI / callAIStream 硬性要求 apiKey，导致「本地 Ollama + 空密钥」
     * 这一内置配置下所有非流式 AI 调用都返回「API密钥未配置」，流水线无法运行。）
     */
    /**
     * 按「渠道 + 模型」查单价：同名模型在不同渠道价格不同，不能跨渠道串价。
     *
     * @param model - 记账口径的模型 id
     * @param endpoint - 本次请求端点（缺省用当前渠道）
     * @returns 单价与来源；未配置且无内置参考价时为 null
     */
    private pricingForModel(model: string, endpoint?: string) {
        return lookupModelPricingWithSource(model, this.plugin.settings, {
            allowDefaults: true,
            endpoint: endpoint || this.plugin.settings.apiEndpoint,
        });
    }

    /**
     * 该端点的渠道请求头（内置适配 + 用户自定义）。
     *
     * 非流式与流式两条链路、以及设置页的连通性测试都走这一个来源，
     * 避免出现「测试通过但生成 400」或「非流式正常、流式中断」。
     *
     * @param endpoint - 本次请求端点
     * @returns 请求头
     * @example
     * client.resolveProviderHeaders('https://opencode.ai/zen/v1/chat/completions');
     * // { 'x-opencode-session': 'nw-...' }
     */
    resolveProviderHeaders(endpoint: string | undefined): Record<string, string> {
        const provider = this.plugin.settings.customProviders?.find(p => p.endpoint === endpoint);
        if (!provider) return {};
        return resolveProviderHeaders(provider);
    }

    /**
     * 请求用渠道头：在内置头基础上解密自定义敏感 header。
     *
     * 密文绝不能发给服务端；解密失败直接返回错误，由调用方中止请求。
     *
     * @param endpoint - 请求端点
     * @param allowPrompt - 是否允许弹口令框
     * @returns headers 或错误
     */
    async resolveProviderHeadersForRequest(
        endpoint: string | undefined,
        allowPrompt = true,
    ): Promise<{ headers: Record<string, string>; error?: string }> {
        const headers = this.resolveProviderHeaders(endpoint);
        const provider = this.plugin.settings.customProviders?.find(p => p.endpoint === endpoint);
        if (!provider?.headers) return { headers };
        for (const [name, value] of Object.entries(provider.headers)) {
            if (typeof value !== 'string' || !isEncryptedSecret(value)) continue;
            let decrypted = value;
            try {
                decrypted = allowPrompt
                    ? await this.plugin.decryptKey(value)
                    : await this.plugin.decryptKeyWithoutPrompt(value);
            } catch (e) {
                log.warn('[NovelWriter] Failed to decrypt provider header:', name, e);
            }
            if (isEncryptedSecret(decrypted)) {
                const hasPassword = this.plugin.hasSessionPassword?.() === true;
                return {
                    headers,
                    error: resolveUiMessage(uiMessage(
                        hasPassword ? 'engineMsg.api.headerMismatch' : 'engineMsg.api.headerLocked',
                        hasPassword ? 'Header was encrypted with a different passphrase' : 'Header is locked',
                        { name },
                    )),
                };
            }
            headers[name] = decrypted;
        }
        return { headers };
    }

    /** 该端点所属渠道的思考设置（未设置回落全局） */
    private providerThinking(endpoint: string | undefined): { mode?: 'auto' | 'off' | 'on' | 'deep'; budget?: number } {
        const provider = this.plugin.settings.customProviders?.find(p => p.endpoint === endpoint);
        if (!provider) return {};
        return { ...(this.plugin.settings.providerThinking?.[provider.id] ?? {}) };
    }

    private isKeylessLocalEndpoint(endpoint: string): boolean {
        return this.isLocalEndpoint(endpoint);
    }

    /** 是否本地推理端点（Ollama / LM Studio / vLLM）：本地模型重试代价高，需要单独的容错策略 */
    private isLocalEndpoint(endpoint: string): boolean {
        const provider = this.plugin.settings.customProviders?.find(p => p.endpoint === endpoint);
        return resolveProviderSourceType({
            id: provider?.id || '',
            endpoint,
            sourceType: provider?.sourceType,
        }) === 'local';
    }

    /**
     * 解析端点对应的 API 协议格式。
     * 显式配置优先；旧配置（无 apiFormat）按 openai-chat 处理，保持既有行为。
     */
    private resolveApiFormat(endpoint: string): ApiFormat {
        const provider = this.plugin.settings.customProviders?.find(p => p.endpoint === endpoint);
        if (provider?.apiFormat) return normalizeApiFormat(provider.apiFormat);
        // 未登记格式的 Ollama 原生端点仍走 /api/generate，由 normalizeOllamaEndpoint 处理
        return 'openai-chat';
    }

    /**
     * Ollama 的 OpenAI 兼容层（/v1/chat/completions）会丢弃 num_ctx，
     * 导致本地模型按自身默认窗口截断 prompt，超长上下文静默丢失。
     * 内置本地端点统一改写为原生 /api/generate，让 num_ctx 真正生效。
     * 仅匹配 Ollama 默认端口，避免误伤 LM Studio / vLLM 等其它本地服务。
     */
    private normalizeOllamaEndpoint(endpoint: string): string {
        // 只改写 Ollama：LM Studio/vLLM 等本地 OpenAI 兼容服务没有 /api/generate。
        // 识别依据：provider 标记 apiStyle=ollama / id=ollama，或本地 11434 端口。
        // 无 provider 记录的旧配置（直接填 localhost 端点）保留历史改写行为。
        const provider = this.plugin.settings.customProviders?.find(p => p.endpoint === endpoint);
        let isOllama = provider?.apiStyle === 'ollama' || provider?.id === 'ollama';
        if (!isOllama) {
            try {
                const url = new URL(endpoint);
                isOllama = url.port === '11434' && this.isLocalEndpoint(endpoint);
                if (!provider && this.isLocalEndpoint(endpoint)) {
                    isOllama = true;
                }
            } catch {
                isOllama = false;
            }
        }
        if (!isOllama) return endpoint;
        return endpoint.replace(/\/v1\/chat\/completions\/?$/i, '/api/generate');
    }

    /**
     * 解析实际请求地址。
     * Ollama 原生端点优先改写（需要 num_ctx）；其余按协议格式推导，
     * 兼容历史配置里已写全路径（…/chat/completions）的情况。
     */
    private resolveRequestEndpoint(endpoint: string, format: ApiFormat): string {
        // 方案 C：用户显式填写的「实际请求 URL」优先，所见即所发，不再推导/改写
        const provider = this.plugin.settings.customProviders?.find(p => p.endpoint === endpoint);
        const override = provider?.requestUrlOverride?.trim();
        if (override) return override;
        const ollama = this.normalizeOllamaEndpoint(endpoint);
        if (ollama !== endpoint) return ollama;
        return resolveRequestUrl(endpoint, format);
    }

    /**
     * 请求超时：本地模型（尤其 7B 量化模型 + 长上下文）单次生成常超过 3 分钟，
     * 沿用云端的 120/180s 会在快完成时被中止并触发重试，反而表现为「一直卡住」。
     */
    private resolveTimeout(model: string, endpoint: string): number {
        const base = getTimeoutForModel(model);
        return this.isLocalEndpoint(endpoint) ? Math.max(base, 300_000) : base;
    }

    /** 本地端点只重试 1 次：单次已可能需要数分钟，3 次重试会把等待放大到十几分钟 */
    private resolveMaxRetries(endpoint: string): number {
        return this.isLocalEndpoint(endpoint) ? 1 : (this.plugin.settings.maxApiRetries ?? 3);
    }

    /**
     * 请求前解析真实密钥。
     * 口令未输入/取消时 settings 里保留的是 `aes256…` 密文，直接发给服务端只会得到 401，
     * 并在降级链里重复放大。这里先尝试解密（会复用会话口令，必要时弹一次口令框），
     * 解密失败则返回可读错误，让调用方立即中止。
     */
    private async resolveApiKey(rawKey: string | undefined, allowPrompt = true): Promise<{ key: string; error?: string }> {
        const key = rawKey || '';
        if (!key || !isEncryptedSecret(key)) return { key };

        let decrypted = key;
        try {
            // 后台分析类调用（如情节线解析）不允许弹口令框，未解锁时直接按失败返回
            decrypted = allowPrompt
                ? await this.plugin.decryptKey(key)
                : await this.plugin.decryptKeyWithoutPrompt(key);
        } catch (e) {
            log.warn('[小说工坊] API 密钥解密失败:', e);
        }
        if (isEncryptedSecret(decrypted)) {
            // 已解锁却仍解不开：这条密文用了旧口令或已损坏，再输同一口令也没用（2026-11-17）
            return {
                key: '',
                error: this.plugin.hasSessionPassword?.()
                    ? 'API 密钥口令不匹配：该密钥由旧口令加密或已损坏，请在设置中重新填写该供应商的密钥'
                    : 'API 密钥未解锁：请在口令框中输入加密口令后重试（若已取消，请重新生成建议）',
            };
        }
        return { key: decrypted };
    }

    /**
     * 发起单次非流式调用。
     *
     * @param systemPrompt - 系统提示词
     * @param userPrompt - 用户提示词
     * @param model - 模型标识
     * @param temperature - 采样温度
     * @param maxTokens - 最大 token 数
     * @param options - 配置项
     * @returns 模型返回文本
     */
    async callAI(
        systemPrompt: string,
        userPrompt: string,
        model?: string,
        temperature: number = 0.7,
        maxTokens: number = 4096,
        options?: { isWritingTask?: boolean; signal?: AbortSignal; endpoint?: string; apiKey?: string; disableFallback?: boolean; bypassCache?: boolean; allowKeyPrompt?: boolean; numCtx?: number; thinkingMode?: ThinkingMode; thinkingBudget?: number }
    ): Promise<APIResponse> {
        const startedAt = Date.now();
        // 桌宠：识别「正在跑什么功能」——写作任务 vs 分析/思考任务
        const petKind = options?.isWritingTask ? 'writing' : 'thinking';
        markPetActivity(petKind, 300000);
        let result: APIResponse;
        // AR77 缺陷 232：非流式请求也要受并发配额约束，否则拆解的批处理
        // 会把云端限流打满，连累其他所有 AI 功能。
        await AIApiClient.acquireCallSlot(model, options?.signal);
        try {
            result = await this.callAIInternal(systemPrompt, userPrompt, model, temperature, maxTokens, options);
        } finally {
            AIApiClient.releaseCallSlot();
            clearPetActivity(petKind);
        }
        const scope = currentUsageScope();
        // 费用估算：按记录口径的 model 查用户配置单价（fallback 后的实际模型暂不区分），未配置则不计费
        const usageModel = model || this.plugin.settings.defaultModel || 'gpt-3.5-turbo';
        const pricingInfo = this.pricingForModel(usageModel, options?.endpoint);
        const pricing = pricingInfo?.pricing ?? null;
        const costYuan = estimateCostYuan(pricing, result.usage?.prompt ?? 0, result.usage?.completion ?? 0);
        void getUsageLedger(this.plugin.app).record({
            at: startedAt,
            source: scope.source ?? 'ai',
            project: scope.project,
            stepKey: scope.stepKey,
            model: usageModel,
            promptTokens: result.usage?.prompt ?? 0,
            completionTokens: result.usage?.completion ?? 0,
            totalTokens: result.usage?.total ?? 0,
            durationMs: Date.now() - startedAt,
            status: result.error ? (result.error === 'aborted' ? 'aborted' : 'error') : 'ok',
            error: result.error,
            costYuan: costYuan ?? undefined,
            pricing: pricingInfo ? { ...pricingInfo.pricing, source: pricingInfo.source } : undefined,
        });
        const displayError = result.error && result.error !== 'aborted'
            ? formatApiErrorForDisplay(result.error, { endpoint: options?.endpoint || this.plugin.settings.apiEndpoint })
            : result.error;
        return displayError === result.error ? result : { ...result, error: displayError };
    }

    private async callAIInternal(
        systemPrompt: string,
        userPrompt: string,
        model?: string,
        temperature: number = 0.7,
        maxTokens: number = 4096,
        options?: { isWritingTask?: boolean; signal?: AbortSignal; endpoint?: string; apiKey?: string; disableFallback?: boolean; bypassCache?: boolean; allowKeyPrompt?: boolean; numCtx?: number; thinkingMode?: ThinkingMode; thinkingBudget?: number }
    ): Promise<APIResponse> {
        const effectiveModel = model || this.plugin.settings.defaultModel || 'gpt-3.5-turbo';
        const endpoint = options?.endpoint || this.plugin.settings.apiEndpoint;
        // 密钥解析顺序：显式传入 > settings.apiKey > **当前端点所属供应商的 providerKeys**。
        // 最后一项是必需的兜底：apiKey 只在「切换供应商」时由 ProviderManager 从
        // providerKeys 同步过来，插件重载 / 设置迁移 / 只配置了供应商密钥而没切过供应商时
        // settings.apiKey 会是空串——此时 UI 守卫 hasUsableAiCredentials 能过（它看 providerKeys），
        // 但这里只读 apiKey 就会误报「API密钥未配置」，表现为「明明配了密钥却无法生成」。
        let apiKey = resolveRequestApiKey(this.plugin.settings, endpoint, options?.apiKey);
        // 协议格式决定请求路径/头/解析；Ollama 原生端点由 normalizeOllamaEndpoint 单独改写
        const apiFormat = this.resolveApiFormat(endpoint);
        // 本地 Ollama 的 /v1 兼容层不接收 num_ctx，请求前统一改写为原生端点
        const requestEndpoint = this.resolveRequestEndpoint(endpoint, apiFormat);
        const externalSignal = options?.signal;
        if (externalSignal?.aborted) {
            return { content: '', error: 'aborted' };
        }

        // P0-3: prompt 五元组哈希缓存——命中时跳过 AI 调用（spec p0-api-efficiency-optimization §4.1，决策 D-3/D-6）
        // 创意类调用（随机构思 / 文笔预设）必须显式 bypassCache，否则相同提示词会永远返回同一结果。
        const cacheEnabled = this.plugin.settings.promptCacheEnabled !== false && options?.bypassCache !== true;
        const promptCache = cacheEnabled ? getPromptCache() : null;
        const cacheScope = `${endpoint}|${options?.thinkingMode || ''}|${options?.thinkingBudget || 0}`;
        const cacheKey = promptCache
            ? computePromptHash(systemPrompt, userPrompt, effectiveModel, temperature, maxTokens, cacheScope)
            : '';
        if (promptCache) {
            const cached = promptCache.get(cacheKey);
            if (cached) {
                log.debug('[小说工坊] prompt 缓存命中，跳过 AI 调用');
                // DSH-20261114-08②：缓存键五元组含 model——缓存命中的内容就是
                // 该模型生成的，actualModel 如实补齐（与直调路径形状一致）
                return { ...cached, actualModel: cached.actualModel ?? effectiveModel };
            }
        }

        // 本地未登记模型：首次调用前读取 Ollama /api/show 的真实上下文窗口
        if (endpoint && this.isLocalEndpoint(endpoint)) {
            await ensureLocalModelCapability(endpoint, effectiveModel);
        }

        const modelMaxOutput = this.resolveMaxOutput(effectiveModel, endpoint);
        const safeMaxTokens = Math.min(maxTokens, modelMaxOutput);
        if (maxTokens > modelMaxOutput) {
            log.debug(`[小说工坊] maxTokens ${maxTokens} > ${effectiveModel} 上限 ${modelMaxOutput}，自动截断为 ${safeMaxTokens}`);
        }

        if (!endpoint) {
            this.notifier.showNotice('❌ 请先配置API端点', NOTICE_ERROR);
            return { content: '', error: 'API端点未配置' };
        }
        // 本地 Ollama 无需密钥：跳过解析，避免误报「密钥解密失败」并触发无谓的口令流程
        const keylessEndpoint = this.isKeylessLocalEndpoint(endpoint);
        let resolvedHeaders: Record<string, string> = {};
        if (!apiKey && !keylessEndpoint) {
            this.notifier.showNotice('❌ 请先配置API密钥', NOTICE_ERROR);
            return { content: '', error: 'API密钥未配置' };
        }

        // 密文密钥前置解析：解密失败直接返回可读错误，避免把密文当 Bearer token 发出去
        if (!keylessEndpoint) {
            const resolvedKey = await this.resolveApiKey(apiKey, options?.allowKeyPrompt !== false);
            if (resolvedKey.error) {
                this.notifier.showNotice(`🔒 ${resolvedKey.error}`, NOTICE_ERROR);
                return { content: '', error: resolvedKey.error };
            }
            apiKey = resolvedKey.key;
        }
        const headerResult = await this.resolveProviderHeadersForRequest(endpoint, options?.allowKeyPrompt !== false);
        if (headerResult.error) {
            this.notifier.showNotice(`🔒 ${headerResult.error}`, NOTICE_ERROR);
            return { content: '', error: headerResult.error };
        }
        resolvedHeaders = headerResult.headers;

        let lastError: string | undefined;
        const triedModels: string[] = [];

        if (triedModels.length === 0) {
            const providerName = this.plugin.settings.customProviders?.find(p => p.endpoint === endpoint)?.name || '自定义';
            log.debug(`[小说工坊] callAI → ${providerName} | ${effectiveModel}`);
        }

        const availableModels = this.plugin.settings.availableModels || [];
        const fallbackEnabled = this.plugin.settings.enableAutoModelFallback !== false && options?.disableFallback !== true;
        const isWriting = options?.isWritingTask === true;

        const fallbackModels = this.buildFallbackModels(effectiveModel, availableModels, fallbackEnabled);

        for (const currentModel of fallbackModels) {
            const currentMaxOutput = this.resolveMaxOutput(currentModel, endpoint);
            const currentSafeMaxTokens = Math.min(maxTokens, currentMaxOutput);
            if (maxTokens > currentMaxOutput) {
                log.debug(`[小说工坊] fallback ${currentModel}: maxTokens ${maxTokens} > 上限 ${currentMaxOutput}，截断为 ${currentSafeMaxTokens}`);
                // DSH-20261114-08③：夹紧可见化（60s 去重）
                notifyMaxTokensClamp(maxTokens, currentSafeMaxTokens, currentModel);
            }
            const finalMaxTokens = currentSafeMaxTokens;
            // finish_reason=length 时在模型上限内自动扩容重试一次，避免 4096 静态预算白丢一次生成
            let attemptMaxTokens = finalMaxTokens;
            let expandedForTruncation = false;
            // 思考型模型偶尔把预算全花在 reasoning 上、正文为空但 finish_reason=stop；
            // 这种请求重试同模型（关闭思考）比直接切模型更可能救回来（真实链路实测）。
            let thinkingRetryUsed = false;
            let thinkingExtraAttempts = 0;
            /** 服务端参数越界只降档重试一次，避免死循环 */
            let serverLimitRetried = false;
            /** 降档重试需要额外一次尝试（否则 maxApiRetries=0 时 continue 直接耗尽） */
            let serverLimitExtraAttempts = 0;
            // 渠道级思考强度优先于全局；渠道不支持（本地/未识别）时不下发，避免 400。
            const providerThinking = this.providerThinking(endpoint);
            let attemptThinkingMode: ThinkingMode | undefined = (providerThinking.mode ?? options?.thinkingMode) as ThinkingMode | undefined;
            const providerModel = (this.plugin.settings.customProviders || [])
                .find(provider => provider.endpoint === endpoint);
            if (attemptThinkingMode === 'on' && providerModel) {
                const capability = resolveThinkingCapability(providerModel, currentModel);
                if (!capability.supported) attemptThinkingMode = 'auto';
            }
            const attemptThinkingBudget = providerThinking.budget ?? options?.thinkingBudget;

            const isSwitch = triedModels.length > 0;

            const effectiveSystemPrompt = isSwitch && isWriting
                ? systemPrompt + this.getContinuityGuard(triedModels[triedModels.length - 1], currentModel)
                : systemPrompt;

            if (isSwitch) {
                log.info(`[小说工坊] 🔄 模型切换: ${triedModels[triedModels.length - 1]} → ${currentModel}`);
                this.notifier.showNotice(`⚠️ [${triedModels[triedModels.length - 1]}] 断联，切换至 [${currentModel}] 重试...`, NOTICE_CRITICAL);
            }

            triedModels.push(currentModel);

            if (triedModels.length === 1) {
                const budget = calculateTokenBudget(effectiveSystemPrompt, userPrompt, currentModel, {
                    maxContext: this.resolveMaxContext(currentModel, endpoint),
                    maxOutput: currentMaxOutput,
                });
                recordBudgetSnapshot({
                    source: 'api',
                    model: currentModel,
                    inputTokens: budget.input,
                    availableTokens: budget.available,
                    contextWindow: budget.contextWindow,
                    maxOutput: currentMaxOutput,
                    overBudget: !budget.isSafe,
                });
                if (!budget.isSafe) {
                    log.warn(`[小说工坊] ⚠️ Token预算 — ${currentModel}: 输入~${budget.input}, 可用${budget.available}/${budget.contextWindow}`);
                    if (budget.available < 512) {
                        return { content: '', error: `输入过长(~${budget.input}tokens)，超出${currentModel}窗口，请减少上下文` };
                    }
                }
            }

            // maxApiRetries 语义是「失败后重试次数」：设为 0 表示不重试，但仍必须发起 1 次请求。
            // 旧实现直接把它当循环次数上限，0 时一次都不发、直接返回「重试耗尽」。
            const maxRetries = Math.max(1, this.resolveMaxRetries(endpoint));
            // 本地端点只重试 1 次，但截断扩容不应被重试上限吃掉：单独放宽 1 次
            let truncationExtraAttempts = 0;
            for (let attempt = 0; attempt < maxRetries + truncationExtraAttempts + thinkingExtraAttempts + serverLimitExtraAttempts; attempt++) {
                // 退避/限流等待期间用户可能已取消；signal 已 abort 时 addEventListener
                // 不会补触发，必须在每次尝试入口主动检查，否则会再发一次请求。
                if (externalSignal?.aborted) return { content: '', error: 'aborted' };
                let ac: AbortController | null = null;
                let timer: number | null = null;
                /** 本次尝试是否由内部超时中止（结果未知，不能再自动重发） */
                let attemptTimedOut = false;
                // v6.3: 外部 abort（用户连按 Tab）联动内部 abort，真正中断 fetch。
                // 监听必须存活到响应体读完之后（见下方 finally 解绑），否则「生成中取消」
                // 只能中断建连阶段，无法中断正在读取的响应体。
                const onExternalAbort = () => ac?.abort();
                if (externalSignal) {
                    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
                }
                try {
                    ac = new AbortController();
                    timer = window.setTimeout(() => {
                        attemptTimedOut = true;
                        ac!.abort();
                    }, this.resolveTimeout(currentModel, endpoint));

                    const isOllamaNative = requestEndpoint.includes('/api/generate');

                    const requestBody = this.buildRequestBody(
                        isOllamaNative,
                        currentModel,
                        userPrompt,
                        effectiveSystemPrompt,
                        temperature,
                        attemptMaxTokens,
                        false,
                        options?.numCtx,
                        endpoint,
                        attemptThinkingMode,
                        attemptThinkingBudget,
                        apiFormat,
                    );

                    const perfFetchId = performanceMonitor.start('apiFetch', 'apiCall', undefined, {
                        model: currentModel,
                        endpoint: endpoint.substring(0, 50),
                    });
                    // 2026-11-28 修真实泄漏：请求抛错（网络/取消/超时）会跳过 end()，
                    // 每次失败漏一个 activeMarks 条目，长期会话无界增长。finally 兜底。
                    let response;
                    try {
                        response = await requestJson(requestEndpoint, {
                            headers: {
                                'Content-Type': 'application/json',
                                ...buildAuthHeaders(apiFormat, apiKey),
                                ...resolvedHeaders,
                            },
                            body: JSON.stringify(requestBody),
                            signal: ac.signal,
                        });
                    } finally {
                        performanceMonitor.end(perfFetchId);
                    }

                    window.clearTimeout(timer);
                    timer = null;

                    if (response.status === 429) {
                        const rateLimitResult = await this.handleRateLimit(currentModel, fallbackModels.length > triedModels.length, externalSignal);
                        if (rateLimitResult === 'aborted') return { content: '', error: 'aborted' };
                        if (rateLimitResult === 'break') break;
                        continue;
                    }

                    if (!response.ok) {
                        const errorText = await response.text();
                        log.error(`[小说工坊] API响应错误 - 模型: ${currentModel}, 状态码: ${response.status}, 内容:`, errorText);

                        // 401/403 属于配置问题，重试和切换模型都不会自愈，直接快速失败
                        if (response.status === 401 || response.status === 403) {
                            const authError = `API 密钥无效或无权限 (HTTP ${response.status})：${errorText}`;
                            this.notifier.showNotice('🔒 API 密钥无效或无权限，请检查设置中的密钥', NOTICE_ERROR);
                            return { content: '', error: authError };
                        }

                        // 服务端参数越界（如 `field MaxTokens invalid, should be in [1, 65536]`）：
                        // 用户为自定义供应商配置的 maxOutput 可能高于服务端硬上限（真实事故：
                        // 131072 对 SenseNova 的 65536），resolveMaxOutput 只能夹到用户配置值，
                        // 于是每次调用都被 400 拒绝、整条写作链路不可用。这里解析上限并降档重试一次。
                        if (!serverLimitRetried && !externalSignal?.aborted) {
                            const serverMax = extractServerMaxTokensLimit(errorText);
                            if (serverMax && serverMax < attemptMaxTokens) {
                                serverLimitRetried = true;
                                serverLimitExtraAttempts = 1;
                                log.warn(`[小说工坊] ${currentModel} 服务端 max_tokens 上限 ${serverMax}，从 ${attemptMaxTokens} 降档重试`);
                                notifyMaxTokensClamp(attemptMaxTokens, serverMax, currentModel);
                                attemptMaxTokens = serverMax;
                                continue;
                            }
                        }

                        if (this.shouldFallback(null, response.status, fallbackModels.length > triedModels.length)) {
                            lastError = `HTTP ${response.status} (${currentModel}): ${errorText}`;
                            log.info(`[小说工坊] ${currentModel} 断联 (HTTP ${response.status})，尝试下一个模型`);
                            break;
                        }

                        return { content: '', error: `HTTP ${response.status}: ${errorText}` };
                    }

                    const responseText = await response.text();
                    let data: AIApiJsonResponse;
                    try {
                        data = JSON.parse(responseText) as AIApiJsonResponse;
                    } catch {
                        log.error(`[小说工坊] API 返回非 JSON 响应（模型: ${currentModel}）:`, responseText.slice(0, 500));
                        const isHtml = responseText.includes('<html') || responseText.includes('<!DOCTYPE');
                        const isGateway = responseText.includes('502') || responseText.includes('504') || responseText.includes('Bad Gateway');
                        if ((isHtml || isGateway) && fallbackModels.length > triedModels.length) {
                            lastError = `API 返回非 JSON 响应（${currentModel}）`;
                            log.info(`[小说工坊] ${currentModel} 返回非 JSON（疑似服务端错误），尝试下一个模型`);
                            break;
                        }
                        return { content: '', error: `API 返回格式异常：${responseText.slice(0, 200)}` };
                    }
                    // Ollama /api/generate 响应格式转换：{ model, response, done }
                    // 只有携带 response 字段时才走原生化转换，避免把兼容层返回的
                    // OpenAI 结构误清空。
                    if (isOllamaNative && data.response !== undefined) {
                        const ollamaContent = data.response;
                        if (data.prompt_eval_count !== undefined || data.eval_count !== undefined) {
                            data.usage = {
                                prompt_tokens: data.prompt_eval_count || 0,
                                completion_tokens: data.eval_count || 0,
                                total_tokens: (data.prompt_eval_count || 0) + (data.eval_count || 0)
                            };
                        }
                        // done_reason=length 是 Ollama 原生唯一可靠的截断信号，
                        // 丢弃它会让下游把「被截断」误判成「正常结束」。
                        data.choices = [{
                            message: { content: ollamaContent || '' },
                            finish_reason: data.done_reason === 'length' ? 'length' : 'stop',
                        }];
                    } else if (apiFormat !== 'openai-chat') {
                        // Anthropic Messages / Responses 的结构与 Chat Completions 完全不同，
                        // 统一归一到 choices[0].message.content，下游截断/用量逻辑无需分叉。
                        const parsed = parseChatResponse(apiFormat, data);
                        const usage = (data as { usage?: Record<string, unknown> }).usage;
                        if (usage) {
                            const inputTokens = Number(usage['input_tokens'] ?? usage['input_tokens_count'] ?? 0) || 0;
                            const outputTokens = Number(usage['output_tokens'] ?? 0) || 0;
                            if (inputTokens || outputTokens) {
                                data.usage = {
                                    prompt_tokens: inputTokens,
                                    completion_tokens: outputTokens,
                                    total_tokens: inputTokens + outputTokens,
                                };
                            }
                        }
                        data.choices = [{
                            message: { content: parsed.content },
                            finish_reason: parsed.finishReason === 'length' ? 'length' : 'stop',
                        }];
                    }
                    const content = data.choices?.[0]?.message?.content;
                    // 截断检测：finish_reason=length 说明本次输出被 max_tokens 截断。
                    // 思考型模型（deepseek 系 flash/pro）的思考与正文共用同一预算，
                    // 思考占满时 content 会直接为空——旧实现先判空再判截断，于是
                    // 「预算不足」被误报成「AI返回为空」，重试/切模型都不会自愈。
                    const finishReason = data.choices?.[0]?.finish_reason;
                    const isLengthTruncated = finishReason === 'length' || finishReason === 'max_tokens';
                    if (isLengthTruncated && !expandedForTruncation && attemptMaxTokens < currentMaxOutput) {
                        const nextMaxTokens = Math.min(
                            currentMaxOutput,
                            Math.max(attemptMaxTokens * 2, 8192)
                        );
                        if (nextMaxTokens > attemptMaxTokens) {
                            expandedForTruncation = true;
                            truncationExtraAttempts = 1;
                            log.info(`[小说工坊] ${currentModel} 输出被截断（finish_reason=length${content ? '' : '，正文为空'}），max_tokens ${attemptMaxTokens} → ${nextMaxTokens} 重试`);
                            attemptMaxTokens = nextMaxTokens;
                            continue;
                        }
                    }

                    if (!content) {
                        // 空正文 + 正常结束 + 思考开启：先关思考重试一次（不占用模型切换名额）
                        if (!isLengthTruncated && !thinkingRetryUsed && attemptThinkingMode === 'on') {
                            thinkingRetryUsed = true;
                            thinkingExtraAttempts = 1;
                            attemptThinkingMode = 'off';
                            log.info(`[小说工坊] ${currentModel} 返回空正文（finish_reason=stop，疑似思考占满预算），关闭思考重试一次`);
                            continue;
                        }
                        if (fallbackModels.length > triedModels.length) {
                            lastError = `AI返回为空 (${currentModel})`;
                            log.info(`[小说工坊] ${currentModel} 返回空内容，尝试下一个模型`);
                            break;
                        }
                        return {
                            content: '',
                            error: isLengthTruncated
                                ? `模型输出被 max_tokens=${attemptMaxTokens} 截断且未产出正文（思考占满预算），请提高模型输出上限`
                                : 'AI返回为空',
                        };
                    }

                    if (isLengthTruncated) {
                        log.warn(`[小说工坊] ${currentModel} 输出仍被截断（已达 max_tokens=${attemptMaxTokens}），请提高模型上限或精简提示词`);
                    }

                    const usage = data.usage ? {
                        prompt: data.usage.prompt_tokens ?? 0,
                        completion: data.usage.completion_tokens ?? 0,
                        total: data.usage.total_tokens ?? 0
                    } : undefined;

                    const contentLen = content.length;
                    content.slice(0, 200);
                    log.debug(`[小说工坊] API响应: ${currentModel} | ${contentLen}字 | tok=${usage?.total || '?'}`);

                    if (data.usage) {
                        this._sessionTokens.input += data.usage.prompt_tokens || data.usage.input_tokens || 0;
                        this._sessionTokens.output += data.usage.completion_tokens || data.usage.output_tokens || 0;
                    }

                    if (isSwitch) {
                        log.info(`[小说工坊] ✅ 模型切换成功: ${currentModel}`);
                        this.notifier.showNotice(`✅ 已切换至 [${currentModel}] 并成功返回内容`, NOTICE_CRITICAL);
                    }

                    // P0-3: 成功响应写入缓存（error 响应不会走到此分支，天然不污染缓存）
                    if (promptCache) {
                        promptCache.set(cacheKey, { content, usage, finishReason: isLengthTruncated ? 'length' : 'stop' }, currentModel);
                    }

                    // DSH-20261114-08②：实际落笔模型随响应带回（跨模型回退后成稿可追溯）
                    return { content, usage, finishReason: isLengthTruncated ? 'length' : 'stop', actualModel: currentModel };
                } catch (error: unknown) {
                    // v6.3: 外部取消优先于断联判定——AbortError 在 isDisconnectionError 中同属
                    // 「断联」特征，若先走回退分支，用户取消会被误判为断联并切换到其他模型继续生成。
                    if (externalSignal?.aborted) {
                        return { content: '', error: 'aborted' };
                    }
                    if (attemptTimedOut) {
                        // 内部超时只代表「不知道服务端是否已生成并计费」，自动重发/切模型
                        // 会再打一整份 prompt；返回明确超时错误，由用户决定是否重试。
                        return {
                            content: '',
                            error: resolveUiMessage(uiMessage(
                                'engineMsg.api.timeoutUnknown',
                                '',
                                { model: currentModel },
                            )),
                        };
                    }
                    if (this.isUnreachableError(error)) {
                        const msg = errorMessage(error) || '网络不可达';
                        log.error(`[小说工坊] ${sanitizeEndpointForDisplay(endpoint)} 无法连接，停止重试: ${msg}`);
                        return { content: '', error: `无法连接模型服务（${sanitizeEndpointForDisplay(endpoint)}）：${msg}` };
                    }
                    if (this.shouldFallback(error, undefined, fallbackModels.length > triedModels.length)) {
                        lastError = errorMessage(error) || '网络错误';
                        log.info(`[小说工坊] ${currentModel} 网络断联: ${lastError}`);
                        break;
                    }

                    if (attempt < 2) {
                        const base = AI_RETRY_BACKOFF_MS * Math.pow(2, attempt);
                        const backoff = Math.min(base, 30_000);
                        const jitter = Math.random() * backoff * 0.5;
                        if (!(await abortableDelay(backoff + jitter, externalSignal))) {
                            return { content: '', error: 'aborted' };
                        }
                    } else {
                        lastError = errorMessage(error) || '网络错误';
                    }
                } finally {
                    // v6.3: 解绑放在 finally，保证取消联动覆盖整个请求生命周期（含响应体读取）
                    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
                    if (timer) {
                        window.clearTimeout(timer);
                        timer = null;
                    }
                    ac = null;
                }
            }
        }

        const msg = fallbackModels.length > 1
            ? `所有模型均不可用（已尝试: ${triedModels.join(', ')}），最后错误: ${lastError || '未知'}`
            : (lastError || '重试耗尽');
        return { content: '', error: msg };
    }


    /** 获取一个流式并发槽；返回幂等 release。 */
    private async acquireStreamSlot(modelId: string, signal?: AbortSignal): Promise<() => void> {
        const maxConcurrent = AIApiClient.getMaxConcurrent(modelId);
        while (AIApiClient.activeStreams >= maxConcurrent) {
            if (signal?.aborted) throw new Error('aborted');
            await new Promise(r => window.setTimeout(r, STREAM_SEMAPHORE_POLL_MS));
        }
        if (signal?.aborted) throw new Error('aborted');
        AIApiClient.activeStreams++;
        let released = false;
        return () => {
            if (!released) {
                released = true;
                AIApiClient.activeStreams--;
            }
        };
    }

    /**
     * 流式调用（原生 SSE，失败时降级到模拟流/完整响应）。
     *
     * 实现在 `ai-api-stream.ts`；这里只做委托，保持公开 API 与并发槽状态仍在客户端。
     *
     * @param systemPrompt - 系统提示词
     * @param userPrompt - 用户提示词
     * @param model - 模型标识
     * @param temperature - 采样温度
     * @param maxTokens - 最大 token 数
     * @param onChunk - 流式分片回调
     * @param options - 调用选项（端点、密钥、思考模式等）
     * @returns 完整文本
     */
    async callAIStream(
        systemPrompt: string,
        userPrompt: string,
        model?: string,
        temperature: number = 0.7,
        maxTokens: number = 4096,
        onChunk?: (text: string, done: boolean) => void,
        options?: { isWritingTask?: boolean; signal?: AbortSignal; endpoint?: string; apiKey?: string; disableFallback?: boolean; allowKeyPrompt?: boolean; numCtx?: number; thinkingMode?: ThinkingMode; thinkingBudget?: number }
    ): Promise<APIResponse> {
        const startedAt = Date.now();
        const result = await runCallAIStream(this.streamHost, systemPrompt, userPrompt, model, temperature, maxTokens, onChunk, options);
        const scope = currentUsageScope();
        // 费用估算：按记录口径的 model 查用户配置单价（fallback 后的实际模型暂不区分），未配置则不计费
        const usageModel = model || this.plugin.settings.defaultModel || 'gpt-3.5-turbo';
        const pricingInfo = this.pricingForModel(usageModel, options?.endpoint);
        const pricing = pricingInfo?.pricing ?? null;
        const costYuan = estimateCostYuan(pricing, result.usage?.prompt ?? 0, result.usage?.completion ?? 0);
        void getUsageLedger(this.plugin.app).record({
            at: startedAt,
            source: scope.source ?? 'ai',
            project: scope.project,
            stepKey: scope.stepKey,
            model: usageModel,
            promptTokens: result.usage?.prompt ?? 0,
            completionTokens: result.usage?.completion ?? 0,
            totalTokens: result.usage?.total ?? 0,
            durationMs: Date.now() - startedAt,
            status: result.error ? (result.error === 'aborted' ? 'aborted' : 'error') : 'ok',
            error: result.error,
            usageUnavailable: usageUnavailableFor(result),
            costYuan: costYuan ?? undefined,
            pricing: pricingInfo ? { ...pricingInfo.pricing, source: pricingInfo.source } : undefined,
        });
        const displayError = result.error && result.error !== 'aborted'
            ? formatApiErrorForDisplay(result.error, { endpoint: options?.endpoint || this.plugin.settings.apiEndpoint })
            : result.error;
        return displayError === result.error ? result : { ...result, error: displayError };
    }

    /**
     * 流式调用（异步迭代器，逐块 yield 文本）。
     *
     * @param systemPrompt - 系统提示词
     * @param userPrompt - 用户提示词
     * @param model - 模型标识
     * @param temperature - 采样温度
     * @param maxTokens - 最大 token 数
     * @param options - 调用选项
     * @returns 逐块产出文本，最终返回完整响应
     */
    async *callAIAsyncIterator(
        systemPrompt: string,
        userPrompt: string,
        model?: string,
        temperature: number = 0.7,
        maxTokens: number = 4096,
        options?: { isWritingTask?: boolean; signal?: AbortSignal; endpoint?: string; apiKey?: string; disableFallback?: boolean; forceSimulated?: boolean; allowKeyPrompt?: boolean; numCtx?: number; thinkingMode?: ThinkingMode; thinkingBudget?: number }
    ): AsyncGenerator<string, APIResponse, unknown> {
        const startedAt = Date.now();
        const result = yield* runCallAIAsyncIterator(this.streamHost, systemPrompt, userPrompt, model, temperature, maxTokens, options);
        const scope = currentUsageScope();
        // 费用估算：按记录口径的 model 查用户配置单价（fallback 后的实际模型暂不区分），未配置则不计费
        const usageModel = model || this.plugin.settings.defaultModel || 'gpt-3.5-turbo';
        const pricingInfo = this.pricingForModel(usageModel, options?.endpoint);
        const pricing = pricingInfo?.pricing ?? null;
        const costYuan = estimateCostYuan(pricing, result.usage?.prompt ?? 0, result.usage?.completion ?? 0);
        void getUsageLedger(this.plugin.app).record({
            at: startedAt,
            source: scope.source ?? 'ai',
            project: scope.project,
            stepKey: scope.stepKey,
            model: usageModel,
            promptTokens: result.usage?.prompt ?? 0,
            completionTokens: result.usage?.completion ?? 0,
            totalTokens: result.usage?.total ?? 0,
            durationMs: Date.now() - startedAt,
            status: result.error ? (result.error === 'aborted' ? 'aborted' : 'error') : 'ok',
            error: result.error,
            usageUnavailable: usageUnavailableFor(result),
            costYuan: costYuan ?? undefined,
            pricing: pricingInfo ? { ...pricingInfo.pricing, source: pricingInfo.source } : undefined,
        });
        const displayError = result.error && result.error !== 'aborted'
            ? formatApiErrorForDisplay(result.error, { endpoint: options?.endpoint || this.plugin.settings.apiEndpoint })
            : result.error;
        return displayError === result.error ? result : { ...result, error: displayError };
    }

    /** 流式模块的宿主视图；运行期就是本实例，私有成员在 JS 中仍是普通属性。 */
    private get streamHost(): AIStreamHost {
        return this as unknown as AIStreamHost;
    }
}
