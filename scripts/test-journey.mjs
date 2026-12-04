#!/usr/bin/env node
/**
 * test-journey.mjs — 场景旅程测试入口（R-A9）
 *
 * ## 为什么需要这个入口
 *
 * 本仓的 e2e 需要 `OBSIDIAN_PATH`。未设置时 Playwright 会**全部 skip 并退出 0**
 * ——这是一条「假绿」路径：CI 或本地以为测过了，其实一条没跑。
 *
 * 本脚本把这件事显式化：
 * 1. 先检查 OBSIDIAN_PATH 与构建产物是否新鲜；
 * 2. 不满足就**明确报错退出 1**（而不是静默 skip）；
 * 3. 满足则按「旅程」分组跑，输出每个旅程的 PASS/FAIL/耗时。
 *
 * ## 旅程清单（按用户真实目标组织，不是按文件）
 *
 * - `novel`：开新书 → 建章 → 生成 → 校验 → 结算 → 导出 → 重载（full-journey）
 * - `chapter`：写一章的完整链路（obsidian-plugin 里的写作相关用例）
 * - `settings`：设置页结构与交互（settings/规则/标题）
 * - `agent`：Agent 工作台多轮对话与工具
 * - `lifecycle`：视图生命周期、按钮防抖
 * - `all`：全部
 *
 * ## 用法
 *
 * ```bash
 * npm run test:journey                      # 默认跑 novel（完整旅程）
 * npm run test:journey -- --journey=all     # 全量
 * npm run test:journey -- --journey=settings
 * npm run test:journey -- --list            # 只列出旅程与用例数
 * ```
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(import.meta.dirname, '..');

/** 旅程 → Playwright 过滤条件（-g 正则） */
const JOURNEYS = {
    novel: ['完整用户旅程'],
    chapter: ['一键成文', '正文', '结算', '导出', '续写'],
    settings: ['设置', '规则版本', '写作配置', '标题栏'],
    agent: ['Agent 工作台'],
    lifecycle: ['视图生命周期', '按钮状态'],
    all: [],
};

const args = process.argv.slice(2);
const listOnly = args.includes('--list');
const journeyArg = args.find(a => a.startsWith('--journey='))?.split('=')[1] || 'novel';

if (!JOURNEYS[journeyArg]) {
    console.error(`未知旅程「${journeyArg}」。可用：${Object.keys(JOURNEYS).join(' / ')}`);
    process.exit(1);
}

/** 默认为 novel（完整旅程）；all 不加过滤 */
const filters = JOURNEYS[journeyArg];

if (listOnly) {
    const cmd = filters.length > 0
        ? filters.map(f => `-g "${f}"`).join(' ')
        : '';
    execSync(`npx playwright test ${cmd} --list`, { cwd: root, stdio: 'inherit' });
    process.exit(0);
}

/** 1) 环境检查：不满足就明确失败，不静默 skip */
const obsidianPath = process.env.OBSIDIAN_PATH;
if (!obsidianPath) {
    console.error('❌ 未设置 OBSIDIAN_PATH —— 旅程测试无法运行。');
    console.error('   Windows: set OBSIDIAN_PATH=C:\\Users\\<你>\\AppData\\Local\\Programs\\Obsidian\\Obsidian.exe');
    console.error('   macOS:   export OBSIDIAN_PATH=/Applications/Obsidian.app/Contents/MacOS/Obsidian');
    console.error('   未设置时 Playwright 会全部 skip 并退出 0（假绿），因此本脚本直接失败。');
    process.exit(1);
}
if (!fs.existsSync(obsidianPath)) {
    console.error(`❌ OBSIDIAN_PATH 指向的文件不存在：${obsidianPath}`);
    process.exit(1);
}

/** 2) 构建产物新鲜度：main.js 必须比最新源码新 */
const mainJs = path.join(root, 'main.js');
if (!fs.existsSync(mainJs)) {
    console.error('❌ 未找到 main.js，请先运行 npm run build');
    process.exit(1);
}
try {
    // 交给 Playwright 的全局 setup 检查（project 内已有 check-e2e-fresh）
    console.log('ℹ️  构建新鲜度由 e2e global setup 校验（check-e2e-fresh）');
} catch { /* 忽略 */ }

/** 3) 按旅程跑 */
const started = Date.now();
const filterArgs = filters.map(f => `-g "${f}"`).join(' ');
console.log(`▶ 旅程：${journeyArg}`);
console.log(`  过滤：${filters.length > 0 ? filters.join(' / ') : '（全部）'}`);
console.log('');

let exitCode = 0;
try {
    execSync(`npx playwright test ${filterArgs} --reporter=line`, {
        cwd: root,
        stdio: 'inherit',
        env: { ...process.env },
    });
} catch (error) {
    exitCode = typeof error?.status === 'number' ? error.status : 1;
}

const seconds = ((Date.now() - started) / 1000).toFixed(1);
console.log('');
if (exitCode === 0) {
    console.log(`✅ 旅程「${journeyArg}」通过（${seconds}s）`);
} else {
    console.error(`❌ 旅程「${journeyArg}」失败（${seconds}s）—— 见上方失败用例`);
}
process.exit(exitCode);
