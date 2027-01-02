/**
 * llm-enhancer.ts — LLM 增强拆解器
 *
 * 作为纯统计拆解的可选补充层，调用大模型对各维度结果做语义提炼。
 *
 * 设计原则：
 * - 默认不启用，由设置面板的 llmEnabled 开关控制
 * - 失败时优雅降级到纯统计结果（返回 existingResult）
 * - 不修改纯统计流程的任何核心逻辑
 * - 通过 LLMCaller 接口与具体 AI 引擎解耦，便于单元测试
 *
 * 使用方式：
 *   const enhancer = new LLMEnhancer(aiEngine, { llmModel: 'deepseek-r1:7b' });
 *   const result = await enhancer.enhanceWithLLM({ dimension: 'personality', text, existingResult });
 *   if (result.success && result.data) { ... }
 */

import type { GenreConfig } from './genre/types';
import {
    getDimensionPrompt,
    type LLMEnhanceDimension,
    buildTitleAliasPrompt,
    buildRelationTypePrompt,
    buildForeshadowTypePrompt,
    buildEntityMiningPrompt,
    buildTechniqueVerifyPrompt,
    buildWorldbuildingMinePrompt,
    buildWorldbuildingClassifyPrompt,
    buildGenreCorpusCuratePrompt,
    buildCommercialReviewPrompt,
    buildRhythmReviewPrompt,
    buildQualityDimensionReviewPrompt,
    buildShowTellReviewPrompt,
    buildStructureOrderReviewPrompt,
    buildCharacterVerifyPromptWithEvidence,
    buildAliasPairPrompt,
    buildGenderVerifyPrompt,
    buildCharacterPersonalityPrompt,
    buildCompoundWordPrompt,
    type AliasPairResult,
    type CharacterVerifyResult,
    type TitleAliasResult,
    type CompoundWordResult,
} from './llm-prompts';
import type { CharacterCandidate, AnalysisSuggestion } from './types/analysis-suggestion';
import { createLogger } from '@/shared/logger';
import { extractCandidateEvidence } from '@/shared/character-evidence';
import { admitVerdict } from '@/shared/verdict-signals';
import { splitSentenceSpans } from '@/shared/text-utils';
import { getDegradationNotifier } from '@/shared/degradation-notifier';


const log = createLogger('LlmEnhancer');
/** 降级标记 Symbol：enhanceResult 降级时附加在结果对象上，调用方可检查感知 */
export const LLM_DEGRADED = Symbol('llm_degraded');

/**
 * 等距采样 ≤max 条（首/中/尾），保持原有顺序、去重（AR77 缺陷 345）。
 *
 * @param items - 原始列表
 * @param max - 最多返回条数
 * @returns 均匀采样后的列表
 */
function sampleEvenly(items: string[], max: number): string[] {
    const uniq = Array.from(new Set(items));
    if (uniq.length <= max) return uniq;
    if (max === 1) return [uniq[0]];
    const picked: string[] = [];
    for (let k = 0; k < max; k += 1) {
        picked.push(uniq[Math.round((k / (max - 1)) * (uniq.length - 1))]);
    }
    return Array.from(new Set(picked));
}

/**
 * 已上报过降级的维度。
 *
 * 放在模块级而非实例级：增强器可能每章新建实例，
 * 实例级去重会让同一维度每章弹一次 Notice（用户会以为反复出问题）。
 */
const notifiedDegradations = new Set<string>();

/**
 * 重置降级上报去重状态。
 *
 * 仅用于测试：模块级去重会跨用例累积，测试需要独立起点。
 */
export function resetDegradationNoticeStateForTest(): void {
    notifiedDegradations.clear();
}

/**
 * LLMCallOptions 类型定义。
 */
export interface LLMCallOptions {
    endpoint?: string;
    apiKey?: string;
    disableFallback?: boolean;
    /**
     * 本地模型被拒标记（2026-11-25）。
     *
     * LLM 增强要求严格 JSON 结构化输出，本地 7B 级模型成功率低且会长时间占用主线程
     * （Ollama 单请求串行）。`resolveLlmCallOptions` 检测到本地模型时置 true，
     * 调用方据此跳过增强、不发请求。
     *
     * 注意与向量模型区分：`vectorModel`（bge-m3 等）用本地是**正确**的 ——
     * embedding 是轻量 HTTP 调用、不要求结构化输出。
     */
    localModelRejected?: boolean;
    /** 取消信号：拆解任务取消时中止在途 LLM 请求 */
    signal?: AbortSignal;
}

/**
 * LLM 调用器接口。
 * AIEngine 天然实现该接口（callAI 方法签名兼容），测试时可注入 mock。
 */
export interface LLMCaller {
    callAI(
        systemPrompt: string,
        userPrompt: string,
        model?: string,
        temperature?: number,
        maxTokens?: number,
        options?: LLMCallOptions,
    ): Promise<{ content: string; error?: string }>;
}

/** enhanceWithLLM 入参 */
export interface LLMEnhanceContext {
    /** 维度名 */
    dimension: LLMEnhanceDimension;
    /** 上下文摘要文本（建议 200-500 字） */
    text: string;
    /** 题材配置（可选，目前仅 genre 维度使用） */
    genreConfig?: GenreConfig;
    /** 纯统计结果（可选，LLM 参考 + 降级兜底） */
    existingResult?: unknown;
    /** 取消信号（与 callOptions.signal 合并） */
    signal?: AbortSignal;
}

/** enhanceWithLLM 出参（泛型 T 默认 unknown，调用方可指定具体类型） */
export interface LLMEnhanceResult<T = unknown> {
    /** 维度名 */
    dimension: LLMEnhanceDimension;
    /** 是否成功（LLM 返回了可解析的 JSON） */
    success: boolean;
    /** LLM 提炼的数据（success=true 时有效） */
    data?: T;
    /** 是否使用了降级（LLM 失败时返回 existingResult） */
    fallbackUsed: boolean;
    /** 降级时的兜底数据（即 existingResult） */
    fallbackData?: unknown;
    /** 错误信息（success=false 时有效） */
    error?: string;
}

/** LLMEnhancer 构造选项 */
export interface LLMEnhancerOptions {
    /** LLM 模型名（不传则使用 caller 默认模型） */
    llmModel?: string;
    /** 温度（默认 0.3，低温度保证结构化输出稳定） */
    temperature?: number;
    /** 最大 tokens（默认 2048） */
    maxTokens?: number;
    /** 供应商路由选项：本地模型拆解时传 endpoint/apiKey，禁止回退云端 */
    callOptions?: LLMCallOptions;
    /**
     * 角色校验的批级进度回调（AR77 缺陷 281）。
     *
     * 每次有一批（成功或失败）结束时调用。上层据此把进度从 96% 推进到 98%，
     * 并让 `lastProgressAt` 随进度刷新 —— 否则 58 批跑 14 分钟期间界面完全静止，
     * watchdog 的 STALL_TIMEOUT 也无法区分「在跑」与「卡死」。
     *
     * @param done - 已完成的批数（含失败）
     * @param total - 总批数
     * @param failed - 其中失败的批数
     * @param elapsedMs - 从校验开始到现在的毫秒数
     */
    onVerifyProgress?: (done: number, total: number, failed: number, elapsedMs: number) => void;
    /**
     * LLM 活动回调（AR77 缺陷 344）。
     *
     * 每次发起 LLM 调用前触发。verifyCharactersWithLLM 之后还有大量 LLM 阶段
     * （别名判定/复合词/关系复核/性格复核/性别复核/向量前标记等），它们不走
     * onVerifyProgress、也不发 progress 事件 → 调度器的 `lastProgressAt` 不前进
     * → 连续 15 分钟 STALL_TIMEOUT 会把正在工作的任务判「死锁」并 abort
     * （实测 task_my0phcvz_wpbpab84：06:41 校验结束 → 06:57 被以 aborted 杀掉，
     * 期间实际完成了 69 次 LLM 调用）。调度器用它在每次 LLM 调用时刷新停滞计时。
     */
    onLlmActivity?: () => void;
    /**
     * 当前题材语料参照（AR77 缺陷 358）：`buildGenreCorpusReference(genreId)` 的产物。
     *
     * 注入后 `verifyCharactersWithLLM` 的 prompt 会带上「语料里的种族/境界/势力/器物名词
     * 不是人名」的提示，防西幻 巨龙/精灵、修仙 紫府/万象 被当成人名放行。
     * 为空时 verify prompt 与旧行为一致。
     */
    genreReference?: string;
}

/** 默认温度：低温度保证结构化输出稳定 */
const DEFAULT_TEMPERATURE = 0.3;
const DEFAULT_MAX_TOKENS = 2048;

/**
 * 语义别名判定系统提示（AR77 缺陷 326，345 补判据 6/7）。
 *
 * 345 的两条新判据来自真实误判：
 * - 「“我觉得就叫北冥至尊！”厄孔至尊连道。」——这是**提议称号**的句子
 *   （厄孔至尊在给北冥起名），旧 prompt 下模型判 北冥↔厄孔至尊 samePerson=true 0.8；
 * - 「北冥，这位就是厄孔至尊。」「厄孔至尊和北冥都看向四周。」——两人各自作为
 *   独立人物互动，只是同句共现，不是同一人。
 */
const SEMANTIC_ALIAS_SYSTEM_PROMPT = `你是一个中文小说实体消歧专家。给定若干「名字A / 名字B」组合，以及它们在原文中出现的句子片段（通常含「道号/本名/名叫/称呼/自称」等线索），判断两个名字**是否指同一个人物角色**。

## 什么算同一个人

- 一个是另一个的道号、外号、别称、本名、尊称（如「纪宁，道号北冥」→ 同一人；「我叫苏尤姬，一般称呼我火仙子」→ 同一人；「白叔就是一头神兽，名为白水泽」→ 同一人）
- 别名/尊称/简称

## 什么不算

1. 句子只是并列提到两个人（如「父亲叫纪一川，母亲就叫尉迟雪」→ 两人不是同一人）
2. 只是师徒/兄弟/亲属关系
3. 只是同名/同姓/同族
4. 名字出现在物品/功法/地名里（如「北冥剑」不是人）
5. 描述性修饰（「白袍」= 白袍纪宁/白袍鸿然/白袍少年）不是固定称呼，不算别名
6. 句子是某人提议/称呼把另一个角色叫作某个称号（如「我觉得就叫北冥至尊！」厄孔至尊连道）→ 这只是提议的称号，不代表句子里出现的两个名字是同一个人
7. 候选对的两条证据里，两个人各自作为独立人物与其他角色互动（如「北冥，这位就是厄孔至尊」「厄孔至尊和北冥都看向四周」）→ 不同人
8. 同号异称 / 形近异写 = 同一人（AR77 缺陷 350）：两个名字共享同一个专名（号），只是后面的称谓不同（如 金钟老祖 / 金钟天仙 / 金钟夭仙），或只是形近字异写（「夭仙」≈「天仙」），且各自证据显示处于同一势力、同一批人物同一档位 → 判 samePerson=true（0.8+）。只是共享泛称后缀而专名不同（玄机老祖 vs 金钟老祖、通合天仙 vs 金钟天仙、天一道君 vs 孔撒道君）→ 仍是不同人。

## 输出要求

只输出 JSON 数组，每项：
- shortName: 名字A（原样返回）
- longName: 名字B（原样返回）
- samePerson: true / false
- confidence: 0-1
- reason: 不超过 30 字
- aliasKind: "道号" | "绰号" | "尊称" | "本名" | "简称" | "无"（samePerson=false 时填 "无"）

**每个组合都必须有一项输出，不要遗漏。**`;

/** 角色校验每批候选数 */
const VERIFY_BATCH_SIZE = 20;
/**
 * 链式别名复核采纳：多信号准入（`admitVerdict('alias', ...)`）——
 * 置信度 × 0.6 + 证据（同句共现句数/3 × 0.5 + 两名全文出现次数对数 × 0.5）× 0.25
 * + 一致性 × 0.15；硬下限 0.35、综合门槛 0.5（VERDICT_THRESHOLDS.alias）。
 * 不再用单点 `confidence >= 0.5` 拍板；共现句数是这条通道天然拿到的证据强弱信号。
 */
// AR77 缺陷 283：紧凑输出格式（去掉 reason）实测不可行，维持 20/批。
//
// 实测（2026-12-14，sensenova-6.8-flash-lite）：
//   原格式 20 个/批：36.5 秒，20/20 条返回，碎片全部判 0.05
//   紧凑格式 50 个/批（{name,isCharacter} 无 reason）：72.6 秒，50/50 条返回，
//   但 **夏皇（出场 1116 次的主角级角色）被误判 false**。
//
// 结论：紧凑格式省了 token 但牺牲了准确率——「夏皇」这种高频真名被误判，
// 说明模型在 50 个候选+短输出下的注意力分配变了。
// 维持 20/批 + 完整字段（含 reason），不为了吞吐牺牲正确性。
/**
 * 角色校验的并发批数（AR77 缺陷 230）。
 *
 * 旧实现串行 await 每一批：922 个角色 / 20 = 47 批 × 单批 7.6 秒 ≈ 6 分钟，
 * 用户看到的是「拆解卡死」。改为并发 4 批后同样工作量压到约 1/4 墙钟时间。
 *
 * 4 的选择：云端 API 通常按并发限流，4 是保守值；再高容易触发 429。
 * 每批之间仍有独立错误处理（单批失败只降级该批）。
 *
 * AR77 缺陷 278：提到 8 并发。
 *
 * 实测（2026-12-14，sensenova-6.8-flash-lite）：8 个并发请求全部成功、
 * 总耗时 15.4 秒（串行应约 16 秒），服务端不拒绝。
 *
 * 为什么必须提：全量送审 1159 个候选 = 58 批。
 * - 并发 4：15 轮 × 36s ≈ 9 分钟 —— 撞 15 分钟 watchdog，加上其他阶段必然超时
 * - 并发 8：8 轮 × 36s ≈ 5 分钟 —— 留足余量
 *
 * 每批上限仍是 20（50 一批实测 180 秒且全部返回 0.5，模型输出被截断）。
 */
const VERIFY_CONCURRENCY = 4;
/**
 * LLM 明确否定的判据阈值（AR77 缺陷 167）。
 *
 * LLM 给出低于此值的 `isCharacter` 视为「判定不是角色」，此时**不做统计加权**
 * ——否则高出场次数的伪角色（势力名/界域名）会被统计置信度拉回阈值之上。
 * 注：人名校验已改用证据式 prompt（buildCharacterVerifyPromptWithEvidence）。
 *
 * 2027-01-02 复核：本阈值**不是准入阈值**，而是「明确否定 → 不走统计加权」
 * 与「高频被否 → 是否值得复判」的分界，语义上不能改为多信号（否定不能被
 * 频次/证据分救回），故保留单点。
 */
const VERIFY_NEGATIVE_THRESHOLD = 0.3;
/** 称号抽取每批角色数 */
const TITLE_BATCH_SIZE = 8;
/** 关系判定每批角色对数（16 对 ≈ 32 个名字 + 上下文，输出量可控） */
const RELATION_BATCH_SIZE = 16;
/**
 * 关系判定的并发批数（AR77 缺陷 230）。
 *
 * 旧实现串行 await 每一批。21 个角色 = 210 对（筛后约全部通过）/ 16 = 14 批，
 * 单批实测约 7 秒 → **98 秒** —— 这正是实测 92 秒的来源（不是人名校验）。
 * 并发 4 批后墙钟时间压到约 1/4。
 */
const RELATION_CONCURRENCY = 4;
/** 实体类型判定每批候选数 */
const ENTITY_TYPE_BATCH_SIZE = 20;
/** 实体挖掘每批词串数 */
const ENTITY_MINING_BATCH_SIZE = 25;
/**
 * 实体挖掘的最低采纳置信度（比类型判定更严：挖掘是从噪声池里捞，宁可漏）。
 *
 * 2027-01-02 复核：**不改为多信号**。此处的候选是高频词串，频次是召回条件
 * 而非实体证据——把 mentions 当正向信号反而会把「覆灭/历史/纪元」这类
 * 高频泛词抬进准入。模型置信度是唯一有判别力的信号；频次已在召回阶段
 * 用 `mineFrequentStrings` 门限筛过（minCount 自适应）。
 */
const MINING_MIN_CONFIDENCE = 0.6;

/** 世界观设定挖掘批量大小（AR77 缺陷 179） */
const WORLDBUILDING_BATCH_SIZE = 25;

/**
 * 世界观设定挖掘最低置信度（AR77 缺陷 179）。
 *
 * 2027-01-02 复核：与 `MINING_MIN_CONFIDENCE` 同理，**不改为多信号**——
 * 候选来自高频串，频次不是设定成立的证据；`other` 类别已在前面剔除。
 */
const WORLDBUILDING_MIN_CONFIDENCE = 0.5;
/** 缓存最大条目数 */
const MAX_CACHE_SIZE = 500;

/** 缓存条目 */
interface CacheEntry<T> {
    value: T;
    timestamp: number;
}

/**
 * LLMEnhancer 类。
 */
export class LLMEnhancer {
    /** 已上报过降级的维度（避免同一维度反复弹 Notice） */
    /**
     * 上报 LLM 增强降级（同一维度只报一次，避免 Notice 刷屏）。
     *
     * audit §三-4：此前只有 log.warn，用户开了 llmEnabled 但模型坏掉时，
     * 拆解会悄悄退化成纯统计，界面无任何提示。
     *
     * @param dimension - 降级维度
     * @param reason - 降级原因
     */
    private notifyDegraded(dimension: string, reason: string): void {
        if (notifiedDegradations.has(dimension)) return;
        notifiedDegradations.add(dimension);
        getDegradationNotifier().notify({
            source: 'llm',
            dimension,
            from: 'LLM 增强',
            to: '纯统计结果',
            reason,
            severity: 'warning',
            recoverable: true,
        });
    }

    private readonly notifiedDegradations = new Set<string>();

    private caller: LLMCaller;
    private options: LLMEnhancerOptions;
    private verifyCache: Map<string, CacheEntry<CharacterVerifyResult[]>>;
    private titleCache: Map<string, CacheEntry<TitleAliasResult[]>>;
    private relationCache: Map<string, CacheEntry<Array<{ index: number; relation: string; confidence: number }>>>;
    private entityTypeCache: Map<string, CacheEntry<Array<{ index: number; type: string; confidence: number }>>>;
    private entityMiningCache: Map<string, CacheEntry<Array<{ name: string; kind: string; confidence: number }>>>;
    private techniqueVerifyCache: Map<string, CacheEntry<Array<{ index: number; exists: number; reason: string }>>>;
    private worldbuildingMineCache: Map<string, CacheEntry<Array<{ name: string; category: string; confidence: number }>>>;
    private worldbuildingClassifyCache: Map<string, CacheEntry<Array<{ index: number; category: string; confidence: number; reason: string }>>>;
    /** AR77 缺陷 357：题材语料策展（worldbuilding → 题材语料候选）缓存 */
    private genreCorpusCurateCache: Map<string, CacheEntry<Array<{ index: number; kind: string; confidence: number; reason: string }>>>;
    private commercialReviewCache: Map<string, CacheEntry<Array<{ key: string; verdict: string; reason: string; confidence: number }>>>;
    private rhythmReviewCache: Map<string, CacheEntry<Array<{ kind: 'hook' | 'coolPoint'; index: number; verdict: 'confirmed' | 'reclassified' | 'absent'; newType: string; reason: string; confidence: number }>>>;
    private qualityReviewCache: Map<string, CacheEntry<Array<{ key: string; verdict: string; reason: string; confidence: number }>>>;
    private structureOrderCache: Map<string, CacheEntry<Array<{ index: number; verdict: 'confirmed' | 'rejected'; reason: string }>>>;
    private showTellReviewCache: Map<string, CacheEntry<Array<{ index: number; type: 'show' | 'tell' | 'mixed'; reason: string }>>>;
    /** AR77 缺陷 250：别名对判定缓存 */
    private aliasPairCache: Map<string, CacheEntry<AliasPairResult[]>>;
    /** AR77 缺陷 303：角色性别复核缓存 */
    private genderVerifyCache: Map<string, CacheEntry<Array<{ name: string; gender: string; confidence: number }>>>;
    /** AR77 缺陷 305：角色性格复核缓存 */
    private personalityVerifyCache: Map<string, CacheEntry<Array<{ name: string; personality: string[]; confidence: number }>>>;
    /** AR77 缺陷 328：复合词归类缓存 */
    private compoundWordCache: Map<string, CacheEntry<CompoundWordResult[]>>;

