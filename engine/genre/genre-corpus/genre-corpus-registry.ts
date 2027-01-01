/**
 * genre-corpus-registry.ts — 题材语料库注册表（AR77 缺陷 353）
 *
 * 职责：
 * - 加载内置题材语料（`*.corpus.json`）：cultivation / fantasy / mystery_occult
 * - 按 genreId 取语料；把 5 个子表（races / powerTiers / factions / artifacts / techniques）
 *   打平成「名词 + 类别」列表，供召回与 prompt 参照
 * - 提供 `allDetectorSignals()` 给识别器打分
 *
 * 纯数据模块（不依赖 LLM / UI / 文件系统），可被 worker / engine / shared 引用。
 * 扩展方式：新增一个 `xxx.corpus.json` + 在本文件 import 并注册；
 * 或运行时 `registerCorpus()` 覆盖（用户自定义题材语料）。
 */

import type { GenreCorpus, GenreCorpusEntry } from './corpus-types';
import { mergeCorpusWithOverrides, type GenreCorpusBuckets } from './genre-corpus-learner';
import cultivationCorpus from './cultivation.corpus.json';
import fantasyCorpus from './fantasy.corpus.json';
import mysteryOccultCorpus from './mystery_occult.corpus.json';
import wuxiaCorpus from './wuxia.corpus.json';
import scifiCorpus from './scifi.corpus.json';
import urbanCorpus from './urban.corpus.json';
import historyCorpus from './history.corpus.json';
import militaryCorpus from './military.corpus.json';
import romanceCorpus from './romance.corpus.json';
import mysteryCorpus from './mystery.corpus.json';

/** 打平后的语料条目（带所属类别，供召回/prompt） */
export interface GenreCorpusTerm {
    /** 名词 */
    name: string;
    /** 所属类别 */
    kind: 'race' | 'powerTier' | 'faction' | 'artifact' | 'technique';
    /** 术语说明（给 LLM 参照） */
    note?: string;
    /** 上级 / 父级 */
    parent?: string;
    /** 层级顺序（境界阶梯） */
    order?: number;
    /** 别名/别称（2027-01-01：供 worldbuilding 召回补别名命中） */
    aliases?: string[];
}

const BUILTIN_CORPORA: GenreCorpus[] = [
    cultivationCorpus,
    fantasyCorpus,
    mysteryOccultCorpus,
    wuxiaCorpus,
    scifiCorpus,
    urbanCorpus,
    historyCorpus,
    militaryCorpus,
    romanceCorpus,
    mysteryCorpus,
];

/** 类别 → 语料子表字段 */
const KIND_FIELDS: Array<[GenreCorpusTerm['kind'], keyof Pick<GenreCorpus, 'races' | 'powerTiers' | 'factions' | 'artifacts' | 'techniques'>]> = [
    ['race', 'races'],
    ['powerTier', 'powerTiers'],
    ['faction', 'factions'],
    ['artifact', 'artifacts'],
    ['technique', 'techniques'],
];

/**
 * 题材 id 别名映射（AR77 缺陷 354）：
 * 系统里有两套 genreId ——
 * - 题材语料/拆解框架（genre-detector / genre-presets）：cultivation / fantasy / mystery_occult / wuxia…
 * - 知识库 GenreConfig（webnovel-knowledge-base）：xuanhuan_xianxia / qihuan_xifang …
 *
 * 两者指同一题材时用别名查语料，避免「按知识库 id 查不到语料、按检测器 id 又查不到 GenreConfig」。
 */
