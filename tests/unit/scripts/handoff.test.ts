/**
 * handoff.test.ts — 交接快照脚本的替换串安全回归（AR30）
 *
 * 背景：scripts/handoff.mjs 旧实现用 text.replace(parsed.raw, renderBlock(fields)) 更新快照，
 * 替换串里包含 --delivered/--stage 等人工输入的字段值。字段值若含 `$&` / `$1` / `$`，
 * 会被 String.replace 当成替换模式展开——`$&` 直接插入整个旧快照块，导致 START/END 标记重复、
 * 快照膨胀到 14 行并被 check:automation 拦下（真实事故：AR29 交接）。
 *
 * 回归口径：任何字段值都必须按字面写入，且更新后快照仍只有一个 START/END 块、字段行不超过 10 行。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const scriptPath = path.join(repoRoot, 'scripts', 'handoff.mjs');

const CLEAN_BLOCK = [
    '<!-- HANDOFF:START -->',
    '- 更新时间：2026-12-05T00:00+08:00',
    '- 版本 / 提交：v4.98.0 / abcdef12 / ahead 0',
    '- 当前阶段：上一轮的阶段占位',
    '- 最近交付：上一轮的交付占位',
    '- 正在进行：上一轮的进行占位',
    '- 下一步（ZCode）：待命',
    '- 下一步（Trae）：待命',
    '- 下一步（DSH）：继续',
    '- 待确认：无',
    '- 详情：docs/audits/x.md',
    '<!-- HANDOFF:END -->',
].join('\n');

const tempFiles: string[] = [];
function makeRulesFile(block: string = CLEAN_BLOCK): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'handoff-test-'));
    const file = path.join(dir, 'PROJECT-RULES.md');
    fs.writeFileSync(file, '# 项目协作规范\n\n## 〇、交接快照\n\n' + block + '\n\n## 一、正文\n', 'utf8');
    tempFiles.push(file);
    return file;
}

afterEach(() => {
    for (const file of tempFiles.splice(0)) {
        fs.rmSync(path.dirname(file), { recursive: true, force: true });
    }
});

describe('scripts/handoff.mjs 替换串安全（AR30）', () => {
    it('字段值含 `$&` / `$1` / `$` 时按字面写入，不复制旧快照块', () => {
        const file = makeRulesFile();
        const delivered = '润色结果里的 `$&` 不再被展开，`$1` 与 `$` 同样按字面保留';
        execFileSync(process.execPath, [scriptPath, '--from', 'dsh', '--file', file, '--delivered', delivered, '--no-log'], {
            cwd: repoRoot,
            encoding: 'utf8',
        });

        const text = fs.readFileSync(file, 'utf8');
        expect(text.split('<!-- HANDOFF:START -->').length - 1).toBe(1);
        expect(text.split('<!-- HANDOFF:END -->').length - 1).toBe(1);
        const fieldLines = text.split('<!-- HANDOFF:START -->')[1]
            .split('<!-- HANDOFF:END -->')[0]
            .split('\n')
            .filter(line => line.trim().startsWith('- '));
        expect(fieldLines).toHaveLength(10);
        expect(fieldLines.filter(line => line.includes('最近交付'))).toHaveLength(1);
        expect(fieldLines.find(line => line.includes('最近交付'))).toContain(delivered);
        // 未被替换模式展开：不应出现旧快照的「上一轮的交付占位」
        expect(text).not.toContain('上一轮的交付占位');
    });

    it('普通字段更新仍保留其余字段', () => {
        const file = makeRulesFile();
        execFileSync(process.execPath, [scriptPath, '--from', 'trae', '--file', file, '--doing', '正在做的事', '--next-dsh', '下一轮 AR31', '--no-log'], {
            cwd: repoRoot,
            encoding: 'utf8',
        });
        const text = fs.readFileSync(file, 'utf8');
        expect(text).toContain('正在做的事');
        expect(text).toContain('下一轮 AR31');
        expect(text).toContain('上一轮的阶段占位');
        expect(text.split('<!-- HANDOFF:START -->').length - 1).toBe(1);
    });
});
