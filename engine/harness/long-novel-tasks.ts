/**
 * long-novel-tasks.ts - feature-level single-call contracts for the long novel.
 *
 * Each task uses exactly one logical AI call. Local validators may reject the
 * result, but the runner never makes a hidden second AI call.
 */
import { buildHumanVoiceBlock } from '@/engine/prompts/human-voice';
import { formatExemplarBlock, selectExemplars, type ExemplarSample } from '@/engine/prompts/style-exemplars';
import { singleCallRunner, type SingleCallResult } from './single-call-runner';
import { parseJsonObject, validateFields, type OutputContract } from './structured-output';
import type { AIEngine } from '@/engine/ai-engine';
import type { CreationMode } from '@/shared/creation-mode';

/**
 * 从被截断/未闭合的 JSON 里抢救 `"body": "..."` 字符串（缺陷 114）。
 *
 * 真实事故：定向修订要求模型把**完整正文**塞进 JSON 的 `body` 字段，但
 * `maxTokens: 8192` 装不下「正文 + JSON 转义 + dimensions」——5,177 字的正文
 * 转义后已接近上限，`finish_reason=length` 一到 JSON 就断在中途，
 * `parseJsonObject` 直接返回 null，界面只报「结构化输出校验失败：无法解析结构化输出」，
 * 修订完全没生效。实测第 1 章就撞在这上面。
 *
 * 抢救策略：定位 `"body"` 键后的字符串起始引号，逐字符扫描到未转义结束引号
 * 或文本末尾（截断场景），把已产出的部分还原出来。还原后仍要过
 * `validateRevision` 的长度门槛，够长才接受——不降低校验标准。
 *
 * @param raw - 模型原始输出
 * @param key - 要抢救的字段名（body / rewritten / polished）
 * @returns 抢救出的正文；无法定位时返回空串
 * @example
 * ```ts
 * rescueJsonStringField('{"dimensions":[],"body":"第一段\\n第二段', 'body'); // '第一段\n第二段'
 * ```
 */
export function rescueJsonStringField(raw: string, key: string): string {
    const text = String(raw || '');
    const keyPattern = new RegExp(`"${key}"\\s*:\\s*"`, 'g');
    const keyMatch = keyPattern.exec(text);
    if (!keyMatch) return '';
    let out = '';
    let escaped = false;
    for (let i = keyMatch.index + keyMatch[0].length; i < text.length; i++) {
        const ch = text[i];
        if (escaped) {
            // 还原 JSON 转义：\n \t \" \\ \uXXXX（\u 交给下面的分支整体处理）
            if (ch === 'n') out += '\n';
            else if (ch === 't') out += '\t';
            else if (ch === 'r') out += '\r';
            else if (ch === 'u') {
                const hex = text.slice(i + 1, i + 5);
                if (/^[0-9a-fA-F]{4}$/.test(hex)) {
                    out += String.fromCharCode(parseInt(hex, 16));
                    i += 4;
                }
            } else out += ch;
            escaped = false;
            continue;
        }
        if (ch === '\\') { escaped = true; continue; }
        if (ch === '"') break;   // 正常结束
        out += ch;
    }
    return out;
}

/**
 * DeaiSingleCallResult 类型定义。
 */
export interface DeaiSingleCallResult {
    issues: string[];
    rewritten: string;
    selfCheck: string;
}

/**
 * RefineSingleCallResult 类型定义。
 */
export interface RefineSingleCallResult {
    issues: string[];
    polished: string;
    selfCheck: string;
}

/**
 * RevisionSingleCallResult 类型定义。
 */
export interface RevisionSingleCallResult {
    dimensions: Array<{ dimension: string; changed: boolean; note: string }>;
    body: string;
}

