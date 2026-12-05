/**
 * 项目速览（右侧栏）进度口径 — AR37 回归
 *
 * 背景：renderProjectOverview 旧实现固定调 scanProjectChapters（只扫长篇
 * 03-大纲与章节/），短篇/剧本的单元在 短篇创作/03-正文、剧本创作/03-剧本，
 * entries 恒空、getProjectMeta.totalChapters 也为 0 → 已写多节/多集的短篇/剧本
 * 项目在「项目速览」里恒显示「进度：0/0（0%）」，与项目选择页（走 listModeUnits）
 * 的数字互相打架。
 *
 * 这里从视图入口驱动：mode 分流、已写单元数、单位标签（节/集/章）都必须对。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { App, TFile } from 'obsidian';
import { FakeEl, stubDocument } from './support/fake-dom';
import { setLocale } from '@/i18n';
import { ProjectSidePanelView } from '@/ui/project-side-panel-view';

function pluginStub() {
    return {
        settings: {},
        openFullWriterHome: () => undefined,
        openFullWriterView: () => undefined,
        getActiveProject: () => null,
    };
}

function mount(app: App): { view: ProjectSidePanelView; root: FakeEl } {
    const view = new ProjectSidePanelView({} as never, pluginStub() as never);
    (view as unknown as { app: App }).app = app;
    const root = new FakeEl('div');
    // render() 使用 contentEl 作为根容器（不是 containerEl）
    (view as unknown as { contentEl: HTMLElement }).contentEl = root as unknown as HTMLElement;
    return { view, root };
}

/** 项目元信息：创作模式 + 目标——readProjectMeta 读 .project，走真实解析 */
const SHORT_META = ['## 创作模式', '短篇小说', '', '## 目标字数', '8000', '', '## 目标节数', '2', ''].join('\n');
const SCRIPT_META = ['## 创作模式', '短剧剧本', '', '## 目标字数', '12000', '', '## 目标集数', '2', ''].join('\n');
const LONG_META = ['## 创作模式', '长篇小说', ''].join('\n');

function seed(app: App, path: string, content: string): TFile {
    return (app.vault as unknown as { _seedFile: (p: string, c: string) => TFile })._seedFile(path, content);
}

function activate(app: App, file: TFile): void {
    (app.workspace as unknown as { getActiveFile: () => TFile | null }).getActiveFile = () => file;
    (app.metadataCache as unknown as { getFileCache: (f: TFile) => unknown }).getFileCache = (target: TFile) =>
        target.path === file.path ? { frontmatter: {} } : null;
}

async function renderOverview(app: App, project: string): Promise<string> {
    // 项目速览只在「当前文件属于项目」时渲染概览：用项目内文件作为活动文件。
    const marker = seed(app, `${project}/阅读记录.md`, 'x');
    activate(app, marker);
    const { view, root } = mount(app);
    await (view as unknown as { render(): Promise<void> }).render();
    return root.allText();
}

beforeEach(() => {
    stubDocument();
    setLocale('zh-CN');
});

afterEach(() => {
    setLocale('zh-CN');
});

describe('项目速览 — 短篇/剧本进度（AR37）', () => {
    it('短篇项目按「节」显示实际已写进度（旧实现恒 0/0）', async () => {
        const app = new App();
        const project = '短篇小说/测试短篇';
        seed(app, `${project}/.project`, SHORT_META);
        // 正文体量 > SKELETON_BYTE_THRESHOLD（1500）且无 status：按体量判已写
        seed(app, `${project}/短篇创作/03-正文/第01节.md`, '正'.repeat(2000));
        seed(app, `${project}/短篇创作/03-正文/第02节.md`, '正'.repeat(2000));

        const text = await renderOverview(app, project);

        expect(text).toContain('2/2 节');
        expect(text).toContain('100%');
        expect(text).not.toContain('0/0');
    });

    it('剧本项目按「集」显示实际进度，未写单元计入分母', async () => {
        const app = new App();
        const project = '剧本/测试剧本';
        seed(app, `${project}/.project`, SCRIPT_META);
        seed(app, `${project}/剧本创作/03-剧本/第01集.md`, '正'.repeat(2000));
        seed(app, `${project}/剧本创作/03-剧本/第02集.md`, '骨架');

        const text = await renderOverview(app, project);

        expect(text).toContain('1/2 集');
        expect(text).toContain('50%');
    });

    it('长篇项目行为不变：仍按「章」显示', async () => {
        const app = new App();
        const project = '长篇小说/测试长篇';
        seed(app, `${project}/.project`, LONG_META);
        seed(app, `${project}/03-大纲与章节/正文/第1卷/第1章_正文.md`, '正'.repeat(2000));

        const text = await renderOverview(app, project);

        expect(text).toContain('1/1 章');
        expect(text).toContain('100%');
    });
});
