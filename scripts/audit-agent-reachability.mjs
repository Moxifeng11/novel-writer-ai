#!/usr/bin/env node
/**
 * audit-agent-reachability.mjs — 采集「命令 → agent 可达性」底账
 *
 * 用途：生成 docs/generated/agent-reachability.json，作为
 * docs/architecture/MODULE-MAP.md 的数据源与后续门禁的基线。
 *
 * 判定口径（必须可机器复现，不允许靠肉眼）：
 * 1. 命令清单 = core/command-registry.ts 的 COMMANDS 表（id 为唯一真相）；
 * 2. 是否在内部注册 = registerInternalCommands() 内出现的 CommandIds.*（run_command 可达）；
 * 3. 执行器动作类型 = ui/command-ui-executor.ts 对应 case 分支的第一条实质语句：
 *    - 'open-modal'  : new XxxModal(...).open()
 *    - 'open-view'   : plugin.openXxx() / workspace.getLeavesOfType
 *    - 'action'      : 直接调用服务/执行逻辑
 *    - 'unknown'     : 未匹配（需人工复核）
 * 4. agent 专用工具 = engine/agent/harness/*.ts 中 name: '...' 定义。
 *
 * 输出只读，不修改任何源码。
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const registrySrc = read('core/command-registry.ts');
const executorSrc = read('ui/command-ui-executor.ts');
const mainSrc = read('main.ts');

/** 从 COMMANDS 表抽取命令 id（按出现顺序） */
function collectCommandIds(src) {
    const ids = [];
    for (const m of src.matchAll(/id:\s*CommandIds\.([A-Z0-9_]+)/g)) {
        if (!ids.includes(m[1])) ids.push(m[1]);
    }
    return ids;
}

/** 从 COMMANDS 表抽取分组（group: CommandGroup.Xxx）与名称 */
function collectCommandMeta(src) {
    const meta = new Map();
    const re = /\{\s*id:\s*CommandIds\.([A-Z0-9_]+),\s*name:\s*'([^']*)'[\s\S]{0,400}?group:\s*CommandGroup\.([A-Za-z]+)/g;
    for (const m of src.matchAll(re)) {
        if (!meta.has(m[1])) meta.set(m[1], { id: m[1], name: m[2], group: m[3] });
    }
    return meta;
}

/** registerInternalCommands 覆盖的 id（run_command 可达） */
function collectInternallyRegistered(src) {
    const start = src.indexOf('registerInternalCommands');
    const end = src.indexOf('registerObsidianCommands');
    const body = start >= 0 && end > start ? src.slice(start, end) : '';
    const set = new Set();
    for (const m of body.matchAll(/CommandIds\.([A-Z0-9_]+)/g)) set.add(m[1]);
    return set;
}

/**
 * 判定 UI 执行器某个 case 的动作类型。
 *
 * 只看 case 到下一个 case 之间的代码体，避免跨分支误判。
 * 对 `this.xxx()` 形式的委托，再解析该类里同名方法体二次判定——
 * 否则「打开版本历史」会被错判成 action（实际是开弹窗）。
 *
 * @param src - command-ui-executor.ts 全文
 * @returns id → { kind, delegate }
 */
