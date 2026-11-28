/**
 * distill-backflow-plan.ts — 云笔协议 v2 → 本仓权威数据的变更计划（纯函数）
 *
 * 只做映射，不读盘/写盘。服务层拿到计划后统一走写锁/事务。
 *
 * 映射原则：
 * - EL 的「状态变化」拆成人物连续性字段（伤势/持有物品/当前位置/已知信息）
 * - PE 的经历/心理变化追加到人物「已知信息」「当前情绪」
 * - PI 的每一条变动追加到人物「持有物品」（保留变动类型与章名，不伪造数量）
 * - OL/OLU → 承诺账本（新增/按 ID 改状态）
 * - DT/T → 时间线看板
 * - CR → 关系变更待确认队列（定性描述映射小增量，不直接改权威关系数值）
 */
import type { DistillProtocolResult } from '@/shared/distill-protocol';
import { qualitativeDeltas, type PendingRelationshipChange } from './relationship-change-queue';

/** 可追加的人物连续性字段 */
export type DistillContinuityField = '已知信息' | '伤势' | '持有物品' | '当前位置' | '当前情绪';

/** 人物字段追加 */
export interface DistillCharacterUpdate {
    name: string;
    field: DistillContinuityField;
    value: string;
}

/** 时间线事件 */
export interface DistillTimelineInput {
    name: string;
    time: string;
    location: string;
    involved: string[];
    importance: 'low' | 'medium' | 'high';
    impact: string;
}

/** 新增承诺 */
export interface DistillPromiseOpen {
    type: '角色承诺' | '读者问题' | '悬念' | '约定' | '威胁' | '其他';
    content: string;
    expectedChapter: string;
    deadlineChapter: number | null;
    priority: string;
}

/** 承诺状态更新（按承诺账本 ID） */
export interface DistillPromiseUpdate {
    id: number;
    status: 'resolved' | 'dropped' | 'advanced';
    note: string;
}

/** 关系变更待确认项 */
export interface DistillRelationshipQueueItem {
    charA: string;
    charB: string;
    dimension: PendingRelationshipChange['dimension'];
    delta: number;
    reason: string;
}

/** 蒸馏回流计划 */
export interface DistillBackflowPlan {
    characterUpdates: DistillCharacterUpdate[];
    promisesToOpen: DistillPromiseOpen[];
    promiseUpdates: DistillPromiseUpdate[];
    timelineEvents: DistillTimelineInput[];
    relationshipQueue: DistillRelationshipQueueItem[];
}

/**
 * 构建回写计划。
 *
 * @param protocol - 协议解析结果
 * @param chapterNum - 章号
 * @param chapterName - 章名
 * @param protagonistName - 主角名（EL 状态变化的目标；空则跳过 EL 人物写入）
 * @returns 回写计划
 * @example
 * const plan = buildDistillBackflowPlan(result, 5, '第5章', '林昭');
 */
