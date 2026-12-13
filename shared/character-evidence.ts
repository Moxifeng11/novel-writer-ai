/**
 * character-evidence.ts — 候选词的原文证据抽取（AR77 缺陷 230）
 *
 * ## 为什么要单独抽证据
 *
 * `verifyCharactersWithLLM` 原来给模型的是 `text.slice(0, 12000)` ——
 * 对 366 万字的《莽荒纪》来说只覆盖 **0.33%**。实测：
 *
 * | 角色 | 全书出现 | 首次位置 | 在 12000 字样样本中出现 |
 * |---|---|---|---|
 * | 纪宁 | 43,929 | 0% | 94 |
 * | 余薇 | 1,316 | **18.4%** | **0** |
 * | 苏尤姬 | 1,033 | **79.1%** | **0** |
 * | 夏皇 | 1,203 | **25%** | **0** |
 * | 白学宫（伪） | 919 | 15.7% | **0** |
 * | 万象真（伪） | 507 | 0.5% | **0** |
 *
 * 模型拿到的是一份**候选名列表 + 一段与它们无关的文本**，
 * 只能靠名字形态猜。实测它甚至会用外部知识作答
 *（「《莽荒纪》中的具体人物角色」），违反 prompt 里「不要引入外部知识」。
 *
 * ## 本模块的做法
 *
 * 为每个候选从**全文**抽取 N 处真实出现的句子（不是固定窗口），
 * 让模型看到「这个词在句子里怎么用」：
 * - 真角色：「纪宁点头。」「纪宁笑道，我不是那个意思。」
 * - 方位词：「周围一片寂静。」「众人环顾周围。」
 * - 势力名：「他出身白学宫。」
 *
 * 实测同一批候选，证据式 prompt 比采样式**快 3.3 倍**（593 字 vs 12,098 字），
 * 且判定依据从「名字像不像人名」变成「句子里怎么用」。
 */

/**
 * 单个候选的证据。
 */
export interface CandidateEvidence {
    /** 候选名 */
    name: string;
    /** 原文中的句子片段（最多 maxSnippets 条，每条 ≤ maxSnippetChars 字） */
    snippets: string[];
    /** 全书出现次数（供调用方参考，不影响 prompt） */
    totalOccurrences: number;
    /**
     * 相近候选（AR77 缺陷 247）——只差 1–2 字、互为前缀/后缀的其它候选。
     *
     * 中文小说里「名字 + 副词」会被统计成独立候选（孟俊连 ← 孟俊 + 连），
     * 单看碎片本身模型判不出来；把真名一起给它对照，模型才能识别。
     */
    related?: RelatedCandidate[];
}

/**
 * 与本候选只差 1–2 字的另一个候选。
 */
export interface RelatedCandidate {
    /** 相近候选名 */
    name: string;
    /** 该候选的全书出现次数 */
    occurrences: number;
}

/**
 * 抽取选项。
 */
export interface EvidenceOptions {
    /** 最多抽几条片段（默认 3） */
    maxSnippets?: number;
    /** 单条片段最大长度（默认 120） */
    maxSnippetChars?: number;
    /** 片段必须含候选名（抽取逻辑保证，此处仅文档说明） */
    requireName?: boolean;
}

/** 句子边界：中文句末标点与换行 */
const SENTENCE_BOUNDARY = /[。！？；\n]/;

/**
 * 取包含 `index` 的整句。
 *
 * @param text - 全文
 * @param index - 命中位置
 * @param maxChars - 结果最大长度（超出从命中处向两侧对称裁剪）
 * @returns 句子片段
 */
function sentenceAt(text: string, index: number, maxChars: number): string {
    let start = index;
    while (start > 0 && !SENTENCE_BOUNDARY.test(text[start - 1])) start -= 1;
    let end = index;
    while (end < text.length && !SENTENCE_BOUNDARY.test(text[end])) end += 1;
    const sentence = text.slice(start, Math.min(end + 1, text.length)).trim();
    if (sentence.length <= maxChars) return sentence;
    // 超长句子：以命中处为中心裁剪
    const offsetInSentence = index - start;
    const half = Math.floor(maxChars / 2);
    const from = Math.max(0, offsetInSentence - half);
    return sentence.slice(from, from + maxChars);
}

