import { describe, it, expect } from 'vitest';
import {
    buildScriptUnitSkeleton,
    buildShortUnitSkeleton,
    collectModeManuscript,
    ensureModeContentStructure,
    findNextModeUnit,
    listModeUnits,
    parseBodyPathVolume,
    parseVolumeNumberFromText,
    parseChapterNumberFromName,
    parseModeUnitPath,
    modeBodyDir,
    modeDocPath,
    modeUnitFileName,
} from '../../../shared/mode-content';

function memoryAdapter() {
    const files = new Map<string, string>();
    const dirs = new Set<string>();
    return {
        files,
        dirs,
        async exists(path: string) { return files.has(path) || dirs.has(path); },
        async read(path: string) { return files.get(path) ?? ''; },
        async write(path: string, content: string) { files.set(path, content); },
        async mkdir(path: string) { dirs.add(path); },
    };
}

function fakeApp(files: Array<{ path: string; name: string; content: string; title?: string; status?: string }>) {
    const map = new Map(files.map(f => [f.path, f]));
    return {
        vault: {
            getFiles: () => files.map(f => ({ path: f.path, name: f.name })),
            read: async (file: { path: string }) => map.get(file.path)?.content ?? '',
        },
        metadataCache: {
            getFileCache: (file: { path: string }) => {
                const f = map.get(file.path);
                return { frontmatter: { 标题: f?.title || '', status: f?.status || '', word_count: 100 } };
            },
        },
    };
}

