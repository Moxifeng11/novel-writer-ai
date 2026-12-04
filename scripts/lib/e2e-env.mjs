/**
 * e2e-env.mjs — `test:e2e` 包装入口的环境判定（纯函数，便于单测）
 *
 * 背景：未设 `OBSIDIAN_PATH` 时 Playwright 用例内部 skip 并退出 0——看起来绿了，
 * 其实一条没跑（2026-12-04 代码库梳理 §5.1）。包装脚本 `scripts/run-e2e.mjs`
 * 在启动 Playwright 前调用本模块判定环境，不满足立即 exit 1，把「假绿」变成
 * 「明确失败」。
 *
 * 设计约束：本模块保持纯函数——不读 `process.env`、不碰文件系统，由调用方注入
 * 判定结果，便于在 vitest 里覆盖「未设置 / 路径不存在 / 缺构建产物 / 正常」四条
 * 分支而不依赖真实 Obsidian 安装。
 */

/** OBSIDIAN_PATH 配置指引（环境不满足时原样打印给用户） */
export const E2E_ENV_HINTS = [
    'Windows: set OBSIDIAN_PATH=C:\\Users\\<你>\\AppData\\Local\\Programs\\Obsidian\\Obsidian.exe',
    'macOS:   export OBSIDIAN_PATH=/Applications/Obsidian.app/Contents/MacOS/Obsidian',
    'Linux:   export OBSIDIAN_PATH=/path/to/obsidian/obsidian',
    '未设置时 Playwright 会全部 skip 并退出 0（假绿），因此包装入口直接失败而不是继续。',
];

/**
 * 判定 e2e 是否具备运行条件。
 *
 * @param {{ obsidianPath?: string, obsidianPathExists: boolean, mainJsExists: boolean }} input
 *  - `obsidianPath`：OBSIDIAN_PATH 原始值（未设置传 undefined/空串）
 *  - `obsidianPathExists`：该路径是否真实存在（由调用方 fs.existsSync 注入）
 *  - `mainJsExists`：插件构建产物 main.js 是否存在
 * @returns {{ ok: boolean, problems: string[] }} 不满足时的明确原因（逐条给用户看）
 * @example
 * inspectE2eEnv({ obsidianPathExists: true, mainJsExists: true })
 * // { ok: false, problems: ['未设置 OBSIDIAN_PATH —— e2e 需要真实 Obsidian 可执行文件'] }
 */
export function inspectE2eEnv(input) {
    const obsidianPath = typeof input?.obsidianPath === 'string' ? input.obsidianPath.trim() : '';
    const problems = [];
    if (!obsidianPath) {
        problems.push('未设置 OBSIDIAN_PATH —— e2e 需要真实 Obsidian 可执行文件');
    } else if (!input.obsidianPathExists) {
        problems.push(`OBSIDIAN_PATH 指向的文件不存在：${obsidianPath}`);
    }
    if (!input.mainJsExists) {
        problems.push('未找到构建产物 main.js —— 请先运行 npm run build');
    }
    return { ok: problems.length === 0, problems };
}

/**
 * 是否属于「不需要 e2e 环境」的参数。
 *
 * Playwright 的 `--list` 不执行 globalSetup、不启动 Electron，只解析用例；
 * CI 校验用例可解析时用它，因此不需要 OBSIDIAN_PATH。`--help`/`-h` 同理。
 *
 * @param {string[]} args - 透传给 Playwright 的参数（不含 node 与脚本路径）
 * @returns {boolean}
 * @example
 * isEnvIndependent(['--list']) // true
 * isEnvIndependent(['--headed']) // false
 */
export function isEnvIndependent(args) {
    return (args || []).some((arg) => arg === '--list' || arg === '--help' || arg === '-h');
}
