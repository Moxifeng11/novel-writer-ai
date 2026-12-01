/**
 * corpus-builder.ts — 从知识库向量样本构建专属语料库
 *
 * 只读源样本，不修改 knowledge-vectors；按 `bookId + dimension + category + 样本哈希`
 * 去重，保证重复构建幂等。
 */
import { hashText } from '@/shared/canon-source';
import type { KnowledgeVectorSample } from '@/engine/knowledge-vector-store';
import type { CorpusEntry, CorpusKind } from './corpus-types';

/** 维度 → 语料类型 */
const DIMENSION_TO_KIND: Record<KnowledgeVectorSample['dimension'], CorpusKind | null> = {
    technique: 'trope',
    structure: 'scene-pattern',
    character: 'trope',
    foreshadow: 'hook',
    canon: 'technique',
    original: 'scene-pattern',
    style: null,
    rhythm: null,
};

/**
 * 构建语料条目。
 *
 * @param samples - 知识库向量样本
 * @param now - 时间戳（测试注入）
 * @returns 去重后的语料条目
 * @example
 * buildCorpusEntries(store.getAllSamples());
 */
export function buildCorpusEntries(
    samples: readonly KnowledgeVectorSample[],
    now: number = Date.now(),
): CorpusEntry[] {
    const byId = new Map<string, CorpusEntry>();
    for (const sample of samples) {
        const kind = DIMENSION_TO_KIND[sample.dimension];
        if (!kind) continue;
        const sampleText = String(sample.sample || '').trim();
        if (!sampleText) continue;
        const category = String(sample.category || '').trim();
        const id = `corpus-${hashText(`${sample.bookId}|${sample.dimension}|${category}|${sampleText}`)}`;
        if (byId.has(id)) continue;
        const title = category || sampleText.slice(0, 24);
        const vector = Array.isArray(sample.vector) && sample.vector.length > 0
            ? [...sample.vector]
            : undefined;
        byId.set(id, {
            id,
            kind,
            title,
            summary: sampleText.slice(0, 200),
            tags: [sample.dimension, ...(category ? [category] : [])],
            genreIds: [],
            sourceBookIds: [sample.bookId],
            sourceVectorIds: [sample.id],
            sample: sampleText,
            quality: 50,
            usageCount: 0,
            createdAt: now,
            vector,
        });
    }
    return Array.from(byId.values());
}