const deaiContract: OutputContract<DeaiSingleCallResult> = {
    id: 'long.deai.single-call',
    format: 'json',
    fields: [
        { key: 'issues', type: 'string[]', required: true, description: 'AI 痕迹问题清单，每条一句话' },
        { key: 'rewritten', type: 'string', required: true, description: '完整重写后的正文' },
        { key: 'selfCheck', type: 'string', required: false, description: '自检结论' },
    ],
    // 缺陷 114：与 revision 同一风险（完整正文塞 JSON + 输出上限）。
    parse: raw => {
        const parsed = parseJsonObject<DeaiSingleCallResult>(raw);
        if (parsed && typeof parsed.rewritten === 'string' && parsed.rewritten.trim()) return parsed;
        const rescued = rescueJsonStringField(raw, 'rewritten');
        if (!rescued.trim()) return null;
        return {
            issues: Array.isArray(parsed?.issues) ? parsed.issues : [],
            rewritten: rescued,
            selfCheck: typeof parsed?.selfCheck === 'string' ? parsed.selfCheck : '',
        };
    },
    describe: () => '',
};

const refineContract: OutputContract<RefineSingleCallResult> = {
    id: 'long.refine.single-call',
    format: 'json',
    fields: [
        { key: 'issues', type: 'string[]', required: true, description: '自检发现的问题清单' },
        { key: 'polished', type: 'string', required: true, description: '精修后的完整正文' },
        { key: 'selfCheck', type: 'string', required: false, description: '自检总结' },
    ],
    // 缺陷 114：同上，截断时抢救 polished 字段。
    parse: raw => {
        const parsed = parseJsonObject<RefineSingleCallResult>(raw);
        if (parsed && typeof parsed.polished === 'string' && parsed.polished.trim()) return parsed;
        const rescued = rescueJsonStringField(raw, 'polished');
        if (!rescued.trim()) return null;
        return {
            issues: Array.isArray(parsed?.issues) ? parsed.issues : [],
            polished: rescued,
            selfCheck: typeof parsed?.selfCheck === 'string' ? parsed.selfCheck : '',
        };
    },
    describe: () => '',
};

const revisionContract: OutputContract<RevisionSingleCallResult> = {
    id: 'long.targeted-revision.single-call',
    format: 'json',
    fields: [
        {
            key: 'dimensions',
            // 逐维度修订说明是数组；旧声明写成 object，而 validateFields 明确拒绝数组，
            // 导致定向修订无论模型怎么输出都必然失败。
            type: 'array',
            required: true,
            description: '每个质量维度的修订说明，形如 [{"dimension":"...","changed":true,"note":"..."}]',
        },
        { key: 'body', type: 'string', required: true, description: '修订后的完整正文' },
    ],
    // 缺陷 114：完整正文塞进 JSON 时极易在 maxTokens 处截断，
    // 纯 JSON.parse 会直接判失败。截断时从原始输出抢救 body 字段，
    // 仍由 validateRevision 的长度门槛把关（不降低标准）。
    parse: raw => {
        const parsed = parseJsonObject<RevisionSingleCallResult>(raw);
        if (parsed && typeof parsed.body === 'string' && parsed.body.trim()) return parsed;
        const rescued = rescueJsonStringField(raw, 'body');
        if (!rescued.trim()) return null;
        return {
            dimensions: Array.isArray(parsed?.dimensions) ? parsed.dimensions : [],
            body: rescued,
        };
    },
    describe: () => '',
};

function describeContract(contract: OutputContract): string {
    if (!contract.fields) return '';
    return [
        '输出必须是一个 JSON 对象，不要解释，不要 Markdown 代码块以外的内容。',
        ...contract.fields.map(field => `- ${field.key} (${field.type}${field.required ? ', 必填' : ''}): ${field.description}`),
    ].join('\n');
}

function validateDeai(value: DeaiSingleCallResult): string[] {
    const issues = validateFields(value as unknown as Record<string, unknown>, deaiContract.fields as never || []);
    if (!value.rewritten || value.rewritten.replace(/\s/g, '').length < 100) {
        issues.push('重写正文过短或为空');
    }
    if (value.rewritten && value.rewritten === value.issues?.join('\n')) {
        issues.push('重写正文不能是问题清单');
    }
    return issues;
}

function validateRefine(value: RefineSingleCallResult): string[] {
    const issues = validateFields(value as unknown as Record<string, unknown>, refineContract.fields as never || []);
    if (!value.polished || value.polished.replace(/\s/g, '').length < 100) {
        issues.push('精修正文过短或为空');
    }
    return issues;
}

