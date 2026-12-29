/**
 * entity-mining.ts — 从高频中文串挖掘实体名（AR77 缺陷 176）
 *
 * ## 为什么需要
 *
 * `extractNounsFromParagraph` 用后缀正则（剑/刀/丹/经/法/图/符…）抽候选，
 * 换题材就失效：西幻的「魔杖」「卷轴」、科幻的「机甲」「星舰」
 * 不在后缀表 → **根本抽不到** → LLM 也无从判定。
 *
 * 这是「提取得不到」而非「提取得不干净」。
 *
 * ## 方案
 *
 * 不依赖任何题材词表：统计全文 **2–4 字中文串**的频次，取 Top N，
 * 让 LLM 判断哪些是实体名。频次门槛保证「反复出现」＝候选值得关注，
 * 这是任何题材、任何语言风格都成立的结构性事实。
 *
 * 与后缀正则**互补**：
 * - 后缀正则覆盖「低频长尾」（出现 3 次但撞了后缀）
 * - 高频串覆盖「题材外高频」（出现几十次但后缀不匹配）
 */

/**
 * 高频中文串候选。
 *
 * 实现要点：
 * - 按 **2/3/4 字滑动窗口**逐位切分（不是 `{2,4}` 贪婪匹配，否则长句会被
 *   切成超长串、短实体被吃掉）；
 * - 频次门槛相对文本量自适应（长文本要求更高，避免泛词霸榜）；
 * - 剔除明显非实体：纯数字、含标点、全是虚词。
 */
export interface MinedCandidate {
    /** 词串 */
    word: string;
    /** 出现次数 */
    count: number;
}

/**
 * 从文本中挖出高频中文串候选。
 *
 * @param text - 全文
 * @param options - 参数
 * @param options.maxCandidates - 最多返回多少（按频次降序）
 * @param options.minCount - 最小出现次数（默认按文本长度自适应）
 * @returns 候选列表（频次降序）
 */
export function mineFrequentStrings(
    text: string,
    options: { maxCandidates?: number; minCount?: number; keepSlices?: boolean } = {},
): MinedCandidate[] {
    const raw = String(text ?? '');
    if (raw.length < 100) return [];

    const maxCandidates = options.maxCandidates ?? 200;
    // 自适应门槛：30 万字约取 8 次；更长文本按比例提高，避免泛词霸榜
    const minCount = options.minCount ?? Math.max(5, Math.round(raw.length / 40_000));

    const counter = new Map<string, number>();

    // 逐位 2/3/4 字窗口（不用贪婪正则，避免长串吞掉短实体）
    const cjk = /[\u4e00-\u9fa5]/;
    const n = raw.length;
    for (let i = 0; i < n; i += 1) {
        if (!cjk.test(raw[i])) continue;
        for (let len = 2; len <= 4; len += 1) {
            if (i + len > n) break;
            let ok = true;
            for (let k = 0; k < len; k += 1) {
                if (!cjk.test(raw[i + k])) { ok = false; break; }
            }
            if (!ok) break;
            const w = raw.slice(i, i + len);
            counter.set(w, (counter.get(w) ?? 0) + 1);
        }
        // AR77 缺陷 348：西式译名「名.姓」（克莱恩.莫雷蒂 / 奥黛丽.霍尔）整体进候选。
        // 旧窗口遇到分隔符就断（`!cjk.test`），全名永远挖不到、只剩「克莱恩」半边。
        // 与中文窗口同构：分隔符左右各滑 2–4 字（左段/右段都必须全汉字）。
        // 分隔符只有 . · ． • 四种。
        const buf = raw.slice(i, i + 10);
        const sepIdx = buf.search(/[.·．•]/);
        if (sepIdx >= 2 && sepIdx <= 4) {
            const leftOk = buf.slice(0, sepIdx).split('').every(ch => cjk.test(ch));
            if (leftOk) {
                for (let rlen = 2; rlen <= 4; rlen += 1) {
                    const right = buf.slice(sepIdx + 1, sepIdx + 1 + rlen);
                    if (right.length < rlen) break;
                    if (!right.split('').every(ch => cjk.test(ch))) break;
                    const w = buf.slice(0, sepIdx) + buf[sepIdx] + right;
                    counter.set(w, (counter.get(w) ?? 0) + 1);
                }
            }
        }
    }

    const out: MinedCandidate[] = [];
    for (const [word, count] of counter) {
        if (count < minCount) continue;
        if (isObviousNonEntity(word)) continue;
        out.push({ word, count });
    }
    out.sort((a, b) => b.count - a.count);
    // AR77 缺陷 321：`dropSlicedStrings` 的 1.5 倍频次门槛会把「短名+称谓」的
    // 完整人名（万神道君/魔手道祖/三寿道人…）当切片删掉，只留下短片段（万神/魔手）。
    // 角色补发现需要完整名参与最长匹配，所以允许调用方保留切片候选。
    const cleaned = options.keepSlices === true ? out : dropSlicedStrings(out);
    return cleaned.slice(0, maxCandidates);
}