describe('短篇/剧本独立内容结构', () => {
    it('短篇目录与起始文档不包含长篇 03-大纲与章节', async () => {
        const adapter = memoryAdapter();
        await ensureModeContentStructure(adapter as never, '短篇A', 'short');
        expect(adapter.dirs.has('短篇A/短篇创作/01-故事核')).toBe(true);
        expect(adapter.files.has('短篇A/短篇创作/01-故事核/故事核.md')).toBe(true);
        expect(adapter.files.has('短篇A/短篇创作/02-分节大纲/分节大纲.md')).toBe(true);
        expect([...adapter.files.keys()].some(p => p.includes('03-大纲与章节'))).toBe(false);
        expect(modeBodyDir('短篇A', 'short')).toBe('短篇A/短篇创作/03-正文');
        expect(modeUnitFileName('short', 1)).toBe('第01节.md');
    });

    it('剧本目录包含场景圣经、分集大纲、分镜表', async () => {
        const adapter = memoryAdapter();
        await ensureModeContentStructure(adapter as never, '剧本A', 'script');
        expect(adapter.files.has(modeDocPath('剧本A', 'script', 'bible'))).toBe(true);
        expect(adapter.files.has(modeDocPath('剧本A', 'script', 'outline'))).toBe(true);
        expect(adapter.files.has(modeDocPath('剧本A', 'script', 'storyboard'))).toBe(true);
        expect(modeBodyDir('剧本A', 'script')).toBe('剧本A/剧本创作/03-剧本');
        expect(modeUnitFileName('script', 3)).toBe('第03集.md');
    });

    it('扫描独立正文单元并按集/节输出，不读长篇目录', () => {
        const shortApp = fakeApp([
            { path: '短篇A/短篇创作/03-正文/第02节.md', name: '第02节.md', content: 'x', title: '反转', status: 'written' },
            { path: '短篇A/短篇创作/03-正文/第01节.md', name: '第01节.md', content: 'y', title: '开场', status: 'pending' },
            { path: '短篇A/03-大纲与章节/正文/第1卷/第1章_正文.md', name: '第1章_正文.md', content: 'legacy' },
        ]);
        const shortUnits = listModeUnits(shortApp as never, '短篇A', 'short');
        expect(shortUnits.map(u => u.unitName)).toEqual(['第1节', '第2节']);
        expect(shortUnits[0].title).toBe('开场');
        expect(shortUnits.every(u => !u.legacy)).toBe(true);

        const scriptApp = fakeApp([
            { path: '剧本A/剧本创作/03-剧本/第01集.md', name: '第01集.md', content: 's', title: '开局', status: 'pending' },
        ]);
        expect(listModeUnits(scriptApp as never, '剧本A', 'script')[0].unitName).toBe('第1集');
    });

    it('带标题/第0/第1000的单元也能扫描，不会被另建同章文件', () => {
        const app = fakeApp([
            { path: '短篇A/短篇创作/03-正文/第3节 开端.md', name: '第3节 开端.md', content: 'x', title: '开端' },
            { path: '短篇A/短篇创作/03-正文/第1000节_尾声.md', name: '第1000节_尾声.md', content: 'y' },
            { path: '短篇A/短篇创作/03-正文/第0节.md', name: '第0节.md', content: 'z' },
        ]);
        expect(listModeUnits(app as never, '短篇A', 'short').map(u => u.number)).toEqual([0, 3, 1000]);
    });

    it('findNextModeUnit 用规范状态词汇，旧中文结算值不算待写', () => {
        const app = fakeApp([
            { path: '短篇A/短篇创作/03-正文/第01节.md', name: '第01节.md', content: 'x', status: '已完稿' },
            { path: '短篇A/短篇创作/03-正文/第02节.md', name: '第02节.md', content: 'y', status: '已结算' },
            { path: '短篇A/短篇创作/03-正文/第03节.md', name: '第03节.md', content: 'z', status: 'pending' },
        ]);
        const next = findNextModeUnit(listModeUnits(app as never, '短篇A', 'short'));
        expect(next?.unitName).toBe('第3节');
    });

    it('parseModeUnitPath 接受全部命名变体（与扫描口径一致）', () => {
        // 规范名 / 带标题（空格/下划线）/ 第0节 / 三位数
        const cases: Array<[string, 'short' | 'script' | 'long', number, string]> = [
            ['短篇A/短篇创作/03-正文/第03节.md', 'short', 3, ''],
            ['短篇A/短篇创作/03-正文/第3节 开端.md', 'short', 3, '开端'],
            ['短篇A/短篇创作/03-正文/第3节_开端.md', 'short', 3, '开端'],
            ['短篇A/短篇创作/03-正文/第0节.md', 'short', 0, ''],
            ['短篇A/短篇创作/03-正文/第1000节 尾声.md', 'short', 1000, '尾声'],
            ['剧本A/剧本创作/03-剧本/第02集.md', 'script', 2, ''],
            ['剧本A/剧本创作/03-剧本/第2集 开局.md', 'script', 2, '开局'],
            ['长篇小说/书A/03-大纲与章节/正文/第1卷/第3章_开端_正文.md', 'long', 3, '开端'],
            ['长篇小说/书A/03-大纲与章节/正文/第1卷/第3章 开端_正文.md', 'long', 3, '开端'],
        ];
        for (const [path, mode, number, title] of cases) {
            expect(parseModeUnitPath(path, mode), path).toEqual({ number, title });
        }
    });

    it('parseModeUnitPath 拒绝非正文路径与模式不匹配', () => {
        expect(parseModeUnitPath('短篇A/短篇创作/03-正文/大纲.md', 'short')).toBeNull();
        expect(parseModeUnitPath('短篇A/短篇创作/03-正文/第3节.md', 'script')).toBeNull();
        expect(parseModeUnitPath('长篇小说/书A/03-大纲与章节/步骤结果/第1卷/第1章/第1章_大纲摘要.md', 'long')).toBeNull();
        expect(parseModeUnitPath('', 'short')).toBeNull();
    });

    it('legacy 带标题的章节文件也能被识别', () => {
        const app = fakeApp([
            { path: '短篇B/03-大纲与章节/正文/第1卷/第1章_开端_正文.md', name: '第1章_开端_正文.md', content: 'x' },
        ]);
        const units = listModeUnits(app as never, '短篇B', 'short');
        expect(units).toHaveLength(1);
        expect(units[0].number).toBe(1);
        expect(units[0].legacy).toBe(true);
    });

    it('导出收集按模式正文生成章节结构', async () => {
        const app = fakeApp([
            { path: '短篇A/短篇创作/03-正文/第01节.md', name: '第01节.md', content: '# 第1节\n正文', title: '开场' },
            { path: '短篇A/短篇创作/03-正文/第02节.md', name: '第02节.md', content: '# 第2节\n正文', title: '反转' },
        ]);
        const chapters = await collectModeManuscript(app as never, '短篇A', 'short');
        expect(chapters).toHaveLength(2);
        expect(chapters[0].chapter).toBe('第1节');
        expect(chapters[1].title).toBe('反转');
        expect(chapters.every(c => c.volume === '')).toBe(true);
    });

    it('单元骨架使用节/集标题与模式字段', () => {
        expect(buildShortUnitSkeleton(2)).toContain('# 第2节');
        expect(buildShortUnitSkeleton(2)).toContain('本节目标');
        expect(buildScriptUnitSkeleton(3)).toContain('# 第3集');
        expect(buildScriptUnitSkeleton(3)).toContain('场次');
        expect(buildScriptUnitSkeleton(3)).toContain('3-1 日/内');
    });
});

