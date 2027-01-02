/**
 * llm-prompts.ts — LLM 增强拆解的提示词模板
 *
 * 为 7 个维度（personality/abilities/goals/style/rhythm/foreshadow/genre）
 * 提供结构化输出的提示词。每个维度的提示词要求 LLM 返回 JSON，
 * 便于 enhanceWithLLM 解析后合并到纯统计结果中。
 *
 * 设计原则：
 * - 每个提示词要求 LLM 仅输出 JSON（禁止解释性文字）
 * - 提示词包含"已有统计结果"字段，让 LLM 做增量提炼而非全量重写
 * - 提示词强制 LLM 在不确定时返回空数组/空字符串，避免编造
 */

import type { CandidateEvidence } from '@/shared/character-evidence';
import type { GenreConfig } from './genre/types';

/** 维度名枚举（与 LLMEnhanceContext.dimension 对齐） */
export type LLMEnhanceDimension =
    | 'personality'
    | 'abilities'
    | 'goals'
    | 'style'
    | 'rhythm'
    | 'foreshadow'
    | 'genre';

/** 角色校验结果 */
export interface CharacterVerifyResult {
    name: string;
    isCharacter: number;
    reason: string;
}

/** 称号/别名抽取结果 */
export interface TitleAliasResult {
    sourceName: string;
    targetName: string;
    reason: string;
    confidence: number;
}

/** 提示词构建结果 */
export interface LLMPromptPair {
    systemPrompt: string;
    userPrompt: string;
}

/** 通用系统提示词前缀，要求 JSON 输出 */
const JSON_SYSTEM_PREFIX = `你是一名专业的小说文本分析师。请根据给定的小说片段和已有的统计结果，进行语义提炼。
严格要求：
1. 只输出一个 JSON 对象，不要输出任何解释性文字、Markdown 代码块或前后缀
2. 不确定时返回空数组或空字符串，禁止编造
3. 提炼的内容必须基于给定文本，不要引入外部知识
4. 输出必须是合法的 JSON`;

/**
 * 构建 personality 维度提示词（性格标签提炼）
 * 输出结构：{ personality: string[], evidence: string[] }
 * @param text - 文本内容
 * @param _genreConfig - 题材配置
 * @param existing - 已有
  * @returns LLMPromptPair 实例
 */
function buildPersonalityPrompt(text: string, _genreConfig?: GenreConfig, existing?: unknown): LLMPromptPair {
    return {
        systemPrompt: `${JSON_SYSTEM_PREFIX}

任务：从小说片段中提炼主角的性格标签。
输出 JSON 结构：{"personality": string[], "evidence": string[]}
- personality: 3-8 个性格标签（如"冷静"、"果断"、"重情义"），简洁的二字或四字词组
- evidence: 对应性格标签的文本证据片段（每个不超过 30 字）`,
        userPrompt: `小说片段：
${text}

已有统计结果（参考，可能为空）：
${existing ? JSON.stringify(existing).slice(0, 800) : '（无）'}

请输出 JSON：`,
    };
}

/**
 * 构建 abilities 维度提示词（能力提炼）
 * 输出结构：{ abilities: string[], categories: string[] }
 * @param text - 文本内容
 * @param _genreConfig - 题材配置
 * @param existing - 已有
  * @returns LLMPromptPair 实例
 */
function buildAbilitiesPrompt(text: string, _genreConfig?: GenreConfig, existing?: unknown): LLMPromptPair {
    return {
        systemPrompt: `${JSON_SYSTEM_PREFIX}

任务：从小说片段中提炼人物的能力体系。
输出 JSON 结构：{"abilities": string[], "categories": string[]}
- abilities: 5-15 个具体能力名（如"剑术"、"火系法术"、"读心术"），基于文本证据
- categories: 能力所属大类（如"武技"、"法术"、"心智"），2-5 个`,
        userPrompt: `小说片段：
${text}

已有统计结果（参考，可能为空）：
${existing ? JSON.stringify(existing).slice(0, 800) : '（无）'}

请输出 JSON：`,
    };
}

/**
 * 构建 goals 维度提示词（目标描述）
 * 输出结构：{ shortTermGoals: string[], longTermGoal: string }
 * @param text - 文本内容
 * @param _genreConfig - 题材配置
 * @param existing - 已有
  * @returns LLMPromptPair 实例
 */
function buildGoalsPrompt(text: string, _genreConfig?: GenreConfig, existing?: unknown): LLMPromptPair {
    return {
        systemPrompt: `${JSON_SYSTEM_PREFIX}

任务：从小说片段中提炼人物目标。
输出 JSON 结构：{"shortTermGoals": string[], "longTermGoal": string}
- shortTermGoals: 1-5 个短期目标（每个不超过 20 字）
- longTermGoal: 一个长期目标（不超过 30 字），无则留空字符串`,
        userPrompt: `小说片段：
${text}

已有统计结果（参考，可能为空）：
${existing ? JSON.stringify(existing).slice(0, 800) : '（无）'}

请输出 JSON：`,
    };
}

/**
 * 构建 style 维度提示词（风格关键词）
 * 输出结构：{ styleKeywords: string[], rhetoricFeatures: string[] }
 * @param text - 文本内容
 * @param _genreConfig - 题材配置
 * @param existing - 已有
  * @returns LLMPromptPair 实例
 */
function buildStylePrompt(text: string, _genreConfig?: GenreConfig, existing?: unknown): LLMPromptPair {
    return {
        systemPrompt: `${JSON_SYSTEM_PREFIX}

任务：从小说片段中判定写作风格。

输出 JSON 结构：
{"primaryStyle": string, "secondaryStyle": string, "confidence": number, "styleKeywords": string[], "rhetoricFeatures": string[]}

- primaryStyle：主导风格（2-6 字，如"白描"、"古风"、"快节奏"、"重抒情"、"意识流"）
- secondaryStyle：次要风格（同上；没有就给空字符串）
- confidence：对 primaryStyle 的把握（0-1）
- styleKeywords：5-12 个风格关键词（补充说明，不参与主判定）
- rhetoricFeatures：2-6 个修辞特征（如"比喻密集"、"对仗工整"、"夸张"）

## 判定要点

1. primaryStyle 要能概括**整体行文倾向**，不是罗列所有特征。
2. 依据句式长短、用词雅俗、节奏快慢、修辞密度、对话比例综合判断。
3. 拿不准给低 confidence（<=0.4），不要硬给一个看似专业的标签。`,
        userPrompt: `小说片段：
${text}

已有统计结果（参考，可能为空）：
${existing ? JSON.stringify(existing).slice(0, 800) : '（无）'}

请输出 JSON：`,
    };
}

/**
 * 构建 rhythm 维度提示词（事件描述）
 * 输出结构：{ events: Array<{description: string, type: string}>, pacing: string }
 * @param text - 文本内容
 * @param _genreConfig - 题材配置
 * @param existing - 已有
  * @returns LLMPromptPair 实例
 */
function buildRhythmPrompt(text: string, _genreConfig?: GenreConfig, existing?: unknown): LLMPromptPair {
    return {
        systemPrompt: `${JSON_SYSTEM_PREFIX}

任务：从小说片段中识别关键事件和节奏。
输出 JSON 结构：{"events": [{"description": string, "type": string}], "pacing": string}
- events: 3-10 个关键事件，description 不超过 30 字，type 为"冲突"/"转折"/"高潮"/"铺垫"/"过渡"之一
- pacing: 整体节奏描述（如"紧凑"、"舒缓"、"张弛有度"），不超过 10 字`,
        userPrompt: `小说片段：
${text}

已有统计结果（参考，可能为空）：
${existing ? JSON.stringify(existing).slice(0, 800) : '（无）'}

请输出 JSON：`,
    };
}

/**
 * 构建 foreshadow 维度提示词（伏笔列表）
 * 输出结构：{ foreshadows: Array<{hint: string, type: string, confidence: number}> }
 * @param text - 文本内容
 * @param _genreConfig - 题材配置
 * @param existing - 已有
  * @returns LLMPromptPair 实例
 */
function buildForeshadowPrompt(text: string, _genreConfig?: GenreConfig, existing?: unknown): LLMPromptPair {
    return {
        systemPrompt: `${JSON_SYSTEM_PREFIX}

任务：从小说片段中识别潜在的伏笔。
输出 JSON 结构：{"foreshadows": [{"hint": string, "type": string, "confidence": number}]}
- foreshadows: 0-8 个伏笔
  - hint: 伏笔描述（不超过 40 字）
  - type: "物件"/"对话"/"环境"/"人物"/"事件"之一
  - confidence: 0-1 之间的浮点数（保留 2 位小数）`,
        userPrompt: `小说片段：
${text}

已有统计结果（参考，可能为空）：
${existing ? JSON.stringify(existing).slice(0, 800) : '（无）'}

请输出 JSON：`,
    };
}

/**
 * 构建 genre 维度提示词（题材识别）
 * 输出结构：{ genreId: string, displayName: string, detectorSignals: string[], keywords: { abilityKeywords: string[], styleKeywords: string[], foreshadowTypes: string[] } }
 *
 * 注意：genreId 必须从给定列表中选择，或返回 "generic"
 * @param text - 文本内容
 * @param _genreConfig - 题材配置
 * @param existing - 已有
  * @returns LLMPromptPair 实例
 */
function buildGenrePrompt(text: string, _genreConfig?: GenreConfig, existing?: unknown): LLMPromptPair {
    return {
        systemPrompt: `${JSON_SYSTEM_PREFIX}

任务：识别小说片段的题材。
可选 genreId 列表：cultivation（修仙）, military（军事）, romance（言情）, mystery（悬疑）, scifi（科幻）, wuxia（武侠）, history（历史）, fantasy（奇幻）, urban（都市）, generic（通用/无法判断）

输出 JSON 结构：
{"genreId": string, "displayName": string, "detectorSignals": string[], "keywords": {"abilityKeywords": string[], "styleKeywords": string[], "foreshadowTypes": string[]}}
- genreId: 必须从上面列表中选择
- displayName: 题材中文名
- detectorSignals: 5-15 个识别特征词（用于后续统计识别）
- keywords.abilityKeywords: 5-15 个能力关键词
- keywords.styleKeywords: 5-15 个风格关键词
- keywords.foreshadowTypes: 3-10 个伏笔类型关键词`,
        userPrompt: `小说片段：
${text}

已有统计结果（参考，可能为空）：
${existing ? JSON.stringify(existing).slice(0, 800) : '（无）'}

请输出 JSON：`,
    };
}

/** 提示词构建器映射 */
const PROMPT_BUILDERS: Record<LLMEnhanceDimension, (text: string, genreConfig?: GenreConfig, existing?: unknown) => LLMPromptPair> = {
    personality: buildPersonalityPrompt,
    abilities: buildAbilitiesPrompt,
    goals: buildGoalsPrompt,
    style: buildStylePrompt,
    rhythm: buildRhythmPrompt,
    foreshadow: buildForeshadowPrompt,
    genre: buildGenrePrompt,
};

/**
 * 获取指定维度的提示词。
 *
 * @param dimension 维度名
 * @param text 上下文摘要文本（建议 200-500 字）
 * @param genreConfig 题材配置（可选，目前仅 genre 维度使用）
 * @param existingResult 已有统计结果（可选，作为 LLM 参考）
  * @returns LLMPromptPair 实例
 */
export function getDimensionPrompt(
    dimension: LLMEnhanceDimension,
    text: string,
    genreConfig?: GenreConfig,
    existingResult?: unknown
): LLMPromptPair {
    const builder = PROMPT_BUILDERS[dimension];
    // 2026-11-28 防线：模板对 ${text} 无上限插值（「小说片段」语义本就应是有界
    // 摘录）。调用方传整本书时（历史调用面存在），在此截断——2 万字 ≈ 1 万 token，
    // 已足够 LLM 参考统计结果做增强。
    const bounded = text.length > 20000 ? text.slice(0, 20000) : text;
    return builder(bounded, genreConfig, existingResult);
}

/**
 * 构建角色校验 Prompt
 *
 * 设计思路：
 * - 让 LLM 基于文本上下文判断每个候选词是否是小说中的人物角色名
 * - 给出 0-1 的置信度，便于后续与统计置信度加权融合
 * - 要求提供简短理由，便于调试和人工审核
 * - 批处理模式：每批最多 20 个候选，避免 prompt 过长
 * @param candidates - 候选
 * @param textSample - 文本样本
 * @param genreReference - 可选：当前题材的语料参照（AR77 缺陷 362）
 * @returns LLMPromptPair 实例
 */
