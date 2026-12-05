/**
 * AR35 回归：实体状态自动同步只写人物状态，且必须如实回报写入/跳过明细
 *
 * 背景：
 * - detectStateChanges 的提示词要求检测六类变化（character/location/prop/relationship/foreshadow/plotNode）；
 * - applyStateChanges/applySingleChange 只按人物卡落盘（history 上仅实现人物），
 *   其余类型与「类型是 character 但项目里没有这张卡」的变更全部静默丢弃；
 * - 界面却按 changes.length 报「已自动更新 N 位角色的状态」，用户以为地点/道具/关系也都更新了。
 *
 * 修复后 applyStateChanges 返回 EntityStateChangeOutcome：applied / unmatchedCharacters / unsupported，
 * 调用方（full-writer 提示、main.ts 日志）按实际写入数如实回报。
 */
import { describe, it, expect } from 'vitest';
import { MockFileSystem } from '@/shared/file-system-port';
import { CharacterRepository } from '@/engine/repository';
import { EntityStateManager } from '@/engine/entity-state-manager';
import { pjCharFile } from '@/shared/paths';

const PROJECT = '测试书';
const CHAR_PATH = pjCharFile(PROJECT, '林渊');
const CARD = [
    '---',
    '姓名: 林渊',
    '当前状态: 正常',
    'entity_status: active',
    '---',
    '',
    '# 林渊',
    '',
    '青云宗外门弟子。',
].join('\n');

function makeManager(fs: MockFileSystem): EntityStateManager {
    const repo = new CharacterRepository(fs, PROJECT, { cacheEnabled: false });
    return new EntityStateManager({
        app: { vault: { getFiles: () => [] } } as never,
        plugin: {} as never,
        aiEngine: {} as never,
        characterRepository: repo,
    });
}

describe('AR35 实体状态自动同步按实际写入回报', () => {
    it('六类变化：只写人物；未匹配人物与非人物类型分别回报，不当成功', async () => {
        const fs = new MockFileSystem();
        fs.setFile(CHAR_PATH, CARD);
        const manager = makeManager(fs);

        const outcome = await manager.applyStateChanges(PROJECT, [
            { entityName: '林渊', newStatus: '左臂中剑，正在养伤', reason: '与遗迹守卫交战', confidence: 0.9, entityType: 'character' },
            { entityName: '未知角色', newStatus: '初次登场', reason: '新人物', confidence: 0.8, entityType: 'character' },
            { entityName: '青云峰', newStatus: '新地点', reason: '进入新地图', confidence: 0.8, entityType: 'location' },
            { entityName: '断魂剑', newStatus: '新道具', reason: '获得宝物', confidence: 0.8, entityType: 'prop' },
            { entityName: '林渊↔苏雪', newStatus: '结盟', reason: '关系转变', confidence: 0.7, entityType: 'relationship' },
            { entityName: '玉佩之谜', newStatus: '新伏笔', reason: '埋下线索', confidence: 0.7, entityType: 'foreshadow' },
            { entityName: '秘境之约', newStatus: '已完成', reason: '节点推进', confidence: 0.9, entityType: 'plotNode' },
        ], 1, '第1章');

        expect(outcome.applied).toEqual(['林渊']);
        expect(outcome.unmatchedCharacters).toEqual(['未知角色']);
        expect(outcome.unsupported.map(item => `${item.entityType}:${item.entityName}`)).toEqual([
            'location:青云峰',
            'prop:断魂剑',
            'relationship:林渊↔苏雪',
            'foreshadow:玉佩之谜',
            'plotNode:秘境之约',
        ]);

        const saved = await fs.read(CHAR_PATH);
        expect(saved).toContain('左臂中剑，正在养伤');
        // 地点/道具名不得被当成人物名写进人物卡
        expect(saved).not.toContain('青云峰');
        expect(saved).not.toContain('断魂剑');
    });

    it('非人物类型即使与人物卡同名，也不得改写人物卡', async () => {
        const fs = new MockFileSystem();
        fs.setFile(CHAR_PATH, CARD);
        const manager = makeManager(fs);

        const outcome = await manager.applyStateChanges(PROJECT, [
            { entityName: '林渊', newStatus: '新地点', reason: '地名与角色同名', confidence: 0.8, entityType: 'location' },
        ], 1, '第1章');

        expect(outcome.applied).toEqual([]);
        expect(outcome.unsupported).toHaveLength(1);
        const saved = await fs.read(CHAR_PATH);
        expect(saved).toContain('当前状态: 正常');
        expect(saved).not.toContain('新地点');
    });

    it('缺省 entityType 视为 character（向后兼容旧检测结果）', async () => {
        const fs = new MockFileSystem();
        fs.setFile(CHAR_PATH, CARD);
        const manager = makeManager(fs);

        const outcome = await manager.applyStateChanges(PROJECT, [
            { entityName: '林渊', newStatus: '突破至筑基', reason: '闭关', confidence: 0.9 },
        ], 2, '第2章');

        expect(outcome.applied).toEqual(['林渊']);
        expect(outcome.unmatchedCharacters).toEqual([]);
        expect(outcome.unsupported).toEqual([]);
        const saved = await fs.read(CHAR_PATH);
        expect(saved).toContain('突破至筑基');
    });
});