export function buildDistillBackflowPlan(
    protocol: DistillProtocolResult,
    chapterNum: number,
    chapterName: string,
    protagonistName = '',
): DistillBackflowPlan {
    const plan: DistillBackflowPlan = {
        characterUpdates: [],
        promisesToOpen: [],
        promiseUpdates: [],
        timelineEvents: [],
        relationshipQueue: [],
    };
    const addCharacter = (name: string, field: DistillContinuityField, value: string): void => {
        const target = String(name ?? '').trim();
        const text = String(value ?? '').trim();
        if (!target || !text) return;
        if (plan.characterUpdates.some((item) => item.name === target && item.field === field && item.value === text)) return;
        plan.characterUpdates.push({ name: target, field, value: text });
    };

    // EL → 主角连续性
    const el = protocol.EL列表[0];
    if (el && protagonistName) {
        for (const item of splitStateChanges(el.状态变化)) {
            const field = continuityFieldOf(item.dimension);
            addCharacter(protagonistName, field, field === '已知信息' ? `${item.dimension}：${item.content}` : item.content);
        }
        if (el.心理变化 && el.心理变化 !== '无') addCharacter(protagonistName, '当前情绪', el.心理变化);
        if (el.能力变化 && el.能力变化 !== '无') addCharacter(protagonistName, '已知信息', `能力变化：${el.能力变化}`);
    }

    // PE → 角色经历
    for (const item of protocol.PE列表) {
        if (item.经历事件) addCharacter(item.角色, '已知信息', `经历：${item.经历事件.slice(0, 160)}`);
        if (item.心理变化 && item.心理变化 !== '无') addCharacter(item.角色, '当前情绪', item.心理变化);
    }

    // PI → 持有物品（保留变动类型，不伪造数量）
    for (const item of protocol.PI列表) {
        const amount = item.数量 && item.数量 !== '1' ? `×${item.数量}` : '';
        addCharacter(item.角色, '持有物品', `${item.物品}（${chapterName} ${item.变动类型}${amount}）`);
    }

    // OL/OLU → 承诺账本
    for (const item of protocol.OL列表) {
        if (!item.内容) continue;
        plan.promisesToOpen.push({
            type: promiseTypeOf(item.类型),
            content: item.内容,
            expectedChapter: normalizeChapterLabel(item.预计兑现章),
            deadlineChapter: item.截止章,
            priority: item.优先级,
        });
    }
    for (const item of protocol.OLU列表) {
        const status = item.新状态 === '已兑现' ? 'resolved' : item.新状态 === '已爽约' ? 'dropped' : 'advanced';
        plan.promiseUpdates.push({ id: item.OL编号, status, note: item.兑现描述 });
    }

    // DT/T → 时间线
    const location = protocol.场景脚本列表[0]?.地点 || '';
    const involved = protocol.场景脚本列表[0]?.人物 || [];
    const importance = importanceOf(protocol.EI?.重要度);
    for (const event of protocol.DT列表) {
        plan.timelineEvents.push({
            name: event.事件标题 || `第${chapterNum}章 ${event.事件类型 || '事件'}`,
            time: `${event.起始日期}${event.起始时段 && event.起始时段 !== '全天' ? ` ${event.起始时段}` : ''}`,
            location,
            involved,
            importance,
            impact: event.日期依据 || event.事件类型 || '',
        });
    }
    if (plan.timelineEvents.length === 0) {
        for (const anchor of protocol.T列表) {
            if (!anchor.时间锚点描述) continue;
            plan.timelineEvents.push({
                name: `第${chapterNum}章 ${anchor.时间锚点描述}`.slice(0, 60),
                time: anchor.时间锚点描述,
                location,
                involved,
                importance,
                impact: '',
            });
        }
    }

    // CR → 关系状态（定性 → 小增量；未命中的显式关系变化给 trust +1 兜底）
    for (const item of protocol.CR列表) {
        if (!item.角色A || !item.角色B) continue;
        const reason = `${item.关系类型}${item.变化说明 ? `：${item.变化说明}` : ''}`.slice(0, 120);
        const deltas = qualitativeDeltas(`${item.关系类型} ${item.变化说明}`);
        if (deltas.length === 0) {
            deltas.push({ dimension: 'trust', delta: 1 });
        }
        for (const delta of deltas) {
            plan.relationshipQueue.push({
                charA: item.角色A,
                charB: item.角色B,
                dimension: delta.dimension,
                delta: delta.delta,
                reason,
            });
        }
    }

    return plan;
}

/** 把「状态变化」拆成维度对 */
function splitStateChanges(text: string): Array<{ dimension: string; content: string }> {
    const out: Array<{ dimension: string; content: string }> = [];
    for (const part of String(text ?? '').split(/[;；]/)) {
        const match = part.trim().match(/^([^:：]+)[:：](.+)$/);
        if (!match) continue;
        out.push({ dimension: match[1].trim(), content: match[2].trim() });
    }
    return out;
}

/** 维度 → 人物字段 */
function continuityFieldOf(dimension: string): DistillContinuityField {
    if (/伤|疲劳|中毒|醉酒/.test(dimension)) return '伤势';
    if (/物品|随身/.test(dimension)) return '持有物品';
    if (/位置|地点/.test(dimension)) return '当前位置';
    if (/情绪|心理/.test(dimension)) return '当前情绪';
    return '已知信息';
}

/** OL 类型 → 承诺账本类型 */
function promiseTypeOf(type: string): DistillPromiseOpen['type'] {
    if (type.includes('约定')) return '约定';
    if (type.includes('威胁')) return '威胁';
    if (type.includes('悬念') || type.includes('疑问')) return '悬念';
    if (type.includes('承诺')) return '角色承诺';
    if (type.includes('读者')) return '读者问题';
    return '其他';
}

/** 数字章号 → 「第N章」 */
function normalizeChapterLabel(value: string): string {
    const text = String(value ?? '').trim();
    if (!text) return '';
    if (/第\d+章/.test(text)) return text;
    if (/^\d+$/.test(text)) return `第${text}章`;
    return text;
}

/** EI → 时间线重要度 */
function importanceOf(value: string | undefined): 'low' | 'medium' | 'high' {
    const text = String(value ?? '').toUpperCase();
    if (text === 'S' || text === 'A') return 'high';
    if (text === 'B') return 'medium';
    return 'low';
}
