/**
 * e2e-env.test.ts — test:e2e 包装入口的环境判定与真实接线
 *
 * 缺陷背景（2026-12-04 代码库梳理 §5.1）：未设 OBSIDIAN_PATH 时 Playwright 用例
 * 内部 skip、整条命令退出 0——看起来绿了其实一条没跑。本仓已有 test:journey 显式
 * 失败，但 `test:e2e` 仍直接调 `playwright test`，绕过了环境检查。
 *
 * 本文件锁两件事：
 * 1. 判定逻辑：覆盖「未设置 / 路径不存在 / 缺构建产物 / 正常」四分支与 `--list` 免环境；
 * 2. 真实接线：package.json 三个 e2e 入口确实走包装、preflight:release 含旅程测试、
 *    包装脚本确实「先判定后 spawn」——防止只有一处纯函数、入口却没接上（死代码）。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import pkg from '../../../package.json';
import { E2E_ENV_HINTS, inspectE2eEnv, isEnvIndependent } from '../../../scripts/lib/e2e-env.mjs';

const RUNNER_SOURCE = readFileSync(new URL('../../../scripts/run-e2e.mjs', import.meta.url), 'utf8');

describe('inspectE2eEnv', () => {
    it('未设置 OBSIDIAN_PATH 时明确不通过', () => {
        const result = inspectE2eEnv({ obsidianPath: undefined, obsidianPathExists: false, mainJsExists: true });
        expect(result.ok).toBe(false);
        expect(result.problems).toHaveLength(1);
        expect(result.problems[0]).toContain('OBSIDIAN_PATH');
    });

    it('OBSIDIAN_PATH 为空白串按未设置处理', () => {
        const result = inspectE2eEnv({ obsidianPath: '   ', obsidianPathExists: true, mainJsExists: true });
        expect(result.ok).toBe(false);
        expect(result.problems[0]).toContain('未设置');
    });

    it('路径不存在时给出具体路径', () => {
        const result = inspectE2eEnv({
            obsidianPath: 'C:/不存在的/Obsidian.exe',
            obsidianPathExists: false,
            mainJsExists: true,
        });
        expect(result.ok).toBe(false);
        expect(result.problems.join('\n')).toContain('不存在：C:/不存在的/Obsidian.exe');
    });

    it('缺构建产物 main.js 时提示先 build', () => {
        const result = inspectE2eEnv({ obsidianPath: 'C:/Obsidian.exe', obsidianPathExists: true, mainJsExists: false });
        expect(result.ok).toBe(false);
        expect(result.problems.join('\n')).toContain('main.js');
    });

    it('同时缺环境与产物时逐条列出，不吞后一条', () => {
        const result = inspectE2eEnv({ obsidianPath: '', obsidianPathExists: false, mainJsExists: false });
        expect(result.problems).toHaveLength(2);
    });

    it('环境与产物都满足时通过', () => {
        const result = inspectE2eEnv({ obsidianPath: 'C:/Obsidian.exe', obsidianPathExists: true, mainJsExists: true });
        expect(result).toEqual({ ok: true, problems: [] });
    });
});

describe('isEnvIndependent', () => {
    it('--list / --help / -h 不需要真实 Obsidian', () => {
        expect(isEnvIndependent(['--list'])).toBe(true);
        expect(isEnvIndependent(['--grep', '旅程', '--list'])).toBe(true);
        expect(isEnvIndependent(['--help'])).toBe(true);
        expect(isEnvIndependent(['-h'])).toBe(true);
    });

    it('会启动 Electron 的参数不算免环境', () => {
        expect(isEnvIndependent([])).toBe(false);
        expect(isEnvIndependent(['--headed'])).toBe(false);
        expect(isEnvIndependent(['tests/e2e/full-journey.spec.ts'])).toBe(false);
    });
});

describe('package.json 入口接线', () => {
    it('三个 test:e2e 入口都走包装脚本', () => {
        expect(pkg.scripts['test:e2e']).toBe('node scripts/run-e2e.mjs');
        expect(pkg.scripts['test:e2e:ui']).toBe('node scripts/run-e2e.mjs --ui');
        expect(pkg.scripts['test:e2e:headed']).toBe('node scripts/run-e2e.mjs --headed');
    });

    it('报告入口不依赖环境，保持直接调 playwright', () => {
        expect(pkg.scripts['test:e2e:report']).toContain('playwright show-report');
    });

    it('preflight:release 接入旅程测试（缺环境同样明确失败）', () => {
        expect(pkg.scripts['preflight:release']).toContain('npm run test:journey');
    });
});

describe('run-e2e.mjs 源码接线', () => {
    it('先判定环境再启动 Playwright（判定在前、spawn 在后）', () => {
        const inspectAt = RUNNER_SOURCE.indexOf('inspectE2eEnv({');
        const spawnAt = RUNNER_SOURCE.indexOf('spawnSync(process.execPath');
        expect(inspectAt).toBeGreaterThan(-1);
        expect(spawnAt).toBeGreaterThan(-1);
        expect(inspectAt).toBeLessThan(spawnAt);
    });

    it('环境不满足时 exit 1 并打印配置指引', () => {
        expect(RUNNER_SOURCE).toContain('process.exit(1)');
        expect(RUNNER_SOURCE).toContain('for (const hint of E2E_ENV_HINTS)');
        expect(E2E_ENV_HINTS.join('\n')).toContain('OBSIDIAN_PATH');
    });

    it('参数原样透传给 Playwright，且继承 stdio', () => {
        expect(RUNNER_SOURCE).toMatch(/'test',\s*\.\.\.userArgs/);
        expect(RUNNER_SOURCE).toContain("stdio: 'inherit'");
        expect(RUNNER_SOURCE).toContain("'@playwright', 'test', 'cli.js'");
    });

    it('Playwright 非零/异常退出不被吞成 0', () => {
        expect(RUNNER_SOURCE).toContain('process.exit(result.status)');
        expect(RUNNER_SOURCE).toMatch(/result\.error[\s\S]*process\.exit\(1\)/);
    });

    it('--list 等免环境参数走 isEnvIndependent 分支', () => {
        expect(RUNNER_SOURCE).toContain('if (!isEnvIndependent(userArgs))');
    });
});
