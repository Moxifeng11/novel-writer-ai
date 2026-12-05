/**
 * AR40：情节画布跨卷拖拽回写回归。
 *
 * 旧实现跨卷拖拽只把「新章号」写回原卷文件的原行，从不把章节表格行移动到目标卷文件：
 * 保存后目标卷里根本没有这章，源卷文件却出现不连续章号（如第二卷出现第 1 章），
 * 但界面仍提示「已重排并保存」。
 *
 * 这里用真实 mock App/Vault 跑 loadOutline → 拖拽（直接改内存）→ saveAll → 读文件校验。
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../main', () => ({
    default: class NovelWriterPlugin {},
}));

import { App } from 'obsidian';
import { PlotCanvasModal } from '../../../ui/plot-canvas-modal';
import type { VolumeNode } from '../../../ui/plot-canvas-parser';

interface AnyModal {
    app: App;
    project: string;
    sources: Array<{ path: string; lines: string[] }>;
    volumes: VolumeNode[];
    loadOutline: () => Promise<void>;
    saveAll: () => Promise<void>;
}

interface TestVault {
    _seedFile(path: string, content: string): unknown;
    readByPath(path: string): Promise<string>;
}

const PROJECT = '长篇小说/测试书';
const DIR = `${PROJECT}/03-大纲与章节/分卷大纲`;
const PATH_V1 = `${DIR}/第1卷_分卷大纲.md`;
const PATH_V2 = `${DIR}/第2卷_分卷大纲.md`;

function volumeFile(vol: number, rows: string[]): string {
    return [
        '---',
        'tags: [大纲]',
        '---',
        '',
        '# 全书规划 & 分卷大纲',
        '',
        '## 分卷大纲',
        '',
        `### 第${vol}卷`,
        `- **卷名**：第${vol}卷名`,
        '',
        '| 章号 | 核心冲突 |',
        '|------|---------|',
        ...rows,
        '',
    ].join('\n');
}

function makeModal(app: App): AnyModal {
    const modal = Object.create(PlotCanvasModal.prototype) as AnyModal;
    modal.app = app;
    modal.project = PROJECT;
    modal.sources = [];
    modal.volumes = [];
    return modal;
}

async function read(app: App, path: string): Promise<string> {
    return (app.vault as unknown as TestVault).readByPath(path);
}

describe('情节画布 — 跨卷拖拽回写（AR40）', () => {
    it('跨卷拖拽后章节行写入目标卷文件，全局章号连续', async () => {
        const app = new App();
        const vault = app.vault as unknown as TestVault;
        vault._seedFile(PATH_V1, volumeFile(1, ['| 1 | A |']));
        vault._seedFile(PATH_V2, volumeFile(2, ['| 2 | B |']));

        const modal = makeModal(app);
        await modal.loadOutline();
        expect(modal.volumes.length).toBe(2);

        // 模拟 drop：把第2卷的 B 拖到第1卷最前面
        const [moved] = modal.volumes[1].chapters.splice(0, 1);
        modal.volumes[0].chapters.splice(0, 0, moved);

        await modal.saveAll();

        const v1 = await read(app, PATH_V1);
        const v2 = await read(app, PATH_V2);
        // 章节行必须落到目标卷文件，且按新顺序重编号
        expect(v1).toContain('| 1 | B |');
        expect(v1).toContain('| 2 | A |');
        // 源卷文件不再保留旧行；不允许出现「第二卷里是第1章」的错乱
        expect(v2).not.toContain('| 1 | B |');
        expect(v2).not.toContain('| 2 | B |');
        expect(v2).not.toMatch(/\|\s*\d+\s*\|/);

        // 保存后重新解析：顺序与章号与界面一致
        expect(modal.volumes[0].chapters.map(c => c.conflict)).toEqual(['B', 'A']);
        expect(modal.volumes[0].chapters.map(c => c.chapNum)).toEqual([1, 2]);
        expect(modal.volumes[1].chapters).toEqual([]);
    });

    it('同卷内重排仍按新顺序写回章号', async () => {
        const app = new App();
        const vault = app.vault as unknown as TestVault;
        vault._seedFile(PATH_V1, volumeFile(1, ['| 1 | A |', '| 2 | B |']));

        const modal = makeModal(app);
        await modal.loadOutline();

        const chapters = modal.volumes[0].chapters;
        const [first] = chapters.splice(0, 1);
        chapters.push(first); // A 移到末尾 → B, A

        await modal.saveAll();

        const v1 = await read(app, PATH_V1);
        expect(v1).toContain('| 1 | B |');
        expect(v1).toContain('| 2 | A |');
        expect(modal.volumes[0].chapters.map(c => c.conflict)).toEqual(['B', 'A']);
    });

    it('无变更保存不改动章节行（不重写格式）', async () => {
        const app = new App();
        const vault = app.vault as unknown as TestVault;
        const original = volumeFile(1, ['| 1 | A |', '| 2 | B |']);
        vault._seedFile(PATH_V1, original);

        const modal = makeModal(app);
        await modal.loadOutline();
        await modal.saveAll();

        expect(await read(app, PATH_V1)).toBe(original);
    });

    it('多列表格行在重排后保留其余列', async () => {
        const app = new App();
        const vault = app.vault as unknown as TestVault;
        vault._seedFile(PATH_V1, volumeFile(1, ['| 1 | 标题A | 冲突A |', '| 2 | 标题B | 冲突B |']));

        const modal = makeModal(app);
        await modal.loadOutline();

        const chapters = modal.volumes[0].chapters;
        const [first] = chapters.splice(0, 1);
        chapters.push(first);

        await modal.saveAll();

        const v1 = await read(app, PATH_V1);
        expect(v1).toContain('| 1 | 标题B | 冲突B |');
        expect(v1).toContain('| 2 | 标题A | 冲突A |');
    });
});