/**
 * 定向修订结果校验（导出供单测锁定「dimensions 必须是数组」）
 *
 * @param value - 值
 * @returns 结果数组
 */
export function validateRevision(value: RevisionSingleCallResult): string[] {
    const issues = validateFields(value as unknown as Record<string, unknown>, revisionContract.fields as never || []);
    if (!Array.isArray(value.dimensions)) issues.push('dimensions 必须是数组');
    if (!value.body || value.body.replace(/\s/g, '').length < 100) issues.push('修订正文过短或为空');
    return issues;
}

/**
 * LongNovelSingleCallTasks 类。
 */
export class LongNovelSingleCallTasks {
    constructor(
        private readonly ai: AIEngine,
        /** 人味约束模式（样文优先 / 旧配额）；由宿主注入，默认样文优先 */
        private readonly voiceMode: () => 'exemplar' | 'quota' = () => 'exemplar',
    ) {}

    /**
     * 人味约束块：样文优先（默认）或旧配额。
     * 样文按场景类型挑 3 段，注入「照着写」，取代旧版 23 条数值配额。
     */
    private voiceBlock(): string {
        if (this.voiceMode() === 'quota') return buildHumanVoiceBlock({ mode: 'quota' });
        const samples: ExemplarSample[] = selectExemplars({ limit: 3 });
        return buildHumanVoiceBlock({
            mode: 'exemplar',
            exemplarBlock: formatExemplarBlock(samples),
        });
    }

    /**
     * deai 方法。
     * @param bodyText - 参数值
     * @param options - 配置项
      * @returns SingleCallResult<DeaiSingleCallResult> 实例
     */
    async deai(
        bodyText: string,
        options?: {
            mode?: CreationMode;
            projectId?: string;
            writingRules?: string;
            signal?: AbortSignal;
            /**
             * 外部覆盖的提示词（2026-11-28）。
             *
             * 消痕弹窗里给了用户两个可编辑的提示词框，但此前**完全不生效**——
             * 这里原本自己拼死提示词，弹窗里的编辑是纯摆设。现在传入即用。
             * 不传时保持原内置提示词，行为不变。
             */
            systemPromptOverride?: string;
            userPromptOverride?: string;
        }
    ): Promise<SingleCallResult<DeaiSingleCallResult>> {
        const systemPrompt = options?.systemPromptOverride?.trim()
            ? options.systemPromptOverride
            : `你是一位小说编辑，负责把一篇有 AI 腔的稿子改回人写的语感。
${options?.writingRules ? `\n【写作规则】\n${options.writingRules}` : ''}

要求（按顺序做，不要跳步）：
1. 先找出**最多 3 处**最像 AI 的地方（总结式升华、排比感慨、情绪直述、每段长短整齐、对话像念台词）。只列具体句子，不要列抽象指标。
2. 对照下面的真人样文重写全文：句子长短、段落疏密、用词轻重都向样文靠；允许句子不完整、允许重复用词。
3. 情节、人物、章节结构不变；字数 ±10%。
4. 输出 JSON，不解释。

${this.voiceBlock()}

${describeContract(deaiContract)}`;

        const userPrompt = options?.userPromptOverride?.trim()
            ? options.userPromptOverride
            : `【原文（需要改回人味）】\n${bodyText}`;

        return singleCallRunner.run<DeaiSingleCallResult>({
            taskId: 'long.deai',
            projectId: options?.projectId,
            mode: options?.mode || 'long',
            modelTask: 'body',
            ai: this.ai,
            systemPrompt,
            userPrompt,
            maxTokens: revisionOutputBudget(bodyText),
            temperature: 0.75,
            contract: {
                parse: deaiContract.parse,
                validate: validateDeai,
            },
            signal: options?.signal,
        });
    }

