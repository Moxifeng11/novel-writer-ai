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
 * 把 Markdown 标题降一级（跳过代码围栏）。
 *
 * next.md 的 `## 兼容性变更` 合并进 CHANGELOG 后会被当版本节点，
 * check:changelog 直接报「无法解析版本号」；并入时统一降为 ###。
 *
 * @param {string} markdown - 原文
 * @returns {string} 降级后的文本
 */
export function demoteMarkdownHeadings(markdown) {
    let inFence = false;
    return String(markdown || '').split(/\r?\n/).map(line => {
        if (/^\s*```/.test(line)) {
            inFence = !inFence;
            return line;
        }
        if (!inFence && /^#{1,5}\s/.test(line)) return `#${line}`;
        return line;
    }).join('\n');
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
    const section = `## ${version}（${date}）\n\n${demoteMarkdownHeadings(body)}\n\n`;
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

/**
 * 发版前置问题清单（供 CI 的 check:release:notes 使用）。
 *
 * @param {{
 *   version: string,
 *   pkgVersion: string,
 *   nextExists: boolean,
 *   changelog: string,
 *   releaseExists: boolean,
 * }} input - 当前状态
 * @returns {string[]} 问题列表；空数组表示通过
 */
export function collectReleaseNoteProblems(input) {
    const problems = [];
    const version = String(input.version || '').trim();
    if (!version) problems.push('缺少版本号');
    if (version && version !== input.pkgVersion) {
        problems.push(`tag/版本不一致：tag=${version} package.json=${input.pkgVersion}`);
    }
    if (input.nextExists) {
        problems.push('发布时仍存在 docs/releases/next.md 草案：请先运行 npm run release:notes:apply');
    }
    if (version && !hasVersionSection(input.changelog, version)) {
        problems.push(`CHANGELOG 缺少 ${version} 版本节点`);
    }
    if (version && !input.releaseExists) {
        problems.push(`缺少 docs/releases/${version}.md（或 v${version}.md）`);
    }
    return problems;
}
