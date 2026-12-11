/**
 * llm-task-result.ts — LLM 结构化任务的结果契约（AR77 缺陷 225）
 *
 * ## 为什么需要
 *
 * 面板里「调 LLM → 解析 JSON → 直接用」的写法散落在几十个 Modal 里，
 * 每个都自己 `JSON.parse` + `||` 兜底。实测出的问题：
 *
 * | 写法 | 真实后果 |
 * |---|---|
 * | `item.scores?.marketHeat \|\| 70` | LLM 给 0 分被吞成 70 分 |
 * | 不校验类型 | LLM 返回 `"88"`（字符串）→ 求平均值变成字符串拼接 |
 * | 越界不夹紧 | 返回 150 → 雷达图画出画布外 |
 * | 整体缺失逐项兜底 | 用户看到「四项都是 70」的假数据，以为是真实评分 |
 *
 * 本模块只定义**结果形态与判定口径**，不碰 UI、不碰网络。
 *
 * @see docs/STANDARD.md R-T8（LLM 输出必须有消费方）
 */

/**
 * 单个字段的校验结果。
 *
 * `ok` 表示该字段可用；`missing` 表示模型没给；`invalid` 表示给了但不合法
 * （类型错、越界、空串）。调用方必须能区分 `missing` 与 `invalid`：
 * 前者可以用默认值，后者应当让整条结果降级而不是伪造一个默认分。
 */
export type FieldVerdict = 'ok' | 'missing' | 'invalid';

/**
 * 一条 LLM 产出的可信度。
 *
 * - `verified`：所有必填字段都 `ok`
 * - `partial`：必填字段有 `missing`，但无 `invalid`
 * - `rejected`：存在 `invalid` 字段，或 JSON 结构完全不符
 */
export type ItemTrust = 'verified' | 'partial' | 'rejected';

/**
 * 单字段校验的明细。
 */
export interface FieldCheck {
    /** 字段名（用于报告与日志） */
    field: string;
    verdict: FieldVerdict;
    /** 失败原因（仅 invalid/missing 时有值） */
    reason?: string;
}

/**
 * 一条 LLM 产出的校验汇总。
 */
export interface ItemValidation {
    trust: ItemTrust;
    checks: FieldCheck[];
    /** `rejected` 时说明整体为何不可用 */
    rejectReason?: string;
}

/**
 * 数值字段的读取结果（区分「没给」「给了但不合法」「合法」）。
 */
export interface NumberReadResult {
    value: number;
    verdict: FieldVerdict;
    reason?: string;
}

/**
 * 从 LLM 产出里读一个 0-100 的分数。
 *
 * ## 为什么不写成 `item.scores?.x || 70`
 *
 * 那条表达式有三个错误：
 * 1. `0 || 70` = 70 —— 合法的最低分被当成缺失
 * 2. `"88" || 70` = "88" —— 字符串被原样带进下游求和
 * 3. `NaN || 70` 与 `Infinity || 70` 行为不一致
 *
 * ## 口径
 *
 * - 缺失（`undefined`/`null`）→ `missing`，value 取 `fallback`
 * - 非有限数（`NaN`/`Infinity`/布尔/对象）→ `invalid`，value 取 `fallback`
 * - 字符串数字（`"88"`）→ 接受并转 number（模型常见输出），但越界则 `invalid`
 * - 越界（< 0 或 > 100）→ `invalid`，value **夹紧**到边界（不是回退到 fallback，
 *   因为「150 分」说明模型想给高分，夹到 100 比 70 更接近原意）
 *
 * @param raw - 模型原始值
 * @param fallback - 缺失/非法时的取值
 * @returns 读取结果
 */
export function readScoreField(raw: unknown, fallback: number): NumberReadResult {
    if (raw === undefined || raw === null || raw === '') {
        return { value: fallback, verdict: 'missing', reason: '字段缺失' };
    }
    let num: number;
    if (typeof raw === 'number') {
        num = raw;
    } else if (typeof raw === 'string' && raw.trim() !== '') {
        num = Number(raw.trim());
    } else {
        return { value: fallback, verdict: 'invalid', reason: `类型不支持：${typeof raw}` };
    }
    if (!Number.isFinite(num)) {
        return { value: fallback, verdict: 'invalid', reason: '非有限数' };
    }
    if (num < 0 || num > 100) {
        return {
            value: Math.max(0, Math.min(100, num)),
            verdict: 'invalid',
            reason: `越界：${num}`,
        };
    }
    return { value: num, verdict: 'ok' };
}

/**
 * 从 LLM 产出里读一个非空字符串。
 *
 * 空白串按 `missing` 处理（模型常返回 `""` 占位）。
 *
 * @param raw - 模型原始值
 * @param field - 字段名（写入 check 明细）
 * @returns 字符串与判定
 */
