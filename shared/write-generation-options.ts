/**
 * write-generation-options.ts — 「AI 生成章节正文」弹窗的交互控件（2026-12-03，对齐云笔）
 *
 * 实测来源：docs/research/yunbi/generation-modal-2026-12-03.md
 *
 * 云笔弹窗有 12 项交互控件，本仓此前只做了「上下文模块预设」和「写作视角」两项。
 * 本模块承载其中三项纯提示词类控件：
 * - 续写衔接模式：大纲摘要模式 / 正文模式（决定「上一章结尾」注入什么）；
 * - 内容侧重：8 选多选（战斗/对话/心理/环境/剧情/感情/日常/悬念）；
 * - 节奏控制：快 / 中 / 慢。
 *
 * 设计约束（与 shared/write-context-modules.ts 一致）：
 * - 只做「选项 → 提示词片段」，不读写 vault、不调 AI，便于单测与多入口复用；
 * - 片段进 LLM 上下文，不是界面文案，因此按 ai-prompt 类保留中文
 *   （见 scripts/cjk-keep-allowlist.json）。
 *
 * 为什么片段要由本模块集中产出，而不是散在 UI 里：
 * 2026-12-03 复核发现第一批「专注模式」只赋值 `${writeContextModules}` 却没有任何
 * 模板占位符消费（死变量），设置页展示的 token 估算与真实注入不一致。第二批
 * 起改为「resolver 统一追加」——片段由本模块产出，由 engine/prompt-resolver
 * 在渲染后追加到正文 prompt，不依赖用户模板里是否写了占位符。
 */

/** 续写衔接模式 */
export type ContinuationMode = 'outlineSummary' | 'bodyText';

/**
 * 续写衔接模式的可选值。
 *
 * 云笔原文（实测弹窗）：
 * - 「大纲摘要模式」：用大纲/摘要做衔接依据，省 token，但可能与前章实际文本不一致；
 * - 「正文模式」：直接给上一章正文结尾，衔接最准，token 更高。
 */
export const CONTINUATION_MODES: ReadonlyArray<{ id: ContinuationMode; label: string }> = [
    { id: 'outlineSummary', label: '大纲摘要模式' },
    { id: 'bodyText', label: '正文模式' },
];

/** 内容侧重 id */
export type ContentFocus =
    | 'battle' | 'dialogue' | 'psychology' | 'environment'
    | 'plot' | 'romance' | 'daily' | 'suspense';

/**
 * 内容侧重 8 项（多选，实测顺序）。
 *
 * 片段按「侧重」而非「禁止」写：多选时叠加，全不选时不注入任何约束
 * （= 不干预，交给大纲决定）。
 */
export const CONTENT_FOCUS_OPTIONS: ReadonlyArray<{
    id: ContentFocus;
    label: string;
    fragment: string;
}> = [
    {
        id: 'battle',
        label: '战斗场景',
        fragment: '战斗场景侧重：招式与走位写具体（谁在哪、朝哪、用什么），'
            + '不写「一番激战后」这类概括；每次交锋都要改变局势（位置/血量/资源/信息），'
            + '禁止只堆形容词不改变局面的空打。',
    },
    {
        id: 'dialogue',
        label: '对话互动',
        fragment: '对话互动侧重：提高对话占比，让信息通过人物开口交锋推进；'
            + '每个角色说话方式有辨识度（用词/句长/口癖），'
            + '对话之间用动作、神态、停顿隔开，不写成纯台词列表。',
    },
    {
        id: 'psychology',
        label: '心理描写',
        fragment: '心理描写侧重：写出人物内心的权衡与动摇，但每次心理活动 2-3 句内'
            + '必须切回外部动作或对话，禁止大段独白式分析。',
    },
    {
        id: 'environment',
        label: '环境渲染',
        fragment: '环境渲染侧重：环境描写服务当前冲突与人物情绪，'
            + '用具体可感的细节（声音/气味/温度/光线）落地，'
            + '禁止与剧情无关的设定说明式铺陈。',
    },
    {
        id: 'plot',
        label: '剧情推进',
        fragment: '剧情推进侧重：每场戏都要推进主线或改变人物关系，'
            + '写完一场要问「这一场改变了什么」，没有改变的场景压缩或删除。',
    },
    {
        id: 'romance',
        label: '感情戏',
        fragment: '感情戏侧重：情感推进靠具体互动与细节（距离变化、称呼变化、'
            + '没说出口的话），不靠旁白宣布「他心动了」；'
            + '节奏上允许留白，但每场必须有关系上的实质变化。',
    },
    {
        id: 'daily',
        label: '日常描写',
        fragment: '日常描写侧重：用生活化细节建立真实感与人物质感，'
            + '但日常片段必须承载信息（性格/关系/伏笔），'
            + '禁止为松弛而松弛、与主线完全脱节的流水账。',
    },
    {
        id: 'suspense',
        label: '悬念铺设',
        fragment: '悬念铺设侧重：用「已知信息 + 未知缺口」制造拉力，'
            + '线索要具体可回收（物件/一句话/一个异常），'
            + '本章至少留下一个明确指向后续的悬念钩子。',
    },
];

