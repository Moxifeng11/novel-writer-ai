/**
 * 项目改名时 Agent 会话存档里的路径重写。
 *
 * 背景：改名迁移会把 `.sessions/agent/attachments/<项目>-<hash>` 之类的附件/
 * spill 目录一起搬走，并重写会话 JSONL 里的事件文本。旧实现按顺序对整段文本做
 * `split(from).join(to)`，当「旧目录」是新目录的前缀时（例如项目 `书A` 改名为
 * `书A2`），后一条 legacy 目录替换会在前一条已经替换出来的新目录里再次命中，
 * 把路径改成 `书A22-<hash>` 这种不存在的目录。另外项目路径替换用了字符串替换串
 * `$1${newProject}`，新名称含 `$1`/`$&` 时会被 JS 当成替换模式展开。
 */
import { describe, expect, it } from 'vitest';
import {
    rewriteSessionLineProjectPaths,
    rewriteSessionProjectPathsInSnapshot,
    swapSessionProjectPaths,
} from '../../../shared/session-path-rewrite';
import {
    agentAttachmentFolderFor,
    agentSpillFolderFor,
    legacyAgentAttachmentFolderFor,
} from '../../../shared/project-scoped-paths';

const OLD = '长篇小说/书A';
const NEW = '长篇小说/书A2';

/** 与 services/project-scoped-state-service 迁移时传入的字面量替换表一致 */
function replacements(oldProject: string, newProject: string): Array<[string, string]> {
    return [
        [agentAttachmentFolderFor(oldProject), agentAttachmentFolderFor(newProject)],
        [legacyAgentAttachmentFolderFor(oldProject), legacyAgentAttachmentFolderFor(newProject)],
        [agentSpillFolderFor(oldProject), agentSpillFolderFor(newProject)],
    ];
}

describe('swapSessionProjectPaths — 项目路径段替换', () => {
    it('替换完整路径段，不误伤同前缀的其它项目', () => {
        expect(swapSessionProjectPaths('见 长篇小说/书A/03-大纲与章节', OLD, '长篇小说/书B'))
            .toBe('见 长篇小说/书B/03-大纲与章节');
        expect(swapSessionProjectPaths('长篇小说/书A2 与 长篇小说/书A', OLD, '长篇小说/书B'))
            .toBe('长篇小说/书A2 与 长篇小说/书B');
    });

    it('新名称含 $1 时不把 $1 当替换模式展开', () => {
        const newName = '长篇小说/书$1';
        expect(swapSessionProjectPaths(`见 ${OLD}/第1章_正文.md`, OLD, newName))
            .toBe(`见 ${newName}/第1章_正文.md`);
    });

    it('新名称含 $& 时不把 $& 当替换模式展开', () => {
        const newName = '长篇小说/书$&';
        expect(swapSessionProjectPaths(`见 ${OLD}/第1章_正文.md`, OLD, newName))
            .toBe(`见 ${newName}/第1章_正文.md`);
    });
});

describe('swapSessionProjectPaths — 附件/spill 目录字面量替换', () => {
    it('改名为同前缀名称时，已替换的附件目录不会被 legacy 目录二次替换', () => {
        // 旧：书A-<hash> → 书A2-<hash>；随后 legacy 规则 attachments/书A 又会命中
        // 新目录的前缀，把结果污染成 书A22-<hash>。
        const text = `【图片附件】\n- ${agentAttachmentFolderFor(OLD)}/1.png`;
        const rewritten = swapSessionProjectPaths(text, OLD, NEW, replacements(OLD, NEW));
        expect(rewritten).toBe(`【图片附件】\n- ${agentAttachmentFolderFor(NEW)}/1.png`);
        expect(rewritten).not.toContain('书A22');
    });

    it('旧版无哈希附件目录也按新项目迁移', () => {
        const text = `- ${legacyAgentAttachmentFolderFor(OLD)}/old.png`;
        expect(swapSessionProjectPaths(text, OLD, NEW, replacements(OLD, NEW)))
            .toBe(`- ${legacyAgentAttachmentFolderFor(NEW)}/old.png`);
    });

    it('spill 目录按新项目迁移', () => {
        const text = `${agentSpillFolderFor(OLD)}/trace.log`;
        expect(swapSessionProjectPaths(text, OLD, NEW, replacements(OLD, NEW)))
            .toBe(`${agentSpillFolderFor(NEW)}/trace.log`);
    });
});

describe('rewriteSessionProjectPathsInSnapshot', () => {
    it('同时重写 context 项目集合、活动项目与事件文本', () => {
        const snapshot = {
            context: { projects: [OLD, '短篇小说/乙'], activeProject: OLD },
            events: [
                { type: 'user_message', text: `见 ${OLD}/第1章_正文.md` },
                { type: 'tool_result', toolArgs: { path: OLD } },
            ],
        };
        const rewritten = rewriteSessionProjectPathsInSnapshot(snapshot, OLD, NEW, replacements(OLD, NEW));
        expect(rewritten.context).toEqual({ projects: [NEW, '短篇小说/乙'], activeProject: NEW });
        expect((rewritten.events[0] as { text: string }).text).toBe(`见 ${NEW}/第1章_正文.md`);
        // 非文本事件原样保留
        expect(rewritten.events[1]).toBe(snapshot.events[1]);
        // 不改入参
        expect(snapshot.context.projects[0]).toBe(OLD);
    });
});

describe('rewriteSessionLineProjectPaths — JSONL 行', () => {
    it('合法快照行被重写，坏行原样返回', () => {
        const line = JSON.stringify({
            version: 1,
            title: 't',
            events: [{ type: 'user_message', text: `- ${agentAttachmentFolderFor(OLD)}/1.png` }],
            callSeq: 1,
            memory: {},
            plan: [],
            updatedAt: 1,
            context: { projects: [OLD], activeProject: OLD },
        });
        const rewritten = JSON.parse(rewriteSessionLineProjectPaths(line, OLD, NEW, replacements(OLD, NEW)));
        expect(rewritten.context).toEqual({ projects: [NEW], activeProject: NEW });
        expect(rewritten.events[0].text).toBe(`- ${agentAttachmentFolderFor(NEW)}/1.png`);
        expect(rewriteSessionLineProjectPaths('{not json', OLD, NEW, replacements(OLD, NEW))).toBe('{not json');
    });
});
