/**
 * Agent 会话存档作用域守卫（2026-12-01）
 *
 * 场景：项目被删除/改名后，工作台仍有节流中的待写快照。
 * 旧实现 flush 只做 ensureFolder + append，会把快照写回已删除项目的
 * `.sessions/agent/<旧hash>.jsonl`（删除项目“复活”/改名后新旧路径分叉）。
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { createAgentSessionStore } from '@/ui/services/agent-session-store';
import type { HarnessSessionSnapshot } from '@/engine/agent/harness/session-snapshot';

interface FakeAdapter {
    files: Map<string, string>;
    dirs: Set<string>;
    exists: (p: string) => Promise<boolean>;
    read: (p: string) => Promise<string>;
    write: (p: string, c: string) => Promise<void>;
    append: (p: string, c: string) => Promise<void>;
    mkdir: (p: string) => Promise<void>;
    stat: (p: string) => Promise<{ size: number; mtime: number }>;
    remove: (p: string) => Promise<void>;
    list: (p: string) => Promise<{ files: string[]; folders: string[] }>;
}

/** 最小 vault adapter：项目目录通过 dirs 模拟 */
function makeAdapter(existingProjects: string[]): FakeAdapter {
    const files = new Map<string, string>();
    const dirs = new Set<string>(existingProjects);
    for (const project of existingProjects) {
        const parts = project.split('/');
        for (let i = 1; i <= parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
    }
    return {
        files,
        dirs,
        exists: async (p: string) => files.has(p) || dirs.has(p),
        read: async (p: string) => {
            const v = files.get(p);
            if (v === undefined) throw new Error(`ENOENT: ${p}`);
            return v;
        },
        write: async (p: string, c: string) => { files.set(p, c); },
        append: async (p: string, c: string) => { files.set(p, (files.get(p) || '') + c); },
        mkdir: async (p: string) => { dirs.add(p); },
        stat: async (p: string) => {
            const v = files.get(p);
            if (v === undefined) throw new Error(`ENOENT: ${p}`);
            return { size: v.length, mtime: Date.now() };
        },
        remove: async (p: string) => { files.delete(p); },
        list: async (p: string) => {
            const prefix = p.endsWith('/') ? p : `${p}/`;
            return {
                files: [...files.keys()].filter(x => x.startsWith(prefix) && !x.slice(prefix.length).includes('/')),
                folders: [...dirs].filter(x => x.startsWith(prefix) && !x.slice(prefix.length).includes('/')),
            };
        },
    };
}

function makeSnapshot(): HarnessSessionSnapshot {
    return {
        version: 1,
        savedAt: Date.now(),
        context: { projects: ['长篇小说/书A'], activeProject: '长篇小说/书A' },
        events: [],
        history: [],
    } as unknown as HarnessSessionSnapshot;
}

beforeEach(() => {
    // 存档节流用 window.setTimeout；node 环境没有 window
    (globalThis as { window?: unknown }).window = {
        setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as number,
        clearTimeout: (id: number) => clearTimeout(id as unknown as NodeJS.Timeout),
    };
});

afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
});

describe('createAgentSessionStore — 作用域守卫', () => {
    it('项目已删除：flush 丢弃待写快照，不重建已删项目的会话档', async () => {
        const adapter = makeAdapter([]); // 项目不存在
        const app = { vault: { adapter } } as never;
        const store = createAgentSessionStore(app, () => '长篇小说/书A');

        store.save(makeSnapshot());
        await store.flush();

        const written = [...adapter.files.keys()].filter(p => p.endsWith('.jsonl'));
        expect(written).toEqual([]);
    });

    it('项目仍存在：正常写入会话档', async () => {
        const adapter = makeAdapter(['长篇小说/书A']);
        const app = { vault: { adapter } } as never;
        const store = createAgentSessionStore(app, () => '长篇小说/书A');

        store.save(makeSnapshot());
        await store.flush();

        const written = [...adapter.files.keys()].filter(p => p.endsWith('.jsonl'));
        expect(written).toHaveLength(1);
        expect(adapter.files.get(written[0])).toContain('"version":1');
    });

    it('作用域 exists 查询自身报错时按存在处理（瞬时报错不丢存档）', async () => {
        const adapter = makeAdapter(['长篇小说/书A']);
        const original = adapter.exists;
        adapter.exists = async (p: string) => {
            // 只有作用域查询报错；目录检查仍走真实实现
            if (p === '长篇小说/书A') throw new Error('EBUSY');
            return original(p);
        };
        const app = { vault: { adapter } } as never;
        const store = createAgentSessionStore(app, () => '长篇小说/书A');

        store.save(makeSnapshot());
        await store.flush();

        const written = [...adapter.files.keys()].filter(p => p.endsWith('.jsonl'));
        expect(written).toHaveLength(1);
    });
});
