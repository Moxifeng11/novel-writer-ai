/**
 * 视图关闭后迟到加载结果不得继续渲染的回归测试。
 *
 * 覆盖三处 P2 缺陷：规划画布、设定实体图、开书探讨。它们都在 onOpen 里
 * 发起异步读取，关闭后旧续体仍会 render，向已分离 DOM 写内容。
 *
 * 环境是 node（无 jsdom）：直接 Object.create(视图原型) 注入 deferred 依赖，
 * 只触发目标方法，不构造真实 ItemView / Modal。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubDocument } from './support/fake-dom';

const openingGate = vi.hoisted(() => {
    let resolve: ((value: unknown) => void) | null = null;
    const promise = new Promise<unknown>((r) => { resolve = r; });
    return {
        promise,
        release(value: unknown): void { resolve?.(value); },
    };
});

vi.mock('@/engine/opening-explore-service', () => ({
    loadOpeningExplore: () => openingGate.promise,
    saveOpeningExploreStep: async () => undefined,
}));

import { PlanningCanvasView } from '@/ui/views/planning-canvas-view';
import { MemoryGraphView } from '@/ui/views/memory-graph-view';
import { OpeningExploreModal } from '@/ui/opening-explore-modal';

interface Deferred<T> {
    promise: Promise<T>;
    resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
}

function emptyEl(): HTMLElement {
    return { empty: vi.fn() } as unknown as HTMLElement;
}

beforeEach(() => { stubDocument(); });
afterEach(() => { delete (globalThis as { document?: unknown }).document; });

describe('规划画布 · 关闭后迟到画布不渲染', () => {
    it('加载中关闭视图，旧 store.load 结果被丢弃', async () => {
        const gate = deferred<unknown>();
        type Internals = {
            project: string;
            loadSeq: number;
            store: { load: (project: string) => Promise<unknown> } | null;
            contentEl: HTMLElement;
            pendingDeleteTimer: number | null;
            keyboardHandler: ((event: KeyboardEvent) => void) | null;
            render: () => void;
            reload: () => Promise<void>;
            onClose: () => Promise<void>;
        };
        const view = Object.create(PlanningCanvasView.prototype) as Internals;
        view.project = '项目A';
        view.loadSeq = 0;
        view.store = { load: () => gate.promise };
        view.contentEl = emptyEl();
        view.pendingDeleteTimer = null;
        view.keyboardHandler = null;
        view.render = vi.fn();

        const loading = view.reload();
        await view.onClose();
        gate.resolve({ nodes: [], edges: [], notes: [] });
        await loading;

        expect(view.render).not.toHaveBeenCalled();
    });
});

describe('设定实体图 · 关闭后迟到关系图不渲染', () => {
    it('加载中关闭视图，旧 service.load 结果被丢弃', async () => {
        const gate = deferred<unknown>();
        type Internals = {
            project: string;
            loadSeq: number;
            service: { load: (project: string) => Promise<unknown> } | null;
            contentEl: HTMLElement;
            render: () => void;
            reload: () => Promise<void>;
            onClose: () => Promise<void>;
        };
        const view = Object.create(MemoryGraphView.prototype) as Internals;
        view.project = '项目A';
        view.loadSeq = 0;
        view.service = { load: () => gate.promise };
        view.contentEl = emptyEl();
        view.render = vi.fn();

        const loading = view.reload();
        await view.onClose();
        gate.resolve({ cards: [], graph: { edges: [] } });
        await loading;

        expect(view.render).not.toHaveBeenCalled();
    });
});

describe('开书探讨 · 关闭后迟到的答案不重绘', () => {
    it('读取答案期间关闭弹窗，旧读取结果不渲染', async () => {
        type Internals = {
            project: string;
            loadSeq: number;
            closed: boolean;
            fs: unknown;
            answers: Record<string, string>;
            current: number;
            draft: string;
            listEl: HTMLElement | null;
            mainEl: HTMLElement | null;
            contentEl: HTMLElement;
            saveDraft: () => Promise<boolean>;
            render: () => void;
            load: () => Promise<void>;
            onClose: () => void;
        };
        const view = Object.create(OpeningExploreModal.prototype) as Internals;
        view.project = '项目A';
        view.loadSeq = 0;
        view.closed = false;
        view.fs = {};
        view.answers = {};
        view.current = 0;
        view.draft = '';
        view.listEl = null;
        view.mainEl = null;
        view.contentEl = emptyEl();
        view.saveDraft = async () => true;
        view.render = vi.fn();

        const loading = view.load();
        view.onClose();
        openingGate.release({ step1: '答案' });
        await loading;

        expect(view.render).not.toHaveBeenCalled();
    });
});
