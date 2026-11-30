#!/usr/bin/env node
/**
 * check-release-notes.mjs — 发版前检查 next.md 已合并、CHANGELOG/发布说明齐全
 *
 * 与 check-release.mjs 的区别：本脚本不需要构建产物，可放在 release workflow
 * 最前面，避免跑完测试/构建才发现忘了 `npm run release:notes:apply`。
 *
 * 用法：
 *   npm run check:release:notes                 # 用 package.json 版本
 *   npm run check:release:notes -- --tag 4.98.0 # CI tag
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { collectReleaseNoteProblems } from './lib/release-notes.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const tagIndex = process.argv.indexOf('--tag');
const tagValue = process.argv.find(arg => arg.startsWith('--tag='))?.slice('--tag='.length)
    ?? (tagIndex !== -1 ? process.argv[tagIndex + 1] : '');
const version = String(tagValue || pkg.version || '').replace(/^v/, '').trim();
const changelogPath = path.join(ROOT, 'CHANGELOG.md');
const changelog = fs.existsSync(changelogPath) ? fs.readFileSync(changelogPath, 'utf8') : '';
const releaseExists = [
    path.join(ROOT, 'docs', 'releases', `${version}.md`),
    path.join(ROOT, 'docs', 'releases', `v${version}.md`),
].some(file => fs.existsSync(file));

const problems = collectReleaseNoteProblems({
    version,
    pkgVersion: String(pkg.version || '').trim(),
    nextExists: fs.existsSync(path.join(ROOT, 'docs', 'releases', 'next.md')),
    changelog,
    releaseExists,
});

if (problems.length > 0) {
    console.error('❌ 发版说明检查失败：');
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
}
console.log(`[check-release-notes] ✅ ${version} 发版说明已合并（next.md 已清理，CHANGELOG/发布说明齐全）`);
