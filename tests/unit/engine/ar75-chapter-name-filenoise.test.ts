/**
 * ar75-chapter-name-filenoise.test.ts — 章名/标题里的文件名词缀残留（AR75 缺陷 111）
 *
 * 真实事故：长篇第 2 章正文落盘后 frontmatter 是
 *   `章: 第2章_正文` / `标题: _正文`，标题行 `# 第2章 _正文`
 * 工作台显示「第二章没有章节名」。对比第 1 章是正确的
 *   `章: 第1章` / `标题: 残灯之夜` / `# 第1章 残灯之夜`。
 *
 * 两条来源都要堵：
 *   1. 调用方把正文文件名（`第2章_正文`）当章名传入 → frontmatter `章` 被污染；
 *   2. 模型/续写把 `_正文` 写进标题行 → `extractChapterTitle` 把 `_正文` 当标题。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { extractChapterTitle, normalizeChapterName } from '../../../engine/body-writer';

const root = path.resolve(__dirname, '../../..');

describe('章名规范化', () => {
    it('`第2章_正文` 收回 `第2章`', () => {
        expect(normalizeChapterName('第2章_正文')).toBe('第2章');
    });

    it('`第2章 正文` / `第2章：残灯之夜` 也收回 `第2章`', () => {
        expect(normalizeChapterName('第2章 正文')).toBe('第2章');
        expect(normalizeChapterName('第2章：残灯之夜')).toBe('第2章');
    });

    it('干净章名不变', () => {
        expect(normalizeChapterName('第1章')).toBe('第1章');
        expect(normalizeChapterName('第100章')).toBe('第100章');
    });

    it('非章名原样返回（不误伤自定义单元名）', () => {
        expect(normalizeChapterName('序章')).toBe('序章');
        expect(normalizeChapterName('尾声')).toBe('尾声');
    });

    it('空值返回空串', () => {
        expect(normalizeChapterName('')).toBe('');
        expect(normalizeChapterName(undefined)).toBe('');
    });
});

describe('标题提取过滤文件名后缀', () => {
    it('`# 第2章 _正文` 不算标题（返回空，交下游兜底）', () => {
        expect(extractChapterTitle('# 第2章 _正文\n\n正文开始')).toBe('');
    });

    it('`# 第2章 正文` 同样不算标题', () => {
        expect(extractChapterTitle('# 第2章 正文\n\n正文开始')).toBe('');
    });

    it('`# 第2章 试炼_正文` 剪掉后缀保留真标题', () => {
        expect(extractChapterTitle('# 第2章 试炼_正文\n\n正文开始')).toBe('试炼');
    });

    it('正常标题不受影响', () => {
        expect(extractChapterTitle('# 第2章 锁痕\n\n正文开始')).toBe('锁痕');
    });

    it('标题里的「正文」二字不被误剪（非后缀位置）', () => {
        expect(extractChapterTitle('# 第2章 正文之外\n\n正文开始')).toBe('正文之外');
    });
});

describe('一键完成期间正文确认降级（缺陷 112，用户选 B）', () => {
    const saver = fs.readFileSync(path.join(root, 'engine/step-result-saver.ts'), 'utf8');
    const runner = fs.readFileSync(path.join(root, 'engine/step-runner.ts'), 'utf8');
    const callbacks = fs.readFileSync(path.join(root, 'engine/step-runner-callbacks.ts'), 'utf8');
    const view = fs.readFileSync(path.join(root, 'ui/full-writer-view.ts'), 'utf8');

    it('saver 优先取运行时覆盖，其次用户设置', () => {
        expect(saver).toMatch(/this\.deps\.getBodyConfirmModeOverride\?\.\(\)\s*\?\?\s*plugin\?\.settings\?\.bodyConfirmMode/);
    });

    it('回调接口暴露覆盖入口并透传到 saver', () => {
        expect(callbacks).toMatch(/getBodyConfirmModeOverride\?\(\): 'off' \| 'overwrite' \| 'always' \| null/);
        expect(runner).toMatch(/getBodyConfirmModeOverride: \(\) => this\.callbacks\.getBodyConfirmModeOverride\?\.\(\) \?\? null/);
    });

    it('宿主仅在一键运行期间降级为 overwrite，其余时刻返回 null（保留用户 always）', () => {
        expect(view).toMatch(/getBodyConfirmModeOverride: \(\) => \(this\.oneClickRunActive \? 'overwrite' : null\)/);
    });
});
