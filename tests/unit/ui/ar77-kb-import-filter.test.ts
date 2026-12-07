/**
 * ar77-kb-import-filter.test.ts — 导入书籍的文件列表必须排除内部产物（AR77 缺陷 132）
 *
 * ## 真实复现
 *
 * 知识库面板 →「导入书籍」→「从 Vault 选择文件」，实测候选列表：
 * `total: 12,268` 条，其中大量是插件自己生成的内部文件：
 *   - `v_mxb9t00h_iog1km.md`（版本快照，`_versions/chapter/` 下）
 *   - `第N章_分析报告.md`（步骤结果）
 *   - `时间线看板.md` / `信息债看板.md`（派生看板，`04-项目总控/`）
 *   - `世界观模板.md`（`00-系统模板/`）
 *
 * 而且同名文件重复出现（`README.md` 出现两次、`写作配置.md` 两次）。
 * 用户面对这个列表无法判断该选什么，导入功能实际上不可用。
 *
 * 根因：`app.vault.getFiles().filter(f => f.extension === 'txt' || 'md')`
 * 全库无过滤。修复放在纯函数 `filterBookFiles` 里，便于单测。
 */
import { describe, expect, it } from 'vitest';
import { filterBookFiles, isInternalArtifact } from '@/ui/views/kb-import-file-logic';

/** 造一个文件条目 */
function f(path: string, name?: string) {
    const base = name ?? path.split('/').pop() ?? '';
    return { path, name: base, basename: base.replace(/\.(md|txt)$/i, '') };
}

describe('AR77：导入书籍排除内部产物', () => {
    it('版本快照目录被排除', () => {
        const file = f('长篇小说/归墟执灯录/_versions/chapter/第2章_正文/v_mxb9t00h_iog1km.md');
        expect(isInternalArtifact(file)).toBe(true);
        expect(filterBookFiles([file], '')).toHaveLength(0);
    });

    it('版本快照文件名（不在 _versions 下）也排除', () => {
        const file = f('某处/v_mxb9t00h_iog1km.md');
        expect(isInternalArtifact(file)).toBe(true);
    });

    it('步骤结果被排除', () => {
        const file = f('长篇小说/甲/03-大纲与章节/步骤结果/第1卷/第2章/第2章_分析报告.md');
        expect(isInternalArtifact(file)).toBe(true);
    });

    it('派生看板（04-项目总控）被排除', () => {
        expect(isInternalArtifact(f('长篇小说/甲/04-项目总控/时间线看板.md'))).toBe(true);
        expect(isInternalArtifact(f('长篇小说/甲/04-项目总控/信息债看板.md'))).toBe(true);
    });

    it('系统模板被排除', () => {
        expect(isInternalArtifact(f('长篇小说/甲/00-系统模板/世界观模板.md'))).toBe(true);
    });

    it('待确认区被排除', () => {
        expect(isInternalArtifact(f('长篇小说/甲/.pending/第2章_正文.md'))).toBe(true);
    });

    it('普通书籍文件保留', () => {
        const books = [
            f('参考资料/斗破苍穹.txt'),
            f('参考资料/诡秘之主.md'),
        ];
        expect(isInternalArtifact(books[0])).toBe(false);
        expect(filterBookFiles(books, '')).toHaveLength(2);
    });

    it('用户自己命名的 v_ 开头文件不误伤', () => {
        // 只有「v_ + 8位以上英数 + _ + 英数」这种紧凑形态才算快照
        expect(isInternalArtifact(f('参考/v_my_notes.md'))).toBe(false);
        expect(isInternalArtifact(f('参考/v_1.md'))).toBe(false);
    });

    it('搜索词与内部产物过滤同时生效', () => {
        const files = [
            f('参考资料/斗破苍穹.txt'),
            f('参考资料/诡秘之主.md'),
            f('长篇小说/甲/04-项目总控/承诺账本.md'),
        ];
        const hit = filterBookFiles(files, '斗破');
        expect(hit).toHaveLength(1);
        expect(hit[0].name).toBe('斗破苍穹.txt');
    });

    it('真实场景：混合大量内部产物后只剩用户书籍', () => {
        const files = [
            f('参考资料/斗破苍穹.txt'),
            f('长篇小说/甲/03-大纲与章节/步骤结果/第1卷/第1章/第1章_分析报告.md'),
            f('长篇小说/甲/04-项目总控/时间线看板.md'),
            f('长篇小说/甲/_versions/chapter/第1章/v_mxb9t00h_iog1km.md'),
            f('长篇小说/甲/00-系统模板/文笔风格模板.md'),
            f('参考资料/诡秘之主.md'),
        ];
        const visible = filterBookFiles(files, '');
        expect(visible.map(x => x.name)).toEqual(['斗破苍穹.txt', '诡秘之主.md']);
    });
});
