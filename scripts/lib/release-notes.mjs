/**
 * release-notes.mjs — 把 docs/releases/next.md 并入 CHANGELOG 与版本发布说明
 *
 * 发版流程：先 bump package.json/version → `npm run release:notes:apply`。
 * 纯函数在此，CLI 在 scripts/release-notes.mjs，便于单测。
 */

const DRAFT_TITLE_RE = /^#\s+.*(?:\r?\n)+/;
const DRAFT_QUOTE_BLOCK_RE = /^(?:>\s?.*(?:\r?\n)+)+/;

/**
 * 去掉 next.md 的草案标题与开头引用块（状态/发版流程），保留正文。
 *
 * @param {string} nextBody - next.md 全文
 * @returns {string} 正文
 */
export function stripDraftHeader(nextBody) {
    let body = String(nextBody || '').replace(/^\uFEFF/, '');
    body = body.replace(DRAFT_TITLE_RE, '');
    body = body.replace(DRAFT_QUOTE_BLOCK_RE, '');
    return body.trim();
}

/**
 * 合并下一版说明到 CHANGELOG。
 *
 * @param {string} changelog - 现有 CHANGELOG 全文
 * @param {string} version - 版本号（不带 v）
 * @param {string} date - 发布日期 YYYY-MM-DD
 * @param {string} nextBody - next.md 全文
 * @returns {{ changelog: string, section: string }}
 */
export function mergeNextIntoChangelog(changelog, version, date, nextBody) {
    const body = stripDraftHeader(nextBody);
    if (!body) throw new Error('next.md 正文为空，拒绝合并');
    const escaped = String(version).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`^##\\s*v?${escaped}(?:\\s|（|$)`, 'm').test(changelog)) {
        throw new Error(`CHANGELOG 已存在 ${version} 节点，拒绝重复合并`);
    }
    const section = `## ${version}（${date}）\n\n${body}\n\n`;
    const match = changelog.match(/^## /m);
    if (!match || match.index === undefined) {
        return { changelog: `${changelog.trimEnd()}\n\n${section}`, section };
    }
    return {
        changelog: changelog.slice(0, match.index) + section + changelog.slice(match.index),
        section,
    };
}

/**
 * 生成 docs/releases/<version>.md。
 *
 * @param {string} version - 版本号（不带 v）
 * @param {string} date - 发布日期 YYYY-MM-DD
 * @param {string} nextBody - next.md 全文
 * @returns {string} 发布说明全文
 */
export function renderReleaseNote(version, date, nextBody) {
    const body = stripDraftHeader(nextBody);
    if (!body) throw new Error('next.md 正文为空，拒绝生成发布说明');
    return `# ${version} —— 升级说明\n\n> 发布日期：${date} · 来源：docs/releases/next.md\n\n${body}\n`;
}

/**
 * 判断 CHANGELOG 是否已有指定版本节点。
 *
 * @param {string} changelog - CHANGELOG 全文
 * @param {string} version - 版本号
 * @returns {boolean} 已存在返回 true
 */
export function hasVersionSection(changelog, version) {
    const escaped = String(version).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^##\\s*v?${escaped}(?:\\s|（|$)`, 'm').test(changelog);
}