    /**
     * refine 方法。
     * @param bodyText - 参数值
     * @param contextPrompt - 参数值
     * @param options - 配置项
      * @returns SingleCallResult<RefineSingleCallResult> 实例
     */
    async refine(
        bodyText: string,
        contextPrompt: string,
        options?: {
            mode?: CreationMode;
            projectId?: string;
            writingRules?: string;
            chapNum?: string;
            signal?: AbortSignal;
            /** 定向补修指令（如「把 3 处叙述改成对话」），追加在精修要求之后 */
            extraInstruction?: string;
        }
    ): Promise<SingleCallResult<RefineSingleCallResult>> {
        const systemPrompt = `你是一位小说编辑，负责一次性完成「自检 + 精修」。
${options?.writingRules ? `\n【写作规则】\n${options.writingRules}` : ''}

${options?.extraInstruction ? `
【本轮额外要求】
${options.extraInstruction}
` : ''}
自检维度：开篇钩子、冲突推进、情绪身体化、AI 痕迹、分段节奏、形容词控制、结尾情绪。
精修要求：只改表达与节奏，不改剧情、人物与设定；字数 ±10%；输出完整正文。
改写时以「真人样文」的语感为准，不要为了达标把句子写得更整齐。

${this.voiceBlock()}

${describeContract(refineContract)}`;

        const userPrompt = `【第${options?.chapNum || '当前'}章正文】\n${bodyText}${contextPrompt ? `\n\n【上下文/设定】\n${contextPrompt.slice(0, 3000)}` : ''}`;

        return singleCallRunner.run<RefineSingleCallResult>({
            taskId: 'long.refine',
            projectId: options?.projectId,
            mode: options?.mode || 'long',
            modelTask: 'body',
            ai: this.ai,
            systemPrompt,
            userPrompt,
            maxTokens: revisionOutputBudget(bodyText),
            temperature: 0.7,
            contract: {
                parse: refineContract.parse,
                validate: validateRefine,
            },
            signal: options?.signal,
        });
    }

    /**
     * targetedRevision 方法。
     * @param bodyText - 参数值
     * @param issues - 参数值
     * @param options - 配置项
      * @returns SingleCallResult<RevisionSingleCallResult> 实例
     */
    async targetedRevision(
        bodyText: string,
        issues: string[],
        options?: { mode?: CreationMode; projectId?: string; signal?: AbortSignal; lockedFacts?: string[] }
    ): Promise<SingleCallResult<RevisionSingleCallResult>> {
        const locked = (options?.lockedFacts || []).map(f => String(f || '').trim()).filter(Boolean);
        const systemPrompt = `你是一位小说修订编辑。一次调用完成所有质量维度的定向修订。
要求：
- 每个维度只修改相关段落，不改剧情走向与人物设定。
- 输出完整正文，不减少字数。
- 输出 JSON，不解释。
${locked.length > 0 ? `- 以下事实不得改动，也不得删掉对应内容：${locked.join('；')}` : ''}

${describeContract(revisionContract)}`;

        const userPrompt = `【质量问题】\n${issues.map((issue, index) => `${index + 1}. ${issue}`).join('\n')}\n\n【正文】\n${bodyText}`;

        return singleCallRunner.run<RevisionSingleCallResult>({
            taskId: 'long.targeted-revision',
            projectId: options?.projectId,
            mode: options?.mode || 'long',
            modelTask: 'body',
            ai: this.ai,
            systemPrompt,
            userPrompt,
            // 缺陷 114：修订要回吐**完整正文**，固定 8192 必然在长章上截断
            // （5,177 字正文 ≈ 8,000 token，加 JSON 转义与 dimensions 就超了）。
            // 按正文长度给预算：1.6 token/字 覆盖中文 + JSON 转义开销，再留 2048 余量，
            // 下限 8192（短章不多要），上限 32768（避免无节制放大拖慢请求）。
            maxTokens: revisionOutputBudget(bodyText),
            temperature: 0.4,
            contract: {
                parse: revisionContract.parse,
                validate: validateRevision,
            },
            signal: options?.signal,
        });
    }
}

/**
 * 修订类任务的输出预算：按待回吐正文的长度推算（缺陷 114）。
 *
 * @param bodyText - 待修订正文
 * @returns 输出 token 预算（8192–32768）
 * @example
 * ```ts
 * revisionOutputBudget('五'.repeat(5000)); // 10048
 * ```
 */
export function revisionOutputBudget(bodyText: string): number {
    const chars = String(bodyText || '').replace(/\s/g, '').length;
    const estimated = Math.ceil(chars * 1.6) + 2048;
    return Math.max(8192, Math.min(32768, estimated));
}
