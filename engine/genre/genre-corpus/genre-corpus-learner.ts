/**
 * genre-corpus-learner.ts — 题材语料自我迭代（AR77 缺陷 357）
 *
 * ## 为什么
 *
 * 内置题材语料（`*.corpus.json`）是「种子」：它们覆盖常见题材的骨架，
 * 但网文在持续变化——新的流派、新的境界名、新的种族设定每本书都在长出来。
 * 如果语料只靠人工维护，就会和网文实际脱节（用户原话：网文需要与时俱进，
 * 语料库要往「自我迭代」靠拢，而不是单一死板的代码）。
 *
 * ## 怎么做（三层合并，不写死）
 *
 * ```
 * 内置种子（builtin，仓库 JSON）
 *   ← 学习层（learned，vault _config/genre-corpus-overrides.json，LLM 策展）
 *   ← 用户层（user，同文件，用户手改，优先级最高）
 * ```
 *
 * - **学习来源**：拆解产出（worldbuilding entries）里 LLM 判定为
 *   race / magic_system / organization / technology 的设定词 + 出现次数；
 * - **策展**：`curateGenreCorpusWithLLM` 让 LLM 判断「这个词是否应进入本题材语料
 *   （race/powerTier/faction/artifact/technique）+ 置信度」，不是规则拍板；
 * - **准入**：置信度 ≥ 阈值（0.7）、非内置已有、非泛词（由 LLM 判 other 拒绝）；
 * - **存储**：vault `写作知识库/_config/genre-corpus-overrides.json`（用户可读可改，
 *   可删除，不会被代码覆盖——读失败不写、写失败不抛）；
 * - **生效**：`GenreCorpusRegistry` 启动/按需加载覆盖层，`getCorpus` 时把 learned/user
 *   条目**并入**内置语料（同名以 user > learned > builtin 优先，去重）。
 *
 * ## 边界（避免把语料变成新的「判断表」）
 *
 * - 学到的条目只进**召回 / prompt 参照**，不直接给「是不是角色/设定」下结论；
 * - 每条带 `source` / `fromBook` / `count` / `learnedAt`，可溯源、可删；
 * - 不学习「人物名 / 泛称 / 动词」——LLM 策展阶段会判 other 拒绝。
 */

import type { GenreCorpus, GenreCorpusEntry } from './corpus-types';
import { createLogger } from '@/shared/logger';

const log = createLogger('GenreCorpusLearner');

/** 学习层文件形态（vault `_config/genre-corpus-overrides.json`） */
export interface GenreCorpusOverridesFile {
    version: 1;
    updatedAt: number;
    /** genreId → 学到的条目（按 kind 分桶） */
    learned: Record<string, Partial<GenreCorpusBuckets>>;
    /** genreId → 用户手工条目（优先级最高） */
    user: Record<string, Partial<GenreCorpusBuckets>>;
    /**
     * 学习节流时间戳表（AR77 缺陷 361；2027-01-01 改为每本书每题材各学一次）。
     *
     * 键 = `genreId::bookId`（推荐）或旧版的 `genreId`（兼容旧文件）。
     * 同一本书同一题材在节流窗口（默认 12 小时）内不重复调 LLM 策展；
     * **不同书之间互不阻塞**——新书必须能学自己的设定词。
     */
    lastLearnedAt?: Record<string, number>;
    /**
     * 读盘成功标志（loadCorpusOverrides 产物，2027-01-01 审计 P1）：
     * false = 读取/解析失败（调用方不得把空覆盖整文件写回，否则清空 user/learned）；
     * true/缺省 = 正常（文件不存在也按空覆盖 ok）。
     */
    loadOk?: boolean;
}

/** 学习节流窗口：同一本书同一题材 12 小时内不重复调 LLM 策展（每本书各学一次） */
export const CORPUS_LEARN_THROTTLE_MS = 12 * 60 * 60 * 1000;

/**
 * 构造学习节流键（每本书每题材各学一次）。
 *
 * 有 bookId 时用 `genreId::bookId`；无 bookId 时退回旧键 `genreId`（兼容旧调用/旧文件）。
 *
 * @param genreId - 题材 id
 * @param bookId - 书籍 id（可选）
 * @returns 节流键
 * @example
 * ```ts
 * buildCorpusLearnKey('cultivation', 'kb_123'); // 'cultivation::kb_123'
 * ```
 */