export function buildCharacterVerifyPrompt(
    candidates: string[],
    textSample: string
): LLMPromptPair {
    const candidatesList = candidates.map((name, i) => `${i + 1}. ${name}`).join('\n');

    return {
        systemPrompt: `你是一个中文小说实体识别专家。你的任务是判断候选词是否为**某个具体的个人角色**。

## 什么算「个人角色」

一个可以指代具体某个人（或某个拟人个体）的称呼：
- 姓名：纪宁、余薇、苏尤姬
- 姓名 + 称谓：崔府君、赤明道祖、惜月郡主、菩提老祖
- 外号/绰号：白叔、老牛、孔撒

## 什么**不算**个人角色（无论它在文中出现多少次，都必须判 0）

1. **势力/组织名**：王朝、帝国、宗门、学宫、家族、商会、联盟、神殿、部落
   例：夏王朝、白学宫、青云宗、沈家
2. **地点/地理单元名**：世界、界域、秘境、大陆、山脉、城池、宫殿、洞府、广场
   例：龙域界、易波界、方世界、归墟渊、沈家宅院、武场
3. **境界/功法/物品/材料名**：真人、道祖、至尊、大帝作为**等级**出现时；
   法宝、丹药、矿石、功法名
   例：万象真人（境界）、金丹（境界）、金实物、残灯、命灯
4. **被切断的词语碎片**：明显是某个更长的词被截断
   例：万象真（←万象真人）、万魔之（←万魔之主）、夏王（←夏王朝）
5. **普通名词/方位词/副词**：周围、范围、高空中、随即、任何一、石头、文字、任务、传音

## 判断方法

对每个候选，先在上下文里找到它出现的位置，判断它指的是**一个人**，还是
**一个组织/地方/境界/物品/普通词**。
拿不准时用**中间档**（0.5 左右），不要因为「看起来像个名字」就判是角色。
注意：本字段是三档判断，不是连续打分 —— 确定是人给 0.8+，大概是人给 0.5，
不是人给 0.05 以下。不要把「大概是人」压到 0.1 这种低值，那会让调用方误删真实配角。
特别注意：一个词出现很多次不代表它是角色——势力名、界域名在长篇里出现得更频繁。

## 输出要求

1. 只输出一个 JSON 数组，不要输出任何解释、Markdown 代码块或前后缀
2. 每个候选词都要给出判断，不要遗漏
3. 判断必须基于给定的文本上下文，不要引入外部知识
4. 输出必须是合法 JSON

JSON 结构（每项）：
- name: 候选名称（字符串，原样返回）
- isCharacter: 0-1 置信度（1=确定是个人角色，0=确定不是，保留 2 位小数）
- reason: 不超过 20 字的理由，说明它「是什么」（如「姓名」「势力名」「境界」「方位词」）`,
        userPrompt: `文本上下文：
${textSample}

候选列表：
${candidatesList}

请以 JSON 数组格式返回结果：`,
    };
}

/**
 * 题材语料参照注入段（2027-01-02 审计 P2 补齐：挖掘/称号/复合词/实体类型/技法/世界观 6 条通道）。
 *
 * @param genreReference - 当前题材的语料参照（`buildGenreCorpusReference` 产物）；空则返回空串
 * @param usage - 该通道的使用说明（会拼进提示）
 * @returns 可直接拼进 systemPrompt 的段落；无参照时返回空串
 */
function buildGenreReferenceHint(genreReference: string | undefined, usage: string): string {
    if (!genreReference || !genreReference.trim()) return '';
    return `\n\n## 题材语料参照（AR77 缺陷 362 补齐）\n\n${genreReference.trim()}\n\n上面「题材语料」里的种族/境界/势力/器物/功法名词是题材设定术语，不是人物名——${usage}。`;
}

/**
 * 构建称号/别名抽取 Prompt
 *
 * 设计思路：
 * - 让 LLM 分析文本中同一角色的不同称呼、称号、身份、别名
 * - 特别关注称号类（如"愚者"、"死神"等与本名无字符重叠的）
 * - 返回 merge 建议格式，sourceName=称号/别名，targetName=主名称
 * - 只生成建议，不直接合并，由上层 pipeline 决定是否采纳
 * - 批处理模式：每批处理 5-10 个角色的上下文
 * @param candidates - 候选
 * @param textSample - 文本样本
 * @param genreReference - 可选：当前题材的语料参照（AR77 缺陷 362）
 * @returns LLMPromptPair 实例
 */
export function buildTitleAliasPrompt(
    candidates: string[],
    textSample: string,
    genreReference?: string,
): LLMPromptPair {
    const candidatesList = candidates.map((name, i) => `${i + 1}. ${name}`).join('\n');
    const genreHint = buildGenreReferenceHint(genreReference, '判断称号/别名时不要把题材设定术语当作角色');

    return {
        systemPrompt: `你是一个中文小说角色分析专家。请分析文本中同一角色的不同称呼、称号、身份、别名。${genreHint}

严格要求：
1. 只输出一个 JSON 数组，不要输出任何解释性文字、Markdown 代码块或前后缀
2. 只返回你有较高把握的对应关系，不要编造
3. sourceName 必须是称号/别名（出现在文本中但不在已知角色列表中的称呼）
4. targetName 必须是已知角色列表中的名称
5. 判断必须基于给定的文本上下文，不要引入外部知识
6. 输出必须是合法的 JSON 数组

输出 JSON 结构（每项包含）：
- sourceName: 称号/别名（字符串）
- targetName: 主名称（已知角色列表中的名称，字符串）
- reason: 判断理由（不超过 30 字，字符串）
- confidence: 0-1 的置信度（保留2位小数）`,
        userPrompt: `文本上下文：
${textSample}

已知角色列表：
${candidatesList}

请找出同一角色的不同称呼、称号、身份、别名，以 JSON 数组格式返回：`,
    };
}

/**
 * buildRelationTypePrompt — 判定角色对之间的关系类型（AR77 缺陷 171）
 *
 * ## 为什么必须用 LLM
 *
 * 规则版判据（词必须与两个名字紧邻）在真实书稿上把「父亲」从 12 条降到 2 条，
 * 但代价是**并列句识别不出**：
 * ```
 * 纪宁的父亲是纪一川，母亲是尉迟雪。
 * ```
 * 「母亲」与「纪宁」隔着逗号，被边界挡掉 → 纪宁-尉迟雪 判 null。
 *
 * 更根本的是：中文的关系表达方式无穷多（「乃其生父」「正是家母」「他老子」
 * 「师徒名分」「结拜兄弟」），任何规则表都补不全。这属于**语义理解**，
 * 是该交给 LLM 的活儿。
 *
 * ## 分工
 *
 * - **规则**负责「筛出值得判定的角色对」（共现频率 + 已有规则命中），避免 O(n²) 全量送检；
 * - **LLM** 负责「这一对到底是什么关系」。
 *
 * ## 输入设计
 *
 * 每对角色给 **2 段共现上下文**（不是全文），既省 token 又足够判断。
 *
 * @param pairs - 待判定的角色对（含名称与共现上下文片段）
 * @param genreReference - 可选：当前题材的语料参照（AR77 缺陷 362）
 * @returns LLM prompt
 */
export function buildRelationTypePrompt(
    pairs: Array<{ a: string; b: string; contexts: string[] }>,
    genreReference?: string,
): LLMPromptPair {
    const genreHint = genreReference && genreReference.trim()
        ? `

## 题材语料参照（AR77 缺陷 362）

${genreReference.trim()}

上面「题材语料」里的种族/境界/势力/器物/功法名词是题材设定术语（如「巨龙」「精灵」「紫府」「序列」），不是人物名——判断角色关系时不要把它们当作具体角色。`
        : '';
    const pairsList = pairs
        .map((p, i) => {
            // AR77 缺陷 325：采样器给 3 句（关系词句优先），旧实现只渲染前 2 句，
            // 第 3 句（通常是均匀补充的非关系词句）被丢掉。
            const ctx = (p.contexts || [])
                .slice(0, 3)
                .map(c => `      「${String(c).replace(/\s+/g, ' ').slice(0, 120)}」`)
                .join('\n');
            return `${i + 1}. ${p.a} ↔ ${p.b}\n${ctx || '      （无上下文）'}`;
        })
        .join('\n\n');

    return {
        systemPrompt: `你是一个中文小说人物关系分析专家。给定若干对角色名和它们共现的原文片段，判断每对之间是什么关系。${genreHint}

## 关系类型（只能从这些里选）

- 父亲 / 母亲 / 师父 / 徒弟 / 师兄 / 朋友 / 敌人 / 恋人 / 亲人
- 互动（有交集但看不出明确关系）

## 判断要点

1. **称谓归属**：注意「你父亲」「我师父」这类代词指向说话人，不是指向句子里的另一人。
   例：「这是你白叔，是你父亲的生死兄弟」→ 白叔与「你」不是父子关系，是「父亲」的兄弟。
   **第三人归属（AR77 缺陷 330）**：「A 的兄弟是 C」「A 的妻子是 C」里，关系词连接的是
   A 与 C，不是句子里的另一个名字 B。例：「纪宁顿时想到夏皇的生死兄弟——应龙道祖」
   说的是夏皇↔应龙道祖是兄弟，不是纪宁↔夏皇是兄弟；「纪宁一家人和菩提」里「家人」
   是纪宁的家人，与菩提无关——这类句子对 A↔B 只能算「互动」。
2. **并列句要拆开**：「A 的父亲是 B，母亲是 C」→ A-B 是父子，A-C 是母子，**B-C 之间没有关系**。
3. **方向**：关系词描述的是「谁对谁」，用 a、b 表示时方向不敏感（父子这对返回「父亲」即可）。
4. **不要过度推断**：仅凭共现、没有称谓证据 → 判「互动」。
5. 拿不准就给低置信度（<=0.3）。

## 输出要求

只输出 JSON 数组，不要任何解释或代码块。每项：
- index: 序号（从 1 开始，对应输入顺序）
- relation: 关系类型（上面列表之一）
- confidence: 0-1 置信度
- reason: 不超过 20 字的依据（如「父亲是B」「结拜兄弟」「仅共现」）

待判定的角色对：

${pairsList}

请输出 JSON 数组：`,
        userPrompt: '请按要求输出 JSON 数组。',
    };
}

/**
 * buildForeshadowTypePrompt — 判定伏笔候选的实体类型（AR77 缺陷 172）
 *
 * ## 为什么必须用 LLM
 *
 * 旧实现是 7 层关键词/后缀匹配（`ITEM_SUFFIXES` 剑/刀/丹…、`SKILL_SUFFIXES`
 * 经/法/诀…、`SETTING_KEYWORDS` 秘境/禁地…、`EVENT_KEYWORDS` 预言/诅咒…）。
 * 实测后果（《莽荒纪》）：
 * ```
 * 「这令」「就已经」「持着北冥剑」「一剑」「纪宁连」  → 都被硬塞进某个类型
 * `一百黑白丹`（数量词+物品）  → 判 item
 * `万象真`（「万象真人」被切断） → 判 character
 * ```
 * 后缀表同时**漏判**（换题材就失效：西幻的「魔杖」「卷轴」不在表里）与
 * **误判**（切片撞上后缀）。
 *
 * 类型归属是语义判断，规则表补不全。
 *
 * ## 分工
 *
 * 调用方负责筛出「高频候选」（避免把上千个低频词全送 LLM）；
 * LLM 只回答「这个实体是什么类型」。
 *
 * @param items - 待判定实体（名称 + 2 段上下文）
 * @param genreReference - 可选：当前题材的语料参照（AR77 缺陷 362）
 * @returns LLM prompt
 */
