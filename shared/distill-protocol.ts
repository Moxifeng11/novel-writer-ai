/**
 * distill-protocol.ts — 云笔运行时蒸馏协议（v2）解析 + 提示词
 *
 * 来源：对 aixiaoshuojia.cn 前端 bundle 的运行时还原（不是二手文档）：
 * - 协议行 SC/EL/PE/PI/CR/CF/T/OL/EI/OLU/DT/DL
 * - 收尾哨兵 `[蒸馏完毕]`
 * - 最低有效：至少 1 条 SC + 1 条 EL
 * - EL 六字段、PI 六种变动、OL 真实 ID、DT 单行等规则
 *
 * 本模块只做纯解析/校验/提示词构建；不读盘、不调用模型。
 *
 * @example
 * const result = parseDistillProtocol(modelOutput);
 * if (result.valid) { ... }
 */
/** 云笔运行时收尾哨兵（强完整性信号） */
export const DISTILL_PROTOCOL_SENTINEL = '[蒸馏完毕]';

/** DL 说话人无法判定时模型填写的稳定值（数据，不翻译） */
export const DISTILL_UNKNOWN_SPEAKER = '未知';

/** 协议行种类 */
export type DistillProtocolKind = 'SC' | 'EL' | 'PE' | 'PI' | 'CR' | 'CF' | 'T' | 'OL' | 'OLU' | 'EI' | 'DT' | 'DL';

/** 协议行 tag（顺序用于截断检测） */
export const DISTILL_PROTOCOL_TAGS = ['SC|', 'EL|', 'PE|', 'PI|', 'CR|', 'CF|', 'T|', 'OL|', 'OLU|', 'EI|', 'DT|', 'DL|'] as const;

/** 场景脚本（SC 行 + 其下的 `-` 子行） */
export interface DistillScene {
    场景号: number;
    地点: string;
    /** 1=主角在场，0=未在场 */
    主角是否在场: 0 | 1;
    人物: string[];
    时间: string;
    动作: string[];
    对话: string[];
    道具: string[];
}

/** 主角事件线（EL 行，六字段） */
export interface DistillEventLine {
    已经历事件线: string;
    重要备注: string;
    心理变化: string;
    能力变化: string;
    状态变化: string;
    重要人物摘要: string;
}

/** 人物经历（PE 行） */
export interface DistillPersonEvent {
    角色: string;
    经历事件: string;
    心理变化: string;
}

/** 物品变动（PI 行） */
export interface DistillItemChange {
    角色: string;
    物品: string;
    变动类型: string;
    数量: string;
    原因: string;
}

/** 关系变化（CR 行） */
export interface DistillRelationChange {
    角色A: string;
    角色B: string;
    关系类型: string;
    变化说明: string;
}

/** 章节场景事件（CF 行；云笔里不是伏笔） */
export interface DistillSceneEvent {
    地点: string;
    事件类型: string;
    描述: string;
}

/** 时间锚点（T 行） */
export interface DistillTimeAnchor {
    时间锚点描述: string;
}

/** 新增待兑现事项（OL 行） */
export interface DistillObligation {
    类型: string;
    内容: string;
    涉及角色: string;
    预计兑现章: string;
    截止章: number | null;
    优先级: string;
}

/** 重要度（EI 行） */
export interface DistillImportance {
    重要度: string;
    半衰期: number;
    理由: string;
}

/** 待兑现事项状态更新（OLU 行） */
export interface DistillObligationUpdate {
    OL编号: number;
    新状态: string;
    兑现描述: string;
}

/** 时间线事件（DT 行） */
export interface DistillTimelineEvent {
    起始日期: string;
    结束日期: string;
    起始时段: string;
    结束时段: string;
    事件类型: string;
    置信度: string;
    事件标题: string;
    日期依据: string;
}

/** 对话归属标注（DL 行） */
export interface DistillDialogueAnnotation {
    锚点: string;
    角色: string;
}

/** 协议解析结果 */
export interface DistillProtocolResult {
    场景脚本列表: DistillScene[];
    EL列表: DistillEventLine[];
    PE列表: DistillPersonEvent[];
    PI列表: DistillItemChange[];
    CR列表: DistillRelationChange[];
    CF列表: DistillSceneEvent[];
    T列表: DistillTimeAnchor[];
    OL列表: DistillObligation[];
    EI: DistillImportance | null;
    OLU列表: DistillObligationUpdate[];
    DT列表: DistillTimelineEvent[];
    DL列表: DistillDialogueAnnotation[];
    /** 是否达到最低有效要求（SC + EL） */
    是否有效: boolean;
    /** 解析期告警（占位行/字段不合法等） */
    告警: string[];
}