const GENRE_ALIASES: Record<string, string> = {
    xuanhuan_xianxia: 'cultivation',
    xianxia: 'cultivation',
    xuanhuan: 'cultivation',
    qihuan_xifang: 'fantasy',
    xifang_qihuan: 'fantasy',
    western_fantasy: 'fantasy',
    mystery_occult: 'mystery_occult',
    kehuan_moshi: 'scifi',
    dushi_modern: 'urban',
    // 2027-01-01 审计 P1：知识库 GenreConfig 的其余主 genreId 漏映射，
    // 检测 generic 回退 kbBook.primaryGenre 后 getCorpus 返回 undefined（参照/召回全空）。
    gudai_yanqing: 'romance',
    xiandai_yanqing: 'romance',
    lishi_junshi: 'military',
    xuanyi_tuili: 'mystery_occult',
    // 知识库常见的子类/题材 id → 归属语料（只做参照/召回兜底）
    honghuang: 'cultivation',
    xuanyi: 'mystery_occult',
    lingyi_guiguai: 'mystery_occult',
    kesulu: 'mystery_occult',
    xingji_kehuan: 'scifi',
    jijia: 'scifi',
    youxi_jingji: 'scifi',
    zhongtian_qishi: 'fantasy',
    longqishi: 'fantasy',
    mofa_xueyuan: 'fantasy',
    yongzhe_mowang: 'fantasy',
    mozhe_wuxia: 'wuxia',
    quanmou_tianxia: 'history',
    jiakong_lishi: 'history',
    chuanzhengba: 'history',
};

/**
 * 把任意一套 genreId 归一到语料 id（未命中返回原 id）。
 *
 * @param genreId - 检测器或知识库风格的题材 id
 * @returns 语料 id
 */
export function normalizeGenreIdToCorpus(genreId: string): string {
    if (!genreId) return genreId;
    return GENRE_ALIASES[genreId] ?? genreId;
}

/** 题材语料注册表（单例） */
export class GenreCorpusRegistry {
    private static instance: GenreCorpusRegistry | null = null;
    private corpora: Map<string, GenreCorpus> = new Map();
    /** 学习层（AR77 缺陷 357）：genreId → 学到的条目桶 */
    private learned: Record<string, Partial<GenreCorpusBuckets>> = {};
    /** 用户层（AR77 缺陷 357）：genreId → 用户手工条目桶 */
    private user: Record<string, Partial<GenreCorpusBuckets>> = {};

    private constructor() {
        for (const c of BUILTIN_CORPORA) {
            if (c && c.genreId) this.corpora.set(c.genreId, c);
        }
    }

    /**
     * 取单例。
     *
     * @returns 题材语料注册表单例
     */
    static getInstance(): GenreCorpusRegistry {
        if (!GenreCorpusRegistry.instance) {
            GenreCorpusRegistry.instance = new GenreCorpusRegistry();
        }
        return GenreCorpusRegistry.instance;
    }

    /** 仅测试重置 */
    static resetInstance(): void {
        GenreCorpusRegistry.instance = null;
    }

    /**
     * 注册 / 覆盖一个题材语料。
     *
     * @param corpus - 题材语料
     */
    registerCorpus(corpus: GenreCorpus): void {
        if (!corpus || !corpus.genreId) return;
        this.corpora.set(corpus.genreId, { ...corpus });
    }

    /**
     * 设置学习层与用户层覆盖（AR77 缺陷 357）。
     *
     * 由启动期/学习完成后调用；`getCorpus` 会把它们并入内置语料。
     *
     * @param learned - 学习层（genreId → 桶）
     * @param user - 用户层（genreId → 桶）
     */
    setOverrides(
        learned: Record<string, Partial<GenreCorpusBuckets>>,
        user: Record<string, Partial<GenreCorpusBuckets>>,
    ): void {
        this.learned = learned && typeof learned === 'object' ? learned : {};
        this.user = user && typeof user === 'object' ? user : {};
    }

    /**
     * 取当前学习层（只读快照，供增量更新）。
     *
     * @returns 学习层对象
     */
    getLearnedOverrides(): Record<string, Partial<GenreCorpusBuckets>> {
        return this.learned;
    }

    /**
     * 取当前用户层（只读快照）。
     *
     * @returns 用户层对象
     */
    getUserOverrides(): Record<string, Partial<GenreCorpusBuckets>> {
        return this.user;
    }