export function buildForeshadowTypePrompt(
    items: Array<{ name: string; contexts: string[] }>,
    genreReference?: string,
): LLMPromptPair {
    const genreHint = buildGenreReferenceHint(genreReference, '分类时结合题材语料参照（如题材术语归 setting，不要判成角色）');
    const list = items
        .map((item, i) => {
            const ctx = (item.contexts || [])
                .slice(0, 2)
                .map(c => `      「${String(c).replace(/\s+/g, ' ').slice(0, 100)}」`)
                .join('\n');
            return `${i + 1}. ${item.name}\n${ctx || '      （无上下文）'}`;
        })
        .join('\n\n');

    return {
        systemPrompt: `你是一个中文小说实体分类专家。给定若干候选词和它们在原文中的出现片段，判断每个候选属于哪一类。

## 类型（只能从中选一个）

- character：**具体的个人**（姓名、姓名+称谓、外号）
- item：具体物品/法宝/丹药/材料
- skill：功法/武技/术法/神通
- setting：地点/势力/组织/境界体系/世界规则
- event：事件/预言/劫难/约定
- other：以上都不是（普通名词、动词短语、被切断的词碎片、方位词、数量词短语）

## 关键判据

1. **被切断的词碎片一律判 other**。例：「万象真」是「万象真人」被截断；
   「持着北冥剑」是「持着」+「北冥剑」粘在一起；「这令」是「这」+「令」。
   判断方法：看它读起来是不是一个完整的中文词。
2. **数量词/量词短语判 other**。例：「一百黑白丹」「两柄飞剑」「一套传承宝」。
3. **普通名词、方位词、副词判 other**。例：「周围」「高空中」「就已经」「随即」。
4. 一个词出现很多次不代表它是重要实体——要先判断它**是不是一个完整的名词**。
5. 拿不准就给低置信度（<=0.3）。

## 输出要求

只输出 JSON 数组，不要解释或代码块。每项：
- index: 序号（从 1 开始）
- type: 类型（上面六个之一）
- confidence: 0-1
- reason: 不超过 20 字（如「姓名」「法宝」「碎片」「方位词」）

待判定候选：

${list}${genreHint}

请输出 JSON 数组：`,
        userPrompt: '请按要求输出 JSON 数组。',
    };
}

/**
 * buildEntityMiningPrompt — 从高频词串里挑出实体名（AR77 缺陷 176）
 *
 * ## 为什么需要它
 *
 * `extractNounsFromParagraph` 用**后缀正则**（剑/刀/丹/经/法/图/符…）抽候选，
 * 换题材就失效：
 * - 西幻的「魔杖」「卷轴」「圣杯」→ 不在后缀表 → **根本抽不到**
 * - 科幻的「机甲」「星舰」「跃迁引擎」→ 同上
 * - 悬疑的「线索」「档案」「录音带」→ 同上
 *
 * 这不是「提取得不干净」（脏候选可由 `classifyEntityTypesWithLLM` 剔除），
 * 是**「提取得不到」** —— LLM 也无从判定不存在的候选。
 *
 * ## 方案：从「高频中文串」反向捞
 *
 * 不依赖任何题材词表：统计全文 **2–4 字中文串**的出现频次，取 Top N，
 * 让 LLM 判断其中哪些是实体名。这样：
 * - 任何题材的真实体（只要在文中反复出现）都会进候选池；
 * - 成本固定（批量调用，与书稿规模无关），不是逐段跑；
 * - 泛词/动作短语由 LLM 判 `other` 剔除。
 *
 * ## 与后缀正则的关系
 *
 * **互补**：后缀正则覆盖「高频但出现次数不够进 Top」的长尾实体；
 * 高频串覆盖「不在后缀表」的题材外实体。两边合并后统一送类型判定。
 *
 * @param candidates - 高频词串（已按频次降序）
 * @param sampleText - 原文片段（提供语境，帮助判断）
 * @param genreReference - 可选：当前题材的语料参照（AR77 缺陷 362）
 * @returns LLM prompt
 */
export function buildEntityMiningPrompt(
    candidates: string[],
    sampleText: string,
    genreReference?: string,
): LLMPromptPair {
    const genreHint = buildGenreReferenceHint(genreReference, '挑实体时结合题材语料参照（题材术语可能是 setting/skill，不要误判成人物）');
    const list = candidates.map((w, i) => `${i + 1}. ${w}`).join('\n');

    return {
        systemPrompt: `你是一个中文小说实体识别专家。给定一份「高频词串」清单和小说片段，从中挑出**真正的实体名**。

## 什么算实体名

- **人物**：姓名、姓名+称谓、外号（纪宁、崔府君、孟婆）
- **物品**：法宝、武器、丹药、材料（女娲图、滴水经、魔杖、星舰）
- **功法**：武技、术法、神通、境界名（风翼遁法、万象真人）
- **地点/势力**：地名、宗门、组织、界域（白学宫、龙域界、魔导学院）
- **事件**：有名字的大事件、预言、劫难

## 什么不算（必须排除）

1. **动作短语**：「纪宁点头」「纪宁看着」「一川皱眉」——把名字和动作粘在一起了
2. **泛词/普通名词**：「才能」「能力」「模样」「出场」「时候」
3. **副词/连词/介词短语**：「一旦突破」「说不定什」「么时候就」
4. **被切断的碎片**：「万象真」（←万象真人）、「世记忆」（←前世记忆）
5. **报告用语**：「首次出场」「最后出场」「掌握能力」（这些是分析报告自己的词，不是小说实体）
6. **称谓泛称**：「父亲」「母亲」「主人」「师父」——除非它带姓氏构成具名（如「崔府君」）
7. **滑动窗口产物**（最常见，务必排除）：候选清单是用「每 2/3/4 字切一刀」的
   方式机械切出来的，所以大量候选是**跨词边界的拼接**：
   - 以虚词开头/结尾：「着一」、「到了」、「头的」、「的银」、「在风」、「一枚」、「那个」
   - 名字 + 动词粘连：「艾琳握紧法」、「纪宁来接」
   - 动词 + 名词粘连：「取出一张卷」、「藏着一卷」、「看那柄剑」
   **判据**：把这个候选拆回原文，若它在句中**横跨两个语法成分**
   （主语+动词 / 动词+宾语 / 虚词+名词），就不是实体。

## 判断方法

问自己：**它能不能作为「那一个人 / 那一件东西 / 那一个地方」被指代？**
- 「纪宁」能 → 人物
- 「纪宁点头」不能（这是动作）→ 排除
- 「女娲图」能（那是一幅具体的图）→ 物品

## 输出要求

只输出 JSON 数组，不要解释或代码块。每项：
- name: 词串（原样返回）
- kind: 类型（character / item / skill / setting / event / other）
- confidence: 0-1

**只输出判为实体的项**（kind != other 且 confidence >= 0.5），不要输出被排除的。

小说片段（选段，供语境参考）：
${sampleText.slice(0, 2000)}

待筛选的高频词串（共 ${candidates.length} 个）：
${list}${genreHint}

请输出 JSON 数组：`,
        userPrompt: '请按要求输出 JSON 数组（只含判为实体的项）。',
    };
}

/**
 * buildTechniqueVerifyPrompt — 复核技法识别结果（AR77 缺陷 178）
 *
 * ## 真实现象
 *
 * 三个不同题材的语料（西幻/科幻/悬疑）跑技法维度，**Top 1 全是「系统流」**：
 * - 科幻：「系统」50 次 → 但那是「计算机系统」
 * - 悬疑：「系统」25 次 → 但那是「公安系统」
 *
 * `system_flow` 的关键词表是 `['系统','叮','【','】','任务','奖励','宿主','面板']`，
 * 但实测**只有「系统」命中**（其余全 0）。**同词不同义**，关键词共现无法区分。
 *
 * 同类问题广泛存在：`笑`（搞笑 vs 冷笑）、`抱`（拥抱 vs 抱有希望）、
 * `战斗`（战斗场景 vs 比喻）—— 单字/通用词撞上特定流派的标签。
 *
 * ## 方案
 *
 * 规则产出候选（关键词命中 + 置信度），LLM **只做复核**：
 * 给定候选技法 + 原文片段，判断「这些技法在这本书里是否真的存在」。
 *
 * 这比让 LLM 自由发挥便宜得多（候选通常 5–15 个），也保留了规则的高召回。
 *
 * @param candidates - 规则产出的技法候选（名称 + 命中次数 + 置信度）
 * @param sampleText - 原文片段
 * @param genreReference - 可选：当前题材的语料参照（AR77 缺陷 362）
 * @returns LLM prompt
 */
export function buildTechniqueVerifyPrompt(
    candidates: Array<{ name: string; count: number; confidence: number }>,
    sampleText: string,
    genreReference?: string,
): LLMPromptPair {
    const genreHint = buildGenreReferenceHint(genreReference, '判断技法是否存在时结合题材语料参照（题材术语不等于该技法存在）');
    const list = candidates
        .map((c, i) => `${i + 1}. ${c.name}（关键词命中 ${c.count} 次，当前置信度 ${Math.round(c.confidence * 100)}%）`)
        .join('\n');

    return {
        systemPrompt: `你是一个中文网文技法分析专家。给定一份「规则产出的技法候选」和小说片段，判断每个候选技法**是否真的存在**在这段文字里。

## 核心判据：区分「同词不同义」

规则是靠**关键词共现**命中的，所以最常见的误判是**同一个词在本书里是另一个意思**：

| 技法 | 关键词 | 误判场景 |
|---|---|---|
| 系统流 | 系统 | 科幻的「计算机系统」、悬疑的「公安系统」 |
| 搞笑 | 笑 | 「冷笑」「苦笑」不是搞笑 |
| 甜宠 | 抱 | 「抱有希望」不是拥抱 |
| 热血 | 战斗 | 「内心战斗」是比喻 |
| 扮猪吃虎 | 低调 | 「性格低调」不一定是扮猪吃虎 |

**判断要求**：只看关键词出现不够，要看**这些词在句中的实际用法**。

## 什么算「真的存在」

必须能在片段里找到**符合该技法定义的典型场景**，而不只是关键词碰巧出现：
- 「系统流」：必须有系统面板/宿主/任务奖励等**金手指机制**的描写
- 「打脸」：必须有对方轻视后被打脸的反转场面
- 「废柴逆袭」：必须先有明确的「废柴」设定再逆袭

## 输出要求

只输出 JSON 数组，不要解释或代码块。每项：
- index: 序号（从 1 开始）
- exists: 0-1（1=确定存在，0=确定不存在，保留 2 位小数）
- reason: 不超过 20 字（说明判断依据，如「计算机系统非金手指」「有明确打脸场面」）

小说片段：
${sampleText.slice(0, 3000)}

候选技法：
${list}${genreHint}

请输出 JSON 数组：`,
        userPrompt: '请按要求输出 JSON 数组。',
    };
}


/**
 * buildWorldbuildingMinePrompt — 从高频词串里挖世界观设定（AR77 缺陷 179）
 *
 * 与 `buildEntityMiningPrompt` 的分工：
 * - 后者挖**叙事实体**（人物/物品/功法/地点/事件），供伏笔维度使用；
 * - 本方法只挖**世界规则类设定**（力量体系、种族、地理、政治、经济、文化、宗教、历史、科技、组织）。
 *
 * 为什么需要：`extractWorldbuilding` 的候选全部来自固定关键词表，
 * 换题材（西幻的魔杖/星舰、科幻的机甲）就抽不到——和缺陷 176 同一类病。
 *
 * @param candidates - 高频词串（频次降序）
 * @param sampleText - 原文片段（提供语境）
 * @param genreReference - 可选：当前题材的语料参照（AR77 缺陷 362）
 * @returns LLM prompt
 */
