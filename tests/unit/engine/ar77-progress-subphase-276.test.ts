/**
 * ar77-progress-subphase-276.test.ts — 95→99 区间要按子阶段细分（AR77 缺陷 276）
 *
 * ## 现象（2026-12-14）
 *
 * 任务在 95% 停了 15 分钟以上，用户完全无法判断是在跑还是死了。
 *
 * ## 关键诊断数据
 *
 * ```js
 * { watchdog: true, keepAlive: true, stallSec: 270, finishing: false }
 * ```
 *
 * `stallSec: 270`（4.5 分钟）说明**进度戳一直在动**——任务没死锁，
 * 是正常在跑。但百分比不更新，因为 `onEnhanceProgress` 把所有阶段
 * 都映射成固定的 95：
 *
 * ```ts
 * onEnhanceProgress: (_dim, message) => { onProgress(95, message); }
 * ```
 *
 * 校验、别名判定、向量增强、LLM 增强四个阶段全显示 95%。
 *
 * ## 修复
 *
 * 按阶段名递增：校验/别名 → 96，向量 → 97，增强 → 98。
 *
 * ## 附带结论
 *
 * 「看起来卡住」有两种完全不同的原因：
 * 1. 真死锁 —— `lastProgressAt` 长时间不动
 * 2. 进度不更新 —— `lastProgressAt` 在动，但百分比不变
 *
 * 必须靠 `stallSec` 区分，不能只看百分比。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const src = readFileSync(join(ROOT, 'engine/deconstruction-scheduler.ts'), 'utf8');

describe('AR77-276 增强阶段进度细分', () => {
    it('不再把所有增强阶段映射成固定 95', () => {
        expect(src).toContain('AR77 缺陷 276');
        expect(src).not.toContain("onEnhanceProgress: (_dim, message) => {\n                        onProgress(95, message);\n                    },");
    });

    it('校验/别名 → 96', () => {
        expect(src).toContain('if (/校验/.test(message)) pct = 96;');
        expect(src).toContain('else if (/别名/.test(message)) pct = 96;');
    });

    it('向量 → 97，增强 → 98', () => {
        expect(src).toContain('else if (/向量/.test(message)) pct = 97;');
        expect(src).toContain('else if (/增强/.test(message)) pct = 98;');
    });

    it('注释记录 stallSec=270 的诊断数据', () => {
        expect(src).toContain('stallSec 只有 270 秒');
    });
});
