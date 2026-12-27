/**
 * ar77-process-344.test.ts — 缺陷 344：verify 之后的 LLM 阶段不刷新 lastProgressAt
 * → 15 分钟 STALL_TIMEOUT 把正在工作的任务判「死锁」并 abort。
 *
 * 现场（task_my0phcvz_wpbpab84，343 验收轮）：
 * - 06:37:46 起 LLM 阶段（verify 443 候选 ≈23 批 + 重试，65 次调用，06:41 结束）；
 * - 06:42–06:57 又完成 69 次 LLM 调用（别名判定/复合词/关系/性格/性别/语料复核）；
 * - 但这些阶段不走 `onVerifyProgress`、也不发 progress 事件 → `lastProgressAt` 停在 06:41；
 * - 06:57:27 watchdog 以「进度已停滞 > 900s」判定死锁 → controller.abort() → 任务 failed
 *   （error=aborted，进度 98%）。最后一批 OK 调用在 06:57:11，aborted 6 次在 06:57:27/39。
 *
 * 修：LLMEnhancer 增加 `onLlmActivity` 回调，由统一入口 `callLLM` 在每次调用前触发；
 * 调度器在构造增强器时传 `onLlmActivity` 刷新 `lastProgressAt`（分块路径按 task.id；
 * 非分块共享增强器按全部活跃任务）。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LLMEnhancer } from '../../../engine/llm-enhancer';

const ROOT = process.cwd();
const enhSrc = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');
const schedSrc = readFileSync(join(ROOT, 'engine/deconstruction-scheduler.ts'), 'utf8');

describe('AR77-344 LLM 活动应刷新 lastProgressAt（防 STALL_TIMEOUT 误杀）', () => {
    it('源码：LLMEnhancer 有 onLlmActivity 选项 + callLLM 统一入口；调度器构造增强器时传入', () => {
        expect(enhSrc).toContain('AR77 缺陷 344');
        expect(enhSrc).toContain('onLlmActivity?: () => void;');
        expect(enhSrc).toContain('private callLLM(');
        expect(enhSrc).toContain('this.options.onLlmActivity?.();');
        expect(schedSrc).toContain('AR77 缺陷 344');
        expect(schedSrc).toContain('onLlmActivity: () => {');
        expect(schedSrc).toContain('this.lastProgressAt.set(task.id, Date.now());');
        // 不应再有直接绕过 callLLM 的 caller.callAI 调用（helper 内部的那一处除外）
        const direct = (enhSrc.match(/this\.caller\.callAI\(/g) || []).length;
        expect(direct).toBe(1);
    });

    it('行为：每次 verifyCharactersWithLLM / verifyAliasPairs 调用都会触发 onLlmActivity', async () => {
        let activity = 0;
        const enhancer = new LLMEnhancer({
            callAI: async () => ({ content: '[{"name":"纪宁","isCharacter":0.9}]' }),
        } as never, {
            onLlmActivity: () => { activity += 1; },
        } as never);
        await enhancer.verifyCharactersWithLLM(
            [{ name: '纪宁', aliases: [], confidence: 0.5, source: 'rule', evidence: [], mentionCount: 1, firstAppearance: 0, lastAppearance: 1 }] as never,
            '纪宁点头。',
        );
        expect(activity).toBeGreaterThanOrEqual(1);
        const before = activity;
        await enhancer.verifyAliasPairs(['纪宁', '金衣纪宁'], '纪宁点头。金衣纪宁点头。');
        expect(activity).toBeGreaterThan(before);
    });
});
