/**
 * D3-3（维度② r3）：重建章节清理伏笔库/时间线必须锁内重读。
 *
 * 旧实现先读整文件、再过滤、再 modify；重建期间结算/分析追加的行会被旧快照覆盖。
 * AR7（对抗审查第七轮）：真实模板是 8 列伏笔表 / 4 列时间线表，旧实现用裸
 * `line.split('|')` 保留两侧空串，列下标整体比 `splitTableCells` 大 1——
 * 「埋设章节」实际读到「重要程度」，清理恒为空操作；表头行也因 cols[0] 是空串
 * 而躲过 `cols[0] === '#'` 保护（回调恒真时会被删掉）。这里钉住行为与接线。
 *
 * 另钉住 parseChapRows 兼容新版 5 列（`| # | 章节 | 核心冲突 | ...`）与旧版
 * 2 列（`| 章号 | 核心冲突 |`）分卷大纲章节表：旧实现只认旧版表头，
 * 新版项目重建时读不到核心冲突。
 */

import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { TFile } from 'obsidian';

vi.mock('../../../main', () => ({
    default: class NovelWriterPlugin {},
}));

import { RebuildChaptersModal } from '../../../ui/rebuild-chapters-modal';

const ROOT = path.resolve(__dirname, '../../..');
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/** 与 shared/template-scaffold-assets.generated.ts 的 02-时间线与伏笔/伏笔库.md 一致 */
const FORESHADOW_TABLE = [
    '# 伏笔库',
    '',
    '## 未回收伏笔',
    '',
    '| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |',
    '|---|---|---|---|---|---|---|---|',
    '| 1 | 铜牌 | 高 | 第1章 | 第5章 | 林渊 | 主线 | 未揭示 |',
    '| 2 | 旧伤 | 高 | 第2章 | 第6章 | 林渊 | 主线 | 未揭示 |',
    '| 3 | 密道 | 中 | 第3章 | 第7章 | 林渊 | 主线 | 未揭示 |',
    '',
    '## 已回收伏笔',
    '',
    '| # | 伏笔名称 | 重要程度 | 埋设章节 | 相关人物 | 关联主线 | 回收章节 | 回收方式 |',
    '|---|---|---|---|---|---|---|---|',
    '| 4 | 旧案 | 低 | 第1章 | 林渊 | 副线 | 第9章 | 正文揭示 |',
].join('\n');

/** 与 shared/template-scaffold-assets.generated.ts 的 02-时间线与伏笔/时间线看板.md 一致 */
const TIMELINE_TABLE = [
    '# 时间线看板',
    '',
    '### 主线纪元（故事进行中）',
    '',
    '| 时间  | 对应章节 | 事件  | 影响  |',
    '| --- | ---- | --- | --- |',
    '| 第一天 | 第1章 | 入城 | 无 |',
    '| 第二天 | 第2章 | 冲突升级 | 转折 |',
    '| 第三天 | 第3章 | 收尾 | 平息 |',
].join('\n');

const CHAPTER_NAMES = ['第2章'];

function makeModal(content: string | null, target = '书A/02-时间线与伏笔/伏笔库.md') {
    const writes: Array<{ path: string; content: string }> = [];
    const file = new TFile();
    file.path = target;
    const modal = Object.create(RebuildChaptersModal.prototype) as Record<string, unknown>;
    modal.app = {
        vault: {
            getAbstractFileByPath: (p: string) => (content !== null && p === target ? file : null),
            read: async () => content ?? '',
            modify: async (f: TFile, next: string) => {
                writes.push({ path: f.path, content: next });
            },
        },
    };
    return {
        modal: modal as unknown as {
            removeChapterRows: (p: string, fn: (cols: string[]) => boolean) => Promise<void>;
            parseChapRows: (plan: string, vol: string) => Array<{ num: number; name: string; conflict: string }> | null;
            injectConflictIntoOutline: (outline: string, conflict: string) => string;
        },
        writes,
    };
}