export function buildCorpusLearnKey(genreId: string, bookId?: string): string {
    return bookId ? `${genreId}::${bookId}` : genreId;
}

/**
 * 判断某题材（某本书）是否仍在学习节流窗口内。
 *
 * @param lastLearnedAt - 覆盖层里的 lastLearnedAt 映射
 * @param genreId - 题材 id
 * @param now - 当前时间戳（默认 Date.now()）
 * @param bookId - 书籍 id（给了就按 `genreId::bookId` 查，不同书互不阻塞）
 * @returns true = 窗口内应跳过学习
 * @example
 * ```ts
 * isCorpusLearnThrottled({ 'cultivation::kb_1': Date.now() - 1000 }, 'cultivation', Date.now(), 'kb_1'); // true
 * isCorpusLearnThrottled({ 'cultivation::kb_1': Date.now() - 1000 }, 'cultivation', Date.now(), 'kb_2'); // false
 * ```
 */
export function isCorpusLearnThrottled(
    lastLearnedAt: Record<string, number> | undefined,
    genreId: string,
    now: number = Date.now(),
    bookId?: string,
): boolean {
    // 仅查「书 × 题材」键：旧文件的 `genreId` 键不参与节流（否则会挡住新书）；
    // 旧键在下次学习/写回时自然被 markCorpusLearned 合并保留，不影响兼容。
    const last = lastLearnedAt?.[buildCorpusLearnKey(genreId, bookId)];
    if (typeof last !== 'number' || !Number.isFinite(last) || last <= 0) return false;
    return now - last < CORPUS_LEARN_THROTTLE_MS;
}

/**
 * 记录某题材（某本书）的学习时间（返回新的 lastLearnedAt 映射，不修改入参）。
 *
 * @param lastLearnedAt - 已有映射
 * @param genreId - 题材 id
 * @param now - 时间戳
 * @param bookId - 书籍 id（给了就写 `genreId::bookId` 键）
 * @returns 新映射
 * @example
 * ```ts
 * markCorpusLearned({}, 'cultivation', 123, 'kb_1'); // { 'cultivation::kb_1': 123 }
 * ```
 */
export function markCorpusLearned(
    lastLearnedAt: Record<string, number> | undefined,
    genreId: string,
    now: number = Date.now(),
    bookId?: string,
): Record<string, number> {
    return { ...(lastLearnedAt ?? {}), [buildCorpusLearnKey(genreId, bookId)]: now };
}

/**
 * 把用户层的新增/删除应用到桶（AR77 缺陷 360：user 层编辑）。
 *
 * @param buckets - 当前 user 层桶
 * @param op - 操作：add（新增/覆盖同名）或 remove（删除）
 * @returns 新桶（不修改入参）
 * @example
 * ```ts
 * applyUserCorpusEdit({}, { kind: 'race', op: 'add', name: '龙裔' }); // { races: [{name:'龙裔', source:'user'}] }
 * ```
 */
export function applyUserCorpusEdit(
    buckets: Partial<GenreCorpusBuckets> | undefined,
    op: { kind: LearnedCorpusCandidate['kind']; op: 'add' | 'remove'; name: string; note?: string },
): Partial<GenreCorpusBuckets> {
    const bucketOfKind: Record<LearnedCorpusCandidate['kind'], keyof GenreCorpusBuckets> = {
        race: 'races',
        powerTier: 'powerTiers',
        faction: 'factions',
        artifact: 'artifacts',
        technique: 'techniques',
    };
    const field = bucketOfKind[op.kind];
    const next: Partial<GenreCorpusBuckets> = { ...(buckets ?? {}) };
    const list = [...(next[field] ?? [])];
    const name = op.name.trim();
    if (!name) return next;
    if (op.op === 'remove') {
        next[field] = list.filter(e => e.name !== name);
        return next;
    }
    const entry: GenreCorpusEntry = { name, source: 'user', ...(op.note ? { note: op.note } : {}) };
    const idx = list.findIndex(e => e.name === name);
    if (idx >= 0) list[idx] = entry;
    else list.push(entry);
    next[field] = list;
    return next;
}

