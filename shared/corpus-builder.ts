/**
 * corpus-builder.ts — 把拆解产物转换成语料单元（AR77 缺陷 144）
 *
 * ## 现状缺口
 *
 * 拆解产出 6 份 md，但只有「风格指纹.json」能被消费（转成 StyleFingerprint）。
 * 人设 / 节奏 / 结构 / 伏笔 / 技巧 这 5 份产物**落盘后无人读取**。
 *
 * 而人设维度里的数据其实很值钱（《莽荒纪》实测）：
 * ```
 * 纪宁 · role=protagonist · 出场 796 次 · 性格[理性,温和]
 * 关系网 · 角色弧线 · 出场分布 0.2%–99.85%
 * ```
 * 这些足够提炼出「可指导写作的角色内核」，只是从来没人去提炼。
 *
 * ## 这里做什么
 *
 * 把人设提取的 JSON 解析成 `CorpusUnit[]`：
 *   - `triggers` = 主名 + 别名（剔除分词碎片，如「纪宁惊讶」）
 *   - `kernel`   = 由 role/性格/出场强度拼出的一句可执行说明
 *   - `character`= 说话方式/决策模式等（暂由性格标签推导，可后续由 LLM 补全）
 *
 * ## 边界
 *
 * - 只读不写，纯函数；
 * - 解析失败返回空数组（拆解报告格式异常不该让调用方崩）；
 * - **别名过滤**很关键：实测别名里有「纪宁惊讶」「纪宁恭敬」「尉迟雪则」这类
 *   分词碎片——它们是「名字+下一个词」被粘在一起，当触发词会导致误命中。
 */

import type { CharacterKernel, CorpusUnit } from './corpus-unit';

/** 拆解产物里的人物条目（只取用得到的字段） */
export interface RawCharacterEntry {
    name?: string;
    aliases?: string[];
    role?: string;
    gender?: string;
    appearanceCount?: number;
    mentionCount?: number;
    personality?: string[];
    abilities?: string[];
    /** 出场位置区间 0-1 */
    firstAppearance?: number;
    lastAppearance?: number;
}

/**
 * 判断一个别名是否像「分词碎片」而不是真别名。
 *
 * 真实坏数据：「纪宁惊讶」「纪宁恭敬」「纪一川喝」「尉迟雪则」「尉迟雪一」
 * —— 都是「主名 + 相邻词」的残片。
 *
 * 反面例子（必须放行）：「孟婆汤」（以「孟婆」开头只多 1 字，但是真别名）、
 * 「白叔」「韩跑跑」。
 *
 * 判据：**多出来的部分是不是虚词/动词**。
 * 只看「比主名长 1-2 字」会误杀「孟婆汤」这类真别名，
 * 所以关键在「增字」的性质，不在长度。
 *
 * @param alias - 待检查别名
 * @param mainName - 主名
 * @returns 是否应丢弃
 * @example
 * isFragmentAlias('纪宁惊讶', '纪宁') // true  —— 增字「惊讶」是动词
 * isFragmentAlias('孟婆汤', '孟婆')   // false —— 增字「汤」是实义名词
 * isFragmentAlias('尉迟雪则', '尉迟雪') // true —— 增字「则」是虚词
 */
export function isFragmentAlias(alias: string, mainName: string): boolean {
    const a = String(alias || '').trim();
    const main = String(mainName || '').trim();
    if (!a || !main) return false;

    // AR77 缺陷 151：**与主名零共享字**的多字别名一定是碎片。
    //
    // 实测（《莽荒纪》人设产物的 aliases 字段）：
    //   纪宁 → 「石矿脉」「拜见师祖。」「想走？」「是血神教。」「恭敬应」
    // 这些都是「主名 + 相邻句子片段」被错配的结果，与角色毫无关系。
    // 但若当触发词，写作时正文出现「想走？」就会注入纪宁的内核。
    //
    // 真别名必然与主名有关联（「纪墨」「白衣纪」「谢纪宁」共享「纪」；
    // 「白叔」之于「白发老」共享「白」）。所以「零共享字」是最安全的下限判据。
    // 标点/空白同样是碎片信号（真别名不含句读）。
    if (main.length >= 2) {
        if (/[。？！，、；：""''（）《》\s]/.test(a)) return true;
        const mainChars = new Set([...main]);
        if (![...a].some(ch => mainChars.has(ch))) return true;
    }

    // 必须「以主名开头」才可能是粘连碎片；否则是独立称呼（白叔/跑跑），一律放行
    if (!a.startsWith(main) || a.length <= main.length) return false;

    const extra = a.slice(main.length);

    // 增字全是虚词/常用动词/形容词 → 碎片
    // 逐字判断：任一字属于高频功能字集即视为粘连
    const FUNCTION_CHARS = '的了着过是在有和与就都也才则又很更最不没一这那他她它';
    const COMMON_VERBS = '惊讶恭敬喝说道问笑叹怒喜怒走看想站坐';
    if ([...extra].some(ch => FUNCTION_CHARS.includes(ch) || COMMON_VERBS.includes(ch))) {
        return true;
    }

    // 增字 3 字以上且含功能字 → 也是碎片（如「纪宁的时候」）
    if (extra.length >= 3 && /[的了着过是在有]/.test(extra)) return true;

    // 增字是实义名词/称呼的一部分（如「汤」「叔」）→ 真别名
    return false;
}

