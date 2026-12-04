#!/usr/bin/env node
/**
 * run-e2e.mjs — `npm run test:e2e` 的包装入口（R-A9 的 e2e 延伸）
 *
 * ## 为什么需要这个入口
 *
 * 本仓 e2e 依赖 `OBSIDIAN_PATH`（真实 Obsidian 可执行文件）。未设置时 Playwright
 * 用例会在内部 skip，整个命令**退出 0**——CI 或本地以为 e2e 过了，其实一条没跑。
 * 2026-12-04 代码库梳理把这条列为 P1 假绿问题。
 *
 * 本脚本在启动 Playwright 前先判定环境（`scripts/lib/e2e-env.mjs`），不满足直接
 * exit 1 并给出配置指引；满足则把参数原样透传给 Playwright：
 *
 * ```bash
 * npm run test:e2e                 # 全量
 * npm run test:e2e -- tests/e2e/full-journey.spec.ts
 * npm run test:e2e -- --grep "完整用户旅程"
 * npm run test:e2e -- --list       # 只解析用例，不需要环境（不启动 Electron）
 * ```
 *
 * `--list`/`--help` 不依赖环境（对应 Playwright 不执行 globalSetup 的行为）。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { E2E_ENV_HINTS, inspectE2eEnv, isEnvIndependent } from './lib/e2e-env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const userArgs = process.argv.slice(2);
const obsidianPath = process.env.OBSIDIAN_PATH;

if (!isEnvIndependent(userArgs)) {
    const { ok, problems } = inspectE2eEnv({
        obsidianPath,
        obsidianPathExists: Boolean(obsidianPath) && fs.existsSync(obsidianPath),
        mainJsExists: fs.existsSync(path.join(ROOT, 'main.js')),
    });
    if (!ok) {
        console.error('❌ e2e 环境不满足，拒绝启动（避免「全部 skip 却退出 0」的假绿）：');
        for (const problem of problems) console.error(`   - ${problem}`);
        console.error('');
        console.error('设置方式：');
        for (const hint of E2E_ENV_HINTS) console.error(`   ${hint}`);
        console.error('');
        console.error('只想校验用例能被解析（不需要真实 Obsidian）：npm run test:e2e -- --list');
        process.exit(1);
    }
}

const cli = path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js');
if (!fs.existsSync(cli)) {
    console.error(`❌ 未找到 Playwright CLI：${cli}，请先运行 npm install`);
    process.exit(1);
}

const result = spawnSync(process.execPath, [cli, 'test', ...userArgs], {
    cwd: ROOT,
    stdio: 'inherit',
});

if (result.error) {
    console.error(`❌ 启动 Playwright 失败：${result.error.message}`);
    process.exit(1);
}
if (typeof result.status === 'number') {
    process.exit(result.status);
}
// 被信号终止（Ctrl+C 等）：非零退出，保持「没跑完就不算绿」
process.exit(1);
