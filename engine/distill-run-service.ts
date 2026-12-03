/**
 * distill-run-service.ts — 批量蒸馏的无头入口（2026-12-03）
 *
 * ## 为什么抽出来
 *
 * 原实现是 `ui/command-ui-executor.ts::runDistillBatch` 的私有方法：约 80 行的
 * 依赖组装（StepResultSaver / ObsidianFileSystem / 项目背景 / 角色名册），中间
 * 夹着确认弹窗、Notice 进度条与取消按钮。Agent 无法复用。
 *
 * ## 拆分原则
 *
 * - 本服务做「扫描 → 过滤 → 组装 ports → 跑 runDistillBatch → writeback」；
 * - 确认与进度通过回调交给调用方（UI 弹窗 + Notice / Agent 直接跑 + 结构化进度）；
 * - 结果结构化返回，不弹任何界面。
 *
 * ## 幂等
 *
 * `runDistillBatch` 内部只处理 missing/stale/failed 三种状态，已 done 的章节跳过，
 * 因此重复执行安全。
 */
import type { App } from 'obsidian';
import { ObsidianFileSystem, ObsidianFrontmatter } from '@/shared/file-system-port';
import { scanDistillCandidates, summarizeDistillCandidates, type DistillCandidate } from '@/shared/distill-status';
import { parseDistillRecord } from '@/shared/distill-records';
import { applyDistillBackflow } from '@/engine/distill-apply-service';
import { runDistillBatch, type DistillBatchPorts } from '@/engine/distill-batch-service';
import { StepResultSaver } from '@/engine/step-result-saver';
import { pjWorldview, distillRecordPathForBody } from '@/shared/paths';
import { entityDir } from '@/shared/entity-reader';
import { createLogger } from '@/shared/logger';
import type NovelWriterPlugin from '@/main';

const log = createLogger('DistillRunService');

/** 扫描摘要（供确认文案使用） */
export interface DistillScanSummary {
    total: number;
    missing: number;
    stale: number;
    failed: number;
    done: number;
}

/** 蒸馏结果 */
export interface DistillRunOutcome {
    ok: boolean;
    /** 本次实际处理的候选数（missing/stale/failed） */
    pending: number;
    saved: number;
    failed: number;
    cancelled: boolean;
    errors: string[];
    /** 是否执行了 writeback 回写 */
    writebackApplied: boolean;
    error?: string;
}

/** 依赖 */
export interface DistillRunDeps {
    app: App;
    plugin: NovelWriterPlugin;
    /** 进度回调（不传则静默） */
    onProgress?: (done: number, total: number, chapterName: string) => void;
    /** 取消检查（不传则不可取消） */
    isCancelled?: () => boolean;
}

/**
 * 扫描项目的蒸馏候选并汇总。
 *
 * @param deps - 依赖
 * @param project - 项目路径
 * @returns 摘要与候选清单
 */
export async function scanDistill(deps: DistillRunDeps, project: string): Promise<{
    summary: DistillScanSummary;
    pending: DistillCandidate[];
}> {
    const fs = new ObsidianFileSystem(deps.app);
    const all = await scanDistillCandidates(fs, project);
    const summary = summarizeDistillCandidates(all);
    const pending = all.filter(item =>
        item.status === 'missing' || item.status === 'stale' || item.status === 'failed',
    );
    return {
        summary: {
            total: all.length,
            missing: summary.missing,
            stale: summary.stale,
            failed: summary.failed,
            done: summary.done,
        },
        pending,
    };
}

/**
 * 执行批量蒸馏。
 *
 * @param deps - 依赖
 * @param project - 项目路径
 * @param pending - 待处理候选（由 scanDistill 返回）
 * @returns 结构化结果
 * @example
 * ```ts
 * const { pending } = await scanDistill(deps, project);
 * const outcome = await runDistill(deps, project, pending);
 * ```
 */
export async function runDistill(
    deps: DistillRunDeps,
    project: string,
    pending: readonly DistillCandidate[],
): Promise<DistillRunOutcome> {
    const { app, plugin } = deps;
    const fs = new ObsidianFileSystem(app);

    // 可选上下文：项目背景与角色名册（读不到就不注入，不影响蒸馏）
    let projectBrief = '';
    try {
        if (await fs.exists(pjWorldview(project))) {
            projectBrief = (await fs.read(pjWorldview(project))).slice(0, 300);
        }
    } catch { /* silent-ok: 项目背景可选 */ }
    let characterRoster = '';
    try {
        const files = await fs.listFiles(entityDir(project, 'characters'));
        characterRoster = files
            .filter(file => file.name.endsWith('.md'))
            .slice(0, 20)
            .map(file => file.name.replace(/\.md$/, ''))
            .join('、');
    } catch { /* silent-ok: 角色名册可选 */ }

    const saver = new StepResultSaver({
        app,
        fs,
        frontmatter: new ObsidianFrontmatter(app),
        deps: { getPlugin: () => plugin },
    });

    const ports: DistillBatchPorts = {
        fs,
        callAI: async (systemPrompt, userPrompt, signal) => {
            const response = await plugin.aiEngine.callAI(systemPrompt, userPrompt, undefined, 0.3, 8192, { signal });
            return response?.content || '';
        },
        saveArtifacts: (raw, path, name, num, hash) =>
            saver.saveDistillArtifacts(raw, path, name, num, { bodyHash: hash }),
        writeState: (path, state) => saver.writeDistillState(path, state),
        onProgress: (done, total, candidate) => {
            deps.onProgress?.(done, total, candidate.chapterName);
        },
        isCancelled: deps.isCancelled,
        projectBrief,
        characterRoster,
    };

    try {
        const result = await runDistillBatch(ports, [...pending]);

        // writeback 模式：批量蒸馏完成后统一回写权威数据（失败按章跳过）
        let writebackApplied = false;
        if (plugin.settings?.distillBackflowMode === 'writeback') {
            writebackApplied = true;
            for (const candidate of pending) {
                try {
                    const recordPath = distillRecordPathForBody(candidate.path);
                    if (!(await fs.exists(recordPath))) continue;
                    const record = parseDistillRecord(await fs.read(recordPath));
                    if (record) await applyDistillBackflow(app, fs, project, record);
                } catch { /* silent-ok: 单章回写失败不影响其余章节 */ }
            }
        }

        return {
            ok: true,
            pending: pending.length,
            saved: result.saved,
            failed: result.failed,
            cancelled: result.cancelled,
            errors: result.errors,
            writebackApplied,
        };
    } catch (error) {
        log.warn('[DistillRunService] batch failed:', error);
        return {
            ok: false,
            pending: pending.length,
            saved: 0,
            failed: 0,
            cancelled: false,
            errors: [],
            writebackApplied: false,
            error: error instanceof Error ? error.message : String(error),
        };
    }
}
