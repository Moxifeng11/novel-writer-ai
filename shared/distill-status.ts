/**
 * distill-status.ts — 章节蒸馏状态扫描（供体检/批量队列共用）
 *
 * 扫描正文目录，按「状态文件 + 正文哈希 + 结果侧车」判定每章：
 * missing / stale / failed / processing / done。
 *
 * 纯服务层：只读，不调用模型。
 *
 * @example
 * const list = await scanDistillCandidates(fs, '长篇小说/书A');
 * list.filter((item) => item.status !== 'done').length
 */
import type { FileSystemPort } from './file-system-port';
import { distillRecordPathForBody, distillStatePathForBody } from './paths';
import { parseBodyPathVolume } from './mode-content';
import {
    isDistillProcessingExpired,
    parseDistillState,
    distillBodyHash,
    type DistillState,
} from './distill-state';

/** 单章蒸馏状态 */
export type DistillCandidateStatus = 'missing' | 'stale' | 'failed' | 'processing' | 'done';

/** 单章扫描结果 */
export interface DistillCandidate {
    path: string;
    chapterName: string;
    chapterNum: number;
    bodyHash: string;
    status: DistillCandidateStatus;
    state?: DistillState;
}

/** 状态汇总 */
export type DistillStatusSummary = Record<DistillCandidateStatus, number>;

/**
 * 扫描项目所有章节正文。
 *
 * @param fs - 文件端口
 * @param project - 项目路径
 * @returns 按章号升序的候选列表
 * @example
 * (await scanDistillCandidates(fs, '书A')).map((item) => item.status)
 */
export async function scanDistillCandidates(fs: FileSystemPort, project: string): Promise<DistillCandidate[]> {
    const root = `${project}/03-大纲与章节/正文`;
    let files: Array<{ path: string; name: string }> = [];
    try {
        files = await fs.listFiles(root);
    } catch { // silent-ok: 正文目录不存在/不可读 = 该项目没有可扫描章节
        return [];
    }
    const out: DistillCandidate[] = [];
    for (const file of files) {
        if (!file.name.endsWith('_正文.md')) continue;
        // 路径「第N卷/第N章」解析走唯一真源（D2 收敛）；解析不出则跳过（与原语义一致）
        const located = parseBodyPathVolume(file.path);
        if (!located || located.chapter <= 0) continue;
        const chapterNum = located.chapter;
        let bodyHash = '';
        try {
            bodyHash = distillBodyHash(await fs.read(file.path));
        } catch { // silent-ok: 单篇正文读失败时跳过该章，不阻断其他章节扫描
            continue;
        }
        let state: DistillState | null = null;
        try {
            const statePath = distillStatePathForBody(file.path);
            if (await fs.exists(statePath)) state = parseDistillState(await fs.read(statePath));
        } catch { // silent-ok: 状态文件坏/读失败按「无状态」处理，下次批量会重新蒸馏
            state = null;
        }
        let hasRecord = false;
        try {
            hasRecord = await fs.exists(distillRecordPathForBody(file.path));
        } catch { // silent-ok: 侧车存在性读失败按「无结果」处理，批量会重新蒸馏
            hasRecord = false;
        }
        let status: DistillCandidateStatus;
        if (state?.status === 'processing') {
            status = isDistillProcessingExpired(state) ? 'stale' : 'processing';
        } else if (state?.status === 'failed') {
            status = 'failed';
        } else if (state?.status === 'done') {
            status = state.bodyHash === bodyHash && hasRecord ? 'done' : 'stale';
        } else {
            status = 'missing';
        }
        out.push({
            path: file.path,
            chapterName: `第${chapterNum}章`,
            chapterNum,
            bodyHash,
            status,
            ...(state ? { state } : {}),
        });
    }
    return out.sort((a, b) => a.chapterNum - b.chapterNum);
}

/**
 * 汇总扫描结果。
 *
 * @param candidates - 候选列表
 * @returns 各状态计数
 * @example
 * summarizeDistillCandidates([{ status: 'done' } as never]).done // 1
 */
export function summarizeDistillCandidates(candidates: DistillCandidate[]): DistillStatusSummary {
    const summary: DistillStatusSummary = { missing: 0, stale: 0, failed: 0, processing: 0, done: 0 };
    for (const item of candidates) summary[item.status] += 1;
    return summary;
}
