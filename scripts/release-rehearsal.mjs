#!/usr/bin/env node
/**
 * release-rehearsal.mjs — 在不影响主工作区的前提下完整演练一次发版
 *
 * 流程（全部在临时 git worktree 内）：
 *   1. 从当前 HEAD 建 detached worktree；
 *   2. 版本 bump 为 `<version>-rehearsal.<timestamp>`（manifest/sync-version 同步）；
 *   3. release:notes:apply 合并 docs/releases/next.md；
 *   4. check:changelog → check:release:notes → build → check:release --tag；
 *   5. 清理 worktree 与 node_modules junction。
 *
 * 用法：npm run release:rehearsal
 *
 * 注意：演练基于 HEAD；工作区未提交的修改不会进入演练。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NEXT_PATH = path.join(ROOT, 'docs', 'releases', 'next.md');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const baseVersion = String(pkg.version || '').trim();
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const version = `${baseVersion}-rehearsal.${stamp}`;
const worktree = path.join(os.tmpdir(), `nw-release-rehearsal-${stamp}`);

function run(command, args, cwd, shell = false) {
    console.log(`[rehearsal] $ ${command} ${args.join(' ')}`);
    execFileSync(command, args, { cwd, stdio: 'inherit', shell });
}

function cleanup() {
    const nodeModules = path.join(worktree, 'node_modules');
    try {
        if (fs.existsSync(nodeModules) && fs.lstatSync(nodeModules).isSymbolicLink()) {
            fs.unlinkSync(nodeModules);
        }
    } catch {
        try { fs.rmdirSync(nodeModules); } catch { /* ignore */ }
    }
    try {
        execFileSync('git', ['worktree', 'remove', '--force', worktree], { cwd: ROOT, stdio: 'ignore' });
    } catch { /* ignore */ }
    try {
        execFileSync('git', ['worktree', 'prune'], { cwd: ROOT, stdio: 'ignore' });
    } catch { /* ignore */ }
}

if (!baseVersion) {
    console.error('❌ package.json 缺少 version');
    process.exit(1);
}
if (!fs.existsSync(NEXT_PATH)) {
    console.error('❌ 缺少 docs/releases/next.md：没有可演练的发版说明');
    process.exit(1);
}

console.log(`[rehearsal] 版本 ${version}，worktree=${worktree}`);
let exitCode = 0;
try {
    run('git', ['worktree', 'add', '--detach', worktree, 'HEAD'], ROOT);
    const nodeModules = path.join(ROOT, 'node_modules');
    if (!fs.existsSync(nodeModules)) throw new Error('主仓缺少 node_modules，请先 npm ci');
    fs.symlinkSync(nodeModules, path.join(worktree, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');

    const bump = (file, indent) => {
        const full = path.join(worktree, file);
        const json = JSON.parse(fs.readFileSync(full, 'utf8'));
        json.version = version;
        fs.writeFileSync(full, JSON.stringify(json, null, indent) + '\n');
    };
    bump('package.json', 2);
    bump('manifest.json', 2);

    run(process.execPath, ['scripts/sync-version.js'], worktree);
    run(process.execPath, ['scripts/release-notes.mjs', '--apply'], worktree);
    run(process.execPath, ['scripts/check-changelog.mjs'], worktree);
    run(process.execPath, ['scripts/check-release-notes.mjs', '--tag', version], worktree);
    run('npm', ['run', 'build'], worktree, true);
    run(process.execPath, ['scripts/check-release.mjs', '--tag', version], worktree);
    console.log(`[rehearsal] ✅ ${version} 演练通过（未改动主工作区）`);
} catch (error) {
    exitCode = 1;
    console.error(`[rehearsal] ❌ 失败：${error instanceof Error ? error.message : String(error)}`);
} finally {
    cleanup();
    console.log('[rehearsal] 已清理临时 worktree');
}
process.exit(exitCode);
