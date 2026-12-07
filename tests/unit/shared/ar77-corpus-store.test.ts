/**
 * ar77-corpus-store.test.ts — 语料单元持久化（AR77 缺陷 144）
 *
 * 语义要点（每条都对应真实风险）：
 *  1. 同 key 覆盖而非累加——同书重拆不该让单元无限增长；
 *  2. 读失败禁止写回——否则一次同步冲突就能把用户积累的语料洗成空；
 *  3. 解析失败按空集合展示，但本次会话不覆盖磁盘。
 */
import { describe, expect, it, vi } from 'vitest';
import type { App } from 'obsidian';
import { CorpusUnitStore, mergeCorpusUnits } from '@/shared/corpus-unit-store';
import type { CorpusUnit } from '@/shared/corpus-unit';

function unit(name: string, kernel = 'k', kind: CorpusUnit['kind'] = 'character'): CorpusUnit {
    return { id: `cu_${name}`, kind, name, triggers: [name], kernel, source: 'test' };
}

/** 内存版 vault adapter 替身 */
function fakeApp(initial: string | null, opts: { readThrows?: boolean } = {}) {
    let stored = initial;
    const app = {
        vault: {
            adapter: {
                exists: async () => stored !== null,
                read: async () => {
                    if (opts.readThrows) throw new Error('EACCES');
                    return stored ?? '';
                },
                write: vi.fn(async (_p: string, content: string) => { stored = content; }),
                mkdir: async () => undefined,
            },
        },
    };
    return { app: app as unknown as App, getStored: () => stored };
}

describe('AR77：语料合并', () => {
    it('同 key 用新值覆盖（同书重拆不累加）', () => {
        const merged = mergeCorpusUnits(
            [unit('纪宁', '旧内核')],
            [unit('纪宁', '新内核')],
        );
        expect(merged).toHaveLength(1);
        expect(merged[0].kernel).toBe('新内核');
    });

    it('不同 key 保留双方', () => {
        const merged = mergeCorpusUnits([unit('纪宁')], [unit('韩老魔')]);
        expect(merged.map(u => u.name).sort()).toEqual(['纪宁', '韩老魔'].sort());
    });

    it('kind 不同视为不同单元', () => {
        const merged = mergeCorpusUnits(
            [unit('韩老魔', 'k', 'character')],
            [unit('韩老魔', 'k', 'narrative')],
        );
        expect(merged).toHaveLength(2);
    });
});

describe('AR77：存储读写', () => {
    it('文件不存在 → 空集合', async () => {
        const { app } = fakeApp(null);
        const store = new CorpusUnitStore(app);
        expect(await store.load()).toEqual([]);
    });

    it('正常读写往返', async () => {
        const { app, getStored } = fakeApp(null);
        const store = new CorpusUnitStore(app);
        const ok = await store.save([unit('纪宁')]);
        expect(ok).toBe(true);
        const parsed = JSON.parse(getStored()!) as { units: CorpusUnit[] };
        expect(parsed.units[0].name).toBe('纪宁');
    });

    it('upsert 合并已有单元', async () => {
        const { app, getStored } = fakeApp(null);
        const store = new CorpusUnitStore(app);
        await store.save([unit('纪宁')]);
        const merged = await store.upsert([unit('韩老魔')]);
        expect(merged.map(u => u.name).sort()).toEqual(['纪宁', '韩老魔'].sort());
        const parsed = JSON.parse(getStored()!) as { units: CorpusUnit[] };
        expect(parsed.units).toHaveLength(2);
    });

    it('读失败 → 禁止覆盖写（不洗掉磁盘数据）', async () => {
        const existing = JSON.stringify({ version: 1, updatedAt: 1, units: [unit('旧语料')] });
        const { app, getStored } = fakeApp(existing, { readThrows: true });
        const store = new CorpusUnitStore(app);

        await store.load();              // 触发读失败
        const ok = await store.save([]); // 尝试清空

        expect(ok).toBe(false);
        expect(getStored()).toBe(existing); // 磁盘原样
    });

    it('解析失败 → 展示为空但同样禁止覆盖', async () => {
        const broken = '{ this is not json';
        const { app, getStored } = fakeApp(broken);
        const store = new CorpusUnitStore(app);

        expect(await store.load()).toEqual([]);
        const ok = await store.save([unit('新')]);
        expect(ok).toBe(false);
        expect(getStored()).toBe(broken);
    });

    it('过滤掉没有名字的脏条目', async () => {
        const raw = JSON.stringify({
            version: 1,
            updatedAt: 1,
            units: [{ name: '' }, { name: '纪宁', kind: 'character', triggers: ['纪宁'], kernel: 'k', source: 's', id: 'x' }],
        });
        const { app } = fakeApp(raw);
        const store = new CorpusUnitStore(app);
        const units = await store.load();
        expect(units).toHaveLength(1);
        expect(units[0].name).toBe('纪宁');
    });
});