/**
 * 撤销某题材 learned 层的单个条目（AR77 缺陷 360：一键撤销学到的词）。
 *
 * @param learned - learned 层映射
 * @param genreId - 题材 id
 * @param kind - 子表类别
 * @param name - 词条名
 * @returns 新 learned 映射（不修改入参）
 * @example
 * ```ts
 * undoLearnedCorpusEntry(learned, 'cultivation', 'race', '巨人');
 * ```
 */
export function undoLearnedCorpusEntry(
    learned: Record<string, Partial<GenreCorpusBuckets>>,
    genreId: string,
    kind: LearnedCorpusCandidate['kind'],
    name: string,
): Record<string, Partial<GenreCorpusBuckets>> {
    const bucketOfKind: Record<LearnedCorpusCandidate['kind'], keyof GenreCorpusBuckets> = {
        race: 'races',
        powerTier: 'powerTiers',
        faction: 'factions',
        artifact: 'artifacts',
        technique: 'techniques',
    };
    const field = bucketOfKind[kind];
    const next: Record<string, Partial<GenreCorpusBuckets>> = { ...learned };
    const prev = next[genreId];
    if (!prev || !Array.isArray(prev[field])) return next;
    next[genreId] = { ...prev, [field]: prev[field].filter(e => e.name !== name) };
    return next;
}

/** 五张子表的通用桶形态 */
export interface GenreCorpusBuckets {
    races: GenreCorpusEntry[];
    powerTiers: GenreCorpusEntry[];
    factions: GenreCorpusEntry[];
    artifacts: GenreCorpusEntry[];
    techniques: GenreCorpusEntry[];
}

/** 学习候选（来自 worldbuilding 条目 + LLM 策展结果） */
export interface LearnedCorpusCandidate {
    /** 名词 */
    name: string;
    /** 拟归入的子表类别 */
    kind: 'race' | 'powerTier' | 'faction' | 'artifact' | 'technique';
    /** 来源书名 */
    fromBook?: string;
    /** 原文出现次数（置信参考） */
    count?: number;
    /** LLM 策展置信度（0-1） */
    confidence?: number;
    /** 召回来源（2027-01-01 多信号）：keyword=题材语料/关键词命中；mined=高频串挖掘 */
    origin?: 'keyword' | 'mined';
    /** 跨章出现数（多信号：只在 1 章出现更像本书专名，跨多章出现更像通用术语） */
    chapterCount?: number;
    /** 原文总章数（用于归一化章节覆盖度） */
    totalChapters?: number;
    /**
     * 来源题材语料的原始 kind（2027-01-01 审计 P2）：technique 与 powerTier 在
     * worldbuilding 都归 magic_system，学习时优先用它还原桶，避免类别往返漂移。
     */
    sourceKind?: 'race' | 'powerTier' | 'faction' | 'artifact' | 'technique';
}

/**
 * 学习准入的多信号判据（2027-01-01 用户要求：不能只用单一置信度）：
 *
 * 旧实现是 `confidence >= 0.7` 一刀切——一个数决定一切。
 * 现在改为**四路信号加权**（每路 0–1，语义判断仍由 LLM 的 kind 给出，这里只决定「够不够格入库」）：
 *
 * 1. `confidence`（LLM 策展置信度，0–1）× 0.40
 * 2. `frequency`（出现次数对数归一：`min(1, log10(1+count)/2)`，1 次≈0.15，10 次≈0.52，100 次≈1.0）× 0.25
 * 3. `coverage`（跨章覆盖：`chapterCount / min(totalChapters, 20)`，至少 1 章给 0.1 保底）× 0.20
 * 4. `provenance`（召回来源：keyword=1.0 因为它在题材语料/关键词白名单里；mined=0.5 需要更强证据）× 0.15
 *
 * 综合分 ≥ `CORPUS_LEARN_ADMIT_SCORE`（0.62）才准入；
 * 若 LLM 置信度 < 0.45 直接拒（模型自己也拿不准的不硬塞）。
 * 这样「高置信但只出现 1 次且是挖掘来的」不会入库，
 * 「中等置信但出现 100 次、跨 5 章、来自语料召回」也能入库——不再由单一数字拍板。
 */
