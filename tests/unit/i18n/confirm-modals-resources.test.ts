/**
 * confirm-modals-resources.test.ts — 场景确认/操作确认弹窗双语资源
 *
 * 两类确认弹窗此前硬编码中文（场景确认 47 条、操作确认 11 条），
 * 这里锁中文逐字保留、英文插值可用。
 */
import { describe, expect, it } from 'vitest';
import { t, translate } from '../../../i18n';

describe('sceneConfirm 中文文案', () => {
    it('入口/断点恢复', () => {
        expect(t('sceneConfirm.title')).toBe('🎬 场景确认式生成');
        expect(t('sceneConfirm.start')).toBe('▶ 开始逐场景生成');
        expect(t('sceneConfirm.resumeHint', { total: 3, done: 2, pending: 1 }))
            .toBe('💾 检测到本章 3 个场景断点（2 个已确认完成，1 个待重新生成）。');
        expect(t('sceneConfirm.sceneLabel', { n: 2 })).toBe('场景 2');
    });

    it('逐场决策与结果', () => {
        expect(t('sceneConfirm.sceneHeading', { n: 1, suffix: t('sceneConfirm.sceneNameSuffix', { name: '雨夜' }) }))
            .toBe('🤖 场景 1：雨夜');
        expect(t('sceneConfirm.conflict', { list: 'A；B' })).toBe('⚠️ 冲突提示：A；B');
        expect(t('sceneConfirm.beatMissing', { list: '有缺失' })).toBe('⚠️ 必做剧情未覆盖：有缺失');
        expect(t('sceneConfirm.doneAll')).toBe('✅ 全部场景生成完成');
        expect(t('sceneConfirm.completedCount', { count: 3 })).toBe('已完成 3 个场景');
        expect(t('sceneConfirm.failedTitle', { count: 2 })).toBe('失败场景（2）');
        expect(t('sceneConfirm.failedLine', { n: 2, nameSuffix: '（雨夜）', error: '超时' }))
            .toBe('场景 2（雨夜）：超时');
    });

    it('写回正文', () => {
        expect(t('sceneConfirm.writtenNotice', { path: '书/第1章.md', words: 1200 }))
            .toBe('已写入正文：书/第1章.md（1200 字）');
        expect(t('sceneConfirm.writeFailed', { error: '磁盘满' })).toBe('写入正文失败：磁盘满');
    });
});

describe('operationConfirm 中文文案', () => {
    it('预估时间与步骤', () => {
        expect(t('operationConfirm.eta', { eta: '2 分钟' })).toBe('预估时间：2 分钟');
        expect(t('operationConfirm.steps')).toBe('将执行以下步骤：');
        expect(t('operationConfirm.remember')).toBe('不再提示此操作');
        expect(t('operationConfirm.seconds', { n: 30 })).toBe('30 秒');
        expect(t('operationConfirm.minutes', { n: 2 })).toBe('2 分钟');
        expect(t('operationConfirm.minutesSeconds', { m: 2, s: 5 })).toBe('2 分 5 秒');
    });
});

describe('确认弹窗英文资源', () => {
    it('场景确认插值', () => {
        expect(translate('en-US', 'sceneConfirm.title')).toBe('🎬 Scene-by-scene generation');
        expect(translate('en-US', 'sceneConfirm.resumeHint', { total: 3, done: 2, pending: 1 }))
            .toContain('3 scene checkpoint');
        expect(translate('en-US', 'sceneConfirm.failedLine', { n: 2, nameSuffix: ' (Rain)', error: 'timeout' }))
            .toBe('Scene 2 (Rain): timeout');
        expect(translate('en-US', 'sceneConfirm.writtenNotice', { path: 'a.md', words: 12 }))
            .toBe('Written to chapter body: a.md (12 words)');
    });

    it('操作确认插值', () => {
        expect(translate('en-US', 'operationConfirm.eta', { eta: '2 min' })).toBe('Estimated time: 2 min');
        expect(translate('en-US', 'operationConfirm.minutesSeconds', { m: 2, s: 5 })).toBe('2 min 5s');
    });
});
