/**
 * canon-book.ts — canon 虚拟书的命名与识别（唯一真源）
 *
 * 放在 shared 而不是 engine：services 层（启动期孤儿清理）也要判断 canon 书，
 * 而分层门禁禁止 services → engine 的运行时依赖。engine/canon-vector-indexer.ts
 * 继续 re-export 这些符号，保持既有导入路径可用。
 */

/** canon 虚拟书的 bookId 前缀（检索侧据此识别） */
export const CANON_BOOK_PREFIX = 'canon:';

/**
 * 项目对应的 canon 虚拟书 id。
 *
 * @param projectPath - 项目路径
 * @returns 形如 `canon:长篇小说/书A`
 *
 * @example
 * canonBookIdFor('长篇小说/书A') // => 'canon:长篇小说/书A'
 */
export function canonBookIdFor(projectPath: string): string {
    const normalized = String(projectPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    return `${CANON_BOOK_PREFIX}${normalized || 'default'}`;
}

/**
 * 判断 bookId 是否为 canon 虚拟书。
 *
 * @param bookId - 书籍 id
 * @returns 布尔值
 */
export function isCanonBookId(bookId: string): boolean {
    return String(bookId || '').startsWith(CANON_BOOK_PREFIX);
}

/**
 * canon bookId 对应的向量文件名（稳定哈希，单段且 Windows 合法）。
 *
 * @param bookId - canon 虚拟书 id
 * @returns 形如 `canon_1a2b3c4d` 的安全文件名（不含扩展名）
 */
export function canonVectorStorageId(bookId: string): string {
    const raw = String(bookId || '');
    // FNV-1a 32bit：无依赖、跨会话稳定；碰撞由文件内 bookId 兜底。
    let hash = 0x811c9dc5;
    for (let i = 0; i < raw.length; i++) {
        hash ^= raw.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return `canon_${hash.toString(16).padStart(8, '0')}`;
}

/**
 * 从 canon bookId 反解项目路径。
 *
 * @param bookId - 书籍 id
 * @returns 项目路径；非 canon 书返回空串
 */
export function projectPathFromCanonBookId(bookId: string): string {
    return isCanonBookId(bookId) ? bookId.slice(CANON_BOOK_PREFIX.length) : '';
}
