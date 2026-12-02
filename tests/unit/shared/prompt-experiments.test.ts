import { describe, expect, it } from 'vitest';
import {
    applyPromptExperiments,
    buildPendingItemsSystemBlock,
    collectPendingItems,
    ensureTailL0Confirmation,
    PENDING_ITEMS_SYSTEM_MARKER,
    TAIL_L0_CONFIRMATION,
    TAIL_L0_CONFIRMATION_MARKER,
} from '../../../shared/prompt-experiments';

const VARS = {
    unrevealedForeshadow: '【需要处理的伏笔】\n- 玉佩裂纹尚未解释\n- 寒夜追逐的追兵身份',
    forcedRevealHint: '本章必须揭示追兵来自旧城守备队',
};

describe('prompt-experiments — 正文提示词实验区块', () => {
    it('开关默认关闭时返回原文，字节级不变', () => {
        const result = applyPromptExperiments('SYS', 'USER', VARS, {
            stepKey: 'bodyGeneration',
            settings: {},
        });
        expect(result.systemPrompt).toBe('SYS');
        expect(result.userPrompt).toBe('USER');
        expect(result.applied).toEqual([]);
    });

    it('只作用于正文生成步骤', () => {
        const result = applyPromptExperiments('SYS', 'USER', VARS, {
            stepKey: 'qualityControl',
            settings: { bodyPendingItemsSystemSection: true, bodyTailL0Confirmation: true },
        });
        expect(result.systemPrompt).toBe('SYS');
        expect(result.userPrompt).toBe('USER');
        expect(result.applied).toEqual([]);
    });

    it('待兑现事项进入 system 头部，并过滤模板标题与占位值', () => {
        const block = buildPendingItemsSystemBlock(VARS);
        expect(block.startsWith(PENDING_ITEMS_SYSTEM_MARKER)).toBe(true);
        expect(block).toContain('玉佩裂纹尚未解释');
        expect(block).toContain('旧城守备队');
        expect(block).not.toContain('【需要处理的伏笔】');

        const result = applyPromptExperiments('SYS', 'USER', VARS, {
            stepKey: 'bodyGeneration',
            settings: { bodyPendingItemsSystemSection: true },
        });
        expect(result.systemPrompt.startsWith(PENDING_ITEMS_SYSTEM_MARKER)).toBe(true);
        expect(result.systemPrompt.endsWith('SYS')).toBe(true);
        expect(result.userPrompt).toBe('USER');
        expect(result.applied).toEqual(['pendingItemsSystemSection']);
    });

    it('没有有效待兑现事项时不插入空区块', () => {
        expect(collectPendingItems({ unrevealedForeshadow: '暂无', forcedRevealHint: '无' })).toBe('');
        const result = applyPromptExperiments('SYS', 'USER', {}, {
            stepKey: 'bodyGeneration',
            settings: { bodyPendingItemsSystemSection: true, bodyTailL0Confirmation: true },
        });
        expect(result.systemPrompt).toBe('SYS');
        expect(result.userPrompt.endsWith(TAIL_L0_CONFIRMATION)).toBe(true);
        expect(result.applied).toEqual(['tailL0Confirmation']);
    });

    it('重复应用不会产生重复区块', () => {
        const settings = { bodyPendingItemsSystemSection: true, bodyTailL0Confirmation: true };
        const first = applyPromptExperiments('SYS', 'USER', VARS, { stepKey: 'bodyGeneration', settings });
        const second = applyPromptExperiments(first.systemPrompt, first.userPrompt, VARS, {
            stepKey: 'bodyGeneration',
            settings,
        });
        expect(second.systemPrompt).toBe(first.systemPrompt);
        expect(second.userPrompt).toBe(first.userPrompt);
        expect(second.systemPrompt.split(PENDING_ITEMS_SYSTEM_MARKER)).toHaveLength(2);
        expect(second.userPrompt.split(TAIL_L0_CONFIRMATION_MARKER)).toHaveLength(2);
    });

    it('知识注入后确保 L0 仍在最后一段', () => {
        const assembled = 'USER\n\n' + TAIL_L0_CONFIRMATION + '\n\n【知识注入】风格样本';
        const fixed = ensureTailL0Confirmation(assembled);
        expect(fixed.startsWith('USER')).toBe(true);
        expect(fixed).toContain('【知识注入】风格样本');
        expect(fixed.endsWith(TAIL_L0_CONFIRMATION)).toBe(true);
        expect(fixed.split(TAIL_L0_CONFIRMATION_MARKER)).toHaveLength(2);
    });
});
