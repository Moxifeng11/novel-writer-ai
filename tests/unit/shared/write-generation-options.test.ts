/**
 * write-generation-options.test.ts — 生成弹窗三项控件（2026-12-03，对齐云笔）
 *
 * 覆盖：续写衔接模式 / 内容侧重（8 选多选）/ 节奏控制（快中慢）。
 * 这里钉住「选项 → 提示词片段」的语义边界：
 * - 侧重只加权重，不增删大纲事件（否则会和「事件完整性」冲突）；
 * - 节奏只调密度，不改字数目标；
 * - 全不选时不注入，避免默认把模型往某个方向推。
 */
import { describe, expect, it } from 'vitest';
import {
    CONTENT_FOCUS_OPTIONS,
    PACING_OPTIONS,
    buildContentFocusFragment,
    buildContinuationFragment,
    buildGenerationOptionsPrompt,
    buildPacingFragment,
    normalizeContentFocus,
    normalizeContinuationMode,
    normalizePacing,
    normalizeWriteOptionsPatch,
    resolveContinuationSource,
} from '@/shared/write-generation-options';

describe('续写衔接模式', () => {
    it('正文模式不产出片段：默认路径不改变既有 prompt（字节级不变）', () => {
        expect(buildContinuationFragment('bodyText')).toBe('');
        expect(buildContinuationFragment(undefined)).toBe('');
    });

    it('大纲摘要模式：显式声明「不是逐字原文」，避免模型假装读过上一章', () => {
        const text = buildContinuationFragment('outlineSummary');
        expect(text).toContain('大纲摘要模式');
        expect(text).toContain('不要假装自己读过上一章原文');
        expect(text).toContain('不要编造');
    });

    it('注入口径：只有大纲摘要模式不优先用正文结尾', () => {
        expect(resolveContinuationSource('outlineSummary').preferBodyEnding).toBe(false);
        expect(resolveContinuationSource('bodyText').preferBodyEnding).toBe(true);
        expect(resolveContinuationSource(undefined).preferBodyEnding).toBe(true);
    });

    it('非法值回落到正文模式', () => {
        expect(normalizeContinuationMode('garbage')).toBe('bodyText');
        expect(normalizeContinuationMode(undefined)).toBe('bodyText');
        expect(normalizeContinuationMode('outlineSummary')).toBe('outlineSummary');
    });
});

describe('内容侧重（8 项多选）', () => {
    it('恰好 8 项，且 id 与云笔实测顺序一致', () => {
        expect(CONTENT_FOCUS_OPTIONS).toHaveLength(8);
        expect(CONTENT_FOCUS_OPTIONS.map(o => o.id)).toEqual([
            'battle', 'dialogue', 'psychology', 'environment',
            'plot', 'romance', 'daily', 'suspense',
        ]);
    });

    it('全不选时不注入（默认不干预）', () => {
        expect(buildContentFocusFragment([])).toBe('');
        expect(buildContentFocusFragment(undefined)).toBe('');
    });

    it('多选叠加：选中两项时两段都在', () => {
        const text = buildContentFocusFragment(['battle', 'suspense']);
        expect(text).toContain('战斗场景侧重');
        expect(text).toContain('悬念铺设侧重');
        expect(text).not.toContain('日常描写侧重');
    });

    it('明确「只加权重，不增删大纲事件」——与事件完整性优先不冲突', () => {
        const text = buildContentFocusFragment(['plot']);
        expect(text).toContain('不改变大纲事件');
        expect(text).toContain('不得因此增加或删减');
    });

    it('按实测顺序输出，不按调用方传入顺序', () => {
        const text = buildContentFocusFragment(['suspense', 'battle']);
        expect(text.indexOf('战斗场景侧重')).toBeLessThan(text.indexOf('悬念铺设侧重'));
    });

    it('规整：去重 + 过滤非法 id，未知值不污染输出', () => {
        expect(normalizeContentFocus(['battle', 'battle', 'nope', 'daily'])).toEqual(['battle', 'daily']);
        expect(normalizeContentFocus(undefined)).toEqual([]);
        // 类型不合法时也不能抛错（data.json 可能被手改）
        expect(normalizeContentFocus('battle' as unknown as string[])).toEqual([]);
    });
});

