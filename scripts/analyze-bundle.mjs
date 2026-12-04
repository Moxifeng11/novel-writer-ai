#!/usr/bin/env node
/**
 * analyze-bundle.mjs — 主包体积归因（报告，不阻断）
 *
 * 用途：check-bundle.mjs 报「main.js 相对基线涨了 X%」时，用本脚本看**是谁涨的**。
 * 做法：用与 scripts/build.js 相同的选项（同一 entry / alias / minify / charset / define）
 * 在内存里重打包一次，拿 esbuild metafile 的 inputs.bytesInOutput 做归因；
 * write:false，不落盘、不改工作树。
 *
 * 用法：
 *   node scripts/analyze-bundle.mjs            # Top 20 模块 + 按目录层
 *   node scripts/analyze-bundle.mjs --top 40   # 看更多模块
 *   node scripts/analyze-bundle.mjs --json     # 输出机器可读 JSON（给脚本/对比用）
 *
 * 与 build.js 保持同口径的约束：任何 build 选项改动都要同步这里，否则归因数字失真。
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { formatComposition, summarizeMetafile } from './lib/bundle-composition.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const asJson = args.includes('--json');
const topIndex = args.indexOf('--top');
const topArg = topIndex !== -1 ? Number(args[topIndex + 1]) : 20;
const top = Number.isFinite(topArg) && topArg > 0 ? Math.floor(topArg) : 20;

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

let result;
try {
    result = await build({
        entryPoints: { main: path.join(ROOT, 'main.ts') },
        bundle: true,
        external: ['obsidian'],
        alias: { '@': ROOT },
        format: 'cjs',
        platform: 'node',
        write: false,
        metafile: true,
        minify: true,
        charset: 'utf8',
        define: { PLUGIN_VERSION: `"${pkg.version}"` },
        logLevel: 'silent',
    });
} catch (error) {
    console.error('❌ 打包失败，无法归因:', error?.message ?? error);
    process.exit(1);
}

const summary = summarizeMetafile(result.metafile, { outputName: 'main.js', top });
if (asJson) {
    console.log(JSON.stringify(summary, null, 2));
} else {
    console.log('=== 主包体积归因（esbuild metafile）===');
    for (const line of formatComposition(summary)) console.log(line);
    console.log('');
    console.log('说明：bytesInOutput 是模块压缩后对产物的净贡献，不含 sourcemap；体积门禁见 check-bundle.mjs（只报告不阻断）。');
}
