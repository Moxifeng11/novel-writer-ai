#!/usr/bin/env node
/**
 * check-class-collision.mjs — 类名撞车门禁（2026-12-02）
 *
 * 背景：模型选择弹层用了 `.nw-model-picker` 作根类，而仓库里已有一个同名
 * 的「模型快切浮层」（`position: fixed; width: 300px`）。两套规则命中同一元素，
 * 弹窗高度被固定定位锁死、内容被裁到 16px——用户看到「弹窗内容显示不全」。
 * 这类事故在 CSS 预算统计里完全看不出来（类名总数没变，只是含义被复用）。
 *
 * 判据（只拦「可疑复用」，不拦正常的分块扩展）：
 *   同一个 `.nw-*` 类名在**两个不同源文件**里都有顶层规则，且其中一处的
 *   关键布局属性（position / display）与另一处不同 —— 说明是两套互斥语义。
 *
 * 为什么允许例外：同一组件常被拆到多文件（基础 + 变体），
 * 只要不出现互斥的 position/display 组合就不算撞车。
 *
 * 用法：
 *   node scripts/check-class-collision.mjs            # 检查（CI/preflight）
 *   node scripts/check-class-collision.mjs --update-baseline  # 把当前存量写入基线
 *
 * 退出码：0 通过 / 1 有新增撞车
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'styles-src');
const BASELINE = path.join(ROOT, '.class-collision-baseline.json');

/** 影响布局语义的属性：两处取值不同即视为两套规则 */
const LAYOUT_PROPS = ['position', 'display', 'float'];

/**
 * 读一个 CSS 文件，按「物理块」收集每个类名首次出现时的布局属性。
 *
 * 只看不含 `:`（伪类/伪元素）、不含空格（后代组合）的**单类选择器**，
 * 减少误报——组合选择器里的语义依赖上下文，不能简单比对。
 *
 * @param file - 绝对路径
 * @returns 类名 → 布局属性签名
 */
function collectLayoutSignatures(file) {
    const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const out = new Map();
    // 顶层规则：选择器 { 声明 }
    for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = m[1].trim();
        const body = m[2];
        // 只处理单类选择器（如 `.nw-x`），跳过组合与伪类
        if (!/^\.[A-Za-z_][\w-]*$/.test(selector)) continue;
        const cls = selector.slice(1);
        if (!cls.startsWith('nw-')) continue;
        const sig = LAYOUT_PROPS
            .map((prop) => {
                const hit = body.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i'));
                return hit ? `${prop}=${hit[1].trim().replace(/\s+/g, ' ')}` : '';
            })
            .filter(Boolean)
            .join(';');
        if (!sig) continue;
        if (!out.has(cls)) out.set(cls, sig);
    }
    return out;
}

/** 收集全部源文件的签名：类名 → [{file, sig}] */
function collectAll() {
    const byClass = new Map();
    const files = fs.readdirSync(SRC_DIR).filter((n) => n.endsWith('.css'));
    for (const name of files) {
        const rel = `styles-src/${name}`;
        for (const [cls, sig] of collectLayoutSignatures(path.join(SRC_DIR, name))) {
            const list = byClass.get(cls) || [];
            list.push({ file: rel, sig });
            byClass.set(cls, list);
        }
    }
    return byClass;
}

/**
 * 判断同一个类名在多文件定义是否为「疑点」。
 *
 * 事故形态回顾（2026-12-02）：`.nw-cw-picker`（我的新弹层，`display: grid`）
 * 与既有 `.nw-model-picker`（快切浮层，`position: fixed`）**不是同名**……
 * 真正的形态是「我复用了一个已存在的名字」——两个文件都给同一个类写布局规则，
 * 无论声明哪些属性，只要同时命中同一元素就会叠加。因此判据是：
 *
 *   同一个 `nw-*` 类在 ≥2 个源文件里各有顶层布局规则 → 疑点
 *
 * `display:none`（响应式隐藏）单列，属常规手段不报。
 *
 * @param defs - 该类在各文件的定义列表
 * @returns 冲突描述；无冲突返回空串
 */
function conflictReason(defs) {
    const layoutDefs = defs.filter((d) => d.sig);
    if (layoutDefs.length < 2) return '';
    // 任一处是 display:none 变体 → 响应式隐藏，不报
    const hasNone = layoutDefs.some((d) => d.sig.startsWith('display=none'));
    if (hasNone) return '';
    const sigs = new Set(layoutDefs.map((d) => d.sig));
    if (sigs.size > 1) return 'multiple layout definitions';
    return 'duplicate layout definition';
}

const byClass = collectAll();
const collisions = [];
for (const [cls, defs] of byClass) {
    const reason = conflictReason(defs);
    if (!reason) continue;
    collisions.push({
        cls,
        files: defs.filter((d) => d.sig).map((d) => d.file),
        reason,
    });
}

const updateBaseline = process.argv.includes('--update-baseline');
const keyOf = (c) => `${c.cls}|${[...c.files].sort().join('|')}`;

if (updateBaseline) {
    const payload = {
        note: '类名撞车存量基线（只降不升）；新增撞车会让 preflight 失败',
        updatedAt: new Date().toISOString().slice(0, 10),
        collisions: collisions.map(keyOf).sort(),
    };
    fs.writeFileSync(BASELINE, `${JSON.stringify(payload, null, 2)}\n`);
    console.log(`[class-collision] 已写入基线：${collisions.length} 处`);
    process.exit(0);
}

const baseline = fs.existsSync(BASELINE)
    ? JSON.parse(fs.readFileSync(BASELINE, 'utf8'))
    : { collisions: [] };
const allowed = new Set(baseline.collisions || []);
const regressions = collisions.filter((c) => !allowed.has(keyOf(c)));
const fixed = [...allowed].filter((k) => !collisions.some((c) => keyOf(c) === k));

console.log(`[class-collision] 扫描 ${fs.readdirSync(SRC_DIR).filter((n) => n.endsWith('.css')).length} 个源文件`);
console.log(`[class-collision] 互斥类名：${collisions.length} 处（基线 ${allowed.size}；已消除 ${fixed.length}）`);

if (regressions.length > 0) {
    console.error('❌ 新增类名撞车（同一个 nw- 类在两处定义互斥布局）：');
    for (const c of regressions) {
        console.error(`   .${c.cls} → ${c.files.join(' ↔ ')}（${c.reason}）`);
    }
    console.error('   处理：改用隔离前缀，或合并为一处定义。确属有意共用时在 PR 说明后跑 --update-baseline。');
    process.exit(1);
}

console.log('✅ 无新增类名撞车');