describe('节奏控制', () => {
    it('三档，id 与实测一致', () => {
        expect(PACING_OPTIONS.map(o => o.id)).toEqual(['fast', 'medium', 'slow']);
    });

    it('未选择时不注入', () => {
        expect(buildPacingFragment(undefined)).toBe('');
    });

    it('三档各自的语义关键词', () => {
        expect(buildPacingFragment('fast')).toContain('短句为主');
        expect(buildPacingFragment('medium')).toContain('张弛有度');
        expect(buildPacingFragment('slow')).toContain('允许停留');
    });

    it('明确「不改大纲事件与字数目标」——不与字数门禁冲突', () => {
        for (const pacing of ['fast', 'medium', 'slow'] as const) {
            expect(buildPacingFragment(pacing)).toContain('不改变大纲事件与章节字数目标');
        }
    });

    it('非法值返回 undefined（不注入）', () => {
        expect(normalizePacing('turbo')).toBeUndefined();
        expect(normalizePacing(undefined)).toBeUndefined();
        expect(normalizePacing('slow')).toBe('slow');
    });
});

describe('组合输出', () => {
    it('顺序固定：衔接 → 侧重 → 节奏', () => {
        const text = buildGenerationOptionsPrompt({
            continuationMode: 'outlineSummary',
            contentFocus: ['battle'],
            pacing: 'fast',
        });
        const iContinuation = text.indexOf('续写衔接');
        const iFocus = text.indexOf('内容侧重');
        const iPacing = text.indexOf('节奏：快');
        expect(iContinuation).toBeGreaterThanOrEqual(0);
        expect(iContinuation).toBeLessThan(iFocus);
        expect(iFocus).toBeLessThan(iPacing);
    });

    it('全未选时返回空串（正文 prompt 不因本功能多出任何字节）', () => {
        expect(buildGenerationOptionsPrompt({})).toBe('');
        expect(buildGenerationOptionsPrompt(undefined)).toBe('');
        expect(buildGenerationOptionsPrompt({ contentFocus: [] })).toBe('');
        expect(buildGenerationOptionsPrompt({ continuationMode: 'bodyText' })).toBe('');
    });
});

describe('部分更新规整（设置页与 Agent 工具共用的唯一口径）', () => {
    it('只处理出现的键：未传的键不出现在 updates 里', () => {
        const { updates } = normalizeWriteOptionsPatch({ pacing: 'fast' });
        expect(updates).toEqual({ writingPace: 'fast' });
        expect('continuationMode' in updates).toBe(false);
        expect('contentFocus' in updates).toBe(false);
    });

    it('pacing 空串 = 显式清除（键存在、值为 undefined）', () => {
        const { updates } = normalizeWriteOptionsPatch({ pacing: '' });
        expect('writingPace' in updates).toBe(true);
        expect(updates.writingPace).toBeUndefined();
    });

    it('pacing 不传 = 键不存在（与清除区分）', () => {
        const { updates } = normalizeWriteOptionsPatch({ continuationMode: 'bodyText' });
        expect('writingPace' in updates).toBe(false);
    });

    it('非法 continuationMode 被拒，不写入', () => {
        const { updates, rejected } = normalizeWriteOptionsPatch({ continuationMode: 'garbage' });
        expect(updates.continuationMode).toBeUndefined();
        expect(rejected).toHaveLength(1);
        expect(rejected[0].field).toBe('continuationMode');
    });

    it('contentFocus 混入非法项：合法项保留，非法项报进 rejected', () => {
        const { updates, rejected } = normalizeWriteOptionsPatch({
            contentFocus: ['battle', 'nope', 'daily'],
        });
        expect(updates.contentFocus).toEqual(['battle', 'daily']);
        expect(rejected).toHaveLength(1);
        expect(rejected[0].value).toEqual(['nope']);
    });

    it('contentFocus 传空数组 = 清空（合法，不报 rejected）', () => {
        const { updates, rejected } = normalizeWriteOptionsPatch({ contentFocus: [] });
        expect(updates.contentFocus).toEqual([]);
        expect(rejected).toHaveLength(0);
    });

    it('contentFocus 不是数组 → 被拒', () => {
        const { rejected } = normalizeWriteOptionsPatch({ contentFocus: 'battle' as unknown as string[] });
        expect(rejected).toHaveLength(1);
        expect(rejected[0].field).toBe('contentFocus');
    });

    it('全部合法时不产生 rejected', () => {
        const { rejected } = normalizeWriteOptionsPatch({
            continuationMode: 'outlineSummary',
            contentFocus: ['plot'],
            pacing: 'slow',
        });
        expect(rejected).toHaveLength(0);
    });
});
