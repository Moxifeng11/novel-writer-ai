/**
 * ar71-export-prefer-vault.test.ts — 成稿导出必须落到能拿到文件的位置（AR71 缺陷 93）
 *
 * 真实事故：桌面端 EPUB 导出走 blob + `<a download>`，Obsidian/Electron 下该下载可能
 * 被静默丢弃——界面提示「已导出 400 章」，系统下载目录里却没有文件，用户拿不到成稿。
 *
 * 契约：成稿导出（文本与二进制两条路径）必须 preferVault，写入 vault「导出文件」目录
 * 并在提示里给出路径。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const src = fs.readFileSync(path.join(root, 'ui/export-manuscript-modal.ts'), 'utf8');

describe('成稿导出落盘可靠性', () => {
    it('二进制（EPUB/DOCX）导出走 preferVault', () => {
        expect(src).toMatch(/exportBinaryFile\([\s\S]{0,200}preferVault:\s*true/);
    });

    it('文本（TXT/MD/HTML）导出走 preferVault', () => {
        expect(src).toMatch(/exportTextFile\([\s\S]{0,200}preferVault:\s*true/);
    });

    it('不再存在未声明 preferVault 的成稿导出调用', () => {
        const calls = src.match(/(exportBinaryFile|exportTextFile)\([^)]*\)/g) ?? [];
        expect(calls.length).toBeGreaterThanOrEqual(2);
        for (const call of calls) expect(call).toContain('preferVault: true');
    });
});
