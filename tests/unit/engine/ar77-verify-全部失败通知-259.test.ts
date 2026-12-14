/**
 * ar77-verify-all-failed-notify-259.test.ts — 角色校验全批失败必须通知用户（AR77 缺陷 259）
 *
 * ## 真实事故（2026-12-14）
 *
 * API 余额耗尽（HTTP 402 `Insufficient Balance`），角色校验每一批都失败。
 * 旧实现只在 `if (allResults.length === 0)` 处 `return candidates`，
 * 用户完全不知道 LLM 一个请求都没成功。
 *
 * 结果：拆解跑完，报告里 202 个「角色」中数十个是
 * 「嘀咕/白勺/常见/万一千/急切/余人/孙女/高速前进/于自己/傅是谁」这类碎片。
 *
 * ## 修复
 *
 * 全批失败与 catch 分支都调用 `notifyDegraded('character', ...)`，
 * 走统一的降级通知链（界面可见）。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const src = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');

describe('AR77-259 角色校验失败要通知用户', () => {
    it('全批失败分支调用 notifyDegraded', () => {
        expect(src).toContain('AR77 缺陷 259');
        // 定位 allResults.length === 0 分支，确认它在返回前通知
        const idx = src.indexOf('if (allResults.length === 0) {');
        expect(idx).toBeGreaterThan(0);
        const block = src.slice(idx, idx + 1800);
        expect(block).toContain("this.notifyDegraded(");
        expect(block).toContain("'character'");
    });

    it('catch 分支同样通知', () => {
        const idx = src.indexOf("log.warn('[LLMEnhancer] 角色校验异常，降级使用原候选:', errMsg);");
        expect(idx).toBeGreaterThan(0);
        const block = src.slice(idx, idx + 400);
        expect(block).toContain("this.notifyDegraded('character'");
    });

    it('通知文案说明后果（伪角色不会被剔除）', () => {
        expect(src).toContain('伪角色不会被剔除');
    });
});