export function buildWorldbuildingMinePrompt(
    candidates: string[],
    sampleText: string,
    genreReference?: string,
): LLMPromptPair {
    const genreHint = buildGenreReferenceHint(genreReference, '挑世界观设定时参考题材语料中的同类术语');
    const list = candidates.map((w, i) => `${i + 1}. ${w}`).join('\n');

    return {
        systemPrompt: `你是一个中文小说世界观设定分析专家。给定一份「高频词串」清单和小说片段，从中挑出**真正的世界观设定名词**。

## 什么算世界观设定

是这个世界**独有的、构成世界规则的一部分**的名词：

- **力量体系**：修炼境界、功法等级、魔法流派、异能分类（炼气期、元婴期、魔法学徒、灵根）
- **种族/物种**：非现实种族或具名物种（人族、精灵、兽人、龙族、血族）
- **地理**：具名地域、地貌类型成为设定时（白学宫、龙域界、莽荒、禁区）
- **政治**：国家、王朝、势力、官职体系（夏王朝、万象宗、执灯司、府主）
- **经济**：货币、资源、贸易体系（灵石、金币、贡献点）
- **文化**：习俗、节日、礼仪、语言（祭祖、成人礼、问心试）
- **宗教**：神明、信仰、教派、祭祀（天道、神殿、祭司）
- **历史**：纪元、时代、大事件作为背景设定（太古、上古、洪荒、纪元）
- **科技**：超出或异于现实的器物体系（机关术、傀儡、符文、机甲、星舰）
- **组织**：门派、教派、帮会、军团、学院（魔导学院、执灯司）

## 什么不算（必须排除）

1. **普通名词/日常事物**：「桌子」「天空」「时候」「东西」「事情」
2. **动作短语**：「修炼了」「突破到」「看着那」
3. **副词/连词/介词短语**：「一旦」「说不定」「所以」「然后」
4. **被切断的碎片**：「万象真」（←万象真人）、「世记忆」（←前世记忆）
5. **报告用语**：「首次出场」「能力提升」「掌握能力」
6. **纯泛称**：「父亲」「师父」「主人」——除非带专名构成具名（如「崔府君」）
7. **人物姓名**：人物属人设维度，不属世界观设定（除非是神祇/称号级存在）
8. **滑动窗口产物**（最常见）：候选按「每 2/3/4 字切一刀」机械切出，
   大量是跨词边界拼接：以虚词开头/结尾（「着一」「到了」「在风」）、
   名字+动词粘连（「纪宁点头」）、动词+名词粘连（「取出一张卷」）。
   **判据**：把它拆回原文，若横跨两个语法成分，就不是设定名。

## 判断方法

问自己：**它是不是「这个世界的一条规则/一个专有名词」？**
- 「炼气期」是（力量体系的一级）→ 保留
- 「修炼了」不是（这是动作）→ 排除
- 「白学宫」是（具名势力）→ 保留

## 输出要求

只输出 JSON 数组，不要解释或代码块。每项：
- name: 词串（原样返回）
- category: 类别（geography / history / politics / economy / culture / religion / magic_system / race / technology / organization / other）
- confidence: 0-1

**只输出判为设定的项**（category != other 且 confidence >= 0.5），不要输出被排除的。

小说片段（选段，供语境参考）：
${sampleText.slice(0, 2000)}

待筛选的高频词串（共 ${candidates.length} 个）：
${list}${genreHint}

请输出 JSON 数组：`,
        userPrompt: '请按要求输出 JSON 数组。',
    };
}

/**
 * buildWorldbuildingClassifyPrompt — 复核并归类世界观设定候选（AR77 缺陷 179）
 *
 * 与 `buildWorldbuildingMinePrompt` 的分工：
 * - 挖掘：从高频串里**发现**设定（换题材能力）
 * - 本方法：对**每个候选**判断「是不是设定」+「属于哪个类别」，两类病都治：
 *   1. 关键词表把动词/泛词当设定（莽荒纪实测：「覆灭」「历史」「纪元」被判历史类）
 *   2. 关键词表把设定归错类（同一词在不同题材归不同类）
 *
 * 只做复核，不让 LLM 自由发挥——候选来自规则召回，保留高召回、由 LLM 定去留。
 *
 * @param items - 候选（名称 + 上下文章节片段）
 * @param genreReference - 可选：当前题材的语料参照（AR77 缺陷 355；来自 `buildGenreCorpusReference`）
 * @returns LLM prompt
 */
export function buildWorldbuildingClassifyPrompt(
    items: Array<{ name: string; contexts: string[] }>,
    genreReference?: string,
): LLMPromptPair {
    const list = items
        .map((item, i) => {
            const ctx = (item.contexts || [])
                .slice(0, 2)
                .map(c => `    · ${c.slice(0, 80)}`)
                .join('\n');
            return `${i + 1}. ${item.name}${ctx ? '\n' + ctx : ''}`;
        })
        .join('\n');
    const genreHint = genreReference && genreReference.trim()
        ? `\n\n## 题材语料参照（AR77 缺陷 355）\n\n${genreReference.trim()}\n\n判断候选是否属于该题材的种族/境界/势力/器物/功法名词时，参考上面的题材语料；语料里的名词（如「巨龙」「精灵」「紫府」「万象」「序列」「魔药」）应判为对应类别而不是 other。`
        : '';

    return {
        systemPrompt: `你是一个中文小说世界观设定分析专家。给定一批**规则召回**的候选词（可能含大量噪声）和它们在原文中的上下文，逐个判断：**它是不是这个世界观的一条设定？属于哪个类别？**${genreHint}

## 两类必须剔除的噪声

### 1. 根本不是设定（判 other）
- **动词/动作**：「覆灭」「崛起」「突破」「陨落」——这是事件过程，不是设定
- **泛义词**：「历史」「纪元」「那时」「部分」——太泛，不指向具体设定
- **普通名词**：「草原」「河流」「天空」——除非它在本书里是**具名专有地点**
- **人物姓名**：属人设维度
- **报告用语**：「出场」「提及次数」

### 2. 是设定但归错类
类别的判据是「它在本书里**起什么作用**」，不是「这个词本身属于哪个语义场」：
- 「观」在修仙文里若是道观名 → geography/organization；若只是动词「观看」→ other
- 「系统」在科幻是 technology；在系统流小说是 magic_system（金手指）
- 「灵石」在修仙是 economy（货币）；在其他语境可能是 magic_system（能量）

## 十个类别

| 类别 | 含义 | 例子 |
|---|---|---|
| geography | 具名地域、地貌成为设定 | 白学宫、龙域界、莽荒 |
| history | 纪元、时代、历史大事件作为背景 | 太古、上古、洪荒 |
| politics | 国家、王朝、势力、官职体系 | 夏王朝、执灯司、府主 |
| economy | 货币、资源、贸易 | 灵石、贡献点、金币 |
| culture | 习俗、节日、礼仪 | 祭祖、成人礼、问心试 |
| religion | 神明、信仰、教派 | 天道、神殿、祭司 |
| magic_system | 力量体系、境界、功法等级 | 炼气期、元婴期、灵根 |
| race | 种族、物种 | 人族、精灵、龙族 |
| technology | 器物科技体系 | 机关术、傀儡、符文、机甲 |
| organization | 门派、教团、军团、学院 | 魔导学院、万象宗 |

## 输出要求

只输出 JSON 数组，不要解释或代码块。每项：
- index: 序号（从 1 开始）
- category: 上述十类之一，或 other（不是设定）
- confidence: 0-1（0.7 以上=确定，0.4-0.7=倾向，0.4 以下=吃不准）
- reason: 不超过 20 字

**每个候选都必须有一项输出**（包括判 other 的）。

候选设定（共 ${items.length} 个，含原文上下文）：
${list}

请输出 JSON 数组：`,
        userPrompt: '请按要求输出 JSON 数组。',
    };
}

/**
 * buildCommercialReviewPrompt — 复核商业价值的关键子分（AR77 缺陷 190）
 *
 * ## 为什么需要
 *
 * `CommercialDeconstructor` 的 10 个子分**全部由关键词命中数算出**，
 * 没有任何 LLM 复核，而 `overallScore` 里前三章占 60%。
 *
 * 实测《莽荒纪》前 30 万字：
 *
 * ```
 * subScores: openingConflict 53.46 / infoDensity 100 / protagonistGoal 33.23
 *            goldenFinger 41.15 / chapterHooks 54.16 / characterImmersion 48.45
 *            worldviewAttraction 57.79 / dialogueQuality 25.16
 *            suspenseIntensity 45.41 / emotionalImpact 19.69
 * ```
 *
 * 这些数字用户看到的是「你的开篇冲突 53 分」「情感冲击 20 分」，
 * 但它们只是「冲突词命中 45 次 × 权重」的产物。
 *
 * ## 分工
 *
 * 不让 LLM 重算分数（那会失去可解释性），只让它做**判定**：
 * 「这一项到底有没有？」「理由是什么？」
 * 再由代码把判定映射回分数，规则分与 LLM 判定取加权。
 *
 * @param items - 待复核的子分项（名称 + 规则分 + 命中证据）
 * @param chapterText - 前三章原文（供 LLM 判断真实内容）
 * @returns LLM prompt
 */
export function buildCommercialReviewPrompt(
    items: Array<{ key: string; label: string; ruleScore: number; evidence: string[] }>,
    chapterText: string,
): LLMPromptPair {
    const list = items
        .map(item => {
            const ev = (item.evidence || []).slice(0, 5).map(e => `    · ${e.slice(0, 60)}`).join('\n');
            // AR77 缺陷 193：列表里必须带**英文 key**，否则模型只看到中文标签
            // 就会把 label 当 key 返回，调用方按 key 匹配时全部丢弃
            //（实测 qwen2.5:7b 返回 [{"key":"开篇冲突",...}]，10 项全被过滤）。
            return `- key="${item.key}" ${item.label}（规则分 ${item.ruleScore.toFixed(0)}）${ev ? '\n' + ev : ''}`;
        })
        .join('\n');

    return {
        systemPrompt: `你是一个中文网文商业价值评估专家。给定一部小说的**前三章原文**和一份**规则算出的子分表**，逐项判断：**这个评分是否合理？**

## 你的任务不是重算分数

规则是用关键词命中数算分的，它的典型错误是**同词不同义**：
- 「冲突」在「他内心的冲突」里不是开篇冲突
- 「系统」在科幻里是计算机系统，不是金手指
- 「任务」在悬疑里是办案任务，不是系统任务
- 「希望」在「他希望他死」里不是正向情绪

请判断**原文里是否真的有该要素的典型场面**，而不是关键词碰巧出现。

## 十个子分项与判据

| 子分 | 判据（必须有典型场面） |
|---|---|
| 开篇冲突 | 前 1 章有明确的对立/威胁/危机，读者能感到紧张 |
| 信息密度 | 世界设定信息量适中（不堆砌、不空洞） |
| 主角目标 | 主角有明确的、可执行的目标，且能看出动机 |
| 金手指 | 有超常能力/系统/血脉/传承等机制，且已显露 |
| 章节钩子 | 每章结尾有明确的悬念或转折驱使读者读下一章 |
| 人物代入感 | 主角的心理/处境能让读者共情（不是只有动作描写） |
| 世界观吸引力 | 世界设定有独特性/新鲜感（不是通用修仙模板） |
| 对话质量 | 对话有信息量、有性格区分，不是纯寒暄或说明 |
| 悬念强度 | 有明确的未解之谜/威胁，读者想知道答案 |
| 情感冲击 | 有能引发情绪反应的情节（悲/怒/爽/暖），不是平铺直叙 |

## 输出要求

只输出 JSON 数组，不要解释或代码块。每项：
- key: 子分项 key（原样返回）
- verdict: "strong" | "reasonable" | "weak" | "absent"
  - strong: 原文确实有典型场面，规则分可能偏低
  - reasonable: 规则分大致合理
  - weak: 有但不够典型，规则分偏高
  - absent: 原文里根本没有该要素（关键词是误命中）
- reason: 不超过 25 字，说明判断依据（要引用原文细节，不要空泛）
- confidence: 0-1

前三章原文（节选）：
${chapterText.slice(0, 6000)}

待复核的子分表（共 ${items.length} 项）：
${list}

请输出 JSON 数组：`,
        userPrompt: '请按要求输出 JSON 数组。',
    };
}

/**
 * buildRhythmReviewPrompt — 复核节奏维度的钩子与爽点类型（AR77 缺陷 192）
 *
 * ## 问题：调了 LLM 但没人读
 *
 * `buildRhythmPrompt` 原本只输出：
 *
 * ```json
 * {"events": [{"description": "...", "type": "冲突"}], "pacing": "紧凑"}
 * ```
 *
 * 这两个字段在 `RhythmAnalysisResult` 里**不存在**，全仓也**没有消费方**。
 * 也就是说节奏维度调了 LLM、付了 token 钱、然后把结论扔了 ——
 * 所有「判断用」名单（钩子类型 / 爽点类型 / 张力类型 / NRC 主导情绪）
 * 一个都没被复核（违反 R-T8「LLM 输出必须有消费方」）。
 *
 * ## 本 prompt 的目标
 *
 * 对**规则已识别出的钩子与爽点**做类型复核，输出字段与
 * `HookAnalysisResult.hooks[].type` / `coolPoints[].type` 对齐，
 * 让结论能直接写回原结构。
 *
 * 典型误判（同词不同义）：
 * - 「系统」在科幻是计算机系统，被规则判成「金手指悬念」
 * - 「笑」在冷笑/苦笑里不是「爽点·搞笑」
 * - 「战斗」在「内心的战斗」里不是「爽点·热血」
 * - 「然而」只是转折连词，不一定是「钩子·转折悬念」
 *
 * @param hooks - 规则识别的章节钩子
 * @param coolPoints - 规则识别的爽点
 * @param sampleText - 原文片段（提供语境）
 * @returns LLM prompt
 */
