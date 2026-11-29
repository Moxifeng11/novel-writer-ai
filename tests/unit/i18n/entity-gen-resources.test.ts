/**
 * entity-gen-resources.test.ts — 地点/势力/物品生成弹窗（entityGen.*）双语资源
 *
 * 三个弹窗此前是同一套硬编码中文；迁到 entityGen 后锁两件事：
 * 中文文案逐字保留（含 emoji 与多行占位），英文插值与实体标签可用。
 */
import { describe, expect, it } from 'vitest';
import { t, translate } from '../../../i18n';

describe('entityGen 中文文案（逐字保留）', () => {
    it('三类标题/管理入口/生成按钮', () => {
        expect(t('entityGen.location.title')).toBe('📍 生成地点');
        expect(t('entityGen.faction.title')).toBe('🏰 生成势力');
        expect(t('entityGen.item.title')).toBe('⚔️ 生成物品功法');
        expect(t('entityGen.location.manageLabel')).toBe('📍 地点');
        expect(t('entityGen.faction.manageLabel')).toBe('🏰 势力');
        expect(t('entityGen.item.manageLabel')).toBe('⚔️ 物品功法');
        expect(t('entityGen.location.generate')).toBe('🚀 批量生成地点');
        expect(t('entityGen.faction.generate')).toBe('🚀 批量生成势力');
        expect(t('entityGen.item.generate')).toBe('🚀 批量生成物品功法');
    });

    it('共用表单/管理面板', () => {
        expect(t('entityGen.common.nameLabel')).toBe('实体名称（逗号分隔，留空由 AI 自动命名）：');
        expect(t('entityGen.common.countHint')).toBe('（AI 自动命名，1-20 个）');
        expect(t('entityGen.common.managementTitle')).toBe('📋 生成结果管理');
        expect(t('entityGen.common.rename')).toBe('✏️ 改名');
        expect(t('entityGen.common.editIdle')).toBe('📝 编辑');
        expect(t('entityGen.common.empty')).toBe('(空)');
        expect(t('entityGen.common.saveCount', { count: 3, label: '地点' })).toBe('💾 保存 3 个地点');
        expect(t('entityGen.common.pendingSave', { active: 4 })).toBe('4 待保存');
        expect(t('entityGen.common.deletedSuffix', { count: 1 })).toBe(' / 1 已删除');
    });

    it('进度与失败提示', () => {
        expect(t('entityGen.common.generating', { count: 2, label: '势力', model: 'doubao' }))
            .toBe('⏳ 正在生成 2 个势力（模型：doubao）...');
        expect(t('entityGen.common.preparing', { model: 'doubao' })).toBe('⏳ 准备中...（模型：doubao）');
        expect(t('entityGen.common.creating', { model: 'doubao' })).toBe('⏳ AI 正在批量创作中...（模型：doubao）');
        expect(t('entityGen.common.aiFailed', { message: 'boom' })).toBe('❌ AI调用失败: boom');
        expect(t('entityGen.location.showProgress', { model: 'doubao' })).toBe('⏳ 正在生成地点...（模型：doubao）');
        expect(t('entityGen.item.showProgress', { model: 'doubao' })).toBe('⏳ 正在生成物品功法...（模型：doubao）');
    });

    it('前期提示与多行占位符保留换行与序号', () => {
        const hint = t('entityGen.location.earlyStageHint');
        expect(hint).toContain('【前期内容提示】');
        expect(hint).toContain('1. 每个地点有清晰的地理定位和核心功能');
        expect(hint.endsWith('\n\n')).toBe(true);
        expect(t('entityGen.faction.promptPlaceholder')).toContain('留空则由 AI 根据世界观自由发挥');
        expect(t('entityGen.item.promptPlaceholder').startsWith('例如：')).toBe(true);
        expect(t('entityGen.item.entityName', { name: '星辰剑' })).toBe('⚔️ 星辰剑');
    });
});

describe('entityGen 英文资源', () => {
    it('三类标签与插值', () => {
        expect(translate('en-US', 'entityGen.location.title')).toBe('📍 Generate locations');
        expect(translate('en-US', 'entityGen.faction.title')).toBe('🏰 Generate factions');
        expect(translate('en-US', 'entityGen.item.title')).toBe('⚔️ Generate items & techniques');
        expect(translate('en-US', 'entityGen.common.generating', { count: 2, label: 'factions', model: 'doubao' }))
            .toBe('⏳ Generating 2 factions (model: doubao)...');
        expect(translate('en-US', 'entityGen.common.saveCount', { count: 3, label: 'items & techniques' }))
            .toBe('💾 Save 3 items & techniques');
        expect(translate('en-US', 'entityGen.common.pendingSave', { active: 4 })).toBe('4 to save');
        expect(translate('en-US', 'entityGen.common.deletedSuffix', { count: 1 })).toBe(' / 1 deleted');
    });

    it('多行占位符与前期提示已英文化', () => {
        const placeholder = translate('en-US', 'entityGen.faction.promptPlaceholder');
        expect(placeholder.startsWith('For example:')).toBe(true);
        expect(placeholder).toContain('Leave blank');
        expect(translate('en-US', 'entityGen.item.earlyStageHint')).toContain('【Early-stage content guidance】');
        expect(translate('en-US', 'entityGen.item.showProgress', { model: 'doubao' }))
            .toBe('⏳ Generating items & techniques... (model: doubao)');
    });
});
