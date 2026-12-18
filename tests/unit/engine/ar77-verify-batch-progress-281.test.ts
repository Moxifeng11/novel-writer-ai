/**
 * ar77-verify-batch-progress-281.test.ts — 角色校验必须有批级观测（AR77 缺陷 281）
 *
 * ## 现象（2026-12-14 多次重跑）
 *
 * 96% 阶段（角色校验）持续 14 分钟，期间：
 * - `verifyCache` 始终为 0（只在全部批次成功后写入，0 不能区分「在跑」与「没跑」）
 * - 界面进度停在 96% 不动
 * - 不知道 58 批里有没有失败、每批耗时多少
 *
 * ## 修复
 *
 * 1. `LLMEnhancerOptions.onVerifyProgress(done, total, failed, elapsedMs)`
 *    —— 每批（成功或失败）结束时回调
 * 2. 每批结束打 `log.warn`（logger 默认级别是 warn，info 会被静默过滤——缺陷 274）
 * 3. 调度器把批级进度映射到 96→98，经 onProgress → emitProgress 推送，
 *    同时自然刷新 `lastProgressAt`（watchdog 不再误判停滞）
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const enhSrc = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');
const schedSrc = readFileSync(join(ROOT, 'engine/deconstruction-scheduler.ts'), 'utf8');

describe('AR77-281 角色校验批级观测', () => {
    it('LLMEnhancerOptions 有 onVerifyProgress 回调', () => {
        expect(enhSrc).toContain('AR77 缺陷 281');
        expect(enhSrc).toContain('onVerifyProgress?: (done: number, total: number, failed: number, elapsedMs: number) => void;');
    });

    it('每批结束都调用 reportBatchDone（三个失败分支 + 成功）', () => {
        const count = (enhSrc.match(/reportBatchDone\(\);/g) ?? []).length;
        // error 分支、无法解析分支、catch 分支、成功分支 = 4
        expect(count).toBeGreaterThanOrEqual(4);
        expect(enhSrc).toContain('const reportBatchDone = (): void => {');
    });

    it('批级日志用 warn 级（info 会被全局日志级别过滤）', () => {
        expect(enhSrc).toContain('角色校验批 ${doneBatches}/${batches.length}');
        expect(enhSrc).toContain('（失败 ${failed}，累计');
    });

    it('回调异常不影响校验流程', () => {
        expect(enhSrc).toContain("log.debug('[LLMEnhancer] onVerifyProgress 回调异常（忽略）:', e);");
    });

    it('调度器把批级进度接到 onProgress（96→98）', () => {
        expect(schedSrc).toContain('const onVerifyProgress = (done: number, total: number, failed: number, elapsedMs: number): void => {');
        expect(schedSrc).toContain('Math.round(96 + ratio * 2)');
        expect(schedSrc).toContain('角色校验 ${done}/${total} 批');
        expect(schedSrc).toContain('onVerifyProgress,');
    });
});
