/**
 * body-context-injection.ts — 正文上下文注入的唯一通道（2026-12-03）
 *
 * ## 为什么需要这个模块
 *
 * 2026-12-03 复核发现：第一批「专注模式」在 `template-vars-builder` 里赋值了
 * `vars["writeContextModules"]`，但**全仓没有任何模板占位符消费它**。渲染器
 * （`engine/prompt-resolver.ts::renderTemplate`）只替换模板里实际出现的 `${xxx}`，
 * 多余变量被静默丢弃，所以三档预设/核心规则/视角片段一个字节都没进提示词。
 * 单元测试只测纯函数输出，因此 preflight 全绿但功能是空的。
 *
 * 同一类死变量还有 `vars["freeWriteHint"]`（自由写作的「事件写完即止」指令）。
 *
 * ## 本模块的做法
 *
 * 不再依赖「用户模板里恰好写了占位符」，而是由**代码**在渲染后统一追加：
 * 一个固定标记的 system 头部区块，内容由共享层模块产出，便于单测与复用。
 * 幂等：重复调用先剥离旧区块再插入，避免预览/执行两段各加一次。
 *
 * 只对正文步骤生效，其它步骤字节级不变。
 */

import type { WriteContextSelection } from './write-context-modules';

/** 注入区块的固定标记（幂等判定与排障用） */
export const BODY_CONTEXT_MARKER = '【正文生成上下文（自动注入）】';

/** 正文生成步骤键（shared 层不反向 import engine） */
const BODY_GENERATION_STEP_KEY = 'bodyGeneration';

/** 注入所需的变量（全部来自 template-vars-builder 的产物） */
export interface BodyContextVars {
    /** 上下文模块拼装结果（write-context-modules 的 buildContextPrompt 输出） */
    writeContextModules?: string;
    /** 生成选项片段（续写衔接 / 内容侧重 / 节奏） */
    generationOptionsPrompt?: string;
    /** 自由写作模式指令（仅开启时非空） */
    freeWriteHint?: string;
}

/**
 * 判断变量表里是否有可注入内容。
 *
 * @param vars - 变量表
 * @returns 是否有内容
 */
export function hasBodyContext(vars: BodyContextVars | undefined): boolean {
    if (!vars) return false;
    return Boolean(
        String(vars.writeContextModules || '').trim()
        || String(vars.generationOptionsPrompt || '').trim()
        || String(vars.freeWriteHint || '').trim(),
    );
}

/**
 * 构造注入区块正文（不含标记）。
 *
 * 段落顺序固定：上下文模块（身份/合规/视角/提醒/衔接自查）→ 生成选项
 * （衔接模式/侧重/节奏）→ 自由写作指令。
 *
 * @param vars - 变量表
 * @returns 区块正文；无可注入内容返回空串
 * @example
 * ```ts
 * buildBodyContextBlock({ writeContextModules: '你是一名…' });
 * ```
 */
export function buildBodyContextBlock(vars: BodyContextVars | undefined): string {
    if (!vars) return '';
    const parts = [
        String(vars.writeContextModules || '').trim(),
        String(vars.generationOptionsPrompt || '').trim(),
        String(vars.freeWriteHint || '').trim(),
    ].filter(part => part.length > 0);
    return parts.join('\n\n');
}

/**
 * 剥离文本头部的旧注入区块（幂等用）。
 *
 * 只认「标记在开头」的情形：正文中恰好出现同样文字时不会被误删。
 *
 * @param text - 原文
 * @returns 剥离后的文本
 */
function stripLeadingBlock(text: string): string {
    if (!text.startsWith(BODY_CONTEXT_MARKER)) return text;
    const rest = text.slice(BODY_CONTEXT_MARKER.length);
    // 区块后应至少有一个空行；没有则说明不是我们插入的区块，保持原样
    const boundary = rest.indexOf('\n\n');
    if (boundary < 0) return text;
    return rest.slice(boundary + 2);
}

/**
 * 把注入区块接到 system prompt 头部。
 *
 * 为什么放头部而不是尾部：
 * - 「作者身份」「敏感过滤」是全局人格与合规前提，适合放在最前；
 * - 「敏感过滤」原文写明「本节优先级高于用户自定义提示词」，放尾会与语义矛盾；
 * - 尾部已被 L0 最终确认占用（`shared/prompt-experiments.ts`），两者不抢位置。
 *
 * 幂等：已有本模块区块时先剥离再插入。
 *
 * @param systemPrompt - 已渲染的 system prompt
 * @param vars - 变量表
 * @param options - 当前步骤
 * @returns 注入后的 system prompt；非正文步骤或无内容时原样返回
 * @example
 * ```ts
 * applyBodyContextInjection('SYS', vars, { stepKey: 'bodyGeneration' });
 * ```
 */
export function applyBodyContextInjection(
    systemPrompt: string,
    vars: BodyContextVars | undefined,
    options: { stepKey: string },
): string {
    if (options.stepKey !== BODY_GENERATION_STEP_KEY) return systemPrompt;
    const body = buildBodyContextBlock(vars);
    if (!body) return systemPrompt;
    const base = stripLeadingBlock(systemPrompt);
    return `${BODY_CONTEXT_MARKER}\n${body}\n\n${base}`;
}

/**
 * 判断给定模板是否已显式包含上下文占位符。
 *
 * 用途：诊断「用户自建模板是否自己接管了注入」，避免把旧行为误判为缺陷。
 * 注意：即使模板里有 `${writeContextModules}`，渲染后也会与代码注入重复，
 * 因此注入前统一剥离模板里的占位符行——占位符由 `stripContextPlaceholders` 处理。
 *
 * @param template - 模板文本
 * @returns 是否含占位符
 */
export function hasContextPlaceholder(template: string): boolean {
    return /\$\{(?:writeContextModules|generationOptionsPrompt|freeWriteHint)\}/u.test(template);
}

/**
 * 移除模板中的上下文占位符（避免「模板占位 + 代码注入」双份）。
 *
 * 三个占位符一律由代码注入，模板里的任何写法都必须移除——包括行内混排。
 * 理由：保留行内占位符会让同一段内容在解析后出现两次（模板渲染一份 + 代码
 * 注入一份），模型会收到重复指令；而重复的「作者身份/敏感过滤」会放大权重，
 * 属于不可预期的行为改变。移除后最多留下一个空行，对 prompt 无实质影响。
 *
 * @param template - 模板文本
 * @returns 处理后的模板
 */
export function stripContextPlaceholders(template: string): string {
    return String(template || '')
        // 整行占位符：连行一起删，避免留下空行
        .replace(/^[ \t]*\$\{(?:writeContextModules|generationOptionsPrompt|freeWriteHint)\}[ \t]*\r?\n/gmu, '')
        // 剩余的行内占位符：只删占位符本身
        .replace(/\$\{(?:writeContextModules|generationOptionsPrompt|freeWriteHint)\}/gu, '');
}

/** 供 UI 复用的选择集合（避免 UI 直接构造 Set） */
export type { WriteContextSelection };
