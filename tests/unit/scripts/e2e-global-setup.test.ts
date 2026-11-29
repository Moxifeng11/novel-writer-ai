/**
 * e2e-global-setup.test.ts — 开发 vault 自动同步目标解析
 *
 * 只测纯解析：未配置/目录不存在时不触发同步，配置有效时给出
 * `dev-vault.mjs sync --vault=...` 的精确命令；真正的同步由 E2E 启动时执行。
 */
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveDevVaultSyncTarget } from '../../e2e/global-setup';

const tempDirs: string[] = [];

function makeTempVault(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nw-e2e-vault-'));
    tempDirs.push(dir);
    return dir;
}

afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

describe('resolveDevVaultSyncTarget', () => {
    it('未配置 E2E_DEV_VAULT 时不同步', () => {
        expect(resolveDevVaultSyncTarget(undefined)).toBeNull();
        expect(resolveDevVaultSyncTarget('   ')).toBeNull();
    });

    it('目录不存在时不同步（避免误建空 vault）', () => {
        expect(resolveDevVaultSyncTarget(path.join(os.tmpdir(), 'nw-not-exist-vault'))).toBeNull();
    });

    it('目录存在时给出 sync 命令', () => {
        const vault = makeTempVault();
        const target = resolveDevVaultSyncTarget(vault, 'D:/repo');
        expect(target).not.toBeNull();
        expect(target?.vault).toBe(vault);
        expect(target?.args).toEqual(['sync', `--vault=${vault}`]);
        expect(target?.script.replace(/\\/g, '/')).toContain('scripts/dev-vault.mjs');
    });
});
