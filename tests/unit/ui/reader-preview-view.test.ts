import { describe, expect, it } from 'vitest';
import { ReaderPreviewView, VIEW_TYPE_READER_PREVIEW } from '@/ui/reader-preview-view';

describe('ReaderPreviewView 视图契约', () => {
    it('视图类型稳定，命令与 view var 共用同一 ID', () => {
        expect(VIEW_TYPE_READER_PREVIEW).toBe('novel-writer-reader-preview');
        expect(typeof ReaderPreviewView).toBe('function');
    });

    it('类骨架暴露 Obsidian 视图必需方法', () => {
        const proto = ReaderPreviewView.prototype;
        for (const method of ['getViewType', 'getDisplayText', 'getIcon', 'onOpen']) {
            expect(typeof (proto as unknown as Record<string, unknown>)[method]).toBe('function');
        }
    });
});
