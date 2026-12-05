/**
 * resolveProjectChapters — 按创作模式枚举章节/单元（AR25 回归）
 *
 * 背景：文面体检弹窗旧实现固定调 getChaptersForProject（只扫长篇
 * 03-大纲与章节/{正文,步骤结果}），短篇/剧本项目的单元在
 * 短篇创作/03-正文、剧本创作/03-剧本，entries 恒空 → 弹窗恒显示
 * 「✅ 未发现问题」；而 Agent 端口早已按 .project 模式分流。
 * 这里钉住「UI 与 Agent 共用同一枚举口径」：长篇走章节扫描，短篇/剧本走单元列表。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { App } from 'obsidian';

const readProjectMeta = vi.fn<() => Promise<string | null>>();

vi.mock('../../../shared/paths', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../shared/paths')>();
    return { ...actual, readProjectMeta: () => readProjectMeta() };
});

vi.mock('../../../utils/helpers', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../utils/helpers')>();
    return { ...actual, readMergedVolumeOutline: async () => '' };
});

import { getChaptersForProject, resolveProjectChapters } from '../../../ui/project-utils';
import { ManuscriptPrecheckModal } from '../../../ui/manuscript-precheck-modal';
import { stubDocument } from './support/fake-dom';
import type { PrecheckReport } from '../../../shared/manuscript-precheck';

const LONG_META = ['## 创作模式', '长篇小说', ''].join('\n');
const SHORT_META = ['## 创作模式', '短篇小说', ''].join('\n');
const SCRIPT_META = ['## 创作模式', '短剧剧本', ''].join('\n');

type CacheEntry = { frontmatter: Record<string, unknown> };

function makeApp(): App {
    return new App();
}

function seed(app: App, path: string): void {
    (app.vault as any)._seedFile(path, '# 正文\n\n内容');
}

function withCaches(app: App, caches: Record<string, CacheEntry>): void {
    (app.metadataCache as any).getFileCache = (file: { path: string }) => caches[file.path] ?? null;
}

afterEach(() => {
    readProjectMeta.mockReset();
});

describe('resolveProjectChapters — 短篇/剧本单元', () => {
    it('短篇项目扫到「节」单元（旧实现 getChaptersForProject 为空）', async () => {
        readProjectMeta.mockResolvedValue(SHORT_META);
        const app = makeApp();
        const project = '短篇书';
        const dir = `${project}/短篇创作/03-正文`;
        seed(app, `${dir}/第02节 相遇.md`);
        seed(app, `${dir}/第01节.md`);
        withCaches(app, {
            [`${dir}/第01节.md`]: { frontmatter: { '标题': '开端', status: 'written', word_count: 2400 } },
            [`${dir}/第02节 相遇.md`]: { frontmatter: { '标题': '相遇', status: 'draft' } },
        });

        // 旧弹窗的数据源：长篇章节扫描对短篇项目恒为空 —— 假绿的根因。
        expect(getChaptersForProject(app, project)).toEqual([]);

        const entries = await resolveProjectChapters(app, project);

        expect(entries.map(entry => entry.chapter)).toEqual(['第1节', '第2节']);
        expect(entries[0]).toMatchObject({
            chapter: '第1节',
            volume: '',
            title: '开端',
            status: 'written',
            hasBody: true,
            written: true,
            size: 8,
        });
        expect(entries[0].file?.path).toBe(`${dir}/第01节.md`);
        expect(entries[1]).toMatchObject({ chapter: '第2节', title: '相遇', status: 'draft', written: false });
        expect(entries[1].file?.path).toBe(`${dir}/第02节 相遇.md`);
    });

    it('剧本项目扫到「集」单元', async () => {
        readProjectMeta.mockResolvedValue(SCRIPT_META);
        const app = makeApp();
        const project = '剧本';
        const dir = `${project}/剧本创作/03-剧本`;
        seed(app, `${dir}/第01集.md`);
        seed(app, `${dir}/第03集 高潮.md`);
        withCaches(app, {
            [`${dir}/第01集.md`]: { frontmatter: { '标题': '开局', status: 'written' } },
            [`${dir}/第03集 高潮.md`]: { frontmatter: { '标题': '高潮', status: 'planned' } },
        });

        const entries = await resolveProjectChapters(app, project);

        expect(entries.map(entry => entry.chapter)).toEqual(['第1集', '第3集']);
        expect(entries.map(entry => entry.title)).toEqual(['开局', '高潮']);
    });

    it('旧版短篇项目回退到长篇目录结构，仍按「节」展示', async () => {
        readProjectMeta.mockResolvedValue(SHORT_META);
        const app = makeApp();
        const project = '旧短篇';
        seed(app, `${project}/03-大纲与章节/正文/第1卷/第1章_正文.md`);
        seed(app, `${project}/03-大纲与章节/正文/第1卷/第2章_正文.md`);

        const entries = await resolveProjectChapters(app, project);

        expect(entries.map(entry => entry.chapter)).toEqual(['第1节', '第2节']);
        expect(entries.every(entry => entry.volume === '')).toBe(true);
    });
});

describe('resolveProjectChapters — 文件快照复用（AR37）', () => {
    it('传入 files 快照时不再全库扫描，短篇单元仍按「节」返回', async () => {
        readProjectMeta.mockResolvedValue(SHORT_META);
        const app = makeApp();
        const project = '短篇书';
        const dir = `${project}/短篇创作/03-正文`;
        const f2 = (app.vault as any)._seedFile(`${dir}/第02节.md`, '# 正文\n');
        const f1 = (app.vault as any)._seedFile(`${dir}/第01节.md`, '# 正文\n');
        withCaches(app, {
            [`${dir}/第01节.md`]: { frontmatter: { '标题': '开端', status: 'written' } },
            [`${dir}/第02节.md`]: { frontmatter: { '标题': '相遇', status: 'draft' } },
        });
        // 传入快照后不应再走 vault.getFiles()（侧栏已有一份快照，避免每次自动保存全库扫描）
        (app.vault as any).getFiles = () => { throw new Error('should not scan vault'); };

        const entries = await resolveProjectChapters(app, project, [f2, f1]);

        expect(entries.map(entry => entry.chapter)).toEqual(['第1节', '第2节']);
        expect(entries.map(entry => entry.title)).toEqual(['开端', '相遇']);
    });
});

describe('resolveProjectChapters — 长篇与回退', () => {
    it('长篇项目按章号排序返回章节（含卷号）', async () => {
        readProjectMeta.mockResolvedValue(LONG_META);
        const app = makeApp();
        const project = '长篇小说';
        seed(app, `${project}/03-大纲与章节/正文/第1卷/第2章_承转_正文.md`);
        seed(app, `${project}/03-大纲与章节/正文/第1卷/第1章_开端_正文.md`);

        const entries = await resolveProjectChapters(app, project);

        expect(entries.map(entry => entry.chapter)).toEqual(['第1章', '第2章']);
        expect(entries[0].volume).toBe('第1卷');
        expect(entries[0].file?.path).toContain('第1章_开端_正文.md');
    });

    it('没有 .project 时回退长篇口径', async () => {
        readProjectMeta.mockResolvedValue(null);
        const app = makeApp();
        seed(app, '无元数据/03-大纲与章节/正文/第1卷/第1章_正文.md');

        const entries = await resolveProjectChapters(app, '无元数据');

        expect(entries.map(entry => entry.chapter)).toEqual(['第1章']);
    });

    it('空项目返回空数组（不抛错）', async () => {
        readProjectMeta.mockResolvedValue(SHORT_META);
        const app = makeApp();

        await expect(resolveProjectChapters(app, '空项目')).resolves.toEqual([]);
    });
});

describe('文面体检弹窗 — 短篇项目接线', () => {
    afterEach(() => {
        delete (globalThis as { document?: unknown }).document;
    });

    it('弹窗扫描短篇单元并报告问题（旧实现恒「未发现问题」）', async () => {
        readProjectMeta.mockResolvedValue(SHORT_META);
        stubDocument();
        const app = makeApp();
        const project = '短篇书';
        // 相邻重复词「他他他他」触发 repeat 规则，确保报告非空
        (app.vault as any)._seedFile(project + '/短篇创作/03-正文/第01节.md', '# 正文\n\n他他他他！\n');

        const modal = new ManuscriptPrecheckModal(app, project);
        (modal as unknown as { app: App }).app = app; // mock Modal 构造器不接收 app，接线测试显式注入
        (modal as unknown as { onOpen: () => void }).onOpen();
        await new Promise(resolve => setTimeout(resolve, 30));

        const report = (modal as unknown as { report: PrecheckReport | null }).report;
        expect(report).not.toBeNull();
        expect(report!.total).toBeGreaterThan(0);
        expect(report!.chapters[0].name).toBe('第1节');
        const summary = (modal as unknown as { summaryEl: { textContent: string } }).summaryEl.textContent;
        expect(summary).toContain('文面体检');
        expect(summary).not.toContain('未发现问题');
    });
});