/** 截断检测结果 */
export interface DistillTruncation {
    是否截断: boolean;
    截断原因: string;
    哨兵命中: boolean;
    末行: string;
    末行是否未闭合: boolean;
    finishReason: string | null;
}

/**
 * 空协议结果。
 *
 * @returns 各列表为空、是否有效=false 的结果
 * @example
 * emptyDistillProtocol().是否有效 // false
 */
export function emptyDistillProtocol(): DistillProtocolResult {
    return {
        场景脚本列表: [],
        EL列表: [],
        PE列表: [],
        PI列表: [],
        CR列表: [],
        CF列表: [],
        T列表: [],
        OL列表: [],
        EI: null,
        OLU列表: [],
        DT列表: [],
        DL列表: [],
        是否有效: false,
        告警: [],
    };
}

/**
 * 解析云笔蒸馏协议文本。
 *
 * 容错：大小写 tag、竖线两侧空格、缺字段（按规则补齐默认值）。
 * 最低有效要求与云笔一致：至少 1 条 SC + 1 条 EL。
 *
 * @param raw - 模型原始输出
 * @returns 结构化结果（含 是否有效 / 告警）
 * @example
 * parseDistillProtocol('SC|1|山门|1|林昭|清晨\n- 拔剑\nEL|入山|无|紧张|无|无|师兄').是否有效 // true
 */
export function parseDistillProtocol(raw: string): DistillProtocolResult {
    const result = emptyDistillProtocol();
    if (!raw || typeof raw !== 'string') return result;

    result.场景脚本列表 = parseScenes(raw);
    const common = parseCommon(raw);
    result.EL列表 = common.EL列表;
    result.PE列表 = common.PE列表;
    result.PI列表 = common.PI列表;
    result.CR列表 = common.CR列表;
    result.CF列表 = common.CF列表;
    result.T列表 = common.T列表;
    result.OL列表 = parseObligations(raw);
    result.EI = parseImportance(raw);
    result.OLU列表 = parseObligationUpdates(raw);
    result.DT列表 = parseTimeline(raw);
    result.DL列表 = parseDialogue(raw);

    if (hasPlaceholderEventLine(raw)) {
        result.告警.push('EL 行疑似把字段名原样填入，未生成有效事件线');
    }
    for (const item of result.PI列表) {
        if (!['获得', '消耗', '失去', '损坏', '赠与', '转移'].includes(item.变动类型)) {
            result.告警.push(`PI 变动类型不合法：${item.变动类型 || '（空）'}`);
        }
        if (!/^\d+$/.test(item.数量)) {
            result.告警.push(`PI 数量不是阿拉伯数字：${item.数量 || '（空）'}`);
        }
    }
    for (const update of result.OLU列表) {
        if (!['已兑现', '已爽约', '已转化'].includes(update.新状态)) {
            result.告警.push(`OLU 状态不合法：${update.新状态 || '（空）'}`);
        }
    }

    result.是否有效 = result.EL列表.length >= 1 && result.场景脚本列表.length >= 1;
    if (!result.是否有效) {
        if (result.EL列表.length === 0) result.告警.push('缺少 EL（主角事件线）行');
        if (result.场景脚本列表.length === 0) result.告警.push('缺少 SC（场景脚本）行');
    }
    return result;
}

/**
 * 判断输出是否被截断（云笔运行时规则）。
 *
 * 强信号：`finishReason === 'length'` 或末行未闭合；
 * 弱信号：缺哨兵（不单独判截断）。
 *
 * @param raw - 模型输出
 * @param finishReason - 模型 finish_reason（可选）
 * @returns 截断信息
 * @example
 * detectDistillTruncation('SC|1|山门|1|林昭|清晨', 'length').是否截断 // true
 */