export const CORPUS_LEARN_ADMIT_SCORE = 0.62;

/** 学习准入阈值（旧单一置信度口径，保留导出用于向后兼容/测试基线） */
export const CORPUS_LEARN_MIN_CONFIDENCE = 0.7;

/** LLM 置信度硬下限：低于此值直接拒（多信号也救不回来） */
export const CORPUS_LEARN_HARD_FLOOR = 0.45;

/** 多信号准入分解（可观测/可测试） */
export interface CorpusLearnSignalBreakdown {
    /** 综合分 0–1 */
    score: number;
    /** LLM 置信度信号 */
    confidence: number;
    /** 频次信号 */
    frequency: number;
    /** 跨章覆盖信号 */
    coverage: number;
    /** 来源信号 */
    provenance: number;
}

/**
 * 计算学习候选的多信号综合分（不修改入参）。
 *
 * @param c - 学习候选（需 confidence / count / chapterCount / totalChapters / origin）
 * @returns 分项与综合分
 * @example
 * ```ts
 * const sig = scoreLearnCandidate({ name: '紫府', kind: 'powerTier', confidence: 0.85, count: 176, chapterCount: 8, totalChapters: 20, origin: 'keyword' });
 * sig.score; // ≈ 0.86
 * ```
 */
export function scoreLearnCandidate(c: LearnedCorpusCandidate): CorpusLearnSignalBreakdown {
    const confidence = Math.max(0, Math.min(1, Number(c.confidence) || 0));
    // 缺字段时取中性值（0.5）：旧调用只传 confidence 也能算分，但「只有置信度」拿不到高分
    const count = c.count === undefined ? undefined : Math.max(0, Number(c.count) || 0);
    const frequency = count === undefined
        ? 0.5
        : Math.min(1, Math.log10(1 + count) / 2);
    const chapters = c.chapterCount === undefined ? undefined : Math.max(0, Number(c.chapterCount) || 0);
    const total = Math.max(0, Number(c.totalChapters) || 0);
    const coverage = chapters === undefined
        ? 0.5
        : chapters <= 0
            ? 0.1
            : Math.min(1, chapters / Math.max(1, Math.min(total || chapters, 20)));
    // 来源：keyword（题材语料/关键词命中）1.0 > 缺省 0.7 > mined（高频串挖掘）0.5
    const provenance = c.origin === 'mined' ? 0.5 : c.origin === 'keyword' ? 1 : 0.7;
    const score = confidence * 0.4 + frequency * 0.25 + coverage * 0.2 + provenance * 0.15;
    return {
        score: Math.round(score * 1000) / 1000,
        confidence: Math.round(confidence * 1000) / 1000,
        frequency: Math.round(frequency * 1000) / 1000,
        coverage: Math.round(coverage * 1000) / 1000,
        provenance,
    };
}

/**
 * 多信号准入判决（不修改入参）。
 *
 * 准入条件：`confidence >= CORPUS_LEARN_HARD_FLOOR` 且 `score >= CORPUS_LEARN_ADMIT_SCORE`。
 *
 * @param c - 学习候选
 * @returns 是否准入与信号分解
 * @example
 * ```ts
 * const { admitted } = admitLearnCandidate({ name: '紫府', kind: 'powerTier', confidence: 0.85, count: 176, chapterCount: 8, totalChapters: 20, origin: 'keyword' });
 * admitted; // true
 * ```
 */
export function admitLearnCandidate(c: LearnedCorpusCandidate): { admitted: boolean; signals: CorpusLearnSignalBreakdown } {
    // 2027-01-01 审计 P2：旧实现用 scoreLearnCandidate 返回的**四舍五入**值比较，
    // 原始 0.4496 会被舍入成 0.45 通过硬下限。这里用未舍入的原始值判，返回值再舍入。
    const rawConfidence = Math.max(0, Math.min(1, Number(c.confidence) || 0));
    const signals = scoreLearnCandidate(c);
    const admitted = rawConfidence >= CORPUS_LEARN_HARD_FLOOR && signals.score >= CORPUS_LEARN_ADMIT_SCORE;
    return { admitted, signals };
}

/** 单词条最大长度（超过 8 字多半是短语/句子，不是术语） */
const MAX_TERM_LENGTH = 8;

