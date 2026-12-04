import { describe, expect, it, vi } from 'vitest';

vi.mock('../../main', () => ({ default: class NovelWriterPlugin {} }));

import { TFile } from 'obsidian';
import { AnalysisReportEngine } from '../../../engine/analysis-report-engine';
import { pjForeshadowDB } from '../../../shared/paths';

const PROJECT = '长篇小说/测试书';
const FORESHADOW_DB = pjForeshadowDB(PROJECT);

/**
 * 构造只含「伏笔库」一个文件的 vault：executeFullAnalysis 的 AI 路径会依次读取
 * 伏笔库、实体目录、时间线板；这里只提供伏笔库，其余目录查不到文件即视为空。
 */
function buildApp(foreshadowContent: string) {
    const file = new TFile();
    file.path = FORESHADOW_DB;
    file.name = '伏笔库.md';
    file.basename = '伏笔库';
    const files = [file];
    const app = {
        vault: {
            getFiles: () => files,
            getMarkdownFiles: () => files,
            getAbstractFileByPath: (path: string) => (path === FORESHADOW_DB ? file : null),
            read: async () => foreshadowContent,
            configDir: '.obsidian',
            adapter: { exists: async () => false },
            getFolders: () => [],
        },
        metadataCache: { getFileCache: () => null },
    };
    return app;
}

function makeEngine(foreshadowContent: string) {
    const callAI = vi.fn(async () => ({ content: '[]' }));
    const aiEngine = { callAI, getPlugin: () => ({ settings: {} }) };
    const engine = new AnalysisReportEngine(
        buildApp(foreshadowContent) as never,
        aiEngine as never,
        {} as never,
    );
    return { engine, callAI };
}

/** 伏笔库表格：至少一行「未揭示」伏笔，名称由调用方给出 */
function foreshadowTable(name: string): string {
    return [
        '# 伏笔库',
        '',
        '## 未回收伏笔',
        '',
        '| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |',
        '|---|---|---|---|---|---|---|---|',
        `| 1 | ${name} | 低 | 第1章 | 第5章 | 甲 | 主线 | 未揭示 |`,
        '',
    ].join('\n');
}

describe('AnalysisReportEngine — 伏笔名含正则元字符', () => {
    it('伏笔名含未闭合括号时仍能完成整条增强分析（旧实现 new RegExp 抛 SyntaxError）', async () => {
        const { engine } = makeEngine(foreshadowTable('血玉(上'));
        const chapterText = '夜色沉沉，血玉(上被人提起，却无人知晓它的来历。';

        // 旧实现：new RegExp('血玉(上.*终于') -> SyntaxError: Unterminated group
        const report = await engine.executeFullAnalysis(PROJECT, chapterText, '第1章', 1, '第一卷');

        expect(report.foreshadows.mentioned.map(f => f.name)).toContain('血玉(上');
        expect(report.foreshadows.recovered).toHaveLength(0);
    });

    it('伏笔名含半角括号时按字面匹配，不会把括号当分组误判回收', async () => {
        const { engine } = makeEngine(foreshadowTable('血玉(上)'));
        // 正文含字面伏笔名（用于「提及」检测），另有一句「血玉上终于…」可被旧的分组正则错配
        // 「终于」出现在字面伏笔名之前：旧分组正则会从「血玉上」起算匹配成功
        const chapterText = '血玉上终于有人认了出来。血玉(上)被人提起。';

        const report = await engine.executeFullAnalysis(PROJECT, chapterText, '第1章', 1, '第一卷');

        expect(report.foreshadows.mentioned.map(f => f.name)).toContain('血玉(上)');
        expect(report.foreshadows.recovered).toHaveLength(0);
    });

    it('伏笔名含方括号时按字面匹配，不会把方括号当字符类误判回收', async () => {
        const { engine } = makeEngine(foreshadowTable('灵剑[真]'));
        // 「终于」出现在字面伏笔名之前：旧字符类正则会把「灵剑[真]」当单字匹配
        const chapterText = '灵剑真终于出鞘。他握住灵剑[真]，剑身发出微光。';

        const report = await engine.executeFullAnalysis(PROJECT, chapterText, '第1章', 1, '第一卷');

        expect(report.foreshadows.mentioned.map(f => f.name)).toContain('灵剑[真]');
        expect(report.foreshadows.recovered).toHaveLength(0);
    });

    it('正常伏笔名 + 回收语义仍然判定为 recovered（回归）', async () => {
        const { engine } = makeEngine(foreshadowTable('旧线'));
        const chapterText = '旧线终于揭晓，原来一切早被安排。';

        const report = await engine.executeFullAnalysis(PROJECT, chapterText, '第1章', 1, '第一卷');

        expect(report.foreshadows.recovered.map(f => f.name)).toContain('旧线');
    });

    it('空名称的伏笔行不会伪造「已回收」（空正则匹配任意文本）', async () => {
        const { engine } = makeEngine(foreshadowTable(''));
        const chapterText = '旧线终于揭晓，原来一切早被安排。';

        const report = await engine.executeFullAnalysis(PROJECT, chapterText, '第1章', 1, '第一卷');

        expect(report.foreshadows.recovered.map(f => f.name)).not.toContain('');
        expect(report.foreshadows.mentioned.map(f => f.name)).not.toContain('');
    });
});