export function buildRhythmReviewPrompt(
    hooks: Array<{ chapterIndex: number; type: string; excerpt: string }>,
    coolPoints: Array<{ position: number; type: string; excerpt: string }>,
    sampleText: string,
): LLMPromptPair {
    const hookList = hooks
        .map((h, i) => `${i + 1}. [第${h.chapterIndex + 1}章] 规则判「${h.type}」｜${(h.excerpt || '').slice(0, 60)}`)
        .join('\n');
    const coolList = coolPoints
        .map((c, i) => `${i + 1}. [${(c.position * 100).toFixed(1)}%] 规则判「${c.type}」｜${(c.excerpt || '').slice(0, 60)}`)
        .join('\n');

    return {
        systemPrompt: `你是一个中文网文节奏分析专家。给定**规则识别的章节钩子与爽点**和原文片段，逐项复核它们的**类型是否判对了**。

## 核心判据：区分「同词不同义」

规则靠关键词共现判定，最常见的错误是**同一个词在本书里是另一个意思**：

| 规则判的类型 | 关键词 | 误判场景 |
|---|---|---|
| 金手指悬念 | 系统 | 科幻的「计算机系统」、悬疑的「公安系统」 |
| 爽点·搞笑 | 笑 | 「冷笑」「苦笑」不是搞笑 |
| 爽点·热血 | 战斗 | 「内心的战斗」是比喻 |
| 钩子·转折悬念 | 然而/但是 | 只是普通转折，没有留下悬念 |
| 爽点·打脸 | 打脸 | 「打脸充胖子」不是逆袭打脸 |
| 爽点·升级 | 突破 | 「突破防线」不是修为突破 |

另外，**只是出现关键词但没有该类型应有的场面**也应判为 weak/absent。

## 判定档位

- **confirmed**：原文确实有该类型的典型场面，类型判对了
- **reclassified**：有爽点/钩子，但**类型判错了**（请在 newType 给出正确类型）
- **absent**：原文根本没有这个钩子/爽点（关键词是误命中，应当剔除）

## 可选类型（reclassified 时用）

钩子类型：\`suspense\`（悬念）\`foreshadow\`（伏笔）\`conflict\`（冲突）\`emotion\`（情绪）\`twist\`（转折）
爽点类型：\`打脸\` \`升级\` \`装逼\` \`热血\` \`搞笑\` \`甜宠\` \`揭秘\`

## 输出要求

只输出 JSON 数组，不要解释或代码块。每项：
- kind: "hook" | "coolPoint"
- index: 序号（从 1 开始，对应下面清单）
- verdict: "confirmed" | "reclassified" | "absent"
- newType: verdict 为 reclassified 时的正确类型（其余留空字符串）
- reason: 不超过 20 字
- confidence: 0-1

原文片段（节选）：
${sampleText.slice(0, 3000)}

待复核的章节钩子（共 ${hooks.length} 项）：
${hookList || '（无）'}

待复核的爽点（共 ${coolPoints.length} 项）：
${coolList || '（无）'}

请输出 JSON 数组：`,
        userPrompt: '请按要求输出 JSON 数组。',
    };
}

/**
 * buildQualityDimensionReviewPrompt — 复核章节质量四维度（AR77 缺陷 194）
 *
 * ## 为什么需要
 *
 * `WritingQualityEngine` 是**唯一会把结论落盘成 `quality_passed`** 的名单链：
 *
 * ```
 * evaluate() → 6 维名单打分 → overallScore
 *   → mapV1Dimension() 把 priority:'high' 的建议转成 issues
 *   → mode-unit-quality.ts 用 overallScore >= 65/70 且每维 >= 50/55 算 passed
 *   → 写 quality_passed 到 frontmatter
 * ```
 *
 * 而四个维度的分全部来自关键词命中：
 * - **plot**（权重 0.20）：`SUSPENSE_PATTERNS` / `COOL_MOMENT_PATTERNS` /
 *   `conflictPatterns`（但是|然而|可是）/ `causalityPatterns`（因为|所以|就）
 * - **structure**（0.15）：`OPENING_HOOK_PATTERNS`（含「系统」）/ `ENDING_HOOK_PATTERNS`
 * - **atmosphere**（0.10）：`EMOTION_WORDS_POSITIVE/NEGATIVE` / `ENVIRONMENT_WORDS`（含单字「风/电/云」）
 * - **language** 的 rhetoric 子项（0.25×0.20）：`RHETORIC_PATTERNS`（含单字「如/似」）
 *
 * 典型误判（与已修的「系统流」缺陷同型）：
 * - 「计算机系统」→ 判为「金手指开篇钩子」
 * - 「如果他来了，我们就走」→「如」被计为比喻
 * - 「林风/云逸/江雨」（人名）→ 每次点名都加环境描写分
 * - 「他知道这个道理」→「道」被计为动作
 *
 * ## 与 commercial 复核的分工
 *
 * 同一个思路（LLM 只判定、代码调分），但对象是**六个质量维度**，
 * 且输出直接对齐 `QualityDimension.score`。
 *
 * @param items - 待复核维度（key + 中文名 + 规则分 + 命中证据）
 * @param chapterText - 章节原文
 * @returns LLM prompt
 */
export function buildQualityDimensionReviewPrompt(
    items: Array<{ key: string; label: string; ruleScore: number; evidence: string[] }>,
    chapterText: string,
): LLMPromptPair {
    const list = items
        .map(item => {
            const ev = (item.evidence || []).slice(0, 4).map(e => `    · ${e.slice(0, 50)}`).join('\n');
            return `- key="${item.key}" ${item.label}（规则分 ${item.ruleScore.toFixed(0)}）${ev ? '\n' + ev : ''}`;
        })
        .join('\n');

    return {
        systemPrompt: `你是一个中文小说质量评估专家。给定一段章节原文和一份**规则算出的六维评分表**，逐项判断：**这个评分是否合理？**

## 你的任务不是重算分数

规则是用关键词命中数算分的，它的典型错误是**同词不同义**与**虚词误命中**：

| 维度 | 规则用的词 | 误判场景 |
|---|---|---|
| 情节 | 但是/然而/可是 | 只是普通转折，不是冲突 |
| 情节 | 因为/所以/就 | 「如果…就…」不是因果 |
| 情节 | 突然 | 「突然想到」不是悬念 |
| 结构 | 系统 | 计算机系统 / 公安系统，不是金手指 |
| 结构 | 但是/却/然后 | 几乎每章结尾都有，不代表有钩子 |
| 氛围 | 风/电/云 | 主角叫「林风」「云逸」时每次点名都加分 |
| 氛围 | 紧张/悲伤 | 不分强度，也不看是否真的营造了氛围 |
| 语言 | 如/似 | 「如果」「类似」「似乎」不是比喻 |
| 语言 | 排比句/反问 | 字面出现这三个字是**元叙述**，不是修辞本身 |

请判断**原文里是否真的有该维度要求的品质**，而不是关键词碰巧出现。

## 六个维度与判据

| 维度 | 判据 |
|---|---|
| 语言 | 用词准确、句式有变化、修辞自然（不是堆砌） |
| 节奏 | 长短句交替、有张有弛、不拖沓 |
| 人物 | 人物有辨识度、行为可信、对话有性格 |
| 情节 | 有推进、有冲突、因果清晰、不注水 |
| 氛围 | 环境/情绪描写服务于场景，不是流水账 |
| 结构 | 开头抓人、中段不塌、结尾有钩子 |

## 输出要求

只输出 JSON 数组，不要解释或代码块。每项：
- key: 原样返回上面给的 key
- verdict: "strong" | "reasonable" | "weak" | "absent"
  - strong: 原文确实做得好，规则分可能偏低
  - reasonable: 规则分大致合理
  - weak: 有但不达标，规则分偏高
  - absent: 原文里根本没有该品质（关键词是误命中）
- reason: 不超过 25 字，**必须引用原文细节**
- confidence: 0-1

章节原文（节选）：
${chapterText.slice(0, 5000)}

待复核的六维评分表（共 ${items.length} 项）：
${list}

请输出 JSON 数组（key 必须原样返回）：`,
        userPrompt: '请按要求输出 JSON 数组。',
    };
}


/**
 * buildStructureOrderReviewPrompt — 复核叙事顺序候选（AR77 缺陷 220）
 *
 * ## 为什么需要
 *
 * `StructureDeconstructor` 是八个拆解器里**唯一完全没有 LLM 的之一**（另一个是 readability）。
 * 它的 `order.type`（顺序/倒叙/预叙/混合）完全由「段首标记词计数」决定：
 *
 * | 规则判 | 标记词 | 误判场景 |
 * |---|---|---|
 * | 倒叙 | 往昔 / 从前 / 那时 / 当年 | 「远处的山一如**往昔**」是比喻，不是闪回 |
 * | 倒叙 | 回忆 / 想起 | 「他**想起**要买菜」是日常念头，不是叙事跳转 |
 * | 预叙 | 多年后 / 最终 / 日后 | 「**最终**他还是走了」是本章结局，不是预叙 |
 * | 预叙 | 将来 / 未来 | 「**未来**会怎样谁也不知道」是感慨，不是预叙 |
 *
 * 而 `order.type` 与 `flashbacks`/`flashforwards` 会写进《结构拆解.md》。
 *
 * ## 本 prompt 的分工
 *
 * 只做**判定**（confirmed / rejected），不重算统计量。
 * rejected 的候选由调用方从 flashbacks/flashforwards 中剔除，并按剩余数量重算 order.type。
 *
 * 注：结构模板匹配（`templateMatch`）不在本 prompt 范围内 ——
 * 它的类型是英文枚举（three_act / hero_journey / …），
 * 映射 LLM 自由文本回枚举需要额外约束，留待后续单独设计。
 *
 * @param candidates - 疑似闪回/预叙的段落（位置 + 摘录 + 命中词）
 * @param sampleText - 原文片段
 * @returns LLM prompt
 */
export function buildStructureOrderReviewPrompt(
    candidates: Array<{ position: number; kind: 'analeptic' | 'proleptic'; excerpt: string; matchedWord: string }>,
    sampleText: string,
): LLMPromptPair {
    const list = candidates
        .map((c, i) => {
            const kind = c.kind === 'analeptic' ? '倒叙' : '预叙';
            return `${i + 1}. [${(c.position * 100).toFixed(1)}%] 规则判「${kind}」（命中词：${c.matchedWord}）\n   摘录：${c.excerpt.slice(0, 100)}`;
        })
        .join('\n');

    return {
        systemPrompt: `你是一个中文小说结构分析专家。给定一批**规则识别的叙事顺序候选**和原文片段，逐个判断：**这一段是否真的是叙事层的时间跳转？**

## 规则最常见的误判

规则靠「段首标记词」判定，但标记词经常出现在**非叙事语境**：

| 规则判 | 标记词 | 误判场景 |
|---|---|---|
| 倒叙 | 往昔 / 从前 / 那时 / 当年 | 「远处的山一如**往昔**」是比喻，不是闪回 |
| 倒叙 | 回忆 / 想起 / 记得 | 「他**想起**要买菜」是日常念头，不是叙事跳转 |
| 预叙 | 多年后 / 日后 / 最终 | 「**最终**他还是走了」是本章结局，不是预叙 |
| 预叙 | 将来 / 未来 / 总有一天 | 「**未来**会怎样谁也不知道」是感慨，不是预叙 |

## 判据

**是真的时间跳转**：这一段把叙事时间拨到了另一个时点，并**展开了那段时空的内容**（人物、场景、事件）。
- 例：「三年前，他还在那个小村子里，每天上山砍柴。」→ confirmed

**不是时间跳转**：只是比喻、感慨、日常念头、本章内的时间推进、或对未来的模糊猜测。
- 例：「远处的山一如往昔，平静得很。」→ rejected
- 例：「他想起要买菜。」→ rejected
- 例：「最终他还是走了。」→ rejected（这是本章结局，不是跳到未来）

## 输出要求

只输出 JSON 数组，不要解释或代码块。每项：
- index: 序号（从 1 开始）
- verdict: "confirmed" | "rejected"
- reason: 不超过 20 字，说明依据

**每个候选都必须有一项输出。**

## 原文片段（节选）

${sampleText.slice(0, 3000)}

## 待复核的候选（共 ${candidates.length} 项）

${list}

请输出 JSON 数组：`,
        userPrompt: '请按要求输出 JSON 数组。',
    };
}

