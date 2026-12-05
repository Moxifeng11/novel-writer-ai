/**
 * rebuild-unit-outline-command.test.ts — 重建单元派生大纲命令的失败可见性（AR36）
 *
 * 背景：UnitDerivedService 会把单元读取失败/派生文件写入失败收进 failures，
 * 旧命令只看 summary，失败时仍提示「派生大纲已重建」，用户以为派生视图已刷新。
 */
import { describe, expect, it, vi } from 'vitest';

const captured = vi.hoisted(() => ({ notices: [] as Array<{ message: string; timeout?: number }> }));

vi.mock('../../../main', () => ({ default: class NovelWriterPlugin {} }));

vi.mock('obsidian', async importOriginal => {
    const actual = await importOriginal<typeof import('obsidian')>();
    class CapturingNotice extends actual.Notice {
        constructor(message: string | DocumentFragment, timeout?: number) {
            super(message, timeout);
            captured.notices.push({ message: String(message), timeout });
        }
    }
    return { ...actual, Notice: CapturingNotice };
});

import { runRebuildUnitOutlineCommand } from '../../../core/command-registry';

const DERIVED = {
    dryRun: false,
    units: 2,
    scenes: 0,
    derivedPath: '短篇小说/测试/短篇创作/04-设定与大纲/分节大纲.md',
    backups: [],
    summary: '单元 2 个',
};

function depsWith(result: Record<string, unknown>, preview: Record<string, unknown> = { ...result, dryRun: true, failures: [] }) {
    return {
        plugin: {
            generateUnitDerivedViews: async (_project: string, _mode: string, dryRun: boolean) => (dryRun ? preview : result),
        },
        getActiveProject: () => '短篇小说/测试',
    } as never;
}

describe('runRebuildUnitOutlineCommand', () => {
    it('有失败项时列出失败明细，不报「已重建」（AR36）', async () => {
        captured.notices.length = 0;
        const result = {
            ...DERIVED,
            failures: [{ path: '短篇小说/测试/短篇创作/03-正文/第02节.md', reason: 'EBUSY: locked' }],
        };
        await runRebuildUnitOutlineCommand(depsWith(result));
        const last = captured.notices.at(-1);
        expect(last).toBeTruthy();
        expect(last!.message).toContain('1 项失败');
        expect(last!.message).toContain('第02节.md');
        expect(last!.message).not.toContain('派生大纲已重建');
        expect(last!.timeout).toBe(12000);
    });

    it('无失败时仍提示已重建（AR36 回归）', async () => {
        captured.notices.length = 0;
        await runRebuildUnitOutlineCommand(depsWith({ ...DERIVED, failures: [] }));
        const last = captured.notices.at(-1);
        expect(last!.message).toContain('派生大纲已重建');
        expect(last!.message).toContain('预览：');
    });

    it('非短篇/剧本项目直接拒绝', async () => {
        captured.notices.length = 0;
        await runRebuildUnitOutlineCommand({ plugin: {}, getActiveProject: () => '长篇小说/测试' } as never);
        expect(captured.notices.at(-1)!.message).toContain('仅适用于');
    });
});
