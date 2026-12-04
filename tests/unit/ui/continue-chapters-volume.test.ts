/**
 * 对抗审查（AR4）：续写规划「自动创建章节 / 自动生成续写」的卷归属。
 *
 * 缺陷：parseOutlineChapters 已把分卷大纲的 `### 第N卷` 归属写进 ChapterInfo.volume，
 * 但 autoCreateChapters / autoGenerateContents 都改调 findVolumeForChapter——
 * 后者只能凭「该卷下已有本章正文」反推卷，新建章节在任何卷都没有正文，
 * 于是所有新章节都落进最后一个已存在卷（通常是第1卷），第2卷及以后永远建不出来。
 *
 * 修复：新增 resolveChapterVolume，优先级 = 已有正文的卷（保持历史位置）→ 大纲卷归属 → 旧版粗判。
 * 本测试跑真实的 autoCreateChapters，用两卷分卷大纲 + 第1章已存在正文复现旧实现的落卷错误。
 */

import { describe, expect, it, vi } from 'vitest';
import { App, TFile } from 'obsidian';
import fs from 'node:fs';
import path from 'node:path';

vi.mock('../../../main', () => ({
    default: class NovelWriterPlugin {},
}));

import { ContinueChaptersModal } from '../../../ui/continue-chapters-modal';
import { pjBodyFile, pjStepDir, pjVolumeOutlineDir } from '../../../shared/paths';
import { getChapterFileName, CHAPTER_FILE_TYPES } from '../../../engine/chapter-utils';

const ROOT = path.resolve(__dirname, '../../..');
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const PROJECT = '长篇小说/卷归属测试书';

interface FakeVault {
    _seedFile(path: string, content: string): TFile;
}

function seed(app: App, path: string, content: string): void {
    (app.vault as unknown as FakeVault)._seedFile(path, content);
}

function exists(app: App, path: string): boolean {
    return app.vault.getAbstractFileByPath(path) !== null;
}

const TEMPLATE_SERVICE = {
    getBodyTemplate: async (vars: { chapterName: string }) => `# ${vars.chapterName} 正文模板`,
    getOutlineTemplate: async () => '## 大纲摘要',
    getInfoPlanTemplate: async () => '## 信息规划',
};

function makeModal(app: App): ContinueChaptersModal {
    const modal = Object.create(ContinueChaptersModal.prototype) as ContinueChaptersModal;
    (modal as unknown as { app: App }).app = app;
    (modal as unknown as { plugin: unknown }).plugin = {
        engineRegistry: { get: () => TEMPLATE_SERVICE },
        settings: {},
    };
    (modal as unknown as { running: boolean }).running = false;
    (modal as unknown as { defaults: unknown }).defaults = {};
    return modal;
}

/** 分卷大纲：第1卷含第1-2章，第2卷含第3-4章 */
function seedTwoVolumeOutlines(app: App): void {
    seed(app, `${pjVolumeOutlineDir(PROJECT)}/第1卷_分卷大纲.md`, [
        '### 第1卷',
        '',
        '| 章号 | 核心冲突 |',
        '| --- | --- |',
        '| 1 | 开局冲突 |',
        '| 2 | 卷内冲突 |',
    ].join('\n'));
    seed(app, `${pjVolumeOutlineDir(PROJECT)}/第2卷_分卷大纲.md`, [
        '### 第2卷',
        '',
        '| 章号 | 核心冲突 |',
        '| --- | --- |',
        '| 3 | 第二卷冲突 |',
        '| 4 | 收束冲突 |',
    ].join('\n'));
    // 第1章正文已存在 → 续写起点从第2章开始
    seed(app, pjBodyFile(PROJECT, 1, 1), '# 第1章\n\n已经写好的正文。');
}