export function detectDistillTruncation(raw: string, finishReason: string | null = null): DistillTruncation {
    const info: DistillTruncation = {
        是否截断: false,
        截断原因: '',
        哨兵命中: false,
        末行: '',
        末行是否未闭合: false,
        finishReason,
    };
    if (!raw || typeof raw !== 'string') return info;
    const text = raw.trim();
    info.哨兵命中 = text.slice(-200).includes(DISTILL_PROTOCOL_SENTINEL);
    const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
    let last = '';
    for (let i = lines.length - 1; i >= 0; i--) {
        if (!(lines[i] === DISTILL_PROTOCOL_SENTINEL || lines[i].includes(DISTILL_PROTOCOL_SENTINEL))) {
            last = lines[i];
            break;
        }
    }
    info.末行 = last;
    if (last) {
        const isTagLine = DISTILL_PROTOCOL_TAGS.some((tag) => last.toUpperCase().startsWith(tag));
        const tail = last.charAt(last.length - 1);
        const closed = /[。！？.!?）】」"'”’]/.test(tail);
        if (isTagLine) {
            info.末行是否未闭合 = last.split('|').length <= 2 && !closed;
        } else if (last.startsWith('-')) {
            info.末行是否未闭合 = !/[。！？.!?）】」"'”’，,；;]/.test(tail) && last.length < 12;
        }
    }
    info.是否截断 = finishReason === 'length' || info.末行是否未闭合;
    if (finishReason === 'length') info.截断原因 = 'finish_reason=length';
    else if (info.末行是否未闭合) info.截断原因 = '末行未闭合';
    else if (!info.哨兵命中) info.截断原因 = '末尾缺哨兵（弱信号）';
    return info;
}

/**
 * 从模型输出中剥离协议块，返回正文与解析结果。
 *
 * 安全阀：只有找到协议 tag 且（哨兵命中或 SC+EL 同时存在）才剥离；
 * 普通散文里以 `T|`/`DL|` 开头的行不会被误摘。
 *
 * @param raw - 模型完整输出
 * @returns 正文、解析结果、是否剥离
 * @example
 * splitDistillProtocol('正文\nSC|1|山门|1|林昭|清晨\n- 拔剑\nEL|入山|无|紧张|无|无|师兄\n[蒸馏完毕]').stripped // true
 */
export function splitDistillProtocol(raw: string): { body: string; result: DistillProtocolResult; stripped: boolean } {
    const result = parseDistillProtocol(raw);
    const lines = String(raw ?? '').split('\n');
    const firstTag = lines.findIndex((line) => DISTILL_PROTOCOL_TAGS.some((tag) => line.trim().toUpperCase().startsWith(tag)));
    const looksLikeProtocol = result.是否有效 || lines.some((line) => line.trim().includes(DISTILL_PROTOCOL_SENTINEL));
    if (firstTag < 0 || !looksLikeProtocol) {
        return { body: String(raw ?? ''), result, stripped: false };
    }
    const body = lines.slice(0, firstTag).join('\n').replace(/\s+$/, '');
    return { body, result, stripped: true };
}

/** 云笔运行时系统提示词 */
export const DISTILL_PROTOCOL_SYSTEM_PROMPT = '你是一个专业的小说文本结构化提取助手。请根据提供的正文内容，严格按照协议格式输出结构化数据。';

/** 云笔运行时协议说明（适配本仓：保留全部行格式与关键规则，示例做了压缩） */
export const DISTILL_PROTOCOL_INSTRUCTION = `现在请按以下协议，对你刚才写的正文进行结构化提取，**只输出协议行，不要任何解释**：

【场景脚本 SC】按场景分段，每场景 ≤ 200 字，全章合计 ≤ 1500 字
SC|场景序号|地点|主角是否在场(1=在场,0=未在场)|在场人物|时间段
- 关键动作（≤20字/条）
- 角色名:「保留对话原话」（每场景 ≤ 6 句，每句 ≤ 60 字）
- 关键道具/伤势/状态变化
⚠️ SC 的【地点】必须用正文实际出现的地点名；主角亲身到达标 1，仅旁白叙述标 0。

【实体提取】
EL|已经历事件线|重要备注|心理变化|能力变化|状态变化|重要人物摘要
- 已经历事件线：主角本章经历事件的完整摘要（150-260 字），必须覆盖：主线进展、关键财务/物品变动、人际关系变化、行动轨迹、章末全状态快照（现金/账户余额/随身物品/位置/身体状态/着装）。缺快照会导致后续 AI 凭空掏钱/瞬移/使用已失去物品。
- 重要备注：伏笔、重要设定提醒（无则留空）
- 心理变化 / 能力变化：无则留空
- 状态变化：按「维度名:内容」分号分隔（伤势/疲劳、财务现状、随身物品、着装、位置、印记/契约），无变化可省略，有过必须写全
- 重要人物摘要：本章出场且重要的人物及事件简述
⚠⚠⚠ 严禁把字段名原样填入字段值；无内容留空（两个竖线之间不写任何字）。

PE|角色|经历事件|心理变化
PI|角色|物品|变动类型(获得/消耗/失去/损坏/赠与/转移)|数量|原因(转移类需注明来源或去向角色)
CR|角色A|角色B|关系类型|变化说明
CF|地点|事件类型|描述
T|时间锚点描述
- PE/PI/CR/CF 只记录本章发生的变化或新增内容，不重复历史累积；没有就整段省略
- PI 角色必须是有姓名/称号的人物；物品名不要带引号/书名号/括号
- 消耗品已用完不输出 PI；财务按本章实际增减输出（数量是变动量，不是总额）
- 多步骤计算/倍率加成/分步结算：数量只取最终落袋值，不把过程值与终值相加
- 多笔独立流水同物品同变动类型可合并累加；同一笔交易的多步骤计算取终值
- 首次清点/翻出/亮出/佩戴未登记物品 → PI|角色|物品|获得|数量|首次披露持有
- 首次明确给出「原本就持有」的资产当前数额 → PI|角色|物品|获得|当前数额|首次披露持有底数
- 底数与本章变动必须分两行，绝不合并相加
- 数量必须是阿拉伯数字；变动类型只允许上述 6 个；转移必须双行（失去方转移 + 获得方获得）

【新增待兑现事项 OL】（仅本章新出现，上方清单已有不要重复）
OL|类型(约定/威胁/计划/悬念/疑问)|内容|涉及角色|预计兑现章|截止章|优先级(高/中/低)
- 内容 ≤ 50 字；本章新增 ≤ 3 条；截止章默认：约定/威胁=预计+3，计划=+5，悬念/疑问=+8
- 旧 OL 本章有变化用 OLU，不新增

【重要度评级 EI】
EI|重要度(S/A/B/C)|半衰期(章数)|理由

【OL 状态更新 OLU】（强制审查：上方有清单时逐条检查兑现/爽约/转化）
OLU|OL编号|新状态(已兑现/已爽约/已转化)|兑现描述
- OL 编号必须是上方清单中的真实数字 ID（不要 OL# 前缀，不要凭空编号）
- 已兑现=本章有实质完成；已爽约=过截止章未推进；已转化=被新事件取代（同时在 OL 段新增替代项）
- 上方清单为空则整段省略

【时间线提取 DT】（仅当正文出现明确日期/时辰时输出，只输出一行）
DT|起始日期|结束日期|起始时段|结束时段|事件类型|置信度|事件标题|日期依据
- 日期用项目历法格式（如「开元三年三月十五」或「2024年5月17日」）；不明可填「承前章」/「未知」
- 时段用时辰名或常用时段（清晨/正午/黄昏/深夜）；不明填「全天」
- 事件类型：战斗/对话/赶路/修炼/宴会/会议/突发/其他；置信度：高/中/低
- 事件标题 ≤20 字；日期依据 ≤30 字

【对话归属标注 DL】（为每个对话引号块标注说话人）
DL|引号定位锚点|说话人姓名
- 锚点=引号块前 12~15 字原文（含开引号，逐字照抄）
- 每个引号块一行，不遗漏不合并；纯旁白不输出
- 说话人必须与正文实际角色名一致；无法判定或不在名册填「未知」

【输出收尾约定·强制】所有协议行输出完毕后，必须独占一行输出收尾标志：
${DISTILL_PROTOCOL_SENTINEL}
- 该标志只能出现一次，且必须位于全部协议行之后的最后一行
- 输出中途严禁出现该标志；若仍有内容未输出完，不要输出该标志（系统据此识别截断）`;

/** 构建蒸馏提示词所需的上下文 */
export interface DistillPromptContext {
    正文: string;
    项目背景?: string;
    历法上下文?: string;
    角色名册?: string;
    前章场景脚本?: string;
    活跃OL清单文本?: string;
}

/**
 * 构建云笔同构的蒸馏 messages 文本对。
 *
 * @param ctx - 正文与可选上下文
 * @returns system / user 提示词
 * @example
 * const { system, user } = buildDistillProtocolPrompt({ 正文: '正文', 项目背景: '世界观：…' });
 */
export function buildDistillProtocolPrompt(ctx: DistillPromptContext): { system: string; user: string } {
    const parts: string[] = [];
    if (ctx.项目背景) parts.push(`【项目背景简报】\n${ctx.项目背景}\n`);
    if (ctx.历法上下文) parts.push(`【项目历法】\n${ctx.历法上下文}\n`);
    if (ctx.角色名册) parts.push(`【主要角色姓名表】\n${ctx.角色名册}\n`);
    if (ctx.前章场景脚本) {
        const text = ctx.前章场景脚本.length > 600 ? `${ctx.前章场景脚本.slice(0, 600)}...(已截断)` : ctx.前章场景脚本;
        parts.push(`【前一章场景脚本】\n${text}\n`);
    }
    parts.push(`【本章正文】\n${ctx.正文}\n`);
    const active = ctx.活跃OL清单文本 ? `\n${ctx.活跃OL清单文本}\n` : '';
    return {
        system: DISTILL_PROTOCOL_SYSTEM_PROMPT,
        user: `${parts.join('\n')}---\n${active}${DISTILL_PROTOCOL_INSTRUCTION}`,
    };
}

/**
 * 渲染协议 v2 的剧情记忆受管块（简洁版，写进章节摘要）。
 *
 * @param protocol - 协议解析结果
 * @returns Markdown 块（含 NW-DISTILL 起止标记）；没有可展示字段时返回空串
 * @example
 * renderProtocolDigestBlock(result).includes('NW-DISTILL:START')
 */
export function renderProtocolDigestBlock(protocol: DistillProtocolResult): string {
    const rows: string[] = [];
    const eventLine = protocol.EL列表[0];
    if (eventLine?.已经历事件线) rows.push(`- 本章事件线：${eventLine.已经历事件线}`);
    if (eventLine?.状态变化) rows.push(`- 状态变化：${eventLine.状态变化}`);
    if (eventLine?.心理变化) rows.push(`- 心理变化：${eventLine.心理变化}`);
    if (eventLine?.能力变化) rows.push(`- 能力变化：${eventLine.能力变化}`);
    if (eventLine?.重要人物摘要) rows.push(`- 重要人物：${eventLine.重要人物摘要}`);
    for (const scene of protocol.场景脚本列表.slice(0, 6)) {
        rows.push(`- 场景${scene.场景号}：${scene.地点} · 主角在场=${scene.主角是否在场}${scene.时间 ? ` · ${scene.时间}` : ''}`);
    }
    for (const item of protocol.PI列表.slice(0, 10)) {
        rows.push(`- 物品变动：${item.角色} · ${item.物品} · ${item.变动类型} ${item.数量}${item.原因 ? ` · ${item.原因}` : ''}`);
    }
    for (const relation of protocol.CR列表.slice(0, 10)) {
        rows.push(`- 关系变化：${relation.角色A} ↔ ${relation.角色B} · ${relation.关系类型}${relation.变化说明 ? ` · ${relation.变化说明}` : ''}`);
    }
    for (const promise of protocol.OL列表.slice(0, 5)) {
        rows.push(`- 新待兑现：[${promise.类型}] ${promise.内容}${promise.截止章 ? ` · 截止 ${promise.截止章}` : ''}`);
    }
    for (const update of protocol.OLU列表.slice(0, 5)) {
        rows.push(`- 待兑现更新：OL#${update.OL编号} → ${update.新状态}`);
    }
    for (const event of protocol.DT列表.slice(0, 3)) {
        rows.push(`- 时间线：${event.起始日期} → ${event.结束日期} · ${event.事件标题}（${event.置信度}）`);
    }
    if (protocol.EI) rows.push(`- 重要度：${protocol.EI.重要度} · 半衰期 ${protocol.EI.半衰期} 章`);
    if (rows.length === 0) return '';
    return ['<!-- NW-DISTILL:START -->', '## 蒸馏回流（云笔协议 v2）', '', ...rows, '<!-- NW-DISTILL:END -->'].join('\n');
}

/**
 * 渲染协议 v2 的人读待确认清单（Markdown）。
 *
 * 与 v1 清单同策略：只列结果，不直接改数据表。
 *
 * @param result - 协议解析结果
 * @param chapterName - 章名
 * @param extraNotes - 额外校验结论（如时间轴链）
 * @returns Markdown 文本
 * @example
 * renderDistillProtocolChecklist(parseDistillProtocol(raw), '第5章')
 */
export function renderDistillProtocolChecklist(
    result: DistillProtocolResult,
    chapterName: string,
    extraNotes: string[] = [],
): string {
    const out: string[] = [
        `# ${chapterName} 蒸馏回流待确认（云笔协议 v2）`,
        '',
        '> 由云笔运行时协议解析生成（SC/EL/PE/PI/CR/CF/T/OL/EI/OLU/DT/DL）。',
        '> **本文件只是待确认清单**：写回数据表需人工核对或显式应用。',
    ];
    if (!result.是否有效) out.push('', '## ⚠️ 硬错误（必须修正）', '', '- 最低有效要求未满足：至少需要 1 条 SC + 1 条 EL');
    if (result.告警.length > 0) out.push('', '## 告警（可回流，建议核对）', '', ...result.告警.map((item) => `- ${item}`));
    if (extraNotes.length > 0) out.push('', '## 校验结论', '', ...extraNotes.map((item) => `- ${item}`));

    const section = (title: string, rows: string[]): string[] => (rows.length === 0 ? [] : ['', `### ${title}`, '', ...rows]);
    out.push(
        ...section('场景脚本（SC）', result.场景脚本列表.map((scene) => `- ${scene.场景号}. ${scene.地点}（主角在场=${scene.主角是否在场}）${scene.人物.length ? ` · ${scene.人物.join('、')}` : ''}${scene.时间 ? ` · ${scene.时间}` : ''}\n  - 动作：${scene.动作.join('；') || '（无）'}${scene.对话.length ? `\n  - 对话：${scene.对话.join('；')}` : ''}${scene.道具.length ? `\n  - 道具/状态：${scene.道具.join('；')}` : ''}`)),
        ...section('主角事件线（EL）', result.EL列表.map((line) => `- 已经历事件线：${line.已经历事件线 || '（空）'}\n  - 重要备注：${line.重要备注 || '（无）'}\n  - 心理变化：${line.心理变化 || '（无）'}\n  - 能力变化：${line.能力变化 || '（无）'}\n  - 状态变化：${line.状态变化 || '（无）'}\n  - 重要人物摘要：${line.重要人物摘要 || '（无）'}`)),
        ...section('人物经历（PE）', result.PE列表.map((item) => `- ${item.角色}：${item.经历事件}${item.心理变化 ? ` · ${item.心理变化}` : ''}`)),
        ...section('物品变动（PI）', result.PI列表.map((item) => `- ${item.角色} · ${item.物品} · ${item.变动类型} ${item.数量}${item.原因 ? ` · ${item.原因}` : ''}`)),
        ...section('关系变化（CR）', result.CR列表.map((item) => `- ${item.角色A} ↔ ${item.角色B} · ${item.关系类型}${item.变化说明 ? ` · ${item.变化说明}` : ''}`)),
        ...section('场景事件（CF）', result.CF列表.map((item) => `- ${item.地点} · ${item.事件类型}${item.描述 ? ` · ${item.描述}` : ''}`)),
        ...section('时间锚点（T）', result.T列表.map((item) => `- ${item.时间锚点描述}`)),
        ...section('新增待兑现（OL）', result.OL列表.map((item) => `- [${item.类型}] ${item.内容}${item.涉及角色 ? ` · ${item.涉及角色}` : ''} · 截止 ${item.截止章 ?? item.预计兑现章 ?? '未定'}`)),
        ...section('待兑现状态更新（OLU）', result.OLU列表.map((item) => `- OL#${item.OL编号} → ${item.新状态}${item.兑现描述 ? ` · ${item.兑现描述}` : ''}`)),
        ...section('时间线（DT）', result.DT列表.map((item) => `- ${item.起始日期} → ${item.结束日期}（${item.起始时段}–${item.结束时段}）· ${item.事件标题} · ${item.置信度}`)),
        ...section('对话标注（DL）', result.DL列表.map((item) => `- 「${item.锚点}」→ ${item.角色}`)),
    );
    if (result.EI) out.push('', '### 重要度（EI）', '', `- ${result.EI.重要度} · 半衰期 ${result.EI.半衰期} 章${result.EI.理由 ? ` · ${result.EI.理由}` : ''}`);
    return out.join('\n');
}

/**
 * 从协议行 tag 取种类（供截断检测/调试）。
 *
 * @param line - 单行文本
 * @returns 协议种类或 null（不是协议行）
 * @example
 * protocolKindOf('SC|1|山门') // 'SC'
 */
export function protocolKindOf(line: string): DistillProtocolKind | null {
    const text = String(line ?? '').trim().toUpperCase();
    const tag = DISTILL_PROTOCOL_TAGS.find((item) => text.startsWith(item));
    if (!tag) return null;
    return tag.slice(0, -1) as DistillProtocolKind;
}

// ── 内部解析器（与运行时逻辑一致） ─────────────────────────────

function parseScenes(raw: string): DistillScene[] {
    const lines = raw.split('\n');
    const scenes: DistillScene[] = [];
    let current: DistillScene | null = null;
    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line.toUpperCase().startsWith('SC|')) {
            if (current) scenes.push(current);
            const fields = line.split('|');
            const fourth = (fields[3] ?? '').trim();
            const hasPresence = /^[01]$/.test(fourth);
            const presence = hasPresence ? Number(fourth) as 0 | 1 : 1;
            const people = (hasPresence ? fields[4] : fields[3]) ?? '';
            const time = (hasPresence ? fields[5] : fields[4]) ?? '';
            current = {
                场景号: Number.parseInt(fields[1] ?? '', 10) || scenes.length + 1,
                地点: (fields[2] ?? '').trim(),
                主角是否在场: presence,
                人物: people.split(/[,，、]/).map((item) => item.trim()).filter(Boolean),
                时间: time.trim(),
                动作: [],
                对话: [],
                道具: [],
            };
            continue;
        }
        if (!current || !line.startsWith('-')) continue;
        const content = line.slice(1).trim();
        if (!content) continue;
        if (/[:：]\s*[「『""]/.test(content)) current.对话.push(content);
        else if (/道具|伤势|状态变化|物品/.test(content)) current.道具.push(content);
        else current.动作.push(content);
    }
    if (current) scenes.push(current);
    return scenes;
}

