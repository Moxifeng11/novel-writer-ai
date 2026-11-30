#!/usr/bin/env node
/**
 * release-notes.mjs — 发版时把 docs/releases/next.md 并入 CHANGELOG 与版本说明
 *
 * 用法：
 *   npm run release:notes          # 预演（只打印将要写入的内容）
 *   npm run release:notes:apply    # 实际写入（先 bump package.json version）
 *
 * 行为：
 *   1. 读取 package.json 的 version；
 *   2. 校验 CHANGELOG 还没有该版本节点、docs/releases/<version>.md 不存在；
 *   3. 把 next.md 正文插入 CHANGELOG 顶部，生成 docs/releases/<version>.md；
 *   4. --apply 时写完并删除 next.md（内容已双份保存）。
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
    mergeNextIntoChangelog,
    renderReleaseNote,
} from './lib/release-notes.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NEXT_PATH = path.join(ROOT, 'docs', 'releases', 'next.md');
const CHANGELOG_PATH = path.join(ROOT, 'CHANGELOG.md');
const apply = process.argv.includes('--apply');
const dateArg = process.argv.find(arg => arg.startsWith('--date='));
const today = dateArg ? dateArg.slice('--date='.length) : new Date().toISOString().slice(0, 10);

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = String(pkg.version || '').trim();
if (!version) {
    console.error('❌ package.json 缺少 version');
    process.exit(1);
}
if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) {
    console.error(`❌ 日期格式应为 YYYY-MM-DD：${today}`);
    process.exit(1);
}

if (!fs.existsSync(NEXT_PATH)) {
    console.log('[release-notes] 没有 docs/releases/next.md，无需合并');
    process.exit(0);
}

const nextBody = fs.readFileSync(NEXT_PATH, 'utf8');
const changelog = fs.readFileSync(CHANGELOG_PATH, 'utf8');
const releasePath = path.join(ROOT, 'docs', 'releases', `${version}.md`);

try {
    if (fs.existsSync(releasePath)) {
        throw new Error(`docs/releases/${version}.md 已存在，拒绝覆盖`);
    }
    const merged = mergeNextIntoChangelog(changelog, version, today, nextBody);
    const releaseNote = renderReleaseNote(version, today, nextBody);

    if (!apply) {
        console.log(`[release-notes] 预演版本 ${version}（${today}）`);
        console.log(`[release-notes] 将写入 CHANGELOG.md 顶部：\n${merged.section.slice(0, 240)}${merged.section.length > 240 ? '…' : ''}`);
        console.log(`[release-notes] 将生成 docs/releases/${version}.md（${releaseNote.length} 字符）`);
        console.log('[release-notes] 未加 --apply，未修改任何文件');
        process.exit(0);
    }

    fs.writeFileSync(CHANGELOG_PATH, merged.changelog, 'utf8');
    fs.writeFileSync(releasePath, releaseNote, 'utf8');
    fs.unlinkSync(NEXT_PATH);
    console.log(`[release-notes] ✅ ${version} 已并入 CHANGELOG.md`);
    console.log(`[release-notes] ✅ 已生成 docs/releases/${version}.md`);
    console.log('[release-notes] ✅ docs/releases/next.md 已删除（内容已双份保存）');
} catch (error) {
    console.error(`❌ ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
}
