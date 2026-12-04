import { describe, it, expect, vi } from 'vitest';
import { ReviewAgent } from '../../../engine/review-agent';
import { TFile } from '../../__mocks__/obsidian';

const PROJECT = '长篇小说/测试书';
const CHARS_DIR = `${PROJECT}/01-世界架构/人物`;
const CHAPTER_PATH = `${PROJECT}/03-大纲与章节/正文/第1卷/第1章_正文.md`;

const SOUL_LINES = [
    '  desire: 复仇',
    '  fear: 失去',
    '  obsession: 证明自己',
    '  shame: 少年往事',
    '  trauma: 灭门',
    '  weakness: 心软',
    '  soft_spot: 亲人',
    '  rage_trigger: 背叛',
    '  moral_boundary: 不杀无辜',
];

function makeCard(overrides: readonly string[] = [], eol = '\n', bom = false): string {
    const lines = [
        '---',
        'tags: [人物]',
        '姓名: 林渊',
        '当前状态: 重伤',
        '核心动机: 复仇',
        '金手指/特殊能力: 剑气',
        'character_core:',
        ...SOUL_LINES,
        ...overrides,
        '---',
        '# 林渊',
        '',
    ];
    return (bom ? '\uFEFF' : '') + lines.join(eol);
}

function makeAgent(card: string): { agent: ReviewAgent; captured: string[] } {
    const captured: string[] = [];

    const chapterFile = new TFile();
    chapterFile.path = CHAPTER_PATH;
    chapterFile.name = '第1章_正文.md';

    const cardFile = new TFile();
    cardFile.path = `${CHARS_DIR}/林渊.md`;
    cardFile.name = '林渊.md';

    const fileMap = new Map<string, TFile>([
        [CHAPTER_PATH, chapterFile],
        [cardFile.path, cardFile],
    ]);

    const vaultMeta = {
        getFiles: () => [chapterFile, cardFile],
        getAbstractFileByPath: (p: string) => fileMap.get(p) ?? null,
    };

    const fileSystem = {
        read: async (p: string) => (p === CHAPTER_PATH ? '# 第1章 正文\n正文内容' : p === cardFile.path ? card : ''),
        write: async () => undefined,
        exists: async () => false,
        getFile: async () => null,
        getFolder: async () => null,
        listFiles: async () => [],
        listFolders: async () => [],
        mkdir: async () => undefined,
        listAll: async () => [],
        delete: async () => undefined,
        rename: async () => undefined,
    };

    const plugin = {
        app: {},
        hasAiCredentials: true,
        aiEngine: {
            reviewChapter: vi.fn(async (_body: string, options: { characters?: string }) => {
                captured.push(options.characters || '');
                return { content: '审查通过' };
            }),
        },
        safeOpenFile: async () => undefined,
    };

    const agent = new ReviewAgent(plugin as never);
    // 私有的 fs / vaultMeta 端口：单元测试直接注入，避免依赖真实 Obsidian
    (agent as unknown as Record<string, unknown>).fs = fileSystem;
    (agent as unknown as Record<string, unknown>).vaultMeta = vaultMeta;
    return { agent, captured };
}

describe('ReviewAgent 人物卡上下文（AR19）', () => {
    it('CRLF 人物卡不会被整张跳过', async () => {
        const { agent, captured } = makeAgent(makeCard([], '\r\n'));
        await agent.reviewChapter(PROJECT, CHAPTER_PATH);
        expect(captured).toHaveLength(1);
        expect(captured[0]).toContain('- 林渊：状态=重伤，动机=复仇，能力=剑气');
    });

    it('BOM + CRLF 人物卡不会被整张跳过', async () => {
        const { agent, captured } = makeAgent(makeCard([], '\r\n', true));
        await agent.reviewChapter(PROJECT, CHAPTER_PATH);
        expect(captured[0]).toContain('状态=重伤');
    });

    it('LF 人物卡输出格式保持不变（回归）', async () => {
        const { agent, captured } = makeAgent(makeCard());
        await agent.reviewChapter(PROJECT, CHAPTER_PATH);
        expect(captured[0]).toContain('- 林渊：状态=重伤，动机=复仇，能力=剑气');
    });
});
