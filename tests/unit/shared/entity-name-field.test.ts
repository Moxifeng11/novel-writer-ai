/**
 * AR31 回归：实体卡改名只改「名称字段」，不能写坏人物卡的姓名键。
 *
 * 背景：ui/existing-entity-manager.ts 旧实现无论原键是「姓名」还是「名称」，
 * 一律写成「名称: 新名」；人物卡的权威键是「姓名」（KIND_META.characters.nameKey），
 * 改名后 shared/entity-models#characterFromMarkdown 解析不到姓名 → 人物变「未知角色」，
 * 仓储 / 写作上下文 / 一致性审计全部读到错误名字。
 *
 * 同时覆盖同一函数的另外两个边界：
 * - BOM / CRLF 卡片（旧实现 LF-only 正则失配 → 在原文前再插一段 frontmatter）
 * - 新名含 $& / $1（旧实现用字符串替换参数 → 被 JS 当替换模式展开）
 */

import { describe, expect, it } from 'vitest';
import { entityNameKeyForDir, updateEntityNameField } from '@/shared/entity-persistence';
import { characterFromMarkdown, factionFromMarkdown } from '@/shared/entity-models';
import { SUBDIR_CHARS, SUBDIR_FACTIONS, SUBDIR_ITEMS, SUBDIR_LOCS } from '@/shared/paths';

const CHARACTER_CARD = [
    '---',
    '姓名: 林渊',
    '当前状态: 正常',
    'entity_status: {}',
    '---',
    '',
    '# 林渊',
    '',
    '青云宗外门弟子，剑法凌厉。',
].join('\n');

describe('updateEntityNameField · 人物卡姓名键（AR31）', () => {
    it('模板式人物卡（只有 姓名）改名后仍用 姓名，且仓储可解析新名', () => {
        const updated = updateEntityNameField(CHARACTER_CARD, '林渊·改', '姓名');
        expect(updated).toContain('姓名: 林渊·改');
        expect(updated).not.toContain('名称: 林渊·改');
        // 旧实现写成 名称 → characterFromMarkdown 取 fm.name/fm['姓名'] 都失败 → 未知角色
        expect(characterFromMarkdown(updated).name).toBe('林渊·改');
        // 正文与其它字段保持不变
        expect(updated).toContain('当前状态: 正常');
        expect(updated).toContain('# 林渊');
    });

    it('仓储序列化的人物卡（name 与 姓名 并存）两键都要更新', () => {
        const card = ['---', 'name: 林渊', '姓名: 林渊', '当前状态: 正常', '---', '', '# 林渊'].join('\n');
        const updated = updateEntityNameField(card, '新名', '姓名');
        expect(updated).toContain('name: 新名');
        expect(updated).toContain('姓名: 新名');
        expect(updated).not.toContain('姓名: 林渊');
        expect(updated).not.toContain('name: 林渊');
        expect(characterFromMarkdown(updated).name).toBe('新名');
    });

    it('势力卡使用 名称 键（与 KIND_META 一致）', () => {
        const card = ['---', '名称: 青云宗', '类型: 门派', '---', '', '# 青云宗'].join('\n');
        const updated = updateEntityNameField(card, '青云宗·改', '名称');
        expect(updated).toContain('名称: 青云宗·改');
        expect(factionFromMarkdown(updated).name).toBe('青云宗·改');
    });

    it('名称字段缺失时追加到 frontmatter 末尾，不破坏其它键', () => {
        const card = ['---', 'tags: [人物]', '当前状态: 正常', '---', '', '正文'].join('\n');
        const updated = updateEntityNameField(card, '新名', '姓名');
        expect(updated).toContain('当前状态: 正常\n姓名: 新名');
        expect(characterFromMarkdown(updated).name).toBe('新名');
    });

    it('无 frontmatter 时在文件头补最小 frontmatter', () => {
        const updated = updateEntityNameField('# 林渊\n\n正文', '新名', '姓名');
        expect(updated.startsWith('---\n姓名: 新名\n---\n\n# 林渊')).toBe(true);
    });
});

describe('updateEntityNameField · BOM / CRLF（AR31）', () => {
    it('BOM + CRLF 人物卡改名后仍只有一段 frontmatter，且仓储读到新名', () => {
        const card = '\uFEFF---\r\n姓名: 林渊\r\n当前状态: 正常\r\n---\r\n\r\n# 林渊\r\n\r\n正文\r\n';
        const updated = updateEntityNameField(card, '新名', '姓名');
        const delimiters = updated
            .split(/\r?\n/)
            .filter(line => line.replace(/^\uFEFF/, '').trim() === '---');
        // 旧实现：BOM 开头失配 → 在原文前再插一段 ---名称--- --- → 4 条分隔线
        expect(delimiters).toHaveLength(2);
        expect(updated.startsWith('\uFEFF---')).toBe(true);
        expect(updated).toContain('姓名: 新名');
        expect(characterFromMarkdown(updated).name).toBe('新名');
    });

    it('CRLF 卡片的行尾风格保持 CRLF', () => {
        const card = '---\r\n姓名: 林渊\r\n---\r\n\r\n正文\r\n';
        const updated = updateEntityNameField(card, '新名', '姓名');
        expect(updated).toContain('\r\n姓名: 新名\r\n');
        // 不能出现「裸 LF」行尾
        expect(/[^\r]\n/.test(updated)).toBe(false);
    });
});

describe('updateEntityNameField · 替换串安全（AR31）', () => {
    it('新名含 $& / $1 时按字面写入，不被当替换模式展开', () => {
        const updated = updateEntityNameField(CHARACTER_CARD, '林$&渊$1', '姓名');
        expect(updated).toContain('姓名: 林$&渊$1');
        expect(characterFromMarkdown(updated).name).toBe('林$&渊$1');
    });
});

describe('entityNameKeyForDir · 名称键唯一真源（AR31）', () => {
    it('人物目录用 姓名，其余实体目录用 名称', () => {
        expect(entityNameKeyForDir(SUBDIR_CHARS)).toBe('姓名');
        expect(entityNameKeyForDir(SUBDIR_FACTIONS)).toBe('名称');
        expect(entityNameKeyForDir(SUBDIR_LOCS)).toBe('名称');
        expect(entityNameKeyForDir(SUBDIR_ITEMS)).toBe('名称');
        // 未知目录保持旧行为（写 名称）
        expect(entityNameKeyForDir('01-世界架构/其它')).toBe('名称');
    });
});