/** 节奏 id */
export type Pacing = 'fast' | 'medium' | 'slow';

/** 节奏控制 3 档（实测原文：快节奏 / 中节奏 / 慢节奏） */
export const PACING_OPTIONS: ReadonlyArray<{ id: Pacing; label: string; fragment: string }> = [
    {
        id: 'fast',
        label: '快节奏',
        fragment: '节奏：快。短句为主，场景切换果断，信息密度高；'
            + '减少环境与心理铺陈，用动作和对话推进；单场不超过必要长度即转下一场。',
    },
    {
        id: 'medium',
        label: '中节奏',
        fragment: '节奏：中。动作、对话、描写交替推进，张弛有度；'
            + '关键场景给足细节，过渡场景一笔带过。',
    },
    {
        id: 'slow',
        label: '慢节奏',
        fragment: '节奏：慢。允许停留与细描，重视氛围与人物内心层次；'
            + '但每个慢镜头仍要承载信息或情绪变化，禁止原地打转。',
    },
];

/** 一批生成选项（三项控件的当前取值） */
export interface GenerationOptions {
    /** 续写衔接模式；缺省 = 正文模式（衔接最准，与既有行为一致） */
    continuationMode?: ContinuationMode;
    /** 内容侧重（多选）；空数组 = 不干预 */
    contentFocus?: readonly ContentFocus[];
    /** 节奏；缺省 = 不注入 */
    pacing?: Pacing;
}

/**
 * 续写衔接模式 → 上一章信息的注入口径。
 *
 * 「正文模式」= 直接用上一章实际结尾原文（本仓既有行为，衔接最准）；
 * 「大纲摘要模式」= 改用上一章大纲摘要 + 前情提要，省 token。
 *
 * 返回值是「该模式想要的上下文」，由调用方决定从哪个字段取，便于单测：
 * 本函数不接触 vault。
 *
 * @param mode - 衔接模式
 * @returns 注入口径
 * @example
 * ```ts
 * resolveContinuationSource('bodyText'); // { preferBodyEnding: true }
 * ```
 */
export function resolveContinuationSource(mode: ContinuationMode | undefined): {
    /** true = 优先用上一章正文结尾；false = 优先用大纲摘要 */
    preferBodyEnding: boolean;
} {
    return { preferBodyEnding: mode !== 'outlineSummary' };
}

/**
 * 构造续写衔接的提示词片段。
 *
 * 只有「大纲摘要模式」才产出片段：
 * - 正文模式是默认行为，模板里已有「上一章结尾 → 本章第一段从这里往下接」的指令，
 *   再注入一段只是重复，且会改变所有既有用户的 prompt（违反「开关不动则字节不变」）；
 * - 大纲摘要模式是非默认路径，必须显式告知模型「这不是逐字原文」，否则它会把
 *   摘要当实际上文去「无缝续写」，写出对不上的细节。
 *
 * @param mode - 衔接模式
 * @returns 提示词片段；正文模式返回空串
 */
export function buildContinuationFragment(mode: ContinuationMode | undefined): string {
    if (mode !== 'outlineSummary') return '';
    return '【续写衔接：大纲摘要模式】\n'
        + '本章开头以「上一章大纲摘要 + 前情提要」为衔接依据（省 token 模式）。\n'
        + '约束：摘要只给出事件骨架，不包含上一章的实际措辞与细节。'
        + '开头从摘要所述事件的「之后」写起，不要假装自己读过上一章原文，'
        + '不要复述摘要里已经发生过的场景，也不要编造摘要未提及的上一章细节。';
}

