/**
 * distill-batch-service.ts — 批量蒸馏编排（缺失/过时/失败章节）
 *
 * 逐章执行：读正文 → 写 processing 状态 → 调模型 → 保存结果 → 写 done/failed 状态。
 * 支持取消（章节之间检查）与进度回调；不直接决定 UI。
 *
 * @example
 * const result = await runDistillBatch(ports, candidates);
 * result.saved // 3
 */
import type { FileSystemPort } from '@/shared/file-system-port';
import { buildDistillProtocolPrompt } from '@/shared/distill-protocol';
import { distillBodyHash, type DistillState } from '@/shared/distill-state';
import type { DistillCandidate } from '@/shared/distill-status';

/** 批量蒸馏端口 */
export interface DistillBatchPorts {
    fs: FileSystemPort;
    /** 调用模型（返回原始输出） */
    callAI(systemPrompt: string, userPrompt: string, signal?: AbortSignal): Promise<string>;
    /** 保存协议产物；返回是否成功（无 SC+EL 时 false） */
    saveArtifacts(raw: string, bodyPath: string, chapterName: string, chapterNum: number, bodyHash: string): Promise<boolean>;
    /** 写章节状态 */
    writeState(bodyPath: string, state: DistillState): Promise<void>;
    /** 进度回调（章节完成后） */
    onProgress?(done: number, total: number, candidate: DistillCandidate): void;
    /** 取消检查（每章开始前） */
    isCancelled?(): boolean;
    /** 取消信号（传给模型） */
    signal?: AbortSignal;
    /** 项目级上下文（可选） */
    projectBrief?: string;
    calendarContext?: string;
    characterRoster?: string;
}

/** 批量结果 */
export interface DistillBatchResult {
    saved: number;
    failed: number;
    cancelled: boolean;
    errors: string[];
}

/**
 * 执行批量蒸馏。
 *
 * @param ports - 端口
 * @param candidates - 待蒸馏候选（done/processing 会被跳过）
 * @returns 统计
 * @example
 * const result = await runDistillBatch(ports, candidates);
 * result.saved // 已成功章数
 */
export async function runDistillBatch(
    ports: DistillBatchPorts,
    candidates: DistillCandidate[],
): Promise<DistillBatchResult> {
    const queue = candidates.filter((item) => item.status === 'missing' || item.status === 'stale' || item.status === 'failed');
    const result: DistillBatchResult = { saved: 0, failed: 0, cancelled: false, errors: [] };
    let done = 0;

    for (const candidate of queue) {
        if (ports.isCancelled?.()) {
            result.cancelled = true;
            break;
        }
        try {
            const rawBody = await ports.fs.read(candidate.path);
            const bodyHash = distillBodyHash(rawBody);
            await ports.writeState(candidate.path, {
                version: 1,
                chapterName: candidate.chapterName,
                chapterNum: candidate.chapterNum,
                bodyHash,
                status: 'processing',
                protocolVersion: 2,
                startedAt: new Date().toISOString(),
            });
            const prompt = buildDistillProtocolPrompt({
                正文: rawBody.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').slice(-20000),
                项目背景: ports.projectBrief,
                历法上下文: ports.calendarContext,
                角色名册: ports.characterRoster,
            });
            const raw = await ports.callAI(prompt.system, prompt.user, ports.signal);
            const saved = await ports.saveArtifacts(raw, candidate.path, candidate.chapterName, candidate.chapterNum, bodyHash);
            if (!saved) {
                await ports.writeState(candidate.path, {
                    version: 1,
                    chapterName: candidate.chapterName,
                    chapterNum: candidate.chapterNum,
                    bodyHash,
                    status: 'failed',
                    protocolVersion: 2,
                    finishedAt: new Date().toISOString(),
                    error: '模型未产出 SC+EL（协议最低有效要求未满足）',
                });
                result.failed += 1;
            } else {
                result.saved += 1;
            }
        } catch (error) {
            result.failed += 1;
            const message = error instanceof Error ? error.message : String(error);
            result.errors.push(`${candidate.chapterName}: ${message}`);
            try {
                await ports.writeState(candidate.path, {
                    version: 1,
                    chapterName: candidate.chapterName,
                    chapterNum: candidate.chapterNum,
                    bodyHash: candidate.bodyHash,
                    status: 'failed',
                    protocolVersion: 2,
                    finishedAt: new Date().toISOString(),
                    error: message,
                });
            } catch { // silent-ok: 状态写失败不阻断后续章节；错误已计入 errors
            }
        }
        done += 1;
        ports.onProgress?.(done, queue.length, candidate);
    }
    return result;
}
