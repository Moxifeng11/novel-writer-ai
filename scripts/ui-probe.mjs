#!/usr/bin/env node
/**
 * ui-probe.mjs — 写作 vault 界面实测（替代已下线的 dev-vault 机制）
 *
 * 背景（2026-12-02）：`D:\nw-dev-vault` 独立开发库已下线。原因是它长期没有真实项目数据，
 * 依赖项目上下文的弹窗（新建项目、黄金开篇等）走不到真实形态，据此得出的「布局正常」
 * 结论与实际使用场景偏离——侧抽屉弹窗 `nw-modal` + `nw-side-drawer` 双套 CSS 冲突
 * 就是在开发库里漏掉、在写作 vault 里被用户发现的。
 *
 * 现在界面验证直接在写作 vault 做：本仓就是该 vault 的 `.obsidian/plugins/novel-writer-ai`，
 * `npm run build` 产物直接生效，重载插件即可，无同步步骤。
 *
 * 本脚本只做**只读测量**：打开指定弹窗 → 量 `getBoundingClientRect()` 等真实几何 →
 * 关闭弹窗 → 输出 JSON。不写项目数据、不改设置。
 *
 * 用法：
 *   node scripts/ui-probe.mjs --command=novel-writer-create-project
 *   node scripts/ui-probe.mjs --command=novel-writer-golden-opening --expect="w=720,x-right"
 *   node scripts/ui-probe.mjs --list
 *
 * 退出码：0 全通过 / 1 有断言不符 / 2 环境不满足（Obsidian 未运行、命令不存在等）
 */
import { spawnSync } from 'node:child_process';
import process from 'node:process';

const argv = process.argv.slice(2);
const flag = (name) => {
    const hit = argv.find((a) => a.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : undefined;
};
const has = (name) => argv.includes(`--${name}`);

const PLUGIN_ID = 'novel-writer-ai';
/**
 * CLI 入口是 `Obsidian.com`（控制台版），不是 `Obsidian.exe`（GUI）。
 * 用 .exe 调 eval 不会有 stdout，表现为「命令执行失败」但实际已执行。
 */
const OBSIDIAN = process.env.NW_OBSIDIAN
    || 'C:/Users/admin/AppData/Local/Programs/Obsidian/Obsidian.com';

/**
 * 调 Obsidian CLI 的 eval。
 *
 * 注意：`obsidian eval` **不等待 Promise**（2026-11-28 实测），所以这里的表达式必须是同步的；
 * 需要异步时用「写 window[key] + 轮询」，见 scripts/prod-smoke.mjs::obsidianEvalAsync。
 *
 * @param code - 同步表达式源码
 * @returns `{ ok, raw }`；`raw` 已剥掉前缀 `=> `
 */
function evalSync(code) {
    const r = spawnSync(OBSIDIAN, ['eval', `code=${code}`], {
        encoding: 'utf8',
        timeout: 60_000,
    });
    if (r.error || r.status !== 0) {
        return { ok: false, raw: (r.stdout || r.stderr || String(r.error || '')).trim() };
    }
    const line = (r.stdout || '').split('\n').find((l) => l.startsWith('=>')) || r.stdout || '';
    return { ok: true, raw: line.replace(/^=>\s*/, '').trim() };
}

/** 同步环境检查 + 列出可用命令 */
function listCommands() {
    const r = evalSync(
        `(function(){var p=app.plugins.plugins['${PLUGIN_ID}'];if(!p)return JSON.stringify({error:'plugin-not-loaded'});`
        + `var ids=Object.keys(app.commands.commands).filter(function(k){return k.indexOf('${PLUGIN_ID}:')===0});`
        + `return JSON.stringify({version:p.manifest.version,vault:app.vault.getName(),commands:ids});})()`,
    );
    if (!r.ok) {
        console.error('❌ 无法连接 Obsidian：', r.raw);
        process.exit(2);
    }
    let data;
    try {
        data = JSON.parse(r.raw);
    } catch {
        console.error('❌ 无法解析返回：', r.raw);
        process.exit(2);
    }
    if (data.error) {
        console.error(`❌ ${data.error}（插件未加载）`);
        process.exit(2);
    }
    console.log(`vault: ${data.vault}`);
    console.log(`version: ${data.version}`);
    console.log(`commands: ${data.commands.length}`);
    for (const id of data.commands) console.log(`  ${id.replace(`${PLUGIN_ID}:`, '')}`);
}

/**
 * 打开命令 → 等一帧 → 量弹窗几何 → 关闭。
 *
 * @param commandId - 不带插件前缀的命令 ID
 * @returns 几何快照对象；打开失败返回 null
 */
function probeModal(commandId) {
    const open = evalSync(
        `(function(){try{app.commands.executeCommandById('${PLUGIN_ID}:${commandId}');return 'ok';}`
        + `catch(e){return 'ERR:'+e.message;}})()`,
    );
    if (!open.ok || open.raw !== 'ok') {
        console.error(`❌ 命令执行失败：${commandId} — ${open.raw}`);
        return null;
    }
    // 弹窗打开有动画/异步渲染，用轮询等它出现（最多 3s）
    let raw = '';
    for (let i = 0; i < 30; i++) {
        const r = evalSync(
            `(function(){var m=document.querySelector('.modal.nw-scope');if(!m)return '';`
            + `var b=m.getBoundingClientRect(),c=m.querySelector('.modal-content');`
            + `return JSON.stringify({vw:innerWidth,vh:innerHeight,cls:m.className,`
            + `x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),`
            + `right:Math.round(b.right),pos:getComputedStyle(m).position,`
            + `radius:getComputedStyle(m).borderRadius,margin:getComputedStyle(m).margin,`
            + `pad:c?getComputedStyle(c).padding:null,`
            + `leftGap:Math.round(b.x),rightGap:Math.round(innerWidth-b.right)});})()`,
        );
        if (r.ok && r.raw && r.raw !== 'undefined' && r.raw.startsWith('{')) { raw = r.raw; break; }
        spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},100)'], { timeout: 2000 });
    }
    // 关闭（不管测量成功与否）
    evalSync(
        `(function(){document.querySelectorAll('.modal .modal-close-button').forEach(function(b){b.click();});return 'closed';})()`,
    );
    if (!raw) {
        console.error(`❌ ${commandId}：等了 3s 没等到弹窗`);
        return null;
    }
    try {
        return JSON.parse(raw);
    } catch {
        console.error('❌ 无法解析几何：', raw);
        return null;
    }
}

