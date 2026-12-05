/**
 * distill-run-service writeback 回写失败可见性（AR39）
 *
 * 旧实现：writeback 分支每章 catch 后静默跳过、丢弃 applyDistillBackflow 返回值；
 * runDistill 仍返回 writebackApplied=true 且没有失败字段——UI/Agent 报「已回写权威数据」，
 * 实际可能有章一张卡都没写。本测试锁住：
 * 1. applyDistillWritebacks 汇总成功/失败章与原因（含抛错与 backflowErrors 部分失败）；
 * 2. 侧车缺失的章（该章蒸馏本身失败）不计为回写失败；
 * 3. runDistill 把成功章数/失败章数/失败明细带回结果。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const batchMock = vi.hoisted(() => vi.fn());
const applyMock = vi.hoisted(() => vi.fn());

vi.mock('../../../engine/distill-batch-service', () => ({ runDistillBatch: batchMock }));
vi.mock('../../../engine/distill-apply-service', () => ({ applyDistillBackflow: applyMock }));
vi.mock('../../../main', () => ({ default: class NovelWriterPlugin {} }));

import { App } from 'obsidian';
import { MockFileSystem } from '../../../shared/file-system-port';
import { buildDistillRecord, serializeDistillRecord } from '../../../shared/distill-records';
import { parseDistillLines } from '../../../shared/distill-contract';
import { distillRecordPathForBody } from '../../../shared/paths';
import { applyDistillWritebacks, runDistill } from '../../../engine/distill-run-service';
import type { DistillCandidate } from '../../../shared/distill-status';

const PROJECT = '长篇小说/书A';
const RAW = 'C|第5章 雨夜|主角夺回剑谱|有人在山门外等他|山门开启来人是师兄|我这把剑不认第二个人';

function candidate(num: number): DistillCandidate {
    return {
        path: PROJECT + '/03-大纲与章节/正文/第1卷/第' + num + '章_正文.md',
        chapterName: '第' + num + '章',
        chapterNum: num,
        bodyHash: 'hash-' + num,
        status: 'missing',
    };
}

function recordJson(c: DistillCandidate): string {
    return serializeDistillRecord(buildDistillRecord(
        parseDistillLines(RAW),
        c.chapterName,
        c.chapterNum,
        { errors: [], warnings: [] },
        '2026-12-05T00:00:00.000Z',
    ));
}

async function seedRecord(fs: MockFileSystem, c: DistillCandidate): Promise<string> {
    const path = distillRecordPathForBody(c.path);
    await fs.mkdir(path.slice(0, path.lastIndexOf('/')));
    await fs.write(path, recordJson(c));
    return path;
}

function okResult(): Record<string, unknown> {
    return {
        digestPath: 'digest',
        appliedItems: 1,
        backfillApplied: 0,
        backfillSkipped: 0,
        outlineApplied: 0,
        outlineSkipped: 0,
        characterApplied: 1,
    };
}

describe('applyDistillWritebacks 汇总回写结果（AR39）', () => {
    let fs: MockFileSystem;
    let c1: DistillCandidate;
    let c2: DistillCandidate;

    beforeEach(async () => {
        fs = new MockFileSystem();
        await fs.mkdir(PROJECT);
        c1 = candidate(1);
        c2 = candidate(2);
        await seedRecord(fs, c1);
        await seedRecord(fs, c2);
    });

    it('全部成功时按章计数，不产生失败', async () => {
        const apply = vi.fn(async () => okResult());
        const outcome = await applyDistillWritebacks({
            app: {} as never,
            fs,
            project: PROJECT,
            pending: [c1, c2],
            applyBackflow: apply as never,
        });
        expect(apply).toHaveBeenCalledTimes(2);
        expect(outcome.applied).toBe(2);
        expect(outcome.failed).toBe(0);
        expect(outcome.errors).toEqual([]);
    });

    it('抛错与 backflowErrors 都按章计入失败并带原因', async () => {
        const apply = vi.fn(async (_app: unknown, _fs: unknown, _project: unknown, record: { chapterName: string }) => {
            if (record.chapterName === '第2章') {
                return { ...okResult(), backflowErrors: ['人物卡写入失败'] };
            }
            throw new Error('摘要写入失败');
        });
        const outcome = await applyDistillWritebacks({
            app: {} as never,
            fs,
            project: PROJECT,
            pending: [c1, c2],
            applyBackflow: apply as never,
        });
        expect(outcome.applied).toBe(0);
        expect(outcome.failed).toBe(2);
        const joined = outcome.errors.join('\n');
        expect(joined).toContain('第1章');
        expect(joined).toContain('摘要写入失败');
        expect(joined).toContain('第2章');
        expect(joined).toContain('人物卡写入失败');
    });

    it('侧车缺失的章不计为回写失败（蒸馏失败的章没有可回写内容）', async () => {
        const missing = candidate(3);
        const apply = vi.fn(async () => okResult());
        const outcome = await applyDistillWritebacks({
            app: {} as never,
            fs,
            project: PROJECT,
            pending: [missing],
            applyBackflow: apply as never,
        });
        expect(apply).not.toHaveBeenCalled();
        expect(outcome.applied).toBe(0);
        expect(outcome.failed).toBe(0);
        expect(outcome.errors).toEqual([]);
    });
});

describe('runDistill 的 writeback 结果透传（AR39）', () => {
    beforeEach(() => {
        batchMock.mockReset();
        applyMock.mockReset();
    });

    function seedVault(app: App, candidates: DistillCandidate[]): void {
        const vault = app.vault as unknown as { _seedFile(p: string, c: string): unknown };
        for (const c of candidates) {
            vault._seedFile(distillRecordPathForBody(c.path), recordJson(c));
        }
    }

    it('回写抛错与部分失败都带回结果，不再只有 writebackApplied=true', async () => {
        const app = new App();
        const c1 = candidate(1);
        const c2 = candidate(2);
        seedVault(app, [c1, c2]);
        batchMock.mockResolvedValue({ saved: 2, failed: 0, cancelled: false, errors: [] });
        applyMock.mockImplementation(async (_app: unknown, _fs: unknown, _project: unknown, record: { chapterName: string }) => {
            if (record.chapterName === '第2章') {
                return { ...okResult(), backflowErrors: ['人物卡写入失败'] };
            }
            throw new Error('摘要写入失败');
        });
        const plugin = { settings: { distillBackflowMode: 'writeback' }, aiEngine: {} };
        const outcome = await runDistill({ app: app as never, plugin: plugin as never }, PROJECT, [c1, c2]);
        expect(outcome.ok).toBe(true);
        expect(outcome.writebackApplied).toBe(true);
        expect(outcome.writebackAppliedCount).toBe(0);
        expect(outcome.writebackFailed).toBe(2);
        const joined = (outcome.writebackErrors ?? []).join('\n');
        expect(joined).toContain('第1章');
        expect(joined).toContain('摘要写入失败');
        expect(joined).toContain('第2章');
        expect(joined).toContain('人物卡写入失败');
    });

    it('回写全部成功时带回成功章数且失败为 0', async () => {
        const app = new App();
        const c1 = candidate(1);
        const c2 = candidate(2);
        seedVault(app, [c1, c2]);
        batchMock.mockResolvedValue({ saved: 2, failed: 0, cancelled: false, errors: [] });
        applyMock.mockImplementation(async () => okResult());
        const plugin = { settings: { distillBackflowMode: 'writeback' }, aiEngine: {} };
        const outcome = await runDistill({ app: app as never, plugin: plugin as never }, PROJECT, [c1, c2]);
        expect(outcome.writebackAppliedCount).toBe(2);
        expect(outcome.writebackFailed).toBe(0);
        expect(outcome.writebackErrors ?? []).toEqual([]);
    });
});
