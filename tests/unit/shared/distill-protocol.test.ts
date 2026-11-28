/**
 * distill-protocol — 云笔运行时协议 v2 解析（切片4a）
 *
 * 验收：
 * ① SC/EL/PE/PI/CR/CF/T/OL/EI/OLU/DT/DL 全行解析
 * ② 最低有效 = SC + EL；EL 占位行/非法 PI 有告警
 * ③ 哨兵与截断检测符合运行时规则
 * ④ 正文剥离只在确实存在协议块时发生（安全阀）
 */
import { describe, it, expect } from 'vitest';
import {
    DISTILL_PROTOCOL_SENTINEL,
    buildDistillProtocolPrompt,
    detectDistillTruncation,
    parseDistillProtocol,
    protocolKindOf,
    splitDistillProtocol,
} from '../../../shared/distill-protocol';

const SAMPLE = [
    'SC|1|钻井迷宫|1|楚河|深夜',
    '- 楚河接入加密隧道，抓取微虫洞算法优化包',
    '- 楚河:「靠，真成了」',
    '- 关键道具/伤势/状态变化：右臂结痂',
    'SC|2|钻井迷宫|0|楚河、R2|深夜',
    '- 旁白叙述另一支队伍',
    'EL|楚河在钻井迷宫抓取微虫洞算法包并成功挂载，右臂结痂，章末仍在钻井迷宫。|剑谱线索可能相关|从谨慎转为兴奋|无|伤势/疲劳:右臂结痂;财务现状:现金23元;随身物品:终端/扳手;位置:钻井迷宫|R2：新出现的观察者',
    'PE|楚河|获得微虫洞APP|兴奋',
    'PI|楚河|微虫洞APP|获得|1|暗网抓包',
    'PI|楚河|现金|消耗|30|购买算力',
    'CR|楚河|R2|互相试探|R2在暗处观察',
    'CF|钻井迷宫|战斗|算力过载',
    'T|深夜至一周后',
    'OL|悬念|R2的真实身份|R2|15|18|高',
    'EI|A|10|本章推进主线',
    'OLU|12|已兑现|R2现身',
    'DT|公元-2-4-17|公元-2-4-18|深夜|深夜|战斗|高|抓包点突围|正文提到深夜至一周后',
    'DL|楚河:「靠，真成了|楚河',
    DISTILL_PROTOCOL_SENTINEL,
].join('\n');

describe('云笔协议 v2 解析', () => {
    it('全行解析 + 最低有效', () => {
        const result = parseDistillProtocol(SAMPLE);
        expect(result.是否有效).toBe(true);
        expect(result.场景脚本列表).toHaveLength(2);
        expect(result.场景脚本列表[0]).toMatchObject({ 地点: '钻井迷宫', 主角是否在场: 1, 人物: ['楚河'] });
        expect(result.场景脚本列表[0].对话).toContain('楚河:「靠，真成了」');
        expect(result.场景脚本列表[1]).toMatchObject({ 主角是否在场: 0, 人物: ['楚河', 'R2'] });

        expect(result.EL列表[0].已经历事件线).toContain('微虫洞算法包');
        expect(result.EL列表[0].状态变化).toContain('右臂结痂');
        expect(result.PE列表[0].角色).toBe('楚河');
        expect(result.PI列表).toHaveLength(2);
        expect(result.PI列表[0]).toMatchObject({ 物品: '微虫洞APP', 变动类型: '获得', 数量: '1' });
        expect(result.CR列表[0].关系类型).toBe('互相试探');
        expect(result.CF列表[0].地点).toBe('钻井迷宫');
        expect(result.T列表[0].时间锚点描述).toBe('深夜至一周后');
        expect(result.OL列表[0]).toMatchObject({ 类型: '悬念', 截止章: 18, 优先级: '高' });
        expect(result.EI).toMatchObject({ 重要度: 'A', 半衰期: 10 });
        expect(result.OLU列表[0]).toMatchObject({ OL编号: 12, 新状态: '已兑现' });
        expect(result.DT列表[0]).toMatchObject({ 起始日期: '公元-2-4-17', 结束日期: '公元-2-4-18' });
        expect(result.DL列表[0]).toMatchObject({ 角色: '楚河' });
    });

    it('缺 SC 或 EL 时无效，并给出告警', () => {
        expect(parseDistillProtocol('SC|1|山门|1|林昭|清晨\n- 拔剑').是否有效).toBe(false);
        const onlyEl = parseDistillProtocol('EL|事件|无|紧张|无|无|师兄');
        expect(onlyEl.是否有效).toBe(false);
        expect(onlyEl.告警.some((item) => item.includes('缺少 SC'))).toBe(true);
    });

    it('EL 占位行 / PI 非法变动类型有告警', () => {
        const result = parseDistillProtocol([
            'SC|1|山门|1|林昭|清晨',
            '- 拔剑',
            'EL|已经历事件线|重要备注|心理变化|能力变化|状态变化|重要人物摘要',
            'PI|林昭|剑|抢走|1|不明',
            'PI|林昭|剑|获得|三把|战利品',
        ].join('\n'));
        expect(result.告警.some((item) => item.includes('EL 行疑似把字段名'))).toBe(true);
        expect(result.告警.some((item) => item.includes('PI 变动类型不合法'))).toBe(true);
        expect(result.告警.some((item) => item.includes('PI 数量不是阿拉伯数字'))).toBe(true);
    });
});

