/**
 * corpus-retriever.ts — 语料库关键词检索（向量可用时的兜底基线）
 *
 * 关键词/标签命中是基线（不依赖 embedding 也能工作）；调用方传入 `query.vector`
 * 且条目带 `entry.vector` 时，叠加余弦相似度（权重低于精确标签，高于泛关键词）。
 * 向量缺失或维度不一致一律退化到关键词，不报错。
 */
import { extractKeywordTokens } from '@/shared/keyword-tokens';
import type { CorpusEntry, CorpusHit, CorpusQuery } from './corpus-types';

/**
 * 拼装用于向量化的查询文本（场景类型 + 目标 + 大纲 + 已有正文）。
 *
 * 与关键词检索的取词口径保持一致：各段去空后用换行连接，并截断到 800 字符，
 * 避免把整章正文塞进 embedding 请求。
 *
 * @param parts - 查询组成的各段文本
 * @returns 非空查询文本；全空时返回空串
 * @example
 * buildCorpusQueryText({ sceneType: '战斗', objective: '主角第一次反击' });
 */
export function buildCorpusQueryText(parts: {
    sceneType?: string;
    objective?: string;
    outline?: string;
    text?: string;
}): string {
    return [parts.sceneType, parts.objective, parts.outline, parts.text]
        .map((part) => (part || '').trim())
        .filter((part) => part.length > 0)
        .join('\n')
        .slice(0, 800);
}

/**
 * 检索语料。
 *
 * @param entries - 启用条目
 * @param query - 查询条件
 * @returns 按分数降序的命中；无相关命中时返回空数组（不做无关兜底）
 * @example
 * retrieveCorpus(entries, { sceneType: '战斗', objective: '主角第一次反击' });
 */
export function retrieveCorpus(entries: readonly CorpusEntry[], query: CorpusQuery): CorpusHit[] {
    const topN = Math.max(1, Math.min(query.topN ?? 3, 20));
    const queryText = [query.objective, query.text, query.sceneType].filter(Boolean).join(' ');
    const tokens = extractKeywordTokens(queryText);
    const tokenSet = new Set(tokens.map((token) => token.toLowerCase()));
    const queryVector = Array.isArray(query.vector) && query.vector.length > 0 ? query.vector : undefined;

    const scored: CorpusHit[] = [];
    for (const entry of entries) {
        if (query.kind && entry.kind !== query.kind) continue;
        if (query.genreId && entry.genreIds.length > 0 && !entry.genreIds.includes(query.genreId)) continue;
        const score = scoreEntry(entry, tokenSet, query)
            + (queryVector ? semanticScore(entry, queryVector) : 0);
        if (score <= 0) continue;
        scored.push({
            entry,
            score,
            citation: {
                book: '语料库',
                dimension: `corpus:${entry.kind}`,
                score: Math.min(1, score / 20),
                excerpt: entry.summary.slice(0, 60),
            },
        });
    }

    return scored.sort((a, b) => b.score - a.score || b.entry.quality - a.entry.quality).slice(0, topN);
}

/**
 * 语义加分：余弦相似度 ≥ 0.45 才计分（低于阈值视为噪声），满分 6。
 *
 * 6 分刻意低于单个「场景类型命中 8」，保证语义只做「关键词之外的第二信号」，
 * 不会压过作者显式打的标签；同分时检索按 quality 决胜。
 */
function semanticScore(entry: CorpusEntry, queryVector: readonly number[]): number {
    const vector = entry.vector;
    if (!Array.isArray(vector) || vector.length === 0 || vector.length !== queryVector.length) return 0;
    let dot = 0;
    let ownNorm = 0;
    let queryNorm = 0;
    for (let i = 0; i < vector.length; i += 1) {
        dot += vector[i] * queryVector[i];
        ownNorm += vector[i] * vector[i];
        queryNorm += queryVector[i] * queryVector[i];
    }
    if (ownNorm === 0 || queryNorm === 0) return 0;
    const similarity = dot / (Math.sqrt(ownNorm) * Math.sqrt(queryNorm));
    return similarity >= 0.45 ? Math.round(similarity * 6) : 0;
}

function scoreEntry(entry: CorpusEntry, tokenSet: ReadonlySet<string>, query: CorpusQuery): number {
    let score = 0;
    if (query.sceneType && entry.tags.some((tag) => tag.includes(query.sceneType as string))) score += 8;
    if (query.tags?.length) {
        for (const tag of query.tags) {
            if (entry.tags.some((entryTag) => entryTag.includes(tag))) score += 4;
        }
    }
    const haystack = `${entry.title} ${entry.summary} ${entry.tags.join(' ')}`.toLowerCase();
    for (const token of tokenSet) {
        if (token.length >= 2 && haystack.includes(token)) score += 3;
    }
    return score;
}