function parseCommon(raw: string): {
    EL列表: DistillEventLine[];
    PE列表: DistillPersonEvent[];
    PI列表: DistillItemChange[];
    CR列表: DistillRelationChange[];
    CF列表: DistillSceneEvent[];
    T列表: DistillTimeAnchor[];
} {
    const out = { EL列表: [] as DistillEventLine[], PE列表: [] as DistillPersonEvent[], PI列表: [] as DistillItemChange[], CR列表: [] as DistillRelationChange[], CF列表: [] as DistillSceneEvent[], T列表: [] as DistillTimeAnchor[] };
    for (const rawLine of raw.split('\n')) {
        const line = rawLine.trim();
        if (!line) continue;
        const fields = line.split('|');
        const tag = (fields[0] ?? '').trim().toUpperCase();
        if (tag === 'EL' && fields.length >= 2) {
            const clean = (value: string, field: string): string => (value === field ? '' : value);
            out.EL列表.push({
                已经历事件线: clean((fields[1] ?? '').trim(), '已经历事件线'),
                重要备注: clean((fields[2] ?? '').trim(), '重要备注'),
                心理变化: clean((fields[3] ?? '').trim(), '心理变化'),
                能力变化: clean((fields[4] ?? '').trim(), '能力变化'),
                状态变化: clean((fields[5] ?? '').trim(), '状态变化'),
                重要人物摘要: clean((fields[6] ?? '').trim(), '重要人物摘要'),
            });
        } else if (tag === 'PE' && fields.length >= 4) {
            out.PE列表.push({ 角色: (fields[1] ?? '').trim(), 经历事件: (fields[2] ?? '').trim(), 心理变化: (fields[3] ?? '').trim() });
        } else if (tag === 'PI' && fields.length >= 5) {
            out.PI列表.push({
                角色: (fields[1] ?? '').trim(),
                物品: (fields[2] ?? '').trim(),
                变动类型: (fields[3] ?? '').trim(),
                数量: (fields[4] ?? '').trim(),
                原因: fields.slice(5).map((item) => item.trim()).filter(Boolean).join('|'),
            });
        } else if (tag === 'CR' && fields.length >= 4) {
            out.CR列表.push({ 角色A: (fields[1] ?? '').trim(), 角色B: (fields[2] ?? '').trim(), 关系类型: (fields[3] ?? '').trim(), 变化说明: (fields[4] ?? '').trim() });
        } else if (tag === 'CF' && fields.length >= 4) {
            out.CF列表.push({ 地点: (fields[1] ?? '').trim(), 事件类型: (fields[2] ?? '').trim(), 描述: (fields[3] ?? '').trim() });
        } else if (tag === 'T' && fields.length >= 2) {
            out.T列表.push({ 时间锚点描述: fields.slice(1).join('|').trim() });
        }
    }
    return out;
}

