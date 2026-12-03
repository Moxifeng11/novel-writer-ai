/**
 * continue-chapters-unification.test.ts — 续写链路的提示词统一（2026-12-03）
 *
 * ## 发现的真实缺陷
 *
 * `ui/continue-chapters-modal.ts` 用硬编码的简化 prompt 续写正文，**完全绕过**
 * 本轮建立的机制：专注模式（writeContextModules）、写作视角、
 * 续写衔接模式、内容侧重、节奏。
 *
 * 结果是「同一功能两套提示词」：主流水线跑专注模式/视角/侧重，续写弹窗全不生效。
 * 这与 2026-12-03 修的「死变量」是同一类问题——设置项在一个入口生效、另一个不生效。
 *
 * 本测试锁定修复后的契约：
 * 1. 续写的 system prompt 必须包含专注模式片段（作者身份/敏感过滤等）；
 * 2. 必须包含生成选项片段（侧重/节奏，选中时）；
 * 3. 大纲摘要模式下 prevTail 用的是「上一章大纲」而非正文结尾。
 *
 * 实现方式：直接断言组装逻辑（用共享函数拼装），而不是跑 Modal（需要 Obsidian 环境）。
 */
import { describe, expect, it } from 'vitest';
import { buildContextPrompt, buildPresetSelection } from '@/shared/write-context-modules';
import {
    buildGenerationOptionsPrompt,
    buildOutlineSummaryEnding,
    normalizeContentFocus,
    normalizeContinuationMode,
    normalizePacing,
} from '@/shared/write-generation-options';

/**
 * 复刻续写弹窗修复后的 system prompt 组装（不含 UI 部分）。
 *
 * 与 `ui/continue-chapters-modal.ts` 的组装顺序一致：
 * 基础要求 → 输出格式 → 上下文模块 → 生成选项。
 *
 * @param settings - 设置子集
 * @returns 组装后的 system prompt 尾部片段
 */
function assembleContinuationTail(settings: {
    writeContextPreset?: 'normal' | 'focus' | 'minimal';
    writingPerspective?: string;
    continuationMode?: string;
    contentFocus?: string[];
    writingPace?: string;
}): string {
    const preset = settings.writeContextPreset || 'focus';
    const view = settings.writingPerspective || 'thirdLimited';
    const contextBlock = buildContextPrompt(buildPresetSelection(preset), view);
    const optionsBlock = buildGenerationOptionsPrompt({
        continuationMode: normalizeContinuationMode(settings.continuationMode),
        contentFocus: normalizeContentFocus(settings.contentFocus),
        pacing: normalizePacing(settings.writingPace),
    });
    return [contextBlock, optionsBlock].filter(part => part.trim()).join('\n\n');
}

describe('续写不再绕过专注模式', () => {
    it('默认（focus）时包含作者身份与敏感过滤', () => {
        const tail = assembleContinuationTail({});
        expect(tail).toContain('资深网络小说作者');
        expect(tail).toContain('禁止涉政');
    });

    it('包含写作视角片段（第三人称有限）', () => {
        const tail = assembleContinuationTail({ writingPerspective: 'thirdLimited' });
        expect(tail).toContain('第三人称有限视角');
    });

    it('视角切换会改变片段（全知 vs 有限）', () => {
        const limited = assembleContinuationTail({ writingPerspective: 'thirdLimited' });
        const omniscient = assembleContinuationTail({ writingPerspective: 'omniscient' });
        expect(limited).not.toBe(omniscient);
        expect(omniscient).toContain('全知');
    });

    it('minimal 预设只留核心（不含衔接自查）', () => {
        const minimal = assembleContinuationTail({ writeContextPreset: 'minimal' });
        expect(minimal).not.toContain('衔接冲突自查');
        expect(minimal).toContain('资深网络小说作者');
    });
});

describe('续写不再绕过生成选项', () => {
    it('内容侧重选中时注入对应片段', () => {
        const tail = assembleContinuationTail({ contentFocus: ['battle', 'suspense'] });
        expect(tail).toContain('战斗场景侧重');
        expect(tail).toContain('悬念铺设侧重');
    });

    it('节奏选中时注入对应片段', () => {
        expect(assembleContinuationTail({ writingPace: 'fast' })).toContain('短句为主');
        expect(assembleContinuationTail({ writingPace: 'slow' })).toContain('允许停留');
    });

    it('全未选时不注入侧重/节奏（避免默认干预）', () => {
        const tail = assembleContinuationTail({});
        expect(tail).not.toContain('内容侧重');
        expect(tail).not.toContain('节奏：');
    });

    it('大纲摘要模式注入「不是逐字原文」的声明', () => {
        const tail = assembleContinuationTail({ continuationMode: 'outlineSummary' });
        expect(tail).toContain('大纲摘要模式');
        expect(tail).toContain('不要假装自己读过上一章原文');
    });

    it('正文模式（默认）不注入衔接片段（不改变既有行为）', () => {
        const tail = assembleContinuationTail({ continuationMode: 'bodyText' });
        expect(tail).not.toContain('续写衔接');
    });
});

describe('大纲摘要模式的 prevTail 来源', () => {
    it('大纲摘要会被标注为「非逐字正文」', () => {
        const ending = buildOutlineSummaryEnding('第3章：主角离开村庄，遭遇山匪。');
        expect(ending).toContain('不是逐字正文');
        expect(ending).toContain('主角离开村庄');
    });

    it('标注前缀与 buildGenerationOptionsPrompt 的措辞一致（都强调非原文）', () => {
        const ending = buildOutlineSummaryEnding('大纲内容');
        const options = buildGenerationOptionsPrompt({ continuationMode: 'outlineSummary' });
        // 两处都明确「不是原文」，避免模型把大纲当逐字上文去「无缝续写」
        expect(ending).toContain('不是逐字正文');
        expect(options).toContain('不包含上一章的实际措辞与细节');
    });
});
