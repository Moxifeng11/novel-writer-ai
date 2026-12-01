#!/usr/bin/env node
/**
 * check-format-contracts.mjs — 跨模块数据格式单一真源门禁（R-A5）
 *
 * 背景（第 162 轮审计）：
 * `shared/chapter-status.ts` 早已被定为「全仓唯一状态词汇」，但它只提供函数，
 * 没有强制调用方使用。结果同一份 `status` 被三种方式判断：
 *  1) 字面量比较：`status === 'written' || status === 'settled'`（漏中文旧值）
 *  2) 全文子串：`content.includes('status: written')`（正文误命中）
 *  3) 自写单元正则：`path.match(/第(\d+)(节|集)/)`（与扫描/读取口径漂移）
 * 症状是「列表里看得到、写进去读不出」「已完稿永远显示待结算」。
 *
 * 规则：
 * - 只允许 `shared/chapter-status.ts` 定义状态词汇与判定；
 * - 只允许 `shared/mode-content.ts#parseModeUnitPath` 解析章/节/集身份；
 * - 其它文件出现上述三类写法即计入存量；存量只能下降（棘轮）。
 *
 * 用法：
 *   node scripts/check-format-contracts.mjs
 *   node scripts/check-format-contracts.mjs --update-baseline --note="说明"
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_FILE = path.join(ROOT, '.format-contract-baseline.json');
const UPDATE_BASELINE = process.argv.includes('--update-baseline');
const NOTE_ARG = process.argv.find(arg => arg.startsWith('--note='));
const NOTE = NOTE_ARG ? NOTE_ARG.slice('--note='.length) : '';

const SCAN_DIRS = ['engine', 'services', 'shared', 'core', 'domains', 'ui', 'utils'];
const ROOT_FILES = ['main.ts', 'plugin-api.ts'];
const IGNORED_DIRS = new Set(['node_modules', '.git', 'coverage', 'tmp', 'dist', 'scripts', 'tests']);

/** 状态词汇真源 / 单元身份真源：允许定义与兜底 */
const ALLOWED_FILES = new Set([
    'shared/chapter-status.ts',
    'shared/chapter-progress.ts',
    'shared/mode-content.ts',
    'shared/body-path.ts',
    // 领域值对象：对外只暴露规范状态，属真源的一部分
    'engine/repository/domain/value-objects/chapter-status.ts',
]);

const STATUS_VALUES = [
    'written', 'settled', 'draft', 'done',
    '已完稿', '已结算', '已写', '已生成', '草稿', '待写',
];

const STATUS_COMPARE = new RegExp(
    `\\bstatus\\b[^\\n]{0,48}(?:===?|!==?|includes\\s*\\()\\s*['"](${STATUS_VALUES.join('|')})['"]`,
    'i',
);
const STATUS_COMPARE_REVERSE = new RegExp(
    `['"](${STATUS_VALUES.join('|')})['"]\\s*(?:===?|!==?)\\s*[^\\n]{0,24}\\bstatus\\b`,
    'i',
);
const STATUS_SUBSTRING = /\.includes\s*\(\s*['"]status\s*:/i;
const UNIT_REGEX = /第\s*\(\s*\\d[^)]*\)|第\\d\+\s*[章节集]/;

/** 去掉注释，避免把说明文字当成违规 */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

function walk(dir, out) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (!IGNORED_DIRS.has(entry.name)) walk(full, out);
        } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
            out.push(full);
        }
    }
    return out;
}

const files = [];
for (const dir of SCAN_DIRS) {
    const full = path.join(ROOT, dir);
    if (fs.existsSync(full)) walk(full, files);
}
for (const rel of ROOT_FILES) {
    const full = path.join(ROOT, rel);
    if (fs.existsSync(full)) files.push(full);
}

const counts = {};
const details = {};
for (const file of files) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    if (ALLOWED_FILES.has(rel)) continue;
    const cleaned = stripComments(fs.readFileSync(file, 'utf8'));
    const hits = [];
    cleaned.split('\n').forEach((line, index) => {
        if (STATUS_COMPARE.test(line) || STATUS_COMPARE_REVERSE.test(line) || STATUS_SUBSTRING.test(line)) {
            hits.push({ line: index + 1, kind: '状态字面量/子串比较', text: line.trim().slice(0, 120) });
        } else if (UNIT_REGEX.test(line)) {
            hits.push({ line: index + 1, kind: '自写章/节/集正则', text: line.trim().slice(0, 120) });
        }
    });
    if (hits.length > 0) {
        counts[rel] = hits.length;
        details[rel] = hits;
    }
}

if (UPDATE_BASELINE) {
    const payload = {
        note: NOTE || '格式契约存量（只降不升）',
        updatedAt: new Date().toISOString().slice(0, 10),
        counts,
    };
    fs.writeFileSync(BASELINE_FILE, `${JSON.stringify(payload, null, 2)}\n`);
    console.log(`✅ 已更新 ${path.basename(BASELINE_FILE)}：${Object.keys(counts).length} 个文件，共 ${Object.values(counts).reduce((a, b) => a + b, 0)} 处存量`);
    process.exit(0);
}

if (!fs.existsSync(BASELINE_FILE)) {
    console.error('❌ 缺少 .format-contract-baseline.json；首次运行请执行：');
    console.error('   node scripts/check-format-contracts.mjs --update-baseline --note="初始存量"');
    process.exit(1);
}

const baseline = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8')).counts || {};
const violations = [];
for (const [file, count] of Object.entries(counts)) {
    const allowed = baseline[file] ?? 0;
    if (count > allowed) violations.push({ file, count, allowed });
}

if (violations.length > 0) {
    console.error('❌ 跨模块格式契约出现新增绕行（R-A5）：');
    for (const item of violations) {
        console.error(`\n  ${item.file}：${item.allowed} → ${item.count}`);
        for (const hit of details[item.file].slice(-(item.count - item.allowed))) {
            console.error(`    L${hit.line} [${hit.kind}] ${hit.text}`);
        }
    }
    console.error('\n修复方向：状态判定用 shared/chapter-status.ts；单元身份用 shared/mode-content.ts#parseModeUnitPath。');
    console.error('若确属真源文件，请加入脚本 ALLOWED_FILES，而不是放宽基线。');
    process.exit(1);
}

const total = Object.values(counts).reduce((a, b) => a + b, 0);
console.log(`✅ 格式契约存量未上涨：${Object.keys(counts).length} 个文件 / ${total} 处`);
process.exit(0);