describe('parseBodyPathVolume — 卷号/章号解析（R-A5 唯一真源）', () => {
    it('从标准正文路径解析卷号与章号', () => {
        expect(parseBodyPathVolume('长篇小说/书/03-大纲与章节/正文/第1卷/第3章_开端_正文.md'))
            .toEqual({ volume: 1, chapter: 3 });
    });

    it('从步骤目录解析卷号（无章号时 chapter=0）', () => {
        expect(parseBodyPathVolume('长篇小说/书/03-大纲与章节/步骤结果/第2卷/'))
            .toEqual({ volume: 2, chapter: 0 });
    });

    it('反斜杠路径同样可解析', () => {
        // 用 String.raw 避免 JS 把「\第」当无效转义（同一写法也绕开 shell heredoc 吃反斜杠）
        const winPath = String.raw`长篇小说\书\正文\第5卷\第12章_结局_正文.md`;
        expect(parseBodyPathVolume(winPath)).toEqual({ volume: 5, chapter: 12 });
    });

    it('三位数卷号/章号不截断', () => {
        expect(parseBodyPathVolume('.../第100卷/第1234章_x_正文.md'))
            .toEqual({ volume: 100, chapter: 1234 });
    });

    it('无卷号信息时返回 null', () => {
        expect(parseBodyPathVolume('短篇小说/书/03-正文/第3节.md')).toBeNull();
        expect(parseBodyPathVolume('')).toBeNull();
    });
});

describe('parseChapterNumberFromName', () => {
    it('从章节名取章号', () => {
        expect(parseChapterNumberFromName('第3章')).toBe(3);
        expect(parseChapterNumberFromName('第3章 开端')).toBe(3);
        expect(parseChapterNumberFromName('第1000章')).toBe(1000);
    });

    it('无法解析时返回 0（而不是 NaN，避免污染下游计算）', () => {
        expect(parseChapterNumberFromName('序章')).toBe(0);
        expect(parseChapterNumberFromName('')).toBe(0);
    });
});

describe('parseVolumeNumberFromText — 卷号解析（R-A8 收敛 22 处自写正则）', () => {
    it('从「第N卷」解析', () => {
        expect(parseVolumeNumberFromText('第2卷')).toBe(2);
    });

    it('从正文路径解析', () => {
        expect(parseVolumeNumberFromText('03-大纲与章节/正文/第12卷/第3章_开端_正文.md')).toBe(12);
    });

    it('前导零可接受（第02卷 → 2）', () => {
        expect(parseVolumeNumberFromText('第02卷')).toBe(2);
    });

    it('三位数卷号不截断', () => {
        expect(parseVolumeNumberFromText('第100卷')).toBe(100);
    });

    it('无卷号返回 0（与 parseChapterNumberFromName 约定一致）', () => {
        expect(parseVolumeNumberFromText('第3章')).toBe(0);
        expect(parseVolumeNumberFromText('')).toBe(0);
        expect(parseVolumeNumberFromText('卷')).toBe(0);
    });
});
