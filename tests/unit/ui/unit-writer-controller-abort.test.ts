/**
 * unit-writer-controller-abort.test.ts — 取消/切单元后旧生成续体不得回写（AR27）
 *
 * 背景：引擎层的取消语义修复（generateUnitText 抛 AbortError）只是第一道防线。
 * 控制器里 runAI 的 catch/finally 是跨 await 的续体：取消后立刻重新生成，或切到
 * 另一个单元时，旧续体如果无条件恢复编辑器、置 dirty、flushSave、清 running，
 * 就会覆盖新一轮生成或往新单元落盘。
 *
 * 本测试用真实控制器 + 模拟 generateUnitText 的挂起 Promise 驱动这两个竞态。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { UnitWriterContext } from '../../../engine/mode-unit-writer';

const mocks = vi.hoisted(() => ({
    generateUnitText: vi.fn(),
}));

vi.mock('@/engine/mode-unit-writer', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../engine/mode-unit-writer')>();
    return { ...actual, generateUnitText: mocks.generateUnitText };
});

vi.mock('@/engine/context/association-resolver', () => ({
    resolveAssociations: vi.fn(async () => ({ text: '' })),
}));

vi.mock('@/services/usage-ledger', () => ({
    pushUsageScope: vi.fn(() => () => undefined),
}));

vi.mock('@/ui/components/notice-helpers', () => ({
    showErrorNotice: vi.fn(),
    showWarningNotice: vi.fn(),
    showSuccessNotice: vi.fn(),
}));

vi.mock('@/ui/components/progress/operation-confirm-modal', () => ({
    OperationConfirmModal: { confirm: vi.fn(async () => true) },
}));

import { UnitWriterController } from '@/ui/full-writer/unit-writer-controller';

function makeContext(overrides: Partial<UnitWriterContext> = {}): UnitWriterContext {
    return {
        mode: 'short',
        project: '短篇创作/测试短篇',
        unitNumber: 2,
        unitName: '第2节',
        unitPath: '短篇创作/测试短篇/03-正文/第02节.md',
        outlineSection: '',
        outlineDoc: '',
        storyDoc: '',
        characters: '',
        previousTail: '',
        modeGuide: '',
        targetWords: 3000,
        existingBody: '原始正文',
        ...overrides,
    };
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

function abortError(): Error {
    const error = new Error('aborted');
    error.name = 'AbortError';
    return error;
}

function makeEditor(value: string) {
    return {
        value,
        selectionStart: 0,
        selectionEnd: 0,
        scrollTop: 0,
        scrollHeight: 0,
    };
}

async function until(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
    const start = Date.now();
    while (!predicate()) {
        if (Date.now() - start > timeoutMs) throw new Error('timeout waiting for condition');
        await new Promise(resolve => setTimeout(resolve, 0));
    }
}

type ControllerInternals = Record<string, unknown> & {
    runAI: (action: string) => Promise<void>;
};

interface Harness {
    controller: UnitWriterController;
    internals: ControllerInternals;
    editor: ReturnType<typeof makeEditor>;
    flushes: () => number;
    statuses: string[];
}

function createHarness(): Harness {
    const controller = new UnitWriterController({
        app: { vault: { adapter: {} } } as never,
        plugin: {
            settings: {
                writeContextPreset: 'focus',
                writingPerspective: 'thirdLimited',
                continuationMode: 'auto',
                contentFocus: 'plot',
                writingPace: 'normal',
                proModel: 'test-model',
                maxOutput: 4096,
                contextCompressionMode: 'extractive',
                structuredChangeLines: false,
            },
        } as never,
        aiEngine: {} as never,
        updateTab: vi.fn(),
        refreshTabBar: vi.fn(),
        onOpenDocument: vi.fn(),
        onCreateUnits: vi.fn(),
        onOpenFlow: vi.fn(),
    });
    const editor = makeEditor('原始正文');
    const statuses: string[] = [];
    let flushes = 0;
    const internals = controller as unknown as ControllerInternals;
    internals.ctx = makeContext();
    internals.editorEl = editor;
    internals.flushSave = vi.fn(async () => { flushes += 1; return true; });
    internals.renderToolbar = vi.fn();
    internals.pushHistorySnapshot = vi.fn();
    internals.updateHeaderMeta = vi.fn();
    internals.setAiStatus = vi.fn((text: string) => { statuses.push(text); });
    return { controller, internals, editor, flushes: () => flushes, statuses };
}

describe('UnitWriterController — 取消/切单元后的迟到续体（AR27）', () => {
    beforeEach(() => {
        mocks.generateUnitText.mockReset();
    });

    it('取消后立刻重新生成：旧续体不得恢复正文或落盘', async () => {
        const h = createHarness();
        const first = deferred<string>();
        const second = deferred<string>();
        mocks.generateUnitText
            .mockImplementationOnce(() => first.promise)
            .mockImplementationOnce(() => second.promise);

        const run1 = h.internals.runAI.call(h.controller, 'generate');
        await until(() => mocks.generateUnitText.mock.calls.length === 1);

        h.controller.cancelActiveGeneration();
        const run2 = h.internals.runAI.call(h.controller, 'generate');
        await until(() => mocks.generateUnitText.mock.calls.length === 2);

        // 旧一轮的取消错误迟到：此时新一轮正在生成，编辑器已被第二轮清空
        first.reject(abortError());
        await run1;
        expect(h.editor.value).toBe('');
        expect(h.flushes()).toBe(0);

        second.resolve('第二轮生成结果');
        await run2;
        expect(h.editor.value).toContain('第二轮生成结果');
        expect(h.flushes()).toBe(1);
    });

    it('切单元后迟到的生成结果不得写进新单元', async () => {
        const h = createHarness();
        const pending = deferred<string>();
        mocks.generateUnitText.mockImplementationOnce(() => pending.promise);

        const run = h.internals.runAI.call(h.controller, 'generate');
        await until(() => mocks.generateUnitText.mock.calls.length === 1);

        // 模拟 switchUnit → render：旧单元 ctx/editor 被替换成新单元
        const newEditor = makeEditor('新单元正文');
        h.internals.ctx = makeContext({ unitNumber: 3, unitName: '第3节' });
        h.internals.editorEl = newEditor;

        pending.resolve('旧单元生成结果');
        await run;

        expect(newEditor.value).toBe('新单元正文');
        expect(h.flushes()).toBe(0);
    });
});