/** 空桶 */
function emptyBuckets(): GenreCorpusBuckets {
    return { races: [], powerTiers: [], factions: [], artifacts: [], techniques: [] };
}

/**
 * 取一个题材的「学习后」有效语料（AR77 缺陷 357）。
 *
 * 合并顺序：builtin（传入）→ learned → user（后者覆盖前者的同名条目）。
 * 不做原地修改——返回新对象，调用方安全。
 *
 * @param builtin - 内置语料（可为 undefined）
 * @param learned - 学习层桶（可为 undefined）
 * @param user - 用户层桶（可为 undefined）
 * @returns 合并后的语料（若三者都没有，返回 undefined）
 * @example
 * ```ts
 * const merged = mergeCorpusWithOverrides(builtin, overrides.learned['fantasy'], overrides.user['fantasy']);
 * merged?.races.some(r => r.name === '龙裔'); // 学到的条目进入语料
 * ```
 */
export function mergeCorpusWithOverrides(
    builtin: GenreCorpus | undefined,
    learned?: Partial<GenreCorpusBuckets>,
    user?: Partial<GenreCorpusBuckets>,
): GenreCorpus | undefined {
    if (!builtin && !learned && !user) return undefined;
    // 2027-01-01 修：旧实现只浅拷贝数组（`[...builtin.races]`），数组里的条目对象
    // 与内置 JSON 共享引用；`Object.assign(prev, e)` 会把 learned/user 的 source/fromBook
    // 写进内置条目本身 → 之后所有 `getCorpus()`（甚至 resetInstance 后）都以为内置词是
    // 「学到的」，且撤销/用户编辑会污染全局内置语料。这里逐条深拷贝条目。
    const cloneEntries = (list: GenreCorpusEntry[] | undefined): GenreCorpusEntry[] =>
        (list ?? []).map(e => ({
            ...e,
            ...(e.aliases ? { aliases: [...e.aliases] } : {}),
        }));
    const base: GenreCorpus = builtin
        ? {
            ...builtin,
            races: cloneEntries(builtin.races),
            powerTiers: cloneEntries(builtin.powerTiers),
            factions: cloneEntries(builtin.factions),
            artifacts: cloneEntries(builtin.artifacts),
            techniques: cloneEntries(builtin.techniques),
            detectorSignals: [...(builtin.detectorSignals ?? [])],
        }
        : { genreId: '', displayName: '', version: 1, races: [], powerTiers: [], factions: [], artifacts: [], techniques: [], detectorSignals: [] };

    const mergeBucket = (field: keyof GenreCorpusBuckets, extra: Partial<GenreCorpusBuckets> | undefined): void => {
        if (!extra) return;
        const incoming = extra[field];
        if (!Array.isArray(incoming) || incoming.length === 0) return;
        const list = base[field];
        const byName = new Map(list.map(e => [e.name, e]));
        for (const e of incoming) {
            if (!e || !e.name) continue;
            const prev = byName.get(e.name);
            if (prev) {
                // 同名：保留已有字段，覆盖来源与备注（后层优先）
                Object.assign(prev, e);
            } else {
                const cloned = { ...e, ...(e.aliases ? { aliases: [...e.aliases] } : {}) };
                list.push(cloned);
                // 2027-01-01 审计 P2：旧实现 byName.set(e.name, e) 指向入参对象——
                // 同桶重名时第二次 Object.assign(prev,e) 会原地下写入参（learned/user）。
                byName.set(e.name, cloned);
            }
        }
    };

    for (const field of ['races', 'powerTiers', 'factions', 'artifacts', 'techniques'] as const) {
        mergeBucket(field, learned);
        mergeBucket(field, user);
    }
    return base;
}

