/**
 * global-setup.ts — Playwright 全局启动钩子（C-9）
 *
 * 职责：
 * 1. 运行 scripts/check-e2e-fresh.mjs，确保 E2E 不会静默跑在旧构建产物上；
 * 2. 设置 E2E_DEV_VAULT 时，自动把当前构建产物同步到开发 vault。
 *
 * 开发 vault 的插件目录是真实目录（不是 junction），不同步就会加载旧 main.js：
 * 表现为命令面板/InternalRegistry 里找不到新命令，测出「功能没接上」的假红。
 * 放在 globalSetup 覆盖 test:e2e / :ui / :headed 全部入口；`--list` 不执行钩子。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

/** 开发 vault 同步目标（未配置或目录不存在时返回 null） */
export interface DevVaultSyncTarget {
    vault: string;
    script: string;
    args: string[];
}

/**
 * 解析开发 vault 自动同步目标。
 *
 * @param devVault - E2E_DEV_VAULT 环境变量原值
 * @param cwd - 仓库根目录（默认 process.cwd()）
 * @returns 需要同步时返回目标；未配置或目录不存在返回 null
 */
export function resolveDevVaultSyncTarget(
    devVault: string | undefined,
    cwd: string = process.cwd(),
): DevVaultSyncTarget | null {
    const vault = String(devVault || '').trim();
    if (!vault || !fs.existsSync(vault)) return null;
    return {
        vault,
        script: path.resolve(cwd, 'scripts', 'dev-vault.mjs'),
        args: ['sync', `--vault=${vault}`],
    };
}

export default function globalSetup(): void {
    const freshCheck = path.resolve(process.cwd(), 'scripts', 'check-e2e-fresh.mjs');
    execFileSync(process.execPath, [freshCheck], { cwd: process.cwd(), stdio: 'inherit' });

    const target = resolveDevVaultSyncTarget(process.env.E2E_DEV_VAULT);
    if (target) {
        console.log(`[e2e] 同步构建产物到开发 vault：${target.vault}`);
        execFileSync(process.execPath, [target.script, ...target.args], {
            cwd: process.cwd(),
            stdio: 'inherit',
        });
    }
}
