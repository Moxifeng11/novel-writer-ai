/**
 * AR31 回归：已生成实体管理弹窗的「改名」真实入口。
 *
 * 用户路径：生成人物弹窗 →「已生成的人物（管理/改名）」→ 改名并应用。
 * 旧实现 _updateYamlName 把人物卡的「姓名」写成「名称」，仓储/上下文/一致性审计
 * 解析不到姓名 → 角色名变「未知角色」；BOM 卡片还会多插一段 frontmatter；
 * 名称里的 `$&` 会被 String.replace 展开。本文件直接调用弹窗的私有改名实现，
 * 断言最终落盘内容与仓储解析结果。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TFile } from 'obsidian';
import { stubDocument } from './support/fake-dom';
import { ExistingEntityManagerModal } from '@/ui/existing-entity-manager';
import { characterFromMarkdown } from '@/shared/entity-models';
import { SUBDIR_CHARS, SUBDIR_FACTIONS } from '@/shared/paths';

beforeEach(() => { stubDocument(); });
afterEach(() => { delete (globalThis as { document?: unknown }).document; });

function makeModal(folder: string = SUBDIR_CHARS): ExistingEntityManagerModal {
    return new ExistingEntityManagerModal({} as never, {} as never, '长篇小说/测试书', folder, '人物');
}

function renameYaml(modal: ExistingEntityManagerModal, content: string, newName: string): string {
    const target = modal as unknown as { _updateYamlName(content: string, newName: string): string };
    return target._updateYamlName(content, newName);
}

function renameH1(modal: ExistingEntityManagerModal, content: string, newName: string): string {
    const target = modal as unknown as { _updateH1(content: string, newName: string): string };
    return target._updateH1(content, newName);
}

const CHARACTER_CARD = ['---', '姓名: 林渊', '当前状态: 正常', '---', '', '# 林渊', '', '青云宗外门弟子。'].join('\n');

describe('ExistingEntityManagerModal · 改名联动 YAML（AR31）', () => {
    it('人物卡改名保留 姓名 键，仓储解析到新名（旧实现 → 未知角色）', () => {
        const updated = renameYaml(makeModal(), CHARACTER_CARD, '林渊·改');
        expect(updated).toContain('姓名: 林渊·改');
        expect(characterFromMarkdown(updated).name).toBe('林渊·改');
    });

    it('BOM + CRLF 人物卡不被写出第二段 frontmatter（旧实现 4 条分隔线）', () => {
        const card = '\uFEFF---\r\n姓名: 林渊\r\n当前状态: 正常\r\n---\r\n\r\n# 林渊\r\n';
        const updated = renameYaml(makeModal(), card, '新名');
        const delimiters = updated
            .split(/\r?\n/)
            .filter(line => line.replace(/^\uFEFF/, '').trim() === '---');
        expect(delimiters).toHaveLength(2);
        expect(characterFromMarkdown(updated).name).toBe('新名');
    });

    it('新名含 $& 时按字面写入（旧实现被展开）', () => {
        const updated = renameYaml(makeModal(), CHARACTER_CARD, '林$&渊');
        expect(updated).toContain('姓名: 林$&渊');
        expect(characterFromMarkdown(updated).name).toBe('林$&渊');
    });

    it('势力目录仍写 名称 键', () => {
        const card = ['---', '名称: 青云宗', '类型: 门派', '---', '', '# 青云宗'].join('\n');
        const updated = renameYaml(makeModal(SUBDIR_FACTIONS), card, '青云宗·改');
        expect(updated).toContain('名称: 青云宗·改');
        expect(updated).not.toContain('姓名:');
    });

    it('H1 标题联动同样不受 $ 展开影响', () => {
        const updated = renameH1(makeModal(), CHARACTER_CARD, '林$&渊');
        expect(updated).toContain('# 林$&渊');
        expect(updated).not.toContain('# 林#');
    });
});

describe('ExistingEntityManagerModal · 改名冲突（AR31）', () => {
    it('目标文件已存在时不得先改内容再跳过（旧实现会留下文内名与文件名不一致）', async () => {
        const sourcePath = '长篇小说/测试书/01-世界架构/人物/林渊.md';
        const targetPath = '长篇小说/测试书/01-世界架构/人物/林冲.md';
        const sourceFile = new TFile();
        sourceFile.path = sourcePath;
        sourceFile.name = '林渊.md';
        sourceFile.basename = '林渊';
        const targetFile = new TFile();
        targetFile.path = targetPath;
        targetFile.name = '林冲.md';
        targetFile.basename = '林冲';

        const modify = vi.fn(async () => {});
        const renameFile = vi.fn(async () => {});
        const app = {
            vault: {
                getAbstractFileByPath: (path: string) => {
                    if (path === sourcePath) return sourceFile;
                    if (path === targetPath) return targetFile;
                    return null;
                },
                read: async () => CHARACTER_CARD,
                modify,
            },
            fileManager: { renameFile },
        };

        const modal = makeModal();
        (modal as unknown as { app: unknown }).app = app;
        const state = modal as unknown as {
            renameMap: Map<string, string>;
            _applyChanges(): Promise<{ renamed: number; modified: number; deleted: number; failed: number }>;
        };
        state.renameMap.set(sourcePath, '林冲');

        const outcome = await state._applyChanges();

        expect(outcome.failed).toBe(1);
        expect(outcome.renamed).toBe(0);
        // 关键：冲突时内容一个字节都不该写
        expect(modify).not.toHaveBeenCalled();
        expect(renameFile).not.toHaveBeenCalled();
    });
});

describe('ExistingEntityManagerModal · 名称读取容忍 BOM/CRLF（AR47 缺陷 63 同族）', () => {
    function extractYamlName(modal: ExistingEntityManagerModal, content: string): string {
        const target = modal as unknown as { _extractYamlName(content: string): string };
        return target._extractYamlName(content);
    }
    function guessName(modal: ExistingEntityManagerModal, content: string): string {
        const target = modal as unknown as { _guessNameFromContent(content: string): string };
        return target._guessNameFromContent(content);
    }

    it('CRLF 人物卡能读到 姓名（旧实现返回空，列表回退成文件名）', () => {
        const card = ['---', '姓名: 林渊', '当前状态: 正常', '---', '', '# 林渊'].join('\r\n');
        expect(extractYamlName(makeModal(), card)).toBe('林渊');
    });

    it('BOM + CRLF 人物卡能读到 姓名', () => {
        const card = `\uFEFF---\r\n姓名: 林渊\r\n---\r\n\r\n# 林渊\r\n`;
        expect(extractYamlName(makeModal(), card)).toBe('林渊');
    });

    it('带包裹引号的姓名不连引号返回（与 saveEntities 写法一致）', () => {
        const card = ['---', '姓名: "林渊"', '---', '', '# 林渊'].join('\n');
        expect(extractYamlName(makeModal(), card)).toBe('林渊');
    });

    it('CRLF 卡猜名不再回退到文件名（改名默认值取到真实姓名）', () => {
        const card = ['---', '姓名: 林渊', '---', '', '# 林渊'].join('\r\n');
        expect(guessName(makeModal(), card)).toBe('林渊');
    });
});
