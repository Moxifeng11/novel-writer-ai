/**
 * e2e-env.d.mts — `scripts/lib/e2e-env.mjs` 的类型声明
 *
 * tests/unit/scripts 下的 TS 测试直接 import 这个 .mjs（vitest 侧无需声明，
 * tsc --noEmit 侧需要），与 scripts/lib 下其他 *.d.mts 同约定。
 */

/** e2e 环境判定输入（由调用方注入 process.env / fs.existsSync 结果） */
export interface E2eEnvInput {
    /** OBSIDIAN_PATH 原始值；未设置传 undefined 或空串 */
    obsidianPath?: string;
    /** OBSIDIAN_PATH 指向的文件是否存在 */
    obsidianPathExists: boolean;
    /** 插件构建产物 main.js 是否存在 */
    mainJsExists: boolean;
}

/** 环境不满足时打印给用户的 OBSIDIAN_PATH 配置指引 */
export declare const E2E_ENV_HINTS: string[];

/** 判定 e2e 是否具备运行条件；不满足时逐条给出原因 */
export declare function inspectE2eEnv(input: E2eEnvInput): { ok: boolean; problems: string[] };

/** 是否为不需要 e2e 环境的参数（--list / --help / -h） */
export declare function isEnvIndependent(args: string[]): boolean;
