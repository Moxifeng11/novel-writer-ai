/**
 * distill-backflow-plan — 协议 v2 → 权威数据变更计划（纯函数）
 *
 * 验收：EL 状态拆字段、PI 保留变动类型、OL/OLU、DT、CR 定性增量都正确映射。
 */
import { describe, it, expect } from 'vitest';
import { parseDistillProtocol } from '../../../shared/distill-protocol';
import { buildDistillBackflowPlan } from '../../../engine/distill-backflow-plan';

const RAW = [
    'SC|1|山门|1|林昭|清晨',
    '- 林昭拒绝缴械',
    'EL|林昭在山门拒绝缴械，章末仍在山门。|无|从犹豫转为坚定|无|伤势/疲劳:右手擦伤;财务现状:现金23元;随身物品:断剑;位置:山门|老道士：守门人',
    'PE|老道士|放林昭进门|心生疑虑',
    'PI|林昭|断剑|获得|1|随身携带',
    'PI|林昭|现金|消耗|30|买路钱',
    'CR|林昭|老道士|师徒|老道士收她为徒',
    'OL|悬念|老道士为何说她来早了|林昭|15|18|高',
    'EI|A|10|本章推进主线',
    'OLU|12|已兑现|林昭进门',
    'DT|公元-2-4-17|公元-2-4-17|清晨|清晨|对话|高|山门对峙|清晨山门',
    '[蒸馏完毕]',
].join('\n');

describe('buildDistillBackflowPlan', () => {
    it('EL 状态拆成人物连续性字段', () => {
        const plan = buildDistillBackflowPlan(parseDistillProtocol(RAW), 3, '第3章', '林昭');
        const fields = plan.characterUpdates.filter((item) => item.name === '林昭');
        expect(fields.some((item) => item.field === '伤势' && item.value.includes('右手擦伤'))).toBe(true);
        expect(fields.some((item) => item.field === '已知信息' && item.value.includes('财务现状'))).toBe(true);
        expect(fields.some((item) => item.field === '持有物品' && item.value.includes('断剑'))).toBe(true);
        expect(fields.some((item) => item.field === '当前位置' && item.value === '山门')).toBe(true);
        expect(fields.some((item) => item.field === '当前情绪' && item.value.includes('坚定'))).toBe(true);
    });

    it('PE/PI 映射到对应角色', () => {
        const plan = buildDistillBackflowPlan(parseDistillProtocol(RAW), 3, '第3章', '林昭');
        expect(plan.characterUpdates.some((item) => item.name === '老道士' && item.field === '已知信息')).toBe(true);
        expect(plan.characterUpdates.some((item) => item.name === '林昭' && item.value.includes('断剑（第3章 获得）'))).toBe(true);
        expect(plan.characterUpdates.some((item) => item.name === '林昭' && item.value.includes('现金（第3章 消耗×30）'))).toBe(true);
    });

    it('OL/OLU/DT/CR 映射', () => {
        const plan = buildDistillBackflowPlan(parseDistillProtocol(RAW), 3, '第3章', '林昭');
        expect(plan.promisesToOpen[0]).toMatchObject({ type: '悬念', expectedChapter: '第15章', deadlineChapter: 18 });
        expect(plan.promiseUpdates[0]).toMatchObject({ id: 12, status: 'resolved' });
        expect(plan.timelineEvents[0]).toMatchObject({ name: '山门对峙', time: '公元-2-4-17 清晨', importance: 'high' });
        expect(plan.relationshipQueue.some((item) => item.dimension === 'trust' && item.delta > 0)).toBe(true);
    });

    it('没有主角名时跳过 EL 人物写入，但 PE/PI 仍工作', () => {
        const plan = buildDistillBackflowPlan(parseDistillProtocol(RAW), 3, '第3章', '');
        expect(plan.characterUpdates.some((item) => item.name === '林昭' && item.field === '伤势')).toBe(false);
        expect(plan.characterUpdates.some((item) => item.name === '老道士')).toBe(true);
    });
});
