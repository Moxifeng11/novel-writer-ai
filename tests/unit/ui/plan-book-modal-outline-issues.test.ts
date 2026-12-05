/**
 * plan-book-modal-outline-issues.test.ts — 全书规划质量注释的界面接线（AR38）
 *
 * 背景：旧实现用 `content.includes('验证警告') || content.includes('降级生成提示')`
 * 只识别 5 类质量注释中的 2 类，蓝图降级 / 跨卷关键问题 / 全局章号缺口会被
 * 当成「全书规划已生成」成功提示（用户不会去翻分卷大纲里的 HTML 注释）。
 *
 * 这里做源码级接线断言：弹窗必须走共享识别函数，生成端必须引用同一组标记常量。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (rel: string): string => readFileSync(resolve(process.cwd(), rel), 'utf8');

describe('全书规划：质量注释识别接线', () => {
    it('弹窗用 summarizeOutlineIssues 汇总，而不是只看两类字符串', () => {
        const src = read('ui/plan-book-modal.ts');
        expect(src).toContain('summarizeOutlineIssues(');
        // 旧启发式必须彻底移除，否则 3 类问题仍会被报成成功
        expect(src).not.toContain("content.includes('验证警告')");
        expect(src).not.toContain("content.includes('降级生成提示')");
    });

    it('有质量问题时走警告提示（含类别清单），无问题时才报成功', () => {
        const src = read('ui/plan-book-modal.ts');
        expect(src).toContain('planBook.planDoneWithIssues');
        expect(src).toContain('issues.hasIssues');
        expect(src).toContain('outlineIssueLabel');
    });

    it('生成端 5 类注释标题都引用共享标记常量（单一真源）', () => {
        const src = read('engine/ai-outline-generator.ts');
        expect(src).toContain("from '@/shared/outline-annotations'");
        for (const marker of [
            'OUTLINE_ISSUE_MARKERS.blueprintDegraded',
            'OUTLINE_ISSUE_MARKERS.volumeDegraded',
            'OUTLINE_ISSUE_MARKERS.crossVolumeWarning',
            'OUTLINE_ISSUE_MARKERS.crossVolumeCritical',
            'OUTLINE_ISSUE_MARKERS.chapterNumberGaps',
        ]) {
            expect(src).toContain(marker);
        }
    });
});
