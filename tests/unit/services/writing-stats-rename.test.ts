/**
 * AR16（对抗性审查第十六轮）：正文文件 / 卷目录改名后写作统计台账虚高。
 *
 * 缺陷：服务只监听 create/modify/delete，rename 事件没有任何处理。改名后旧路径快照
 * 被下一次 scan() 的 prune 删掉，新路径按「首次出现」把整章字数再记一遍（审计 C-13 /
 * D-12 记录过但一直未修），用户看到的日/周/月产出被放大。
 *
 * 修复：服务新增 handleFileRename / migrateFilePathPrefix，只迁快照键不产生 delta；
 * main.ts 的 vault rename 事件把 TFile 交给前者、非项目目录的 TFolder 交给后者。
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { WritingStatsService, type StatsFileLike } from '../../../services/writing-stats-service';

const LEDGER_PATH = 'data/writing-stats.json';
const PROJECT = '长篇小说/书A';
const BODY_DIR = PROJECT + '/03-大纲与章节/正文';
const VOL1 = BODY_DIR + '/第1卷';
const VOL2 = BODY_DIR + '/第2卷';
const OLD_PATH = VOL1 + '/第1章_正文.md';
const NEW_PATH = VOL1 + '/第1章_改名_正文.md';
const C1 = VOL1 + '/第1章_正文.md';
const C2 = VOL1 + '/第2章_正文.md';
const N1 = VOL2 + '/第1章_正文.md';
const N2 = VOL2 + '/第2章_正文.md';
const HISTORY_DAY = '2026-11-10';
const MTIME = new Date(2026, 10, 10, 21, 30).getTime();
const NOW = new Date(2026, 11, 5, 6, 0).getTime();

interface SeedFile {
    path: string;
    count: number;
}

function seedLedger(files: SeedFile[]): string {
    const days: Record<string, number> = {};
    const filesMap: Record<string, { count: number; mtime: number; project: string }> = {};
    let total = 0;
    for (const file of files) {
        total += file.count;
        filesMap[file.path] = { count: file.count, mtime: MTIME, project: PROJECT };
    }
    days[HISTORY_DAY] = total;
    const projects: Record<string, Record<string, number>> = {};
    projects[PROJECT] = { [HISTORY_DAY]: total };
    return JSON.stringify({ version: 1, days, projects, files: filesMap, updatedAt: 1 });
}

function makeHarness(seedFiles: SeedFile[], contents: Record<string, string> = {}) {
    const disk = new Map<string, string>([[LEDGER_PATH, seedLedger(seedFiles)]]);
    for (const [path, content] of Object.entries(contents)) disk.set(path, content);
    const adapter = {
        exists: async (p: string) => disk.has(p),
        read: async (p: string) => {
            const value = disk.get(p);
            if (value === undefined) throw new Error('missing ' + p);
            return value;
        },
        write: async (p: string, data: string) => { disk.set(p, data); },
        mkdir: async () => undefined,
        rename: async (from: string, to: string) => {
            if (disk.has(to)) throw new Error('Destination file already exists!');
            const value = disk.get(from);
            if (value === undefined) throw new Error('missing ' + from);
            disk.delete(from);
            disk.set(to, value);
        },
        remove: async (p: string) => { disk.delete(p); },
    };
    let files: StatsFileLike[] = seedFiles.map(file => ({ path: file.path, stat: { mtime: MTIME } }));
    const app = {
        vault: { adapter },
        metadataCache: { getFileCache: () => null },
    };
    const service = new WritingStatsService({
        app: app as never,
        ledgerPath: LEDGER_PATH,
        isBodyPath: (p: string) => p.endsWith('.md') && p.includes('_正文.md'),
        listBodyFiles: () => files,
        now: () => NOW,
    });
    return {
        service,
        disk,
        setFiles(next: StatsFileLike[]) { files = next; },
    };
}

const ROOT = new URL('../../../', import.meta.url);
function readSource(rel: string): string {
    return readFileSync(new URL(rel, ROOT), 'utf8');
}

describe('AR16 正文改名不重记字数', () => {
    it('正文文件改名：快照迁到新路径，重扫不把整章重记一遍', async () => {
        const harness = makeHarness([{ path: OLD_PATH, count: 3000 }], { [NEW_PATH]: '字'.repeat(3000) });
        await harness.service.load();

        await harness.service.handleFileRename(OLD_PATH, { path: NEW_PATH, stat: { mtime: MTIME } });
        harness.setFiles([{ path: NEW_PATH, stat: { mtime: MTIME } }]);
        await harness.service.scan();

        const data = harness.service.getData();
        expect(harness.service.getReport().global.total).toBe(3000);
        expect(data.days).toEqual({ [HISTORY_DAY]: 3000 });
        expect(data.files[NEW_PATH]).toMatchObject({ count: 3000, mtime: MTIME });
        expect(data.files[OLD_PATH]).toBeUndefined();
    });

    it('卷目录改名：该卷所有章节快照前缀迁移，重扫不重计', async () => {
        const harness = makeHarness(
            [{ path: C1, count: 2000 }, { path: C2, count: 1500 }],
            { [N1]: '字'.repeat(2000), [N2]: '字'.repeat(1500) },
        );
        await harness.service.load();

        await harness.service.migrateFilePathPrefix(VOL1, VOL2);
        harness.setFiles([
            { path: N1, stat: { mtime: MTIME } },
            { path: N2, stat: { mtime: MTIME } },
        ]);
        await harness.service.scan();

        const data = harness.service.getData();
        expect(harness.service.getReport().global.total).toBe(3500);
        expect(data.files[N1]).toMatchObject({ count: 2000 });
        expect(data.files[N2]).toMatchObject({ count: 1500 });
        expect(data.files[C1]).toBeUndefined();
        expect(data.files[C2]).toBeUndefined();
        expect(data.projects[PROJECT]).toEqual({ [HISTORY_DAY]: 3500 });
    });

    it('正文改成非正文名：快照移除，但历史日产出保留', async () => {
        const nonBody = VOL1 + '/第1章_大纲摘要.md';
        const harness = makeHarness([{ path: OLD_PATH, count: 3000 }]);
        await harness.service.load();

        await harness.service.handleFileRename(OLD_PATH, { path: nonBody, stat: { mtime: MTIME } });

        const data = harness.service.getData();
        expect(data.files[OLD_PATH]).toBeUndefined();
        expect(data.files[nonBody]).toBeUndefined();
        expect(harness.service.getReport().global.total).toBe(3000);
    });

    it('未知旧路径的改名不提前记账（首次发现仍交给 scan）', async () => {
        const harness = makeHarness([], { [NEW_PATH]: '字'.repeat(120) });
        await harness.service.load();

        await harness.service.handleFileRename('长篇小说/书A/不存在.md', { path: NEW_PATH, stat: { mtime: MTIME } });

        expect(harness.service.getData().files[NEW_PATH]).toBeUndefined();
        expect(harness.service.getReport().global.total).toBe(0);
    });
});

describe('AR16 事件接线（防修成死方法）', () => {
    it('main.ts 的 vault rename 监听把正文改名转给字数台账，卷目录改名走前缀迁移', () => {
        const main = readSource('main.ts');
        const listenerStart = main.indexOf("this.app.vault.on('rename'");
        expect(listenerStart).toBeGreaterThan(-1);
        const listener = main.slice(listenerStart, listenerStart + 1600);
        expect(listener).toContain('file instanceof TFile');
        expect(listener).toContain('handleFileRename(oldPath');
        expect(listener).toContain('migrateFilePathPrefix(oldPath');
        expect(listener).toContain('migrateProjectPath(oldPath');
    });

    it('服务层的改名迁移只动快照键、不调用 recordFileWords 造 delta', () => {
        const source = readSource('services/writing-stats-service.ts');
        const renameStart = source.indexOf('async handleFileRename(');
        const prefixStart = source.indexOf('async migrateFilePathPrefix(');
        expect(renameStart).toBeGreaterThan(-1);
        expect(prefixStart).toBeGreaterThan(-1);
        const renameBody = source.slice(renameStart, renameStart + 1400);
        const prefixBody = source.slice(prefixStart, prefixStart + 1400);
        expect(renameBody).not.toContain('recordFileWords(');
        expect(prefixBody).not.toContain('recordFileWords(');
        expect(renameBody).toContain('schedulePersist()');
        expect(prefixBody).toContain('persistNow()');
    });
});
