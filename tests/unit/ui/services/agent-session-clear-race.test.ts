/**
 * Agent 会话存档「清空」与在途写入的竞态（2026-12-05 对抗性审查）
 *
 * 场景：节流 flush 已取走待写快照、正在 append 时，用户点「新会话」。
 * clear() 只删文件、不等 writing 链，在途 append 落盘后会把旧快照写回，
 * 重新打开工作台会「复活」刚刚清空的会话。
 *
 * 这里用一个可控门闩的 adapter 复现：append 卡在半路时调用 clear()，
 * 放行 append 后断言会话档仍然不存在。
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { createAgentSessionStore } from '@/ui/services/agent-session-store';
import type { HarnessSessionSnapshot } from '@/engine/agent/harness/session-snapshot';

interface FakeAdapter {
    files: Map<string, string>;
    dirs: Set<string>;
    appendGate: Promise<void> | null;
    appendStarted: boolean;
    exists: (p: string) => Promise<boolean>;
    read: (p: string) => Promise<string>;
    write: (p: string, c: string) => Promise<void>;
    append: (p: string, c: string) => Promise<void>;
    mkdir: (p: string) => Promise<void>;
    stat: (p: string) => Promise<{ size: number; mtime: number }>;
    remove: (p: string) => Promise<void>;
    list: (p: string) => Promise<{ files: string[]; folders: string[] }>;
}

function makeAdapter(existingProjects: string[]): FakeAdapter {
    const files = new Map<string, string>();
    const dirs = new Set<string>(existingProjects);
    for (const project of existingProjects) {
        const parts = project.split('/');
        for (let i = 1; i <= parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
    }
    const adapter: FakeAdapter = {
        files,
        dirs,
        appendGate: null,
        appendStarted: false,
        exists: async (p: string) => files.has(p) || dirs.has(p),
        read: async (p: string) => {
            const v = files.get(p);
            if (v === undefined) throw new Error(`ENOENT: ${p}`);
            return v;
        },
        write: async (p: string, c: string) => { files.set(p, c); },
        append: async (p: string, c: string) => {
            adapter.appendStarted = true;
            if (adapter.appendGate) await adapter.appendGate;
            files.set(p, (files.get(p) || '') + c);
        },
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
    return adapter;
}

function makeSnapshot(marker: number): HarnessSessionSnapshot {
    return {
        version: 1,
        savedAt: marker,
        context: { projects: ['长篇小说/书A'], activeProject: '长篇小说/书A' },
        events: [],
        history: [],
    } as unknown as HarnessSessionSnapshot;
}

/** 让出若干宏任务，等待 doFlush 走到 append */
async function tick(): Promise<void> {
    await new Promise<void>(resolve => setTimeout(resolve, 0));
}

beforeEach(() => {
    (globalThis as { window?: unknown }).window = {
        setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as number,
        clearTimeout: (id: number) => clearTimeout(id as unknown as NodeJS.Timeout),
    };
});

afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
});

describe('createAgentSessionStore — 清空与在途写入竞态', () => {
    it('在途 append 未落地时 clear()：等待写入完成后再删除，旧快照不得复活', async () => {
        const adapter = makeAdapter(['长篇小说/书A']);
        const app = { vault: { adapter } } as never;
        const store = createAgentSessionStore(app, () => '长篇小说/书A');
        const path = store.path();

        // 先写入第一份快照，制造「存档已存在」
        store.save(makeSnapshot(1));
        await store.flush();
        expect(adapter.files.has(path)).toBe(true);

        // 第二份快照走节流 flush，append 卡在门闩上
        let releaseGate!: () => void;
        adapter.appendGate = new Promise<void>(resolve => { releaseGate = resolve; });
        adapter.appendStarted = false;
        store.save(makeSnapshot(2));
        const flushing = store.flush();
        for (let i = 0; i < 50 && !adapter.appendStarted; i++) await tick();
        expect(adapter.appendStarted).toBe(true);

        // 用户此时点「新会话」
        const clearing = store.clear();
        releaseGate();
        await Promise.all([flushing, clearing]);

        expect(adapter.files.has(path)).toBe(false);
        expect(await store.load()).toBeNull();
    });
});
