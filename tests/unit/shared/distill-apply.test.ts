/**
 * distill-apply — 蒸馏回流受管块渲染（T9 切片2「一键应用」的纯函数层）
 *
 * 验收：
 * ① C/EL/T/CF/M/K/G/L/W 能渲染成受管块，PH/OP 变成相邻章补写
 * ② 块可原位替换 / 移除，重复应用不叠块
 * ③ 摘要读取侧能解析出摘要/事件线/钩子，供提示词使用
 */
import { describe, it, expect } from 'vitest';
import { parseDistillLines } from '../../../shared/distill-contract';
import { buildDistillRecord, parseDistillRecord, serializeDistillRecord } from '../../../shared/distill-records';
import {
    appendBackfillLine,
    appendDistillField,
    collectBackfillTargets,
    extractAppliedFields,
    extractDistillBlock,
    parseDistillDigestFields,
    renderDistillBlock,
    replaceDistillBlock,
} from '../../../shared/distill-apply';

const RAW = [
    'C|第5章 雨夜|主角夺回剑谱|有人在山门外等他|山门开启来人是师兄|我这把剑不认第二个人',
    'EL|夺回剑谱后发现有内应，追杀者其实是师兄派来',
    'T|公元-2-4-15|公元-2-4-16|正常',
    'CF|剑谱下落|推进|藏剑阁已空',
    'M|章尾|72|压抑转为警觉',
    'K|师兄|这把剑不认第二个人',
    'G|青云宗|内部出现内应',
    'L|山门|雨夜值守换人',
    'W|章尾钩子用一句对话收束',
    'PH|他在山门外看见一个不该出现的人',
    'OP|师兄把剑谱放在桌上，说了一句他听不懂的话',
].join('\n');

function makeRecord() {
    const parsed = parseDistillLines(RAW);
    return buildDistillRecord(parsed, '第5章 雨夜', 5, { errors: [], warnings: [] }, '2026-11-29T00:00:00.000Z', 1);
}

describe('蒸馏记录侧车', () => {
    it('解析/序列化往返保留行与章号', () => {
        const record = makeRecord();
        const restored = parseDistillRecord(serializeDistillRecord(record));
        expect(restored?.chapterNum).toBe(5);
        expect(restored?.chapterName).toBe('第5章 雨夜');
        expect(restored?.volume).toBe(1);
        expect(restored?.lines.some((line) => line.kind === 'C')).toBe(true);
    });

    it('坏 JSON / 空行返回 null', () => {
        expect(parseDistillRecord('not-json')).toBeNull();
        expect(parseDistillRecord('{"lines":[]}')).toBeNull();
    });
});

describe('受管块渲染', () => {
    it('C/EL/T 等字段进入块，PH/OP 变成相邻章补写', () => {
        const fields = extractAppliedFields(makeRecord());
        expect(fields.summary).toBe('主角夺回剑谱');
        expect(fields.eventLine).toContain('内应');
        expect(fields.timeSpan).toBe('公元-2-4-15 → 公元-2-4-16');
        expect(fields.backfill).toEqual([
            '第4章 章尾悬念 ← 他在山门外看见一个不该出现的人',
            '第6章 章首承接 ← 师兄把剑谱放在桌上，说了一句他听不懂的话',
        ]);

        const block = renderDistillBlock(fields);
        expect(block).toContain('<!-- NW-DISTILL:START -->');
        expect(block).toContain('- 章节摘要：主角夺回剑谱');
        expect(block).toContain('- 事件线：');
        expect(block).toContain('- 伏笔：剑谱下落 · 推进 · 藏剑阁已空');
        expect(block).toContain('- 相邻章补写：第4章 章尾悬念');
    });

    it('替换/移除块幂等，不叠第二个块', () => {
        const block = renderDistillBlock(extractAppliedFields(makeRecord()));
        const once = replaceDistillBlock('# 第5章 剧情摘要\n\n- 关键事件：旧事件\n', block);
        const twice = replaceDistillBlock(once, block);
        expect(twice.match(/NW-DISTILL:START/g)).toHaveLength(1);
        expect(twice).toContain('- 关键事件：旧事件');

        const removed = replaceDistillBlock(twice, null);
        expect(extractDistillBlock(removed)).toBeNull();
        expect(removed).toContain('- 关键事件：旧事件');
    });

    it('相邻章补写追加幂等', () => {
        const line = '第5章 章首承接 ← 山门开启';
        const once = appendBackfillLine('# 第5章 剧情摘要\n', line);
        const twice = appendBackfillLine(once, line);
        expect(twice).toBe(once);
        expect(once).toContain('NW-DISTILL:START');
        expect(once).toContain(line);
    });

    it('字段补写追加幂等，且不改原有正文', () => {
        const base = '# 第4章 大纲摘要\n\n- **结尾钩子**：旧钩子\n';
        const once = appendDistillField(base, '章尾悬念', '他在山门外看见一个不该出现的人');
        const twice = appendDistillField(once, '章尾悬念', '他在山门外看见一个不该出现的人');
        expect(twice).toBe(once);
        expect(once).toContain('- **结尾钩子**：旧钩子');
        expect(once).toContain('- 章尾悬念：他在山门外看见一个不该出现的人');
        expect(once.match(/NW-DISTILL:START/g)).toHaveLength(1);
    });

    it('相邻章补写目标章号为 ±1 并去重', () => {
        const targets = collectBackfillTargets(makeRecord());
        expect(targets.map((item) => item.targetChapter)).toEqual([4, 6]);
    });

    it('摘要读取侧能解析出蒸馏摘要/事件线/钩子', () => {
        const block = renderDistillBlock(extractAppliedFields(makeRecord()));
        const content = replaceDistillBlock('# 第5章 剧情摘要\n', block);
        const parsed = parseDistillDigestFields(content);
        expect(parsed?.summary).toBe('主角夺回剑谱');
        expect(parsed?.eventLine).toContain('内应');
        expect(parsed?.hook).toBe('有人在山门外等他');
        expect(parsed?.handoff).toBe('山门开启来人是师兄');
        expect(parseDistillDigestFields('# 无块摘要')).toBeNull();
    });
});
