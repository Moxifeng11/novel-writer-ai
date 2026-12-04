/**
 * i18n-dynamic-keys.mjs — 动态 i18n 键的静态提取与 t() 形态分类
 *
 * 背景：`t('literal')` 由 check-i18n 直接校验；但代码里大量
 * `{ labelKey: 'fingerprint.v1dim.sentenceRhythm' }` 是把字符串存进配置，
 * 运行时再 `t(labelKey)`。这类键拼错不会在构建期报错，界面只显示键名
 * （2026-11-30 实测：7 个 V1 维度标签全部显示 `fingerprint.view.v1dim.*`）。
 *
 * 本模块负责两件事：
 *   1. 旧口径：从源码里找出「以 i18n 键命名的属性值」（属性名白名单，避免把
 *      `entityStatus: 'entityStatus'` 这类数据键误判成文案键）。
 *   2. 新口径（2026-12-05，P2B）：按语法树把每个动态 `t(x)` 调用归类，
 *      能静态校验的归到 template/ternary/owner-attr/map-lookup/helper-return/
 *      guarded，不能校验的必须显式写 `// i18n-dynamic-ok: 原因`，否则门禁失败。
 *      存在性校验由 check-i18n.mjs 用 zh-CN 资源完成。
 */
import ts from 'typescript';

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
    'detailKey',
    'guideKey',
    'itemNameKey',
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
    if (!parts || parts.length === 0) return false;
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

// ---------------------------------------------------------------------------
// 动态 t() 调用的形态分类（2026-12-05，P2B）
// ---------------------------------------------------------------------------

/**
 * 动态 t() 调用形态。
 *
 * - `literal`：t('a.b')，由 check-i18n 的字面量扫描负责，不进分类统计
 * - `template`：t(`a.${x}.b`)，按资源键片段匹配校验
 * - `ternary`：t(cond ? 'a' : 'b')，两个分支都是字面量键
 * - `owner-attr`：t(x.labelKey)，属性名来自 I18N_KEY_OWNERS 白名单，
 *   其字面量赋值已被全仓 extractDynamicI18nKeys 校验
 * - `map-lookup`：t(KEYS[x])，KEYS 是「值全是含点字面量」的常量映射表
 * - `helper-return`：t(keyOf(x))，同文件 helper 只返回含点字面量
 * - `param-literals`：t(labelKey)，值来自同文件函数调用点传入的字面量
 * - `guarded`：t(key) 前有 `hasMessage(key)` 守卫 + fallback（缺键不显示键名）
 * - `annotated`：无法静态校验，但在调用处显式写了 `// i18n-dynamic-ok: 原因`
 * - `unresolved`：无法静态校验也没标注 → 门禁失败
 */
export const DYNAMIC_T_KINDS = Object.freeze([
    'literal',
    'template',
    'ternary',
    'owner-attr',
    'map-lookup',
    'helper-return',
    'param-literals',
    'guarded',
    'annotated',
    'unresolved',
]);

/** 标注注释的固定前缀（必须带原因，空原因视为未标注） */
export const DYNAMIC_T_OK_MARKER = 'i18n-dynamic-ok:';

const MAX_RESOLVE_DEPTH = 3;

