/**
 * corpus-merge.ts — 语料条目的人工编辑与合并（纯函数）
 *
 * 合并只发生在「人工判断这两条是同一素材」时：保留最早条目的 id，其余 id 由调用方删除；
 * 文本拼接去重、来源与标签取并集、向量取质心。所有规则可测，不依赖 Obsidian。
 */
import type { CorpusEntry, CorpusKind } from './corpus-types';

/** 可人工编辑的字段（id / 来源 / 统计不由编辑修改） */
export interface CorpusEntryEdit {
    kind?: CorpusKind;
    title?: string;
    summary?: string;
    tags?: string[];
}

/** 去空、trim、去重（保序） */
function uniqueText(values: readonly string[]): string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const value of values) {
        const text = String(value ?? '').trim();
        if (!text || seen.has(text)) continue;
        seen.add(text);
        result.push(text);
    }
    return result;
}

/** 多条文本去重后用空行拼接；包含关系不处理（宁可重复也不丢信息） */
function joinTexts(values: readonly string[]): string {
    return uniqueText(values).join('\n\n');
}

/**
 * 应用人工编辑：只覆盖显式传入且非空的字段，未传字段保持原值。
 *
 * @param entry - 原条目
 * @param edit - 编辑内容
 * @returns 新条目（不修改入参）
 * @example
 * applyCorpusEdit(entry, { title: '雪夜追凶', tags: ['追凶', '雪夜'] });
 */
export function applyCorpusEdit(entry: CorpusEntry, edit: CorpusEntryEdit): CorpusEntry {
    const title = edit.title === undefined ? entry.title : edit.title.trim();
    const summary = edit.summary === undefined ? entry.summary : edit.summary.trim();
    const tags = edit.tags === undefined ? entry.tags : uniqueText(edit.tags);
    return {
        ...entry,
        kind: edit.kind ?? entry.kind,
        title: title || entry.title,
        summary,
        tags,
    };
}

/**
 * 合并多条语料：以最早创建的条目为基准，文本/标签/来源取并集，质量取最高，使用次数求和。
 *
 * 向量只有全部条目维度一致时才取质心，否则丢弃向量（检索自动退化到关键词）。
 *
 * @param entries - 待合并条目（调用方应保证至少 1 条）
 * @returns 合并后的条目；空数组返回 null
 * @example
 * const merged = mergeCorpusEntries([first, second]);
 * await store.upsertMany([merged]);
 * await store.remove(second.id);
 */
export function mergeCorpusEntries(entries: readonly CorpusEntry[]): CorpusEntry | null {
    if (entries.length === 0) return null;
    const ordered = [...entries].sort((a, b) => a.createdAt - b.createdAt);
    const base = ordered[0];
    const vectors = ordered.map((entry) => entry.vector).filter((vector): vector is number[] => Array.isArray(vector) && vector.length > 0);
    const dimension = vectors.length === ordered.length ? vectors[0].length : -1;
    const vector = dimension > 0 && vectors.every((item) => item.length === dimension)
        ? vectors[0].map((_, index) => vectors.reduce((sum, item) => sum + item[index], 0) / vectors.length)
        : undefined;
    return {
        ...base,
        title: base.title || ordered.find((entry) => entry.title)?.title || base.summary.slice(0, 24),
        summary: joinTexts(ordered.map((entry) => entry.summary)),
        sample: joinTexts(ordered.map((entry) => entry.sample)),
        tags: uniqueText(ordered.flatMap((entry) => entry.tags)),
        genreIds: uniqueText(ordered.flatMap((entry) => entry.genreIds)),
        sourceBookIds: uniqueText(ordered.flatMap((entry) => entry.sourceBookIds)),
        sourceVectorIds: uniqueText(ordered.flatMap((entry) => entry.sourceVectorIds)),
        quality: Math.max(...ordered.map((entry) => entry.quality)),
        usageCount: ordered.reduce((sum, entry) => sum + (entry.usageCount || 0), 0),
        createdAt: Math.min(...ordered.map((entry) => entry.createdAt)),
        disabled: ordered.every((entry) => entry.disabled === true) ? true : undefined,
        vector,
    };
}