describe('RebuildChaptersModal.removeChapterRows（真实模板表头）', () => {
    it('8 列伏笔表按「埋设章节」删除目标章数据行，表头与分隔行保留', async () => {
        const { modal, writes } = makeModal(FORESHADOW_TABLE);
        // 与生产调用同形：cols.length >= 4 && chapNames.includes(cols[3].trim())
        await modal.removeChapterRows(
            '书A/02-时间线与伏笔/伏笔库.md',
            (cols) => cols.length >= 4 && CHAPTER_NAMES.includes(cols[3].trim()),
        );

        expect(writes).toHaveLength(1);
        const next = writes[0].content;
        expect(next).not.toContain('旧伤');
        expect(next).toContain('| 1 | 铜牌 | 高 | 第1章 |');
        expect(next).toContain('| 3 | 密道 | 中 | 第3章 |');
        expect(next).toContain('## 未回收伏笔');
        expect(next).toContain('## 已回收伏笔');
        expect(next).toContain('| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |');
        expect(next).toContain('|---|---|---|---|---|---|---|---|');
    });

    it('4 列时间线表按「对应章节」删除目标章事件行，表头与分隔行保留', async () => {
        const { modal, writes } = makeModal(TIMELINE_TABLE, '书A/02-时间线与伏笔/时间线看板.md');
        // 与生产调用同形：cols.length >= 2 && chapNames.includes(cols[1].trim())
        await modal.removeChapterRows(
            '书A/02-时间线与伏笔/时间线看板.md',
            (cols) => cols.length >= 2 && CHAPTER_NAMES.includes(cols[1].trim()),
        );

        expect(writes).toHaveLength(1);
        const next = writes[0].content;
        expect(next).not.toContain('冲突升级');
        expect(next).toContain('入城');
        expect(next).toContain('收尾');
        expect(next).toContain('| 时间  | 对应章节 | 事件  | 影响  |');
        expect(next).toContain('| --- | ---- | --- | --- |');
    });

    it('表头行与分隔行永不删除（回调恒真时也只删数据行）', async () => {
        const { modal, writes } = makeModal(FORESHADOW_TABLE);
        await modal.removeChapterRows('书A/02-时间线与伏笔/伏笔库.md', () => true);

        expect(writes).toHaveLength(1);
        const next = writes[0].content;
        expect(next).toContain('| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |');
        expect(next).toContain('## 未回收伏笔');
        expect(next).not.toContain('铜牌');
        expect(next).not.toContain('旧伤');
        expect(next).not.toContain('密道');
        // 分隔行 |---| 不参与数据删除，仍保留在各自表头下方
        expect(next.split('\n').filter((l) => /^\|[-|]+\|$/.test(l)).length).toBeGreaterThanOrEqual(2);
    });

    it('没有匹配行时不写盘', async () => {
        const { modal, writes } = makeModal(FORESHADOW_TABLE);
        await modal.removeChapterRows(
            '书A/02-时间线与伏笔/伏笔库.md',
            (cols) => cols.length >= 4 && ['第99章'].includes(cols[3].trim()),
        );
        expect(writes).toHaveLength(0);
    });

    it('文件不存在时安全返回', async () => {
        const { modal, writes } = makeModal(null);
        await expect(modal.removeChapterRows('不存在.md', () => true)).resolves.toBeUndefined();
        expect(writes).toHaveLength(0);
    });
});

describe('D3-3 接线契约', () => {
    it('读与写都在 withWriteLock(path) 内，且不再有裸 vault.modify 清理块', () => {
        const src = read('ui/rebuild-chapters-modal.ts');
        const lockIdx = src.indexOf('await withWriteLock(path, async () => {');
        const readIdx = src.indexOf('const current = await this.app.vault.read(file);', lockIdx);
        const modifyIdx = src.indexOf('await this.app.vault.modify(file, next);', lockIdx);

        expect(lockIdx).toBeGreaterThan(-1);
        expect(readIdx).toBeGreaterThan(lockIdx);
        expect(modifyIdx).toBeGreaterThan(readIdx);
        // 旧实现的两个裸 modify 变量名（ff/tf）不应再出现
        expect(src).not.toContain('this.app.vault.modify(ff, fc)');
        expect(src).not.toContain('this.app.vault.modify(tf, tc)');
    });

    it('重建时把分卷大纲的本章核心冲突注入章节大纲（不再走死占位）', () => {
        const src = read('ui/rebuild-chapters-modal.ts');
        expect(src).toContain('const row = rows?.find(r => r.num === n);');
        expect(src).toContain('outlineContent = this.injectConflictIntoOutline(outlineContent, row.conflict);');
        expect(src).not.toContain("outlineContent = outlineContent.replace('> 钩子内容：'");
    });
    it('台账行解析走 splitTableCells 真源，不再用裸 split(\'|\')', () => {
        const src = read('ui/rebuild-chapters-modal.ts');
        expect(src).toContain("from '@/shared/chapter-table'");
        expect(src).toContain('splitTableCells');
        expect(src).toContain('isTableSeparatorLine');
        const lockIdx = src.indexOf('await withWriteLock(path, async () => {');
        const body = src.slice(lockIdx, src.indexOf('private async rebuild(', lockIdx));
        expect(body).toContain('const cols = splitTableCells(line);');
        expect(body).not.toContain("line.split('|')");
    });
});

