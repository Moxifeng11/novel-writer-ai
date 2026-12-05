/**
 * ar72-cowrite-status-conflict.test.ts — 协同写作状态栏不得同时显示两种状态（AR72 缺陷 94）
 *
 * 真实事故：打开协同写作后顶栏同时出现「未绑定章节」和「📍 长篇小说/… · 第1卷 · 第1章」。
 * 根因是初始文本节点直接塞进 statusBar，而 renderStatusBar 只更新 firstElementChild。
 */
import { describe, expect, it, vi } from 'vitest';
import { FakeEl } from './support/fake-dom';

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

import { renderStatusBar } from '@/ui/co-writing/dashboard-status';

function makeHost(initialText?: string) {
    const statusBar = new FakeEl('div');
    if (initialText) statusBar.textContent = initialText;
    return {
        statusBar,
        editorText: '正文内容',
        project: '长篇小说/示例',
        volume: '第1卷',
        chapterName: '第1章',
        chapterNum: 1,
        wordGoal: 3000,
        wordCountDisplay: null,
        wordGoalDisplay: null,
    } as never;
}

describe('协同写作状态栏', () => {
    it('首次刷新会清掉旧的裸文本节点，只保留真实状态', () => {
        const host = makeHost('未绑定章节');
        renderStatusBar(host);

        const bar = (host as unknown as { statusBar: FakeEl }).statusBar;
        const text = bar.allText();
        expect(text).not.toContain('未绑定章节');
        expect(bar.children.length).toBe(1);
    });

    it('后续刷新原地更新，不重复追加', () => {
        const host = makeHost('');
        renderStatusBar(host);
        renderStatusBar(host);

        const bar = (host as unknown as { statusBar: FakeEl }).statusBar;
        expect(bar.children.length).toBe(1);
    });
});
