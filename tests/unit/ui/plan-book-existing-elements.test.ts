/**
 * plan-book-existing-elements.test.ts — 开书规划必须把项目已有的伏笔/时间线送进大纲提示词
 *
 * 真实缺陷：ui/plan-book-modal.ts 的 readContextFile 只解析 frontmatter，而伏笔库
 * （02-时间线与伏笔/伏笔库.md）和时间线看板的数据全在正文表格里，模板 frontmatter
 * 只有 tags → existingWorldElements.foreshadows / timelineEvents 恒为 ''，AI 大纲
 * 永远被告知【已有伏笔】无、【已有时间线事件】无，会重复造伏笔、忽略既定时间线。
 * 同一方法用 LF-only 正则解析 frontmatter，Windows 保存的 CRLF 人物卡整张跳过。
 * 本测试从 PlanBookModal 的真实方法 + mock vault 走完整使用路径：旧实现这两类都拿不到。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { stubDocument } from './support/fake-dom';

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

import { App } from 'obsidian';
import { PlanBookModal } from '@/ui/plan-book-modal';
import { pjForeshadowDB, pjTimelineBoard, SUBDIR_CHARS } from '@/shared/paths';

const PROJECT = '长篇小说/测试书';
const CHARS_DIR = `${PROJECT}/01-世界架构/人物`;

const CRLF_CHARACTER = [
    '---',
    '姓名: 林渊',
    '身份: 主角',
    '当前状态: 重伤',
    '核心动机: 复仇',
    '---',
    '',
    '# 林渊',
].join('\r\n');

const LF_ANTAGONIST = [
    '---',
    '姓名: 魔尊',
    '身份: 反派首领',
    '当前状态: 潜伏',
    '---',
    '',
    '# 魔尊',
].join('\n');

const FORESHADOW_LIBRARY = [
    '# 伏笔库',
    '',
    '## 未回收伏笔',
    '',
    '| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    '| 1 | 血玉来历 | 高 | 第1章 | 第5章 | 林渊 | 复仇主线 | 未揭示 |',
    '|  |  |  |  |  |  |  | 待回收 |',
    '',
    '## 已回收伏笔',
    '',
    '| # | 伏笔名称 | 重要程度 | 埋设章节 | 相关人物 | 关联主线 | 回收章节 | 回收方式 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    '| 1 | 早前的谜 | 中 | 第0章 | 林渊 | 主线 | 第2章 | 对话揭示 |',
].join('\n');

const TIMELINE_BOARD = [
    '# 时间线看板',
    '',
    '## 纪元 / 时间轴',
    '',
    '### 背景纪元（故事开始前）',
    '',
    '| 时间 | 对应章节 | 事件 | 影响 |',
    '| --- | --- | --- | --- |',
    '| 远古 | — | 神魔大战 | 世界分裂 |',
    '',
    '### 主线纪元（故事进行中）',
    '',
    '| 时间 | 对应章节 | 事件 | 影响 |',
    '| --- | --- | --- | --- |',
    '| 深夜 | 第1章 | 码头遇袭 | 局势紧张 |',
].join('\n');

interface SeedableVault {
    _seedFile(path: string, content: string): unknown;
}

interface PlanBookInternals {
    readContextFile(project: string, subPath: string): Promise<string>;
    readForeshadowsSummary(project: string): Promise<string>;
    readTimelineSummary(project: string): Promise<string>;
}

function makeModal(): { app: App; internals: PlanBookInternals } {
    stubDocument();
    const app = new App();
    const vault = app.vault as unknown as SeedableVault;
    vault._seedFile(`${CHARS_DIR}/林渊.md`, CRLF_CHARACTER);
    vault._seedFile(`${CHARS_DIR}/魔尊.md`, LF_ANTAGONIST);
    vault._seedFile(pjForeshadowDB(PROJECT), FORESHADOW_LIBRARY);
    vault._seedFile(pjTimelineBoard(PROJECT), TIMELINE_BOARD);
    const modal = new PlanBookModal(app, { aiEngine: {}, ctxManager: {} } as never);
    // Modal 测试替身的构造函数不保存传入的 app（自建空 App）；这里显式接回带文件的 vault
    (modal as unknown as { app: App }).app = app;
    return { app, internals: modal as unknown as PlanBookInternals };
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('开书规划读取项目已有元素', () => {
    it('CRLF 人物卡也能解析，主角在前、反派在后', async () => {
        const { internals } = makeModal();
        const text = await internals.readContextFile(PROJECT, SUBDIR_CHARS);
        expect(text).toContain('【主角】');
        expect(text).toContain('林渊');
        expect(text).toContain('当前状态：重伤');
        expect(text).toContain('【反派】');
        expect(text).toContain('魔尊');
        // 排序：【主角】最前，【反派】中间，【配角】最后
        expect(text.indexOf('【主角】')).toBeLessThan(text.indexOf('【反派】'));
    });

    it('未揭示伏笔按表头解析成摘要，已回收与空占位行不得混入', async () => {
        const { internals } = makeModal();
        const text = await internals.readForeshadowsSummary(PROJECT);
        expect(text).toContain('- 血玉来历');
        expect(text).toContain('重要程度：高');
        expect(text).toContain('埋设：第1章');
        expect(text).toContain('计划回收：第5章');
        expect(text).not.toContain('早前的谜');
        // 模板空占位行（名称列为空）不能变成一条「- （…）」空伏笔
        const lines = text.split('\n').filter(line => line.trim().length > 0);
        expect(lines).toEqual([expect.stringContaining('血玉来历')]);
    });

    it('时间线主线纪元/背景纪元事件都进摘要，含章节与影响', async () => {
        const { internals } = makeModal();
        const text = await internals.readTimelineSummary(PROJECT);
        expect(text).toContain('码头遇袭');
        expect(text).toContain('第1章');
        expect(text).toContain('影响：局势紧张');
        expect(text).toContain('神魔大战');
        expect(text.split('\n').filter(line => line.trim().length > 0)).toHaveLength(2);
    });

    it('文件不存在时返回空串，不阻断开书规划', async () => {
        stubDocument();
        const app = new App();
        const modal = new PlanBookModal(app, { aiEngine: {}, ctxManager: {} } as never);
        (modal as unknown as { app: App }).app = app;
        const internals = modal as unknown as PlanBookInternals;
        await expect(internals.readForeshadowsSummary(PROJECT)).resolves.toBe('');
        await expect(internals.readTimelineSummary(PROJECT)).resolves.toBe('');
    });
});

function readSource(relPath: string): string {
    try {
        return readFileSync(new URL(relPath, import.meta.url), 'utf8');
    } catch {
        return '';
    }
}

describe('接线：大纲上下文来自台账真源而非 frontmatter', () => {
    const source = readSource('../../../ui/plan-book-modal.ts');

    it('existingWorldElements 的伏笔/时间线改调台账摘要方法', () => {
        expect(source).toContain('foreshadows: await this.readForeshadowsSummary(project)');
        expect(source).toContain('timelineEvents: await this.readTimelineSummary(project)');
        // 两个方法必须有真实调用方（防「死方法」）
        expect(source.split('readForeshadowsSummary(').length - 1).toBeGreaterThanOrEqual(2);
        expect(source.split('readTimelineSummary(').length - 1).toBeGreaterThanOrEqual(2);
    });

    it('台账解析走 engine/ledger 权威解析器，frontmatter 走 shared 真源', () => {
        expect(source).toContain('parseForeshadowLibrary');
        expect(source).toContain('parseTimelineBoard');
        expect(source).toContain('@/engine/ledger/ledger-parse');
        expect(source).toContain('parseFrontmatter');
        // 旧实现只认 LF 的 frontmatter 正则必须消失（否则 CRLF 人物卡仍整张跳过）
        expect(source.includes('content.match(/^---\\n')).toBe(false);
    });

    it('摘要格式化在 engine 层模块里，UI 不重复写格式串', () => {
        const promptContext = readSource('../../../engine/ledger/ledger-prompt-context.ts');
        expect(promptContext).toContain('formatUnrevealedForeshadowsForPrompt');
        expect(promptContext).toContain('formatTimelineEventsForPrompt');
        expect(promptContext).toContain("record.status !== 'unrevealed'");
        expect(source).toContain('formatUnrevealedForeshadowsForPrompt');
        expect(source).toContain('formatTimelineEventsForPrompt');
    });
});