describe('ContinueChaptersModal 自动建章的卷归属', () => {
    it('第2卷的大纲章节落进第2卷，而不是最后一个已存在卷', async () => {
        const app = new App();
        seedTwoVolumeOutlines(app);
        const modal = makeModal(app);

        await (modal as unknown as { autoCreateChapters(p: string): Promise<void> }).autoCreateChapters(PROJECT);

        // 第1卷章节仍落第1卷
        expect(exists(app, pjBodyFile(PROJECT, 1, 2))).toBe(true);
        // 第2卷章节必须落第2卷
        expect(exists(app, pjBodyFile(PROJECT, 2, 3))).toBe(true);
        expect(exists(app, pjBodyFile(PROJECT, 2, 4))).toBe(true);
        // 旧实现会把第3/4章建到第1卷
        expect(exists(app, pjBodyFile(PROJECT, 1, 3))).toBe(false);
        expect(exists(app, pjBodyFile(PROJECT, 1, 4))).toBe(false);

        // 步骤结果目录跟着卷走（大纲/信息规划与正文同卷）
        expect(exists(app, `${pjStepDir(PROJECT, 2, 3)}/${getChapterFileName('第3章', CHAPTER_FILE_TYPES.outline)}`)).toBe(true);
        expect(exists(app, `${pjStepDir(PROJECT, 2, 4)}/${getChapterFileName('第4章', CHAPTER_FILE_TYPES.infoPlan)}`)).toBe(true);
    });

    it('resolveChapterVolume 优先级：已有正文的卷 > 大纲卷归属 > 旧版兜底', () => {
        const app = new App();
        seedTwoVolumeOutlines(app);
        // 第3章正文历史位置在第2卷（大纲写的是第2卷）
        seed(app, pjBodyFile(PROJECT, 2, 3), '# 第3章\n\n历史正文。');
        const modal = makeModal(app) as unknown as {
            resolveChapterVolume(project: string, chapter: { num: number; conflict: string; volume: string }): string;
        };

        // 1) 已有正文优先：即便大纲改成第1卷，也保持第2卷历史位置，避免复制出第二份正文
        expect(modal.resolveChapterVolume(PROJECT, { num: 3, conflict: '', volume: '第1卷' })).toBe('第2卷');
        // 2) 新章节按大纲卷归属，而不是最后一个已存在卷
        expect(modal.resolveChapterVolume(PROJECT, { num: 4, conflict: '', volume: '第2卷' })).toBe('第2卷');
        expect(modal.resolveChapterVolume(PROJECT, { num: 2, conflict: '', volume: '第1卷' })).toBe('第1卷');
    });

    it('三个续写入口都走 resolveChapterVolume（防止修复只落在单个入口）', () => {
        const src = read('ui/continue-chapters-modal.ts');
        const createStart = src.indexOf('private async autoCreateChapters');
        const generateStart = src.indexOf('private async autoGenerateContents');
        const detectStart = src.indexOf('private async detectContinuePoint');
        const createCall = src.indexOf('this.resolveChapterVolume(project, chapter)', createStart);
        const generateCall = src.indexOf('this.resolveChapterVolume(project, chapter)', generateStart);
        expect(createCall).toBeGreaterThan(createStart);
        expect(generateCall).toBeGreaterThan(generateStart);
        // 检测续写起点展示的卷也要一致，否则「检测说第1卷、建章建到第2卷」
        const detectCall = src.indexOf('this.resolveChapterVolume(project, nextChapterInfo)', detectStart);
        expect(detectCall).toBeGreaterThan(detectStart);
        // 旧调用点只剩 resolveChapterVolume 内部的兜底一处
        const looseCall = 'this.findVolumeForChapter(project, chapter.num)';
        expect(src.split(looseCall).length - 1).toBe(1);
    });

    it('旧版单文件大纲没有卷头时回退到 findVolumeForChapter 的粗判', async () => {
        const app = new App();
        // 旧格式：分卷大纲/第0卷_分卷大纲.md 里只有章节表、无 ### 第N卷 标题
        seed(app, `${pjVolumeOutlineDir(PROJECT)}/第0卷_分卷大纲.md`, [
            '| 章号 | 核心冲突 |',
            '| --- | --- |',
            '| 1 | 开局冲突 |',
            '| 2 | 后续冲突 |',
        ].join('\n'));
        seed(app, pjBodyFile(PROJECT, 1, 1), '# 第1章\n\n已经写好的正文。');
        const modal = makeModal(app);

        await (modal as unknown as { autoCreateChapters(p: string): Promise<void> }).autoCreateChapters(PROJECT);

        expect(exists(app, pjBodyFile(PROJECT, 1, 2))).toBe(true);
    });
});
