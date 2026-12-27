/**
 * alias-merge.ts — 别名归并计划与链式归并识别（AR77 缺陷 345）
 *
 * ## 为什么抽出来
 *
 * 「主名选择 + aliasToMain + resolve」在两条路径各写了一份：
 * - `CharacterDeconstructor.analyze()`（单块路径）
 * - `SchedulerSegmentIntegration.verifyCombinedCharacters()`（分段合并路径）
 *
 * 缺陷 345 的误并正出在这份共享逻辑的**链式归并**上。实测《莽荒纪》170 角色：
 *
 * | 归并对 | 判定 | 方向 |
 * |---|---|---|
 * | 北冥 ↔ 纪宁 | 同人（正确） | 北冥 → 纪宁 |
 * | 北冥 ↔ 厄孔至尊 | 误判（唯一证据句「我觉得就叫北冥至尊！」厄孔至尊连道） | 厄孔至尊 → 北冥 |
 *
 * 单看每条都是「直接判定」，但 `resolve()` 把 厄孔至尊 顺着 北冥 挂到了 纪宁
 * 的别名上（156 次的独立角色被并进 47058 次的主角）。这类**链式归并**
 *（loser 的 winner 自己又是 loser）必须对「loser ↔ 最终主名」再做一次直接
 * 复核——调用方通过 `findChained()` 取嫌疑列表，用 LLM 直接判定后再 `drop()`
 * 不通过的边，不能只凭传递性合并。
 *
 * ## 口径
 *
 * - 主名选择沿用缺陷 336/341：按独立出现次数（`standaloneCount`）比较，
 *   相同再看总次数（`appearanceOf`），再相同取字面更长的名字；
 * - `keepCharacter(name)` 与两条路径原有的过滤条件等价：
 *   「不在 aliasToMain 里（是独立角色）或是 resolve 后仍是自己的主名」。
 *
 * 纯函数模块，不依赖 Obsidian/engine，供 engine 各层复用。
 */

/**
 * 一条被采纳的别名归并对（shortName/longName 为 LLM 判定为同人的两个名字）。
 */
export interface AliasMergePair {
    /** 较短/候选名 */
    shortName: string;
    /** 较长/候选名 */
    longName: string;
}

/**
 * 链式归并嫌疑：`name → via → root`（via 自己又被并入 root）。
 */
export interface AliasChainSuspect {
    /** 被并名字（别名） */
    name: string;
    /** 它直接并入的名字（winner） */
    via: string;
    /** 沿 aliasToMain 走到的最终主名 */
    root: string;
}

/**
 * 别名归并计划（由 `buildAliasMergePlan` 生成）。
 */
export interface AliasMergePlan {
    /** 别名 → 直接主名 */
    aliasToMain: Map<string, string>;
    /** 所有 winner 的集合 */
    mainNameSet: Set<string>;
    /**
     * 沿 aliasToMain 找到最终主名（带环保护）。
     *
     * @param name - 角色名
     * @returns 最终主名（不存在映射时返回原名）
     */
    resolve(name: string): string;
    /**
     * 取链式归并嫌疑（winner 自己又是另一个 loser 的边）。
     *
     * @returns 嫌疑列表；`name`/`via`/`root` 见 {@link AliasChainSuspect}
     */
    findChained(): AliasChainSuspect[];
    /**
     * 该名字是否应保留为独立角色（与旧过滤表达式等价）。
     *
     * @param name - 角色名
     * @returns true = 保留
     */
    keepCharacter(name: string): boolean;
    /**
     * 丢弃一条链式归并（安全闸复核不通过时调用），并重建 mainNameSet。
     *
     * @param name - 被并名字（loser）
     */
    drop(name: string): void;
}

/**
 * 建立别名归并计划：选主名 + 构造 aliasToMain + 提供链式嫌疑查询。
 *
 * @param merges - 被采纳的归并对（已过滤 samePerson/confidence）
 * @param standaloneCount - 各名字的独立出现次数（缺陷 336/341；缺失时回退总次数）
 * @param appearanceOf - 各名字的出现次数（回退用）
 * @returns 归并计划
 */
export function buildAliasMergePlan(
    merges: ReadonlyArray<AliasMergePair>,
    standaloneCount: ReadonlyMap<string, number>,
    appearanceOf: ReadonlyMap<string, number>,
): AliasMergePlan {
    const aliasToMain = new Map<string, string>();
    for (const m of merges) {
        const shortStandalone = standaloneCount.get(m.shortName) ?? appearanceOf.get(m.shortName) ?? 0;
        const longStandalone = standaloneCount.get(m.longName) ?? appearanceOf.get(m.longName) ?? 0;
        const shortTotal = appearanceOf.get(m.shortName) ?? 0;
        const longTotal = appearanceOf.get(m.longName) ?? 0;
        const keepShort = shortStandalone !== longStandalone
            ? shortStandalone > longStandalone
            : (shortTotal !== longTotal ? shortTotal > longTotal : m.shortName.length >= m.longName.length);
        const loser = keepShort ? m.longName : m.shortName;
        const winner = keepShort ? m.shortName : m.longName;
        if (loser && winner && loser !== winner) aliasToMain.set(loser, winner);
    }

    const mainNameSet = new Set<string>(aliasToMain.values());

    const resolve = (name: string): string => {
        let cur = name;
        const seen = new Set<string>();
        while (aliasToMain.has(cur) && !seen.has(cur)) {
            seen.add(cur);
            cur = aliasToMain.get(cur)!;
        }
        return cur;
    };

    const findChained = (): AliasChainSuspect[] => {
        const out: AliasChainSuspect[] = [];
        for (const [name, via] of aliasToMain) {
            const root = resolve(via);
            if (root !== via && root !== name) out.push({ name, via, root });
        }
        return out;
    };

    const keepCharacter = (name: string): boolean =>
        !aliasToMain.has(name) || (mainNameSet.has(name) && resolve(name) === name);

    const drop = (name: string): void => {
        if (!aliasToMain.delete(name)) return;
        mainNameSet.clear();
        for (const winner of aliasToMain.values()) mainNameSet.add(winner);
    };

    return { aliasToMain, mainNameSet, resolve, findChained, keepCharacter, drop };
}
