import { describe, expect, it, vi } from 'vitest';
import { VolumeIntroModal } from '@/ui/volume-intro-modal';
import { OperationConfirmModal } from '@/ui/components/progress/operation-confirm-modal';

vi.mock('@/ui/components/progress/operation-confirm-modal', () => ({
    OperationConfirmModal: { confirm: vi.fn() },
}));

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

interface TestModal {
    currentProject: string;
    projectEpoch: number;
    editorText: string;
    selectedStyle: string;
    selectedVersionId: string;
    draftDirty: boolean;
    snapshot: unknown;
    store: {
        saveVariant: ReturnType<typeof vi.fn>;
        updateVariantText: ReturnType<typeof vi.fn>;
        setActive: ReturnType<typeof vi.fn>;
        load: ReturnType<typeof vi.fn>;
        saveDraft: ReturnType<typeof vi.fn>;
        deleteVersion: ReturnType<typeof vi.fn>;
    };
    render: ReturnType<typeof vi.fn>;
    saveAsVersion(): Promise<void>;
    saveChanges(): Promise<void>;
    adoptSelected(): Promise<void>;
    loadProject(): Promise<void>;
    adoptVersion(versionId: string): Promise<void>;
    deleteVersion(versionId: string): Promise<void>;
}

function makeModal(): TestModal {
    return Object.assign(Object.create(VolumeIntroModal.prototype), {
        currentProject: '项目甲',
        projectEpoch: 0,
        editorText: '旧项目的全书简介',
        selectedStyle: 'hook',
        selectedVersionId: 'v-old',
        draftDirty: true,
        snapshot: null,
        store: {
            saveVariant: vi.fn(),
            updateVariantText: vi.fn(),
            setActive: vi.fn(),
            load: vi.fn().mockResolvedValue({ versions: [], draft: '' }),
            saveDraft: vi.fn().mockResolvedValue(undefined),
            deleteVersion: vi.fn().mockResolvedValue(undefined),
        },
        render: vi.fn().mockResolvedValue(undefined),
    }) as unknown as TestModal;
}

function switchProject(modal: TestModal): void {
    modal.currentProject = '项目乙';
    modal.projectEpoch += 1;
}

describe('VolumeIntroModal 保存期间切换项目', () => {
    it('保存新版本时切走项目，不把旧项目简介写成新项目草稿', async () => {
        const gate = deferred<{ id: string }>();
        const modal = makeModal();
        modal.store.saveVariant.mockReturnValue(gate.promise);

        const saving = modal.saveAsVersion();
        await Promise.resolve();
        expect(modal.store.saveVariant).toHaveBeenCalledWith('项目甲', expect.objectContaining({
            text: '旧项目的全书简介',
        }));

        switchProject(modal);
        gate.resolve({ id: 'v-new' });
        await saving;

        expect(modal.store.load).not.toHaveBeenCalled();
        expect(modal.store.saveDraft).not.toHaveBeenCalled();
        expect(modal.render).not.toHaveBeenCalled();
    });

    it('保存当前版本时切走项目，不加载也不重绘新项目', async () => {
        const gate = deferred<void>();
        const modal = makeModal();
        modal.store.updateVariantText.mockReturnValue(gate.promise);

        const saving = modal.saveChanges();
        await Promise.resolve();
        expect(modal.store.updateVariantText).toHaveBeenCalledWith('项目甲', 'v-old', '旧项目的全书简介');

        switchProject(modal);
        gate.resolve();
        await saving;

        expect(modal.store.load).not.toHaveBeenCalled();
        expect(modal.render).not.toHaveBeenCalled();
    });

    it('加载项目时切走项目，旧项目快照不覆盖新项目', async () => {
        const gate = deferred<{ index: { version: number; activeId: string; items: unknown[] }; versions: { id: string; text: string }[]; draft: string }>();
        const modal = makeModal();
        modal.store.load.mockReturnValue(gate.promise);

        const loading = modal.loadProject();
        expect(modal.store.load).toHaveBeenCalledWith('项目甲');

        switchProject(modal);
        modal.snapshot = null;
        modal.editorText = '新项目占位';
        gate.resolve({
            index: { version: 1, activeId: 'v-a', items: [] },
            versions: [{ id: 'v-a', text: '旧项目加载结果' }],
            draft: '',
        });
        await loading;

        expect(modal.snapshot).toBeNull();
        expect(modal.editorText).toBe('新项目占位');
    });

    it('版本行采用时切走项目，不加载旧项目快照', async () => {
        const gate = deferred<void>();
        const modal = makeModal();
        modal.store.setActive.mockReturnValue(gate.promise);

        const adopting = modal.adoptVersion('v-old');
        await Promise.resolve();
        expect(modal.store.setActive).toHaveBeenCalledWith('项目甲', 'v-old');

        switchProject(modal);
        gate.resolve();
        await adopting;

        expect(modal.store.load).not.toHaveBeenCalled();
        expect(modal.render).not.toHaveBeenCalled();
    });

    it('版本行删除确认期间切走项目，不在新项目上删除或重载', async () => {
        vi.mocked(OperationConfirmModal.confirm).mockResolvedValue(true);
        const gate = deferred<void>();
        const modal = makeModal();
        modal.store.deleteVersion.mockReturnValue(gate.promise);

        const deleting = modal.deleteVersion('v-old');
        await vi.waitFor(() => {
            expect(modal.store.deleteVersion).toHaveBeenCalledWith('项目甲', 'v-old');
        });

        switchProject(modal);
        gate.resolve();
        await deleting;

        expect(modal.store.load).not.toHaveBeenCalled();
        expect(modal.render).not.toHaveBeenCalled();
    });

    it('采用版本时切走项目，不把旧项目快照写进新项目', async () => {
        const gate = deferred<void>();
        const modal = makeModal();
        modal.store.setActive.mockReturnValue(gate.promise);

        const saving = modal.adoptSelected();
        await Promise.resolve();
        expect(modal.store.setActive).toHaveBeenCalledWith('项目甲', 'v-old');

        switchProject(modal);
        gate.resolve();
        await saving;

        expect(modal.store.load).not.toHaveBeenCalled();
        expect(modal.render).not.toHaveBeenCalled();
    });
});