/**
 * buildShowTellReviewPrompt — 复核展示/讲述段落判定（AR77 缺陷 223）
 *
 * ## 为什么需要
 *
 * `ReadabilityDeconstructor` 是八个拆解器里最后一个**零 LLM** 的。
 * 它的 `show` / `tell` 判定完全由词表命中密度决定，而词表本身有结构性缺陷：
 *
 * | 真实原文 | 规则判 | 实际 |
 * |---|---|---|
 * | 「剑芒太快，孛子善勉强才碰到剑芒。」 | tell 0.96 | 战斗动作，是 show |
 * | 「说来缓慢，实则一瞬。」 | show 0.74 | 元叙述，不是描写 |
 * | 「“死！”舟船上的孛子善也正摇动手中的血红布幡。」 | tell 1.0（修复前） | 动作描写 |
 * | 「周围天地尽皆暗了，只见一个个凶厉鬼魂呼啸飞出」 | tell 1.0（修复前） | 场景描写 |
 *
 * 根因是 `tell` 词表含 `'是'`、`'太'`、`'最'`、`'真'`、`'好'` 等单字，
 * 中文散文里必然高频命中。缺陷 221 修了量纲（p95 归一），
 * 但**词表命中本身不是语义证据** —— 只有 LLM 能判断「这句在展示还是讲述」。
 *
 * ## 分工
 *
 * 只做判定（show / tell / mixed），不重算比例。
 * 调用方按判定覆盖 `segment.type`，再重算 showPercentage/tellPercentage。
 *
 * @param segments - 待复核段落（序号 + 规则判定 + 摘录）
 * @param sampleText - 原文片段（供 LLM 看上下文）
 * @returns LLM prompt
 */
export function buildShowTellReviewPrompt(
    segments: Array<{ index: number; ruleType: 'show' | 'tell' | 'mixed'; excerpt: string }>,
    sampleText: string,
): LLMPromptPair {
    const list = segments
        .map(s => {
            const label = s.ruleType === 'show' ? '展示' : s.ruleType === 'tell' ? '讲述' : '混合';
            return `${s.index}. 规则判「${label}」\n   摘录：${s.excerpt.slice(0, 120)}`;
        })
        .join('\n');

    return {
        systemPrompt: `你是一个中文小说写作教练。给定一批**规则判定的「展示 / 讲述」段落**和原文，逐段判断：**这一段到底是在展示（show）还是讲述（tell）？**

## 判据

**展示（show）**：让读者自己看到/听到/感受到，不直接下结论。
- 动作、对话、感官细节、具体场景
- 例：「纪宁点头。」「剑芒太快，孛子善勉强才碰到剑芒。」
- 例：「周围天地尽皆暗了，一个个凶厉鬼魂呼啸飞出。」

**讲述（tell）**：直接告诉读者结论、判断、概括，跳过具体呈现。
- 抽象判断、情绪概括、背景说明、时间概括
- 例：「他很自信，即便是被厉鬼撕咬也必死。」（直接下判断）
- 例：「紫府修士厮杀本就是生死一线。」（概括性陈述）

**混合（mixed）**：一段里两者都有，且都占实质比重。

## 规则最常见的误判

规则靠词表密度判定，典型错误：

| 误判 | 原因 |
|---|---|
| 动作段判成讲述 | 命中「太」「是」「真」等单字（这些字在任何中文句子里都有） |
| 元叙述判成展示 | 命中「说来」「实则」这类过渡语 |
| 对话段判成讲述 | 对话里出现「一定」「可能」等判断词 |

## 输出要求

只输出 JSON 数组，不要解释或代码块。每项：
- index: 序号（从 1 开始，原样返回）
- type: "show" | "tell" | "mixed"
- reason: 不超过 20 字，说明依据

**每个段落都必须有一项输出。**

## 原文片段（节选）

${sampleText.slice(0, 4000)}

## 待复核的段落（共 ${segments.length} 项）

${list}

请输出 JSON 数组：`,
        userPrompt: '请按要求输出 JSON 数组。',
    };
}

/**
 * buildCharacterVerifyPromptWithEvidence — 证据式人名校验 prompt（AR77 缺陷 230）
 *
 * ## 与 `buildCharacterVerifyPrompt` 的区别
 *
 * | | 原版 | 本版 |
 * |---|---|---|
 * | 模型看到 | 候选名单 + 前 12,000 字 | 每个候选 + 它在原文的真实句子 |
 * | prompt 长度 | 12,098 字（10 个候选） | **593 字**（10 个候选） |
 * | 判定依据 | 名字形态 | 句子里怎么用 |
 * | 耗时 | 10,325ms | **3,099ms** |
 *
 * ## 为什么必须给证据
 *
 * 真实《莽荒纪》里「余薇」首次出现在 18.4%、「苏尤姬」在 79.1%，
 * 而旧实现只采样前 0.33%，**这两个真角色在样本里一次都没出现**。
 * 模型只能靠名字形态猜，实测它会引入外部知识
 *（返回「《莽荒纪》中的具体人物角色」，违反 prompt 的「不要引入外部知识」）。
 *
 * 有了证据，模型能直接看到：
 * - 真角色：「纪宁点头。」「纪宁笑道。」
 * - 方位词：「周围一片寂静。」
 * - 势力名：「他出身白学宫。」
 *
 * @param evidence - 每个候选的证据（名 + 原文片段 + 出现次数）
 * @param genreReference - 可选：当前题材的语料参照（AR77 缺陷 358；来自 `buildGenreCorpusReference`）。
 *   注入后提示模型「语料里的种族/境界/势力/器物名词不是人名」——防西幻 巨龙/精灵、
 *   修仙 紫府/万象 被当成人名放行。
 * @returns LLM prompt
 */
