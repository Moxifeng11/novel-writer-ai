/**
 * prompt-experiments.ts — 正文提示词实验区块（可选、默认关）
 *
 * 背景（2026-12-02 云笔运行时审计）：
 * 云笔把「待兑现事项」并进 system 末尾，并在消息尾部做一次 L0 强制确认。
 * 本仓 AI 调用是单 system + 单 user（Anthropic 只支持顶层 system，Responses
 * 用 instructions），因此不扩展成多条 system 消息，而是做跨供应商稳定的两段
 * 文本：system 头部独立区块 + user 末尾独立区块。
 *
 * 设计约束：
 * - 两个开关都默认关闭；关闭时返回原文，保证 prompt 字节级不变。
 * - 只作用于正文生成步骤，不影响规划/质控/分析等步骤。
 * - 待兑现事项是「追加」而不是从 user prompt 移除：unrevealedForeshadow /
 *   forcedRevealHint 仍被 engine/step-settlement.ts 用于解析强制揭示，
 *   直接清空会破坏结算。实验假设是「system 头部再强调一次」而不是省 token。
 * - 函数幂等：重复调用会先剥离旧区块再插入，避免同一段出现两次。
 */

/** 正文生成步骤键（与 shared/step-keys.ts 保持一致；shared 层不反向 import engine） */
const BODY_GENERATION_STEP_KEY = 'bodyGeneration';

/** system 头部待兑现事项区块的固定标记 */
export const PENDING_ITEMS_SYSTEM_MARKER = '【待兑现事项清单（系统段）】';

/** user 尾部 L0 最终确认区块的固定标记 */
export const TAIL_L0_CONFIRMATION_MARKER = '【L0·BLOCKING 最终强制确认】';

/** 待兑现事项区块的最大字符数（防止把整份伏笔库塞进 system） */
const PENDING_ITEMS_MAX_CHARS = 1200;

/** 单条待兑现事项的最大字符数 */
const PENDING_ITEM_MAX_CHARS = 240;

/** 这些占位值视为「没有待兑现事项」 */
const EMPTY_MARKERS = /^(?:暂无|无|没有|none|n\/a|—|-|（无）|\(无\))[。.!！]?$/iu;

/** 提示词实验开关 */
export interface PromptExperimentSettings {
    /** 待兑现事项独立 system 段（实验，默认关） */
    bodyPendingItemsSystemSection?: boolean;
    /** 尾部 L0 最终确认（实验，默认关） */
    bodyTailL0Confirmation?: boolean;
}

/** 应用实验结果 */
export interface PromptExperimentResult {
    systemPrompt: string;
    userPrompt: string;
    /** 实际生效的实验标记，用于归因/日志 */
    applied: string[];
}

/**
 * 尾部 L0 最终确认文本。
 *
 * 短、可执行、只约束输出边界；不重复正文写作指令，避免分散注意力。
 */
export const TAIL_L0_CONFIRMATION = TAIL_L0_CONFIRMATION_MARKER + '\n'
    + '输出正文前做最后一次检查：\n'
    + '1. 只输出本章故事正文，不输出解释、提纲、元评论或“以下是正文”。\n'
    + '2. 遵守平台内容规范；不写违法、色情、暴力教唆等违规内容。\n'
    + '3. 不提前泄露后章信息；只写主角此刻能感知到的内容。\n'
    + '4. 不越过 POV 与实体边界；不创造未登记的新设定或新角色。\n'
    + '任何一条不满足，重写正文，不要在正文后补充说明。';

/**
 * 从变量表收集「需要在本章兑现/推进」的事项。
 *
 * @param vars - 模板变量
 * @returns 清洗后的待兑现事项文本；没有有效内容时返回空串
 */
export function collectPendingItems(vars: Record<string, string> | undefined): string {
    if (!vars) return '';
    const lines: string[] = [];
    for (const key of ['unrevealedForeshadow', 'forcedRevealHint']) {
        const raw = String(vars[key] ?? '').trim();
        if (!raw) continue;
        for (const line of raw.split(/\r?\n/u)) {
            const text = line.trim();
            if (!text) continue;
            // 去掉模板自带的标题行，只保留事项本体
            if (/^【[^】]+】$/u.test(text)) continue;
            if (EMPTY_MARKERS.test(text)) continue;
            lines.push(text.length > PENDING_ITEM_MAX_CHARS
                ? text.slice(0, PENDING_ITEM_MAX_CHARS) + '…'
                : text);
            if (lines.length >= 40) break;
        }
        if (lines.length >= 40) break;
    }
    if (lines.length === 0) return '';
    let body = lines.join('\n');
    if (body.length > PENDING_ITEMS_MAX_CHARS) {
        body = body.slice(0, PENDING_ITEMS_MAX_CHARS) + '…';
    }
    return body;
}

