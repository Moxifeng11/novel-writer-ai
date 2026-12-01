#!/usr/bin/env node
/**
 * check-hotpath-scans.mjs — 热路径不得退回全库扫描（全仓棘轮版）
 *
 * 落盘、结算、字数统计每写一章会跑很多次；一次 vault.getFiles() 就是
 * 整库文件数组的构造，且随用户其它笔记数量线性变慢。getMarkdownFiles()
 * 与 getAllLoadedFiles() 同样是 O(全库)，只是多/少一层过滤，一并禁止。
 *
 * 旧实现的缺陷（第 157 轮审查）：只有 HOT_FILES 里 11 个文件受检，
 * 清单外任何新增全库扫描都不会被拦，门禁形同虚设。
 *
 * 现行规则（两层）：
 * 1. HOT_FILES：每章/每笔保存都会跑的路径，**必须为 0**，写死不可放宽；
 * 2. 全仓棘轮：扫描 engine/services/shared/core/domains/ui/utils + 根文件，
 *    按文件记录当前全库扫描次数（.hotpath-scan-baseline.json）；
 *    新增文件或次数上涨直接失败，下降后可用 --update-baseline 收紧。
 *
 * 修订历史：
 * - 第 157 轮：由「11 文件硬编码白名单」升级为全仓棘轮 + 热路径零容忍双层门禁。
 * - 第 158 轮：按评论单元而不是按行计数。旧实现同一行出现两个调用只记 1 处，
 *   把 `a.getFiles(); b.getFiles()` 写一行就能绕过棘轮。
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_FILE = path.join(ROOT, '.hotpath-scan-baseline.json');
const UPDATE_BASELINE = process.argv.includes('--update-baseline');
const UPDATE_NOTE_ARG = process.argv.find(arg => arg.startsWith('--note='));
const UPDATE_NOTE = UPDATE_NOTE_ARG ? UPDATE_NOTE_ARG.slice('--note='.length) : '';

/**
 * 每章/每笔保存都会跑的路径：必须 0 次全库扫描。
 *
 * 新增热路径模块时把它加进这里，并在文件里保留「为什么不能全库扫」的注释。
 */
const HOT_FILES = [
    'engine/settlement-engine.ts',
    'engine/step-result-saver.ts',
    'engine/chapter-utils.ts',
    'engine/knowledge-usage.ts',
    'shared/entity-reader.ts',
    'engine/analysis-report-engine.ts',
    'services/writing-stats-service.ts',
    'ui/continue-chapters-modal.ts',
    // 每章断点续跑都会调用的 UI 侧热路径（第 21 轮接入）
    'ui/full-writer/batch-pipeline-runner.ts',
    // 工作台阶段面板每次刷新都会整包采集（第 60 轮接入）
    'ui/full-writer/creation-flow-state.ts',
];

const SCAN_DIRS = ['engine', 'services', 'shared', 'core', 'domains', 'ui', 'utils'];
const ROOT_FILES = ['main.ts', 'plugin-api.ts'];
const IGNORED_DIRS = new Set(['node_modules', '.git', 'coverage', 'tmp', 'dist', 'scripts', 'tests']);
/** 测试替身/生成物：不是生产代码，不该进热路径棘轮 */
const IGNORED_FILES = new Set([
    // MockFileSystem 的 getFiles() 是替身 API，不是生产全库扫描
    'shared/file-system-port.mock.ts',
    'shared/template-scaffold-assets.generated.ts',
    'shared/workers-inline.generated.ts',
]);

