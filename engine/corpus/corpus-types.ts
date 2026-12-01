/**
 * corpus-types.ts — 专属语料库（梗/桥段）数据模型
 *
 * 语料库从知识库拆解样本聚合而来，但与「单本书向量样本」分离：
 * 它是跨书可复用、可按场景检索、可人工启停的素材层。
 */
export type CorpusKind = 'trope' | 'scene-pattern' | 'dialogue' | 'hook' | 'payoff' | 'technique';

/** 一条可复用素材 */
export interface CorpusEntry {
    id: string;
    kind: CorpusKind;
    title: string;
    summary: string;
    tags: string[];
    genreIds: string[];
    sourceBookIds: string[];
    sourceVectorIds: string[];
    sample: string;
    quality: number;
    usageCount: number;
    createdAt: number;
    /** 人工停用后不进入检索/注入 */
    disabled?: boolean;
    /** 素材向量（来源样本向量的质心；旧数据可能没有，缺失时退化为关键词检索） */
    vector?: number[];
}

/** 检索条件 */
export interface CorpusQuery {
    /** 题材过滤（空=不限） */
    genreId?: string;
    /** 场景类型（战斗/情感/悬疑…），用于标签命中 */
    sceneType?: string;
    /** 当前场景目标/大纲 */
    objective?: string;
    /** 当前正文片段 */
    text?: string;
    kind?: CorpusKind;
    tags?: string[];
    topN?: number;
    /** 查询向量（由调用方用当前 embedding 模型编码；缺失时只走关键词） */
    vector?: number[];
}

/** 检索命中 */
export interface CorpusHit {
    entry: CorpusEntry;
    score: number;
    /** 写入 rag_sources 的可追溯引用 */
    citation: {
        book: string;
        dimension: string;
        score: number;
        excerpt: string;
    };
}
