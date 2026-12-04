/**
 * Agent 会话落盘失败的用户可见性（DSH-20261205-P3）
 *
 * 旧实现：`.jsonl` 追加失败只 log.warn —— 用户以为对话已存档，重开工作台却恢复不到。
 * 现在首次失败必须弹 Notice；节流 flush 会反复失败，因此只提示一次。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createAgentSessionStore } from '@/ui/services/agent-session-store';
import type { HarnessSessionSnapshot } from '@/engine/agent/harness/session-snapshot';

const noticeLog = vi.hoisted(() => [] as Array<{ message: string; timeout?: number }>);

vi.mock('obsidian', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    class Notice {
        message: string;
        timeout?: number;
        constructor(message: string, timeout?: number) {
            this.message = message;
            this.timeout = timeout;
            noticeLog.push({ message, timeout });
        }
        setMessage(): this {
            return this;
        }
        hide(): void {}
    }
    return { ...actual, Notice };
});

function makeSnapshot(): HarnessSessionSnapshot {
    return {
        version: 1,
        savedAt: Date.now(),
        context: { projects: ['长篇小说/书A'], activeProject: '长篇小说/书A' },
        events: [],
        history: [],
    } as unknown as HarnessSessionSnapshot;
}

function makeFailingAdapter() {
    const dirs = new Set<string>(['长篇小说', '长篇小说/书A', '.sessions', '.sessions/agent']);
    return {
        dirs,
        exists: async (p: string) => dirs.has(p),
        read: async (p: string) => { throw new Error(`ENOENT: ${p}`); },
        write: async () => { throw new Error('磁盘写满'); },
        append: async () => { throw new Error('磁盘写满'); },
        mkdir: async (p: string) => { dirs.add(p); },
        stat: async () => { throw new Error('ENOENT'); },
        remove: async () => undefined,
        list: async () => ({ files: [], folders: [] }),
    };
}

beforeEach(() => {
    noticeLog.length = 0;
    // flush 的节流使用 window.setTimeout；node 环境没有 window
    (globalThis as { window?: unknown }).window = {
        setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as number,
        clearTimeout: (id: number) => clearTimeout(id as unknown as NodeJS.Timeout),
    };
});

afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
});

describe('createAgentSessionStore — 落盘失败必须可见', () => {
    it('首次写失败弹 Notice，连续失败只提示一次', async () => {
        const adapter = makeFailingAdapter();
        const app = { vault: { adapter } } as never;
        const store = createAgentSessionStore(app, () => '长篇小说/书A');

        store.save(makeSnapshot());
        await store.flush();
        store.save(makeSnapshot());
        await store.flush();

        expect(noticeLog).toHaveLength(1);
        expect(noticeLog[0].message).toContain('会话');
        expect(noticeLog[0].timeout).toBe(6000);
    });
});
