/**
 * B3：结构化约束块（纯模型 + 组装）
 */

import { describe, expect, it } from 'vitest';
import {
    constraintBlockId, normalizeConstraintBlocks, renderConstraintBlocks,
} from '@/shared/constraint-block-model';
import { ConstraintBlockService } from '@/services/constraint-block-service';

describe('约束块模型', () => {
    it('同文本 ID 稳定、去重', () => {
        const a = constraintBlockId('fact', '林玄的年龄是「18」');
        const b = constraintBlockId('fact', '  林玄的年龄是「18」 ');
        expect(a).toBe(b);
        const blocks = normalizeConstraintBlocks([
            { kind: 'fact', text: 'x', anchorIds: ['a'], source: '人物卡' },
            { kind: 'fact', text: 'x', anchorIds: ['b'], source: '人物卡' },
            { kind: 'fact', text: '  ', anchorIds: [], source: '人物卡' },
        ]);
        expect(blocks).toHaveLength(1);
        expect(blocks[0].anchorIds).toEqual(['a']);
    });

    it('渲染带编号与归因', () => {
        const blocks = normalizeConstraintBlocks([
            { kind: 'fact', text: '甲约束', anchorIds: ['CHR-1'], source: '人物卡' },
            { kind: 'voice', text: '乙约束', anchorIds: ['CHR-2'], source: '人物卡' },
        ]);
        const rendered = renderConstraintBlocks(blocks);
        expect(rendered.section).toContain('[C1]');
        expect(rendered.section).toContain('[C2]');
        expect(rendered.attribution).toHaveLength(2);
    });

    it('超长按上限截断但保留至少一条', () => {
        const blocks = normalizeConstraintBlocks([
            { kind: 'fact', text: '长'.repeat(50), anchorIds: [], source: '人物卡' },
            { kind: 'fact', text: '长'.repeat(50), anchorIds: [], source: '人物卡' },
        ]);
        const rendered = renderConstraintBlocks(blocks, 10);
        expect(rendered.attribution).toHaveLength(1);
    });
});

describe('ConstraintBlockService', () => {
    const make = (files: Record<string, string>) => new ConstraintBlockService({
        resolveEntity: async (name) => (name === '林玄'
            ? { id: 'CHR-0001', name: '林玄', voiceSamples: ['老子不去'], speechTraits: ['爱用老子'], hardFacts: { 当前境界: '练气三层' } }
            : null),
        readText: async (path) => files[path] ?? '',
        findBySuffix: async (project, suffix) => {
            const hit = Object.keys(files).find(path => path.startsWith(project) && path.endsWith(`${suffix}.md`));
            return hit ?? null;
        },
    });

    it('支持 characters 字段（规范场景卡）', async () => {
        const files = {
            '长篇小说/甲/03-大纲与章节/步骤结果/第1卷/第1章/第1章_Scene展开.md': '## 场景1\n- characters: 林玄\n',
        };
        const service = make(files);
        const result = await service.assemble('长篇小说/甲', '第1章');
        expect(result.sceneNames).toEqual(['林玄']);
        expect(result.blocks.some(b => b.kind === 'fact')).toBe(true);
    });

    it('标准 8 列伏笔库：高重要度未回收伏笔进入约束块（AR8）', async () => {
        const files = {
            '长篇小说/甲/03-大纲与章节/步骤结果/第1卷/第1章/第1章_Scene展开.md': '## 场景1\n- 在场人物：林玄\n',
            '长篇小说/甲/02-时间线与伏笔/伏笔库.md': [
                '## 未回收伏笔',
                '| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |',
                '| --- | --- | --- | --- | --- | --- | --- | --- |',
                '| 1 | 血玉来历 | 高 | 第3章 | 第8章 | 林玄 | 身世线 | 未揭示 |',
                '| 2 | 旧信 | 低 | 第1章 | 第12章 | 林玄 | 感情线 | 待回收 |',
                '',
                '## 已回收伏笔',
                '| # | 伏笔名称 | 重要程度 | 埋设章节 | 相关人物 | 关联主线 | 回收章节 | 回收方式 |',
                '| --- | --- | --- | --- | --- | --- | --- | --- |',
                '| 1 | 早前的谜 | 高 | 第1章 | 林玄 | 身世线 | 第10章 | 对话揭示 |',
            ].join('\n'),
        };
        const service = make(files);
        const result = await service.assemble('长篇小说/甲', '第1章');
        const foreshadow = result.blocks.filter(b => b.kind === 'foreshadow');
        expect(foreshadow).toHaveLength(1);
        expect(foreshadow[0].text).toContain('血玉来历');
        expect(result.blocks.some(b => b.text.includes('早前的谜'))).toBe(false);
    });

    it('高重要度但已回收/低重要度的伏笔不进入约束块（AR8）', async () => {
        const files = {
            '长篇小说/甲/02-时间线与伏笔/伏笔库.md': '## 未回收伏笔\n| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n| 1 | 旧信 | 低 | 第1章 | 第12章 | 林玄 | 感情线 | 待回收 |',
        };
        const service = make(files);
        const result = await service.assemble('长篇小说/甲', '第1章');
        expect(result.blocks.some(b => b.kind === 'foreshadow')).toBe(false);
    });
    it('场景人物生成事实与口吻约束', async () => {
        const files = {
            '长篇小说/甲/03-大纲与章节/步骤结果/第1卷/第1章/第1章_Scene展开.md': '## 场景1\n- 在场人物：林玄\n',
        };
        const service = make(files);
        const result = await service.assemble('长篇小说/甲', '第1章');
        expect(result.sceneNames).toEqual(['林玄']);
        expect(result.blocks.some(b => b.kind === 'fact')).toBe(true);
        expect(result.blocks.some(b => b.kind === 'voice')).toBe(true);
        expect(result.section.length).toBeGreaterThan(0);
    });
});
