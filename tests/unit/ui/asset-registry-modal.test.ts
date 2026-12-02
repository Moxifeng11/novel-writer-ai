import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from 'obsidian';
import { stubDocument, asFake } from './support/fake-dom';

const mocks = vi.hoisted(() => ({ collect: vi.fn() }));

vi.mock('@/engine/asset-registry', () => ({ collectAssetRegistry: mocks.collect }));

import { AssetRegistryModal } from '@/ui/asset-registry-modal';

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => { resolve = res; });
    return { promise, resolve };
}

const report = {
    project: '项目甲',
    summary: { rules: 0, 'prompt-template': 0, 'style-fingerprint': 0, 'knowledge-book': 0, 'writing-profile': 0 },
    effective: [],
    entries: [],
};

beforeEach(() => {
    stubDocument();
    mocks.collect.mockReset();
});

describe('AssetRegistryModal 加载生命周期', () => {
    it('关闭后迟到的资产报告不写入内容区', async () => {
        const gate = deferred<typeof report>();
        mocks.collect.mockReturnValue(gate.promise);
        const modal = new AssetRegistryModal(new App(), {} as never, '项目甲');
        modal.onOpen();
        const root = asFake(modal.contentEl);

        modal.onClose();
        gate.resolve(report);
        await gate.promise;
        await Promise.resolve();

        expect(root.children).toHaveLength(0);
    });
});
