/**
 * i18n-dynamic-keys.mjs — 动态 i18n 键的静态提取
 *
 * 背景：`t('literal')` 由 check-i18n 直接校验；但代码里大量
 * `{ labelKey: 'fingerprint.v1dim.sentenceRhythm' }` 是把字符串存进配置，
 * 运行时再 `t(labelKey)`。这类键拼错不会在构建期报错，界面只显示键名
 * （2026-11-30 实测：7 个 V1 维度标签全部显示 `fingerprint.view.v1dim.*`）。
 *
 * 本模块只负责“从源码里找出以 i18n 键命名的属性值”，存在性校验由
 * check-i18n.mjs 用 zh-CN 资源完成。属性名白名单刻意收窄，避免把
 * `entityStatus: 'entityStatus'` 这类数据键误判成文案键。
 */

/** 允许承载 i18n 键的属性名（按需扩展，扩展时同步测试） */
export const I18N_KEY_OWNERS = [
    'labelKey',
    'descKey',
    'descriptionKey',
    'nameKey',
    'titleKey',
    'unitKey',
    'pluralKey',
    'hintKey',
    'placeholderKey',
    'textKey',
    'ariaKey',
    'tooltipKey',
    'subtitleKey',
    'emptyKey',
    'errorKey',
    'actionKey',
    'labelNameKey',
    'i18nKey',
];

const OWNER_PATTERN = I18N_KEY_OWNERS.join('|');

/**
 * 从一份 TS/JS 源码中提取动态 i18n 键引用。
 *
 * 只匹配 `owner: 'a.b.c'` / `owner: "a.b.c"` 形式；值必须含 `.`
 * （无点的值更可能是枚举/数据键）。
 *
 * @param {string} source - 源码文本
 * @returns {Array<{ owner: string, key: string }>} 引用列表（可能重复）
 */
export function extractDynamicI18nKeys(source) {
    const out = [];
    const re = new RegExp(`\\b(${OWNER_PATTERN})\\s*:\\s*(['"])([^'"]+)\\2`, 'g');
    for (const match of String(source ?? '').matchAll(re)) {
        const key = match[3];
        if (!key.includes('.')) continue;
        out.push({ owner: match[1], key });
    }
    return out;
}

/**
 * 提取模板字面量键：`t(\`prefix.${x}.suffix\`)`。
 *
 * 变量展开值不可静态知道，只保留字面量片段（parts），
 * 由资源侧检查“是否存在按顺序匹配这些片段的键”。
 *
 * @param {string} source - 源码文本
 * @returns {Array<{ parts: string[], raw: string }>} 模板键片段
 */
export function extractTemplateI18nKeys(source) {
    const out = [];
    const re = /\bt\(\s*`([^`]*)`/g;
    for (const match of String(source ?? '').matchAll(re)) {
        const template = match[1];
        if (!template.includes('${') || !template.includes('.')) continue;
        const parts = template.split(/\$\{[^}]+\}/g);
        if (parts.length < 2) continue;
        out.push({ parts, raw: template });
    }
    return out;
}

/**
 * 判断资源键是否匹配模板片段（首段前缀、末段后缀、中间段按顺序出现）。
 *
 * @param {string} key - 资源键
 * @param {string[]} parts - 模板字面量片段
 * @returns {boolean} 是否匹配
 */
export function matchesTemplateKey(key, parts) {
    if (parts.length === 0) return false;
    const first = parts[0];
    const last = parts[parts.length - 1];
    if (!key.startsWith(first) || !key.endsWith(last)) return false;
    let cursor = first.length;
    for (const part of parts.slice(1, -1)) {
        if (!part) continue;
        const index = key.indexOf(part, cursor);
        if (index < 0) return false;
        cursor = index + part.length;
    }
    return true;
}

/**
 * 提取三元表达式里的两个字面量键：`t(cond ? 'a' : 'b')`。
 *
 * @param {string} source - 源码文本
 * @returns {string[]} 字面量键（可能重复）
 */
export function extractTernaryI18nKeys(source) {
    const out = [];
    const re = /\bt\([^)]*\?\s*(['"])([^'"]+)\1\s*:\s*(['"])([^'"]+)\3/g;
    for (const match of String(source ?? '').matchAll(re)) {
        for (const key of [match[2], match[4]]) {
            if (key.includes('.')) out.push(key);
        }
    }
    return out;
}

/**
 * 在给定文件集合里找出资源中不存在的动态键。
 *
 * @param {Array<{ path: string, source: string }>} files - 待扫描文件
 * @param {ReadonlySet<string>} knownKeys - zh-CN 资源拍平后的键集合
 * @returns {Array<{ path: string, owner: string, key: string }>} 未知键
 */
export function findUnknownDynamicKeys(files, knownKeys) {
    const unknown = [];
    for (const file of files) {
        for (const ref of extractDynamicI18nKeys(file.source)) {
            if (!knownKeys.has(ref.key)) unknown.push({ path: file.path, ...ref });
        }
    }
    return unknown;
}
