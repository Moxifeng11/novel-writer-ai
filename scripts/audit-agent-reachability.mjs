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
        else if (/(?:void\s+)?plugin\.open[A-Z]\w*\(|getLeavesOfType|revealLeaf|openVersionHistory/.test(body)) kind = 'open-view';
        else if (/await\s+|executeCommand|run\w+\(|Manager\.|Service\./.test(body)) kind = 'action';
        else if (/this\.\w+\s*\(|plugin\.\w+\s*\(|getTtsPlayer|return true/.test(body)) kind = 'action';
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
function classifyDelegate(src, method) {
    const idx = src.search(new RegExp(`(?:private|public|protected|async)?\\s*${method}\\s*\\(`));
    if (idx < 0) return 'unknown';
    const body = src.slice(idx, idx + 2500);
    if (/\.open\(\)/.test(body)) return 'open-modal';
    if (/getLeavesOfType|revealLeaf|setViewState|openView/.test(body)) return 'open-view';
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
        executorKind = classifyDelegate(executorSrc, cls.delegate);
        via = cls.delegate;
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
