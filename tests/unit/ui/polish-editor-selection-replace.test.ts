/**
 * polish-editor-selection-replace.test.ts — 「选中段落润色」的替换落点（AR29）
 *
 * 背景：PolishAIPolishModal 应用润色结果时用 String.replace(selectedText, resultText)：
 *   1) 同一句/同一段在正文里出现多次时，用户选第二处，改的却是第一处（落点错误）；
 *   2) resultText 里的 `$&`/`$1` 会被 String.replace 当成替换模式展开（内容被篡改）。
 * 修复后：按选区字符偏移替换；偏移失效时保留「首次出现」兜底；替换串一律按字面写入。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PolishAIPolishModal } from '@/ui/polish-editor';
import { stubDocument } from './support/fake-dom';

beforeEach(() => {
    stubDocument();
});

afterEach(() => {
    delete (globalThis as unknown as { document?: unknown }).document;
});

interface ModalInternals {
    polishScope: string;
    applyResult(): void;
}

/** 构造弹窗并直接调用 applyResult（不走 onOpen/DOM），返回 onApply 收到的全文 */
function applyWith(
    fullText: string,
    selectedText: string,
    resultText: string,
    selectionStart: number,
): { applied: string; internals: ModalInternals } {
    const onApply = vi.fn();
    const modal = new PolishAIPolishModal(
        {} as never,
        {} as never,
        fullText,
        selectedText,
        onApply as unknown as (polishedText: string) => void,
        '长篇小说/测试书',
        selectionStart,
    );
    const internals = modal as unknown as ModalInternals & { resultText: string };
    internals.polishScope = '选中段落润色';
    internals.resultText = resultText;
    internals.applyResult();
    expect(onApply).toHaveBeenCalledTimes(1);
    const applied = (onApply.mock.calls[0] as unknown[] | undefined)?.[0];
    expect(typeof applied).toBe('string');
    return { applied: applied as string, internals };
}

describe('选中段落润色：替换落点（AR29）', () => {
    it('重复文本按选区偏移替换：只改选中的第二处', () => {
        // 同一句出现两次：偏移 10 指向第二处
        const fullText = '他笑了。\n他哭了。\n他笑了。\n';
        expect(fullText.indexOf('他笑了。', 1)).toBe(10);
        const { applied } = applyWith(fullText, '他笑了。', '他忽然笑了。', 10);
        expect(applied).toBe('他笑了。\n他哭了。\n他忽然笑了。\n');
    });

    it('润色结果里的 $& 按字面写入，不被当成替换模式展开', () => {
        const fullText = '重复句子。\n重复句子。\n';
        const { applied } = applyWith(fullText, '重复句子。', '改写$&后的句子。', 6);
        expect(applied).toBe('重复句子。\n改写$&后的句子。\n');
        // 旧实现会把 $& 展开成匹配到的原文，变成「改写重复句子。后的句子。」
        expect(applied).not.toContain('改写重复句子。后的句子。');
    });

    it('选区偏移缺失（-1）时退回首次出现替换', () => {
        const fullText = '同一句。\n同一句。\n';
        const { applied } = applyWith(fullText, '同一句。', '改后。', -1);
        expect(applied).toBe('改后。\n同一句。\n');
    });

    it('偏移处文本与选中片段不一致时退回首次出现替换', () => {
        const fullText = '同一句。\n同一句。\n';
        const { applied } = applyWith(fullText, '同一句。', '改后。', 2);
        expect(applied).toBe('改后。\n同一句。\n');
    });

    it('全文润色模式直接采用润色结果', () => {
        const onApply = vi.fn();
        const modal = new PolishAIPolishModal(
            {} as never,
            {} as never,
            '旧全文。',
            '选中片段。',
            onApply as unknown as (polishedText: string) => void,
            '长篇小说/测试书',
            -1,
        );
        const internals = modal as unknown as ModalInternals & { resultText: string };
        internals.polishScope = '全文润色';
        internals.resultText = '新全文。';
        internals.applyResult();
        expect(onApply).toHaveBeenCalledWith('新全文。');
    });
});

describe('接线：PolishEditor 把选区起始偏移传给润色弹窗（AR29）', () => {
    it('AI 润色按钮捕获选区偏移并作为构造参数传入', () => {
        const source = readFileSync(path.join(process.cwd(), 'ui/polish-editor.ts'), 'utf8');
        expect(source).toContain('getSelectionStartOffset(');
        expect(source).toMatch(/new PolishAIPolishModal\([\s\S]{0,2000}?project,\s*selectionStart,?\s*\)/);
    });
});