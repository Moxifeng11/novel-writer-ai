/**
 * corpus-unit.ts — 语料单元：把拆解产物压缩成「可按触发词激活的知识包」
 *
 * ## 为什么需要（用户原话）
 *
 * > 「语料库可以找一些起名依据，古文思想，以及网络梗，经典网文的剧情以及人设映像，
 * >  这样在 ai 调用时联想能直接使用这些梗以及相近语义词进行替换，这些语料就是一个压缩包，
 * >  比如韩老魔。叶天帝，荒天帝，炎帝，韩跑跑。这些都代表着哪些深入人心的网文角色，
 * >  还可以参照这些思路给经典漫画，游戏。网文，这些都做成语料，这样写网文的时候
 * >  在合适的时候，引入就能把这个语料后续代表的内核精准体现。」
 *
 * ## 现状缺口（实测）
 *
 * 拆解跑完 6 个维度，产出 6 份 md：
 *   - 风格指纹.json  → 唯一能转成 `StyleFingerprint` 的维度
 *   - 人设提取.md / 节奏分析.md / 结构拆解.md / 伏笔库.md / 写作技巧.md
 *     → **落盘后没有任何下游消费方**，等于白拆
 *
 * 而人设维度里已经有很值钱的东西（《莽荒纪》实测）：
 *   纪宁 · role=protagonist · 出场 796 次 · 性格[理性,温和] · 关系网 · 角色弧线
 * 但这些只以 md/json 形式躺在知识库目录里，写作时不会被调用。
 *
 * ## 设计
 *
 * `CorpusUnit` 是「一个可被触发的知识包」：
 *   - `triggers`：命中它的词（人物名/别名/梗名，如「韩老魔」「韩跑跑」）
 *   - `kernel`：这个触发词代表的**内核**（不是描述，是可直接指导写作的指令）
 *   - `kind`：人物 / 叙事模式 / 伏笔手法 / 起名范式 / 文化典故
 *
 * 写作时按正文匹配 `triggers`，命中就把对应 `kernel` 注入提示词——
 * 这就是「加语料压缩包」。
 *
 * 本文件只放**数据模型与纯逻辑**（可单测），不碰 IO、不拼提示词。
 */

/** 语料单元的类别 */
export type CorpusUnitKind =
    /** 角色内核：性格 + 说话方式 + 决策模式 */
    | 'character'
    /** 叙事模式：结构拆解提炼出的可复用套路 */
    | 'narrative'
    /** 伏笔手法 */
    | 'foreshadow'
    /** 起名范式（人名/地名/功法名的构词规律） */
    | 'naming'
    /** 文化典故 / 古文思想 */
    | 'allusion'
    /** 网络梗 */
    | 'meme';

/**
 * 角色内核：从拆解产物提炼出的「可指导写作」的部分。
 *
 * 关键区别：`personality: ['理性','温和']` 这类标签对写作帮助有限；
 * 真正有用的是「他遇到危险时先算什么」「他说话喜欢用什么句式」。
 */
export interface CharacterKernel {
    /** 说话方式（句长、口癖、是否用敬语等），如「短句为主，极少用形容词」 */
    speechStyle?: string;
    /** 决策模式，如「先算退路再动手，从不赌运气」 */
    decisionPattern?: string;
    /** 情绪表达，如「情绪外露少，愤怒时反而更平静」 */
    emotionStyle?: string;
    /** 可复用场景（这个角色内核适合套用到什么情节），如「遇险决策」「与强者周旋」 */
    reusableIn?: string[];
    /** 关系模式，如「对下属护短，对同辈警惕」 */
    relationPattern?: string;
}

/**
 * 一个语料单元。
 *
 * @example
 * const han: CorpusUnit = {
 *     id: 'cu_hanlaomo',
 *     kind: 'character',
 *     name: '韩老魔',
 *     triggers: ['韩老魔', '韩立', '韩跑跑'],
 *     kernel: '谨慎到近乎多疑：遇事先算退路，从不轻视任何对手；表面低调，算计时不带情绪。',
 *     character: {
 *         speechStyle: '内心独白多短句，对话简短',
 *         decisionPattern: '利益计算优先，先保命再图利',
 *         reusableIn: ['遇险决策', '与强者周旋', '利益权衡'],
 *     },
 *     source: '知识库:凡人修仙传',
 * };
 */
