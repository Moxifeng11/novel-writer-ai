/**
 * corpus-types.ts — 题材语料库类型（AR77 题材语料改造 · 缺陷 353）
 *
 * ## 是什么
 *
 * 「题材语料」= 一个题材**独有的结构化名词体系**：种族树、境界阶梯、
 * 势力类型、器物类型、功法类型。它不是「判断表」——不直接给「是不是角色/是不是设定」
 * 下结论，而是作为**召回候选**和 **LLM 判定的参照物（参照术语）**：
 *
 * - 召回：worldbuilding / 角色候选池里补上本题材的设定名词（西幻的 巨龙/精灵/
 *   地精/哥布林、修仙的 紫府/万象/元神/返虚、诡秘的 序列/魔药/非凡者）
 * - 参照：verify prompt 里告诉模型「本书是西幻，巨龙/精灵/哥布林是种族名，
 *   不是人名」；worldbuilding classify prompt 里告诉模型「紫府/万象是修仙的境界阶梯」
 *
 * ## 与 GenreConfig 的边界
 *
 * `GenreConfig`（genre/types.ts）是**拆解关键词体系**（behaviorTraits / tensionKeywords /
 * waveRhythmKeywords），服务于节奏/商业/风格维度的评分；
 * 本模块只装**题材知识本体**（race / powerTier / faction / artifact / technique），
 * 不含任何评分权重，也不参与「是不是角色」的最终判决。
 */

/** 题材语料条目（种族 / 境界 / 势力 / 器物 / 功法 通用） */
export interface GenreCorpusEntry {
    /** 名词（如「巨龙」「紫府」「序列」） */
    name: string;
    /** 上级分类 / 父级（如 五色龙 → 巨龙；紫府 → 修仙；用于树形展示） */
    parent?: string;
    /** 层级/顺序（境界阶梯用：炼气 1 → 筑基 2 …；种族可空） */
    order?: number;
    /** 别名/别称（如 巨龙 | 龙族 | 龙） */
    aliases?: string[];
    /** 一句话说明（给 LLM 的是这个名字的「性质」，不是定义） */
    note?: string;
    /**
     * 来源（AR77 缺陷 357）：`builtin` 内置种子 / `learned` 从拆解中 LLM 策展学到 /
     * `user` 用户手工编辑。缺省按 `builtin` 处理。
     */
    source?: 'builtin' | 'learned' | 'user';
    /** 学到/编辑时的证据出处（书名等，仅 learned/user 有） */
    fromBook?: string;
    /** 出现次数（learned 时记录，作为置信参考） */
    count?: number;
    /** 首次学到/编辑的时间戳 */
    learnedAt?: number;
}

/** 一个题材的题材语料 */
export interface GenreCorpus {
    /** 语料 id（与 genre-presets 的 genreId 对齐：cultivation / fantasy / mystery_occult / …） */
    genreId: string;
    /** 中文显示名 */
    displayName: string;
    /** 该题材的语料版本 */
    version: number;
    /** 种族 / 物种（含树形：parent 指向上级，如 五色龙 parent=巨龙） */
    races: GenreCorpusEntry[];
    /** 境界 / 等级阶梯（order 升序；同一体系可分属不同 parent） */
    powerTiers: GenreCorpusEntry[];
    /** 势力 / 组织类型 */
    factions: GenreCorpusEntry[];
    /** 器物 / 法宝 / 装备类型 */
    artifacts: GenreCorpusEntry[];
    /** 功法 / 能力体系 */
    techniques: GenreCorpusEntry[];
    /** 题材识别信号词（供 GenreDetector 扩充 detectorSignals，只做召回打分） */
    detectorSignals: string[];
}
