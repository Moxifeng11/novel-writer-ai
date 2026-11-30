/**
 * release-notes.test.ts — next.md 合并为 CHANGELOG / 版本说明的纯函数
 *
 * 发版前 next.md 是草案；合并时必须：
 * 1. 去掉草案标题与状态行；
 * 2. 插到 CHANGELOG 第一个 `## ` 之前；
 * 3. 已有同版本节点时拒绝重复合并。
 */
import { describe, expect, it } from 'vitest';
import {
    collectReleaseNoteProblems,
    demoteMarkdownHeadings,
    hasVersionSection,
    mergeNextIntoChangelog,
    renderReleaseNote,
    stripDraftHeader,
} from '../../../scripts/lib/release-notes.mjs';

const NEXT = `# 下一版升级说明（待发版草案）

> 状态：草案（发版时并入）
> 适用范围：4.97.5 之后

## 兼容性变更

- 字数口径统一
`;

describe('stripDraftHeader', () => {
    it('去掉草案 H1 与状态引用行', () => {
        const body = stripDraftHeader(NEXT);
        expect(body.startsWith('## 兼容性变更')).toBe(true);
        expect(body).not.toContain('待发版草案');
        expect(body).not.toContain('状态：草案');
    });
});

describe('demoteMarkdownHeadings', () => {
    it('标题降一级，代码围栏内的 # 不动', () => {
        const md = '## 一级\n\n### 二级\n\n```bash\n# 注释\n## 注释2\n```\n';
        const out = demoteMarkdownHeadings(md);
        expect(out).toContain('### 一级');
        expect(out).toContain('#### 二级');
        expect(out).toContain('# 注释');
        expect(out).toContain('## 注释2');
    });
});

describe('mergeNextIntoChangelog', () => {
    const changelog = '# Changelog\n\n> 说明\n\n## 4.97.5（2026-11-24）\n\n- old\n';

    it('新版本插到第一个版本节点之前', () => {
        const { changelog: merged, section } = mergeNextIntoChangelog(
            changelog, '4.98.0', '2026-12-01', NEXT,
        );
        expect(section).toContain('## 4.98.0（2026-12-01）');
        expect(merged.indexOf('## 4.98.0')).toBeLessThan(merged.indexOf('## 4.97.5'));
        expect(merged).toContain('### 兼容性变更');
        expect(merged).toContain('- 字数口径统一');
        expect(merged).not.toContain('待发版草案');
    });

    it('同版本已存在时拒绝重复合并', () => {
        const merged = mergeNextIntoChangelog(changelog, '4.98.0', '2026-12-01', NEXT).changelog;
        expect(() => mergeNextIntoChangelog(merged, '4.98.0', '2026-12-02', NEXT))
            .toThrow(/已存在/);
    });

    it('空正文拒绝合并', () => {
        expect(() => mergeNextIntoChangelog(changelog, '4.98.0', '2026-12-01', '# 只有标题\n'))
            .toThrow(/正文为空/);
    });
});

describe('renderReleaseNote', () => {
    it('生成带版本/日期的发布说明，不含草案状态', () => {
        const note = renderReleaseNote('4.98.0', '2026-12-01', NEXT);
        expect(note.startsWith('# 4.98.0 —— 升级说明')).toBe(true);
        expect(note).toContain('发布日期：2026-12-01');
        expect(note).toContain('## 兼容性变更');
        expect(note).not.toContain('状态：草案');
    });
});

describe('hasVersionSection', () => {
    it('识别带 v 与不带 v 的版本节点', () => {
        expect(hasVersionSection('## 4.98.0（2026-12-01）', '4.98.0')).toBe(true);
        expect(hasVersionSection('## v4.98.0', '4.98.0')).toBe(true);
        expect(hasVersionSection('## 4.97.5（2026-11-24）', '4.98.0')).toBe(false);
    });
});

describe('collectReleaseNoteProblems（发版前置检查）', () => {
    const valid = {
        version: '4.98.0',
        pkgVersion: '4.98.0',
        nextExists: false,
        changelog: '## 4.98.0（2026-12-01）\n\n- x\n',
        releaseExists: true,
    };

    it('全部就绪时无问题', () => {
        expect(collectReleaseNoteProblems(valid)).toEqual([]);
    });

    it('next.md 未合并时给出明确提示', () => {
        const problems = collectReleaseNoteProblems({ ...valid, nextExists: true });
        expect(problems.join(' ')).toContain('next.md');
        expect(problems.join(' ')).toContain('release:notes:apply');
    });

    it('版本不一致 / CHANGELOG 缺节点 / 发布说明缺失都会报出', () => {
        const problems = collectReleaseNoteProblems({
            ...valid,
            version: '4.98.1',
            changelog: '## 4.97.5（2026-11-24）\n',
            releaseExists: false,
        });
        expect(problems).toHaveLength(3);
        expect(problems.join(' ')).toContain('版本不一致');
        expect(problems.join(' ')).toContain('CHANGELOG');
        expect(problems.join(' ')).toContain('docs/releases/4.98.1.md');
    });
});
