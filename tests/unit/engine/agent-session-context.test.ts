import { describe, expect, it } from 'vitest';
import {
    buildSessionSnapshot,
    parseSessionSnapshot,
    rewriteSnapshotProjectPaths,
    snapshotMatchesContext,
} from '@/engine/agent/harness/session-snapshot';

/**
 * 会话恢复必须按当前项目状态校验：
 * 旧存档可能引用已删除的项目，恢复后会把「你有 1 个项目…」重新上屏。
 */
describe('Agent 会话快照上下文校验', () => {
    const startup = {
        type: 'user_message' as const,
        text: '（会话开始。用户有 1 个项目。）请开始对话引导。',
    };

    it('新快照写入项目集合与活动项目，解析后保持不变', () => {
        const snapshot = buildSessionSnapshot({
            events: [startup],
            callSeq: 1,
            memory: {},
            plan: [],
            context: { projects: ['长篇小说/甲'], activeProject: '长篇小说/甲' },
        });
        const parsed = parseSessionSnapshot(JSON.stringify(snapshot));
        expect(parsed?.context).toEqual({
            projects: ['长篇小说/甲'],
            activeProject: '长篇小说/甲',
        });
        expect(snapshotMatchesContext(parsed!, {
            projects: ['长篇小说/甲'],
            activeProject: '长篇小说/甲',
        })).toBe(true);
    });

    it('项目集合变化时拒绝恢复', () => {
        const snapshot = buildSessionSnapshot({
            events: [startup],
            callSeq: 1,
            memory: {},
            plan: [],
            context: { projects: ['长篇小说/甲'], activeProject: '长篇小说/甲' },
        });
        expect(snapshotMatchesContext(snapshot, {
            projects: [],
            activeProject: null,
        })).toBe(false);
    });

    it('旧档没有 context 时按启动占位中的项目数量兜底校验', () => {
        const snapshot = buildSessionSnapshot({
            events: [startup],
            callSeq: 1,
            memory: {},
            plan: [],
        });
        expect(snapshot.context).toBeUndefined();
        expect(snapshotMatchesContext(snapshot, { projects: [], activeProject: null })).toBe(false);
        expect(snapshotMatchesContext(snapshot, { projects: ['长篇小说/甲'], activeProject: null })).toBe(true);
    });

    it('旧档「用户还没有项目」只在当前仍无项目时可恢复', () => {
        const snapshot = buildSessionSnapshot({
            events: [{
                type: 'user_message',
                text: '（会话开始。用户还没有项目。）请开始对话引导。',
            }],
            callSeq: 0,
            memory: {},
            plan: [],
        });
        expect(snapshotMatchesContext(snapshot, { projects: [], activeProject: null })).toBe(true);
        expect(snapshotMatchesContext(snapshot, { projects: ['短篇小说/乙'], activeProject: null })).toBe(false);
    });

    it('没有启动占位的旧档不阻断恢复', () => {
        const snapshot = buildSessionSnapshot({
            events: [{ type: 'user_message', text: '继续写第一章' }],
            callSeq: 1,
            memory: {},
            plan: [],
        });
        expect(snapshotMatchesContext(snapshot, { projects: [], activeProject: null })).toBe(true);
    });
});

describe('改名迁移：会话快照路径重写', () => {
    it('context 与事件里的旧项目路径都换成新路径，恢复校验通过', () => {
        const snapshot = buildSessionSnapshot({
            events: [{
                type: 'user_message',
                text: '【图片附件】- .sessions/agent/attachments/书A-abc/1.png 已读取',
            }],
            callSeq: 1,
            memory: {},
            plan: [],
            context: { projects: ['书A', '短篇小说/乙'], activeProject: '书A' },
        });

        const rewritten = rewriteSnapshotProjectPaths(snapshot, '书A', '长篇小说/书A', [[
            '.sessions/agent/attachments/书A-abc',
            '.sessions/agent/attachments/长篇小说-xyz',
        ]]);

        expect(rewritten.context).toEqual({
            projects: ['长篇小说/书A', '短篇小说/乙'],
            activeProject: '长篇小说/书A',
        });
        expect(rewritten.events[0]).toMatchObject({
            text: '【图片附件】- .sessions/agent/attachments/长篇小说-xyz/1.png 已读取',
        });
        expect(snapshotMatchesContext(rewritten, {
            projects: ['长篇小说/书A', '短篇小说/乙'],
            activeProject: '长篇小说/书A',
        })).toBe(true);
    });

    it('不改入参，也不误伤同名前缀的其它项目', () => {
        const snapshot = buildSessionSnapshot({
            events: [{ type: 'user_message', text: '书A续集 与 书A 都在这里' }],
            callSeq: 1,
            memory: {},
            plan: [],
            context: { projects: ['书A', '书A续集'], activeProject: '书A' },
        });

        const rewritten = rewriteSnapshotProjectPaths(snapshot, '书A', '长篇小说/书A');

        expect(rewritten.context?.projects).toEqual(['长篇小说/书A', '书A续集']);
        const firstEvent = rewritten.events[0] as { text?: string };
        expect(String(firstEvent.text)).toContain('书A续集');
        expect(snapshot.context?.projects).toEqual(['书A', '书A续集']);
    });
});