/**
 * 为一批候选抽取原文证据。
 *
 * ## 采样策略
 *
 * 不是取「前 N 处」——那会让集中在开头的伪角色（周围、万象真）占优，
 * 而真角色（余薇在 18.4%、苏尤姬在 79.1% 才首次出现）拿不到片段。
 * 改为**全书均匀采样**：先数总出现次数，再按等距取 `maxSnippets` 处。
 *
 * @param text - 全文
 * @param names - 候选名
 * @param options - 选项
 * @returns 每个候选的证据（顺序与 names 一致）
 * @example
 * ```ts
 * const ev = extractCandidateEvidence(text, ['纪宁', '周围']);
 * ev[0].snippets; // ['纪宁点头。', ...]
 * ```
 */
export function extractCandidateEvidence(
    text: string,
    names: string[],
    options: EvidenceOptions = {},
): CandidateEvidence[] {
    const maxSnippets = Math.max(1, options.maxSnippets ?? 3);
    const maxSnippetChars = Math.max(40, options.maxSnippetChars ?? 120);
    const source = String(text ?? '');

    const evidence: CandidateEvidence[] = names.map(name => {
        const key = String(name ?? '');
        if (!key || !source) return { name: key, snippets: [], totalOccurrences: 0 };

        // 先收集全部命中位置（用于计数与等距采样）
        const positions: number[] = [];
        let idx = 0;
        while (idx < source.length) {
            idx = source.indexOf(key, idx);
            if (idx === -1) break;
            positions.push(idx);
            idx += key.length;
        }

        if (positions.length === 0) {
            return { name: key, snippets: [], totalOccurrences: 0 };
        }

        // 等距采样：从全书均匀取 maxSnippets 处。
        //
        // 用 ratio = k / (n - 1) 再乘 (len - 1)，而不是 k * len / n：
        // 后者在 k = 0..n-1 时只覆盖到 [0, len - len/n]，**永远取不到最后一处**。
        // 测试用「开头密集 + 结尾孤立」的文本抓到了这个问题。
        const picked: number[] = [];
        if (positions.length <= maxSnippets) {
            picked.push(...positions);
        } else if (maxSnippets === 1) {
            picked.push(positions[0]);
        } else {
            for (let k = 0; k < maxSnippets; k += 1) {
                const ratio = k / (maxSnippets - 1);
                picked.push(positions[Math.round(ratio * (positions.length - 1))]);
            }
        }

        const seen = new Set<string>();
        const snippets: string[] = [];
        for (const pos of picked) {
            const s = sentenceAt(source, pos, maxSnippetChars);
            if (!s || seen.has(s)) continue;
            seen.add(s);
            snippets.push(s);
        }

        return { name: key, snippets, totalOccurrences: positions.length };
    });

    // AR77 缺陷 247：给每个候选挂上「相近候选」对照。
    //
    // ## 真实缺陷证据（2026-12-14，deepseek-flash + 《莽荒纪》）
    //
    // A/B 对照（同样的证据、同样的 prompt，只改同批候选）：
    //
    // | 候选 | 单独送审 | 与「孟俊/孔秀」同批送审 |
    // |---|---|---|
    // | 孟俊连 | **0.77**（放行） | **0.05**（剔除） |
    // | 孔秀连 | **0.77** | **0.05** |
    // | 孟忻则 | **0.77** | **0.05** |
    //
    // 原因：`VERIFY_BATCH_SIZE = 20` 按出场次数排序切批，把「真名」和它的
    // 拼接碎片切到了**不同批次**（实测 7 组碎片里 6 组被切开）。模型单独看
    // 「孟俊连传音道」只觉得像个名字；只有同批看到「孟俊」才能对照出这是
    // 「名字 + 副词连」的碎片。
    //
    // 修复不依赖批次归属：把只差 1–2 字、互为前缀/后缀的候选直接写进每个
    // 候选的证据块，无论怎么切批，模型都能看到对照。
    const countOf = new Map<string, number>();
    for (const item of evidence) countOf.set(item.name, item.totalOccurrences);

    for (const item of evidence) {
        if (!item.name) continue;
        const related: RelatedCandidate[] = [];
        for (const other of evidence) {
            if (other.name === item.name || !other.name) continue;
            const diff = Math.abs(other.name.length - item.name.length);
            if (diff < 1 || diff > 2) continue;
            if (!item.name.includes(other.name) && !other.name.includes(item.name)) continue;
            related.push({ name: other.name, occurrences: countOf.get(other.name) ?? 0 });
        }
        if (related.length > 0) {
            // 最多给 3 个对照，避免 prompt 膨胀
            item.related = related.slice(0, 3);
        }
    }

    return evidence;
}
