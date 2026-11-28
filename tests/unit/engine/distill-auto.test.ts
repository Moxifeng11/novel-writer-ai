/**
 * distill-auto — 正文后自动蒸馏（T9 切片2「流水线触发」）
 *
 * 验收：
 * ① 已有侧车不重复调用（模型正文末尾自带蒸馏行）
 * ② 无正文/无路径不调用
 * ③ 无侧车时调用模型，prompt 带正文与契约指令；产物交给 saveArtifacts
 * ④ 模型没产出 C/EL 行 → no-lines
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runAutoDistillOnce } from '../../../engine/distill-auto';

const INPUT = {
    bodyPath: '长篇小说/书A/03-大纲与章节/正文/第1卷/第1章_正文.md',
    body: '他把剑收回鞘里，转身走进雨里。',
    chapterName: '第1章',
    chapterNum: 1,
};

describe('正文后自动蒸馏', () => {
    it('已有侧车：不调用模型', async () => {
        const callAI = vi.fn(async () => 'C|第1章|x|y|z|k');
        const saveArtifacts = vi.fn(async () => true);
        const outcome = await runAutoDistillOnce({
            hasRecord: async () => true,
            callAI,
            saveArtifacts,
        }, INPUT);
        expect(outcome).toBe('skipped-existing');
        expect(callAI).not.toHaveBeenCalled();
        expect(saveArtifacts).not.toHaveBeenCalled();
    });

    it('无正文路径 / 空正文：不调用模型', async () => {
        const callAI = vi.fn(async () => '');
        const ports = { hasRecord: async () => false, callAI, saveArtifacts: async () => true };
        expect(await runAutoDistillOnce(ports, { ...INPUT, bodyPath: null })).toBe('skipped-empty');
        expect(await runAutoDistillOnce(ports, { ...INPUT, body: '   ' })).toBe('skipped-empty');
        expect(callAI).not.toHaveBeenCalled();
    });

    it('无侧车：调用模型（prompt 含正文与契约），产物交给保存层', async () => {
        const callAI = vi.fn(async () => 'C|第1章|主角入山|有人跟踪|山门开启|我不去');
        const saveArtifacts = vi.fn(async () => true);
        const outcome = await runAutoDistillOnce({
            hasRecord: async () => false,
            callAI,
            saveArtifacts,
        }, INPUT);

        expect(outcome).toBe('saved');
        expect(callAI).toHaveBeenCalledTimes(1);
        const [systemPrompt, userPrompt] = callAI.mock.calls[0] as unknown as [string, string];
        expect(systemPrompt).toContain('结构化提取助手');
        expect(userPrompt).toContain('【本章正文】');
        expect(userPrompt).toContain('他把剑收回鞘里');
        expect(userPrompt).toContain('EL|已经历事件线');
        expect(userPrompt).toContain('[蒸馏完毕]');
        expect(saveArtifacts).toHaveBeenCalledWith(
            expect.stringContaining('C|第1章'),
            INPUT.bodyPath,
            INPUT.chapterName,
            INPUT.chapterNum,
        );
    });

    it('auto 模式已接在正文保存成功之后（源码不变量，防接线漂移）', () => {
        const src = readFileSync(path.resolve(__dirname, '../../..', 'engine/step-runner.ts'), 'utf8');
        expect(src).toContain("distillBackflowMode === 'auto'");
        expect(src).toContain('runAutoDistillOnce');
        expect(src).toContain('saveDistillArtifacts');
    });

    it('模型未产出 C/EL 行：返回 no-lines', async () => {
        const outcome = await runAutoDistillOnce({
            hasRecord: async () => false,
            callAI: async () => '这段是解释，不是蒸馏行。',
            saveArtifacts: async () => false,
        }, INPUT);
        expect(outcome).toBe('no-lines');
    });
});