function classifyExecutorCases(src) {
    const out = new Map();
    const marks = [...src.matchAll(/case\s+CommandIds\.([A-Z0-9_]+)\s*:/g)];
    // 共享 case 组（A: B: C: { ... }）：A/B 后面直接跟下一个 case 标签，
    // 真正实现体从最后一个标签之后开始。先把连续标签归成一组，共享同一段实现体。
    const groups = [];
    let current = null;
    for (let i = 0; i < marks.length; i++) {
        const id = marks[i][1];
        const start = marks[i].index;
        const nextStart = i + 1 < marks.length ? marks[i + 1].index : src.length;
        const segment = src.slice(start, nextStart);
        // 去掉自身标签后是否还有实质代码（有 = 该标签带实现体，共享组到此结束）
        const afterLabel = segment.replace(/^case\s+CommandIds\.[A-Z0-9_]+\s*:/, '');
        const hasBody = afterLabel.trim().length > 0;
        if (!current) {
            current = { ids: [id], bodyStart: start };
        } else {
            current.ids.push(id);
        }
        if (hasBody) {
            current.body = segment;
            groups.push(current);
            current = null;
        }
    }
    if (current) {
        // 末尾只有标签没有实现：整组标注 unknown，交人工复核
        for (const id of current.ids) out.set(id, { kind: 'unknown', delegate: '' });
    }

    for (const group of groups) {
        const body = group.body || '';
        let kind = 'unknown';
        let delegate = '';
        if (/\.open\(\)/.test(body)) kind = 'open-modal';
        else if (/(?:void\s+)?plugin\.open[A-Z]\w*\(|revealLeaf|setViewState|openView\(/.test(body)) kind = 'open-view';
        else if (/this\.(open[A-Z]\w*)\s*\(/.test(body)) {
            // 2027-01-02：`await this.openXxx()` 是委托（可能开 Modal / 开视图 / 干活），
            // 旧实现先被 /await\s+/ 判成 action → 交给 classifyDelegate 二次判定。
            delegate = /this\.(open[A-Z]\w*)\s*\(/.exec(body)[1];
            kind = 'delegate';
        }
        else if (/await\s+open[A-Z]\w*\(/.test(body)) {
            // 导入的辅助函数（openSceneConfirmForChapter / openProjectMemoryManager 等）
            const fn = /await\s+(open[A-Z]\w*)\s*\(/.exec(body)[1];
            delegate = `@import:${fn}`;
            kind = 'delegate';
        }
        else if (/this\.([a-zA-Z]\w*)\s*\(/.test(body)) {
            // 2027-01-02：`this.foo()`（含 expandText / runConsistencyAudit 等）一律先当 delegate
            // 解析方法体（开 Modal → open-modal，开视图 → open-view，干活 → action）。
            delegate = /this\.([a-zA-Z]\w*)\s*\(/.exec(body)[1];
            kind = 'delegate';
        }
        else if (/await\s+|executeCommand|run\w+\(|Manager\.|Service\./.test(body)) kind = 'action';
        else if (/plugin\.\w+\s*\(|getTtsPlayer|return true/.test(body)) kind = 'action';
        else {
            const call = body.match(/this\.([a-zA-Z]\w*)\s*\(/);
            if (call) {
                delegate = call[1];
                kind = 'delegate';
            }
        }
        for (const id of group.ids) {
            if (!out.has(id)) out.set(id, { kind, delegate });
        }
    }
    return out;
}

/**
 * 对 delegate 方法二次判定：在同一个类里找方法体，看它开界面还是干活。
 *
 * @param src - command-ui-executor.ts 全文
 * @param method - 方法名
 * @returns 动作类型
 */
function classifyDelegate(src, method, executorSrc = '') {
    // 2027-01-02：必须锚定**方法定义**（行首 4 空格缩进 + 修饰符 + 方法名），
    // 旧实现 `src.search(new RegExp(...))` 无锚点 → 会命中调用点 `this.openXxx()`，
    // 把后面整片方法体都算进 body，导致 openFingerprintLibrary 被误判成 open-modal。
    const defRe = new RegExp(`[\\r\\n]    (?:private\\s+|public\\s+|protected\\s+|async\\s+)*${method}\\s*\\([^)]*\\)\\s*:\\s*[^{]*\\{`);
    const m = defRe.exec(src);
    if (!m) return 'unknown';
    const start = m.index + m[0].length;
    let depth = 1;
    let i = start;
    while (i < src.length && depth > 0) {
        const ch = src[i];
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
        i++;
    }
    const body = src.slice(start, Math.min(i, start + 6000));
    if (/\.open\(\)/.test(body)) return 'open-modal';
    if (/getLeavesOfType|revealLeaf|setViewState|openView/.test(body)) return 'open-view';
    // 2027-01-02：方法体调用导入的辅助函数（openSceneConfirmForChapter / openProjectMemoryManager）
    // → 再解析那个函数的函数体（可能开 Modal）。
    const helperCall = /(?:await\s+)?(open[A-Z]\w*)\s*\(/.exec(body);
    if (helperCall) return classifyImportedHelper(executorSrc || src, helperCall[1]);
    return 'action';
}

/**
 * 解析 `plugin.openXxx()` 委托：到 main.ts 找同名方法体，看它是开模态/视图还是动作。
 * 2027-01-02：旧实现把所有 plugin.openX 一律记 open-view，但其中 7 个实际是 Modal
 * （JobCenter/ProjectHealth/AssetRegistry/UsageLedger/BackupCenter/Onboarding/WritingStats）。
 *
 * @param mainSrc - main.ts 全文
 * @param method - 方法名（如 openJobCenter）
 * @returns 动作类型
 */
function classifyPluginOpen(mainSrc, method) {
    const re = new RegExp(`(?:public|private|protected|async)?\\s*${method}\\s*\\([^)]*\\)\\s*:\\s*[^{]*\\{`);
    const m = re.exec(mainSrc);
    if (!m) return 'open-view';
    const start = m.index + m[0].length;
    let depth = 1;
    let i = start;
    while (i < mainSrc.length && depth > 0) {
        const ch = mainSrc[i];
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
        i++;
    }
    const body = mainSrc.slice(start, Math.min(i, start + 4000));
    if (/\.open\(\)/.test(body)) return 'open-modal';
    if (/getLeavesOfType|revealLeaf|setViewState|openView/.test(body)) return 'open-view';
    return 'action';
}


/**
 * 解析从其它模块 import 的辅助函数（如 openSceneConfirmForChapter / openProjectMemoryManager）：
 * 读对应文件，看函数体是否 new XxxModal(...).open()。
 *
 * @param executorSrc - command-ui-executor.ts 全文
 * @param fn - 被调用的函数名
 * @returns 动作类型
 */
function classifyImportedHelper(executorSrc, fn, depth = 2) {
    // 注意：这是 RegExp 字符串（不是正则字面量），反斜杠必须双写为 \s 等。
    const imp = new RegExp('import\\s*\\{[^}]*\\b' + fn + '\\b[^}]*\\}\\s*from\\s*[\'"]([^\'"]+)[\'"]').exec(executorSrc);
    if (!imp) return 'action';
    const rel = imp[1].replace(/^@\//, '').replace(/^\.\//, 'ui/');
    const candidates = [rel, rel + '.ts', rel.replace(/^ui\//, '') + '.ts'];
    for (const c of candidates) {
        const full = path.join(root, c);
        if (!fs.existsSync(full)) continue;
        const src = fs.readFileSync(full, 'utf8');
        return classifyHelperInFile(src, fn, depth);
    }
    return 'action';
}

/**
 * 在单个文件内解析 `function openXxx(` 的函数体；若体里又调用了另一个 openXxx 辅助函数
 * （如 openSceneConfirmForChapter → openSceneConfirmWizard，可能跨文件 import），递归跟进。
 *
 * @param src - 文件全文
 * @param fn - 函数名
 * @param depth - 剩余递归层数
 * @returns 动作类型
 */
function classifyHelperInFile(src, fn, depth) {
    const m = new RegExp('(?:export\\s+)?(?:async\\s+)?function\\s+' + fn + '\\b[^{]*\\{').exec(src);
    if (!m) return 'action';
    const start = m.index + m[0].length;
    let brace = 1;
    let j = start;
    while (j < src.length && brace > 0) {
        const ch = src[j];
        if (ch === '{') brace++;
        else if (ch === '}') brace--;
        j++;
    }
    const body = src.slice(start, j);
    if (/\.open\(\)/.test(body)) return 'open-modal';
    if (/getLeavesOfType|revealLeaf|setViewState|openView/.test(body)) return 'open-view';
    if (depth > 0) {
        // 同文件内下一个 openXxx 调用
        const stripped = body.replace(new RegExp('\\b' + fn + '\\b'), '');
        const next = /(?:await\s+)?(open[A-Z]\w*)\s*\(/.exec(stripped);
        if (next) {
            const inFile = src.search(new RegExp('(?:export\\s+)?(?:async\\s+)?function\\s+' + next[1] + '\\b'));
            if (inFile >= 0) return classifyHelperInFile(src, next[1], depth - 1);
            // 跨文件：解析本文件对 next 的 import
            const nextImp = new RegExp('import\\s*\\{[^}]*\\b' + next[1] + '\\b[^}]*\\}\\s*from\\s*[\'"]([^\'"]+)[\'"]').exec(src);
            if (nextImp) return classifyImportedHelper(src, next[1], depth - 1);
        }
    }
    return 'action';
}

/** 采集 agent 专属工具名 */
function collectAgentTools() {
    const dir = path.join(root, 'engine/agent/harness');
    const tools = [];
    for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.ts'))) {
        const src = fs.readFileSync(path.join(dir, file), 'utf8');
        for (const m of src.matchAll(/name:\s*'([a-z][a-z0-9_]{2,})'/g)) {
            // 排除参数名等噪声：工具定义必须同时有 description/parameters 邻域
            const idx = m.index ?? 0;
            const near = src.slice(idx, idx + 400);
            if (!/parameters:|execute:/.test(near)) continue;
            if (!tools.some(t => t.name === m[1])) tools.push({ name: m[1], file });
        }
    }
    return tools;
}

const ids = collectCommandIds(registrySrc);
const meta = collectCommandMeta(registrySrc);
const internal = collectInternallyRegistered(registrySrc);
const executor = classifyExecutorCases(executorSrc);
const agentTools = collectAgentTools();

const commands = ids.map((id) => {
    const cls = executor.get(id);
    let executorKind = cls?.kind ?? 'no-case';
    let via = '';
    if (executorKind === 'delegate' && cls?.delegate) {
        if (cls.delegate.startsWith('@import:')) {
            const fn = cls.delegate.slice('@import:'.length);
            executorKind = classifyImportedHelper(executorSrc, fn);
            via = fn;
        } else {
            executorKind = classifyDelegate(executorSrc, cls.delegate, executorSrc);
            via = cls.delegate;
        }
    }
    // 2027-01-02：plugin.openX() 委托再解析到 main.ts（7 个 openX 实为 Modal）
    if (executorKind === 'open-view') {
        const caseIdx = executorSrc.indexOf(`case CommandIds.${id}`);
        if (caseIdx >= 0) {
            const seg = executorSrc.slice(caseIdx, caseIdx + 600);
            const openCall = /plugin\.(open[A-Z]\w*)\s*\(/.exec(seg);
            if (openCall) {
                const resolved = classifyPluginOpen(mainSrc, openCall[1]);
                if (resolved !== 'open-view') {
                    executorKind = resolved;
                    via = openCall[1];
                }
            }
        }
    }
    // no-case 且已内部注册：走 r.register 直连执行（前面已人工核实这一批全部是直接动作）
    if (executorKind === 'no-case' && internal.has(id)) {
        executorKind = 'action';
        via = 'r.register';
    }
    return {
        id,
        name: meta.get(id)?.name ?? '',
        group: meta.get(id)?.group ?? '',
        /** run_command 是否可达（内部注册表有登记） */
        agentRunnable: internal.has(id),
        /** UI 执行器的动作类型 */
        executorKind,
        /** delegate 时记录实际方法名，便于人工复核 */
        via: via || undefined,
    };
});

const summary = {
    commands: commands.length,
    agentRunnable: commands.filter(c => c.agentRunnable).length,
    byExecutorKind: commands.reduce((acc, c) => {
        acc[c.executorKind] = (acc[c.executorKind] ?? 0) + 1;
        return acc;
    }, {}),
    agentTools: agentTools.length,
    generatedAt: new Date().toISOString(),
};

const out = { summary, commands, agentTools };
const outPath = path.join(root, 'docs/generated/agent-reachability.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(out, null, 2) + '\n', 'utf8');

console.log(`[audit-agent-reachability] 命令 ${summary.commands} 个，run_command 可达 ${summary.agentRunnable} 个`);
console.log('[audit-agent-reachability] 执行器动作分布:', summary.byExecutorKind);
console.log(`[audit-agent-reachability] agent 专属工具 ${summary.agentTools} 个`);
console.log(`[audit-agent-reachability] 已写入 ${path.relative(root, outPath)}`);
