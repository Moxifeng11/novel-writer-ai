import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * AR77 缺陷 228：semantic-analyzer 大部分方法生产不可达。
 *
 * 核实结论（2026-12-12）：
 * - 1,346 行 / 1,136 条词表字面量
 * - **生产代码只有 2 个调用点**：filterNoiseWords、semanticSimilarity
 * - 其余方法只被单元测试调用
 *
 * 本测试**锁死**这个边界：生产代码里若新增了第三个调用点，
 * 说明有人接了一条未经验证的新路径 —— 必须显式确认它是否该接 LLM 复核。
 */

const ROOT = process.cwd();
const PROD_DIRS = ['engine', 'ui', 'services', 'shared', 'core', 'domains', 'utils'];
const SELF = 'engine/semantic-analyzer.ts';

/** 生产可达的允许调用（2026-12-12 核实） */
const ALLOWED_PROD_CALLS = new Set(['filterNoiseWords', 'semanticSimilarity']);

function collectTs(dir: string, out: string[] = []): string[] {
    const full = join(ROOT, dir);
    try {
        if (!statSync(full).isDirectory()) return out;
    } catch {
        return out;
    }
    for (const entry of readdirSync(full, { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`;
        if (entry.isDirectory()) collectTs(rel, out);
        else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) out.push(rel);
    }
    return out;
}

describe('AR77-228 semantic-analyzer 生产可达边界', () => {
    it('生产代码只调用了白名单里的方法', () => {
        const files = PROD_DIRS.flatMap(d => collectTs(d)).filter(f => f !== SELF);
        const used = new Set<string>();
        const callPattern = /SemanticAnalyzer\.([a-zA-Z]+)/g;

        for (const file of files) {
            const src = readFileSync(join(ROOT, file), 'utf8');
            let m: RegExpExecArray | null;
            while ((m = callPattern.exec(src)) !== null) {
                used.add(m[1]);
            }
        }

        const unexpected = [...used].filter(x => !ALLOWED_PROD_CALLS.has(x));
        // 若这里失败：有人新增了生产调用点，请先确认该方法是否该接 LLM 复核，
        // 再更新 ALLOWED_PROD_CALLS 并在 docs/audits 记录原因。
        expect(unexpected).toEqual([]);
    });

    it('白名单里的两个方法确实被生产代码调用（不是空名单）', () => {
        const files = PROD_DIRS.flatMap(d => collectTs(d)).filter(f => f !== SELF);
        const used = new Set<string>();
        const callPattern = /SemanticAnalyzer\.([a-zA-Z]+)/g;
        for (const file of files) {
            const src = readFileSync(join(ROOT, file), 'utf8');
            let m: RegExpExecArray | null;
            while ((m = callPattern.exec(src)) !== null) used.add(m[1]);
        }
        for (const allowed of ALLOWED_PROD_CALLS) {
            expect(used.has(allowed)).toBe(true);
        }
    });

    it('文件头有「生产可达性」警示', () => {
        const src = readFileSync(join(ROOT, SELF), 'utf8');
        expect(src).toContain('生产可达性');
        expect(src).toContain('只被单元测试调用');
        expect(src).toContain('死代码不要补 LLM');
    });
});