function lineNumber(sf, node) {
    return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function unwrapExpr(node) {
    let current = node;
    while (current) {
        if (ts.isParenthesizedExpression(current) || ts.isNonNullExpression(current) || ts.isAsExpression(current)) {
            current = current.expression;
            continue;
        }
        if (typeof ts.isSatisfiesExpression === 'function' && ts.isSatisfiesExpression(current)) {
            current = current.expression;
            continue;
        }
        break;
    }
    return current;
}

/** 取表达式尾部的属性名：x.labelKey / x?.labelKey ?? '' → labelKey */
function tailPropertyName(node) {
    const current = unwrapExpr(node);
    if (ts.isPropertyAccessExpression(current)) return current.name.text;
    if (ts.isBinaryExpression(current)) return tailPropertyName(current.left);
    if (ts.isConditionalExpression(current)) {
        return tailPropertyName(current.whenTrue) ?? tailPropertyName(current.whenFalse);
    }
    return null;
}

function templateParts(node) {
    const parts = [node.head.text];
    for (const span of node.templateSpans) parts.push(span.literal.text);
    return parts;
}

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasGuardMarker(source, exprText, position) {
    if (!exprText) return false;
    const before = source.slice(0, position);
    return new RegExp('hasMessage\\s*\\(\\s*' + escapeRegExp(exprText) + '\\s*[),]').test(before);
}

/** 同文件里最后一次出现在 position 之前的同名 const 声明 */
function resolveConstInitializer(sf, name, position) {
    let found = null;
    const visit = node => {
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer) {
            if (node.getEnd() <= position) found = node.initializer;
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return found;
}

/** 找到包含 position 的函数（或方法）参数名索引 */
function findEnclosingParamIndex(sf, name, position) {
    let hit = null;
    const visit = node => {
        if (hit) return;
        if (
            (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node)) &&
            node.getStart(sf) <= position &&
            node.getEnd() >= position
        ) {
            const params = node.parameters ?? [];
            for (let index = 0; index < params.length; index += 1) {
                const param = params[index];
                if (ts.isIdentifier(param.name) && param.name.text === name) {
                    hit = { fn: node, index };
                    break;
                }
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return hit;
}

/**
 * 收集同文件里对某个函数声明 / 方法名 / 属性名的调用点实参。
 *
 * @returns {ts.Node[] | null} 每个调用点上同一位置的实参；调用点缺参返回 null
 */
function collectCallSiteArgs(sf, fn, paramIndex) {
    let calleeName = null;
    if (ts.isFunctionDeclaration(fn) && fn.name) calleeName = fn.name.text;
    else if (ts.isMethodDeclaration(fn) && fn.name && ts.isIdentifier(fn.name)) calleeName = fn.name.text;
    if (!calleeName) return null;
    const args = [];
    const visit = node => {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === calleeName) {
            args.push(node.arguments[paramIndex] ?? null);
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return args.length > 0 ? args : null;
}

/** 把「字面量 / 三元字面量 / 模板」实参直接摊平成键，其余返回 null */
function flattenLiteralKeys(node) {
    const current = unwrapExpr(node);
    if (ts.isStringLiteral(current) || ts.isNoSubstitutionTemplateLiteral(current)) {
        return current.text.includes('.') ? [current.text] : [];
    }
    if (ts.isConditionalExpression(current)) {
        const keys = [];
        for (const branch of [current.whenTrue, current.whenFalse]) {
            const flattened = flattenLiteralKeys(branch);
            if (flattened === null) return null;
            keys.push(...flattened);
        }
        return keys;
    }
    return null;
}

/**
 * 判断动态 t() 第一个实参属于哪种形态。
 *
 * @returns {{ kind: string, owner?: string, mapName?: string, helperName?: string, parts?: string[], keys?: string[], raw?: string }}
 */
function classifyArg(argNode, ctx, depth = 0) {
    const { source, sf, position } = ctx;
    const node = unwrapExpr(argNode);
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return { kind: 'literal' };
    if (ts.isTemplateExpression(node)) {
        return { kind: 'template', parts: templateParts(node), raw: node.getText(sf) };
    }
    if (ts.isBinaryExpression(node)) {
        const sub = classifyArg(node.left, ctx, depth);
        if (sub.kind !== 'literal') return sub;
    }
    if (ts.isConditionalExpression(node)) {
        const whenTrue = unwrapExpr(node.whenTrue);
        const whenFalse = unwrapExpr(node.whenFalse);
        if (ts.isStringLiteral(whenTrue) && ts.isStringLiteral(whenFalse)) {
            const keys = [whenTrue.text, whenFalse.text].filter(key => key.includes('.'));
            if (keys.length) return { kind: 'ternary', keys };
        }
        const literalKeys = flattenLiteralKeys(node);
        if (literalKeys && literalKeys.length) return { kind: 'ternary', keys: literalKeys };
        return { kind: 'unresolved', raw: node.getText(sf) };
    }
    if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression)) {
        return { kind: 'map-lookup', mapName: node.expression.text };
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        return { kind: 'helper-return', helperName: node.expression.text };
    }
    const owner = tailPropertyName(node);
    if (owner && I18N_KEY_OWNERS.includes(owner)) return { kind: 'owner-attr', owner };
    const exprText = node.getText(sf);
    const guarded = hasGuardMarker(source, exprText, position);
    if (ts.isIdentifier(node) && depth < MAX_RESOLVE_DEPTH) {
        const init = resolveConstInitializer(sf, node.text, position);
        if (init) {
            const sub = classifyArg(init, ctx, depth + 1);
            if (sub.kind !== 'unresolved' && sub.kind !== 'literal') return sub;
        }
        const param = findEnclosingParamIndex(sf, node.text, position);
        if (param) {
            const callArgs = collectCallSiteArgs(sf, param.fn, param.index);
            if (callArgs) {
                const keys = [];
                let allLiteral = true;
                for (const arg of callArgs) {
                    if (!arg) { allLiteral = false; break; }
                    const flattened = flattenLiteralKeys(arg);
                    if (flattened === null) { allLiteral = false; break; }
                    keys.push(...flattened);
                }
                if (allLiteral && keys.length) return { kind: 'param-literals', keys, paramName: node.text };
            }
        }
    }
    if (guarded) return { kind: 'guarded' };
    return { kind: 'unresolved', raw: exprText };
}

/**
 * 提取 `// i18n-dynamic-ok: 原因` 标注（同一行或上一行）。
 *
 * @returns {string | null} 原因；无标注或原因为空返回 null
 */
function annotationReason(source, sf, node) {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
    const lines = source.split(/\r?\n/);
    for (const index of [line, line - 1]) {
        if (index < 0 || index >= lines.length) continue;
        const at = lines[index].indexOf(DYNAMIC_T_OK_MARKER);
        if (at < 0) continue;
        const reason = lines[index].slice(at + DYNAMIC_T_OK_MARKER.length).trim();
        if (reason) return reason;
    }
    return null;
}

/**
 * 分类一份源码里的全部动态 t() 调用（字面量实参也会返回，kind 为 literal）。
 *
 * @param {string} source - 源码文本
 * @param {string} [fileName] - 仅用于解析（不读盘）
 * @returns {Array<{ kind: string, line: number, text: string, reason?: string }>} 调用列表
 */
export function classifyDynamicTCalls(source, fileName = 'source.ts') {
    const text = String(source ?? '');
    const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
    const sites = [];
    const visit = node => {
        if (
            ts.isCallExpression(node) &&
            ts.isIdentifier(node.expression) &&
            node.expression.text === 't' &&
            node.arguments.length > 0
        ) {
            const arg = node.arguments[0];
            const position = node.getStart(sf);
            const classified = classifyArg(arg, { source: text, sf, position });
            const reason = annotationReason(text, sf, node);
            const kind = classified.kind === 'literal' || classified.kind === 'guarded'
                ? classified.kind
                : (reason && classified.kind === 'unresolved' ? 'annotated' : classified.kind);
            sites.push({
                ...classified,
                kind,
                ...(kind === 'annotated' ? { reason } : {}),
                line: lineNumber(sf, node),
                text: arg.getText(sf).replace(/\s+/g, ' '),
            });
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return sites;
}

/**
 * 提取「值全是含点字面量」的常量映射表：`const KEYS = { a: 'x.y' }`。
 *
 * 只要有一个字符串值不含点，就认为它不是 i18n 键表（可能是数据枚举），整张表跳过。
 *
 * @param {string} source - 源码文本
 * @returns {Array<{ name: string, values: string[], line: number }>} 映射表列表
 */
export function extractStringKeyMaps(source) {
    const text = String(source ?? '');
    const sf = ts.createSourceFile('source.ts', text, ts.ScriptTarget.Latest, true);
    const maps = [];
    const visit = node => {
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
            const init = unwrapExpr(node.initializer);
            if (ts.isObjectLiteralExpression(init)) {
                const values = [];
                let isKeyMap = true;
                for (const property of init.properties) {
                    if (!ts.isPropertyAssignment(property)) { isKeyMap = false; break; }
                    const value = unwrapExpr(property.initializer);
                    if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) {
                        if (!value.text.includes('.')) { isKeyMap = false; break; }
                        values.push(value.text);
                    } else {
                        isKeyMap = false;
                        break;
                    }
                }
                if (isKeyMap && values.length > 0) {
                    maps.push({ name: node.name.text, values, line: lineNumber(sf, node) });
                }
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return maps;
}

/**
 * 提取同文件某个 helper 里所有「含点字符串字面量」——用于 t(helper(x)) 的校验。
 *
 * 取全集而不是只取 return 表达式：helper 常写成 switch/if 链，
 * 多校验几个字面量不会误伤（它们本来就该是资源键）。
 *
 * @param {string} source - 源码文本
 * @param {string} functionName - 函数名
 * @returns {string[]} 字面量候选键
 */
export function extractReturnedStringLiterals(source, functionName) {
    const text = String(source ?? '');
    const sf = ts.createSourceFile('source.ts', text, ts.ScriptTarget.Latest, true);
    let found = null;
    const visit = node => {
        if (found) return;
        if (ts.isFunctionDeclaration(node) && node.name && node.name.text === functionName) found = node;
        ts.forEachChild(node, visit);
    };
    visit(sf);
    if (!found) return [];
    const keys = [];
    const walk = node => {
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
            if (node.text.includes('.')) keys.push(node.text);
        }
        ts.forEachChild(node, walk);
    };
    walk(found);
    return [...new Set(keys)];
}

/**
 * 全仓分析动态 t() 调用：判定每处能否静态校验，并给出资源缺失清单。
 *
 * @param {Array<{ path: string, source: string }>} files - 待扫描文件
 * @param {ReadonlySet<string>} knownKeys - zh-CN 资源拍平后的键集合
 * @returns {{
 *   sites: Array<{ path: string, line: number, kind: string, text: string, reason?: string }>,
 *   verified: number,
 *   annotated: number,
 *   unresolved: Array<{ path: string, line: number, text: string }>,
 *   missingKeys: Array<{ path: string, line: number, key: string, via: string }>,
 * }}
 */
export function analyzeDynamicTCallSites(files, knownKeys) {
    const mapCatalog = new Map();
    const duplicateMaps = new Set();
    for (const file of files) {
        for (const map of extractStringKeyMaps(file.source)) {
            if (mapCatalog.has(map.name)) duplicateMaps.add(map.name);
            else mapCatalog.set(map.name, { ...map, path: file.path });
        }
    }
    const result = { sites: [], verified: 0, annotated: 0, unresolved: [], missingKeys: [] };
    for (const file of files) {
        const localMaps = new Map(extractStringKeyMaps(file.source).map(map => [map.name, map]));
        for (const site of classifyDynamicTCalls(file.source, file.path)) {
            if (site.kind === 'literal') continue;
            result.sites.push({ path: file.path, ...site });
            if (site.kind === 'unresolved') {
                result.unresolved.push({ path: file.path, line: site.line, text: site.text });
                continue;
            }
            if (site.kind === 'annotated') {
                result.annotated += 1;
                continue;
            }
            if (site.kind === 'template') {
                const parts = site.parts ?? [];
                const matched = Array.from(knownKeys).some(key => matchesTemplateKey(key, parts));
                if (!matched) result.missingKeys.push({ path: file.path, line: site.line, key: site.raw ?? site.text, via: 'template' });
                result.verified += 1;
                continue;
            }
            if (site.kind === 'ternary' || site.kind === 'param-literals') {
                for (const key of site.keys ?? []) {
                    if (!knownKeys.has(key)) result.missingKeys.push({ path: file.path, line: site.line, key, via: site.kind });
                }
                result.verified += 1;
                continue;
            }
            if (site.kind === 'map-lookup') {
                const local = localMaps.get(site.mapName);
                const map = local ?? (duplicateMaps.has(site.mapName) ? null : mapCatalog.get(site.mapName));
                if (!map) {
                    result.unresolved.push({ path: file.path, line: site.line, text: site.text });
                    continue;
                }
                for (const key of map.values) {
                    if (!knownKeys.has(key)) result.missingKeys.push({ path: file.path, line: site.line, key, via: 'map:' + map.name });
                }
                result.verified += 1;
                continue;
            }
            if (site.kind === 'helper-return') {
                const keys = extractReturnedStringLiterals(file.source, site.helperName);
                if (keys.length === 0) {
                    result.unresolved.push({ path: file.path, line: site.line, text: site.text });
                    continue;
                }
                for (const key of keys) {
                    if (!knownKeys.has(key)) result.missingKeys.push({ path: file.path, line: site.line, key, via: 'helper:' + site.helperName });
                }
                result.verified += 1;
                continue;
            }
            // owner-attr / guarded：由全仓 owner 字面量与 hasMessage 守卫保证
            result.verified += 1;
        }
    }
    return result;
}
