/**
 * timeline-chain-service — 项目体检的时间轴区块
 *
 * 验收：
 * ① 读数账本后能报出跨章 backwards / mechanical-advance
 * ② 账本缺失 / 损坏时降级为空报告，不抛错
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { MockFileSystem } from '../../../shared/file-system-port';
import { pjTimelineLedgerFile } from '../../../shared/paths';
import { serializeTimelineLedger, type TimelineLedger } from '../../../shared/timeline-ledger';
import { analyzeTimelineChain } from '../../../services/timeline-chain-service';

const PROJECT = '长篇小说/体检书';

function entry(chapter: number, start: string, end: string) {
    return { chapter, chapterName: `第${chapter}章`, start, end, isFlashback: false, updatedAt: '2026-11-29T00:00:00.000Z' };
}

describe('analyzeTimelineChain', () => {
    let fs: MockFileSystem;

    beforeEach(async () => {
        fs = new MockFileSystem();
        await fs.mkdir(PROJECT);
    });

    it('账本缺失：空报告，不抛错', async () => {
        const report = await analyzeTimelineChain(fs, PROJECT);
        expect(report.entryCount).toBe(0);
        expect(report.issues).toEqual([]);
        expect(report.ledgerPath).toBe(pjTimelineLedgerFile(PROJECT));
    });

    it('跨章时间倒退 → backwards 错误', async () => {
        const ledger: TimelineLedger = {
            version: 1,
            entries: [
                entry(1, '公元-2-4-15', '公元-2-4-16'),
                entry(2, '公元-2-4-14', '公元-2-4-15'),
            ],
        };
        await fs.write(pjTimelineLedgerFile(PROJECT), serializeTimelineLedger(ledger));

        const report = await analyzeTimelineChain(fs, PROJECT);
        expect(report.entryCount).toBe(2);
        expect(report.issues.some((issue) => issue.kind === 'backwards' && issue.chapter === 2)).toBe(true);
    });

    it('损坏账本：降级为空报告', async () => {
        await fs.write(pjTimelineLedgerFile(PROJECT), 'not-json');
        const report = await analyzeTimelineChain(fs, PROJECT);
        expect(report.entryCount).toBe(0);
        expect(report.issues).toEqual([]);
    });
});
