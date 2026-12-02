/**
 * body-context-injection.test.ts — 正文上下文注入通道（2026-12-03）
 *
 * 背景：第一批「专注模式」只赋值 `vars.writeContextModules` 却没有任何模板
 * 占位符消费，等于整批开关是死的（全仓 grep 只有赋值一处）。本测试锁定
 * 「注入真的进 system prompt」这一层契约，防止再退回纯函数自证。
 */
import { describe, expect, it } from 'vitest';
import {
    BODY_CONTEXT_MARKER,
    applyBodyContextInjection,
    buildBodyContextBlock,
    hasBodyContext,
    hasContextPlaceholder,
    stripContextPlaceholders,
} from '@/shared/body-context-injection';

describe('注入判定', () => {
    it('三项全空时判为无内容', () => {
        expect(hasBodyContext({})).toBe(false);
        expect(hasBodyContext(undefined)).toBe(false);
        expect(hasBodyContext({ writeContextModules: '   ' })).toBe(false);
    });

    it('任一项非空即判为有内容', () => {
        expect(hasBodyContext({ writeContextModules: '作者身份' })).toBe(true);
        expect(hasBodyContext({ generationOptionsPrompt: '节奏' })).toBe(true);
        expect(hasBodyContext({ freeWriteHint: '自由写作' })).toBe(true);
    });
});

describe('区块拼装', () => {
    it('按 上下文模块 → 生成选项 → 自由写作 的顺序拼接', () => {
        const block = buildBodyContextBlock({
            writeContextModules: 'A',
            generationOptionsPrompt: 'B',
            freeWriteHint: 'C',
        });
        expect(block).toBe('A\n\nB\n\nC');
    });

    it('空项被跳过，不留下多余空行', () => {
        const block = buildBodyContextBlock({ writeContextModules: 'A', freeWriteHint: 'C' });
        expect(block).toBe('A\n\nC');
        expect(block).not.toContain('\n\n\n');
    });
});

describe('注入到 system prompt', () => {
    it('正文步骤：区块接到 system 头部并带标记', () => {
        const out = applyBodyContextInjection('ORIGINAL', { writeContextModules: '作者身份' }, {
            stepKey: 'bodyGeneration',
        });
        expect(out.startsWith(BODY_CONTEXT_MARKER)).toBe(true);
        expect(out).toContain('作者身份');
        expect(out.endsWith('ORIGINAL')).toBe(true);
    });

    it('非正文步骤：字节级不变', () => {
        const original = 'ORIGINAL';
        const out = applyBodyContextInjection(original, { writeContextModules: '作者身份' }, {
            stepKey: 'infoPlan',
        });
        expect(out).toBe(original);
    });

    it('无内容时字节级不变（不插入空标记）', () => {
        const original = 'ORIGINAL';
        expect(applyBodyContextInjection(original, {}, { stepKey: 'bodyGeneration' })).toBe(original);
    });

    it('幂等：重复注入不会叠加两份区块', () => {
        const vars = { writeContextModules: '作者身份' };
        const once = applyBodyContextInjection('ORIGINAL', vars, { stepKey: 'bodyGeneration' });
        const twice = applyBodyContextInjection(once, vars, { stepKey: 'bodyGeneration' });
        expect(twice).toBe(once);
        expect(twice.split(BODY_CONTEXT_MARKER).length - 1).toBe(1);
    });

    it('正文里恰好出现标记文字时不误删（只剥离开头区块）', () => {
        const vars = { writeContextModules: 'X' };
        const body = '第一段\n' + BODY_CONTEXT_MARKER + '\n这是正文里碰巧一样的字';
        const out = applyBodyContextInjection(body, vars, { stepKey: 'bodyGeneration' });
        expect(out).toContain('这是正文里碰巧一样的字');
    });
});

describe('旧占位符清理（防「模板占位 + 代码注入」双份）', () => {
    it('识别三个上下文占位符', () => {
        expect(hasContextPlaceholder('${writeContextModules}')).toBe(true);
        expect(hasContextPlaceholder('${generationOptionsPrompt}')).toBe(true);
        expect(hasContextPlaceholder('${freeWriteHint}')).toBe(true);
        expect(hasContextPlaceholder('${prevChapEnding}')).toBe(false);
    });

    it('删除独占一行的占位符', () => {
        const template = 'HEAD\n${writeContextModules}\nTAIL';
        expect(stripContextPlaceholders(template)).toBe('HEAD\nTAIL');
    });

    it('行内混排的占位符也删除（否则代码注入会与模板渲染双份）', () => {
        const template = '前言${freeWriteHint}后记';
        expect(stripContextPlaceholders(template)).toBe('前言后记');
    });

    it('行内混排不会误删其它占位符', () => {
        const template = 'A${prevChapEnding}B${writeContextModules}C';
        expect(stripContextPlaceholders(template)).toBe('A${prevChapEnding}BC');
    });

    it('其它占位符不受影响', () => {
        const template = '${prevChapEnding}\n${writeContextModules}\n${nextChapterHook}';
        expect(stripContextPlaceholders(template)).toBe('${prevChapEnding}\n${nextChapterHook}');
    });
});
