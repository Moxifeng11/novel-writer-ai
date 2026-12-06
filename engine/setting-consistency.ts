/**
 * setting-consistency.ts — 设定卡与正文的一致性检查（AR76 第二阶段）
 *
 * ## 真实事故
 *
 * 项目里 `苏夜.md` 的 `身份: 主角`（核心动机「查明母亲温蘅失踪」），
 * 但第 1 章正文写了 **19 处「沈默」、0 处「苏夜」**，出场记录也是沈默。
 * 根因链条：人物卡已存在，但生成「信息规划」时没有把它喂进提示词，
 * 模型凭空造了「沈默」→ 正文忠实执行规划 → 质控报告第 3 条写了
 * `主角身份严重矛盾`，可修订环节只改正文表面、不回溯规划，
 * 结算照样跑完。用户看到的是「设定卡和正文完全对不上」。
 *
 * ## 本模块的职责
 *
 * 在**正文生成之后、质量审查之前**做一道确定性检查：
 * 把「人物卡里声明的主角名」与「正文实际出现的名字」对上，
 * 不一致就把问题显式报出来（阻断或告警由调用方决定）。
 *
 * ## 分层约束
 *
 * engine 层不持有界面文案（check:cjk-keep）。本模块只返回**稳定错误码**
 * 与结构化数据，中文说明由 UI 用 i18n 资源按 `code` 组装。
 * `message` 字段仅为日志/诊断保留英文摘要。
 *
 * 纯函数、不依赖 Obsidian，便于单测。
 */
import { roleIndicatesProtagonist } from '@/shared/protagonist';

/** 一致性问题的稳定错误码（UI 据此翻译）。 */
export type ConsistencyIssueCode =
    | 'protagonist-missing'
    | 'protagonist-partial'
    | 'no-protagonist-declared';

/** 一条设定-正文不一致 */
export interface ConsistencyIssue {
    /** 稳定错误码（UI 翻译用） */
    code: ConsistencyIssueCode;
    /** 严重度：high 应阻断，medium 只告警 */
    severity: 'high' | 'medium';
    /** 诊断用英文摘要（不直接展示给用户） */
    message: string;
    /** 翻译参数：声明的主角 / 出现的 / 缺失的 */
    params: {
        /** 人物卡声明为主角的名字（全部） */
        declared: string[];
        /** 正文里实际出现的主角名 */
        present: string[];
        /** 声明了但正文未出现的主角名 */
        missing: string[];
    };
}

/** 检查输入 */
export interface ConsistencyInput {
    /** 人物卡列表（含 `姓名`/`身份` 字段） */
    characters: Array<Record<string, unknown>> | undefined | null;
    /** 本章正文（纯正文，不含 frontmatter） */
    bodyText: string;
    /** 判定「名字在正文里出现过」的最少次数；默认 1 */
    minMentions?: number;
}

/**
 * 从人物列表里取所有「声明为主角」的名字。
 *
 * 与 `findProtagonistName` 的差别：这里要拿**全部**主角名（群像文可能有多个），
 * 而不是第一个。判定口径复用同一个 `roleIndicatesProtagonist`。
 *
 * @param characters - 人物卡列表
 * @returns 主角名数组（去重、去空）
 * @example
 * ```ts
 * collectDeclaredProtagonists([{ 姓名: '苏夜', 身份: '主角' }]); // ['苏夜']
 * ```
 */
export function collectDeclaredProtagonists(
    characters: Array<Record<string, unknown>> | undefined | null,
): string[] {
    if (!characters || characters.length === 0) return [];
    const out: string[] = [];
    for (const character of characters) {
        // 主角判据复用唯一真源（shared/protagonist），避免两处口径漂移
        if (!roleIndicatesProtagonist(character['身份'] ?? character['角色'] ?? character['role'])) continue;
        const raw = character['姓名'] ?? character['name'] ?? character['名称'];
        if (typeof raw !== 'string') continue;
        const name = raw.trim().replace(/\.md$/, '');
        if (name && !out.includes(name)) out.push(name);
    }
    return out;
}

/**
 * 统计名字在正文里出现的次数（纯子串匹配，不做分词）。
 *
 * @param bodyText - 正文
 * @param name - 名字
 * @returns 出现次数
 * @example
 * ```ts
 * countMentions('沈默抬起头，沈默没有说话', '沈默'); // 2
 * ```
 */
export function countMentions(bodyText: string, name: string): number {
    const text = String(bodyText || '');
    const target = String(name || '').trim();
    if (!text || !target) return 0;
    let count = 0;
    let index = text.indexOf(target);
    while (index !== -1) {
        count++;
        index = text.indexOf(target, index + target.length);
    }
    return count;
}

/**
 * 检查设定卡与正文的一致性。
 *
 * 三种结论：
 * - `no-protagonist-declared`：人物卡里没有任何「主角」声明 → 只提示，不阻断
 *   （有些项目就是群像，或者作者还没标主角）；
 * - `protagonist-missing`：声明了主角，但正文一次都没出现（`minMentions` 内）
 *   → high，说明正文写的是别人；
 * - `protagonist-partial`：多个主角声明里有的完全没出现 → medium，
 *   提示可能是配角章，也可能是设定漂移。
 *
 * @param input - 检查输入
 * @returns 问题列表（空数组表示一致）
 * @example
 * ```ts
 * checkSettingConsistency({
 *     characters: [{ 姓名: '苏夜', 身份: '主角' }],
 *     bodyText: '沈默抬起头……',
 * });
 * // [{ code: 'protagonist-missing', severity: 'high', … }]
 * ```
 */
export function checkSettingConsistency(input: ConsistencyInput): ConsistencyIssue[] {
    const body = String(input.bodyText || '');
    const minMentions = Math.max(1, input.minMentions ?? 1);
    const declared = collectDeclaredProtagonists(input.characters);
    const issues: ConsistencyIssue[] = [];

    if (declared.length === 0) {
        issues.push({
            code: 'no-protagonist-declared',
            severity: 'medium',
            message: 'no character card declares a protagonist role',
            params: { declared: [], present: [], missing: [] },
        });
        return issues;
    }

    const present = declared.filter((name) => countMentions(body, name) >= minMentions);
    if (present.length === 0) {
        issues.push({
            code: 'protagonist-missing',
            severity: 'high',
            message: 'declared protagonist(s) never appear in this chapter body',
            params: { declared, present, missing: declared },
        });
        return issues;
    }

    if (present.length < declared.length) {
        const missing = declared.filter((name) => !present.includes(name));
        issues.push({
            code: 'protagonist-partial',
            severity: 'medium',
            message: 'only some declared protagonists appear in this chapter body',
            params: { declared, present, missing },
        });
    }

    return issues;
}

/**
 * 判断检查结果里是否有需要阻断的 high 问题。
 *
 * @param issues - 检查结果
 * @returns 是否存在 high 问题
 * @example
 * ```ts
 * hasBlockingConsistencyIssue([{ code: 'protagonist-missing', severity: 'high', message: '', params: { declared: [], present: [], missing: [] } }]); // true
 * ```
 */
export function hasBlockingConsistencyIssue(issues: readonly ConsistencyIssue[]): boolean {
    return issues.some((issue) => issue.severity === 'high');
}