function parseObligations(raw: string): DistillObligation[] {
    const out: DistillObligation[] = [];
    for (const rawLine of raw.split('\n')) {
        const line = rawLine.trim();
        if (!line.toUpperCase().startsWith('OL|')) continue;
        const fields = line.split('|');
        if (fields.length < 3) continue;
        const expected = (fields[5] ?? '').trim();
        const priority = (fields[6] ?? '').trim();
        const structured = fields.length >= 7 && /^\d+$/.test(expected) && priority.length > 0;
        out.push({
            类型: (fields[1] ?? '悬念').trim(),
            内容: (fields[2] ?? '').trim(),
            涉及角色: (fields[3] ?? '').trim(),
            预计兑现章: (fields[4] ?? '').trim(),
            截止章: structured ? Number.parseInt(expected, 10) : null,
            优先级: structured ? (priority || '中') : (expected || '中'),
        });
    }
    return out;
}

function parseImportance(raw: string): DistillImportance | null {
    for (const rawLine of raw.split('\n')) {
        const line = rawLine.trim();
        if (!line.toUpperCase().startsWith('EI|')) continue;
        const fields = line.split('|');
        if (fields.length < 3) continue;
        return {
            重要度: (fields[1] ?? 'B').trim(),
            半衰期: Number.parseInt(fields[2] ?? '', 10) || 10,
            理由: (fields[3] ?? '').trim(),
        };
    }
    return null;
}