    /**
     * 按 genreId 取语料（支持经别名归一；已并入学习层/用户层覆盖，AR77 缺陷 357）。
     *
     * @param genreId - 题材 id
     * @returns 题材语料；不存在返回 undefined
     */
    getCorpus(genreId: string): GenreCorpus | undefined {
        const id = normalizeGenreIdToCorpus(genreId);
        const builtin = this.corpora.get(genreId) ?? this.corpora.get(id);
        // 2027-01-01 审计 P2：同时存在归一键与原始键时合并两者（旧实现 ?? 只取一个，丢另一桶）。
        const pick = (map: Record<string, Partial<GenreCorpusBuckets>>): Partial<GenreCorpusBuckets> | undefined => {
            const a = map[id];
            const b = genreId !== id ? map[genreId] : undefined;
            if (!a) return b;
            if (!b) return a;
            const merged: Partial<GenreCorpusBuckets> = { ...a };
            for (const field of ['races', 'powerTiers', 'factions', 'artifacts', 'techniques'] as const) {
                const arrA = a[field];
                const arrB = b[field];
                if (!Array.isArray(arrB) || arrB.length === 0) continue;
                const list = Array.isArray(arrA) ? [...arrA] : [];
                const names = new Set(list.map(e => e.name));
                for (const e of arrB) if (e && e.name && !names.has(e.name)) { list.push(e); names.add(e.name); }
                merged[field] = list;
            }
            return merged;
        };
        const learned = pick(this.learned);
        const user = pick(this.user);
        if (!builtin && !learned && !user) return undefined;
        return mergeCorpusWithOverrides(builtin, learned, user);
    }

    /**
     * 所有已注册 genreId。
     *
     * @returns 题材 id 列表
     */
    listGenreIds(): string[] {
        return Array.from(this.corpora.keys());
    }

    /**
     * 把某题材语料的 5 个子表打平成条目列表（供召回 / prompt 参照）。
     *
     * @param genreId - 题材 id；不存在返回空数组
     * @returns 打平后的条目
     */
    listTerms(genreId: string): GenreCorpusTerm[] {
        const corpus = this.getCorpus(genreId);
        if (!corpus) return [];
        const out: GenreCorpusTerm[] = [];
        for (const [kind, field] of KIND_FIELDS) {
            const entries = corpus[field] ?? [];
            for (const e of entries) {
                if (!e || !e.name) continue;
                out.push({
                    name: e.name, kind, note: e.note, parent: e.parent, order: e.order,
                    ...(e.aliases && e.aliases.length > 0 ? { aliases: e.aliases } : {}),
                });
            }
        }
        return out;
    }

    /**
     * 某题材语料里出现过的全部「名词 + 别名」（去重，去空），用于 worldbuilding 召回。
     *
     * @param genreId - 题材 id
     * @returns 名词列表
     */
    listAllNames(genreId: string): string[] {
        const corpus = this.getCorpus(genreId);
        if (!corpus) return [];
        const set = new Set<string>();
        for (const [kind, field] of KIND_FIELDS) {
            void kind;
            const entries = corpus[field] ?? [];
            for (const e of entries) {
                if (e?.name) set.add(e.name);
                for (const a of e?.aliases ?? []) if (a) set.add(a);
            }
        }
        return Array.from(set);
    }

    /**
     * 某题材语料的全部识别信号词（含 detectorSignals 与五张子表的名词）。
     *
     * @param genreId - 题材 id
     * @returns 识别信号词列表（去重）
     */
    listSignalWords(genreId: string): string[] {
        const corpus = this.getCorpus(genreId);
        if (!corpus) return [];
        const set = new Set<string>();
        for (const s of corpus.detectorSignals ?? []) if (s && s.length >= 2) set.add(s);
        // 只用「名词本体」，不用别名（别名常是单字泛词：龙/人类/魔族 会污染打分）；
        // 且长度 >= 2（单字词在任何中文书里都高频）。
        for (const [kind, field] of KIND_FIELDS) {
            void kind;
            const entries = corpus[field] ?? [];
            for (const e of entries) if (e?.name && e.name.length >= 2) set.add(e.name);
        }
        return Array.from(set);
    }
}