    constructor(caller: LLMCaller, options?: LLMEnhancerOptions) {
        this.caller = caller;
        this.options = options ?? {};
        this.verifyCache = new Map();
        this.titleCache = new Map();
        this.relationCache = new Map();
        this.entityTypeCache = new Map();
        this.entityMiningCache = new Map();
        this.techniqueVerifyCache = new Map();
        this.worldbuildingMineCache = new Map();
        this.worldbuildingClassifyCache = new Map();
        this.genreCorpusCurateCache = new Map();
        this.commercialReviewCache = new Map();
        this.rhythmReviewCache = new Map();
        this.qualityReviewCache = new Map();
        this.structureOrderCache = new Map();
        this.showTellReviewCache = new Map();
        this.aliasPairCache = new Map();
        this.genderVerifyCache = new Map();
        this.personalityVerifyCache = new Map();
        this.compoundWordCache = new Map();
    }

    /**
     * 统一的 LLM 调用入口（AR77 缺陷 344）：先触发 `onLlmActivity`（调度器据此刷新
     * 停滞计时，避免 watchdog 把正在跑 LLM 复核的任务误杀），再转给 caller.callAI。
     *
     * @param systemPrompt - 系统提示词
     * @param userPrompt - 用户提示词
     * @param model - 模型名
     * @param temperature - 温度
     * @param maxTokens - 最大输出
     * @param options - 调用选项
     * @returns caller.callAI 的返回
     */
    private callLLM(
        systemPrompt: string,
        userPrompt: string,
        model?: string,
        temperature?: number,
        maxTokens?: number,
        options?: LLMCallOptions,
    ): Promise<{ content: string; error?: string }> {
        try {
            this.options.onLlmActivity?.();
        } catch { /* silent-ok: 回调异常不能阻断 LLM 调用 */ }
        return this.caller.callAI(systemPrompt, userPrompt, model, temperature, maxTokens, options);
    }

    /**
     * 通用 LLM 增强方法。
     *
     * 流程：
     * 1. 根据 dimension 构建提示词
     * 2. 调用 LLM
     * 3. 解析 JSON
     * 4. 失败时返回 existingResult（fallbackUsed=true）
     *
     * 异常处理：任何异常（网络/解析/超时）都降级返回 existingResult，记录警告。
     * @param context - 上下文
      * @returns LLMEnhanceResult<T> 实例
     */
    async enhanceWithLLM<T = unknown>(context: LLMEnhanceContext): Promise<LLMEnhanceResult<T>> {
        const { dimension, text, genreConfig, existingResult, signal } = context;

        if (signal?.aborted) {
            return { dimension, success: false, fallbackUsed: true, fallbackData: existingResult, error: 'aborted' };
        }

        if (!text || text.trim().length === 0) {
            return {
                dimension,
                success: false,
                fallbackUsed: true,
                fallbackData: existingResult,
                error: 'empty text',
            };
        }

        try {
            const { systemPrompt, userPrompt } = getDimensionPrompt(
                dimension,
                text,
                genreConfig,
                existingResult
            );

            const response = await this.callLLM(
                systemPrompt,
                userPrompt,
                this.options.llmModel,
                this.options.temperature ?? DEFAULT_TEMPERATURE,
                this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                { ...this.options.callOptions, ...(signal ? { signal } : {}) },
            );

            if (response.error) {
                if (signal?.aborted || response.error === 'aborted') {
                    return { dimension, success: false, fallbackUsed: true, fallbackData: existingResult, error: 'aborted' };
                }
                log.warn(`[LLMEnhancer] ${dimension} LLM 调用返回错误: ${response.error}，降级到纯统计结果`);
                this.notifyDegraded(dimension, `LLM 调用返回错误：${response.error}`);
                return {
                    dimension,
                    success: false,
                    fallbackUsed: true,
                    fallbackData: existingResult,
                    error: response.error,
                };
            }

            const data = this.parseJSONResponse<T>(response.content);
            if (data === null) {
                log.warn(`[LLMEnhancer] ${dimension} LLM 返回内容无法解析为 JSON，降级到纯统计结果`);
                this.notifyDegraded(dimension, 'LLM 返回内容无法解析为 JSON');
                return {
                    dimension,
                    success: false,
                    fallbackUsed: true,
                    fallbackData: existingResult,
                    error: 'invalid JSON response',
                };
            }

            return {
                dimension,
                success: true,
                data,
                fallbackUsed: false,
            };
        } catch (e) {
            const errMsg = e instanceof Error ? e.message : String(e);
            if (signal?.aborted) {
                return { dimension, success: false, fallbackUsed: true, fallbackData: existingResult, error: 'aborted' };
            }
            log.warn(`[LLMEnhancer] ${dimension} LLM 增强异常，降级到纯统计结果:`, errMsg);
            this.notifyDegraded(dimension, `LLM 增强异常：${errMsg}`);
            return {
                dimension,
                success: false,
                fallbackUsed: true,
                fallbackData: existingResult,
                error: errMsg,
            };
        }
    }

    /**
     * 便捷方法：增强并合并到现有结果。
     *
     * 调用 enhanceWithLLM，成功时浅合并 data 到 result，失败时原样返回 result。
     * 适用于 deconstructor 在 analyze 末尾的可选调用。
     * @param result - 结果
     * @param text - 文本内容
     * @param dimension - 维度
     * @param genreConfig - 题材配置
     * @param signal - 取消信号
      * @returns T 实例
     */
    async enhanceResult<T extends object>(
        result: T,
        text: string,
        dimension: LLMEnhanceDimension,
        genreConfig?: GenreConfig,
        signal?: AbortSignal,
    ): Promise<T> {
        const enhanced = await this.enhanceWithLLM<Partial<T>>({
            dimension,
            text,
            genreConfig,
            existingResult: result,
            signal,
        });

        if (enhanced.success && enhanced.data && typeof enhanced.data === 'object') {
            // 伏笔维度：LLM prompt 返回的 `foreshadows` 是 {hint,type,confidence}，
            // 与统计结果的同名数组结构不同；浅合并会用提示覆盖真实 id/name/importance，
            // 导致报告字段变 undefined。这里改存独立字段，由消费方按需合并。
            if (dimension === 'foreshadow' && Array.isArray((enhanced.data as { foreshadows?: unknown }).foreshadows)) {
                const { foreshadows, ...rest } = enhanced.data as { foreshadows: unknown[] } & Record<string, unknown>;
                return { ...result, ...rest, llmForeshadowHints: foreshadows };
            }
            // 其余维度：LLM 提炼的字段覆盖统计结果
            return { ...result, ...enhanced.data };
        }
        // 降级：标记原始 result 使调用方可感知
        Object.defineProperty(result, LLM_DEGRADED, { value: true, enumerable: false });
        return result;
    }

    /**
     * 解析 LLM 返回的 JSON。
     *
     * 容错处理：
     * - 去除可能的 Markdown 代码块包裹（```json ... ```）
     * - 去除前后空白和非 JSON 字符
     * - 支持对象和数组
     * - 解析失败返回 null
     */
    private parseJSONResponse<T>(content: string): T | null {
        if (!content || typeof content !== 'string') {
            return null;
        }

        let trimmed = content.trim();

        // 去除 Markdown 代码块包裹
        if (trimmed.startsWith('```')) {
            trimmed = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
        }

        // 尝试找到第一个 { 或 [ 和最后一个 } 或 ]，提取 JSON 主体
        const objStart = trimmed.indexOf('{');
        const arrStart = trimmed.indexOf('[');
        const objEnd = trimmed.lastIndexOf('}');
        const arrEnd = trimmed.lastIndexOf(']');

        let start = -1;
        let end = -1;

        if (objStart !== -1 && arrStart !== -1) {
            start = Math.min(objStart, arrStart);
            if (start === objStart) {
                end = objEnd;
            } else {
                end = arrEnd;
            }
        } else if (objStart !== -1) {
            start = objStart;
            end = objEnd;
        } else if (arrStart !== -1) {
            start = arrStart;
            end = arrEnd;
        }

        if (start === -1 || end === -1 || end <= start) {
            return null;
        }
        const jsonStr = trimmed.slice(start, end + 1);

        try {
            return JSON.parse(jsonStr) as T;
        } catch {
            return null;
        }
    }

    /**
     * AR77 缺陷 287：所有 LLM 判定缓存键都必须带「模型 + 温度 + 输出上限」作用域。
     *
     * 旧实现的键只有候选名/证据片段，换模型、换供应商、改 prompt 后仍命中
     * 上一轮的旧判定（实测 aliasPairCache 的键甚至只有「短名|长名」，连文本都不含）。
     * 缓存只在同一增强器实例内有效；实例随配置变化重建（见 scheduler.ensureLlmEnhancer）。
     *
     * @param raw - 原始键材料
     * @returns 带模型作用域的哈希键
     */
    private scopedCacheKey(raw: string): string {
        const scope = `${this.options.llmModel ?? ''}|${this.options.temperature ?? DEFAULT_TEMPERATURE}|${this.options.maxTokens ?? DEFAULT_MAX_TOKENS}`;
        return this.simpleHash(`${scope}::${raw}`);
    }