function parseObligationUpdates(raw: string): DistillObligationUpdate[] {
    const out: DistillObligationUpdate[] = [];
    for (const rawLine of raw.split('\n')) {
        const line = rawLine.trim();
        if (!line.toUpperCase().startsWith('OLU|')) continue;
        const fields = line.split('|');
        if (fields.length < 3) continue;
        const match = (fields[1] ?? '').trim().match(/(\d+)/);
        if (!match) continue;
        out.push({
            OL编号: Number.parseInt(match[1], 10),
            新状态: (fields[2] ?? '').trim(),
            兑现描述: (fields[3] ?? '').trim(),
        });
    }
    return out;
}

function parseTimeline(raw: string): DistillTimelineEvent[] {
    const out: DistillTimelineEvent[] = [];
    for (const rawLine of raw.split('\n')) {
        const line = rawLine.trim();
        if (!line.toUpperCase().startsWith('DT|')) continue;
        const fields = line.split('|');
        if (fields.length < 2) continue;
        const start = (fields[1] ?? '').trim();
        if (!start) continue;
        const startTime = (fields[3] ?? '').trim() || '全天';
        out.push({
            起始日期: start,
            结束日期: (fields[2] ?? '').trim() || start,
            起始时段: startTime,
            结束时段: (fields[4] ?? '').trim() || startTime,
            事件类型: (fields[5] ?? '').trim() || '其他',
            置信度: (fields[6] ?? '').trim() || '中',
            事件标题: (fields[7] ?? '').trim(),
            日期依据: fields.slice(8).join('|').trim(),
        });
    }
    return out;
}