export function readTextField(raw: unknown, field: string): { value: string; check: FieldCheck } {
    if (raw === undefined || raw === null) {
        return { value: '', check: { field, verdict: 'missing', reason: '字段缺失' } };
    }
    if (typeof raw !== 'string') {
        return { value: '', check: { field, verdict: 'invalid', reason: `类型不支持：${typeof raw}` } };
    }
    const trimmed = raw.trim();
    if (trimmed === '') {
        return { value: '', check: { field, verdict: 'missing', reason: '空串' } };
    }
    return { value: trimmed, check: { field, verdict: 'ok' } };
}

/**
 * 从 LLM 产出里读一个字符串数组（去空白、去空项、去重、限长）。
 *
 * @param raw - 模型原始值
 * @param field - 字段名
 * @param maxItems - 最多保留几项
 * @returns 数组与判定
 */
export function readStringArrayField(
    raw: unknown,
    field: string,
    maxItems: number,
): { value: string[]; check: FieldCheck } {
    if (raw === undefined || raw === null) {
        return { value: [], check: { field, verdict: 'missing', reason: '字段缺失' } };
    }
    if (!Array.isArray(raw)) {
        return { value: [], check: { field, verdict: 'invalid', reason: `类型不支持：${typeof raw}` } };
    }
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of raw) {
        if (typeof item !== 'string') continue;
        const t = item.trim();
        if (!t || seen.has(t)) continue;
        seen.add(t);
        out.push(t);
        if (out.length >= maxItems) break;
    }
    if (out.length === 0) {
        return { value: [], check: { field, verdict: 'missing', reason: '无有效项' } };
    }
    return { value: out, check: { field, verdict: 'ok' } };
}

/**
 * 汇总字段校验，得出整条产出的可信度。
 *
 * @param checks - 各字段的校验结果
 * @param requiredFields - 必填字段名（不在其中且非 invalid 的字段只记录不降级）
 * @returns 汇总
 */
export function summarizeValidation(
    checks: FieldCheck[],
    requiredFields: string[],
): ItemValidation {
    const required = new Set(requiredFields);
    const invalid = checks.filter(c => c.verdict === 'invalid');
    if (invalid.length > 0) {
        return {
            trust: 'rejected',
            checks,
            rejectReason: invalid.map(c => `${c.field}:${c.reason ?? '非法'}`).join('; '),
        };
    }
    const missingRequired = checks.filter(c => required.has(c.field) && c.verdict === 'missing');
    if (missingRequired.length > 0) {
        return {
            trust: 'partial',
            checks,
            rejectReason: `必填缺失：${missingRequired.map(c => c.field).join(', ')}`,
        };
    }
    return { trust: 'verified', checks };
}

/**
 * 从模型自由文本里提取 JSON 数组。
 *
 * ## 为什么要比 `content.match(/\[[\s\S]*\]/)` 更宽
 *
 * 实测模型有三种输出：
 * 1. 裸数组 `[{...}]` —— 旧写法能处理
 * 2. 包在对象里 `{"ideas":[{...}]}` —— 旧写法取到的是内层数组，但**外层键名丢失**，
 *    调用方无从知道该取哪个键
 * 3. 带说明文字 `好的，以下是 10 个创意：\n[{...}]`
 *
 * 本函数按优先级尝试：整体是数组 → 整体是对象且某个值是数组（取第一个数组值）
 * → 从文本中截取最外层 `[...]`。
 *
 * @param content - 模型原始输出
 * @returns 数组；无法提取时返回 null（调用方据此报「解析失败」，不要伪造空数组）
 */
export function extractJsonArray(content: string): unknown[] | null {
    const text = String(content ?? '').trim();
    if (!text) return null;

    // 去掉 ```json ... ``` 包裹
    const fenced = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();

    // 1) 整体是数组
    if (fenced.startsWith('[')) {
        try {
            const parsed: unknown = JSON.parse(fenced);
            if (Array.isArray(parsed)) return parsed;
        } catch {
            // 落到下面的截取逻辑
        }
    }

    // 2) 整体是对象：取第一个数组值（`{"ideas":[...]}`）
    if (fenced.startsWith('{')) {
        try {
            const parsed: unknown = JSON.parse(fenced);
            if (parsed && typeof parsed === 'object') {
                for (const value of Object.values(parsed as Record<string, unknown>)) {
                    if (Array.isArray(value)) return value;
                }
            }
        } catch {
            // 落到下面的截取逻辑
        }
    }

    // 3) 从文本里截取最外层数组
    const start = fenced.indexOf('[');
    const end = fenced.lastIndexOf(']');
    if (start < 0 || end <= start) return null;
    try {
        const parsed: unknown = JSON.parse(fenced.slice(start, end + 1));
        return Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}
