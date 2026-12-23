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

import { sentenceSpanAt } from './text-utils';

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
     * 独立出现次数（AR77 缺陷 323）——剔除「落在更长高频词内部」的命中后剩下的次数。
     *
     * 「江仙人」39 次里有 38 次其实是「巫江仙人」的一部分；「白袍」425 次里
     * 192 次是「白袍少年/白袍老者」；「石兄」8 次里 7 次是「青石兄/黑石兄」。
     * 这些命中不是本名的独立使用，拿它们当证据会让 LLM 把片段判成真角色。
     */
    independentOccurrences?: number;
    /**
     * 吞掉该候选的更长高频词（AR77 缺陷 323）。
     *
     * 只收录「覆盖 ≥ 30% 出现次数、且自身出现 ≥ max(5, 10% 总次数)」的更长词；
     * 供 prompt 提示模型「该词大部分出现在更长词中」。
     */
    embeddedIn?: RelatedCandidate[];
    /**
     * 相近候选（AR77 缺陷 247）——只差 1–2 字、互为前缀/后缀的其它候选。
     *
     * 中文小说里「名字 + 副词」会被统计成独立候选（孟俊连 ← 孟俊 + 连），
     * 单看碎片本身模型判不出来；把真名一起给它对照，模型才能识别。
     */
    related?: RelatedCandidate[];
    /**
     * 命中分布（AR77 缺陷 331/334）：引号内 / 句首 / 独立成句 / 谓语用法占比。
     *
     * 「谢前辈」「谢师傅」「谢公子」这类感谢语被姓氏正则切成候选：22/11/10 次里
     * 100% 在引号内、句首占 55–73%、独立成句占 45–91%。真角色（纪宁）引号内仅 6%。
     *
     * AR77 缺陷 334：形容词/动词用法（「很吃惊」「有些吃惊」「吃惊了」）也是强信号——
     * 实测《莽荒纪》174 人里只有「吃惊」的谓语用法占比 ≥ 0.2（0.44），其余角色 ≤ 0.06。
     */
    distribution?: {
        /** 落在引号内（对白/引用）的占比 0–1 */
        quoteRatio: number;
        /** 命中前只有空白/引号（句首位置）的占比 0–1 */
        sentenceStartRatio: number;
        /** 引号起始且紧跟标点（独立成句的感谢语/称呼）的占比 0–1 */
        standaloneQuoteRatio: number;
        /** 作谓语（前面是程度副词/否定词，或后面跟「了/得/地」）的占比 0–1（AR77 缺陷 334） */
        predicativeRatio?: number;
    };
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

/** 引号开合（对白/引用） */
const EVIDENCE_QUOTE_OPEN = /[“「『‘]/;
const EVIDENCE_QUOTE_CLOSE = /[”」』’]/;
/** 独立成句对白后的标点 */
const STANDALONE_PUNCT = /[。！？，,；;、”」』]/;
/** 谓语用法前缀：程度副词/否定词（多字，AR77 缺陷 334） */
const PREDICATIVE_DEGREE_WORDS = [
    '非常', '十分', '有些', '有点', '更加', '更为', '极其', '极为', '格外', '分外',
    '相当', '颇为', '越发', '越来越', '暗暗', '不由', '忍不住', '微微', '顿时', '立刻',
    '忽然', '实在', '确实', '的确', '一阵', '大为',
];
/** 谓语用法前缀（单字，单独放一个 Set，避免与多字词表混在一起） */
const PREDICATIVE_DEGREE_CHARS = new Set(['很', '太', '不', '都', '也', '更', '最', '真', '挺']);
/** 谓语用法后缀 */
const PREDICATIVE_SUFFIX_CHARS = new Set(['了', '得', '地']);

/** 句子边界：中文句末标点与换行 */
const SENTENCE_BOUNDARY = /[。！？；\n]/;

/**
 * 取包含 `index` 的整句（引号感知，AR77 缺陷 329）。
 *
 * 对话句 `“谢前辈。”纪宁连感激道。` 的句号在引号内，旧实现只认
 * `[。！？；\n]`，会把证据切成半句 `“谢前辈。`——LLM 看不到归属语，
 * 把感谢语误判成角色名。改用共享的 `sentenceSpanAt`（有界前瞻找闭合引号，
 * 未闭合引号退回旧行为，不会吞掉大段文本）。
 *
 * @param text - 全文
 * @param index - 命中位置
 * @param maxChars - 结果最大长度（超出以命中处为中心裁剪）
 * @returns 句子片段
 */