export interface CorpusUnit {
    /** 稳定 id */
    id: string;
    kind: CorpusUnitKind;
    /** 展示名（人物名 / 手法名 / 梗名） */
    name: string;
    /**
     * 触发词：正文里出现任一个就激活本单元。
     *
     * 必须包含 `name` 本身；别名、外号、读者俗称都放这里
     * （「韩立」是正名，「韩老魔」「韩跑跑」是读者俗称，都该触发）。
     */
    triggers: string[];
    /**
     * 内核：一段可直接拼进提示词的说明。
     *
     * 要求是「指令」而不是「描述」——与其写「他很谨慎」，
     * 不如写「遇事先算退路，不赌运气」。
     */
    kernel: string;
    /** 角色专用内核（kind=character 时填） */
    character?: CharacterKernel;
    /** 来源标识（哪本书/哪个来源拆出来的），用于追溯与去重 */
    source: string;
    /** 强度 0-1：出现次数越多、越核心的角色越高；用于命中多个单元时的排序 */
    weight?: number;
}

/**
 * 判断一个语料单元是否被给定正文激活。
 *
 * 判据：`triggers` 里任一个在正文中出现（区分大小写，中文无大小写问题）。
 * 不用词边界：中文没有空格分词，`indexOf` 已足够，且「韩老魔」不会误命中「韩老魔鬼」——
 * 这类误差由 `triggers` 的收录质量保证，不靠正则兜。
 *
 * @param unit - 语料单元
 * @param text - 待检查正文
 * @returns 是否命中
 * @example
 * isTriggered({ ...unit, triggers: ['韩老魔'] }, '韩老魔冷笑一声') // true
 */
export function isTriggered(unit: Pick<CorpusUnit, 'triggers'>, text: string): boolean {
    const body = String(text || '');
    if (!body) return false;
    return unit.triggers.some(t => {
        const trigger = String(t || '').trim();
        return trigger.length > 0 && body.includes(trigger);
    });
}

/**
 * 从一批语料单元中挑出被正文激活的，按 weight 降序。
 *
 * @param units - 全部单元
 * @param text - 待检查正文
 * @param limit - 最多返回几个（控制提示词体积）
 * @returns 命中的单元
 * @example
 * matchCorpusUnits(units, draft, 3); // 最多 3 个最相关的
 */
export function matchCorpusUnits(
    units: readonly CorpusUnit[],
    text: string,
    limit = 5,
): CorpusUnit[] {
    if (limit <= 0) return [];
    return units
        .filter(u => isTriggered(u, text))
        .sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0))
        .slice(0, limit);
}

/**
 * 把一批语料单元渲染成可拼进提示词的文本块。
 *
 * 只输出「命中的内核」，不输出来源与权重（那些对模型没意义，只占预算）。
 *
 * @param units - 命中的单元
 * @returns 提示词片段；无命中时返回空串
 * @example
 * renderCorpusPrompt([han]);
 * // 【语料参考：韩老魔】
 * // 谨慎到近乎多疑：遇事先算退路…
 * // · 说话方式：内心独白多短句
 */
export function renderCorpusPrompt(units: readonly CorpusUnit[]): string {
    if (units.length === 0) return '';
    const blocks: string[] = [];
    for (const unit of units) {
        const lines: string[] = [`【语料参考：${unit.name}】`, unit.kernel];
        const c = unit.character;
        if (c?.speechStyle) lines.push(`· 说话方式：${c.speechStyle}`);
        if (c?.decisionPattern) lines.push(`· 决策模式：${c.decisionPattern}`);
        if (c?.emotionStyle) lines.push(`· 情绪表达：${c.emotionStyle}`);
        if (c?.relationPattern) lines.push(`· 关系模式：${c.relationPattern}`);
        if (c?.reusableIn && c.reusableIn.length > 0) {
            lines.push(`· 适用情节：${c.reusableIn.join('、')}`);
        }
        blocks.push(lines.join('\n'));
    }
    return blocks.join('\n\n');
}

/**
 * 语料单元去重键：同 kind + 同主名视为同一个单元。
 *
 * @param unit - 语料单元
 * @returns 去重键
 * @example
 * corpusUnitKey({ kind: 'character', name: '韩老魔' }) // 'character:韩老魔'
 */
export function corpusUnitKey(unit: Pick<CorpusUnit, 'kind' | 'name'>): string {
    return `${unit.kind}:${String(unit.name || '').trim()}`;
}
