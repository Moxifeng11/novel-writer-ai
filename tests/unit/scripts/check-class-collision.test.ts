/**
 * check-class-collision.test.ts — 类名撞车门禁自测（2026-12-02）
 *
 * 背景：模型选择弹层复用 `.nw-model-picker`（已被既有快切浮层占用），
 * 两套规则同时命中，弹窗高度被固定定位锁死、内容裁到 16px。
 * 现有 `check:css` 只统计类名总数，撞名完全看不出来。
 *
 * 这里用真实脚本跑两个场景：
 * 1. 存量通过（基线内的同名类不拦）；
 * 2. 新增同名类即失败（退出码 1 且报出类名）。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const script = path.join(root, 'scripts/check-class-collision.mjs');
const temps: string[] = [];

/** 建一个临时 styles-src + 基线，模拟仓库结构 */
function makeFixture(files: Record<string, string>, baseline?: { collisions: string[] }): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nw-collision-'));
    temps.push(dir);
    fs.mkdirSync(path.join(dir, 'styles-src'));
    fs.mkdirSync(path.join(dir, 'scripts'));
    fs.copyFileSync(script, path.join(dir, 'scripts/check-class-collision.mjs'));
    for (const [name, body] of Object.entries(files)) {
        fs.writeFileSync(path.join(dir, 'styles-src', name), body);
    }
    if (baseline) {
        fs.writeFileSync(path.join(dir, '.class-collision-baseline.json'), JSON.stringify(baseline));
    }
    return dir;
}

/** 跑门禁，返回 { code, output } */
function run(dir: string, extra: string[] = []): { code: number; output: string } {
    try {
        const output = execFileSync(process.execPath, [path.join(dir, 'scripts/check-class-collision.mjs'), ...extra], {
            cwd: dir,
            encoding: 'utf8',
            stdio: 'pipe',
        });
        return { code: 0, output };
    } catch (e) {
        const err = e as { status?: number; stdout?: string; stderr?: string };
        return { code: err.status ?? 1, output: `${err.stdout || ''}${err.stderr || ''}` };
    }
}

afterEach(() => {
    for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('类名撞车门禁', () => {
    it('同名类跨两个文件定义布局 → 失败并报出类名', () => {
        const dir = makeFixture({
            'a.css': '.nw-demo { display: grid; }',
            'b.css': '.nw-demo { position: fixed; }',
        });
        const r = run(dir);
        expect(r.code).toBe(1);
        expect(r.output).toContain('.nw-demo');
        expect(r.output).toContain('新增类名撞车');
    });

    it('同名类只在基线内 → 通过', () => {
        const dir = makeFixture(
            {
                'a.css': '.nw-demo { display: grid; }',
                'b.css': '.nw-demo { position: fixed; }',
            },
            { collisions: ['nw-demo|styles-src/a.css|styles-src/b.css'] },
        );
        const r = run(dir);
        expect(r.code).toBe(0);
        expect(r.output).toContain('无新增类名撞车');
    });

    it('响应式 display:none 覆盖不算撞车', () => {
        const dir = makeFixture({
            'a.css': '.nw-demo { display: flex; }',
            'b.css': '.nw-demo { display: none; }',
        });
        const r = run(dir);
        expect(r.code).toBe(0);
    });

    it('不同类名各自在一个文件定义 → 通过', () => {
        const dir = makeFixture({
            'a.css': '.nw-a { display: grid; }',
            'b.css': '.nw-b { position: fixed; }',
        });
        const r = run(dir);
        expect(r.code).toBe(0);
    });

    it('同一个类在同一文件重复定义 → 不算跨文件撞车', () => {
        const dir = makeFixture({
            'a.css': '.nw-demo { display: grid; }\n.nw-demo { position: fixed; }',
        });
        const r = run(dir);
        expect(r.code).toBe(0);
    });
});