/**
 * 把 LLM 策展后的候选过滤成可入库条目（AR77 缺陷 357；2027-01-01 多信号准入）。
 *
 * 门槛分三层（语义判断在 LLM 策展阶段完成，这里只做机械与信号判定）：
 * 1. 硬底线：长度 2–8、非内置已有、非已学过、kind 合法；
 * 2. 硬底线：LLM 置信度 ≥ CORPUS_LEARN_HARD_FLOOR（0.45）；
 * 3. 多信号综合分 `scoreLearnCandidate(c).score ≥ CORPUS_LEARN_ADMIT_SCORE`（0.62）
 *    —— 置信度 × 0.40 + 频次 × 0.25 + 跨章覆盖 × 0.20 + 来源 × 0.15。
 *
 * 注意：只传 `confidence`（旧调用/旧测试）时，频次/覆盖/来源取中性 0.5/0.5/0.7，
 * 综合分 = 0.4c + 0.125 + 0.1 + 0.105 = 0.4c + 0.33；c=0.85 → 0.67 准入，c=0.3 → 拒。
 *
 * @param candidates - 策展后的候选（含 kind/confidence，可选 count/chapterCount/origin）
 * @param builtin - 内置语料（用于跳过已存在的词）
 * @param existingLearned - 已有学习层（用于去重）
 * @returns 可入库的新条目（按 kind 分桶）
 * @example
 * ```ts
 * const fresh = filterLearnableCandidates(
 *   [{ name: '龙裔', kind: 'race', confidence: 0.85 }],
 *   builtin, learned,
 * );
 * fresh.races.length; // 1
 * ```
 */
export function filterLearnableCandidates(
    candidates: readonly LearnedCorpusCandidate[],
    builtin: GenreCorpus | undefined,
    existingLearned?: Partial<GenreCorpusBuckets>,
): GenreCorpusBuckets {
    const out = emptyBuckets();
    const builtinNames = new Set<string>();
    if (builtin) {
        for (const field of ['races', 'powerTiers', 'factions', 'artifacts', 'techniques'] as const) {
            for (const e of builtin[field] ?? []) if (e?.name) builtinNames.add(e.name);
        }
    }
    const bucketOfKind: Record<LearnedCorpusCandidate['kind'], keyof GenreCorpusBuckets> = {
        race: 'races',
        powerTier: 'powerTiers',
        faction: 'factions',
        artifact: 'artifacts',
        technique: 'techniques',
    };
    const seen = new Set<string>();
    for (const c of candidates) {
        if (!c || !c.name) continue;
        const name = c.name.trim();
        if (name.length < 2 || name.length > MAX_TERM_LENGTH) continue;
        if (builtinNames.has(name)) continue;
        // 多信号准入（2027-01-01：不再只靠单一 confidence）
        const { admitted } = admitLearnCandidate(c);
        if (!admitted) continue;
        // 2027-01-01：有原始语料 kind 时优先用它（technique 还原），否则用 LLM 判的 kind
        const bucket = bucketOfKind[c.sourceKind ?? c.kind];
        if (!bucket) continue;
        const key = `${bucket}:${name}`;
        if (seen.has(key)) continue;
        // 已学过的同名条目：跳过（不覆盖用户手工条目）
        const prev = existingLearned?.[bucket]?.find(e => e.name === name);
        if (prev) continue;
        seen.add(key);
        out[bucket].push({
            name,
            source: 'learned',
            fromBook: c.fromBook,
            count: c.count,
            learnedAt: Date.now(),
        });
    }
    return out;
}

/**
 * 把新学到的条目并入已有学习层（返回新对象，不修改入参）。
 *
 * @param existing - 已有学习层（genreId → 桶）
 * @param genreId - 题材 id
 * @param incoming - 新条目（filterLearnableCandidates 的产物）
 * @returns 合并后的新学习层
 * @example
 * ```ts
 * const next = mergeLearnedIntoOverrides(existing.learned, 'fantasy', fresh);
 * ```
 */
export function mergeLearnedIntoOverrides(
    existing: Record<string, Partial<GenreCorpusBuckets>>,
    genreId: string,
    incoming: GenreCorpusBuckets,
): Record<string, Partial<GenreCorpusBuckets>> {
    const next: Record<string, Partial<GenreCorpusBuckets>> = { ...existing };
    const prev = next[genreId] ?? {};
    const merged: Partial<GenreCorpusBuckets> = { ...prev };
    for (const field of ['races', 'powerTiers', 'factions', 'artifacts', 'techniques'] as const) {
        const add = incoming[field];
        if (!Array.isArray(add) || add.length === 0) continue;
        const list = [...(merged[field] ?? [])];
        const names = new Set(list.map(e => e.name));
        for (const e of add) {
            if (!names.has(e.name)) {
                list.push(e);
                names.add(e.name);
            }
        }
        merged[field] = list;
    }
    next[genreId] = merged;
    return next;
}