function sentenceAt(text: string, index: number, maxChars: number): string {
    let start = index;
    let end = index;
    const span = sentenceSpanAt(text, index);
    if (span) {
        start = span.start;
        end = span.end;
    } else {
        while (start > 0 && !SENTENCE_BOUNDARY.test(text[start - 1])) start -= 1;
        while (end < text.length && !SENTENCE_BOUNDARY.test(text[end])) end += 1;
        end = Math.min(end + 1, text.length);
    }
    const sentence = text.slice(start, end).trim();
    if (sentence.length <= maxChars) return sentence;
    // 超长句子：以命中处为中心裁剪
    const offsetInSentence = index - start;
    const half = Math.floor(maxChars / 2);
    const from = Math.max(0, offsetInSentence - half);
    return sentence.slice(from, from + maxChars);
}

/**
 * 计算命中在引号/句首/谓语位置的分布（AR77 缺陷 331/334）。
 *
 * 只看命中前最多 200 字，不做整行切分：
 * - 引号内：向前找最近的引号，开引号在前 → 在引号内；闭合引号在前 → 不在；
 * - 句首：命中前只有空白/引号 → 句首位置；
 * - 独立成句对白：紧挨开引号且名字后紧跟标点（「谢前辈。」）；
 * - 谓语用法：前 4 字以内以程度副词/否定词结尾，或后紧跟「了/得/地」
 *   （「很吃惊」「有些吃惊」「吃惊了」→ 形容词/动词，不是人名；AR77 缺陷 334）。
 *
 * @param source - 全文
 * @param positions - 命中位置列表
 * @param keyLength - 候选名长度
 * @returns 分布占比（无命中返回 undefined）
 */
