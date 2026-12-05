import { afterEach, describe, expect, it } from 'vitest';
import { Vault } from '../../__mocks__/obsidian';
import { getUsageLedger, resetUsageLedger, type UsageRecord } from '../../../services/usage-ledger';

const LEDGER_PATH = '.obsidian/plugins/novel-writer-ai/data/usage-ledger.json';

function storeOf(vault: Vault): Map<string, string> {
    return (vault.adapter as unknown as { _store: Map<string, string> })._store;
}

function adapterOf(vault: Vault): {
    read: (path: string) => Promise<string>;
    write: (path: string, data: string) => Promise<void>;
    rename: (oldPath: string, newPath: string) => Promise<void>;
} {
    return vault.adapter as unknown as {
        read: (path: string) => Promise<string>;
        write: (path: string, data: string) => Promise<void>;
        rename: (oldPath: string, newPath: string) => Promise<void>;
    };
}

function sampleRecord(overrides: Partial<UsageRecord> = {}): Omit<UsageRecord, 'id'> {
    return {
        at: 1_700_000_000_000,
        source: 'ai',
        model: 'corrupt-test-model',
        promptTokens: 10,
        completionTokens: 20,
        totalTokens: 30,
        durationMs: 100,
        status: 'ok',
        ...overrides,
    };
}

function corruptBackupPaths(store: Map<string, string>): string[] {
    return [...store.keys()].filter(path => path.startsWith(`${LEDGER_PATH}.corrupt-`));
}

afterEach(() => {
    resetUsageLedger();
});

describe('usage-ledger — 损坏账本不覆盖历史（D3 同族）', () => {
    it('JSON 截断：留档原文、重建后可继续记账', async () => {
        const vault = new Vault();
        const store = storeOf(vault);
        const truncated = '{"version":1,"records":[{"id":"usage_1"';
        store.set(LEDGER_PATH, truncated);

        const ledger = getUsageLedger({ vault } as never);
        await ledger.record(sampleRecord());
        await ledger.flush();

        const backups = corruptBackupPaths(store);
        expect(backups).toHaveLength(1);
        expect(store.get(backups[0])).toBe(truncated);

        const rebuilt = JSON.parse(store.get(LEDGER_PATH) ?? '{}') as { records: UsageRecord[] };
        expect(rebuilt.records).toHaveLength(1);
        expect(rebuilt.records[0].model).toBe('corrupt-test-model');
        expect(ledger.list()).toHaveLength(1);
    });

    it('结构非法（records 不是数组）：同样留档原文并重建', async () => {
        const vault = new Vault();
        const store = storeOf(vault);
        const broken = JSON.stringify({ version: 1, records: 'oops' });
        store.set(LEDGER_PATH, broken);

        const ledger = getUsageLedger({ vault } as never);
        await ledger.record(sampleRecord());
        await ledger.flush();

        const backups = corruptBackupPaths(store);
        expect(backups).toHaveLength(1);
        expect(store.get(backups[0])).toBe(broken);
        const rebuilt = JSON.parse(store.get(LEDGER_PATH) ?? '{}') as { records: UsageRecord[] };
        expect(rebuilt.records).toHaveLength(1);
    });

    it('records 数组里混入非对象条目：按结构非法留档', async () => {
        const vault = new Vault();
        const store = storeOf(vault);
        const broken = JSON.stringify({ version: 1, records: [{ id: 'usage_1' }, 42] });
        store.set(LEDGER_PATH, broken);

        const ledger = getUsageLedger({ vault } as never);
        await ledger.load();

        expect(corruptBackupPaths(store)).toHaveLength(1);
        expect(store.has(LEDGER_PATH)).toBe(false);
        expect(ledger.list()).toHaveLength(0);
    });

    it('读失败：记录只进内存，flush 不得覆盖磁盘原文件', async () => {
        const vault = new Vault();
        const store = storeOf(vault);
        const sentinel = '{"version":1,"records":[{"id":"usage_1","model":"old"}]}';
        store.set(LEDGER_PATH, sentinel);
        const adapter = adapterOf(vault);
        adapter.read = async () => { throw new Error('EACCES: permission denied'); };

        const ledger = getUsageLedger({ vault } as never);
        await ledger.record(sampleRecord());
        await ledger.flush();
        await ledger.record(sampleRecord());
        await ledger.flush();

        expect(ledger.list()).toHaveLength(2);
        expect(store.get(LEDGER_PATH)).toBe(sentinel);
        expect(corruptBackupPaths(store)).toHaveLength(0);
    });

    it('读失败时清空操作也不得覆盖磁盘原文件', async () => {
        const vault = new Vault();
        const store = storeOf(vault);
        const sentinel = '{"version":1,"records":[{"id":"usage_1","model":"old"}]}';
        store.set(LEDGER_PATH, sentinel);
        const adapter = adapterOf(vault);
        adapter.read = async () => { throw new Error('EIO: i/o error'); };

        const ledger = getUsageLedger({ vault } as never);
        await ledger.load();
        await ledger.clear();

        expect(store.get(LEDGER_PATH)).toBe(sentinel);
    });

    it('损坏且留档失败：禁止写盘，原文件保持不变', async () => {
        const vault = new Vault();
        const store = storeOf(vault);
        const broken = '{"version":1,"records":';
        store.set(LEDGER_PATH, broken);
        const adapter = adapterOf(vault);
        adapter.rename = async () => { throw new Error('rename not supported'); };
        const originalWrite = adapter.write.bind(adapter);
        adapter.write = async (path: string, data: string) => {
            if (path.startsWith(`${LEDGER_PATH}.corrupt-`)) throw new Error('backup write failed');
            return originalWrite(path, data);
        };

        const ledger = getUsageLedger({ vault } as never);
        await ledger.record(sampleRecord());
        await ledger.flush();

        expect(store.get(LEDGER_PATH)).toBe(broken);
        expect(corruptBackupPaths(store)).toHaveLength(0);
        expect(ledger.list()).toHaveLength(1);
    });

    it('正常账本仍能读回并追加，不产生留档文件', async () => {
        const vault = new Vault();
        const store = storeOf(vault);
        const existing = { ...sampleRecord({ model: 'history-model' }), id: 'usage_1' } as UsageRecord;
        store.set(LEDGER_PATH, JSON.stringify({ version: 1, records: [existing] }));

        const ledger = getUsageLedger({ vault } as never);
        await ledger.record(sampleRecord());
        await ledger.flush();

        expect(corruptBackupPaths(store)).toHaveLength(0);
        expect(ledger.list()).toHaveLength(2);
        expect(ledger.list()[1].model).toBe('history-model');
    });
});