/**
 * 读取 vault 的语料覆盖层（`_config/genre-corpus-overrides.json`）。
 *
 * 文件不存在/解析失败都返回空覆盖（不抛错、不写盘）。
 *
 * @param readText - 读文本函数（vault 路径 → 文本或 null）
 * @param path - 覆盖层文件路径
 * @returns 覆盖层内容（空对象兜底）
 * @example
 * ```ts
 * const ov = await loadCorpusOverrides((p) => fs.read(p), '写作知识库/_config/genre-corpus-overrides.json');
 * ```
 */
export async function loadCorpusOverrides(
    readText: (path: string) => Promise<string | null>,
    path: string,
): Promise<GenreCorpusOverridesFile> {
    // 2027-01-01（审计 P1）：读/解析失败必须与「文件不存在」区分——
    // 旧实现两者都返回空覆盖，调用方随后整文件写回会把 user 层和旧 learned 层清空。
    // 现在：文件不存在返回空覆盖 + ok=true（正常首次）；读失败/坏 JSON 返回 ok=false，
    // 调用方（调度器学习）看到 ok=false 必须放弃本次写盘。
    const empty = (): GenreCorpusOverridesFile & { loadOk: boolean } => ({
        version: 1, updatedAt: 0, learned: {}, user: {}, lastLearnedAt: {}, loadOk: true,
    });
    try {
        const raw = await readText(path);
        if (!raw) return empty();
        const parsed = JSON.parse(raw) as Partial<GenreCorpusOverridesFile>;
        return {
            version: 1,
            updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
            learned: parsed.learned && typeof parsed.learned === 'object' ? parsed.learned : {},
            user: parsed.user && typeof parsed.user === 'object' ? parsed.user : {},
            lastLearnedAt: parsed.lastLearnedAt && typeof parsed.lastLearnedAt === 'object' ? parsed.lastLearnedAt : {},
            loadOk: true,
        };
    } catch (e) {
        log.warn('[GenreCorpusLearner] 读取覆盖层失败（放弃本次写盘，不覆盖磁盘）:', e);
        const fallback = empty();
        fallback.loadOk = false;
        return fallback;
    }
}

/**
 * 保存语料覆盖层（整体写回）。
 *
 * @param writeText - 写文本函数（路径 + 内容 → Promise）
 * @param path - 覆盖层文件路径
 * @param data - 覆盖层内容
 * @returns 是否成功
 * @example
 * ```ts
 * await saveCorpusOverrides((p, c) => fs.write(p, c), path, nextOverrides);
 * ```
 */
export async function saveCorpusOverrides(
    writeText: (path: string, content: string) => Promise<void>,
    path: string,
    data: GenreCorpusOverridesFile,
): Promise<boolean> {
    try {
        const content = JSON.stringify({ ...data, version: 1, updatedAt: Date.now() }, null, 2);
        await writeText(path, content);
        return true;
    } catch (e) {
        log.warn('[GenreCorpusLearner] 保存覆盖层失败（忽略）:', e);
        return false;
    }
}

/**
 * 把 worldbuilding 的类别映射到语料子表 kind（AR77 缺陷 357）。
 *
 * worldbuilding 的 10 个类别里，只有 5 个能进题材语料：
 * race → race、magic_system → powerTier、organization → faction、
 * technology → artifact；其余（geography/history/...）返回 null（不进语料）。
 *
 * @param category - worldbuilding 类别
 * @returns 语料 kind 或 null
 * @example
 * ```ts
 * mapWorldbuildingCategoryToCorpusKind('race'); // 'race'
 * mapWorldbuildingCategoryToCorpusKind('geography'); // null
 * ```
 */
export function mapWorldbuildingCategoryToCorpusKind(
    category: string,
): LearnedCorpusCandidate['kind'] | null {
    switch (category) {
        case 'race': return 'race';
        case 'magic_system': return 'powerTier';
        case 'organization': return 'faction';
        case 'technology': return 'artifact';
        default: return null;
    }
}