/**
 * 校验几何。
 *
 * 支持三种写法：
 * - `key=123`        数字等值
 * - `key=otherKey`   两个字段相等（如 `leftGap=rightGap`）
 * - `key=literal`    与字符串字面量相等（如 `pos=fixed`）
 *
 * @param geom - probeModal 返回的几何
 * @param expects - 断言表达式数组
 * @returns 不满足的断言列表
 */
function checkExpectations(geom, expects) {
    const failures = [];
    for (const expr of expects) {
        const m = expr.match(/^(\w+)=(\w+)$/);
        if (!m) { failures.push(`断言格式非法：${expr}`); continue; }
        const [, key, rhs] = m;
        const actual = geom[key];
        // 右边是已知字段名 → 比较两字段；纯数字 → 数值；否则按字符串字面量
        const expected = Object.hasOwn(geom, rhs)
            ? geom[rhs]
            : (Number.isNaN(Number(rhs)) ? rhs : Number(rhs));
        if (actual !== expected) failures.push(`${key}=${actual}，期望 ${rhs}=${expected}`);
    }
    return failures;
}

if (has('list')) {
    listCommands();
    process.exit(0);
}

const commandId = flag('command');
if (!commandId) {
    console.error('用法：node scripts/ui-probe.mjs --command=<命令ID> [--expect="w=520" --expect="leftGap=rightGap"]');
    console.error('      node scripts/ui-probe.mjs --list');
    process.exit(2);
}

const geom = probeModal(commandId.replace(`${PLUGIN_ID}:`, ''));
if (!geom) process.exit(1);

console.log(JSON.stringify(geom, null, 2));

const expects = argv.filter((a) => a.startsWith('--expect=')).map((a) => a.slice('--expect='.length));
if (expects.length > 0) {
    const failures = checkExpectations(geom, expects);
    if (failures.length > 0) {
        console.error('❌ 断言不符：');
        for (const f of failures) console.error(`  - ${f}`);
        process.exit(1);
    }
    console.log(`✅ ${expects.length} 条断言通过`);
}
