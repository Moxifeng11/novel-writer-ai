/**
 * global-setup.ts — Playwright 全局启动钩子（C-9）
 *
 * 职责：运行 scripts/check-e2e-fresh.mjs，确保 E2E 不会静默跑在旧构建产物上。
 *
 * 2026-12-02：`E2E_DEV_VAULT` 自动同步逻辑已随独立开发库机制一起下线。
 * 本仓就是写作 vault 的插件目录，`npm run build` 产物直接生效，不需要同步步骤。
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';

export default function globalSetup(): void {
    const freshCheck = path.resolve(process.cwd(), 'scripts', 'check-e2e-fresh.mjs');
    execFileSync(process.execPath, [freshCheck], { cwd: process.cwd(), stdio: 'inherit' });
}
