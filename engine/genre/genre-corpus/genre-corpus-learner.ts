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
     * genreId → 上次学习时间戳（AR77 缺陷 361：学习节流）。
     *
     * 同一题材在节流窗口（默认 12 小时）内不重复调 LLM 策展；
     * 缺失/非法时视为从未学过（允许学）。
     */
    lastLearnedAt?: Record<string, number>;
}

/** 学习节流窗口：同一题材 12 小时内不重复调 LLM 策展（AR77 缺陷 361） */
export const CORPUS_LEARN_THROTTLE_MS = 12 * 60 * 60 * 1000;

/**
 * 判断某题材是否仍在学习节流窗口内（AR77 缺陷 361）。
 *
 * @param lastLearnedAt - 覆盖层里的 lastLearnedAt 映射
 * @param genreId - 题材 id
 * @param now - 当前时间戳（默认 Date.now()）
 * @returns true = 窗口内应跳过学习
 * @example
 * ```ts
 * isCorpusLearnThrottled({ cultivation: Date.now() - 1000 }, 'cultivation'); // true
 * ```
 */
export function isCorpusLearnThrottled(
    lastLearnedAt: Record<string, number> | undefined,
    genreId: string,
    now: number = Date.now(),
): boolean {
    const last = lastLearnedAt?.[genreId];
    if (typeof last !== 'number' || !Number.isFinite(last) || last <= 0) return false;
    return now - last < CORPUS_LEARN_THROTTLE_MS;
}

/**
 * 记录某题材的学习时间（返回新的 lastLearnedAt 映射，不修改入参）。
 *
 * @param lastLearnedAt - 已有映射
 * @param genreId - 题材 id
 * @param now - 时间戳
 * @returns 新映射
 * @example
 * ```ts
 * markCorpusLearned({}, 'cultivation'); // { cultivation: <now> }
 * ```
 */
export function markCorpusLearned(
    lastLearnedAt: Record<string, number> | undefined,
    genreId: string,
    now: number = Date.now(),
): Record<string, number> {
    return { ...(lastLearnedAt ?? {}), [genreId]: now };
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
}

/** 学习准入阈值：低于此值不入语料（宁可少学，不可学歪） */
export const CORPUS_LEARN_MIN_CONFIDENCE = 0.7;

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
    const base: GenreCorpus = builtin
        ? { ...builtin, races: [...(builtin.races ?? [])], powerTiers: [...(builtin.powerTiers ?? [])], factions: [...(builtin.factions ?? [])], artifacts: [...(builtin.artifacts ?? [])], techniques: [...(builtin.techniques ?? [])], detectorSignals: [...(builtin.detectorSignals ?? [])] }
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
                list.push(e);
                byName.set(e.name, e);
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
 * 把 LLM 策展后的候选过滤成可入库条目（AR77 缺陷 357）。
 *
 * 只做机械门槛（置信度、长度、去重、去内置已有），语义判断在 LLM 策展阶段完成。
 *
 * @param candidates - 策展后的候选（含 kind/confidence）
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
        if (typeof c.confidence === 'number' && c.confidence < CORPUS_LEARN_MIN_CONFIDENCE) continue;
        const bucket = bucketOfKind[c.kind];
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
    try {
        const raw = await readText(path);
        if (!raw) return { version: 1, updatedAt: 0, learned: {}, user: {}, lastLearnedAt: {} };
        const parsed = JSON.parse(raw) as Partial<GenreCorpusOverridesFile>;
        return {
            version: 1,
            updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
            learned: parsed.learned && typeof parsed.learned === 'object' ? parsed.learned : {},
            user: parsed.user && typeof parsed.user === 'object' ? parsed.user : {},
            lastLearnedAt: parsed.lastLearnedAt && typeof parsed.lastLearnedAt === 'object' ? parsed.lastLearnedAt : {},
        };
    } catch (e) {
        log.warn('[GenreCorpusLearner] 读取覆盖层失败（按空覆盖处理，不覆盖磁盘）:', e);
        return { version: 1, updatedAt: 0, learned: {}, user: {}, lastLearnedAt: {} };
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
