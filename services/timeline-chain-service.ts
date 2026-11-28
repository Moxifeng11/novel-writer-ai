/**
 * timeline-chain-service.ts — 时间轴链体检（项目体检的「时间轴」区块）
 *
 * 读取项目级时间轴账本 `04-项目总控/剧情记忆/时间轴链.json`，
 * 对历史章做跨章校验并返回问题列表。只读，不修改账本。
 *
 * 账本是派生数据：缺失/损坏时按「未登记」处理，不报错。
 *
 * @example
 * const report = await analyzeTimelineChain(fs, '长篇小说/书A');
 * report.issues.filter((issue) => issue.severity === 'error')
 */
import type { FileSystemPort } from '@/shared/file-system-port';
import { pjTimelineLedgerFile } from '@/shared/paths';
import { parseTimelineLedger, validateTimelineLedger } from '@/shared/timeline-ledger';
import type { TimelineChainIssue } from '@/shared/timeline-chain';

/** 时间轴链体检报告 */
export interface TimelineChainReport {
    /** 账本路径（便于 UI 提供「打开账本」） */
    ledgerPath: string;
    /** 已登记的章节数 */
    entryCount: number;
    /** 跨章校验问题（backwards / mechanical-advance / reversed-span） */
    issues: TimelineChainIssue[];
}

/**
 * 读取账本并做跨章链式校验。
 *
 * @param fs - 文件端口
 * @param project - 项目路径
 * @returns 体检报告（账本缺失时 entryCount=0、issues=[]）
 * @example
 * const report = await analyzeTimelineChain(fs, '书A');
 * report.issues.length // 0 或若干
 */
export async function analyzeTimelineChain(fs: FileSystemPort, project: string): Promise<TimelineChainReport> {
    const ledgerPath = pjTimelineLedgerFile(project);
    let raw = '';
    try {
        if (await fs.exists(ledgerPath)) raw = await fs.read(ledgerPath);
    } catch {
        // 账本读失败按「未登记」处理：这是派生数据，不应让体检本身失败
        raw = '';
    }
    const ledger = parseTimelineLedger(raw);
    return {
        ledgerPath,
        entryCount: ledger.entries.length,
        issues: validateTimelineLedger(ledger),
    };
}
