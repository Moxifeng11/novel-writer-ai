/**
 * 版本与备份中心弹窗的生命周期测试。
 *
 * 覆盖两处回归：
 * 1. 关闭后重新打开时，旧扫描的迟到结果不能渲染进新弹窗；
 * 2. 「回滚」双击不能在确认框还开着时再弹第二个。
 *
 * 环境：node 无 jsdom，用 obsidian 模块级替身 + FakeEl 桩。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeEl, stubDocument } from './support/fake-dom';

/** 可控的备份扫描返回：默认立即返回，测试可 hold 住以复现关闭后的迟到结果 */
const backupGate = vi.hoisted(() => {
    let pending: Promise<unknown> | null = null;
    let resolvePending: ((value: unknown) => void) | null = null;
    return {
        hold(): void {
            pending = new Promise((resolve) => { resolvePending = resolve; });
        },
        take(): Promise<unknown> | null {
            const current = pending;
            pending = null;
            return current;
        },
        release(value: unknown): void {
            resolvePending?.(value);
            resolvePending = null;
        },
    };
});

/** 可控的确认框：记录调用次数并挂起，直到测试释放 */
const confirmGate = vi.hoisted(() => {
    let calls = 0;
    let resolvePending: ((value: boolean) => void) | null = null;
    return {
        get calls(): number {
            return calls;
        },
        hold(): Promise<boolean> {
            calls += 1;
            return new Promise((resolve) => { resolvePending = resolve; });
        },
        release(value: boolean): void {
            resolvePending?.(value);
            resolvePending = null;
        },
    };
});

vi.mock('obsidian', async () => {
    const { FakeEl: El } = await import('./support/fake-dom');
    class ModalStub {
        app: unknown;
        contentEl = new El('div');
        modalEl = new El('div');
        titleEl = new El('h2');
        constructor(app: unknown) {
            this.app = app;
        }
        open(): void { /* 测试手动调 onOpen */ }
        close(): void { /* 测试手动调 onClose */ }
    }
    class NoticeStub {
        constructor(public message: string) {}
    }
    class TFileStub {}
    return {
        Modal: ModalStub,
        Notice: NoticeStub,
        TFile: TFileStub,
        sanitizeHTMLToDom: (html: string) => ({ html }),
    };
});

vi.mock('@/shared/project-catalog', () => ({ listProjectIds: () => [] }));
vi.mock('@/domains/kernel/project-locator', () => ({ projectDisplayName: (p: string) => p }));
vi.mock('@/shared/engine-names', () => ({ ENGINE_NAMES: { CHAPTER_VERSION_SERVICE: 'chapterVersion' } }));
vi.mock('@/i18n', () => ({ t: (key: string) => key }));
vi.mock('@/ui/components/empty-state', async () => {
    const { FakeEl: El } = await import('./support/fake-dom');
    return {
        createEmptyState: () => {
            const el = new El('div');
            el.textContent = '空态';
            return el;
        },
    };
});
vi.mock('@/ui/components/notice-helpers', () => ({
    showErrorNotice: vi.fn(),
    showSuccessNotice: vi.fn(),
}));
vi.mock('@/ui/chapter-version-modal', () => ({
    ChapterVersionModal: class {
        open(): void { /* 桩 */ }
    },
}));
vi.mock('@/ui/components/progress', () => ({
    OperationConfirmModal: class {
        static confirm(): Promise<boolean> {
            return confirmGate.hold();
        }
    },
}));
vi.mock('@/services/backup-center-service', () => ({
    collectBackupCenter: async () => {
        const held = backupGate.take();
        if (held) return held;
        return {
            project: '项目A',
            entries: [],
            summary: { version: 0, 'step-result': 0, 'settings-backup': 0 },
            rollbackCount: 0,
        };
    },
}));

import { BackupCenterModal } from '@/ui/backup-center-modal';

beforeEach(() => { stubDocument(); });
afterEach(() => { delete (globalThis as { document?: unknown }).document; });

function makeModal(): BackupCenterModal {
    return new BackupCenterModal(
        { vault: {} } as never,
        { getActiveProject: () => '项目A', engineRegistry: { getOrNull: () => null } } as never,
        '项目A',
    );
}

describe('BackupCenterModal · 关闭/重开', () => {
    it('旧扫描的迟到结果不会写入新弹窗', async () => {
        backupGate.hold();
        const modal = makeModal();
        (modal as unknown as { onOpen: () => void }).onOpen();
        (modal as unknown as { onClose: () => void }).onClose();
        (modal as unknown as { onOpen: () => void }).onOpen();
        await new Promise(resolve => setTimeout(resolve, 20));

        backupGate.release({
            project: '旧项目',
            entries: [],
            summary: { version: 0, 'step-result': 0, 'settings-backup': 0 },
            rollbackCount: 0,
        });
        await new Promise(resolve => setTimeout(resolve, 20));

        const body = (modal as unknown as { bodyEl: FakeEl }).bodyEl;
        expect(body.allText()).toContain('项目A');
        expect(body.allText()).not.toContain('旧项目');
    });

    it('关闭后清空 bodyEl 引用，避免旧续体继续渲染', () => {
        const modal = makeModal();
        (modal as unknown as { onOpen: () => void }).onOpen();
        (modal as unknown as { onClose: () => void }).onClose();
        expect((modal as unknown as { bodyEl: FakeEl | null }).bodyEl).toBeNull();
    });
});

describe('BackupCenterModal · 回滚防重入', () => {
    it('确认框未关闭时连续点击回滚只弹一次', async () => {
        const modal = makeModal();
        const entry = {
            kind: 'version',
            path: '项目A/x.md',
            label: 'x',
            detail: '',
            version: { sourcePath: '项目A/x.md', contentKey: 'x', version: 1 },
        };
        const view = modal as unknown as { rollback: (e: unknown) => Promise<void> };
        void view.rollback(entry);
        void view.rollback(entry);
        expect(confirmGate.calls).toBe(1);

        confirmGate.release(false);
        await new Promise(resolve => setTimeout(resolve, 10));
        expect((modal as unknown as { actionBusy: boolean }).actionBusy).toBe(false);
    });
});

describe('BackupCenterModal · 条目展开', () => {
    it('单类超过 60 条时显示“显示更多”，点击后展开全部', () => {
        const modal = makeModal();
        const body = new FakeEl('div');
        (modal as unknown as { bodyEl: FakeEl }).bodyEl = body;
        const entries = Array.from({ length: 61 }, (_, i) => ({
            kind: 'version',
            path: `项目A/${i}.md`,
            label: `v${i}`,
            detail: '',
            version: { sourcePath: `项目A/${i}.md`, contentKey: `k${i}`, version: 1 },
        }));
        (modal as unknown as { render: (report: unknown) => void }).render({
            project: '项目A',
            entries,
            summary: { version: 61, 'step-result': 0, 'settings-backup': 0 },
            rollbackCount: 0,
        });

        expect(body.findAll('nw-asset-row')).toHaveLength(60);
        // 该测试把 t() 桩成返回 key，故按 key 断言，避免文案变更让用例失真。
        expect(body.allText()).toContain('backupCenterPanel.showMore');

        const more = body.findAll('nw-btn-secondary').find((el) => el.textContent.includes('backupCenterPanel.showMore'));
        more?.dispatch('click');

        expect(body.findAll('nw-asset-row')).toHaveLength(61);
        expect(body.allText()).not.toContain('显示更多');
    });
});