// 三种 API 都会构造整库文件数组（getMarkdownFiles 只是多一层扩展名过滤，仍是 O(全库)），
// 热路径一律禁止；只查 getFiles() 会给「换成 getMarkdownFiles 规避门禁」留后门。
const FULL_SCAN_APIS = [
    { pattern: /\bgetFiles\s*\(/, name: 'vault.getFiles()', hint: '请改用 listFolderFiles/listChapterBodyFiles' },
    { pattern: /\bgetMarkdownFiles\s*\(/, name: 'vault.getMarkdownFiles()', hint: '请先用 getAbstractFileByPath + children 限定目录' },
    { pattern: /\bgetAllLoadedFiles\s*\(/, name: 'vault.getAllLoadedFiles()', hint: '请先用 getAbstractFileByPath + children 限定目录' },
];

/** 去掉注释，避免把说明文字当成调用 */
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
}

/** 相对仓库根的路径（统一正斜杠） */
const rel = (file) => path.relative(ROOT, file).split(path.sep).join('/');

/** 文件内全库扫描调用点（按调用计数，不是按行） */
function scanFile(file) {
    const source = stripComments(fs.readFileSync(file, 'utf8'));
    const lines = source.split('\n');
    const hits = [];
    for (let i = 0; i < lines.length; i += 1) {
        // 同一行可能写多个调用（`a.getFiles(); b.getFiles()`）：按出现次数逐个记，
        // 旧实现每行只记 1 处，写在一行就能绕过棘轮。
        for (const api of FULL_SCAN_APIS) {
            const matches = lines[i].match(new RegExp(api.pattern.source, 'g'));
            for (let n = 0; n < (matches?.length ?? 0); n += 1) {
                hits.push({ line: i + 1, api: api.name, hint: api.hint });
            }
        }
    }
    return hits;
}

const files = [];
for (const dir of SCAN_DIRS) {
    const full = path.join(ROOT, dir);
    if (fs.existsSync(full)) walk(full, files);
}
for (const name of ROOT_FILES) {
    const full = path.join(ROOT, name);
    if (fs.existsSync(full)) files.push(full);
}

const counts = new Map();
for (const file of files) {
    if (IGNORED_FILES.has(rel(file))) continue;
    const hits = scanFile(file);
    if (hits.length > 0) counts.set(rel(file), hits);
}

// ---------- 第一层：热路径必须 0 ----------
const hotOffenders = [];
for (const relPath of HOT_FILES) {
    const hits = counts.get(relPath);
    if (!fs.existsSync(path.join(ROOT, relPath))) {
        hotOffenders.push(`${relPath}（文件不存在：热路径清单需要更新）`);
        continue;
    }
    if (hits?.length) {
        hotOffenders.push(`${relPath}:${hits[0].line} 调用了 ${hits[0].api}，${hits[0].hint}`);
    }
}
if (hotOffenders.length > 0) {
    console.error('❌ 热路径出现全库扫描：');
    for (const item of hotOffenders) console.error(`  - ${item}`);
    process.exit(1);
}

// ---------- 第二层：全仓棘轮 ----------
const baseline = fs.existsSync(BASELINE_FILE)
    ? JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'))
    : null;
const baselineFiles = baseline?.files ?? {};

if (!baseline) {
    console.log('ℹ️  尚无 .hotpath-scan-baseline.json，本次以当前状态为基线；建议跑 --update-baseline 落盘');
}

const regressions = [];
const totalNow = [...counts.values()].reduce((sum, hits) => sum + hits.length, 0);
for (const [relPath, hits] of counts) {
    const allowed = baselineFiles[relPath] ?? 0;
    if (hits.length > allowed) {
        regressions.push({
            file: relPath,
            allowed,
            now: hits.length,
            detail: hits.slice(allowed).map(hit => `:${hit.line} ${hit.api}（${hit.hint}）`),
        });
    }
}
const shrunk = Object.keys(baselineFiles).filter(relPath => {
    const now = counts.get(relPath)?.length ?? 0;
    return now < baselineFiles[relPath];
});
const removed = Object.keys(baselineFiles).filter(relPath => !counts.has(relPath));

if (UPDATE_BASELINE) {
    const payload = {
        total: totalNow,
        generatedAt: new Date().toISOString().slice(0, 10),
        note: UPDATE_NOTE || '全仓全库扫描棘轮基线（只许下降）',
        hotFilesMustBeZero: HOT_FILES,
        files: Object.fromEntries([...counts.entries()].map(([relPath, hits]) => [relPath, hits.length])),
    };
    fs.writeFileSync(BASELINE_FILE, `${JSON.stringify(payload, null, 2)}\n`);
    console.log(`✅ 已写入基线：${counts.size} 个文件 / ${totalNow} 处全库扫描`);
    process.exit(0);
}

if (regressions.length > 0) {
    console.error(`❌ 全库扫描次数上涨（棘轮只许下降）：${regressions.length} 个文件`);
    for (const item of regressions) {
        const head = item.allowed === 0
            ? `${item.file}: 0 → ${item.now}`
            : `${item.file}: ${item.allowed} → ${item.now}`;
        console.error(`  - ${head}`);
        for (const detail of item.detail.slice(0, 3)) console.error(`      ${detail}`);
    }
    console.error('若确属冷路径且无法避免，请改用目录局部遍历；确需保留时先跑预览确认再更新基线并写明原因：');
    console.error('  node scripts/check-hotpath-scans.mjs --update-baseline --note "为什么这处必须全库扫描"');
    process.exit(1);
}

console.log(`✅ 热路径 0 次全库扫描（${HOT_FILES.length} 个模块）；全仓棘轮 ${counts.size} 个文件 / ${totalNow} 处（基线 ${baseline?.total ?? '?'}）`);
if (shrunk.length > 0 || removed.length > 0) {
    console.log(`📉 可收紧基线：${shrunk.length} 个文件减少、${removed.length} 个文件清零（--update-baseline）`);
}
