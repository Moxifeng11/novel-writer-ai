/**
 * AR35 回归：实体状态自动更新提示按实际写入数报，不按检测条数报
 *
 * 旧实现：new Notice(`✅ 已自动更新 ${changes.length} 位角色的状态`)——
 * changes 含地点/道具/关系/伏笔/节点，实际只写人物，甚至一条都没写也报「已更新」。
 */
import { describe, it, expect } from 'vitest';
import { buildEntityStateNotice } from '@/ui/full-writer/entity-state-notice';

describe('AR35 实体状态提示按实际写入回报', () => {
    it('有写入时按实际写入数报，并列出跳过数', () => {
        const notice = buildEntityStateNotice({
            applied: ['林渊', '苏雪'],
            unmatchedCharacters: ['未知角色'],
            unsupported: [{ entityName: '青云峰', entityType: 'location' }],
        }, 4);

        expect(notice.warning).toBe(false);
        expect(notice.message).toContain('已自动更新 2 位角色');
        expect(notice.message).toContain('2 项变化未自动写入');
    });

    it('一条都没写入时给警告，不得报「已自动更新」', () => {
        const notice = buildEntityStateNotice({
            applied: [],
            unmatchedCharacters: ['未知角色'],
            unsupported: [{ entityName: '青云峰', entityType: 'location' }],
        }, 2);

        expect(notice.warning).toBe(true);
        expect(notice.message).not.toContain('已自动更新');
        expect(notice.message).toContain('2 项');
    });
});
