/**
 * AR23 回归：实体卡 frontmatter 的 CRLF/BOM 兼容与仓储写回
 *
 * 背景：
 * 1) shared/entity-models.ts#buildBaseEntity 用 LF-only 正则剥 frontmatter，
 *    CRLF/BOM 卡片的 body 会保留整段 YAML；仓储层 characterToMarkdown 又把 body
 *    原样写回，一旦仓储写回路径生效就会在卡片正文里留下第二段 frontmatter。
 * 2) EntityStateManager.updateCharacterWithStateChange 用 char.toJSON() 重建 Character，
 *    值对象（Frontmatter / EntityStatus）被降级成普通对象/字符串，repo.save 序列化必抛
 *    「character.frontmatter.toObject is not a function」，异常被 catch 吞掉后静默回退直写文件；
 *    仓储缓存不失效（TTL 5 分钟），后续上下文/一致性审核读到旧状态。
 *
 * 使用路径：full-writer 实体状态同步 / 命令面板「同步实体状态」
 * → EntityStateManager.applyStateChanges → CharacterRepository.save → EntityFactory.characterToMarkdown。
 */

import { describe, it, expect } from 'vitest';
import { MockFileSystem } from '@/shared/file-system-port';
import { CharacterRepository } from '@/engine/repository';
import { EntityFactory } from '@/engine/repository/domain/serializers';
import { EntityStateManager } from '@/engine/entity-state-manager';
import { pjCharFile, pjFactionFile, pjLocFile, pjItemFile } from '@/shared/paths';

const PROJECT = '测试书';
const CHAR_PATH = pjCharFile(PROJECT, '林渊');

function crlf(...rows: string[]): string {
    return rows.join('\r\n');
}

const CRLF_CARD = crlf(
    '---',
    '姓名: 林渊',
    '当前状态: 正常',
    'entity_status: active',
    '自定义字段: 保留我',
    '---',
    '',
    '# 林渊',
    '',
    '青云宗外门弟子，剑法凌厉。',
);

const BOM_LF_CARD = '\uFEFF' + [
    '---',
    '姓名: 林渊',
    '当前状态: 正常',
    '---',
    '',
    '# 林渊',
    '',
    '青云宗外门弟子。',
].join('\n');

function countFrontmatterDelimiters(markdown: string): number {
    return markdown.split(/\r?\n/).filter(line => line.trim() === '---').length;
}

describe('AR23 CRLF/BOM 实体卡 body 不得残留 frontmatter', () => {
    it('CRLF 人物卡：body 只含正文', () => {
        const char = EntityFactory.characterFromMarkdown(CRLF_CARD, CHAR_PATH);
        expect(char.body).not.toContain('姓名:');
        expect(char.body).not.toContain('当前状态:');
        expect(char.body).not.toContain('---');
        expect(char.body).toContain('青云宗外门弟子');
    });

    it('BOM + LF 人物卡：body 只含正文', () => {
        const char = EntityFactory.characterFromMarkdown(BOM_LF_CARD, CHAR_PATH);
        expect(char.body).not.toContain('姓名:');
        expect(char.body).not.toContain('---');
        expect(char.body).toContain('青云宗外门弟子');
    });

    it('势力 / 地点 / 物品卡同路径（共用 buildBaseEntity）', () => {
        const faction = EntityFactory.factionFromMarkdown(
            crlf('---', '名称: 青云宗', '---', '', '正道魁首。'),
            pjFactionFile(PROJECT, '青云宗'),
        );
        const location = EntityFactory.locationFromMarkdown(
            crlf('---', '名称: 青云峰', '---', '', '主峰。'),
            pjLocFile(PROJECT, '青云峰'),
        );
        const item = EntityFactory.itemFromMarkdown(
            crlf('---', '名称: 青锋剑', '---', '', '二品法宝。'),
            pjItemFile(PROJECT, '青锋剑'),
        );
        for (const entity of [faction, location, item]) {
            expect(entity.body).not.toContain('名称:');
            expect(entity.body).not.toContain('---');
        }
    });

    it('LF 人物卡行为不变（正文正常保留）', () => {
        const lfCard = CRLF_CARD.replace(/\r\n/g, '\n');
        const char = EntityFactory.characterFromMarkdown(lfCard, CHAR_PATH);
        expect(char.body).toBe('# 林渊\n\n青云宗外门弟子，剑法凌厉。');
    });
});

describe('AR23 状态同步写回：走仓储路径且不产生第二段 frontmatter', () => {
    it('CRLF 人物卡 applyStateChanges 后文件更新且只有一个 frontmatter 块', async () => {
        const fs = new MockFileSystem();
        fs.setFile(CHAR_PATH, CRLF_CARD);

        const repo = new CharacterRepository(fs, PROJECT, { cacheEnabled: false });
        const manager = new EntityStateManager({
            app: { vault: { getFiles: () => [] } } as never,
            plugin: {} as never,
            aiEngine: {} as never,
            characterRepository: repo,
        });

        await manager.applyStateChanges(
            PROJECT,
            [{
                entityName: '林渊',
                newStatus: '左臂中剑，正在养伤',
                reason: '与遗迹守卫交战',
                confidence: 0.9,
                entityType: 'character',
            }],
            1,
            '第1章',
        );

        const perf = manager.getRepositoryPerfStats();
        expect(perf.writeHits).toBe(1);
        expect(perf.writeMisses).toBe(0);

        const saved = await fs.read(CHAR_PATH);
        // 唯一 frontmatter 块 = 两条分隔线；出现 3+ 条说明旧 YAML 被写进正文
        expect(countFrontmatterDelimiters(saved)).toBe(2);
        expect(saved.match(/^当前状态:/gm) ?? []).toHaveLength(1);
        expect(saved).toContain('左臂中剑，正在养伤');
        expect(saved).toContain('entity_last_changed_reason: 与遗迹守卫交战');
        // 仓储序列化不得丢卡片上的自定义 frontmatter 字段
        expect(saved).toContain('自定义字段: 保留我');
        expect(saved).toContain('青云宗外门弟子，剑法凌厉。');
        expect(saved).not.toContain('entity_status: active\r\n---\r\n');
    });
});
