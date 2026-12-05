/**
 * AR52 缺陷 69：Agent 创建向导的「自由文本槽位解析」端口从未实现。
 *
 * 复现（真实操作）：打开工作台 → 让 Agent 用对话方式创建项目 → 向导逐项提问
 * （项目名 / 题材 / 原创还是同人 …）。用户可以点 chips，也可以直接打字。
 * `conversation-engine#tryAiParse` 的设计是「自由文本优先走端口 aiParse，
 * 失败再回退 chips 精确匹配 / 序号」。但 `createAgentPort()` 返回的对象里**从来没有 aiParse**：
 *
 *   const port = this.port;
 *   if (!port?.aiParse) return false;   // ← 永远命中，AI 解析从未执行
 *
 * 结果：用户输入「我要写都市修仙，300 万字，冷峻文风」这类自然语言时，
 * 只能靠 `matchSlotValue` 做子串匹配；匹配不上就原地重问同一句，
 * 用户以为 Agent 听不懂人话，实际是端口缺失导致的静默降级（无任何提示）。
 *
 * 本测试锁死：createAgentPort 必须提供 aiParse，且能把自由文本解析成槽位。
 */
import { describe, expect, it, vi } from 'vitest';

// agent-port 会 import '@/main'（构建产物），必须先阻断以免加载 main.js
vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

vi.mock('obsidian', async (importOriginal) => {
    const actual = await importOriginal<typeof import('obsidian')>();
    return {
        ...actual,
        Notice: class { constructor() { /* absorb */ } setMessage(): this { return this; } hide(): void { /* no-op */ } },
    };
});

import { createAgentPort } from '@/ui/services/agent-port';

/** 最小 app/plugin 替身：只提供 aiParse 实现会碰到的字段 */
function makeEnv(aiResult: { content?: string; error?: string }) {
    const app = {
        vault: {
            adapter: { exists: async () => false, read: async () => '' },
            getAbstractFileByPath: () => null,
            getFiles: () => [],
        },
        workspace: { getLeavesOfType: () => [], getActiveFile: () => null },
    } as never;
    const callAI = vi.fn(async () => ({ content: aiResult.content ?? '', error: aiResult.error }));
    const plugin = {
        app,
        settings: {},
        aiEngine: { callAI },
        getActiveProject: () => '',
        hasAiCredentials: true,
    } as never;
    return { app, plugin, callAI };
}

const ctx = { projects: ['长篇小说/甲'], activeProject: '' } as never;

describe('AR52 Agent 向导自由文本解析端口（缺陷 69）', () => {
    it('createAgentPort 必须提供 aiParse（旧实现缺失 → 自由文本永远解析不了）', () => {
        const { app, plugin } = makeEnv({ content: '{}' });
        const port = createAgentPort(app, plugin);
        expect(typeof port.aiParse).toBe('function');
    });

    it('aiParse 把模型返回的 JSON 转成槽位对象（只保留本次缺的槽）', async () => {
        const { app, plugin, callAI } = makeEnv({
            content: JSON.stringify({ projectName: '都市修仙', genre: '都市', projectType: 'original' }),
        });
        const port = createAgentPort(app, plugin);
        const parsed = await port.aiParse!('我要写都市修仙，原创', ctx, ['projectName', 'genre', 'projectType']);
        expect(callAI).toHaveBeenCalledTimes(1);
        expect(parsed).toEqual({ projectName: '都市修仙', genre: '都市', projectType: 'original' });
    });

    it('模型返回 ```json 围栏时也能解析', async () => {
        const { app, plugin } = makeEnv({
            content: '```json\n{"genre":"悬疑"}\n```',
        });
        const port = createAgentPort(app, plugin);
        const parsed = await port.aiParse!('写悬疑', ctx, ['genre']);
        expect(parsed?.genre).toBe('悬疑');
    });

    it('模型返回非 JSON / 报错 / 空内容时返回 null（让引擎回退 chips，不抛错）', async () => {
        for (const aiResult of [{ content: '我不知道' }, { content: '', error: 'boom' }, { content: '' }]) {
            const { app, plugin } = makeEnv(aiResult);
            const port = createAgentPort(app, plugin);
            await expect(port.aiParse!('随便说点', ctx, ['genre'])).resolves.toBeNull();
        }
    });

    it('只返回 missing 里声明的槽，模型多给的字段被丢弃', async () => {
        const { app, plugin } = makeEnv({
            content: JSON.stringify({ genre: '玄幻', projectName: '不该出现', hook3s: '也不该出现' }),
        });
        const port = createAgentPort(app, plugin);
        const parsed = await port.aiParse!('玄幻', ctx, ['genre']);
        expect(parsed).toEqual({ genre: '玄幻' });
    });

    it('非字符串槽值被丢弃（防止把对象/数字塞进槽位）', async () => {
        const { app, plugin } = makeEnv({
            content: JSON.stringify({ genre: { bad: true }, projectName: 123, tone: '冷峻' }),
        });
        const port = createAgentPort(app, plugin);
        const parsed = await port.aiParse!('x', ctx, ['genre', 'projectName', 'tone']);
        expect(parsed).toEqual({ tone: '冷峻' });
    });

    it('未配置 AI 凭据时不调用模型，直接返回 null', async () => {
        const { app, plugin, callAI } = makeEnv({ content: '{}' });
        (plugin as unknown as { hasAiCredentials: boolean }).hasAiCredentials = false;
        const port = createAgentPort(app, plugin);
        const parsed = await port.aiParse!('写个玄幻', ctx, ['genre']);
        expect(callAI).not.toHaveBeenCalled();
        expect(parsed).toBeNull();
    });
});