/**
 * 由拆解条目推导「角色内核」。
 *
 * 目前只用拆解已给出的字段（性格标签）。都拿不到时返回 undefined，
 * 由调用方决定是否保留空内核（宁缺毋滥：没有内核的单元注入提示词只会占预算）。
 *
 * @param entry - 拆解条目
 * @returns 内核或 undefined
 * @example
 * buildKernel({ personality: ['理性', '温和'] })
 * // { decisionPattern: '以「理性」为先', emotionStyle: '整体倾向「温和」' }
 */
export function buildKernel(entry: RawCharacterEntry): CharacterKernel | undefined {
    const traits = (entry.personality || []).map(p => String(p || '').trim()).filter(Boolean);
    if (traits.length === 0) return undefined;

    const kernel: CharacterKernel = {};
    // 第一个标签通常是主导性格，用它描述决策倾向
    kernel.decisionPattern = `以「${traits[0]}」为主导`;
    if (traits.length > 1) {
        kernel.emotionStyle = `整体倾向「${traits.slice(1).join('、')}」`;
    }
    return kernel;
}

/**
 * 由拆解条目拼出核心说明句（kernel 正文）。
 *
 * @param entry - 拆解条目
 * @returns 一句可拼进提示词的说明
 * @example
 * buildKernelText({ name: '纪宁', role: 'protagonist', personality: ['理性'] })
 * // '主角。性格：理性。'
 */
export function buildKernelText(entry: RawCharacterEntry): string {
    const parts: string[] = [];
    const roleLabel: Record<string, string> = {
        protagonist: '主角',
        antagonist: '反派',
        deuteragonist: '主要配角',
        supporting: '配角',
        // AR77 缺陷 340：minor 缺标签 → 性格/能力都为空的 minor 角色内核为空
        // → buildCharacterCorpusUnits 整条跳过（实测 4 个：金衣纪宁/金钟老祖/
        // 金眼傀儡/白角，都是正文里有固定称谓的真实角色）。补上「小角色」。
        minor: '小角色',
    };
    const role = String(entry.role || '').trim();
    if (roleLabel[role]) parts.push(roleLabel[role]);

    const traits = (entry.personality || []).map(p => String(p || '').trim()).filter(Boolean);
    if (traits.length > 0) parts.push(`性格：${traits.join('、')}`);

    const abilities = (entry.abilities || []).map(a => String(a || '').trim()).filter(Boolean);
    if (abilities.length > 0) parts.push(`能力：${abilities.slice(0, 5).join('、')}`);

    return parts.length > 0 ? `${parts.join('。')}。` : '';
}

/**
 * 把拆解出的人物条目转成语料单元。
 *
 * @param entries - 拆解条目
 * @param source - 来源标识（如 `知识库:莽荒纪`）
 * @returns 语料单元（无内核的条目会被跳过——注入空内核只会浪费提示词预算）
 * @example
 * buildCharacterCorpusUnits([
 *   { name: '纪宁', aliases: ['纪宁惊讶'], role: 'protagonist', personality: ['理性'], appearanceCount: 796 },
 * ], '知识库:莽荒纪');
 */