/**
 * 构造内容侧重片段（多选叠加）。
 *
 * 未选任何项时返回空串——不注入约束，避免默认就把模型往某个方向推。
 *
 * @param focus - 选中的侧重项
 * @returns 提示词片段
 * @example
 * ```ts
 * buildContentFocusFragment(['battle', 'suspense']); // 两段侧重叠加
 * ```
 */
export function buildContentFocusFragment(focus: readonly ContentFocus[] | undefined): string {
    if (!focus || focus.length === 0) return '';
    const selected = new Set(focus);
    const parts = CONTENT_FOCUS_OPTIONS
        .filter(option => selected.has(option.id))
        .map(option => `- ${option.fragment}`);
    if (parts.length === 0) return '';
    return '【内容侧重（本节只加权重，不改变大纲事件）】\n'
        + '以下方向在本章中应更突出，但不得因此增加或删减大纲规定的事件：\n'
        + parts.join('\n');
}

/**
 * 构造节奏片段。
 *
 * @param pacing - 节奏
 * @returns 提示词片段；未选择时为空串
 */
export function buildPacingFragment(pacing: Pacing | undefined): string {
    if (!pacing) return '';
    const option = PACING_OPTIONS.find(item => item.id === pacing);
    if (!option) return '';
    return `【${option.fragment}】\n本节只调整叙事密度与句式，不改变大纲事件与章节字数目标。`;
}

/**
 * 把三项控件拼成一段提示词（供 resolver 统一追加）。
 *
 * 顺序固定：衔接（决定开头怎么接）→ 侧重（写什么）→ 节奏（怎么写）。
 *
 * @param options - 生成选项
 * @returns 拼装后的片段；全未选时返回空串
 * @example
 * ```ts
 * buildGenerationOptionsPrompt({ continuationMode: 'bodyText', pacing: 'fast' });
 * ```
 */
export function buildGenerationOptionsPrompt(options: GenerationOptions | undefined): string {
    if (!options) return '';
    const parts = [
        buildContinuationFragment(options.continuationMode),
        buildContentFocusFragment(options.contentFocus),
        buildPacingFragment(options.pacing),
    ].filter(part => part.trim().length > 0);
    return parts.join('\n\n');
}

/**
 * 把设置里的宽松字符串规整成合法选项。
 *
 * 设置来自 data.json，可能是旧值/手改值，不能让一个错值让整段注入失效。
 *
 * @param raw - 原始值
 * @returns 合法衔接模式；非法值回落到正文模式
 */
export function normalizeContinuationMode(raw: string | undefined): ContinuationMode {
    return raw === 'outlineSummary' ? 'outlineSummary' : 'bodyText';
}

/**
 * 大纲摘要模式下，注入到 `prevChapEnding` 的来源标注前缀。
 *
 * 由 template-vars-builder 拼在上一章大纲摘要前，显式告诉模型「这不是逐字正文」。
 * 放在 shared 层的原因：它是提示词内容（ai-prompt），不是界面文案；
 * ui/** 有中文棘轮（新增文案只许降），提示词不应为了过门禁去走 i18n。
 */
export const OUTLINE_SUMMARY_ENDING_PREFIX =
    '（续写衔接=大纲摘要模式：以下为上一章大纲摘要，不是逐字正文）\n';

/**
 * 构造「大纲摘要模式」下的 prevChapEnding 值。
 *
 * @param outlineSummary - 上一章大纲摘要
 * @returns 带来源标注的文本
 */
export function buildOutlineSummaryEnding(outlineSummary: string): string {
    return OUTLINE_SUMMARY_ENDING_PREFIX + String(outlineSummary || '');
}

/**
 * 规整内容侧重数组（去重 + 过滤非法 id）。
 *
 * @param raw - 原始数组
 * @returns 合法 id 数组
 */
