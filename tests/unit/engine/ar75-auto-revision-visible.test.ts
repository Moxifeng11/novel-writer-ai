/**
 * ar75-auto-revision-visible.test.ts — 自动定向修订失败必须可见（AR75 缺陷 107）
 *
 * 真实事故：质量控制在 deepseek-flash 上完成（2570 字）后自动触发定向修订，
 * 因「结构化输出校验失败：无法解析结构化输出」失败。旧实现是 `silent-ok`：
 * 只写 log.warn，界面仅闪过一行 warning 且不进入失败卡。用户以为正文已被修订、
 * 质量审查已经把问题改掉了，实际原稿一字未改，后续分析报告与结算都基于未修订正文——
 * 这正是用户反馈「质量审查没有检查错误并进行修订」的第二个成因。
 *
 * 契约：
 *   - 自动定向修订失败时上报 showNotice，明确「正文保持原样，未做任何改动」；
 *   - 同时 reportFailure 进失败卡（不只是一行 transient notice）；
 *   - 不阻断流程（仍可继续分析/结算）。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const src = fs.readFileSync(path.join(root, 'engine/step-runner.ts'), 'utf8');

describe('自动定向修订失败可见化', () => {
    it('不再用 silent-ok 吞掉自动修订失败', () => {
        expect(src).not.toMatch(/catch \(e\) \{ \/\/ silent-ok: 自动修订失败不影响质控结果/);
    });

    it('失败时显式告知「正文保持原样，未做任何改动」', () => {
        expect(src).toContain('自动定向修订未生效（正文保持原样，未做任何改动）');
    });

    it('失败时同时上报失败卡，而不只是一行临时通知', () => {
        expect(src).toMatch(/message: `自动定向修订未生效：\$\{reason\}`/);
        expect(src).toMatch(/自动定向修订未生效/);
    });

    it('给出可操作补救路径（手动重试或继续）', () => {
        expect(src).toContain('可在质量控制页手动点「定向修订」重试');
        expect(src).toContain('不影响流程推进');
    });
});