export function buildCharacterVerifyPromptWithEvidence(
    evidence: CandidateEvidence[],
    genreReference?: string,
): LLMPromptPair {
    const blocks = evidence.map((item, i) => {
        const countLine = item.totalOccurrences > 0
            ? `（全书出现 ${item.totalOccurrences} 次）`
            : '（**全文中未出现**）';
        const snippetLines = item.snippets.length > 0
            ? item.snippets.map(s => `   原文：${s}`).join('\n')
            : '   原文：（无）';
        // AR77 缺陷 247：把「只差 1–2 字的其它候选」作为对照给模型。
        // 只看碎片本身判不出来（「孟俊连」单独送审得 0.77），
        // 看到同批的「孟俊」才判 0.05。
        const relatedLine = item.related && item.related.length > 0
            ? '\n   相近候选（也在候选表里，注意区分谁才是完整人名）：'
                + item.related.map(r => `${r.name}（${r.occurrences} 次）`).join('、')
            : '';
        // AR77 缺陷 323：该候选大部分出现其实落在更长词内部时，明确告诉模型。
        // 例：江仙人 39 次里 38 次是「巫江仙人」；石兄 8 次里 7 次是「青石兄/黑石兄」。
        const embeddedLine = item.embeddedIn && item.embeddedIn.length > 0
            ? `\n   注意：该词仅独立出现 ${item.independentOccurrences ?? 0} 次（共 ${item.totalOccurrences} 次），`
                + `其余都嵌在更长词里：`
                + item.embeddedIn.map(r => `${r.name}（${r.occurrences} 次）`).join('、')
            : '';
        // AR77 缺陷 331：引号内/句首/独立成句分布——感谢语「谢前辈/谢师傅/谢公子」
        // 100% 在引号内、55–73% 在句首、45–91% 独立成句；真角色纪宁引号内仅 6%。
        // AR77 缺陷 334：谓语用法占比——「吃惊」0.44（很吃惊/有些吃惊/吃惊了），其余角色 ≤0.06。
        const distLine = item.distribution
            ? `\n   出现位置分布：引号内 ${Math.round(item.distribution.quoteRatio * 100)}%、`
                + `句首 ${Math.round(item.distribution.sentenceStartRatio * 100)}%、`
                + `独立成句（引号起始且名字后紧跟标点） ${Math.round(item.distribution.standaloneQuoteRatio * 100)}%`
                + ((item.distribution.predicativeRatio ?? 0) >= 0.15
                    ? `、谓语用法（前有程度副词/否定词或后跟了/得/地） ${Math.round((item.distribution.predicativeRatio ?? 0) * 100)}%`
                    : '')
            : '';
        return `${i + 1}. ${item.name}${countLine}\n${snippetLines}${relatedLine}${embeddedLine}${distLine}`;
    }).join('\n\n');

    return {
        systemPrompt: `你是一个中文小说实体识别专家。给定一批候选词，以及它们**在原文中的真实出现片段**，逐个判断：这个候选是不是**某个具体的个人角色**？

## 什么算「个人角色」

可以指代具体某个人（或拟人个体）的称呼：
- 姓名：纪宁、余薇、苏尤姬（不同题材示例：克莱恩、徐凤年、林动、路明非、艾琳）
- 姓名 + 称谓：崔府君、赤明道祖、惜月郡主
- 外号/绰号：白叔、老牛（不同题材示例：老尼尔、船长）

## 什么**不算**个人角色

1. **势力/组织名**：王朝、帝国、宗门、学宫、家族、商会
   例：夏王朝、白学宫、青云宗（不同题材：塔罗会、魔导学院、风雷阁）
2. **地点名**：世界、界域、秘境、大陆、山脉、城池
   例：归墟渊、武场、翼蛇湖（不同题材：贝克兰德、北莽、天南域）
3. **境界/功法/物品名**：真人、道祖、大帝作为**等级**出现时；
   法宝、丹药、矿石名
   例：万象真人（境界）、金丹、命灯（不同题材：炼气期、元婴期、半神、天使、
   序列、魔药、灵根、斗气、神魂——这些都是**等级/体系**，不是人名）
4. **被切断的词语碎片**：明显是某个更长的词被截断
   例：万象真（←万象真人）、夏王（←夏王朝）
5. **普通名词/方位词/副词**：周围、范围、高空中、随即、石头
6. **临时外貌/身份描述（不是固定称呼）**：白发老者、白衣少年、青甲身影、高瘦男子、
   白袍老者、白衣男子——它们描述的是「某一场面里穿什么、长什么样的人」，
   不是可唯一指代的个人角色；除非证据显示它是全文反复使用的固定绰号
   （如「白叔」「老牛」这种特指昵称才保留）。
7. **不带名字的泛称**：老祖、教主、妖王、长老、大人、前辈、师尊、师姐、师兄、
   师弟、师妹、族长、城主、府主、星主、神王、魔手、黑袍——单独出现时指代不唯一
   （「老祖」「师姐」在不同句子可能指不同的人），不是某个具体角色；
   只有带姓氏/名字/封号的（菩提老祖、金钟老祖、崔府君、黎星宫主）才算个人角色。
   **AR77 缺陷 347：君权/统治者/身份泛称同样不是角色**——帝皇、皇帝、大帝、陛下、
   殿下、君上、国王、帝王、君主、圣女、神子、圣子、少主、公子、少爷、小姐、姑娘——
   单独出现时只是头衔/身份（如「一方大世界的帝皇」「一位路过的公子」），
   不是可唯一指代的个人；除非与专名构成固定称呼（金袍帝皇、黑袍帝皇、大夏皇帝）。
   **AR77 缺陷 347：君权/统治者泛称同样不是角色**——帝皇、皇帝、大帝、陛下、殿下、
   君上、国王、帝王、君主、圣女、神子、圣子、少主、公子、少爷、小姐、姑娘——单独出现
   时只是头衔/身份（如「一方大世界的帝皇」「大夏皇帝……是这一方大世界的帝皇」
   「一位路过的公子」），不是可唯一指代的个人；除非它已经与专名构成固定称呼
   （金袍帝皇、黑袍帝皇、大夏皇帝、崔府君、惜月郡主）或原文明确说它是某人的固定绰号。
   **判断「是不是更长的固定称呼被切断」**：如果证据提示「该词仅独立出现 N 次、
   其余都嵌在更长词里」（如 江仙人 ⊂ 巫江仙人、石兄 ⊂ 青石兄、大魔神 ⊂ 刺修大魔神、
   应龙 ⊂ 应龙卫、白袍 ⊂ 白袍少年），且独立出现的句子也不能证明它是固定称呼，
   判 0.05（它是长词的碎片，不是独立角色）。
8. **亲属称谓泛称**：父亲、母亲、师傅、师父、师兄、师姐——单独出现时是关系称谓，
   不是具体人名；只有带姓名/独特绰号的（崔府君、白叔）才算。
9. **感谢语/称呼语被切成「姓 + 称谓」**（AR77 缺陷 331）：如果证据显示「引号内占比
   接近 100%、且多数独立成句（名字后紧跟标点）」并且句子都是「谢X。」「谢X救命之恩。」
   这类感谢/招呼，说明这是「谢（感谢）+ 称谓」而不是人名——例如「谢前辈」「谢师傅」
   「谢公子」是「谢谢前辈/师傅/公子」被切断，不是角色，判 0.05。
   反例：真角色「姜兄」也会出现在引号里被称呼，但分布不是 100% 引号内且
   证据句有非感谢语用法（「姜兄，我们怎么在虚空通道中如此之久？」）——要看句子内容，
   不能只看分布数字。
10. **谓语用法占比高 → 形容词/动词，不是人名**（AR77 缺陷 334）：如果证据显示
   「谓语用法（前有程度副词/否定词「很/不/太/有些…」或后跟「了/得/地」）占比 ≥ 20%」，
   例如「很吃惊」「有些吃惊」「吃惊了」「不迟疑」，说明该词在书中主要作谓语，
   是形容词/动词而不是人名，判 0.05。真角色（纪宁/余薇/菩提）该占比都 ≤ 6%。
11. **同词既作族名又作个体 → 判角色（AR77 缺陷 351）**：原文里该词既出现在「XX出身」
   「XX一族」「XX之体」这类族类/血脉语境，又作为个体会行动主体出现（有身体部位、动作、
   说话、被喝问/被称呼，如「龙鲸的头颅忽然炸裂」「是龙鲸。」「龙鲸，我也给你们两条路」），
   说明它是具体的某个妖兽/人物个体（常是某妖王本名或简称），判 0.8 以上。
   只有**全部**证据都只作族名/类别、从无个体行动用法时，才判 0.05。
12. **独立人名不因嵌入他词而判碎片（AR77 缺陷 351）**：证据里「注意：该词仅独立出现 N 次，
   其余都嵌在更长词里：刑天神（448 次）」这类提示**不能单独作为碎片判据**——只要独立出现的
   句子里该词是具体人名的列举/称呼/说话主体（如「还有夸父、玉鼎道人、刑天、逍遥天尊等」
   「刑天道」），它就是独立角色本人，判 0.7 以上，不能因为同名的其它词（刑天阵/刑天神/刑天灭世斧）
   嵌着它而判碎片；碎片判 0.05 只适用于该词独立出现时也**没有**人名用法（如「宁直接」）。

## 判断方法（重要）

**看证据句子里这个词怎么用**，不要只看名字像不像人名：

- 「纪宁点头。」「纪宁笑道。」→ 有动作/说话主语 → 是角色
- 「周围一片寂静。」「环顾周围。」→ 方位词 → 不是角色
- 「他出身白学宫。」「白学宫的弟子。」→ 机构名 → 不是角色
- 「已达万象真人境界。」→ 境界名 → 不是角色

如果证据显示**全文中未出现**，说明该候选来自统计误差，
必须判低分（0.05），不要凭名字形态猜测。

## 相近候选（重要）

每个候选下面可能列出「相近候选」——只差 1–2 字、与之互为前缀或后缀的其它候选。
中文里「名字 + 副词/连词」很容易被统计成一个独立候选：

- 「孟俊连传音道」→ 候选「孟俊连」其实是 **孟俊** + 连（副词「立刻」）
- 「孟忻则是脆声道」→ 候选「孟忻则」是 **孟忻** + 则是
- 「孔秀连道」→ 候选「孔秀连」是 **孔秀** + 连道

判断规则：
1. 若候选 X 只比另一个候选 Y 多 1–2 字，且 X 的每个证据片段都能拆成「Y + 常见副词/连词」
   （连、则、是、便、也、就、还、又、才、却、都、皆、遂、乃、即、乃），则 **X 是碎片，判 0.05**
2. 若 X 与 Y 各自都有独立的动作/说话主语证据（如「X 点头」「Y 笑道」），两者都是角色
3. 出现次数悬殊（X 只有个位数、Y 有几十次）时，X 更可能是碎片

## 输出要求

1. 只输出一个 JSON 数组，不要解释、不要 Markdown 代码块
2. **每个候选都必须有一项输出**，不要遗漏
3. **只依据给定证据判断，不要引入外部知识**
   （即便你认识这部作品，也必须以证据为准）
4. 置信度是三档：确定是人 0.8+ / 大概是人 0.5 / 不是人 0.05 以下

JSON 结构（每项）：
- name: 候选名称（原样返回）
- isCharacter: 0-1 置信度
- reason: 不超过 20 字，说明它「是什么」（如「姓名」「势力名」「境界」「方位词」）${genreReference && genreReference.trim()
    ? `\n\n## 题材语料参照（AR77 缺陷 358）\n\n${genreReference.trim()}\n\n上面「题材语料」里的种族/境界/势力/器物/功法名词（如「巨龙」「精灵」「哥布林」「紫府」「万象」「序列」「魔药」）**不是人名**——它们是题材设定术语，判 0.05 或归入对应类别；不要把语料里的词当角色放行。`
    : ''}`,
        userPrompt: `待判断的候选（共 ${evidence.length} 个，每个附原文证据）：

${blocks}

请以 JSON 数组格式返回结果：`,
    };
}

/**
 * 角色性别复核 prompt（AR77 缺陷 303）。
 *
 * 纯统计按「句子代词归属 + 称谓 + 名字词尾」给出初判，但中文里
 * 「她」经常指句子里的其他人（「余薇看着吕祖，她…」），统计仍可能出错。
 * 让 LLM 看每个角色的真实句子证据，直接判 male / female / unknown。
 *
 * @param items - 待复核角色（名字 + 证据片段）
 * @param genreReference - 可选：当前题材的语料参照（AR77 缺陷 362）
 * @returns LLM prompt
 */
export function buildGenderVerifyPrompt(
    items: Array<{ name: string; snippets: string[] }>,
    genreReference?: string,
): LLMPromptPair {
    const genreHint = genreReference && genreReference.trim()
        ? `

## 题材语料参照（AR77 缺陷 362）

${genreReference.trim()}

上面「题材语料」里的种族/境界/势力/器物/功法名词是题材设定术语（如「巨龙」「精灵」「紫府」「序列」），不是具体角色。`
        : '';
    const blocks = items.map((item, i) => {
        const snip = item.snippets.length > 0
            ? item.snippets.map(s => `   原文：${s}`).join('\n')
            : '   原文：（无）';
        return `${i + 1}. ${item.name}\n${snip}`;
    }).join('\n\n');

    return {
        systemPrompt: `你是一个中文小说角色分析专家。给定一批角色名和它们在原文中的真实句子片段，逐个判断该角色的**性别**。${genreHint}

## 判断规则

1. 只依据给出的原文证据判断，不要引入外部知识（即便你认识这部作品，也以证据为准）；
2. 证据里出现「她」「姑娘」「师姐」「郡主」「女子」「少女」「夫人」等指向该角色的称谓 → female；
3. 出现「他」「公子」「男子」「老者」「少年」「师兄」「帝君」「至尊」等 → male；
4. 名字本身带性别词（女将、郡主、仙子、老者、公子）可直接作为证据；
5. 证据不足或互相矛盾 → unknown，不要硬猜。

## 输出要求

只输出一个 JSON 数组，不要解释、不要 Markdown 代码块。每项：
- name: 角色名（原样返回）
- gender: "male" | "female" | "unknown"
- confidence: 0-1

**每个角色都必须有一项输出。**`,
        userPrompt: `待判断的角色（共 ${items.length} 个，每个附原文证据）：

${blocks}

请以 JSON 数组格式返回结果：`,
    };
}


/** 别名对判定结果（AR77 缺陷 250） */
export interface AliasPairResult {
    /** 较短的候选名 */
    shortName: string;
    /** 较长的候选名 */
    longName: string;
    /** 是否同一人物 */
    samePerson: boolean;
    /** 置信度 0-1 */
    confidence: number;
    /** 判断理由（不超过 30 字） */
    reason: string;
}

/**
 * buildAliasPairPrompt — 判定「短名与长名是否同一个人」（AR77 缺陷 250）
 *
 * ## 与 buildTitleAliasPrompt 的区别
 *
 * `buildTitleAliasPrompt` 要求 sourceName 不在已知列表、targetName 在列表里，
 * 用于「从正文里发现新的称号」。而这里两个名字**都已经在角色表里**，
 * 需要判断的是「它们是不是同一个人的两种叫法」。
 *
 * ## 为什么不能用阈值判
 *
 * 真实数据（《莽荒纪》）长短名次数比：
 *
 * | 短名 | 长名 | 长/短 | 真实关系 |
 * |---|---|---|---|
 * | 黎星 | 黎星宫主 | 0.79 | 同人 |
 * | 金阳 | 金阳神君 | 0.77 | 同人 |
 * | 徐符 | 徐符仙人 | 0.74 | 同人 |
 * | 侯五城 | 侯五城主 | 0.55 | 同人 |
 * | 龙鲸 | 龙鲸妖王 | 0.22 | **不同指代**（龙鲸是族名） |
 * | 白衣 | 白衣少年 | 0.23 | **不同指代**（白衣是泛称） |
 *
 * 0.8 阈值漏掉前四组；调到 0.2 又会把后两组误并。比率分布重叠，
 * 任何单一常数都分不开 —— 必须看语义。
 *
 * @param pairs - 待判定的名字对（每个带原文证据）
 * @param genreReference - 可选：当前题材的语料参照（AR77 缺陷 362）
 * @returns LLM prompt
 */
export function buildAliasPairPrompt(
    pairs: Array<{ shortName: string; longName: string; shortSnippets: string[]; longSnippets: string[] }>,
    genreReference?: string,
): LLMPromptPair {
    const genreHint = genreReference && genreReference.trim()
        ? `

## 题材语料参照（AR77 缺陷 362）

${genreReference.trim()}

上面「题材语料」里的种族/境界/势力/器物/功法名词是题材设定术语（如「巨龙」「精灵」「紫府」「序列」），不是人物名——判断「短名/长名是否同一人」时不要把它们当角色。`
        : '';
    const blocks = pairs.map((p, i) => {
        const shortEv = p.shortSnippets.length > 0
            ? p.shortSnippets.map(s => `     ${s}`).join('\n')
            : '     （无）';
        const longEv = p.longSnippets.length > 0
            ? p.longSnippets.map(s => `     ${s}`).join('\n')
            : '     （无）';
        return `${i + 1}. 「${p.shortName}」 vs 「${p.longName}」
   短名证据：
${shortEv}
   长名证据：
${longEv}`;
    }).join('\n\n');

    return {
        systemPrompt: `你是一个中文小说实体分析专家。给定若干「短名 / 长名」组合，以及它们在原文中的真实出现片段，判断每个组合里的两个名字**是否指同一个人物角色**。${genreHint}

## 什么算同一个人

长名是「短名 + 尊称/身份/称号」且两处证据描述的是同一个体：
- 「金阳」/「金阳神君」 → 神君是对金阳的尊称 → **同一人**
- 「黎星」/「黎星宫主」 → 宫主是黎星的身份 → **同一人**
- 「侯五城」/「侯五城主」 → 城主是侯五城的身份 → **同一人**

## 什么不算同一个人

1. **短名是类别/族名，长名是其中一个个体**
   - 「龙鲸」（一族）vs「龙鲸妖王」（某位王）→ 不同
2. **短名是泛称，长名是具体某人的描述**
   - 「白衣」（穿白衣的人）vs「白衣少年」→ 不同
3. **两者证据描述的是不同个体**（一个在 A 地、一个在 B 地，或身份矛盾）
4. **长名只是短名恰好是前缀的另一个词**
   - 「金钟」（钟）vs「金钟老祖」（人）→ 不同

## 判断方法

**看证据里两处指的是不是同一个体**：外貌、位置、身份、与谁互动是否一致。
如果证据不足以判断，confidence 给 0.3 以下，不要猜。

## 输出要求

1. 只输出一个 JSON 数组，不要解释、不要 Markdown 代码块
2. 每个组合都必须有一项输出，不要遗漏
3. 只依据给定证据判断，不要引入外部知识

JSON 结构（每项）：
- shortName: 短名（原样返回）
- longName: 长名（原样返回）
- samePerson: true / false
- confidence: 0-1
- reason: 不超过 30 字`,
        userPrompt: `待判断的组合（共 ${pairs.length} 个）：

${blocks}

请以 JSON 数组格式返回结果：`,
    };
}

/**
 * 角色性格复核 prompt（AR77 缺陷 305）。
 *
 * ## 问题
 *
 * 《莽荒纪》148 个角色里只有 59 个有性格标签，且几乎全是「易怒 / 温和」——
 * 来自 generic 预设的 5 条 behaviorTraits（大笑/怒/哭/沉思/微笑）按段落命中，
 * 单字「怒」在句中出现就记「易怒」。90 个角色性格为空。
 *
 * ## 方案
 *
 * 按角色给真实句子证据，让 LLM 直接归纳 2–4 个性格标签；
 * 统计标签只在 LLM 给不出结果时保留。
 *
 * @param items - 待复核角色（名字 + 证据片段）
 * @param genreReference - 可选：当前题材的语料参照（AR77 缺陷 362）
 * @returns LLM prompt
 */
export function buildCharacterPersonalityPrompt(
    items: Array<{ name: string; snippets: string[] }>,
    genreReference?: string,
): LLMPromptPair {
    const genreHint = genreReference && genreReference.trim()
        ? `

## 题材语料参照（AR77 缺陷 362）

${genreReference.trim()}

上面「题材语料」里的种族/境界/势力/器物/功法名词是题材设定术语（如「巨龙」「精灵」「紫府」「序列」），不是具体角色。`
        : '';
    const blocks = items.map((item, i) => {
        const snip = item.snippets.length > 0
            ? item.snippets.map(s => `   原文：${s}`).join('\n')
            : '   原文：（无）';
        return `${i + 1}. ${item.name}\n${snip}`;
    }).join('\n\n');

    return {
        systemPrompt: `你是一个中文小说角色分析专家。给定一批角色名和它们在原文中的真实句子片段，逐个归纳该角色的**性格标签**。${genreHint}

## 判断规则

1. 只依据给出的原文证据，不要引入外部知识（即便你认识这部作品，也以证据为准）；
2. 每个角色给 2–4 个标签，每个标签 2–6 个汉字（如「沉稳」「重情义」「杀伐果断」「心思缜密」）；
3. 标签必须能从证据句子的行为/言语/心理看出来，不要凭名字猜；
4. 证据不足以判断性格时，personality 返回空数组，confidence 给 0.3 以下；
5. 不要输出过于空泛的标签（如「好人」「厉害」「正常」）。

## 输出要求

只输出一个 JSON 数组，不要解释、不要 Markdown 代码块。每项：
- name: 角色名（原样返回）
- personality: string[]（2–4 个标签，或空数组）
- confidence: 0-1

**每个角色都必须有一项输出。**`,
        userPrompt: `待判断的角色（共 ${items.length} 个，每个附原文证据）：

${blocks}

请以 JSON 数组格式返回结果：`,
    };
}

/** 复合词归类结果（AR77 缺陷 328） */
export interface CompoundWordResult {
    /** 所属角色名 */
    character: string;
    /** 扩展词（角色名 + 1–2 字，或 1–2 字 + 角色名） */
    word: string;
    /** 该扩展词是否指向同一角色本人（true=本人称号/全名；false=地名/组织/功法/他人/碎片） */
    sameReferent: boolean;
    /** 类别：本人称号/地名/组织/功法/物品/他人/碎片 */
    kind: string;
    /** 置信度 0–1 */
    confidence: number;
    /** 判断理由（不超过 20 字） */
    reason: string;
}

/**
 * buildCompoundWordPrompt — 判定「角色名 + 扩展字」是本人称呼还是吞并复合词（AR77 缺陷 328）。
 *
 * ## 为什么必须用 LLM
 *
 * 「应龙」507 次里 418 次是「应龙卫」（大夏王朝的修仙者组织）、
 * 「刑天」616 次里 448 次是「刑天神」（另一位角色北辰）、
 * 「翼蛇」610 次里 304 次是「翼蛇湖」（地名）、「孟婆」28 次里 13 次是「孟婆汤」。
 * 这些扩展词不是角色本人，却把角色的出场次数、共现关系、性别归属全部抬高。
 * 而「通合天仙」「孔撒道君」「波万月尊主」「雷辛道君」是本人的全称/尊称，必须计入。
 * 两者只差语义，不能用词表（「卫/阵/湖/汤」）或频次比拍板，交给 LLM 逐条看证据句。
 *
 * @param items - 待判定项（角色名、扩展词、次数、证据句）
 * @param genreReference - 可选：当前题材的语料参照（AR77 缺陷 362）
 * @returns LLM prompt
 */
export function buildCompoundWordPrompt(
    items: Array<{ character: string; word: string; count: number; total: number; snippets: string[] }>,
    genreReference?: string,
): LLMPromptPair {
    const genreHint = buildGenreReferenceHint(genreReference, '判断扩展词是否同一角色时，题材设定术语（种族/境界/势力/器物/功法）不是角色本人');
    const blocks = items.map((item, i) => {
        const snip = item.snippets.length > 0
            ? item.snippets.map(s => `   原文：${s}`).join('\n')
            : '   原文：（无）';
        return `${i + 1}. 角色「${item.character}」 / 扩展词「${item.word}」（${item.count} 次，占该角色 ${item.total} 次的 ${Math.round((item.count / Math.max(1, item.total)) * 100)}%）\n${snip}`;
    }).join('\n\n');

    return {
        systemPrompt: `你是一个中文小说实体消歧专家。给定若干「角色名 / 扩展词」组合（扩展词 = 角色名前后多出 1–2 个字），判断扩展词是否仍然指**同一个角色本人**。

## 判断规则

1. **本人称呼**（sameReferent=true）：扩展词是角色本人的全称、尊称、道号、形态、修饰
   - 「通合」/「通合天仙」→ 同一人；「孔撒」/「孔撒道君」→ 同一人
   - 「波万月」/「波万月尊主」→ 同一人；「姜君」/「白衣姜君」→ 同一人
   - 「刑天」/「刑天神」若指刑天本人变化出的神体 → 同一人；但若「刑天神」是另一位有名字的角色（如「刑天神北辰」），则不是同一人 → false
2. **其他实体**（sameReferent=false）：扩展词是地名、组织/势力、功法/阵法、物品/丹药、他人称号，或只是「角色名 + 动词/虚词」的碎片
   - 「应龙」/「应龙卫」→ 组织 → false；「应龙」/「应龙神山」→ 地名 → false
   - 「刑天」/「刑天阵」→ 阵法 → false；「翼蛇」/「翼蛇湖」→ 地名 → false
   - 「孟婆」/「孟婆汤」→ 物品 → false；「木泗连」/「木泗连道」→ 碎片（木泗 + 连道）→ false
   - 「罗睺」/「罗睺阵」「罗睺弓」→ 阵法/物品 → false
   - 「万神」/「万神府」→ 地名 → false；「东歧」/「东歧派」→ 组织 → false
3. 拿不准时看证据句子：扩展词出现的地方是在说这个人，还是在说一个地方/组织/功法/别的人。${genreHint}

## 输出要求

只输出一个 JSON 数组，不要解释、不要 Markdown 代码块。每项：
- character: 角色名（原样返回）
- word: 扩展词（原样返回）
- sameReferent: true / false
- kind: "本人称号" | "地名" | "组织" | "功法" | "物品" | "他人" | "碎片"
- confidence: 0-1
- reason: 不超过 20 字

**每个组合都必须有一项输出，不要遗漏。**`,
        userPrompt: `待判断的组合（共 ${items.length} 个）：

${blocks}

请以 JSON 数组格式返回结果：`,
    };
}

/**
 * buildGenreCorpusCuratePrompt — 从拆解出的世界设定里策展「可进题材语料」的新词条
 *（AR77 缺陷 357）。
 *
 * ## 为什么
 *
 * 内置题材语料（`*.corpus.json`）是种子，网文在持续变化（新流派/新境界/新种族）。
 * 拆解产出的 worldbuilding 里，已经有一批「这本书独有的设定名词」——但它们只是
 * 一本书的词汇，不等于「该题材的通用语料」。本 prompt 让 LLM 判断：
 * **这个设定词是否值得作为该题材的通用语料条目**（跨书可复用），并归到 5 类之一。
 *
 * ## 与 `buildWorldbuildingClassifyPrompt` 的分工
 *
 * - 后者：判定「是不是本书的设定」并归 10 类（单书视角，worldbuilding 报告用）；
 * - 本 prompt：判定「是否值得进题材语料」（跨书视角，只收通用术语，不收本书专名）。
 *
 * @param genreId - 题材 id
 * @param displayName - 题材中文名
 * @param candidates - 候选（name + 原 worldbuilding 类别 + 出现次数）
 * @param existingNames - 该题材语料里已有的词（已存在的不必再学）
 * @returns LLM prompt
 * @example
 * ```ts
 * const { systemPrompt } = buildGenreCorpusCuratePrompt('cultivation', '修仙', [
 *   { name: '紫府', category: 'magic_system', count: 176 },
 * ], ['炼气期']);
 * // systemPrompt 含「紫府」候选块与 5 类 kind 的判定规则
 * ```
 */
export function buildGenreCorpusCuratePrompt(
    genreId: string,
    displayName: string,
    candidates: Array<{ name: string; category: string; count?: number }>,
    existingNames: string[] = [],
): LLMPromptPair {
    const list = candidates
        .map((c, i) => {
            const cnt = typeof c.count === 'number' ? `（出现 ${c.count} 次）` : '';
            return `${i + 1}. ${c.name}${cnt} [原类别: ${c.category}]`;
        })
        .join('\n');
    const existingLine = existingNames.length > 0
        ? `\n已在该题材语料中的词（不必再学）：${existingNames.slice(0, 40).join('、')}`
        : '';

    return {
        systemPrompt: `你是一个中文网文题材研究专家。给定一批从某本书拆解出的**世界设定名词**，判断其中哪些值得进入「${displayName}（${genreId}）」题材的**通用语料库**（供后续拆解/写作参考）。

## 五类可入库的 kind

| kind | 含义 | 例（修仙） | 例（西幻） |
|---|---|---|---|
| race | 种族/物种 | 妖族、灵族、人族 | 巨龙、精灵、哥布林 |
| powerTier | 境界/等级/体系 | 炼气期、紫府、元神 | 魔法学徒、魔导师、圣骑士 |
| faction | 势力/组织类型 | 世家、魔道、学宫 | 王国、魔法学院、骑士团 |
| artifact | 器物/法宝/装备类型 | 符箓、阵盘、储物袋 | 魔杖、圣剑、炼金药剂 |
| technique | 功法/能力体系 | 剑诀、遁术、炼丹 | 元素魔法、炼金术、召唤术 |

## 什么算「值得进题材语料」（跨书通用）

- 是该题材**通用**的设定名词（别的同题材书里也这么叫）
- 是**具体类型名**（紫府/精灵/魔导师/剑诀），不是某一本书的**专有名词**（如「夏王朝」「黑白学宫」「纪宁」）
- 必须是**具体的层级/类别名**：如「紫府」「万象」「元神」「炼气期」「魔法学徒」「五色龙」「哥布林」
  —— 不是「境界」「修炼」「法术」「兵器」这种**上位泛称**（它们不是某本书的术语，是任何修仙书都用的普通词）

## 什么不算（判 other）

1. **本书专有名词**：具名的王朝/宗门/门派/地名/人物名（如「大夏」「黑白学宫」「纪宁」「青崖小雨」）
2. **泛词/动词/形容词**：覆灭、历史、纪元、崛起、强大、当年、那时
3. **上位泛称**：境界、修炼、法术、兵器、功法、神通、法宝、宗门、家族、丹药、阵法
   —— 这些是「类别词」而不是「具体设定名」；语料里要的是**具体的**（紫府/万象/元神/剑诀/炼丹…）。
   注意：上面五类示例里的「宗门/法宝/丹药/功法/神通」只是**类别举例**，真正的候选词应是具体的「某宗门/某法宝名」；若候选本身就是这类泛称，一律判 other。
4. **人物姓名**：任何具体人名
5. **普通名词**：天空、石头、河流、草原（除非是设定化的种族/境界名）
6. **不确定是否为该题材通用术语**的——判 other

## 输出要求

只输出 JSON 数组，不要解释或代码块。每项：
- index: 序号（从 1 开始）
- kind: "race" | "powerTier" | "faction" | "artifact" | "technique" | "other"
- confidence: 0-1（如实给出你对「这是该题材通用术语」的把握；0.45 以上才会进入准入评估，最终由频次/跨章覆盖/来源多信号综合判定，不要为凑阈值拔高或压低）
- reason: 不超过 20 字

**每个候选都必须有一项输出**（判 other 也要输出）。${existingLine}

待策展的候选（共 ${candidates.length} 个）：
${list}

请输出 JSON 数组：`,
        userPrompt: '请按要求输出 JSON 数组。',
    };
}