/**
 * 按 parent 轮询取均衡的术语清单（2027-01-01 审计 P2）。
 *
 * 语料数组常按「体系块」排列（cultivation.powerTiers 前 22 条全是同一套境界），
 * 直接 slice 会让后几个体系的代表词永远进不了参照。
 *
 * @param entries - 某子表的全部条目
 * @param maxPerKind - 最多取多少个名字
 * @returns 均衡选取的名字列表
 */
function buildBalancedNames(entries: GenreCorpusEntry[], maxPerKind: number): string[] {
    const valid = entries.filter(e => e && e.name);
    if (valid.length <= maxPerKind) return valid.map(e => e.name);
    // 2027-01-01：先取「无 parent 的顶层条目」（如 fantasy 的 巨龙/精灵/地精/哥布林），
    // 留一部分名额给子类（如 五色龙/金属龙/宝石龙），再按 parent 轮询补齐。
    const roots = valid.filter(e => !e.parent).map(e => e.name);
    const childGroups = new Map<string, string[]>();
    for (const e of valid) {
        if (!e.parent) continue;
        const list = childGroups.get(e.parent) ?? [];
        list.push(e.name);
        childGroups.set(e.parent, list);
    }
    const picked: string[] = [];
    const rootQuota = childGroups.size > 0 ? Math.max(1, maxPerKind - Math.min(4, childGroups.size * 2)) : maxPerKind;
    for (const n of roots) {
        if (picked.length >= rootQuota || picked.length >= maxPerKind) break;
        picked.push(n);
    }
    const queues = Array.from(childGroups.values());
    let round = 0;
    while (picked.length < maxPerKind) {
        let added = false;
        for (const q of queues) {
            if (round < q.length && picked.length < maxPerKind) {
                picked.push(q[round]);
                added = true;
            }
        }
        if (!added) break;
        round += 1;
    }
    // roots 不足时用剩余的 roots 补齐
    if (picked.length < maxPerKind && roots.length > 0) {
        for (const n of roots) {
            if (picked.includes(n)) continue;
            if (picked.length >= maxPerKind) break;
            picked.push(n);
        }
    }
    return picked;
}

/**
 * 取某题材语料的「术语参照」摘要，供 LLM prompt 注入。
 *
 * 只给名词与类别标注（不注入整段说明），按 parent 轮询均衡取词，控制在 prompt 可承受长度内。
 *
 * @param genreId - 题材 id
 * @param maxPerKind - 每类最多取多少个名词
 * @returns 参照文本（无该题材语料时返回空串）
 * @example
 * ```ts
 * const ref = buildGenreCorpusReference('fantasy');
 * // 「种族：巨龙、精灵、地精、哥布林…；境界：魔法学徒、魔法师…」
 * ```
 */
export function buildGenreCorpusReference(genreId: string, maxPerKind = 12): string {
    const registry = GenreCorpusRegistry.getInstance();
    const corpus = registry.getCorpus(genreId);
    if (!corpus) return '';
    const groups: Array<[string, GenreCorpusEntry[]]> = [
        ['种族/物种', corpus.races ?? []],
        ['境界/等级', corpus.powerTiers ?? []],
        ['势力/组织', corpus.factions ?? []],
        ['器物/法宝', corpus.artifacts ?? []],
        ['功法/能力', corpus.techniques ?? []],
    ];
    const parts: string[] = [];
    for (const [label, entries] of groups) {
        // 2027-01-01 审计 P2：旧实现直接 slice(0,12) 取数组前 12 个——
        // cultivation.powerTiers 前 12 止于紫府（万象/元神/返虚全丢），
        // fantasy.races 前 12 止于青铜龙（精灵/地精/哥布林全丢）。
        // 改为「按 parent 分组轮询取代表」：每个体系/父类各取 1 个，保证覆盖多体系，
        // 再按出现顺序补足到 maxPerKind（不够时用剩余项补齐）。
        const names = buildBalancedNames(entries, maxPerKind);
        if (names.length > 0) parts.push(`${label}：${names.join('、')}`);
    }
    if (parts.length === 0) return '';
    return `题材语料（${corpus.displayName}）：${parts.join('；')}`;
}