describe('哨兵与截断检测', () => {
    it('哨兵命中 + finish_reason=length → 截断', () => {
        expect(detectDistillTruncation(SAMPLE, 'stop').哨兵命中).toBe(true);
        const truncated = detectDistillTruncation('SC|1|山门|1|林昭|清晨\n- 拔剑', 'length');
        expect(truncated.是否截断).toBe(true);
        expect(truncated.截断原因).toContain('length');
    });

    it('缺哨兵是弱信号，不单独判截断', () => {
        const info = detectDistillTruncation('SC|1|山门|1|林昭|清晨\n- 拔剑\nEL|入山|无|紧张|无|无|师兄', 'stop');
        expect(info.哨兵命中).toBe(false);
        expect(info.是否截断).toBe(false);
        expect(info.截断原因).toContain('弱信号');
    });

    it('末行协议 tag 未闭合 → 截断', () => {
        const info = detectDistillTruncation('SC|1|山门|1|林昭|清晨\n- 拔剑\nEL|入山', 'stop');
        expect(info.末行是否未闭合).toBe(true);
        expect(info.是否截断).toBe(true);
    });
});

describe('正文剥离与提示词', () => {
    it('协议块前的正文保留，块整体剥离', () => {
        const raw = `他收回剑，走进雨里。\n\n${SAMPLE}`;
        const split = splitDistillProtocol(raw);
        expect(split.stripped).toBe(true);
        expect(split.body).toContain('他收回剑');
        expect(split.body).not.toContain('SC|');
        expect(split.result.是否有效).toBe(true);
    });

    it('普通散文里的 T| 行不被误摘（安全阀）', () => {
        const raw = '他写下三行笔记：\nT|这行是正文\nDL|这行也是正文';
        const split = splitDistillProtocol(raw);
        expect(split.stripped).toBe(false);
        expect(split.body).toContain('T|这行是正文');
    });

    it('提示词包含项目背景/历法/角色表/前章场景/正文', () => {
        const { system, user } = buildDistillProtocolPrompt({
            正文: '正文内容',
            项目背景: '世界观：科幻',
            历法上下文: '一年12月',
            角色名册: '楚河、R2',
            前章场景脚本: 'SC|1|机房|1|楚河|深夜',
        });
        expect(system).toContain('结构化提取助手');
        expect(user).toContain('【项目背景简报】');
        expect(user).toContain('【项目历法】');
        expect(user).toContain('【主要角色姓名表】');
        expect(user).toContain('【前一章场景脚本】');
        expect(user).toContain('【本章正文】');
        expect(user).toContain('EL|已经历事件线');
        expect(user).toContain(DISTILL_PROTOCOL_SENTINEL);
    });

    it('protocolKindOf 识别 tag', () => {
        expect(protocolKindOf('SC|1|山门')).toBe('SC');
        expect(protocolKindOf('olu|12|已兑现')).toBe('OLU');
        expect(protocolKindOf('正文')).toBeNull();
    });
});
