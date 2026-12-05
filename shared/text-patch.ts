/**
 * text-patch.ts — 文本局部替换（patch 语义，纯函数）
 *
 * 用于「改一段而不是整文件覆盖」：按原文唯一匹配替换；newText 为空即删除该段。
 * 找不到/多处匹配都拒绝并说明原因，避免误改。
 */

/** patch 结果 */
export interface TextPatchResult {
    /** 是否发生变化 */
    changed: boolean;
    /** 替换后的内容 */
    content: string;
    /** 失败原因 */
    error?: string;
}

/**
 * 对文本做唯一匹配替换。
 *
 * @param content - 原文
 * @param oldText - 要替换的原文（必须唯一出现）
 * @param newText - 新文本；空字符串表示删除该段
 * @returns 结果
 */
export function applyTextPatch(content: string, oldText: string, newText: string): TextPatchResult {
    const original = String(content ?? '');
    const needle = String(oldText ?? '');
    if (!needle) {
        return { changed: false, content: original, error: 'oldText 不能为空' };
    }
    const first = original.indexOf(needle);
    if (first < 0) {
        return { changed: false, content: original, error: '原文中找不到要替换的片段' };
    }
    if (original.indexOf(needle, first + needle.length) >= 0) {
        return { changed: false, content: original, error: '片段在原文中出现多次，请提供更长上下文' };
    }
    const replacement = String(newText ?? '');
    if (replacement === needle) {
        return { changed: false, content: original };
    }
    return {
        changed: true,
        content: original.slice(0, first) + replacement + original.slice(first + needle.length),
    };
}

/**
 * 按字符偏移替换已知片段（同一文本可重复出现，靠偏移定位唯一落点）。
 *
 * 与 applyTextPatch 的唯一匹配「拒绝多处出现」语义相反：调用方已经知道用户
 * 选中的是哪一处（如润色编辑器按选区偏移），此时必须只改那一处，而不是改第一处。
 * 偏移处文本与 oldText 不一致（选区已失效/被改动）时拒绝，交由调用方兜底。
 *
 * @param content - 原文
 * @param oldText - 要替换的片段
 * @param newText - 新文本；空字符串表示删除该段
 * @param offset - oldText 在原文中的起始字符偏移
 * @returns 结果（偏移无效时 changed=false 并给出原因）
 */
export function applyTextPatchAt(content: string, oldText: string, newText: string, offset: number): TextPatchResult {
    const original = String(content ?? '');
    const needle = String(oldText ?? '');
    if (!needle) {
        return { changed: false, content: original, error: 'oldText 不能为空' };
    }
    if (!Number.isInteger(offset) || offset < 0 || offset > original.length - needle.length) {
        return { changed: false, content: original, error: 'offset 越界' };
    }
    if (original.slice(offset, offset + needle.length) !== needle) {
        return { changed: false, content: original, error: '偏移处文本与选中片段不一致' };
    }
    const replacement = String(newText ?? '');
    if (replacement === needle) {
        return { changed: false, content: original };
    }
    return {
        changed: true,
        content: original.slice(0, offset) + replacement + original.slice(offset + needle.length),
    };
}

/**
 * 校验 patch 参数形状。
 *
 * @param patch - 待校验对象
 * @returns 合法返回 null，否则返回原因
 */
export function validateTextPatch(patch: unknown): string | null {
    if (!patch || typeof patch !== 'object') return 'patch 必须是对象';
    const { oldText, newText } = patch as { oldText?: unknown; newText?: unknown };
    if (typeof oldText !== 'string' || !oldText.trim()) return 'oldText 必须是非空字符串';
    if (typeof newText !== 'string') return 'newText 必须是字符串（空字符串表示删除）';
    return null;
}