/**
 * 明显非实体的快速剔除（结构性，非题材词表）。
 *
 * 只拦「一定不是实体」的形态，剩下的交给 LLM 判断——
 * 这一步的目标是**降低 LLM 输入量**，不是替代 LLM。
 *
 * @param word - 词串
 * @returns 是否明显不是实体
 */
export function isObviousNonEntity(word: string): boolean {
    // 全是虚词/代词/量词字
    const FUNCTION_CHARS = new Set([
        '的', '了', '是', '在', '有', '和', '与', '就', '都', '也', '很', '不',
        '这', '那', '他', '她', '它', '我', '你', '们', '个', '些', '么', '什',
        '怎', '为', '因', '所', '但', '而', '却', '则', '虽', '然', '如', '果',
        '把', '被', '从', '向', '到', '于', '比', '让', '使', '给', '对', '以',
        '一', '二', '三', '又', '还', '才', '只', '更', '最', '太', '会', '能',
        '要', '可', '要', '得', '地', '着', '过', '起', '来', '去', '上', '下',
    ]);
    let allFunction = true;
    for (const ch of word) {
        if (!FUNCTION_CHARS.has(ch)) { allFunction = false; break; }
    }
    if (allFunction) return true;

    // 报告用语（本插件产出报告自己的词汇，不是小说实体）
    const REPORT_TERMS = ['出场', '登场', '章节', '能力提升', '掌握能力', '首次'];
    if (REPORT_TERMS.some(t => word.includes(t))) return true;

    return false;
}

/**
 * 从高频串里剔除「切片」——即包含更高频子串的长串（AR77 缺陷 176）。
 *
 * ## 为什么用这个判据
 *
 * 滑动窗口会把「艾琳握紧法杖」切成 `艾琳握紧法`、`琳握紧法杖` 等长串。
 * 这些长串的共同特征：**内部含一个更高频的短串**（`艾琳` 出现 200 次，
 * `艾琳握紧法` 只出现 3 次）——真实体反过来（`魔杖` 高频，`魔杖头` 低频）。
 *
 * 用「频次单调性」判断：若存在某短串是它的子串、且频次**显著更高**
 *（≥ 1.5 倍），则这个长串只是「短串 + 相邻字符」的产物，不是独立实体。
 *
 * 这是结构性判据，不依赖任何题材词表。
 *
 * @param candidates - 全部候选（含频次，用于查子串频次）
 * @returns 剔除切片后的候选
 */
export function dropSlicedStrings(candidates: MinedCandidate[]): MinedCandidate[] {
    if (candidates.length < 2) return candidates;
    const freq = new Map<string, number>();
    for (const c of candidates) freq.set(c.word, c.count);

    return candidates.filter(c => {
        const word = c.word;
        if (word.length < 3) return true; // 2 字串不可能由更短串+1 字构成
        for (let start = 0; start < word.length; start += 1) {
            for (let len = 2; len < word.length; len += 1) {
                if (start + len > word.length) break;
                const sub = word.slice(start, start + len);
                const subCount = freq.get(sub);
                if (subCount !== undefined && subCount >= c.count * 1.5) {
                    // 含一个显著更高频的子串 → 是切片
                    return false;
                }
            }
        }
        return true;
    });
}