function parseDialogue(raw: string): DistillDialogueAnnotation[] {
    const out: DistillDialogueAnnotation[] = [];
    const seen = new Set<string>();
    for (const rawLine of raw.split('\n')) {
        const line = rawLine.trim();
        if (!line.toUpperCase().startsWith('DL|')) continue;
        const fields = line.split('|');
        if (fields.length < 3) continue;
        const anchor = (fields[1] ?? '').trim().slice(0, 40);
        const role = (fields[2] ?? '').trim().slice(0, 30);
        if (!anchor || !role) continue;
        if ((anchor === '段落定位锚点' || anchor === '引号定位锚点') && role === '说话人姓名') continue;
        if (seen.has(anchor)) continue;
        seen.add(anchor);
        out.push({ 锚点: anchor, 角色: role });
        if (out.length >= 600) break;
    }
    return out;
}

function hasPlaceholderEventLine(raw: string): boolean {
    const names = ['已经历事件线', '重要备注', '心理变化', '能力变化', '状态变化', '重要人物摘要'] as const;
    for (const rawLine of raw.split('\n')) {
        const line = rawLine.trim();
        if (!line.toUpperCase().startsWith('EL|')) continue;
        const fields = line.split('|');
        if (fields.length < 3) continue;
        const hits = names.filter((name, index) => (fields[index + 1] ?? '').trim() === name).length;
        if (hits >= 2) return true;
    }
    return false;
}