export function normalizeContentFocus(raw: readonly string[] | undefined): ContentFocus[] {
    if (!Array.isArray(raw)) return [];
    const valid = new Set(CONTENT_FOCUS_OPTIONS.map(option => option.id));
    const out: ContentFocus[] = [];
    for (const id of raw) {
        if (valid.has(id as ContentFocus) && !out.includes(id as ContentFocus)) {
            out.push(id as ContentFocus);
        }
    }
    return out;
}

/**
 * 规整节奏取值。
 *
 * @param raw - 原始值
 * @returns 合法节奏；非法/缺省返回 undefined（= 不注入）
 */
export function normalizePacing(raw: string | undefined): Pacing | undefined {
    return raw === 'fast' || raw === 'medium' || raw === 'slow' ? raw : undefined;
}

/** 三个控件在设置里对应的字段名（唯一真源，设置页与 Agent 工具共用） */
export const WRITE_OPTION_SETTING_KEYS = {
    continuationMode: 'continuationMode',
    contentFocus: 'contentFocus',
    pacing: 'writingPace',
} as const;

/** 一次部分更新请求（Agent 工具 / 批量设置入口共用） */
export interface WriteOptionsPatch {
    continuationMode?: string;
    contentFocus?: readonly string[];
    /** 传空串表示「清除节奏」，与「未传」区分 */
    pacing?: string;
}

/** 规整结果 */
export interface WriteOptionsNormalized {
    /** 要写入设置的字段（只含请求里出现的键） */
    updates: {
        continuationMode?: ContinuationMode;
        contentFocus?: ContentFocus[];
        writingPace?: Pacing | undefined;
    };
    /** 被拒绝的输入（非法值），用于回报给调用方 */
    rejected: Array<{ field: string; value: unknown; reason: string }>;
}

/**
 * 把「部分更新请求」规整成可直接写入设置的字段。
 *
 * 语义（与设置页保持一致，Agent 与 UI 共用同一口径）：
 * - 只处理请求里出现的键，未出现的键不动（支持部分更新）；
 * - `pacing` 传空串 = 显式清除（设为 undefined），不传 = 不改；
 * - 非法值不抛错、不写入，记进 `rejected` 回报——设置来自 data.json 可能被手改，
 *   让一个错值静默失效比报错更难排查。
 *
 * @param patch - 部分更新请求
 * @returns 规整后的更新与拒绝项
 * @example
 * ```ts
 * normalizeWriteOptionsPatch({ pacing: '' });
 * // { updates: { writingPace: undefined }, rejected: [] }
 * ```
 */
export function normalizeWriteOptionsPatch(patch: WriteOptionsPatch): WriteOptionsNormalized {
    const updates: WriteOptionsNormalized['updates'] = {};
    const rejected: WriteOptionsNormalized['rejected'] = [];

    if (patch.continuationMode !== undefined) {
        const raw = String(patch.continuationMode);
        if (raw === 'bodyText' || raw === 'outlineSummary') {
            updates.continuationMode = raw;
        } else {
            rejected.push({ field: 'continuationMode', value: raw, reason: '只能是 bodyText / outlineSummary' });
        }
    }

    if (patch.contentFocus !== undefined) {
        const raw = patch.contentFocus;
        if (!Array.isArray(raw)) {
            rejected.push({ field: 'contentFocus', value: raw, reason: '必须是字符串数组' });
        } else {
            const before = raw.length;
            const normalized = normalizeContentFocus(raw);
            // 有值被过滤掉时回报具体哪些非法，避免「传了 3 个只生效 1 个」无人知晓
            if (normalized.length < before) {
                const valid = new Set(CONTENT_FOCUS_OPTIONS.map(option => option.id));
                const bad = raw.filter(id => !valid.has(String(id) as ContentFocus));
                rejected.push({
                    field: 'contentFocus',
                    value: bad,
                    reason: `未知侧重项，可用：${CONTENT_FOCUS_OPTIONS.map(option => option.id).join('/')}`,
                });
            }
            updates.contentFocus = normalized;
        }
    }

    if (patch.pacing !== undefined) {
        const raw = String(patch.pacing);
        if (raw === '') {
            updates.writingPace = undefined;
        } else {
            const pacing = normalizePacing(raw);
            if (pacing) updates.writingPace = pacing;
            else rejected.push({ field: 'pacing', value: raw, reason: '只能是 fast / medium / slow，或空串清除' });
        }
    }

    return { updates, rejected };
}
