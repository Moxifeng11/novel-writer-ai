/**
 * mode-unit-writer-abort.test.ts — 取消生成后不得把部分正文当成功结果（AR27）
 *
 * 背景：流式接口在用户取消时按契约正常结束（callAIAsyncIterator 返回
 * error:'aborted' 而不是抛错），旧实现只在收到下一个 chunk 时检查取消标记。
 * 于是「先流出几段 → 用户取消 → 流结束」会把已流出的片段当完整正文返回，
 * 控制器继续写编辑器并 flushSave；没流出任何内容时还会回退一次性调用。
 *
 * 本测试锁定引擎层语义：一旦取消，generateUnitText 必须抛 AbortError，
 * 不得返回部分结果，也不得回退到一次性调用。
 */
import { describe, expect, it } from 'vitest';
import {
    generateUnitText,
    type UnitAIEngine,
    type UnitWriterContext,
} from '../../../engine/mode-unit-writer';

function context(overrides: Partial<UnitWriterContext> = {}): UnitWriterContext {
    return {
        mode: 'short',
        project: '短篇创作/测试短篇',
        unitNumber: 2,
        unitName: '第2节',
        unitPath: '短篇创作/测试短篇/03-正文/第02节.md',
        outlineSection: '### 第2节 反转\n- 目标：揭示身份',
        outlineDoc: '### 第1节 开局\n### 第2节 反转',
        storyDoc: '# 故事核\n一句话故事：找回记忆',
        characters: '主角：失忆的档案员',
        previousTail: '上一节的最后一句。',
        modeGuide: '短篇模式指南',
        targetWords: 3000,
        existingBody: '# 第2节\n\n已经写了一半。',
        ...overrides,
    };
}

describe('mode-unit-writer — 取消生成（AR27）', () => {
    it('流式中途取消：已流出的部分正文不得当成功结果返回', async () => {
        const controller = new AbortController();
        const ai: UnitAIEngine = {
            callAI: async () => ({ content: '不该走到这里' }),
            callAIAsyncIterator: async function* () {
                yield '第一段';
                // 模拟用户点「取消」后底层流按契约正常结束（不抛错）
                controller.abort();
            } as unknown as UnitAIEngine['callAIAsyncIterator'],
        };
        await expect(generateUnitText(ai, context(), 'generate', {
            model: 'm',
            maxTokens: 100,
            signal: controller.signal,
            onDelta: () => undefined,
        })).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('流式零产出时取消：不得回退一次性调用', async () => {
        const controller = new AbortController();
        let fallbackCalled = false;
        const ai: UnitAIEngine = {
            callAI: async () => { fallbackCalled = true; return { content: '回退结果' }; },
            callAIAsyncIterator: async function* () {
                controller.abort();
            } as unknown as UnitAIEngine['callAIAsyncIterator'],
        };
        await expect(generateUnitText(ai, context(), 'generate', {
            model: 'm',
            maxTokens: 100,
            signal: controller.signal,
            onDelta: () => undefined,
        })).rejects.toMatchObject({ name: 'AbortError' });
        expect(fallbackCalled).toBe(false);
    });

    it('非取消的流式失败仍回退一次性调用（回归）', async () => {
        let fallbackCalled = false;
        const ai: UnitAIEngine = {
            callAI: async () => { fallbackCalled = true; return { content: ' 回退结果 ' }; },
            callAIAsyncIterator: async function* () {
                throw new Error('stream boom');
            } as unknown as UnitAIEngine['callAIAsyncIterator'],
        };
        const text = await generateUnitText(ai, context(), 'generate', {
            model: 'm',
            maxTokens: 100,
            onDelta: () => undefined,
        });
        expect(text).toBe('回退结果');
        expect(fallbackCalled).toBe(true);
    });

    it('一次性调用在取消后返回 aborted 时抛 AbortError', async () => {
        const controller = new AbortController();
        controller.abort();
        const ai: UnitAIEngine = {
            callAI: async () => ({ content: '', error: 'aborted' }),
        };
        await expect(generateUnitText(ai, context(), 'generate', {
            model: 'm',
            maxTokens: 100,
            signal: controller.signal,
        })).rejects.toMatchObject({ name: 'AbortError' });
    });
});
