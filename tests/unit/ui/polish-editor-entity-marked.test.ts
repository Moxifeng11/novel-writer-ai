import { describe, expect, it, vi } from 'vitest';
import { buildEntityMarkedFragment } from '@/ui/polish-editor';

/**
 * 文笔编辑器实体标记：Document 级 createSpan 会把 span 挂到 Document 上，
 * 真实 Obsidian 必然抛 HierarchyRequestError。这里用会抛错的 createSpan/createEl
 * 锁住「必须创建游离节点」。
 */

interface FakeEl {
    tagName: string;
    className: string;
    contentEditable: string;
    dataset: Record<string, string>;
    title: string;
    style: { setProperty: ReturnType<typeof vi.fn> };
    text: string;
    setText(text: string): void;
}

interface FakeFragment {
    children: Array<FakeEl | { kind: 'text'; text: string }>;
    appendChild(node: FakeEl | { kind: 'text'; text: string }): void;
}

function makeDoc(): { doc: Document; fragment: FakeFragment } {
    const fragment: FakeFragment = {
        children: [],
        appendChild(node) { this.children.push(node); },
    };
    const documentLevel = (): never => { throw new Error('Only one element on document allowed'); };
    const doc = {
        createDocumentFragment: () => fragment,
        createTextNode: (text: string) => ({ kind: 'text', text }),
        createElement: (tag: string): FakeEl => ({
            tagName: tag,
            className: '',
            contentEditable: '',
            dataset: {},
            title: '',
            style: { setProperty: vi.fn() },
            text: '',
            setText(text: string) { this.text = text; },
        }),
        createEl: documentLevel,
        createSpan: documentLevel,
    } as unknown as Document;
    return { doc, fragment };
}

describe('buildEntityMarkedFragment', () => {
    it('实体标记创建游离 span，不触发 Document#createSpan 崩溃', () => {
        const { doc, fragment } = makeDoc();
        const result = buildEntityMarkedFragment(
            '张三走进来',
            new Map([['张三', { type: 'character', color: '#ff0000' }]]),
            { character: '角色' },
            doc,
        );

        expect(result).toBe(fragment as unknown as DocumentFragment);
        expect(fragment.children).toHaveLength(2);
        const span = fragment.children[0] as FakeEl;
        expect(span.tagName).toBe('span');
        expect(span.className).toBe('nw-entity-tag nw-entity-character');
        expect(span.dataset.entityName).toBe('张三');
        expect(span.text).toBe('张三');
        expect(span.style.setProperty).toHaveBeenCalledWith('--nw-entity-color', '#ff0000');
    });

    it('无实体时只产生文本节点', () => {
        const { doc, fragment } = makeDoc();
        buildEntityMarkedFragment('普通正文', new Map(), {}, doc);
        expect(fragment.children).toHaveLength(1);
        expect(fragment.children[0]).toEqual({ kind: 'text', text: '普通正文' });
    });
});