    /**
     * 简单哈希函数，用于生成缓存 key
     */
    private simpleHash(str: string): string {
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            const char = str.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash;
        }
        return hash.toString(36);
    }

    /**
     * 获取缓存值
     */
    private getFromCache<T>(cache: Map<string, CacheEntry<T>>, key: string): T | undefined {
        const entry = cache.get(key);
        if (entry) {
            cache.delete(key);
            entry.timestamp = Date.now();
            cache.set(key, entry);
            return entry.value;
        }
        return undefined;
    }

    /**
     * 设置缓存值，带 LRU 淘汰
     */
    private setInCache<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T): void {
        if (cache.has(key)) {
            cache.delete(key);
        }
        cache.set(key, { value, timestamp: Date.now() });
        while (cache.size > MAX_CACHE_SIZE) {
            const firstKey = cache.keys().next().value;
            if (firstKey !== undefined) {
                cache.delete(firstKey);
            }
        }
    }

    /**
     * 用 LLM 批量校验候选角色是否为人名
     * @param candidates 角色候选列表
     * @param textSample 文本样本（用于上下文参考）
     * @returns 校验后的候选列表（置信度更新，明显不是人名的降低置信度）
     */
    async verifyCharactersWithLLM(
        candidates: CharacterCandidate[],
        textSample: string
    ): Promise<CharacterCandidate[]> {
        if (candidates.length === 0) {
            return candidates;
        }

        const cacheKey = this.scopedCacheKey(
            candidates.map(c => c.name).join('|') + '::len=' + textSample.length + '::' + textSample.slice(0, 400)
            + `::genre=${this.options.genreReference ?? ''}`,
        );
        const cached = this.getFromCache(this.verifyCache, cacheKey);
        if (cached) {
            log.debug(`[LLMEnhancer] 角色校验命中缓存，${candidates.length} 个候选`);
            return this.applyVerifyResults(candidates, cached);
        }

        // AR77 缺陷 269：批次池超时后必须**取消在途请求**。
        //
        // `Promise.race` 超时只是让调用方提前返回，`worker()` 里那些仍在跑的
        // `callAI` 会继续占用 `AIApiClient` 的并发槽位（每个请求占 1 个）。
        // 499 个候选 = 25 批、并发 4，超时后最多 4 个僵尸请求还在等网络；
        // 它们要到自己的 per-request 超时才释放，期间新请求只能排队。
        //
        // 这里用一个内部 AbortController 与调用方 signal 组合：超时时 abort，
        // 在途请求立刻结束并释放槽位。
        const internalAbort = new AbortController();
        const outerSignal = this.options.callOptions?.signal;
        const onOuterAbort = (): void => internalAbort.abort();
        if (outerSignal) {
            if (outerSignal.aborted) internalAbort.abort();
            else outerSignal.addEventListener('abort', onOuterAbort, { once: true });
        }
        const combinedCallOptions = {
            ...(this.options.callOptions ?? {}),
            signal: internalAbort.signal,
        };

        try {
            // AR77 缺陷 230：证据式校验 + 并发批处理。
            //
            // ## 为什么不再把整段 textSample 塞进 prompt
            //
            // 旧实现给模型的是「候选名单 + textSample」。对 366 万字的《莽荒纪》，
            // 调用方传的是 `text.slice(0, 12000)`（0.33%），而「余薇」首次出现在
            // 18.4%、「苏尤姬」在 79.1% —— **这些真角色在样本里一次都没出现**。
            // 模型只能靠名字形态猜，实测会引入外部知识（返回「《莽荒纪》中的具体
            // 人物角色」，违反 prompt 的「不要引入外部知识」）。
            //
            // 改为：为每个候选从**全文**抽取 3 处真实句子片段（均匀采样，
            // 避免集中在开头的伪角色占优），让模型看「这个词在句子里怎么用」。
            // 实测 prompt 从 12,098 字降到 593 字，耗时从 10,325ms 降到 3,099ms。
            //
            // ## 为什么并发
            //
            // 旧实现串行 await，922 个角色 = 47 批 ≈ 6 分钟。并发 4 批后
            // 墙钟时间压到约 1/4。单批失败只降级该批（不整体 return candidates）。
            const names = candidates.map(c => c.name);
            const evidence = extractCandidateEvidence(textSample, names, {
                maxSnippets: 3,
                maxSnippetChars: 120,
            });
            const unverifiedSnippetCount = evidence.filter(e => e.snippets.length === 0).length;
            if (unverifiedSnippetCount > 0) {
                log.debug(
                    `[LLMEnhancer] 角色校验：${unverifiedSnippetCount}/${evidence.length} 个候选`
                    + '在原文中无出现片段（将按「未出现」判定）',
                );
            }

            // 按批切分（保留候选顺序，便于把结果映射回 candidates）
            const batches: Array<{ start: number; items: typeof evidence }> = [];
            for (let i = 0; i < evidence.length; i += VERIFY_BATCH_SIZE) {
                batches.push({ start: i, items: evidence.slice(i, i + VERIFY_BATCH_SIZE) });
            }

            const allResults: CharacterVerifyResult[] = [];
            const failedBatches: number[] = [];
            // AR77 缺陷 333：记录「哪些候选没拿到结论」——某批返回的 JSON 数组可能少于
            // 送入的 20 个（模型漏答），也可能整批 error / 解析失败（如 20 个垃圾词让模型
            // 输出超长被截断）。没拿到结论的候选在 applyVerifyResults 里保持 source='rule'，
            // 在补发现路径被当成「未通过」永久剔除。
            // 实测：刑天(616 次) 在 discovery 第 19 批（几乎全是垃圾词）整批失败 → 最终名单
            // 直接消失；直接重放该批时 刑天=0.91。
            // 这里按批记录「送审但没拿到结论」的候选，跑完后统一**单独重试一轮**。
            const missingByBatch = new Map<number, typeof evidence>();
            const collectMissing = (batchIndex: number, parsed: CharacterVerifyResult[]): void => {
                const batch = batches[batchIndex];
                if (!batch) return;
                const answered = new Set(
                    parsed.filter(r => r && typeof r.name === 'string').map(r => r.name),
                );
                const missing = batch.items.filter(item => !answered.has(item.name));
                if (missing.length > 0) missingByBatch.set(batchIndex, missing);
            };
            const markBatchMissing = (batchIndex: number): void => {
                const batch = batches[batchIndex];
                if (!batch) return;
                missingByBatch.set(batchIndex, batch.items);
            };

            // AR77 缺陷 281：批级观测 —— 每批结束都打日志 + 回调进度。
            //
            // 真实事故（2026-12-14）：96% 阶段持续 14 分钟，verifyCache 全程为 0，
            // 无法区分「校验在跑」「批量失败」「总超时」。加批级日志后能直接看到：
            // 58 批里几个失败、每批耗时多少。
            const verifyStartMs = Date.now();
            let doneBatches = 0;
            const reportBatchDone = (): void => {
                doneBatches += 1;
                const elapsed = Date.now() - verifyStartMs;
                const failed = failedBatches.length;
                log.warn(
                    `[LLMEnhancer] 角色校验批 ${doneBatches}/${batches.length}`
                    + `（失败 ${failed}，累计 ${Math.round(elapsed / 1000)}s）`,
                );
                try {
                    this.options.onVerifyProgress?.(doneBatches, batches.length, failed, elapsed);
                } catch (e) {
                    log.debug('[LLMEnhancer] onVerifyProgress 回调异常（忽略）:', e);
                }
            };

            let cursor = 0;
            const worker = async (): Promise<void> => {
                while (cursor < batches.length) {
                    const batchIndex = cursor;
                    cursor += 1;
                    const batch = batches[batchIndex];
                    const { systemPrompt, userPrompt } = buildCharacterVerifyPromptWithEvidence(batch.items, this.options.genreReference);
                    try {
                        const response = await this.callLLM(
                            systemPrompt,
                            userPrompt,
                            this.options.llmModel,
                            this.options.temperature ?? DEFAULT_TEMPERATURE,
                            this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                            combinedCallOptions,
                        );
                        if (response.error) {
                            failedBatches.push(batchIndex);
                            markBatchMissing(batchIndex);
                            log.warn(
                                `[LLMEnhancer] 角色校验第 ${batchIndex + 1}/${batches.length} 批`
                                + `返回错误（${response.error}），该批降级`,
                            );
                            reportBatchDone();
                            continue;
                        }
                        const parsed = this.parseJSONResponse<CharacterVerifyResult[]>(response.content);
                        if (!Array.isArray(parsed)) {
                            failedBatches.push(batchIndex);
                            markBatchMissing(batchIndex);
                            log.warn(
                                `[LLMEnhancer] 角色校验第 ${batchIndex + 1}/${batches.length} 批`
                                + '返回无法解析为 JSON 数组，该批降级',
                            );
                            reportBatchDone();
                            continue;
                        }
                        allResults.push(...parsed);
                        collectMissing(batchIndex, parsed);
                        reportBatchDone();
                    } catch (e) {
                        failedBatches.push(batchIndex);
                        markBatchMissing(batchIndex);
                        log.warn(
                            `[LLMEnhancer] 角色校验第 ${batchIndex + 1}/${batches.length} 批异常，该批降级:`,
                            e,
                        );
                        reportBatchDone();
                    }
                }
            };

            const workerCount = Math.min(VERIFY_CONCURRENCY, batches.length);
            // AR77 缺陷 263/270：批次池要有总超时，且预算必须按**实测吞吐量**算。
            //
            // 单批失败有 try/catch，但如果某个 callAI 挂住不返回（网络层不超时），
            // `Promise.all` 会一直等 —— 与别名对判定是同一类问题。
            //
            // ## 缺陷 270：上限 600 秒在慢模型下不够
            //
            // 真实数据（2026-12-14，sensenova-6.8-flash-lite）：
            // - 10 个候选（1 批）：36.5 秒
            // - 40 个候选（2 批）：68.5 秒  → 每批约 34 秒
            // - 499 个候选（25 批）：理论 ~856 秒，**超过旧上限 600 秒**
            //
            // 旧预算 `min(600_000, max(180_000, batches * 60_000))`：
            // 25 批 → 25×60=1500s，被截到 600s → 总超时 → 返回原候选 →
            // **499 个角色一个都没校验，碎片全部落库**。
            //
            // 修法：按「轮次数 × 每轮实测上限」计算。
            // 每批给 90 秒（实测 34 秒的 2.6 倍余量），按并发轮次计：
            //   rounds = ceil(batches / VERIFY_CONCURRENCY)
            //   budget = rounds × 90s，最少 3 分钟，最多 30 分钟
            const rounds = Math.max(1, Math.ceil(batches.length / VERIFY_CONCURRENCY));
            const verifyBudgetMs = Math.min(
                1_800_000,
                Math.max(180_000, rounds * 90_000),
            );
            let verifyTimeoutHandle: number | undefined;
            const verifyTimeout = new Promise<never>((_, reject) => {
                verifyTimeoutHandle = window.setTimeout(
                    () => reject(new Error(`角色校验总超时（${Math.round(verifyBudgetMs / 60000)} 分钟）`)),
                    verifyBudgetMs,
                );
            });
            try {
                await Promise.race([
                    Promise.all(Array.from({ length: workerCount }, () => worker())),
                    verifyTimeout,
                ]);
            } catch (e) {
                // 总超时或异常：取消所有在途请求，释放并发槽位（缺陷 269）
                internalAbort.abort();
                throw e;
            } finally {
                if (verifyTimeoutHandle !== undefined) window.clearTimeout(verifyTimeoutHandle);
                if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
            }

            if (failedBatches.length > 0) {
                log.warn(
                    `[LLMEnhancer] 角色校验 ${failedBatches.length}/${batches.length} 批失败，`
                    + '这些批次的候选保留统计置信度',
                );
            }
            // AR77 缺陷 333：漏答/失败批候选单独重试一轮（最多 20 个一批，最多 2 批）。
            // 模型偶发漏答或整批失败时旧实现直接让该候选无结论 → 调用方（补发现）按
            // 「未通过」永久剔除；高频真角色（刑天 616 次）会因此整条消失。
            // 这里只对「送审了但没拿到结论」的候选再发一次请求，仍无结论才放弃。
            // 重试按「20 个一批」小批发送（不带失败批里的垃圾词），避免再次触发截断。
            const missingItems: typeof evidence = [];
            for (const items of missingByBatch.values()) missingItems.push(...items);
            if (missingItems.length > 0 && internalAbort.signal.aborted === false) {
                // 2027-01-01 审计 P2：旧实现只重试前 40 个（VERIFY_BATCH_SIZE * 2），
                // 超过 40 个漏答时其余永不重试且无告警。现在重试全部（仍有上限保护：
                // 最多 10 批 = 200 个，防全批失败时无限重试）。
                const RETRY_MAX = VERIFY_BATCH_SIZE * 10;
                const retryItems = missingItems.slice(0, RETRY_MAX);
                if (missingItems.length > retryItems.length) {
                    log.warn(
                        `[LLMEnhancer] 角色校验漏答/失败批 ${missingItems.length} 个，超过重试上限，`
                        + `仅重试前 ${retryItems.length} 个（其余保留统计置信度）`,
                    );
                } else {
                    log.warn(
                        `[LLMEnhancer] 角色校验漏答/失败批 ${missingItems.length} 个候选，单独重试 ${retryItems.length} 个：`
                        + retryItems.slice(0, 8).map(i => i.name).join('、'),
                    );
                }
                for (let off = 0; off < retryItems.length; off += VERIFY_BATCH_SIZE) {
                    const retryBatch = retryItems.slice(off, off + VERIFY_BATCH_SIZE);
                    const { systemPrompt, userPrompt } = buildCharacterVerifyPromptWithEvidence(retryBatch, this.options.genreReference);
                    try {
                        const response = await this.callLLM(
                            systemPrompt,
                            userPrompt,
                            this.options.llmModel,
                            this.options.temperature ?? DEFAULT_TEMPERATURE,
                            this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                            combinedCallOptions,
                        );
                        if (response.error) {
                            log.warn(`[LLMEnhancer] 角色校验重试批返回错误（${response.error}），放弃重试`);
                            continue;
                        }
                        const parsed = this.parseJSONResponse<CharacterVerifyResult[]>(response.content);
                        if (Array.isArray(parsed)) {
                            const retryAnswered = new Set(
                                parsed.filter(r => r && typeof r.name === 'string').map(r => r.name),
                            );
                            allResults.push(...parsed);
                            const stillMissing = retryBatch.filter(i => !retryAnswered.has(i.name));
                            if (stillMissing.length > 0) {
                                log.warn(
                                    `[LLMEnhancer] 角色校验漏答重试后仍缺 ${stillMissing.length} 个：`
                                    + stillMissing.slice(0, 8).map(i => i.name).join('、'),
                                );
                            }
                        } else {
                            log.warn('[LLMEnhancer] 角色校验漏答重试返回无法解析为 JSON 数组');
                        }
                    } catch (e) {
                        log.warn('[LLMEnhancer] 角色校验漏答重试异常:', e);
                    }
                }
            }
            // AR77 缺陷 352：高频候选被判否决后做一次「独立复判」（换更少干扰的批次）。
            //
            // 实测（task_my84wtkn_cs2c8vfa 170 人轮）：`刑天`(616 次) 第 4 次 missing。
            // 复现探针：单独送审 0.77 ×3 稳定、同批 0.62 通过；只有和大量垃圾词同批时
            // 才会偶发被判 0.05（模型注意力被其它候选分散）。
            // 旧行为：一次判定 isCharacter < 0.3 即定案（applyVerifyResults 直接采用），
            // 高频真角色（刑天/龙鲸/空青蛇）会因一次批次污染整条消失。
            //
            // 修：对「出现次数 ≥ HIGH_FREQ_RETRY_MIN（150）」且被判否决（< VERIFY_NEGATIVE_THRESHOLD）
            // 的候选，**再按「有 embeddedIn」筛**（只出现在更长词里当片段/简称的候选才复判）。
            // 不按总次数无条件复判：451 个 ≥150 候选里 400+ 是「混沌/天神/直接」这类泛词，
            // 全量复判会多发 ~55 个小批调用、把任务拖长一倍（实测 51 分钟→预计 70+）。
            // 有 embeddedIn 的候选中「刑天(617, indep 159←刑天神 448)」「龙鲸(232, indep 49←龙鲸大妖 125)」
            // 都在其列；纯泛词（混沌 4705, embed=false）不复判，仍是 0.05。
            // 不是拿统计拍板：复判仍由 LLM 判定，统计只用来「值不值得再问一次」。
            const HIGH_FREQ_RETRY_MIN = 150;
            // 复判批大小与首判一致（VERIFY_BATCH_SIZE=20）：复判 prompt 与首判同构，
            // 20/批模型本就稳定（实测），8/批会把 146 个候选拆成 18 批白耗时间。
            const HIGH_FREQ_RETRY_BATCH = 20;
            const rejectedHighFreqNames: string[] = [];
            if (internalAbort.signal.aborted === false) {
                const rejected = new Map<string, CharacterVerifyResult>();
                for (const r of allResults) {
                    if (r && typeof r.name === 'string' && typeof r.isCharacter === 'number'
                        && r.isCharacter < VERIFY_NEGATIVE_THRESHOLD) {
                        rejected.set(r.name, r);
                    }
                }
                for (const item of evidence) {
                    if (!rejected.has(item.name)) continue;
                    if (item.totalOccurrences < HIGH_FREQ_RETRY_MIN) continue;
                    // 只复判「有 embeddedIn（被更长词吞并）」的候选：泛词/体系词 embed=false 不复判。
                    if (!item.embeddedIn || item.embeddedIn.length === 0) continue;
                    // 且独立出现次数不能太低（< 20 = 几乎全是别词的一部分，是碎片不是人名）
                    if ((item.independentOccurrences ?? item.totalOccurrences) < 20) continue;
                    rejectedHighFreqNames.push(item.name);
                }
                if (rejectedHighFreqNames.length > 0) {
                    log.warn(
                        `[LLMEnhancer] 高频候选被判否决 ${rejectedHighFreqNames.length} 个，单独复判一轮：`
                        + rejectedHighFreqNames.slice(0, 8).join('、'),
                    );
                    const retryPool = evidence.filter(i => rejectedHighFreqNames.includes(i.name));
                    for (let off = 0; off < retryPool.length; off += HIGH_FREQ_RETRY_BATCH) {
                        const retryBatch = retryPool.slice(off, off + HIGH_FREQ_RETRY_BATCH);
                        const { systemPrompt, userPrompt } = buildCharacterVerifyPromptWithEvidence(retryBatch, this.options.genreReference);
                        try {
                            const response = await this.callLLM(
                                systemPrompt,
                                userPrompt,
                                this.options.llmModel,
                                this.options.temperature ?? DEFAULT_TEMPERATURE,
                                this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                                combinedCallOptions,
                            );
                            if (response.error) {
                                log.warn(`[LLMEnhancer] 高频候选复判批返回错误（${response.error}），沿用首判`);
                                continue;
                            }
                            const parsed = this.parseJSONResponse<CharacterVerifyResult[]>(response.content);
                            if (!Array.isArray(parsed)) {
                                log.warn('[LLMEnhancer] 高频候选复判返回无法解析为 JSON 数组，沿用首判');
                                continue;
                            }
                            for (const r of parsed) {
                                if (!r || typeof r.name !== 'string' || typeof r.isCharacter !== 'number') continue;
                                const prev = rejected.get(r.name);
                                if (!prev) continue;
                                if (r.isCharacter > prev.isCharacter) {
                                    // 复判更积极 → 用复判值覆盖首判（同一 name 在 allResults 里有多条，
                                    // applyVerifyResults 按 resultMap.set 取最后一条 → 追加即可覆盖）
                                    allResults.push(r);
                                    log.warn(
                                        `[LLMEnhancer] 高频候选复判改判：${r.name} ${prev.isCharacter} → ${r.isCharacter}`,
                                    );
                                }
                            }
                        } catch (e) {
                            log.warn('[LLMEnhancer] 高频候选复判异常，沿用首判:', e);
                        }
                    }
                }
            }
            if (allResults.length === 0) {
                // AR77 缺陷 259：**全部批次失败必须通知用户**。
                //
                // 真实事故（2026-12-14）：API 余额耗尽（HTTP 402 Insufficient Balance），
                // 角色校验的每一批都失败，这里静默返回原候选 —— 拆解继续跑完，
                // 报告里于是出现 202 个「角色」，其中数十个是「嘀咕/白勺/常见/
                // 万一千/急切/余人/孙女/高速前进/于自己/傅是谁」这类碎片，
                // 用户完全不知道 LLM 一个请求都没成功。
                //
                // 旧实现只有一行 log.warn —— 而拆解日志/控制台用户都不看。
                this.notifyDegraded(
                    'character',
                    failedBatches.length > 0
                        ? `角色校验全部 ${batches.length} 批失败（保留统计结果，伪角色不会被剔除）`
                        : '角色校验未返回任何结果（保留统计结果）',
                );
                return candidates;
            }

            this.setInCache(this.verifyCache, cacheKey, allResults);
            return this.applyVerifyResults(candidates, allResults);
        } catch (e) {
            const errMsg = e instanceof Error ? e.message : String(e);
            log.warn('[LLMEnhancer] 角色校验异常，降级使用原候选:', errMsg);
            // AR77 缺陷 259：异常同样要通知用户（余额不足会走到这里或上面的全批失败）
            this.notifyDegraded('character', `角色校验异常：${errMsg.slice(0, 60)}`);
            return candidates;
        }
    }


    /**
     * 判定「短名与长名是否同一个人」（AR77 缺陷 250）。
     *
     * ## 为什么需要
     *
     * `verifyCharactersWithLLM` 只判「是不是人物角色」，因此
     * `金阳`(0.68) 与 `金阳神君`(0.74) 都被判为真角色 —— 于是同一角色
     * 在报告里占两条，各自有独立的出场次数、关系网、弧线。
     * 实测《莽荒纪》123 个「角色」里有 9 组是这种别名对。
     *
     * ## 为什么用 LLM 而不是次数比
     *
     * 长短名次数比分布重叠（详见 `buildAliasPairPrompt` 注释）：
     * 同人组 0.55–0.79，不同指代组 0.22–0.23 —— 没有能分开它们的常数。
     *
     * ## 输入构造
     *
     * 只为「只差 1–2 字、互为前缀/后缀」的候选对构造请求，避免 O(n²) 的
     * 全量两两比较（123 个角色 → 全量 7503 对，实际只有 9 对需要判）。
     *
     * @param names - 候选名列表（已完成人名校验）
     * @param text - 全文（用于抽证据）
     * @returns 判定为同一人的配对（shortName 应归并进 longName）
     */
    async verifyAliasPairs(
        names: string[],
        text: string,
    ): Promise<AliasPairResult[]> {
        if (names.length < 2 || !text) return [];

        // 1. 构造候选对（只差 1–2 字且互为前缀/后缀）
        const nameSet = new Set(names.filter(Boolean));
        const pairs: Array<{ shortName: string; longName: string }> = [];
        // 按长度分桶查表，避免 O(n²) 双层遍历（123 个角色 → 7503 对 → 实际只需 9 对）
        const byLen = new Map<number, string[]>();
        for (const n of nameSet) {
            const len = n.length;
            if (!byLen.has(len)) byLen.set(len, []);
            byLen.get(len)!.push(n);
        }
        for (const shortName of nameSet) {
            for (const add of [1, 2]) {
                const longer = byLen.get(shortName.length + add) ?? [];
                for (const longName of longer) {
                    if (longName.startsWith(shortName) || longName.endsWith(shortName)) {
                        pairs.push({ shortName, longName });
                    }
                }
            }
        }
        if (pairs.length === 0) return [];

        // AR77 缺陷 287：别名对缓存键必须含文本证据——同一对名字在不同书/不同上下文里
        // 可能是「同一人」也可能是「不同指代」，旧键只有名字会跨书误用。
        const cacheKey = this.scopedCacheKey(
            pairs.map(p => `${p.shortName}|${p.longName}`).join(',')
            + `::len=${text.length}::` + text.slice(0, 400)
            + `::genre=${this.options.genreReference ?? ''}`,
        );
        const cached = this.getFromCache(this.aliasPairCache, cacheKey);
        if (cached) {
            log.debug(`[LLMEnhancer] 别名对判定命中缓存，${pairs.length} 对`);
            return cached;
        }

        try {
            // AR77 缺陷 342：证据句数 2 → 3。
            // 均匀采样取首尾两处，可能恰好都落在非人名用法上（实测：白极 的 2 句是
            // 「去‘白极城’」「整个白极郡」→ LLM 判 samePerson=false 0.85，白极/白极真仙
            // 不合并；天一 的 2 句是「每三天一场」「一天一更」→ 判 false 0.9）。
            // 取 3 句（首/中/尾）后实测 白极 中段是「白极师兄，大夏那边…」、
            // 天一 中段是「天一也承认，…」→ 人名的用法才进入证据。
            const evidence = extractCandidateEvidence(
                text,
                pairs.flatMap(p => [p.shortName, p.longName]),
                { maxSnippets: 3, maxSnippetChars: 100 },
            );
            const evMap = new Map(evidence.map(e => [e.name, e.snippets]));
            const withEvidence = pairs.map(p => ({
                shortName: p.shortName,
                longName: p.longName,
                shortSnippets: evMap.get(p.shortName) ?? [],
                longSnippets: evMap.get(p.longName) ?? [],
            }));

            // AR77 缺陷 342：分批 + 漏项重试（8 对/批，最多 2 轮）。
            //
            // 旧实现把全部候选对一次性塞进一个 prompt。实测（task_my0mqyu6_jif8h65y）：
            // 216 人名单生成 40 对、3 句证据 → prompt 11990 tokens，模型输出 40 对 JSON
            // 被 max_tokens=2048 截断（completion 8192 硬顶）→ parseJSONResponse 返回 null
            // → verifyAliasPairs 返回 [] → 【全部】别名都不合并（216 人、0 合并）；
            // 而上一轮 176 人（2 对）den 正常合并了 49 个别名。
            // 改为 8 对/批（输出更短不易截断）+ 未覆盖对重试一轮，与 verifySemanticAliasPairs 同构。
            //
            // 超时：整个方法仍共用 5 分钟总预算（AR77 缺陷 263 的超时兜底），
            // 每批按剩余预算设 window.setTimeout，超时后退出循环返回已拿到的结果。
            const ALIAS_PAIR_BATCH = 8;
            const ALIAS_PAIR_MAX_ROUNDS = 2;
            const ALIAS_PAIR_TIMEOUT_MS = 300_000;
            const deadline = Date.now() + ALIAS_PAIR_TIMEOUT_MS;
            const pairKey = (p: { shortName: string; longName: string }): string => `${p.shortName}|${p.longName}`;
            const answers = new Map<string, AliasPairResult>();
            let pending = withEvidence.slice();
            for (let round = 0; round < ALIAS_PAIR_MAX_ROUNDS && pending.length > 0; round += 1) {
                const nextPending: typeof pending = [];
                for (let off = 0; off < pending.length; off += ALIAS_PAIR_BATCH) {
                    const batch = pending.slice(off, off + ALIAS_PAIR_BATCH);
                    const remaining = deadline - Date.now();
                    if (remaining <= 0) { nextPending.push(...batch); continue; }
                    const { systemPrompt, userPrompt } = buildAliasPairPrompt(batch, this.options.genreReference);
                    const batchKeys = new Set(batch.map(pairKey));
                    let parsed: AliasPairResult[] | null = null;
                    let timeoutHandle: number | undefined;
                    try {
                        const response = await Promise.race([
                            this.callLLM(
                                systemPrompt,
                                userPrompt,
                                this.options.llmModel,
                                this.options.temperature ?? DEFAULT_TEMPERATURE,
                                this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                                this.options.callOptions,
                            ),
                            new Promise<never>((_, reject) => {
                                timeoutHandle = window.setTimeout(
                                    () => reject(new Error(`别名对判定超时（${ALIAS_PAIR_TIMEOUT_MS / 60000} 分钟）`)),
                                    remaining,
                                );
                            }),
                        ]);
                        if (response.error) {
                            log.warn(`[LLMEnhancer] 别名对判定返回错误（${response.error}），该批稍后重试`);
                        } else {
                            const p = this.parseJSONResponse<AliasPairResult[]>(response.content);
                            if (Array.isArray(p)) parsed = p;
                            else log.warn('[LLMEnhancer] 别名对判定返回无法解析为 JSON 数组，该批稍后重试');
                        }
                    } catch (e) {
                        log.warn('[LLMEnhancer] 别名对判定调用异常，该批稍后重试:', e);
                    } finally {
                        if (timeoutHandle !== undefined) window.clearTimeout(timeoutHandle);
                    }
                    const covered = new Set<string>();
                    if (parsed) {
                        for (const r of parsed) {
                            if (!r || typeof r.shortName !== 'string' || typeof r.longName !== 'string') continue;
                            if (typeof r.samePerson !== 'boolean' || typeof r.confidence !== 'number') continue;
                            const k = `${r.shortName}|${r.longName}`;
                            if (!batchKeys.has(k)) continue;
                            covered.add(k);
                            answers.set(k, r);
                        }
                    }
                    for (const p of batch) if (!covered.has(pairKey(p))) nextPending.push(p);
                }
                pending = nextPending;
            }
            if (pending.length > 0) {
                log.warn(
                    `[LLMEnhancer] 别名对判定重试后仍有 ${pending.length} 对未获结论：`
                    + pending.slice(0, 8).map(pairKey).join('、'),
                );
            }
            const valid = Array.from(answers.values());
            if (valid.length > 0) this.setInCache(this.aliasPairCache, cacheKey, valid);
            return valid;
        } catch (e) {
            const errMsg = e instanceof Error ? e.message : String(e);
            log.warn('[LLMEnhancer] 别名对判定异常，跳过归并:', errMsg);
            return [];
        }
    }

    /**
     * 标记词是否紧邻两个名字（各 ≤12 字）——AR77 缺陷 326 补。
     *
     * @param sentence - 候选句
     * @param a - 名字 A
     * @param b - 名字 B
     * @param markers - 标记词表
     * @returns 命中的标记词与最大距离；未命中返回 null
     */
    private nearAliasMarker(
        sentence: string,
        a: string,
        b: string,
        markers: string[],
    ): { keyword: string; distance: number } | null {
        const posA: number[] = [];
        const posB: number[] = [];
        let p = 0;
        while ((p = sentence.indexOf(a, p)) !== -1) { posA.push(p); p += a.length; }
        p = 0;
        while ((p = sentence.indexOf(b, p)) !== -1) { posB.push(p); p += b.length; }
        if (posA.length === 0 || posB.length === 0) return null;
        let best: { keyword: string; distance: number } | null = null;
        for (const kw of markers) {
            let k = 0;
            while ((k = sentence.indexOf(kw, k)) !== -1) {
                const kEnd = k + kw.length;
                let da = Infinity;
                for (const x of posA) da = Math.min(da, Math.abs(x - k), Math.abs(x - kEnd));
                let db = Infinity;
                for (const y of posB) db = Math.min(db, Math.abs(y - k), Math.abs(y - kEnd));
                if (da <= 12 && db <= 12) {
                    const d = Math.max(da, db);
                    if (!best || d < best.distance) best = { keyword: kw, distance: d };
                }
                k += kw.length;
            }
        }
        return best;
    }

    /**
     * 用「道号 / 绰号 / 尊称」等语义线索归并别名（AR77 缺陷 326）。
     *
     * ## 为什么 `verifyAliasPairs` 抓不到
     *
     * `verifyAliasPairs` 只构造「只差 1–2 字、互为前缀/后缀」的候选对
     *（黎星↔黎星宫主、金阳↔金阳神君）。但《莽荒纪》里主角纪宁的道号是「北冥」，
     * 苏尤姬的绰号是「火仙子」，吕洞宾被尊称「吕祖」，白水泽被叫「白叔」——
     * 这些**语义别名**与主名毫无字面重合，199 人名单里始终两条并存，
     * 各自的出场次数、关系网、弧线被拆成两半（北冥 3058 次 / 纪宁 43845 次）。
     *
     * ## 做法
     *
     * 1. 只对「同句出现两个角色名，且句子含道号/本名/自称/名叫/称呼等标记词」
     *    的候选对送审（实测《莽荒纪》199 角色全文只筛出 82 对，6 批）；
     * 2. 每对附上这些标记句作为证据，让 LLM 判 samePerson；
     * 3. 返回所有 `samePerson === true` 的判定（`aliasKind !== '无'`）；**准入过滤由调用方
     *    用多信号 `admitVerdict('alias', { confidence, mentions, snippets })` 做**
     *    （见 character-deconstructor / scheduler-segment-integration）；主名由调用方按出现次数选。
     *
     * ## 防误并
     *
     * 「白袍」是描述性前缀（白袍纪宁 / 白袍鸿然），不是固定称呼；prompt 里明确
     * 「描述性修饰不算别名」，并要求 `aliasKind` 只能是 道号/绰号/尊称/本名/简称/无。
     * 只有 aliasKind !== '无' 的才采纳。
     *
     * @param names - 角色名列表（已完成人名校验/补发现）
     * @param text - 全文
     * @returns 判定为同一人的配对
     */
    async verifySemanticAliasPairs(
        names: string[],
        text: string,
    ): Promise<AliasPairResult[]> {
        if (names.length < 2 || !text) return [];

        // 1. 标记词句子扫描：同句出现两个名字 + 标记词 → 候选对
        const nameSet = new Set(names.filter(n => n && n.length >= 2));
        if (nameSet.size < 2) return [];
        const sorted = Array.from(nameSet).sort((a, b) => b.length - a.length);
        const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const nameRe = new RegExp(sorted.map(escapeRe).join('|'), 'g');
        // AR77 缺陷 326 补：转世/人称/称为 也属于别名标记词——
        // 实测「吕洞宾本是东华帝君，转世成为吕祖后」这句没有「道号/本名」，
        // 漏掉「转世」就漏掉 吕祖↔吕洞宾 这一对。
        const MARKERS = [
            '道号', '本名', '真名', '名叫', '名为', '叫做', '就叫', '自称',
            '绰号', '外号', '别名', '尊称', '称呼', '转世', '人称', '称为',
        ];
        // AR77 缺陷 329：句界改用引号感知切分——「“称呼我姜兄即可。”白衣姜君说道。」
        // 旧切分在引号内句号处断开，名字「姜君」落在归属语半句、与「姜兄」分属两句，
        // 语义别名候选对 姜君↔姜兄 永远进不了候选。
        const spans = splitSentenceSpans(text);
        const pairSentences = new Map<string, string[]>();
        for (const span of spans) {
            const sent = text.slice(span.start, span.end);
            if (sent.length < 4 || sent.length > 200) continue;
            if (!MARKERS.some(k => sent.includes(k))) continue;
            const found: string[] = [];
            nameRe.lastIndex = 0;
            let m: RegExpExecArray | null;
            while ((m = nameRe.exec(sent)) !== null) {
                if (!found.includes(m[0])) found.push(m[0]);
            }
            if (found.length < 2) continue;
            for (let x = 0; x < found.length; x += 1) {
                for (let y = x + 1; y < found.length; y += 1) {
                    // AR77 缺陷 326 补：标记词必须**紧邻两个名字**（各 ≤12 字），
                    // 否则引语里并列的称呼列表会被误当别名证据——实测
                    // 「黄毛大熊……主人的称呼，也多的很，有三寿道人、摘星道人…」
                    // 让 LLM 把 三寿道人 与 黄毛大熊 判成同一人（0.95）并合并，
                    // 而 北冥↔纪宁 的「就叫北冥剑」句（名字在句首、标记词在句尾）
                    // 反而占了 3 个证据名额，把真正的「我之道号，就叫北冥」挤掉 → 判 false。
                    const near = this.nearAliasMarker(sent, found[x], found[y], MARKERS);
                    if (!near) continue;
                    const key = [found[x], found[y]].sort().join('|');
                    const list = pairSentences.get(key) ?? [];
                    if (list.length < 3) list.push(sent.replace(/\s+/g, ' ').trim().slice(0, 110));
                    pairSentences.set(key, list);
                }
            }
        }
        // AR77 缺陷 346：语义别名候选只来自「标记词紧邻」通道，漏掉两类真实同人：
        //
        //   | 对 | 共同点 | 原文证据 |
        //   |---|---|---|
        //   | 少炎农 ↔ 少炎公子 | 共享 2 字前缀「少炎」 | 「少炎公子‘少炎农’随身带的护身宝物」 |
        //   | 祁小雨 ↔ 青崖小雨 | 共享 2 字后缀「小雨」 | 「从今往后我祁小雨……叫青崖小雨！」 |
        //   | 小青 ↔ 空青蛇 | 共享 1 字 + 同句共现 3 句 | 「小青原本也是我燕山的一空青蛇……成为我的灵兽」 |
        //
        // 它们都不满足 verifyAliasPairs 的「差 1–2 字前缀/后缀」（少炎农/少炎公子 差 1 字但
        // 不是前缀/后缀；祁小雨/青崖小雨 差 2 字但不是前缀/后缀；小青/空青蛇 零重叠），
        // 也没有道号/本名等标记词。
        //
        // 新增第三个候选通道（与前两条并集、同一份 prompt 与证据格式）：
        // - 共享 ≥2 字连续子串（孩子前缀/后缀之外的中间重叠也收）；
        // - 或 同句共现 ≥2 次 且 共享 ≥1 个汉字。
        // 两条都只是**候选入池**，是否同人仍由 LLM 判定（与 345 的判据 6/7 共用）；
        // 共享单字共现类在 176 角色名单上量测过：73 对进入、LLM 确认 5 对（其中 4 对为真同人）。
        const candidateKeys = new Set<string>(pairSentences.keys());
        const spanSentences: string[] = [];
        for (const span of spans) {
            const sent = text.slice(span.start, span.end);
            if (sent.length >= 4 && sent.length <= 200) spanSentences.push(sent);
        }
        const coCounts = new Map<string, number>();
        for (const sent of spanSentences) {
            const found: string[] = [];
            nameRe.lastIndex = 0;
            let m: RegExpExecArray | null;
            while ((m = nameRe.exec(sent)) !== null) {
                if (!found.includes(m[0])) found.push(m[0]);
            }
            if (found.length < 2) continue;
            for (let x = 0; x < found.length; x += 1) {
                for (let y = x + 1; y < found.length; y += 1) {
                    const key = [found[x], found[y]].sort().join('|');
                    coCounts.set(key, (coCounts.get(key) ?? 0) + 1);
                }
            }
        }
        const nameList = Array.from(nameSet);
        const shareContiguous = (a: string, b: string): boolean => {
            for (let i = 0; i + 1 < a.length; i += 1) {
                if (b.includes(a.slice(i, i + 2))) return true;
            }
            return false;
        };
        const shareChar = (a: string, b: string): boolean => {
            for (const ch of a) if (b.includes(ch)) return true;
            return false;
        };
        for (let i = 0; i < nameList.length; i += 1) {
            for (let j = i + 1; j < nameList.length; j += 1) {
                const a = nameList[i];
                const b = nameList[j];
                const key = [a, b].sort().join('|');
                if (candidateKeys.has(key)) continue;
                const contiguous = a.length >= 3 && b.length >= 3 && shareContiguous(a, b);
                const co = coCounts.get(key) ?? 0;
                const coShared = co >= 2 && shareChar(a, b);
                // AR77 缺陷 349：2 字短名（青青/小青）被「共现≥2」门槛漏掉——同名两人
                // 从不同句出现，只有 1 句同时叫到两人的共现句（「木子朔、青青：“师弟，小青…”」）。
                // 2 字短名 + 同句共现≥1 + 共享 ≥1 字 → 同样只作**候选入池**，是否同人仍交 LLM。
                // 实测在 170 人名册上只多 7 对（明月|赤明道祖、白叔|白衣姜君…），噪声可控。
                const shortCo = co >= 1 && shareChar(a, b) && (a.length <= 2 || b.length <= 2);
                if (!contiguous && !coShared && !shortCo) continue;
                candidateKeys.add(key);
            }
        }

        // AR77 缺陷 345：给候选对补「同句共现」证据（首/中/尾 均匀采样 ≤3 句）。
        //
        // 旧实现每对只给「标记词紧邻」的句子。实测 北冥 ↔ 厄孔至尊 只有 1 句：
        //   「我觉得就叫北冥至尊！」厄孔至尊连道。
        // 那是厄孔至尊在给北冥**提议称号**，两人其实是不同角色；模型只看这一句
        // 判 samePerson=true 0.8 → 经 北冥→纪宁 的链把 厄孔至尊 挂成纪宁的别名。
        // 两人实际有 33 句同句共现（「北冥，这位就是厄孔至尊。」
        // 「厄孔至尊和北冥都看向四周。」），全是两个独立人物在互动。
        // 把共现句附在标记句之后，模型才能看出「两个独立人物」而不是「同一人」。
        const pairCoSentences = new Map<string, string[]>();
        for (const sent of spanSentences) {
            const found: string[] = [];
            nameRe.lastIndex = 0;
            let m: RegExpExecArray | null;
            while ((m = nameRe.exec(sent)) !== null) {
                if (!found.includes(m[0])) found.push(m[0]);
            }
            if (found.length < 2) continue;
            for (let x = 0; x < found.length; x += 1) {
                for (let y = x + 1; y < found.length; y += 1) {
                    const key = [found[x], found[y]].sort().join('|');
                    if (!candidateKeys.has(key)) continue;
                    const coList = pairCoSentences.get(key) ?? [];
                    coList.push(sent.replace(/\s+/g, ' ').trim().slice(0, 110));
                    pairCoSentences.set(key, coList);
                }
            }
        }
        const keys = Array.from(candidateKeys);
        if (keys.length === 0) return [];

        // 2. 缓存键含文本指纹（AR77 缺陷 287 同类）
        const cacheKey = this.scopedCacheKey(
            'semalias::' + keys.join(',') + `::len=${text.length}::` + text.slice(0, 400)
            + `::genre=${this.options.genreReference ?? ''}`,
        );
        const cached = this.getFromCache(this.aliasPairCache, cacheKey);
        if (cached) return cached;

        // AR77 缺陷 350：第三通道（共享子串）收进来的候选对常常**零证据**——
        // 没有标记词句、也没有同句共现句（实测 170 人名单 109 对里 36 对为空证据，
        // 金钟天仙/金钟夭仙/金钟老祖 三对全在其中）。空证据时 LLM 只能靠「无原文佐证」
        // 判 false（0.4），三对金钟因此分裂成三条；同批给上各自证据句时判 true 0.86–0.96。
        //
        // 修：候选对没有任何证据时，补两人**各自的**示例句（独立出现，首/中/尾各 1 句，
        // 与 verifySemanticAliasPairs 的其它候选对同一份 prompt 与证据格式）。
        // 仍然不替 LLM 拍板：只把原文给到它面前。
        const ownSentenceFor = (name: string): string[] => {
            const out: string[] = [];
            const positions: number[] = [];
            let p = 0;
            while ((p = text.indexOf(name, p)) !== -1) { positions.push(p); p += name.length; }
            if (positions.length === 0) return out;
            // 最多采样 3 个位置，且后一个必须是独立区间（首/中/尾）
            const picked = positions.length <= 3
                ? positions
                : [0, Math.floor((positions.length - 1) / 2), positions.length - 1].map(k => positions[k]);
            for (const pos of picked) {
                // spans 有序：二分找包含 pos 的区间（避免 O(spans) 全量扫描）
                let lo = 0;
                let hi = spans.length - 1;
                let found: { start: number; end: number } | null = null;
                while (lo <= hi) {
                    const mid = (lo + hi) >> 1;
                    const cur = spans[mid];
                    if (cur.start <= pos && pos < cur.end) { found = cur; break; }
                    if (cur.end <= pos) lo = mid + 1;
                    else hi = mid - 1;
                }
                if (!found) continue;
                const sent = text.slice(found.start, found.end).replace(/\s+/g, ' ').trim().slice(0, 110);
                if (sent && !out.includes(sent)) out.push(sent);
            }
            return out;
        };
        const ownPairs = new Map<string, string[]>();
        for (const k of keys) {
            const sents = pairSentences.get(k) ?? [];
            const co = pairCoSentences.get(k) ?? [];
            if (sents.length + co.length > 0) continue;
            const [a, b] = k.split('|');
            const sentsA = ownSentenceFor(a);
            const sentsB = ownSentenceFor(b);
            ownPairs.set(k, [`「${a}」：`, ...sentsA.map(s => `   原文：${s}`), `「${b}」：`, ...sentsB.map(s => `   原文：${s}`)]);
        }

        // AR77 缺陷 326 补：批次大小 16 → 8，且「漏答对重试一轮」。
        //
        // 真实重跑（task_mxxp88cn_ww5a4tf1）：92 个候选对分 6 批，模型在 16 对/批
        // 时输出偶发漏项/截断（直接探针 92 对只返回 79 条结果），漏掉的批次被静默
        // 跳过 → 北冥↔纪宁（LLM 判 true 0.95）恰好落在漏项里，190 人名单里仍是两条。
        // 现在：批大小减半到 8（输出更短不易截断），且每批未覆盖的候选对再重试一轮。
        const SEMANTIC_ALIAS_BATCH = 8;
        const MAX_ROUNDS = 2;
        // 2027-01-01：语义别名路径也注入题材语料参照（缺陷 362 漏了此路径）。
        // 与 aliasPair/relation/gender/personality 同一段落格式：题材术语不是人物名。
        const semanticGenreHint = this.options.genreReference && this.options.genreReference.trim()
            ? `

## 题材语料参照（AR77 缺陷 362）

${this.options.genreReference.trim()}

上面「题材语料」里的种族/境界/势力/器物/功法名词是题材设定术语，不是人物名——判断两个名字是否同一人时不要把它们当作角色。`
            : '';
        const systemPrompt = SEMANTIC_ALIAS_SYSTEM_PROMPT + semanticGenreHint;

        try {
            const answered = new Map<string, AliasPairResult>();
            let pending = keys.slice();
            for (let round = 0; round < MAX_ROUNDS && pending.length > 0; round += 1) {
                const nextPending: string[] = [];
                for (let off = 0; off < pending.length; off += SEMANTIC_ALIAS_BATCH) {
                    const batch = pending.slice(off, off + SEMANTIC_ALIAS_BATCH);
                    const blocks = batch.map((k, idx) => {
                        const [a, b] = k.split('|');
                        const own = ownPairs.get(k);
                        if (own && own.length > 0) {
                            return `${idx + 1}. 「${a}」 vs 「${b}」\n${own.join('\n')}`;
                        }
                        const sents = pairSentences.get(k) ?? [];
                        const co = sampleEvenly(pairCoSentences.get(k) ?? [], 3);
                        const lines = sents.map(s => `   原文：${s}`);
                        for (const s of co) {
                            if (!lines.includes(`   原文：${s}`)) lines.push(`   原文：${s}`);
                        }
                        return `${idx + 1}. 「${a}」 vs 「${b}」\n${lines.join('\n')}`;
                    }).join('\n\n');
                    const userPrompt = `待判断的组合（共 ${batch.length} 个）：\n\n${blocks}\n\n请以 JSON 数组格式返回结果：`;
                    let parsed: Array<{
                        shortName?: string; longName?: string; samePerson?: boolean;
                        confidence?: number; reason?: string; aliasKind?: string;
                    }> | null = null;
                    try {
                        const response = await this.callLLM(
                            systemPrompt,
                            userPrompt,
                            this.options.llmModel,
                            this.options.temperature ?? DEFAULT_TEMPERATURE,
                            this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                            this.options.callOptions,
                        );
                        if (response.error) {
                            log.warn(`[LLMEnhancer] 语义别名判定返回错误（${response.error}），该批稍后重试`);
                        } else {
                            const p = this.parseJSONResponse<Array<{
                                shortName?: string; longName?: string; samePerson?: boolean;
                                confidence?: number; reason?: string; aliasKind?: string;
                            }>>(response.content);
                            if (Array.isArray(p)) parsed = p;
                            else log.warn('[LLMEnhancer] 语义别名判定返回无法解析为 JSON 数组，该批稍后重试');
                        }
                    } catch (e) {
                        log.warn('[LLMEnhancer] 语义别名判定调用异常，该批稍后重试:', e);
                    }
                    const batchSet = new Set(batch);
                    const covered = new Set<string>();
                    if (parsed) {
                        for (const r of parsed) {
                            if (!r || typeof r.shortName !== 'string' || typeof r.longName !== 'string') continue;
                            if (typeof r.samePerson !== 'boolean' || typeof r.confidence !== 'number') continue;
                            const k = [r.shortName, r.longName].sort().join('|');
                            if (!batchSet.has(k)) continue;
                            covered.add(k);
                            const kind = typeof r.aliasKind === 'string' ? r.aliasKind : '';
                            // 显式 aliasKind=无 且 samePerson=true → 视为描述性修饰，不采纳；
                            // aliasKind 缺失（模型偶发漏字段）时按 samePerson/confidence 采纳。
                            if (r.samePerson === true && kind === '无') continue;
                            answered.set(k, {
                                shortName: r.shortName,
                                longName: r.longName,
                                samePerson: r.samePerson,
                                confidence: Math.max(0, Math.min(1, r.confidence)),
                                reason: typeof r.reason === 'string' ? r.reason.slice(0, 40) : '',
                            });
                        }
                    }
                    for (const k of batch) {
                        if (!covered.has(k)) nextPending.push(k);
                    }
                }
                pending = nextPending;
            }
            if (pending.length > 0) {
                log.warn(`[LLMEnhancer] 语义别名判定重试后仍有 ${pending.length} 对未获结论：${pending.slice(0, 8).join('、')}`);
            }
            const results = Array.from(answered.values());
            // 2027-01-01 审计 P2：旧实现无条件缓存（空结果/部分结果也缓存），
            // 一次调用失败后同 enhancer 后续相同请求永久命中空缓存、不再重试。
            // 与 verifyAliasPairs 同口径：只有非空且无未覆盖对才写缓存。
            if (results.length > 0 && pending.length === 0) {
                this.setInCache(this.aliasPairCache, cacheKey, results);
            }
            return results;
        } catch (e) {
            const errMsg = e instanceof Error ? e.message : String(e);
            log.warn('[LLMEnhancer] 语义别名判定异常，跳过:', errMsg);
            return [];
        }
    }

    /**
     * 链式归并安全闸：对「被传递性并入」的候选对做一次**直接**复核（AR77 缺陷 345）。
     *
     * ## 为什么需要
     *
     * 别名归并是「每条 samePerson 判定直接生效 + resolve() 传递」。实测《莽荒纪》：
     *
     * | 判定 | 方向 |
     * |---|---|
     * | 北冥 ↔ 纪宁（真，0.99） | 北冥 → 纪宁 |
     * | 北冥 ↔ 厄孔至尊（误，0.8；唯一证据句是「我觉得就叫北冥至尊！」厄孔至尊连道） | 厄孔至尊 → 北冥 |
     *
     * 单看两条都是「直接判定」，但 resolve() 让 156 次的独立角色 厄孔至尊 顺着 北冥
     * 挂到了 47058 次的主角 纪宁 的别名上。**链式归并的 loser 从未被直接问过
     * 「它和最终主名是不是同一人」**——安全闸就是对 `name ↔ root` 直接送审，
     * 用「同句共现」证据（两人作为独立人物互动的句子占多数）判 samePerson=false 就 drop。
     *
     * 证据组成为主：每对最多 3 句均匀采样的共现句（而非只看标记句）——
     * 实测 北冥↔厄孔至尊 的 33 句共现全是「北冥，这位就是厄孔至尊。」
     * 「厄孔至尊和北冥都看向四周。」这类两个独立人物的互动。
     *
     * @param names - 待复核的角色名列表（含并入的 loser 与最终主名）
     * @param pairs - 链式嫌疑对（`name` = loser，`root` = 最终主名）
     * @param text - 全文
     * @returns 直接复核为「同一人」的 pair key 集合（`name|root`）
     */
    async verifyChainedAliasPairs(
        names: string[],
        pairs: Array<{ name: string; root: string }>,
        text: string,
    ): Promise<Set<string>> {
        const confirmed = new Set<string>();
        if (pairs.length === 0 || !text) return confirmed;

        const nameSet = new Set(names.filter(n => n && n.length >= 2));
        for (const p of pairs) {
            if (p.name.length >= 2) nameSet.add(p.name);
            if (p.root.length >= 2) nameSet.add(p.root);
        }
        if (nameSet.size < 2) return confirmed;
        const sorted = Array.from(nameSet).sort((a, b) => b.length - a.length);
        const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const nameRe = new RegExp(sorted.map(escapeRe).join('|'), 'g');
        const wanted = new Set(pairs.map(p => [p.name, p.root].sort().join('|')));
        const coSentences = new Map<string, string[]>();
        for (const span of splitSentenceSpans(text)) {
            const sent = text.slice(span.start, span.end);
            if (sent.length < 4 || sent.length > 200) continue;
            const found: string[] = [];
            nameRe.lastIndex = 0;
            let m: RegExpExecArray | null;
            while ((m = nameRe.exec(sent)) !== null) {
                if (!found.includes(m[0])) found.push(m[0]);
            }
            if (found.length < 2) continue;
            for (let x = 0; x < found.length; x += 1) {
                for (let y = x + 1; y < found.length; y += 1) {
                    const key = [found[x], found[y]].sort().join('|');
                    if (!wanted.has(key)) continue;
                    const list = coSentences.get(key) ?? [];
                    list.push(sent.replace(/\s+/g, ' ').trim().slice(0, 110));
                    coSentences.set(key, list);
                }
            }
        }

        const cacheKey = this.scopedCacheKey(
            'chainalias::' + pairs.map(p => `${p.name}|${p.root}`).join(',')
            + `::len=${text.length}::` + text.slice(0, 400)
            + `::genre=${this.options.genreReference ?? ''}`,
        );
        const cached = this.getFromCache(this.aliasPairCache, cacheKey);
        if (cached) {
            // 2027-01-01 审计 P1：缓存里只存了「带共现证据对」的 LLM 结果——
            // 无证据对（走「不否决、直接保留」分支）不在缓存里；旧实现在这里
            // 直接 return，导致同一 enhancer 第二次命中缓存时把它们误判为「未确认」→ 被 drop。
            // 命中后补回无证据保留集合（与 miss 路径同口径）。
            for (const p of pairs) {
                const k = [p.name, p.root].sort().join('|');
                if ((coSentences.get(k) ?? []).length === 0) confirmed.add(k);
            }
            for (const r of cached) {
                if (r.samePerson !== true) continue;
                const pairKey = [r.shortName, r.longName].sort().join('|');
                const coCount = (coSentences.get(pairKey) ?? []).length;
                const mentions = Math.max(
                    (text.match(new RegExp(escapeRe(r.shortName), 'g')) ?? []).length,
                    (text.match(new RegExp(escapeRe(r.longName), 'g')) ?? []).length,
                );
                if (admitVerdict('alias', {
                    confidence: r.confidence ?? 0,
                    mentions,
                    snippets: Math.max(1, coCount),
                }).admitted) {
                    confirmed.add(pairKey);
                }
            }
            return confirmed;
        }

        // AR77 缺陷 346 补：没有同句共现句的链式对**不送 LLM**，直接保留（不 drop）。
        //
        // 实测（task_my82r8fi_i9ztogzj，173 角色）：`空青蛇王→空青蛇→小青`、
        // `青青→空青蛇→小青`、`金钟天仙→金钟→…` 的 A↔C 对（小青 vs 空青蛇王、小青 vs 青青）
        // 全文同句共现 0–1 句 → prompt 里是「（无共现句）」→ LLM 凭空气判 false →
        // 链式安全闸 drop 了本来正确的间接归并（`空青蛇王` 81 次、`青青` 139 次被拆成独立条目）。
        // 链式安全闸要防的是「有证据却被判同人」的误并（345: 厄孔至尊 33 句共现全是独立互动）；
        // 无共现证据时无法证明是误并 → 保留原链式归并（不因缺证据而否决）。
        const pairsWithEvidence = pairs.filter(p => (coSentences.get([p.name, p.root].sort().join('|')) ?? []).length > 0);
        const pairsWithoutEvidence = pairs.filter(p => (coSentences.get([p.name, p.root].sort().join('|')) ?? []).length === 0);
        if (pairsWithoutEvidence.length > 0) {
            for (const p of pairsWithoutEvidence) {
                // 无证据 = 不否决：加入「保留」集合（调用方对不在集合里的才 drop）
                confirmed.add([p.name, p.root].sort().join('|'));
            }
            log.info(
                `[LLMEnhancer] 链式别名复核：${pairsWithoutEvidence.length} 对无同句共现证据，保留链式归并`
                + `（${pairsWithoutEvidence.slice(0, 6).map(p => `${p.name}→${p.root}`).join('、')}）`,
            );
        }
        if (pairsWithEvidence.length === 0) return confirmed;

        const BATCH = 8;
        const chainGenreHint = this.options.genreReference && this.options.genreReference.trim()
            ? `

## 题材语料参照（AR77 缺陷 362）

${this.options.genreReference.trim()}

上面「题材语料」里的种族/境界/势力/器物/功法名词是题材设定术语，不是人物名——判断两个名字是否同一人时不要把它们当作角色。`
            : '';
        const systemPrompt = `你是一个中文小说实体消歧专家。给定若干「名字A / 名字B」组合，以及它们在原文中**同句共现**的句子片段，判断两个名字**是否指同一个人物角色**。${chainGenreHint}

## 什么算同一个人

- 一个是另一个的道号、外号、别称、本名、尊称
- 别名/尊称/简称

## 什么不算

1. 句子只是并列提到两个人（如「北冥，这位就是厄孔至尊」「厄孔至尊和北冥都看向四周」→ 两人不同）
2. 只是师徒/兄弟/亲属关系
3. 只是同名/同姓/同族
4. 名字出现在物品/功法/地名里
5. 描述性修饰（白袍）不是固定称呼
6. 句子是某人提议/称呼把另一个角色叫作某个称号 → 只是提议，不代表同一个人

## 输出要求

只输出 JSON 数组，每项：
- shortName: 名字A（原样返回）
- longName: 名字B（原样返回）
- samePerson: true / false
- confidence: 0-1
- reason: 不超过 30 字

**每个组合都必须有一项输出，不要遗漏。**`;

        try {
            const answered = new Map<string, AliasPairResult>();
            let pending = pairsWithEvidence.slice();
            for (let round = 0; round < 2 && pending.length > 0; round += 1) {
                const nextPending: typeof pending = [];
                for (let off = 0; off < pending.length; off += BATCH) {
                    const batch = pending.slice(off, off + BATCH);
                    const blocks = batch.map((p, idx) => {
                        const key = [p.name, p.root].sort().join('|');
                        const sents = sampleEvenly(coSentences.get(key) ?? [], 3);
                        return `${idx + 1}. 「${p.name}」 vs 「${p.root}」\n`
                            + sents.map(s => `   原文：${s}`).join('\n');
                    }).join('\n\n');
                    const userPrompt = `待判断的组合（共 ${batch.length} 个）：\n\n${blocks}\n\n请以 JSON 数组格式返回结果：`;
                    let parsed: Array<{ shortName?: string; longName?: string; samePerson?: boolean; confidence?: number; reason?: string }> | null = null;
                    try {
                        const response = await this.callLLM(
                            systemPrompt,
                            userPrompt,
                            this.options.llmModel,
                            this.options.temperature ?? DEFAULT_TEMPERATURE,
                            this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                            this.options.callOptions,
                        );
                        if (response.error) {
                            log.warn(`[LLMEnhancer] 链式别名复核返回错误（${response.error}），该批稍后重试`);
                        } else {
                            const p = this.parseJSONResponse<Array<{ shortName?: string; longName?: string; samePerson?: boolean; confidence?: number; reason?: string }>>(response.content);
                            if (Array.isArray(p)) parsed = p;
                            else log.warn('[LLMEnhancer] 链式别名复核返回无法解析为 JSON 数组，该批稍后重试');
                        }
                    } catch (e) {
                        log.warn('[LLMEnhancer] 链式别名复核调用异常，该批稍后重试:', e);
                    }
                    const batchKeys = new Set(batch.map(p => [p.name, p.root].sort().join('|')));
                    const covered = new Set<string>();
                    if (parsed) {
                        for (const r of parsed) {
                            if (!r || typeof r.shortName !== 'string' || typeof r.longName !== 'string') continue;
                            if (typeof r.samePerson !== 'boolean' || typeof r.confidence !== 'number') continue;
                            const k = [r.shortName, r.longName].sort().join('|');
                            if (!batchKeys.has(k)) continue;
                            covered.add(k);
                            answered.set(k, {
                                shortName: r.shortName,
                                longName: r.longName,
                                samePerson: r.samePerson,
                                confidence: Math.max(0, Math.min(1, r.confidence)),
                                reason: typeof r.reason === 'string' ? r.reason.slice(0, 40) : '',
                            });
                        }
                    }
                    for (const p of batch) {
                        if (!covered.has([p.name, p.root].sort().join('|'))) nextPending.push(p);
                    }
                }
                pending = nextPending;
            }
            const results = Array.from(answered.values());
            if (results.length > 0) this.setInCache(this.aliasPairCache, cacheKey, results);
            for (const r of results) {
                if (r.samePerson !== true) continue;
                const pairKey = [r.shortName, r.longName].sort().join('|');
                const coCount = (coSentences.get(pairKey) ?? []).length;
                const mentions = Math.max(
                    (text.match(new RegExp(escapeRe(r.shortName), 'g')) ?? []).length,
                    (text.match(new RegExp(escapeRe(r.longName), 'g')) ?? []).length,
                );
                if (admitVerdict('alias', {
                    confidence: r.confidence ?? 0,
                    mentions,
                    snippets: Math.max(1, coCount),
                }).admitted) {
                    confirmed.add(pairKey);
                }
            }
            return confirmed;
        } catch (e) {
            const errMsg = e instanceof Error ? e.message : String(e);
            log.warn('[LLMEnhancer] 链式别名复核异常，跳过:', errMsg);
            return confirmed;
        }
    }

    /**
     * 将 LLM 校验结果应用到候选列表，更新置信度
     */
    private applyVerifyResults(
        candidates: CharacterCandidate[],
        results: CharacterVerifyResult[]
    ): CharacterCandidate[] {
        const resultMap = new Map<string, CharacterVerifyResult>();
        for (const r of results) {
            if (r && typeof r.name === 'string' && typeof r.isCharacter === 'number') {
                resultMap.set(r.name, r);
            }
        }

        return candidates.map(candidate => {
            const result = resultMap.get(candidate.name);
            if (!result) {
                return { ...candidate };
            }

            const llmConfidence = Math.max(0, Math.min(1, result.isCharacter));
            const originalConfidence = candidate.confidence;

            // AR77 缺陷 167：LLM **明确否定**时不能加权回填。
            //
            // 旧实现一律 `原统计置信度 × 0.4 + LLM 置信度 × 0.6`：
            // 伪角色（如「夏王朝」556 次出场 → 统计置信度 1.0）即便 LLM 判 0，
            // 也得到 `1.0 × 0.4 + 0 × 0.6 = 0.40`，仍高于过滤阈值 0.35 → 照样落库。
            // 这正是「人设报告里一直有 周围 / 白学宫 / 万象真 / 夏王朝」的直接原因。
            //
            // 判据：LLM 给出低于 VERIFY_NEGATIVE_THRESHOLD 的置信度视为「判定不是角色」，
            // 此时直接采用 LLM 值——因为「一个词出现很多次」恰恰是势力名/界域名的特征，
            // 不该成为留存的理由。
            const blendedConfidence = llmConfidence < VERIFY_NEGATIVE_THRESHOLD
                ? llmConfidence
                : originalConfidence * 0.4 + llmConfidence * 0.6;
            const finalConfidence = Math.max(0.01, Math.min(0.99, blendedConfidence));

            return {
                ...candidate,
                confidence: finalConfidence,
                source: 'llm' as const,
            };
        }).sort((a, b) => b.confidence - a.confidence);
    }

    /**
     * 用 LLM 抽取角色的称号、身份、别名
     * @param candidates 角色候选列表
     * @param textSample 文本样本（包含角色出现的上下文）
     * @returns 合并建议列表（character_merge 类型的建议）
     */
    async extractTitlesAndAliases(
        candidates: CharacterCandidate[],
        textSample: string
    ): Promise<AnalysisSuggestion[]> {
        if (candidates.length === 0 || !textSample || textSample.trim().length === 0) {
            return [];
        }

        const cacheKey = this.scopedCacheKey(
            candidates.map(c => c.name).join('|') + '::title::' + textSample
            + `::genre=${this.options.genreReference ?? ''}`
        );
        const cached = this.getFromCache(this.titleCache, cacheKey);
        if (cached) {
            log.debug(`[LLMEnhancer] 称号抽取命中缓存，${candidates.length} 个角色`);
            return this.titleResultsToSuggestions(cached);
        }

        try {
            const allResults: TitleAliasResult[] = [];

            for (let i = 0; i < candidates.length; i += TITLE_BATCH_SIZE) {
                const batch = candidates.slice(i, i + TITLE_BATCH_SIZE);
                const batchNames = batch.map(c => c.name);

                const { systemPrompt, userPrompt } = buildTitleAliasPrompt(
                    batchNames,
                    textSample,
                    this.options.genreReference,
                );

                const response = await this.callLLM(
                    systemPrompt,
                    userPrompt,
                    this.options.llmModel,
                    this.options.temperature ?? DEFAULT_TEMPERATURE,
                    this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                    this.options.callOptions,
                );

                if (response.error) {
                    log.warn(`[LLMEnhancer] 称号抽取 LLM 调用返回错误: ${response.error}，返回空`);
                    return [];
                }

                const batchResults = this.parseJSONResponse<TitleAliasResult[]>(response.content);
                if (!batchResults || !Array.isArray(batchResults)) {
                    log.warn('[LLMEnhancer] 称号抽取 LLM 返回内容无法解析为 JSON 数组，返回空');
                    return [];
                }

                allResults.push(...batchResults);
            }

            this.setInCache(this.titleCache, cacheKey, allResults);
            return this.titleResultsToSuggestions(allResults);
        } catch (e) {
            const errMsg = e instanceof Error ? e.message : String(e);
            log.warn('[LLMEnhancer] 称号抽取异常，返回空建议:', errMsg);
            return [];
        }
    }

    /**
     * 将称号抽取结果转换为 AnalysisSuggestion 格式
     */
    private titleResultsToSuggestions(results: TitleAliasResult[]): AnalysisSuggestion[] {
        const suggestions: AnalysisSuggestion[] = [];
        const now = Date.now();

        for (const result of results) {
            if (!result || !result.sourceName || !result.targetName) {
                continue;
            }

            const confidence = Math.max(0, Math.min(1, result.confidence ?? 0.5));
            if (confidence < 0.3) {
                continue;
            }

            suggestions.push({
                id: '',
                type: 'character_merge',
                status: 'pending',
                confidence,
                source: 'llm',
                payload: {
                    sourceName: result.sourceName,
                    targetName: result.targetName,
                    reason: result.reason,
                },
                createdAt: now,
                reason: result.reason || 'LLM 分析认为是同一角色的不同称呼',
                evidence: result.reason ? [result.reason] : [],
            });
        }

        return suggestions.sort((a, b) => b.confidence - a.confidence);
    }

    /**
     * 设置当前题材语料参照（AR77 缺陷 358）。
     *
     * 共享增强器跨任务复用时，任务识别出新题材后调用本方法刷新；
     * 为空时 verify prompt 不带题材参照（与旧行为一致）。
     *
     * @param reference - `buildGenreCorpusReference(genreId)` 的产物；undefined 清空
     */
    setGenreReference(reference?: string): void {
        this.options.genreReference = reference || undefined;
    }

    /**
     * 清空 LLM 调用缓存（AR77 缺陷 287：清全部判定缓存，不再漏 aliasPairCache 等）
     */
    clearLLMCache(): void {
        this.verifyCache.clear();
        this.titleCache.clear();
        this.aliasPairCache.clear();
        this.relationCache.clear();
        this.entityTypeCache.clear();
        this.entityMiningCache.clear();
        this.techniqueVerifyCache.clear();
        this.worldbuildingMineCache.clear();
        this.worldbuildingClassifyCache.clear();
        this.genreCorpusCurateCache.clear();
        this.commercialReviewCache.clear();
        this.rhythmReviewCache.clear();
        this.qualityReviewCache.clear();
        this.structureOrderCache.clear();
        this.showTellReviewCache.clear();
        this.genderVerifyCache.clear();
        this.personalityVerifyCache.clear();
        this.compoundWordCache.clear();
    }

    /**
     * 获取缓存统计信息
      * @returns number } 结果
     */
    getCacheStats(): { verifySize: number; titleSize: number; maxSize: number } {
        return {
            verifySize: this.verifyCache.size,
            titleSize: this.titleCache.size,
            maxSize: MAX_CACHE_SIZE,
        };
    }

    /**
     * 静态工具：为指定维度构建上下文摘要。
     *
     * 各维度的取样策略：
     * - personality/abilities: 取段落按角色密度排序，取前 3-5 段
     * - style: 取首章首段 + 中段 + 尾段
     * - rhythm: 取章节首尾段落
     * - foreshadow: 取伏笔候选上下文（简单方案：取首中尾段）
     * - goals/genre: 取文本前 500 字（默认）
     *
     * @param dimension 维度名
     * @param fullText 完整文本
     * @param paragraphs 段落数组（可选，未提供时按 \\n\\n 切分）
     * @returns 200-500 字的上下文摘要
     */
    static buildContextForDimension(
        dimension: LLMEnhanceDimension,
        fullText: string,
        paragraphs?: string[]
    ): string {
        if (!fullText) return '';

        const paras = paragraphs ?? fullText.split(/\n\n+/).map(p => p.trim()).filter(Boolean);
        if (paras.length === 0) return fullText.slice(0, 500);

        const MAX_CHARS = 500;

        switch (dimension) {
            case 'personality':
            case 'abilities': {
                // 简化方案：取前 3-5 段（角色密度计算需要角色名表，简化为前几段）
                const count = Math.min(5, paras.length);
                return paras.slice(0, count).join('\n\n').slice(0, MAX_CHARS);
            }
            case 'style': {
                // 首段 + 中段 + 尾段
                const head = paras[0] ?? '';
                const mid = paras[Math.floor(paras.length / 2)] ?? '';
                const tail = paras[paras.length - 1] ?? '';
                return [head, mid, tail].join('\n\n').slice(0, MAX_CHARS);
            }
            case 'rhythm': {
                // 章节首尾段落
                const head = paras.slice(0, 2).join('\n\n');
                const tail = paras.slice(-2).join('\n\n');
                return `${head}\n\n...\n\n${tail}`.slice(0, MAX_CHARS);
            }
            case 'foreshadow':
            case 'goals':
            case 'genre':
            default: {
                // 默认：取前 500 字
                return fullText.slice(0, MAX_CHARS);
            }
        }
    }
    /**
     * 用 LLM 复核角色性别（AR77 缺陷 303）。
     *
     * ## 为什么需要
     *
     * 纯统计用「句子代词归属 + 称谓 + 名字词尾」能修正大部分误判
     *（尉迟雪/苏尤姬/九莲/吕祖），但中文里「她」常指句中另一人，
     * 统计口径仍可能出错。性别是语义判断，交给 LLM 看证据句子定。
     *
     * @param items - 待复核角色（名字 + 原文证据片段）
     * @returns name → gender/confidence（解析失败返回空 Map，调用方保留统计值）
     */
    async verifyGendersWithLLM(
        items: Array<{ name: string; snippets: string[] }>,
    ): Promise<Map<string, { gender: 'male' | 'female' | 'unknown'; confidence: number }>> {
        const out = new Map<string, { gender: 'male' | 'female' | 'unknown'; confidence: number }>();
        if (!Array.isArray(items) || items.length === 0) return out;

        const VALID = new Set(['male', 'female', 'unknown']);
        const GENDER_BATCH = 20;
        for (let offset = 0; offset < items.length; offset += GENDER_BATCH) {
            const batch = items.slice(offset, offset + GENDER_BATCH);
            const cacheKey = this.scopedCacheKey(
                'gender::' + batch.map(i => `${i.name}|${JSON.stringify(i.snippets || [])}`).join('::') + `::genre=${this.options.genreReference ?? ''}`,
            );
            const cached = this.getFromCache(this.genderVerifyCache, cacheKey);
            if (cached) {
                const cachedBatchSet = new Set(batch.map(b => b.name));
                for (const item of cached) {
                    // 2027-01-01 审计 P2：缓存回放按当前批次名单过滤（解析路径有 batchSet 过滤）
                    if (!cachedBatchSet.has(item.name)) continue;
                    if (VALID.has(item.gender)) {
                        out.set(item.name, {
                            gender: item.gender as 'male' | 'female' | 'unknown',
                            confidence: item.confidence,
                        });
                    }
                }
                continue;
            }
            const { systemPrompt, userPrompt } = buildGenderVerifyPrompt(batch, this.options.genreReference);
            let response: { content: string; error?: string };
            try {
                response = await this.callLLM(
                    systemPrompt,
                    userPrompt,
                    this.options.llmModel,
                    this.options.temperature ?? DEFAULT_TEMPERATURE,
                    this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                    this.options.callOptions,
                );
            } catch (e) {
                log.warn('[LLMEnhancer] 性别复核调用异常，本批跳过:', e);
                continue;
            }
            if (response.error) {
                log.warn(`[LLMEnhancer] 性别复核返回错误（${response.error}），本批跳过`);
                continue;
            }
            const parsed = this.parseJSONResponse<Array<{ name: string; gender: string; confidence: number }>>(response.content);
            if (!Array.isArray(parsed)) {
                log.warn('[LLMEnhancer] 性别复核返回无法解析为 JSON 数组，本批跳过');
                continue;
            }
            const batchSet = new Set(batch.map(b => b.name));
            const normalized = parsed
                .filter(item => item && typeof item.name === 'string' && batchSet.has(item.name))
                .filter(item => typeof item.gender === 'string' && VALID.has(item.gender))
                .map(item => ({
                    name: item.name,
                    gender: item.gender,
                    confidence: Math.max(0, Math.min(1, Number(item.confidence) || 0)),
                }));
            this.setInCache(this.genderVerifyCache, cacheKey, normalized);
            for (const item of normalized) {
                out.set(item.name, {
                    gender: item.gender as 'male' | 'female' | 'unknown',
                    confidence: item.confidence,
                });
            }
        }
        return out;
    }

    /**
     * 用 LLM 归纳角色性格标签（AR77 缺陷 305）。
     *
     * @param items - 角色名 + 原文证据片段
     * @returns name → 标签数组/置信度（解析失败返回空 Map）
     */
    async verifyPersonalityWithLLM(
        items: Array<{ name: string; snippets: string[] }>,
    ): Promise<Map<string, { personality: string[]; confidence: number }>> {
        const out = new Map<string, { personality: string[]; confidence: number }>();
        if (!Array.isArray(items) || items.length === 0) return out;

        const PERSONA_BATCH = 16;
        for (let offset = 0; offset < items.length; offset += PERSONA_BATCH) {
            const batch = items.slice(offset, offset + PERSONA_BATCH);
            const cacheKey = this.scopedCacheKey(
                'persona::' + batch.map(i => `${i.name}|${JSON.stringify(i.snippets || [])}`).join('::') + `::genre=${this.options.genreReference ?? ''}`,
            );
            const cached = this.getFromCache(this.personalityVerifyCache, cacheKey);
            if (cached) {
                // 2027-01-01 审计 P2：缓存回放按当前批次名单过滤（解析路径有 batchSet 过滤）
                const batchNames = new Set(batch.map(i => i.name));
                for (const item of cached) {
                    if (!batchNames.has(item.name)) continue;
                    out.set(item.name, { personality: item.personality, confidence: item.confidence });
                }
                continue;
            }
            const { systemPrompt, userPrompt } = buildCharacterPersonalityPrompt(batch, this.options.genreReference);
            let response: { content: string; error?: string };
            try {
                response = await this.callLLM(
                    systemPrompt,
                    userPrompt,
                    this.options.llmModel,
                    this.options.temperature ?? DEFAULT_TEMPERATURE,
                    this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                    this.options.callOptions,
                );
            } catch (e) {
                log.warn('[LLMEnhancer] 性格复核调用异常，本批跳过:', e);
                continue;
            }
            if (response.error) {
                log.warn(`[LLMEnhancer] 性格复核返回错误（${response.error}），本批跳过`);
                continue;
            }
            const parsed = this.parseJSONResponse<Array<{ name: string; personality: unknown; confidence: number }>>(response.content);
            if (!Array.isArray(parsed)) {
                log.warn('[LLMEnhancer] 性格复核返回无法解析为 JSON 数组，本批跳过');
                continue;
            }
            const batchSet = new Set(batch.map(b => b.name));
            const normalized = parsed
                .filter(item => item && typeof item.name === 'string' && batchSet.has(item.name))
                .map(item => ({
                    name: item.name,
                    personality: Array.isArray(item.personality)
                        ? item.personality.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
                            .map(x => x.trim()).slice(0, 4)
                        : [],
                    confidence: Math.max(0, Math.min(1, Number(item.confidence) || 0)),
                }));
            this.setInCache(this.personalityVerifyCache, cacheKey, normalized);
            for (const item of normalized) {
                out.set(item.name, { personality: item.personality, confidence: item.confidence });
            }
        }
        return out;
    }

    /**
     * 判定「角色名 + 扩展字」是本人称呼还是吞并复合词（AR77 缺陷 328）。
     *
     * ## 为什么必须做
     *
     * 全文计数按最长匹配统计角色名，但「应龙」的 507 次里 418 次是「应龙卫」
     *（大夏王朝组织）、「刑天」616 次里 448 次是「刑天神」（另一位角色）、
     * 「翼蛇」610 次里 304 次是「翼蛇湖」（地名）、「孟婆」28 次里 13 次是「孟婆汤」。
     * 这些复合词把角色出场次数、共现关系、性别归属全部抬高；而「通合天仙」
     * 「孔撒道君」「雷万君」是本人全称必须计入。语义问题交给 LLM 逐条判定。
     *
     * @param items - 待判定项（角色名、扩展词、次数、证据句）
     * @returns 归类结果（按 character+word 去重）；解析失败返回空数组
     */
    async classifyCompoundWordsWithLLM(
        items: Array<{ character: string; word: string; count: number; total: number; snippets: string[] }>,
    ): Promise<CompoundWordResult[]> {
        if (!Array.isArray(items) || items.length === 0) return [];
        const COMPOUND_BATCH = 12;
        const results: CompoundWordResult[] = [];
        const seen = new Set<string>();
        for (let offset = 0; offset < items.length; offset += COMPOUND_BATCH) {
            const batch = items.slice(offset, offset + COMPOUND_BATCH);
            const cacheKey = this.scopedCacheKey(
                'compound::' + batch.map(i => `${i.character}|${i.word}|${i.count}`).join('::')
                + `::genre=${this.options.genreReference ?? ''}`,
            );
            const cached = this.getFromCache(this.compoundWordCache, cacheKey);
            if (cached) {
                for (const r of cached) {
                    const key = `${r.character}|${r.word}`;
                    if (!seen.has(key)) { seen.add(key); results.push(r); }
                }
                continue;
            }
            const { systemPrompt, userPrompt } = buildCompoundWordPrompt(batch, this.options.genreReference);
            let response: { content: string; error?: string };
            try {
                response = await this.callLLM(
                    systemPrompt,
                    userPrompt,
                    this.options.llmModel,
                    this.options.temperature ?? DEFAULT_TEMPERATURE,
                    this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                    this.options.callOptions,
                );
            } catch (e) {
                log.warn('[LLMEnhancer] 复合词归类调用异常，本批跳过:', e);
                continue;
            }
            if (response.error) {
                log.warn(`[LLMEnhancer] 复合词归类返回错误（${response.error}），本批跳过`);
                continue;
            }
            const parsed = this.parseJSONResponse<Array<{
                character?: string; word?: string; sameReferent?: boolean;
                kind?: string; confidence?: number; reason?: string;
            }>>(response.content);
            if (!Array.isArray(parsed)) {
                log.warn('[LLMEnhancer] 复合词归类返回无法解析为 JSON 数组，本批跳过');
                continue;
            }
            const batchKeys = new Set(batch.map(i => `${i.character}|${i.word}`));
            const normalized: CompoundWordResult[] = parsed
                .filter(item => item && typeof item.character === 'string' && typeof item.word === 'string')
                .filter(item => batchKeys.has(`${item.character}|${item.word}`))
                .map(item => ({
                    character: item.character as string,
                    word: item.word as string,
                    sameReferent: item.sameReferent === true,
                    kind: typeof item.kind === 'string' ? item.kind.slice(0, 10) : '',
                    confidence: Math.max(0, Math.min(1, Number(item.confidence) || 0)),
                    reason: typeof item.reason === 'string' ? item.reason.slice(0, 30) : '',
                }));
            this.setInCache(this.compoundWordCache, cacheKey, normalized);
            for (const r of normalized) {
                const key = `${r.character}|${r.word}`;
                if (!seen.has(key)) { seen.add(key); results.push(r); }
            }
        }
        return results;
    }

    /**
     * 用 LLM 判定角色对之间的关系类型（AR77 缺陷 171）。
     *
     * ## 为什么交给 LLM
     *
     * 规则版（词与两名字紧邻）把「父亲」从 12 条降到 2 条，但**并列句识别不出**：
     * `纪宁的父亲是纪一川，母亲是尉迟雪。` 里「母亲」与「纪宁」隔着逗号，
     * 被判 null。而中文的关系表达方式无穷多（「乃其生父」「正是家母」「结拜兄弟」
     * 「师徒名分」），任何规则表都补不全 —— 这属于语义理解。
     *
     * ## 分工
     *
     * 调用方（`character-deconstructor`）用共现频率筛出**值得判定的对**，
     * 只把这些对送进来，避免 O(n²) 全量请求。
     *
     * @param pairs - 待判定角色对（含名称与共现上下文片段）
     * @returns index → { relation, confidence }；解析失败返回空 Map（调用方降级到规则）
     */
    async classifyRelationsWithLLM(
        pairs: Array<{ a: string; b: string; contexts: string[] }>,
    ): Promise<Map<number, { relation: string; confidence: number }>> {
        const out = new Map<number, { relation: string; confidence: number }>();
        if (!Array.isArray(pairs) || pairs.length === 0) return out;

        const VALID = new Set(['父亲', '母亲', '师父', '徒弟', '师兄', '朋友', '敌人', '恋人', '亲人', '互动']);

        // 先算好每批的 offset，便于并发时把批内 index 映射回全局 index
        const batchOffsets: number[] = [];
        for (let offset = 0; offset < pairs.length; offset += RELATION_BATCH_SIZE) {
            batchOffsets.push(offset);
        }

        let cursor = 0;
        const worker = async (): Promise<void> => {
            while (cursor < batchOffsets.length) {
                const batchIndex = cursor;
                cursor += 1;
                const offset = batchOffsets[batchIndex];
                const batch = pairs.slice(offset, offset + RELATION_BATCH_SIZE);
                const cacheKey = this.scopedCacheKey(
                    batch.map(p => `${p.a}|${p.b}|${JSON.stringify(p.contexts || [])}`).join('::') + `::genre=${this.options.genreReference ?? ''}`,
                );
                const cached = this.getFromCache(this.relationCache, cacheKey);
                if (cached) {
                    for (const item of cached) {
                        const globalIndex = offset + item.index - 1;
                        // 2027-01-01 审计 P2：缓存回放补边界检查（模型可能返回 0/超界 index）
                        if (globalIndex < 0 || globalIndex >= pairs.length) continue;
                        out.set(globalIndex, { relation: item.relation, confidence: item.confidence });
                    }
                    continue;
                }

                const { systemPrompt, userPrompt } = buildRelationTypePrompt(batch, this.options.genreReference);
                let response: { content: string; error?: string };
                try {
                    response = await this.callLLM(
                        systemPrompt,
                        userPrompt,
                        this.options.llmModel,
                        this.options.temperature ?? DEFAULT_TEMPERATURE,
                        this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                        this.options.callOptions,
                    );
                } catch (e) {
                    log.warn(
                        `[LLMEnhancer] 关系判定第 ${batchIndex + 1}/${batchOffsets.length} 批异常，本批降级:`,
                        e,
                    );
                    continue;
                }

                if (response.error) {
                    log.warn(
                        `[LLMEnhancer] 关系判定第 ${batchIndex + 1}/${batchOffsets.length} 批`
                        + `返回错误（${response.error}），本批降级`,
                    );
                    continue;
                }

                const parsed = this.parseJSONResponse<Array<{
                    index: number;
                    relation: string;
                    confidence: number;
                }>>(response.content);
                if (!Array.isArray(parsed)) {
                    log.warn(
                        `[LLMEnhancer] 关系判定第 ${batchIndex + 1}/${batchOffsets.length} 批`
                        + '返回无法解析为 JSON 数组，本批降级',
                    );
                    continue;
                }

                const normalized = parsed
                    .filter(item => item && Number.isFinite(item.index) && typeof item.relation === 'string')
                    .map(item => ({
                        index: Number(item.index),
                        relation: VALID.has(item.relation) ? item.relation : '互动',
                        confidence: Math.max(0, Math.min(1, Number(item.confidence) || 0)),
                    }));

                this.setInCache(this.relationCache, cacheKey, normalized);
                for (const item of normalized) {
                    const globalIndex = offset + item.index - 1;
                    if (globalIndex >= 0 && globalIndex < pairs.length) {
                        out.set(globalIndex, { relation: item.relation, confidence: item.confidence });
                    }
                }
            }
        };

        const workerCount = Math.min(RELATION_CONCURRENCY, batchOffsets.length);
        await Promise.all(Array.from({ length: workerCount }, () => worker()));

        return out;
    }
    /**
     * 用 LLM 判定伏笔候选的实体类型（AR77 缺陷 172）。
     *
     * ## 与规则版的关系
     *
     * 规则版（`classifyForeshadowType`，7 层关键词/后缀）保留作为**降级路径**。
     * 有 LLM 时以 LLM 结果为准；LLM 不可用/失败时退回规则。
     *
     * 特别地，LLM 判 `other` 的候选应当被**剔除**（普通名词/碎片/数量词短语），
     * 这正是规则版做不到的——它必须给每个候选塞一个类型。
     *
     * @param items - 候选实体（名称 + 上下文片段）
     * @returns index → { type, confidence }；解析失败返回空 Map（调用方降级到规则）
     */
    async classifyEntityTypesWithLLM(
        items: Array<{ name: string; contexts: string[] }>,
    ): Promise<Map<number, { type: string; confidence: number }>> {
        const out = new Map<number, { type: string; confidence: number }>();
        if (!Array.isArray(items) || items.length === 0) return out;

        const VALID = new Set(['character', 'item', 'skill', 'setting', 'event', 'other']);

        for (let offset = 0; offset < items.length; offset += ENTITY_TYPE_BATCH_SIZE) {
            const batch = items.slice(offset, offset + ENTITY_TYPE_BATCH_SIZE);
            const cacheKey = this.scopedCacheKey(
                batch.map(i => `${i.name}|${JSON.stringify(i.contexts || [])}`).join('::')
                + `::genre=${this.options.genreReference ?? ''}`,
            );
            const cached = this.getFromCache(this.entityTypeCache, cacheKey);
            if (cached) {
                for (const item of cached) {
                    const globalIndex = offset + item.index - 1;
                    if (globalIndex >= 0 && globalIndex < items.length) {
                        out.set(globalIndex, { type: item.type, confidence: item.confidence });
                    }
                }
                continue;
            }

            const { systemPrompt, userPrompt } = buildForeshadowTypePrompt(batch, this.options.genreReference);
            let response: { content: string; error?: string };
            try {
                response = await this.callLLM(
                    systemPrompt,
                    userPrompt,
                    this.options.llmModel,
                    this.options.temperature ?? DEFAULT_TEMPERATURE,
                    this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                    this.options.callOptions,
                );
            } catch (e) {
                log.warn('[LLMEnhancer] 实体类型判定调用异常，本批降级:', e);
                continue;
            }

            if (response.error) {
                log.warn(`[LLMEnhancer] 实体类型判定返回错误（${response.error}），本批降级`);
                continue;
            }

            const parsed = this.parseJSONResponse<Array<{
                index: number;
                type: string;
                confidence: number;
            }>>(response.content);
            if (!Array.isArray(parsed)) {
                log.warn('[LLMEnhancer] 实体类型判定返回无法解析为 JSON 数组，本批降级');
                continue;
            }

            const normalized = parsed
                .filter(item => item && Number.isFinite(item.index) && typeof item.type === 'string')
                .map(item => ({
                    index: Number(item.index),
                    type: VALID.has(item.type) ? item.type : 'other',
                    confidence: Math.max(0, Math.min(1, Number(item.confidence) || 0)),
                }));

            this.setInCache(this.entityTypeCache, cacheKey, normalized);
            for (const item of normalized) {
                const globalIndex = offset + item.index - 1;
                if (globalIndex >= 0 && globalIndex < items.length) {
                    out.set(globalIndex, { type: item.type, confidence: item.confidence });
                }
            }
        }

        return out;
    }
    /**
     * 从高频词串里挖出实体名（AR77 缺陷 176）。
     *
     * 与 `classifyEntityTypesWithLLM` 的区别：
     * - 后者是**判定已有候选**的类型（候选来自后缀正则）；
     * - 本方法是**从高频串里发现新候选**（覆盖后缀表外的题材，如魔杖/机甲）。
     *
     * 两者结果合并后，才构成完整的实体池。
     *
     * @param candidates - 高频词串（频次降序）
     * @param sampleText - 原文片段（提供语境）
     * @returns 判为实体的项（name + kind）
     */
    async mineEntitiesWithLLM(
        candidates: string[],
        sampleText: string,
    ): Promise<Array<{ name: string; kind: string; confidence: number }>> {
        if (!Array.isArray(candidates) || candidates.length === 0) return [];

        const VALID = new Set(['character', 'item', 'skill', 'setting', 'event']);
        const found: Array<{ name: string; kind: string; confidence: number }> = [];

        for (let offset = 0; offset < candidates.length; offset += ENTITY_MINING_BATCH_SIZE) {
            const batch = candidates.slice(offset, offset + ENTITY_MINING_BATCH_SIZE);
            const cacheKey = this.scopedCacheKey(`mine::${batch.join('|')}::len=${sampleText.length}::${sampleText.slice(0, 200)}::genre=${this.options.genreReference ?? ''}`);
            const cached = this.getFromCache(this.entityMiningCache, cacheKey);
            if (cached) {
                found.push(...cached);
                continue;
            }

            const { systemPrompt, userPrompt } = buildEntityMiningPrompt(batch, sampleText, this.options.genreReference);
            let response: { content: string; error?: string };
            try {
                response = await this.callLLM(
                    systemPrompt,
                    userPrompt,
                    this.options.llmModel,
                    this.options.temperature ?? DEFAULT_TEMPERATURE,
                    this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                    this.options.callOptions,
                );
            } catch (e) {
                log.warn('[LLMEnhancer] 实体挖掘调用异常，本批跳过:', e);
                continue;
            }
            if (response.error) {
                log.warn(`[LLMEnhancer] 实体挖掘返回错误（${response.error}），本批跳过`);
                continue;
            }

            const parsed = this.parseJSONResponse<Array<{
                name: string;
                kind: string;
                confidence: number;
            }>>(response.content);
            if (!Array.isArray(parsed)) {
                log.warn('[LLMEnhancer] 实体挖掘返回无法解析为 JSON 数组，本批跳过');
                continue;
            }

            // 只收模型明确判为实体的项，且 name 必须在原候选里（防幻觉）
            const batchSet = new Set(batch);
            const normalized = parsed
                .filter(item => item && typeof item.name === 'string')
                .filter(item => batchSet.has(item.name))
                .map(item => ({
                    name: item.name,
                    kind: VALID.has(item.kind) ? item.kind : 'other',
                    confidence: Math.max(0, Math.min(1, Number(item.confidence) || 0)),
                }))
                .filter(item => item.kind !== 'other' && item.confidence >= MINING_MIN_CONFIDENCE);

            this.setInCache(this.entityMiningCache, cacheKey, normalized);
            found.push(...normalized);
        }

        return found;
    }
    /**
     * 复核技法识别结果（AR77 缺陷 178）。
     *
     * 规则靠关键词共现命中，最常见的误判是**同词不同义**：
     * - 「系统」→ 科幻的计算机系统 / 悬疑的公安系统，被误判成「系统流」
     * - 「笑」→ 冷笑/苦笑，被误判成「搞笑」
     * - 「抱」→ 抱有希望，被误判成「甜宠」
     *
     * 这里只做**复核**（给定候选，判断是否真的存在），不让 LLM 自由发挥——
     * 候选通常 5–15 个，成本可控，且保留规则的高召回。
     *
     * @param candidates - 规则产出的技法候选（名称 + 命中次数 + 置信度）
     * @param sampleText - 原文片段
     * @returns index → exists 置信度；解析失败返回空 Map（调用方保留规则结果）
     */
    async verifyTechniquesWithLLM(
        candidates: Array<{ name: string; count: number; confidence: number }>,
        sampleText: string,
    ): Promise<Map<number, { exists: number; reason: string }>> {
        const out = new Map<number, { exists: number; reason: string }>();
        if (!Array.isArray(candidates) || candidates.length === 0) return out;

        const cacheKey = this.scopedCacheKey(
            `tech::${candidates.map(c => c.name).join('|')}::len=${sampleText.length}::${sampleText.slice(0, 200)}::genre=${this.options.genreReference ?? ''}`,
        );
        const cached = this.getFromCache(this.techniqueVerifyCache, cacheKey);
        if (cached) {
            for (const item of cached) {
                const index = item.index - 1;
                if (index >= 0 && index < candidates.length) {
                    out.set(index, { exists: item.exists, reason: item.reason });
                }
            }
            return out;
        }

        const { systemPrompt, userPrompt } = buildTechniqueVerifyPrompt(candidates, sampleText, this.options.genreReference);
        let response: { content: string; error?: string };
        try {
            response = await this.callLLM(
                systemPrompt,
                userPrompt,
                this.options.llmModel,
                this.options.temperature ?? DEFAULT_TEMPERATURE,
                this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                this.options.callOptions,
            );
        } catch (e) {
            log.warn('[LLMEnhancer] 技法复核调用异常，保留规则结果:', e);
            return out;
        }
        if (response.error) {
            log.warn(`[LLMEnhancer] 技法复核返回错误（${response.error}），保留规则结果`);
            return out;
        }

        const parsed = this.parseJSONResponse<Array<{
            index: number;
            exists: number;
            reason: string;
        }>>(response.content);
        if (!Array.isArray(parsed)) {
            log.warn('[LLMEnhancer] 技法复核返回无法解析为 JSON 数组，保留规则结果');
            return out;
        }

        const normalized = parsed
            .filter(item => item && Number.isFinite(item.index))
            .map(item => ({
                index: Number(item.index),
                exists: Math.max(0, Math.min(1, Number(item.exists) || 0)),
                reason: typeof item.reason === 'string' ? item.reason.slice(0, 40) : '',
            }));

        this.setInCache(this.techniqueVerifyCache, cacheKey, normalized);
        for (const item of normalized) {
            const index = item.index - 1;
            if (index >= 0 && index < candidates.length) {
                out.set(index, { exists: item.exists, reason: item.reason });
            }
        }
        return out;
    }
    /**
     * 从高频词串里挖世界观设定（AR77 缺陷 179）。
     *
     * 与 `mineEntitiesWithLLM` 的分工：
     * - 后者挖**叙事实体**（人物/物品/功法/地点/事件），供伏笔维度用；
     * - 本方法只挖**世界规则类设定**（力量体系/种族/地理/政治/经济/文化/宗教/历史/科技/组织）。
     *
     * 存在意义：修掉「候选只来自固定关键词表 → 换题材抽不到」这个结构性缺陷。
     *
     * @param candidates - 高频词串（频次降序）
     * @param sampleText - 原文片段
     * @returns 判为设定的项（name + category + confidence）
     */
    async mineWorldbuildingWithLLM(
        candidates: string[],
        sampleText: string,
    ): Promise<Array<{ name: string; category: string; confidence: number }>> {
        if (!Array.isArray(candidates) || candidates.length === 0) return [];

        const VALID = new Set([
            'geography', 'history', 'politics', 'economy', 'culture',
            'religion', 'magic_system', 'race', 'technology', 'organization',
        ]);
        const found: Array<{ name: string; category: string; confidence: number }> = [];

        for (let offset = 0; offset < candidates.length; offset += WORLDBUILDING_BATCH_SIZE) {
            const batch = candidates.slice(offset, offset + WORLDBUILDING_BATCH_SIZE);
            const cacheKey = this.scopedCacheKey(`wbmine::${batch.join('|')}::len=${sampleText.length}::${sampleText.slice(0, 200)}::genre=${this.options.genreReference ?? ''}`);
            const cached = this.getFromCache(this.worldbuildingMineCache, cacheKey);
            if (cached) {
                found.push(...cached);
                continue;
            }

            const { systemPrompt, userPrompt } = buildWorldbuildingMinePrompt(batch, sampleText, this.options.genreReference);
            let response: { content: string; error?: string };
            try {
                response = await this.callLLM(
                    systemPrompt,
                    userPrompt,
                    this.options.llmModel,
                    this.options.temperature ?? DEFAULT_TEMPERATURE,
                    this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                    this.options.callOptions,
                );
            } catch (e) {
                log.warn('[LLMEnhancer] 世界观挖掘调用异常，本批跳过:', e);
                continue;
            }
            if (response.error) {
                log.warn(`[LLMEnhancer] 世界观挖掘返回错误（${response.error}），本批跳过`);
                continue;
            }

            const parsed = this.parseJSONResponse<Array<{
                name: string;
                category: string;
                confidence: number;
            }>>(response.content);
            if (!Array.isArray(parsed)) {
                log.warn('[LLMEnhancer] 世界观挖掘返回无法解析为 JSON 数组，本批跳过');
                continue;
            }

            // 只收模型明确判为设定的项，且 name 必须在原候选里（防幻觉）
            const batchSet = new Set(batch);
            const normalized = parsed
                .filter(item => item && typeof item.name === 'string')
                .filter(item => batchSet.has(item.name))
                .map(item => ({
                    name: item.name,
                    category: VALID.has(item.category) ? item.category : 'other',
                    confidence: Math.max(0, Math.min(1, Number(item.confidence) || 0)),
                }))
                .filter(item => item.category !== 'other' && item.confidence >= WORLDBUILDING_MIN_CONFIDENCE);

            this.setInCache(this.worldbuildingMineCache, cacheKey, normalized);
            found.push(...normalized);
        }

        return found;
    }

    /**
     * 复核并归类世界观设定候选（AR77 缺陷 179）。
     *
     * 规则版 `extractWorldbuilding` 有两个病：
     * 1. **把动词/泛词当设定**（莽荒纪实测：「覆灭」「历史」「纪元」被判历史类）
     * 2. **跨题材归错类**（同一个词在不同题材作用不同）
     *
     * 这里只做**复核 + 归类**，不让 LLM 自由发挥——候选来自规则召回，保留高召回，
     * 由 LLM 定去留与类别。
     *
     * @param items - 候选（名称 + 上下文片段）
     * @param genreReference - 可选：当前题材的语料参照（AR77 缺陷 355，来自 `buildGenreCorpusReference`）
     * @returns index → { category, confidence, reason }；解析失败返回空 Map（调用方降级到规则分类）
     */
    async classifyWorldbuildingWithLLM(
        items: Array<{ name: string; contexts: string[] }>,
        genreReference?: string,
    ): Promise<Map<number, { category: string; confidence: number; reason: string }>> {
        const out = new Map<number, { category: string; confidence: number; reason: string }>();
        if (!Array.isArray(items) || items.length === 0) return out;

        const VALID = new Set([
            'geography', 'history', 'politics', 'economy', 'culture',
            'religion', 'magic_system', 'race', 'technology', 'organization', 'other',
        ]);

        for (let offset = 0; offset < items.length; offset += ENTITY_TYPE_BATCH_SIZE) {
            const batch = items.slice(offset, offset + ENTITY_TYPE_BATCH_SIZE);
            const cacheKey = this.scopedCacheKey(
                batch.map(i => `${i.name}|${(i.contexts || []).join('')}`).join('::')
                + `::genre=${genreReference ?? ''}`,
            );
            const cached = this.getFromCache(this.worldbuildingClassifyCache, cacheKey);
            if (cached) {
                for (const item of cached) {
                    const globalIndex = offset + item.index - 1;
                    if (globalIndex >= 0 && globalIndex < items.length) {
                        out.set(globalIndex, {
                            category: item.category,
                            confidence: item.confidence,
                            reason: item.reason,
                        });
                    }
                }
                continue;
            }

            const { systemPrompt, userPrompt } = buildWorldbuildingClassifyPrompt(batch, genreReference);
            let response: { content: string; error?: string };
            try {
                response = await this.callLLM(
                    systemPrompt,
                    userPrompt,
                    this.options.llmModel,
                    this.options.temperature ?? DEFAULT_TEMPERATURE,
                    this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                    this.options.callOptions,
                );
            } catch (e) {
                log.warn('[LLMEnhancer] 世界观归类调用异常，本批降级:', e);
                continue;
            }
            if (response.error) {
                log.warn(`[LLMEnhancer] 世界观归类返回错误（${response.error}），本批降级`);
                continue;
            }

            const parsed = this.parseJSONResponse<Array<{
                index: number;
                category: string;
                confidence: number;
                reason: string;
            }>>(response.content);
            if (!Array.isArray(parsed)) {
                log.warn('[LLMEnhancer] 世界观归类返回无法解析为 JSON 数组，本批降级');
                continue;
            }

            const normalized = parsed
                .filter(item => item && Number.isFinite(item.index))
                .map(item => ({
                    index: Number(item.index),
                    category: VALID.has(item.category) ? item.category : 'other',
                    confidence: Math.max(0, Math.min(1, Number(item.confidence) || 0)),
                    reason: typeof item.reason === 'string' ? item.reason.slice(0, 40) : '',
                }));

            this.setInCache(this.worldbuildingClassifyCache, cacheKey, normalized);
            for (const item of normalized) {
                const globalIndex = offset + item.index - 1;
                if (globalIndex >= 0 && globalIndex < items.length) {
                    out.set(globalIndex, {
                        category: item.category,
                        confidence: item.confidence,
                        reason: item.reason,
                    });
                }
            }
        }

        return out;
    }

    /**
     * 题材语料策展（AR77 缺陷 357）：从拆解产出的 worldbuilding 设定里，
     * 让 LLM 判断哪些值得进入该题材的**通用语料**（race/powerTier/faction/artifact/technique）。
     *
     * ## 为什么
     *
     * 内置题材语料是种子，网文在变（新境界/新种族/新流派）。拆解出的 worldbuilding
     * 里有「这本书独有的设定名词」，但一本书的词不等于「该题材的通用语料」——
     * 必须由 LLM 判断「跨书通用」而不是「本书专有」（如「夏王朝」「纪宁」判 other）。
     *
     * ## 边界
     *
     * - 只做**策展**（给 kind + confidence），是否入库由调用方按多信号综合判定
     *   （confidence / 频次 / 跨章覆盖 / 来源，见 `filterLearnableCandidates`）；
     * - 学到的条目只进语料召回/prompt 参照，不直接判「是不是角色/设定」；
     * - 每批 20 个，失败降级返回空（不影响拆解主流程）。
     *
     * @param genreId - 题材 id
     * @param displayName - 题材中文名
     * @param candidates - 候选（name + 原 worldbuilding 类别 + 出现次数）
     * @param existingNames - 该题材语料已有词（跳过不学）
     * @returns 策展结果（name → { kind, confidence, reason }），解析失败返回空 Map
     * @example
     * ```ts
     * const verdicts = await enhancer.curateGenreCorpusWithLLM('cultivation', '修仙',
     *   [{ name: '紫府', category: 'magic_system', count: 176 }], ['炼气期']);
     * verdicts.get('紫府')?.kind; // 'powerTier'
     * ```
     */
    async curateGenreCorpusWithLLM(
        genreId: string,
        displayName: string,
        candidates: Array<{ name: string; category: string; count?: number }>,
        existingNames: string[] = [],
    ): Promise<Map<string, { kind: string; confidence: number; reason: string }>> {
        const out = new Map<string, { kind: string; confidence: number; reason: string }>();
        if (!Array.isArray(candidates) || candidates.length === 0) return out;

        const VALID = new Set(['race', 'powerTier', 'faction', 'artifact', 'technique', 'other']);
        for (let offset = 0; offset < candidates.length; offset += ENTITY_TYPE_BATCH_SIZE) {
            const batch = candidates.slice(offset, offset + ENTITY_TYPE_BATCH_SIZE);
            // 2027-01-01 审计 P2：缓存键补 displayName 与 existingNames 摘要
            // （prompt 依赖这两个上下文，旧键只有候选+count → 换书/换已有词表时命中旧缓存）。
            const existingDigest = existingNames.slice(0, 40).join(',');
            const cacheKey = this.scopedCacheKey(
                `gccurate::${genreId}::${displayName}::${existingDigest}::${batch.map(c => `${c.name}:${c.category}:${c.count ?? 0}`).join('|')}`,
            );
            const cached = this.getFromCache(this.genreCorpusCurateCache, cacheKey);
            if (cached) {
                for (const item of cached) {
                    const globalIndex = offset + item.index - 1;
                    const c = candidates[globalIndex];
                    if (c) out.set(c.name, { kind: item.kind, confidence: item.confidence, reason: item.reason });
                }
                continue;
            }

            const { systemPrompt, userPrompt } = buildGenreCorpusCuratePrompt(genreId, displayName, batch, existingNames);
            let response: { content: string; error?: string };
            try {
                response = await this.callLLM(
                    systemPrompt,
                    userPrompt,
                    this.options.llmModel,
                    this.options.temperature ?? DEFAULT_TEMPERATURE,
                    this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                    this.options.callOptions,
                );
            } catch (e) {
                log.warn('[LLMEnhancer] 题材语料策展调用异常，本批跳过:', e);
                continue;
            }
            if (response.error) {
                log.warn(`[LLMEnhancer] 题材语料策展返回错误（${response.error}），本批跳过`);
                continue;
            }
            const parsed = this.parseJSONResponse<Array<{ index: number; kind: string; confidence: number; reason: string }>>(response.content);
            if (!Array.isArray(parsed)) {
                log.warn('[LLMEnhancer] 题材语料策展返回无法解析为 JSON 数组，本批跳过');
                continue;
            }
            const normalized = parsed
                .filter(item => item && Number.isFinite(item.index))
                .map(item => ({
                    index: Number(item.index),
                    kind: VALID.has(item.kind) ? item.kind : 'other',
                    confidence: Math.max(0, Math.min(1, Number(item.confidence) || 0)),
                    reason: typeof item.reason === 'string' ? item.reason.slice(0, 40) : '',
                }));
            this.setInCache(this.genreCorpusCurateCache, cacheKey, normalized);
            for (const item of normalized) {
                const c = candidates[offset + item.index - 1];
                if (c) out.set(c.name, { kind: item.kind, confidence: item.confidence, reason: item.reason });
            }
        }
        return out;
    }

    /**
     * 复核商业价值的关键子分（AR77 缺陷 190）。
     *
     * `CommercialDeconstructor` 的 10 个子分全部由关键词命中数算出，
     * 占比 60% 的前三章总分**没有任何语义复核**。
     * 典型误判是「同词不同义」——「内心的冲突」不算开篇冲突、
     * 科幻的「系统」不是金手指、「他希望他死」不算正向情绪。
     *
     * 这里只做**判定**（strong/reasonable/weak/absent），不重算分数：
     * 规则分与判定由调用方按权重合并，保留可解释性。
     *
     * @param items - 待复核子分（key + 中文名 + 规则分 + 命中证据）
     * @param chapterText - 前三章原文
     * @returns key → { verdict, reason, confidence }；解析失败返回空 Map（调用方保留规则分）
     */
    async reviewCommercialWithLLM(
        items: Array<{ key: string; label: string; ruleScore: number; evidence: string[] }>,
        chapterText: string,
    ): Promise<Map<string, { verdict: string; reason: string; confidence: number }>> {
        const out = new Map<string, { verdict: string; reason: string; confidence: number }>();
        if (!Array.isArray(items) || items.length === 0) return out;

        const VALID = new Set(['strong', 'reasonable', 'weak', 'absent']);
        const cacheKey = this.scopedCacheKey(
            `comm::${items.map(i => `${i.key}:${i.ruleScore}`).join('|')}::${chapterText.slice(0, 200)}`,
        );
        const cached = this.getFromCache(this.commercialReviewCache, cacheKey);
        if (cached) {
            for (const item of cached) {
                out.set(item.key, { verdict: item.verdict, reason: item.reason, confidence: item.confidence });
            }
            return out;
        }

        const { systemPrompt, userPrompt } = buildCommercialReviewPrompt(items, chapterText);
        let response: { content: string; error?: string };
        try {
            response = await this.callLLM(
                systemPrompt,
                userPrompt,
                this.options.llmModel,
                this.options.temperature ?? DEFAULT_TEMPERATURE,
                this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                this.options.callOptions,
            );
        } catch (e) {
            log.warn('[LLMEnhancer] 商业价值复核调用异常，保留规则分:', e);
            return out;
        }
        if (response.error) {
            log.warn(`[LLMEnhancer] 商业价值复核返回错误（${response.error}），保留规则分`);
            return out;
        }

        const parsed = this.parseJSONResponse<Array<{
            key: string;
            verdict: string;
            reason: string;
            confidence: number;
        }>>(response.content);
        if (!Array.isArray(parsed)) {
            log.warn('[LLMEnhancer] 商业价值复核返回无法解析为 JSON 数组，保留规则分');
            return out;
        }

        // AR77 缺陷 193：模型可能把**中文标签**当 key 返回
        //（实测 qwen2.5:7b 返回 [{"key":"开篇冲突"}]）。
        // 若严格按英文 key 过滤，全部 10 项都会被丢弃，LLM 白调 12 秒。
        // 这里做双向映射：英文 key 与中文 label 都接受，统一归一到英文 key。
        const keyByLabel = new Map(items.map(i => [i.label, i.key]));
        const validKeys = new Set(items.map(i => i.key));
        const normalized = parsed
            .filter(item => item && typeof item.key === 'string')
            .map(item => {
                const raw = String(item.key).trim();
                const normalizedKey = validKeys.has(raw)
                    ? raw
                    : keyByLabel.get(raw) ?? null;
                if (!normalizedKey) return null;
                return {
                    key: normalizedKey,
                    verdict: VALID.has(item.verdict) ? item.verdict : 'reasonable',
                    reason: typeof item.reason === 'string' ? item.reason.slice(0, 50) : '',
                    confidence: Math.max(0, Math.min(1, Number(item.confidence) || 0)),
                };
            })
            .filter((item): item is NonNullable<typeof item> => item !== null);

        this.setInCache(this.commercialReviewCache, cacheKey, normalized);
        for (const item of normalized) {
            out.set(item.key, { verdict: item.verdict, reason: item.reason, confidence: item.confidence });
        }
        return out;
    }

    /**
     * 复核节奏维度的钩子与爽点类型（AR77 缺陷 192）。
     *
     * ## 为什么需要
     *
     * `buildRhythmPrompt` 原本输出的 `events` / `pacing` 在
     * `RhythmAnalysisResult` 里不存在、全仓无消费方——节奏维度
     * 调了 LLM 却把结论扔掉（违反 R-T8）。
     * 于是钩子类型、爽点类型这些「判断用」名单一条都没被复核。
     *
     * ## 本方法的输出对齐
     *
     * 返回的 key 直接对应 `HookAnalysisResult.hooks[].type` 与
     * `coolPoints[].type`，调用方可原地写回，不会又变成死字段。
     *
     * @param hooks - 规则识别的钩子（章节号 + 类型 + 摘录）
     * @param coolPoints - 规则识别的爽点（位置 + 类型 + 摘录）
     * @param sampleText - 原文片段
     * @returns 复核结论列表（kind + index + verdict + newType）
     */
    async reviewRhythmWithLLM(
        hooks: Array<{ chapterIndex: number; type: string; excerpt: string }>,
        coolPoints: Array<{ position: number; type: string; excerpt: string }>,
        sampleText: string,
    ): Promise<Array<{
        kind: 'hook' | 'coolPoint';
        index: number;
        verdict: 'confirmed' | 'reclassified' | 'absent';
        newType: string;
        reason: string;
        confidence: number;
    }>> {
        if (hooks.length === 0 && coolPoints.length === 0) return [];

        const cacheKey = this.scopedCacheKey(
            `rhythm::${hooks.map(h => `${h.chapterIndex}:${h.type}`).join('|')}`
            + `::${coolPoints.map(c => `${c.type}`).join('|')}`
            + `::${sampleText.slice(0, 200)}`,
        );
        const cached = this.getFromCache(this.rhythmReviewCache, cacheKey);
        if (cached) return cached;

        const { systemPrompt, userPrompt } = buildRhythmReviewPrompt(hooks, coolPoints, sampleText);
        let response: { content: string; error?: string };
        try {
            response = await this.callLLM(
                systemPrompt,
                userPrompt,
                this.options.llmModel,
                this.options.temperature ?? DEFAULT_TEMPERATURE,
                this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                this.options.callOptions,
            );
        } catch (e) {
            log.warn('[LLMEnhancer] 节奏复核调用异常，保留规则类型:', e);
            return [];
        }
        if (response.error) {
            log.warn(`[LLMEnhancer] 节奏复核返回错误（${response.error}），保留规则类型`);
            return [];
        }

        const parsed = this.parseJSONResponse<Array<{
            kind: string;
            index: number;
            verdict: string;
            newType?: string;
            reason?: string;
            confidence?: number;
        }>>(response.content);
        if (!Array.isArray(parsed)) {
            log.warn('[LLMEnhancer] 节奏复核返回无法解析为 JSON 数组，保留规则类型');
            return [];
        }

        const VERDICTS = new Set(['confirmed', 'reclassified', 'absent']);
        type RhythmVerdict = {
            kind: 'hook' | 'coolPoint';
            index: number;
            verdict: 'confirmed' | 'reclassified' | 'absent';
            newType: string;
            reason: string;
            confidence: number;
        };
        const allVerdicts: RhythmVerdict[] = parsed
            .filter(item => item && Number.isFinite(item.index))
            .map((item): RhythmVerdict => ({
                kind: item.kind === 'coolPoint' ? 'coolPoint' : 'hook',
                index: Number(item.index) - 1,
                verdict: VERDICTS.has(String(item.verdict))
                    ? (String(item.verdict) as RhythmVerdict['verdict'])
                    : 'confirmed',
                newType: typeof item.newType === 'string' ? item.newType.slice(0, 20) : '',
                reason: typeof item.reason === 'string' ? item.reason.slice(0, 40) : '',
                confidence: Math.max(0, Math.min(1, Number(item.confidence) || 0)),
            }));
        const normalized = allVerdicts
            .filter(item => {
                // 越界保护
                if (item.kind === 'hook') return item.index >= 0 && item.index < hooks.length;
                return item.index >= 0 && item.index < coolPoints.length;
            });

        this.setInCache(this.rhythmReviewCache, cacheKey, normalized);
        return normalized;
    }

    /**
     * 复核章节质量六维（AR77 缺陷 194）。
     *
     * `WritingQualityEngine` 的六个维度全部由关键词命中算出，
     * 而 `overallScore >= 65/70` 会落盘成 `quality_passed`。
     * 典型误判与已修的「系统流」同型：
     * - 「计算机系统」→ 判为金手指开篇钩子
     * - 「如果他来了，我们就走」→「如」被计为比喻
     * - 主角叫「林风」「云逸」→ 每次点名都加环境描写分
     *
     * ## key 映射（吸取缺陷 193 的教训）
     *
     * prompt 列表带 `key="language"` 形式，并要求原样返回；
     * 代码侧同时接受中文 label，统一归一到英文 key。
     *
     * @param items - 待复核维度（key + 中文名 + 规则分 + 命中证据）
     * @param chapterText - 章节原文
     * @returns key → { verdict, reason, confidence }；解析失败返回空 Map（调用方保留规则分）
     */
    async reviewQualityDimensionsWithLLM(
        items: Array<{ key: string; label: string; ruleScore: number; evidence: string[] }>,
        chapterText: string,
    ): Promise<Map<string, { verdict: string; reason: string; confidence: number }>> {
        const out = new Map<string, { verdict: string; reason: string; confidence: number }>();
        if (!Array.isArray(items) || items.length === 0) return out;

        const VALID = new Set(['strong', 'reasonable', 'weak', 'absent']);
        const cacheKey = this.scopedCacheKey(
            `wqe::${items.map(i => `${i.key}:${i.ruleScore.toFixed(0)}`).join('|')}::${chapterText.slice(0, 200)}`,
        );
        const cached = this.getFromCache(this.qualityReviewCache, cacheKey);
        if (cached) {
            for (const item of cached) {
                out.set(item.key, { verdict: item.verdict, reason: item.reason, confidence: item.confidence });
            }
            return out;
        }

        const { systemPrompt, userPrompt } = buildQualityDimensionReviewPrompt(items, chapterText);
        let response: { content: string; error?: string };
        try {
            response = await this.callLLM(
                systemPrompt,
                userPrompt,
                this.options.llmModel,
                this.options.temperature ?? DEFAULT_TEMPERATURE,
                this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                this.options.callOptions,
            );
        } catch (e) {
            log.warn('[LLMEnhancer] 质量维度复核调用异常，保留规则分:', e);
            return out;
        }
        if (response.error) {
            log.warn(`[LLMEnhancer] 质量维度复核返回错误（${response.error}），保留规则分`);
            return out;
        }

        const parsed = this.parseJSONResponse<Array<{
            key: string;
            verdict: string;
            reason: string;
            confidence: number;
        }>>(response.content);
        if (!Array.isArray(parsed)) {
            log.warn('[LLMEnhancer] 质量维度复核返回无法解析为 JSON 数组，保留规则分');
            return out;
        }

        // 缺陷 193 的教训：模型可能把中文 label 当 key 返回
        const keyByLabel = new Map(items.map(i => [i.label, i.key]));
        const validKeys = new Set(items.map(i => i.key));
        const normalized = parsed
            .filter(item => item && typeof item.key === 'string')
            .map(item => {
                const raw = String(item.key).trim();
                const normalizedKey = validKeys.has(raw) ? raw : keyByLabel.get(raw) ?? null;
                if (!normalizedKey) return null;
                return {
                    key: normalizedKey,
                    verdict: VALID.has(item.verdict) ? item.verdict : 'reasonable',
                    reason: typeof item.reason === 'string' ? item.reason.slice(0, 50) : '',
                    confidence: Math.max(0, Math.min(1, Number(item.confidence) || 0)),
                };
            })
            .filter((item): item is NonNullable<typeof item> => item !== null);

        this.setInCache(this.qualityReviewCache, cacheKey, normalized);
        for (const item of normalized) {
            out.set(item.key, { verdict: item.verdict, reason: item.reason, confidence: item.confidence });
        }
        return out;
    }


    /**
     * 复核叙事顺序候选（AR77 缺陷 220）。
     *
     * `StructureDeconstructor` 的 `order.type` 完全由「段首标记词计数」决定，
     * 典型误判：「远处的山一如往昔」的比喻被算闪回、
     * 「最终他还是走了」被算预叙、「他想起要买菜」被算回忆。
     *
     * 只做判定（confirmed/rejected），不重算统计量。
     *
     * @param candidates - 疑似闪回/预叙的段落（位置 + 摘录 + 命中词）
     * @param sampleText - 原文片段
     * @returns index → { verdict, reason }；解析失败返回空 Map（调用方保留规则结果）
     */
    async reviewStructureOrderWithLLM(
        candidates: Array<{ position: number; kind: 'analeptic' | 'proleptic'; excerpt: string; matchedWord: string }>,
        sampleText: string,
    ): Promise<Map<number, { verdict: 'confirmed' | 'rejected'; reason: string }>> {
        const out = new Map<number, { verdict: 'confirmed' | 'rejected'; reason: string }>();
        if (!Array.isArray(candidates) || candidates.length === 0) return out;

        const cacheKey = this.scopedCacheKey(
            `structorder::${candidates.map(c => `${c.position.toFixed(2)}:${c.matchedWord}`).join('|')}`
            + `::${sampleText.slice(0, 200)}`,
        );
        const cached = this.getFromCache(this.structureOrderCache, cacheKey);
        if (cached) {
            for (const item of cached) {
                const index = item.index - 1;
                if (index >= 0 && index < candidates.length) {
                    out.set(index, { verdict: item.verdict, reason: item.reason });
                }
            }
            return out;
        }

        const { systemPrompt, userPrompt } = buildStructureOrderReviewPrompt(candidates, sampleText);
        let response: { content: string; error?: string };
        try {
            response = await this.callLLM(
                systemPrompt,
                userPrompt,
                this.options.llmModel,
                this.options.temperature ?? DEFAULT_TEMPERATURE,
                this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                this.options.callOptions,
            );
        } catch (e) {
            log.warn('[LLMEnhancer] 叙事顺序复核调用异常，保留规则结果:', e);
            return out;
        }
        if (response.error) {
            log.warn(`[LLMEnhancer] 叙事顺序复核返回错误（${response.error}），保留规则结果`);
            return out;
        }

        const parsed = this.parseJSONResponse<Array<{
            index: number;
            verdict: string;
            reason: string;
        }>>(response.content);
        if (!Array.isArray(parsed)) {
            log.warn('[LLMEnhancer] 叙事顺序复核返回无法解析为 JSON 数组，保留规则结果');
            return out;
        }

        const VALID = new Set(['confirmed', 'rejected']);
        const normalized = parsed
            .filter(item => item && Number.isFinite(item.index))
            .map(item => ({
                index: Number(item.index),
                verdict: (VALID.has(String(item.verdict)) ? String(item.verdict) : 'confirmed') as 'confirmed' | 'rejected',
                reason: typeof item.reason === 'string' ? item.reason.slice(0, 40) : '',
            }))
            .filter(item => item.index >= 1 && item.index <= candidates.length);

        this.setInCache(this.structureOrderCache, cacheKey, normalized);
        for (const item of normalized) {
            out.set(item.index - 1, { verdict: item.verdict, reason: item.reason });
        }
        return out;
    }

    /**
     * 复核展示/讲述段落判定（AR77 缺陷 223）。
     *
     * `ReadabilityDeconstructor` 是最后一个零 LLM 的拆解器。
     * 词表命中不是语义证据：「剑芒太快」因「太」被判 tell、
     * 「说来缓慢，实则一瞬」因过渡语被判 show。
     *
     * 只做判定（show/tell/mixed），不重算比例；调用方按判定覆盖 type 后重算百分比。
     *
     * @param segments - 待复核段落（序号 + 规则判定 + 摘录）
     * @param sampleText - 原文片段
     * @returns index → { type, reason }；解析失败返回空 Map（调用方保留规则判定）
     */
    async reviewShowTellWithLLM(
        segments: Array<{ index: number; ruleType: 'show' | 'tell' | 'mixed'; excerpt: string }>,
        sampleText: string,
    ): Promise<Map<number, { type: 'show' | 'tell' | 'mixed'; reason: string }>> {
        const out = new Map<number, { type: 'show' | 'tell' | 'mixed'; reason: string }>();
        if (!Array.isArray(segments) || segments.length === 0) return out;

        const cacheKey = this.scopedCacheKey(
            `showtell::${segments.map(s => `${s.index}:${s.ruleType}`).join('|')}`
            + `::${sampleText.slice(0, 200)}`,
        );
        const cached = this.getFromCache(this.showTellReviewCache, cacheKey);
        if (cached) {
            for (const item of cached) {
                const index = item.index - 1;
                if (index >= 0 && index < segments.length) {
                    out.set(index, { type: item.type, reason: item.reason });
                }
            }
            return out;
        }

        const { systemPrompt, userPrompt } = buildShowTellReviewPrompt(segments, sampleText);
        let response: { content: string; error?: string };
        try {
            response = await this.callLLM(
                systemPrompt,
                userPrompt,
                this.options.llmModel,
                this.options.temperature ?? DEFAULT_TEMPERATURE,
                this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
                this.options.callOptions,
            );
        } catch (e) {
            log.warn('[LLMEnhancer] 展示/讲述复核调用异常，保留规则结果:', e);
            return out;
        }
        if (response.error) {
            log.warn(`[LLMEnhancer] 展示/讲述复核返回错误（${response.error}），保留规则结果`);
            return out;
        }

        const parsed = this.parseJSONResponse<Array<{ index: number; type: string; reason: string }>>(response.content);
        if (!Array.isArray(parsed)) {
            log.warn('[LLMEnhancer] 展示/讲述复核返回无法解析为 JSON 数组，保留规则结果');
            return out;
        }

        const VALID = new Set(['show', 'tell', 'mixed']);
        const normalized = parsed
            .filter(item => item && Number.isFinite(item.index))
            .map(item => ({
                index: Number(item.index),
                type: (VALID.has(String(item.type)) ? String(item.type) : 'mixed') as 'show' | 'tell' | 'mixed',
                reason: typeof item.reason === 'string' ? item.reason.slice(0, 40) : '',
            }))
            .filter(item => item.index >= 1 && item.index <= segments.length);

        this.setInCache(this.showTellReviewCache, cacheKey, normalized);
        for (const item of normalized) {
            out.set(item.index - 1, { type: item.type, reason: item.reason });
        }
        return out;
    }

}