/**
 * 构造 system 头部的待兑现事项区块。
 *
 * @param vars - 模板变量
 * @returns 区块文本；没有有效事项时返回空串
 */
export function buildPendingItemsSystemBlock(vars: Record<string, string> | undefined): string {
    const body = collectPendingItems(vars);
    if (!body) return '';
    return PENDING_ITEMS_SYSTEM_MARKER + '\n'
        + '以下事项必须在本章叙事中兑现或明确推进，不得遗忘：\n'
        + body;
}

/**
 * 剥离文本开头的实验区块（含标题与紧随其后的空行）。
 *
 * @param text - 原文
 * @param marker - 区块标题
 * @returns 剥离后的文本
 */
function stripLeadingBlock(text: string, marker: string): string {
    if (!text.startsWith(marker)) return text;
    const rest = text.slice(marker.length);
    const nextSection = rest.search(/\n\s*\n/u);
    return nextSection >= 0 ? rest.slice(nextSection).replace(/^\s+/u, '') : '';
}

/**
 * 剥离正文尾部的 L0 区块（按完整区块文本匹配，允许它后面已接上知识注入）。
 *
 * 只按标题 lastIndexOf 会把标题之后的所有内容一起切掉：预算装配可能把知识注入
 * 追加在尾部之后，此时 L0 不在最后，必须只摘掉区块本身再重新追加到末尾。
 *
 * @param text - 原文
 * @returns 剥离后的文本
 */
function stripTailBlock(text: string): string {
    const exact = text.indexOf(TAIL_L0_CONFIRMATION);
    if (exact >= 0) {
        const without = text.slice(0, exact) + text.slice(exact + TAIL_L0_CONFIRMATION.length);
        return without.replace(/\n{3,}/gu, '\n\n').trimEnd();
    }
    // 用户手改过区块文本：退化为从最后一个标题切到末尾（旧行为）。
    const index = text.lastIndexOf(TAIL_L0_CONFIRMATION_MARKER);
    if (index < 0) return text;
    return text.slice(0, index).replace(/\s+$/u, '');
}

/**
 * 应用正文提示词实验开关。
 *
 * @param systemPrompt - 已渲染的 system prompt
 * @param userPrompt - 已渲染的 user prompt
 * @param vars - 模板变量（用于提取待兑现事项）
 * @param options - 当前步骤与设置
 * @returns 应用后的 prompt 与实际生效的实验
 */
export function applyPromptExperiments(
    systemPrompt: string,
    userPrompt: string,
    vars: Record<string, string> | undefined,
    options: {
        stepKey: string;
        settings?: PromptExperimentSettings;
    },
): PromptExperimentResult {
    const settings = options.settings ?? {};
    const enabled = settings.bodyPendingItemsSystemSection === true
        || settings.bodyTailL0Confirmation === true;
    if (!enabled || options.stepKey !== BODY_GENERATION_STEP_KEY) {
        return { systemPrompt, userPrompt, applied: [] };
    }

    let nextSystem = systemPrompt;
    let nextUser = userPrompt;
    const applied: string[] = [];

    if (settings.bodyPendingItemsSystemSection === true) {
        const block = buildPendingItemsSystemBlock(vars);
        if (block) {
            nextSystem = block + '\n\n' + stripLeadingBlock(nextSystem, PENDING_ITEMS_SYSTEM_MARKER);
            applied.push('pendingItemsSystemSection');
        }
    }

    if (settings.bodyTailL0Confirmation === true) {
        const withoutTail = stripTailBlock(nextUser);
        nextUser = withoutTail ? withoutTail + '\n\n' + TAIL_L0_CONFIRMATION : TAIL_L0_CONFIRMATION;
        applied.push('tailL0Confirmation');
    }

    return { systemPrompt: nextSystem, userPrompt: nextUser, applied };
}

/**
 * 确保尾部 L0 区块位于 user prompt 最后（知识注入/预算装配之后调用）。
 *
 * @param userPrompt - 装配后的 user prompt
 * @returns 尾部已就位的 user prompt
 */
export function ensureTailL0Confirmation(userPrompt: string): string {
    const withoutTail = stripTailBlock(userPrompt);
    return withoutTail ? withoutTail + '\n\n' + TAIL_L0_CONFIRMATION : TAIL_L0_CONFIRMATION;
}
