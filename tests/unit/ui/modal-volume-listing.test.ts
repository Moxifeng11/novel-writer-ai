/**
 * modal-volume-listing.test.ts — 四个弹窗的卷列表必须能吃「含正则元字符的项目名」
 *
 * 真实缺陷：ui/continue-chapters-modal.ts、ui/rebuild-chapters-modal.ts、
 * ui/diagnose-writer-modal.ts、ui/cross-volume-state-modal.ts 曾把 project 原样拼进
 * new RegExp(project + '/...')，项目名带 ( [ + 等字符（Agent 改名 / AI 自动改名 /
 * 历史文件夹都可能产生）时卷列表静默为空，对应功能整体不可用。
 * 这里从弹窗真实方法 + mock vault 文件树走完整使用路径，旧实现会返回空列表。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeEl, stubDocument } from './support/fake-dom';

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

import { App } from 'obsidian';
import { ContinueChaptersModal } from '@/ui/continue-chapters-modal';
import { RebuildChaptersModal } from '@/ui/rebuild-chapters-modal';
import { DiagnoseWriterModal } from '@/ui/diagnose-writer-modal';
import { CrossVolumeStateModal } from '@/ui/cross-volume-state-modal';

const PROJECT = '长篇小说/书(修订)';
const BODY = PROJECT + '/03-大纲与章节/正文';
const STEP = PROJECT + '/03-大纲与章节/步骤结果';

interface SeedableVault {
    _seedFile(path: string, content: string): unknown;
}

function makeApp(withVolumes = true): App {
    const app = new App();
    if (!withVolumes) return app;
    const vault = app.vault as unknown as SeedableVault;
    vault._seedFile(BODY + '/第1卷/第1章_正文.md', '# 第1章');
    vault._seedFile(BODY + '/第10卷/第10章_正文.md', '# 第10章');
    vault._seedFile(STEP + '/第2卷/第2章/信息规划.md', '规划');
    return app;
}

function makePlugin(): never {
    return {
        ctxManager: { detectProjects: vi.fn(async () => [PROJECT]) },
        aiEngine: {},
        getActiveProject: () => null,
        safeOpenFile: vi.fn(),
    } as never;
}

// Modal 测试替身的构造函数不保存传入的 app（自建空 App）；这里显式接回带文件的 vault
function withApp<T>(modal: T, app: App): T {
    (modal as unknown as { app: App }).app = app;
    return modal;
}

function optionTexts(select: HTMLSelectElement): string[] {
    const fake = select as unknown as FakeEl;
    return fake.children.filter(child => child.tagName === 'option').map(child => child.textContent);
}

describe('卷列表对含正则元字符的项目名可用', () => {
    beforeEach(() => {
        stubDocument();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('ContinueChaptersModal.getVolumes 能列出正文与步骤结果下的卷', () => {
        const modal = withApp(new ContinueChaptersModal(makeApp(), makePlugin(), {}), makeApp());
        const getVolumes = (modal as unknown as { getVolumes(project: string): string[] }).getVolumes.bind(modal);
        expect(getVolumes(PROJECT)).toEqual(['第1卷', '第2卷', '第10卷']);
    });

    it('RebuildChaptersModal 卷下拉有真实卷目录而不是「未找到卷目录」', async () => {
        const modal = withApp(new RebuildChaptersModal(makeApp(), makePlugin()), makeApp());
        const select = new FakeEl('select') as unknown as HTMLSelectElement;
        const populate = (modal as unknown as { populateVolumes(project: string, el: HTMLSelectElement): Promise<void> }).populateVolumes.bind(modal);
        await populate(PROJECT, select);
        expect(optionTexts(select)).toEqual(['第1卷', '第2卷', '第10卷']);
    });

    it('DiagnoseWriterModal 卷下拉有真实卷目录', async () => {
        const modal = withApp(new DiagnoseWriterModal(makeApp(), makePlugin()), makeApp());
        const select = new FakeEl('select') as unknown as HTMLSelectElement;
        const populate = (modal as unknown as { populateVolumes(project: string, el: HTMLSelectElement): Promise<void> }).populateVolumes.bind(modal);
        await populate(PROJECT, select);
        expect(optionTexts(select)).toEqual(['第1卷', '第2卷', '第10卷']);
    });

    it('CrossVolumeStateModal 卷下拉按卷号数字排序（第10卷在最后）', async () => {
        const modal = withApp(new CrossVolumeStateModal(makeApp(), makePlugin()), makeApp());
        const select = new FakeEl('select') as unknown as HTMLSelectElement;
        const populate = (modal as unknown as { populateVolumes(project: string, el: HTMLSelectElement): Promise<void> }).populateVolumes.bind(modal);
        await populate(PROJECT, select);
        expect(optionTexts(select)).toEqual(['📖 第1卷', '📖 第2卷', '📖 第10卷']);
    });

    it('没有卷目录时保留原有空态文案', async () => {
        const rebuild = withApp(new RebuildChaptersModal(makeApp(false), makePlugin()), makeApp(false));
        const rebuildSelect = new FakeEl('select') as unknown as HTMLSelectElement;
        await (rebuild as unknown as { populateVolumes(project: string, el: HTMLSelectElement): Promise<void> }).populateVolumes(PROJECT, rebuildSelect);
        expect(optionTexts(rebuildSelect)).toEqual(['未找到卷目录']);

        const cross = withApp(new CrossVolumeStateModal(makeApp(false), makePlugin()), makeApp(false));
        const crossSelect = new FakeEl('select') as unknown as HTMLSelectElement;
        await (cross as unknown as { populateVolumes(project: string, el: HTMLSelectElement): Promise<void> }).populateVolumes(PROJECT, crossSelect);
        expect(optionTexts(crossSelect)).toEqual(['❌ 未找到卷目录']);
    });

    it('其它项目下同号卷目录不会混入（项目边界）', () => {
        const app = makeApp();
        const vault = app.vault as unknown as SeedableVault;
        vault._seedFile('长篇小说/书(修订)续/03-大纲与章节/正文/第9卷/第1章_正文.md', '# 第1章');
        const modal = withApp(new ContinueChaptersModal(app, makePlugin(), {}), app);
        const getVolumes = (modal as unknown as { getVolumes(project: string): string[] }).getVolumes.bind(modal);
        expect(getVolumes(PROJECT)).toEqual(['第1卷', '第2卷', '第10卷']);
    });
});