export function buildCharacterCorpusUnits(
    entries: readonly RawCharacterEntry[],
    source: string,
): CorpusUnit[] {
    const units: CorpusUnit[] = [];

    for (const entry of entries) {
        const name = String(entry.name || '').trim();
        if (!name) continue;

        const kernelText = buildKernelText(entry);
        // 没有可说的内核就不生成单元：空单元注入提示词只会占预算
        if (!kernelText) continue;

        const aliases = (entry.aliases || [])
            .map(a => String(a || '').trim())
            .filter(a => a.length > 0 && a !== name && !isFragmentAlias(a, name));

        // triggers 去重且保序：主名在前
        const triggers = Array.from(new Set([name, ...aliases]));

        // 权重：出场次数取对数缩放，主角额外加权。
        // 用对数是因为「796 次」与「3 次」都该能被触发，
        // 但前者在命中多个单元时应优先。
        const appearances = Math.max(0, entry.appearanceCount ?? entry.mentionCount ?? 0);
        const rawWeight = Math.log10(appearances + 1) / 3; // 1000 次 → 1.0
        const roleBoost = entry.role === 'protagonist' ? 0.25 : entry.role === 'antagonist' ? 0.15 : 0;
        const weight = Math.min(1, Math.max(0, rawWeight + roleBoost));

        units.push({
            id: `cu_char_${source}_${name}`.replace(/[^\w\u4e00-\u9fff:]+/g, '_'),
            kind: 'character',
            name,
            triggers,
            kernel: kernelText,
            character: buildKernel(entry),
            source,
            weight,
        });
    }

    return units;
}

/**
 * 从「人设提取.md」的原始内容解析出人物条目。
 *
 * 文件形态（实测）：frontmatter 之后是一个 JSON 对象 `{ characters: [...] }`，
 * 末尾可能还有 Markdown 标题。解析时取第一个 `{` 到最后一个 `}`。
 *
 * @param raw - 文件全文
 * @returns 人物条目；解析失败返回空数组
 * @example
 * parseCharacterEntries(rawMarkdown).length; // 22
 */
export function parseCharacterEntries(raw: string): RawCharacterEntry[] {
    const text = String(raw || '');
    if (!text.trim()) return [];
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) return [];
    try {
        const parsed = JSON.parse(text.slice(start, end + 1)) as { characters?: unknown };
        if (!Array.isArray(parsed.characters)) return [];
        return parsed.characters.filter(
            (c): c is RawCharacterEntry => typeof c === 'object' && c !== null,
        );
    } catch {
        return [];
    }
}

/** 人名校验结果（与 llm-prompts 的 CharacterVerifyResult 同形） */
export interface CharacterVerdict {
    name: string;
    isCharacter: number;
    reason?: string;
}

/**
 * 解析 LLM 人名校验响应（AR77 缺陷 149）。
 *
 * 模型常带 Markdown 代码块或前后缀，这里做三层兜底：
 *   1. 直接 JSON.parse 全文；
 *   2. 剥离 ```json ... ``` 代码块后再 parse；
 *   3. 取第一个 `[` 到最后一个 `]` 再 parse。
 *
 * 解析失败返回空 Map——调用方按「没给结论 = 不保留」处理，
 * 宁可少一个真角色也不让伪人名进语料。
 *
 * @param raw - 模型原始输出
 * @returns name → isCharacter 置信度
 * @example
 * parseCharacterVerifyResponse('[{"name":"纪宁","isCharacter":0.98}]').get('纪宁') // 0.98
 */
export function parseCharacterVerifyResponse(raw: string): Map<string, number> {
    const text = String(raw || '').trim();
    const out = new Map<string, number>();
    if (!text) return out;

    const attempts: string[] = [text];
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
    if (fenced) attempts.push(fenced.trim());
    const firstBracket = text.indexOf('[');
    const lastBracket = text.lastIndexOf(']');
    if (firstBracket >= 0 && lastBracket > firstBracket) {
        attempts.push(text.slice(firstBracket, lastBracket + 1));
    }

    for (const attempt of attempts) {
        try {
            const parsed = JSON.parse(attempt) as unknown;
            if (!Array.isArray(parsed)) continue;
            for (const item of parsed) {
                if (typeof item !== 'object' || item === null) continue;
                const entry = item as Partial<CharacterVerdict>;
                const name = String(entry.name ?? '').trim();
                const score = Number(entry.isCharacter);
                if (name && Number.isFinite(score)) out.set(name, score);
            }
            if (out.size > 0) return out;
        } catch {
            // 试下一种形态
        }
    }
    return out;
}