function computeDistribution(
    source: string,
    positions: number[],
    keyLength: number,
): CandidateEvidence['distribution'] | undefined {
    if (positions.length === 0) return undefined;
    let inQuote = 0;
    let sentenceStart = 0;
    let standalone = 0;
    let predicative = 0;
    for (const pos of positions) {
        const floor = Math.max(0, pos - 200);
        // 引号内：向前找最近的引号（开/合），遇到句末标点/换行停止
        let j = pos - 1;
        let open = false;
        while (j >= floor) {
            const ch = source[j];
            if (EVIDENCE_QUOTE_OPEN.test(ch)) { open = true; break; }
            if (EVIDENCE_QUOTE_CLOSE.test(ch)) break;
            if (SENTENCE_BOUNDARY.test(ch)) break;
            j -= 1;
        }
        if (open) inQuote += 1;
        // 句首：命中前只有空白/引号（窗口内未遇到句末标点/换行）
        let k = pos - 1;
        while (k >= floor && /[\s“「『‘”」』’]/.test(source[k])) k -= 1;
        if (k < 0 || (k >= floor && (SENTENCE_BOUNDARY.test(source[k]) || source[k] === '\n'))) sentenceStart += 1;
        // 独立成句对白：引号起始 + 名字后紧跟标点
        let q = pos - 1;
        while (q >= floor && (source[q] === ' ' || source[q] === '\t' || source[q] === '\r')) q -= 1;
        const next = source[pos + keyLength] ?? '';
        if (q >= floor && EVIDENCE_QUOTE_OPEN.test(source[q]) && STANDALONE_PUNCT.test(next)) standalone += 1;
        // AR77 缺陷 334：谓语用法（程度副词/否定词前缀，或「了/得/地」后缀）
        const pre4 = source.slice(Math.max(floor, pos - 4), pos);
        const degWord = PREDICATIVE_DEGREE_WORDS.some(w => pre4.endsWith(w));
        const degChar = pos > 0 && PREDICATIVE_DEGREE_CHARS.has(source[pos - 1] ?? '');
        const suffix = PREDICATIVE_SUFFIX_CHARS.has(next);
        if (degWord || degChar || suffix) predicative += 1;
    }
    const total = positions.length;
    return {
        quoteRatio: Math.round((inQuote / total) * 100) / 100,
        sentenceStartRatio: Math.round((sentenceStart / total) * 100) / 100,
        standaloneQuoteRatio: Math.round((standalone / total) * 100) / 100,
        predicativeRatio: Math.round((predicative / total) * 100) / 100,
    };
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

        // AR77 缺陷 323：剔除「落在更长高频词内部」的命中。
        //
        // 「江仙人」39 次里 38 次是「巫江仙人」；「大魔神」258 次里 248 次是
        // 「刺修大魔神」；「白袍」425 次里 192 次是「白袍少年/白袍老者」；
        // 「石兄」8 次里 7 次是「青石兄/黑石兄」；「应龙」507 次里 418 次是「应龙卫」。
        // 这些命中不是该词独立使用，拿它们做证据会让 LLM 把片段判成真角色。
        //
        // 判据（纯文本统计）：在候选出现位置左右各扩展 1–2 字组成更长词 E，
        // E 的出现次数 ≥ max(5, 10% 候选总次数) 且 E 覆盖 ≥ 30% 候选出现 → 视为吞并词；
        // 被吞并的命中不进入证据采样（仍计入 totalOccurrences，并在 embeddedIn 里列出）。
        const extCount = new Map<string, number>();
        const CJK_ONLY = /^[一-龥]+$/;
        for (const pos of positions) {
            for (let pre = 0; pre <= 2; pre += 1) {
                for (let suf = 0; suf <= 2; suf += 1) {
                    if (pre === 0 && suf === 0) continue;
                    const start = pos - pre;
                    const end = pos + key.length + suf;
                    if (start < 0 || end > source.length) continue;
                    const w = source.slice(start, end);
                    if (w.length <= key.length || !CJK_ONLY.test(w)) continue;
                    extCount.set(w, (extCount.get(w) ?? 0) + 1);
                }
            }
        }
        const minCover = Math.max(5, Math.ceil(positions.length * 0.1));
        const covering = Array.from(extCount.entries())
            .filter(([, c]) => c >= minCover)
            .map(([w, c]) => ({ w, c, off: w.indexOf(key) }))
            .sort((a, b) => b.c - a.c || b.w.length - a.w.length);
        const isCovered = (pos: number): boolean =>
            covering.some(cv => {
                const st = pos - cv.off;
                return st >= 0 && source.startsWith(cv.w, st);
            });
        const independent = positions.filter(p => !isCovered(p));
        const embeddedIn: RelatedCandidate[] = covering
            .filter(cv => cv.c >= positions.length * 0.3)
            .slice(0, 3)
            .map(cv => ({ name: cv.w, occurrences: cv.c }));
        const samplePositions = independent.length > 0 ? independent : positions;

        // 等距采样：从全书均匀取 maxSnippets 处。
        //
        // 用 ratio = k / (n - 1) 再乘 (len - 1)，而不是 k * len / n：
        // 后者在 k = 0..n-1 时只覆盖到 [0, len - len/n]，**永远取不到最后一处**。
        // 测试用「开头密集 + 结尾孤立」的文本抓到了这个问题。
        const picked: number[] = [];
        if (samplePositions.length <= maxSnippets) {
            picked.push(...samplePositions);
        } else if (maxSnippets === 1) {
            picked.push(samplePositions[0]);
        } else {
            for (let k = 0; k < maxSnippets; k += 1) {
                const ratio = k / (maxSnippets - 1);
                picked.push(samplePositions[Math.round(ratio * (samplePositions.length - 1))]);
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

        const out: CandidateEvidence = {
            name: key,
            snippets,
            totalOccurrences: positions.length,
        };
        if (embeddedIn.length > 0 || independent.length < positions.length) {
            out.independentOccurrences = independent.length;
        }
        if (embeddedIn.length > 0) {
            out.embeddedIn = embeddedIn;
        }
        // AR77 缺陷 331：引号内/句首分布——「谢前辈」「谢师傅」「谢公子」这类
        // 感谢语 100% 出现在引号内且多为独立成句，真角色纪宁仅 6% 在引号内。
        // AR77 缺陷 334：谓语用法（很吃惊/有些吃惊/吃惊了）占比——「吃惊」0.44，其余角色 ≤0.06。
        const dist = computeDistribution(source, positions, key.length);
        if (dist && (dist.quoteRatio >= 0.5 || dist.standaloneQuoteRatio >= 0.3 || (dist.predicativeRatio ?? 0) >= 0.2)) {
            out.distribution = dist;
        }
        return out;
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
        const affixRelated: RelatedCandidate[] = [];
        for (const other of evidence) {
            if (other.name === item.name || !other.name) continue;
            const diff = Math.abs(other.name.length - item.name.length);
            const prefixSuffix = diff >= 1 && diff <= 2
                && (item.name.includes(other.name) || other.name.includes(item.name));
            // AR77 缺陷 331：共享 2 字前缀/后缀的近似名也作为对照。
            // 「谢百微」与「北山百微」差 1 字但既非前缀也非后缀（共享后缀「百微」），
            // 旧 related 规则挂不上；给了对照，模型才能看出「谢百微公子」= 谢 + 北山百微公子。
            const shareAffix = !prefixSuffix && item.name.length >= 3 && other.name.length >= 3
                && (item.name.slice(-2) === other.name.slice(-2) || item.name.slice(0, 2) === other.name.slice(0, 2));
            if (prefixSuffix) related.push({ name: other.name, occurrences: countOf.get(other.name) ?? 0 });
            else if (shareAffix) affixRelated.push({ name: other.name, occurrences: countOf.get(other.name) ?? 0 });
        }
        const merged = [...related, ...affixRelated];
        if (merged.length > 0) {
            // 最多给 3 个对照，避免 prompt 膨胀
            item.related = merged.slice(0, 3);
        }
    }

    return evidence;
}