describe('RebuildChaptersModal.injectConflictIntoOutline（核心冲突不落空）', () => {
    const CURRENT_TEMPLATE = [
        '---',
        'tags: [大纲摘要, nw/步骤/大纲摘要]',
        '---',
        '',
        '# 第2章 大纲摘要',
        '',
        '## 结尾钩子',
        '- 钩子类型：悬念式/反转式/预告式/前置冲突',
        '- 钩子内容：',
        '',
    ].join('\n');

    it('现行列表式钩子模板：核心冲突注入且保留「- 钩子内容：」占位', () => {
        const { modal } = makeModal(null);
        const out = modal.injectConflictIntoOutline(CURRENT_TEMPLATE, '旧敌追杀暴露身份');
        expect(out).toContain('> 核心冲突：旧敌追杀暴露身份');
        expect(out).toContain('- 钩子内容：');
        expect(out.indexOf('> 核心冲突：')).toBeLessThan(out.indexOf('- 钩子内容：'));
    });

    it('旧版引用式钩子模板（> 钩子内容：）仍兼容', () => {
        const { modal } = makeModal(null);
        const legacy = ['# 第2章 大纲摘要', '', '> 钩子内容：'].join('\n');
        const out = modal.injectConflictIntoOutline(legacy, '冲突A');
        expect(out).toContain('> 核心冲突：冲突A');
        expect(out).toContain('> 钩子内容：');
        expect(out.indexOf('> 核心冲突：')).toBeLessThan(out.indexOf('> 钩子内容：'));
    });

    it('自定义模板没有钩子行时插到一级标题后', () => {
        const { modal } = makeModal(null);
        const custom = ['---', 'tags: [大纲摘要]', '---', '', '# 第2章 大纲摘要', '', '## 关键场景', '- 1：'].join('\n');
        const out = modal.injectConflictIntoOutline(custom, '冲突B');
        expect(out).toContain('# 第2章 大纲摘要\n\n> 核心冲突：冲突B');
    });

    it('冲突文本含 $& / $1 时按字面注入，不被 String.replace 展开', () => {
        const { modal } = makeModal(null);
        const out = modal.injectConflictIntoOutline(CURRENT_TEMPLATE, '价码 $& 与 $1');
        expect(out).toContain('> 核心冲突：价码 $& 与 $1');
        expect(out).not.toContain('# 第2章 大纲摘要\n\n> 核心冲突：# 第2章 大纲摘要');
    });
});
describe('RebuildChaptersModal.parseChapRows（分卷大纲章节表）', () => {
    const MODERN_PLAN = [
        '# 全书规划 & 分卷大纲',
        '',
        '### 第1卷',
        '- **卷名**：《启程》',
        '',
        '| # | 章节 | 核心冲突 | 一句话概要 | 字数预估 |',
        '|---|---|---|---|---|',
        '| 1 | 入山 | 主角被逐出宗门 | 开篇 | 3000 |',
        '| 2 | 遇袭 | 旧敌追杀暴露身份 | 发展 | 3000 |',
        '',
        '| 阶段 | 强度 |',
        '|---|---|',
        '| 1 | 5 |',
        '',
        '### 第2卷',
        '',
        '| # | 章节 | 核心冲突 | 一句话概要 | 字数预估 |',
        '|---|---|---|---|---|',
        '| 3 | 归来 | 卷末悬念 | 高潮 | 3000 |',
    ].join('\n');

    it('识别新版 5 列表头（| # | 章节 | 核心冲突 | … |）并只取目标卷', () => {
        const { modal } = makeModal(null);
        const rows = modal.parseChapRows(MODERN_PLAN, '第1卷');
        expect(rows).toEqual([
            { num: 1, name: '', conflict: '主角被逐出宗门' },
            { num: 2, name: '', conflict: '旧敌追杀暴露身份' },
        ]);
    });

    it('兼容旧版 2 列表头（| 章号 | 核心冲突 |）', () => {
        const { modal } = makeModal(null);
        const plan = [
            '### 第1卷',
            '| 章号 | 核心冲突 |',
            '|------|---------|',
            '| 1 | 开局 |',
            '| 2 | 追击 |',
        ].join('\n');
        expect(modal.parseChapRows(plan, '第1卷')).toEqual([
            { num: 1, name: '', conflict: '开局' },
            { num: 2, name: '', conflict: '追击' },
        ]);
    });

    it('卷内没有章节表或卷不存在时返回 null', () => {
        const { modal } = makeModal(null);
        const plan = ['### 第1卷', '- **核心冲突**：无表', '', '### 第2卷', '| # | 章节 | 核心冲突 |', '|---|---|---|'].join('\n');
        expect(modal.parseChapRows(plan, '第3卷')).toBeNull();
        expect(modal.parseChapRows(plan, '第1卷')).toBeNull();
    });
});
