/**
 * 蒸馏回流落盘（2026-11-28）
 *
 * 验收：模式非 off 且正文末尾有蒸馏行时——
 * ① 蒸馏行从正文剥离（不污染章节正文）
 * ② 生成「.蒸馏回流待确认.md」清单
 * ③ **不直写数据表**（清单只是待确认）
 * ④ 无 C/EL 的普通散文不被误摘
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { StepResultSaver } from '../../../engine/step-result-saver';
import { MockFileSystem } from '../../../shared/file-system-port';
import { PROJECT_IDENTITY_MARKERS } from '../../../shared/project-catalog';
import { ChapterVersionService } from '../../../services/chapter-version-service';

const CHAP_DIR = '测试项目/03-大纲与章节/步骤结果/第1卷/第5章';
const LEDGER_PATH = '测试项目/04-项目总控/剧情记忆/时间轴链.json';

function chapDir(n: number): string {
    return `测试项目/03-大纲与章节/步骤结果/第1卷/第${n}章`;
}

function distillRaw(chapterNum: number, start: string, end: string, flashback = '正常'): string {
    return [
        '他把剑收回鞘里，转身走进雨里。',
        '',
        `C|第${chapterNum}章 雨夜|主角夺回剑谱|有人在山门外等他|山门开启来人是师兄|我这把剑不认第二个人`,
        `EL|夺回剑谱后发现有内应，追杀者其实是师兄派来`,
        `T|${start}|${end}|${flashback}`,
    ].join('\n');
}

const RAW_WITH_DISTILL = [
    '他把剑收回鞘里，转身走进雨里。',
    '',
    'C|第5章 雨夜|主角夺回剑谱|有人在山门外等他|山门开启来人是师兄|我这把剑不认第二个人',
    'EL|夺回剑谱后发现有内应，追杀者其实是师兄派来',
    'T|公元-2-4-15|公元-2-4-16|正常',
    'CF|剑谱下落|推进|藏剑阁已空',
    'PH|他在山门外看见一个不该出现的人',
    'OP|师兄把剑谱放在桌上，说了一句他听不懂的话',
].join('\n');

const noopFrontmatter = {
    processFrontmatter: async (): Promise<void> => { /* no-op */ },
};

async function listAllPaths(fs: MockFileSystem, dir = '测试项目'): Promise<string[]> {
    const out: string[] = [];
    for (const f of await fs.listFiles(dir)) out.push(f.path);
    for (const folder of await fs.listFolders(dir)) out.push(...await listAllPaths(fs, folder.path));
    return out;
}

/**
 * 最小 App 适配：让 `writeVaultText` 走 adapter 分支，
 * 把清单写进 MockFileSystem（否则无 app 时清单写盘被跳过）。
 */
function makeApp(fs: MockFileSystem) {
    return {
        vault: {
            adapter: {
                exists: (p: string) => fs.exists(p),
                read: (p: string) => fs.read(p),
                write: (p: string, content: string) => fs.write(p, content),
                mkdir: (p: string) => fs.mkdir(p),
            },
        },
    } as unknown as import('obsidian').App;
}

function makeSaver(
    fs: MockFileSystem,
    settings: {
        distillBackflowMode?: 'off' | 'parse' | 'inject';
        structuredChangeLines?: boolean;
        bodyConfirmMode?: 'off' | 'overwrite' | 'always';
    } = {},
): StepResultSaver {
    return new StepResultSaver({
        app: makeApp(fs),
        fs,
        frontmatter: noopFrontmatter,
        // 旧用例默认直写；正文确认行为由显式 bodyConfirmMode 用例覆盖
        deps: { getPlugin: () => ({ settings: { ...settings, bodyConfirmMode: settings.bodyConfirmMode ?? 'off' } }) },
    });
}

describe('蒸馏回流落盘', () => {
    let fs: MockFileSystem;

    beforeEach(async () => {
        // 覆盖写会触发版本备份；测试替身没有版本库，统一 mock 成功。
        vi.spyOn(ChapterVersionService.prototype, 'saveVersion').mockResolvedValue({} as never);
        fs = new MockFileSystem();
        const projectRoot = CHAP_DIR.split('/')[0];
        await fs.mkdir(projectRoot);
        await fs.write(`${projectRoot}/${PROJECT_IDENTITY_MARKERS[1]}`, '# 作品信息\n\n测试项目。');
    });

    afterEach(() => vi.restoreAllMocks());

    it('正文确认模式：结果进 .pending，正文不动，步骤不标完成', async () => {
        const bodyPath = '测试项目/03-大纲与章节/正文/第1卷/第5章_正文.md';
        await fs.mkdir('测试项目/03-大纲与章节/正文/第1卷');
        await fs.write(bodyPath, '# 第5章 旧稿\n\n原正文。');
        const saver = makeSaver(fs, { bodyConfirmMode: 'always', distillBackflowMode: 'parse' });

        const saved = await saver.saveStepResult(
            'bodyGeneration',
            '# 第5章 新稿\n\n这是进入待确认区的新正文。',
            CHAP_DIR,
            '第5章',
            '第1卷',
        );

        expect(saved).toBe(false);
        expect(saver.getLastPendingBodyPath()).toContain('/.pending/');
        expect(await fs.read(bodyPath)).toContain('原正文。');
        expect(await fs.read(saver.getLastPendingBodyPath()!)).toContain('进入待确认区');
    });

    it('overwrite 模式：占位/空章直接写入，不打断一键流程', async () => {
        const bodyPath = '测试项目/03-大纲与章节/正文/第1卷/第5章_正文.md';
        await fs.mkdir('测试项目/03-大纲与章节/正文/第1卷');
        await fs.write(bodyPath, '---\nstatus: pending\n---\n# 第5章\n\n待生成。');
        const saver = makeSaver(fs, { bodyConfirmMode: 'overwrite', distillBackflowMode: 'parse' });

        const saved = await saver.saveStepResult(
            'bodyGeneration',
            '# 第5章 新稿\n\n这是新生成的完整正文，占位骨架应当被直接替换。',
            CHAP_DIR,
            '第5章',
            '第1卷',
        );

        expect(saved).toBe(true);
        expect(saver.getLastPendingBodyPath()).toBeNull();
        expect(await fs.read(bodyPath)).toContain('新生成的完整正文');
        expect(await fs.read(bodyPath)).not.toContain('待生成');
    });

    it('overwrite 模式：已有实稿仍进入 .pending，原稿不动', async () => {
        const bodyPath = '测试项目/03-大纲与章节/正文/第1卷/第5章_正文.md';
        await fs.mkdir('测试项目/03-大纲与章节/正文/第1卷');
        const oldBody = '---\nstatus: written\nword_count: 1200\n---\n# 第5章 旧稿\n\n'
            + '他把剑收回鞘里，转身走进雨里。'.repeat(20);
        await fs.write(bodyPath, oldBody);
        const saver = makeSaver(fs, { bodyConfirmMode: 'overwrite', distillBackflowMode: 'parse' });

        const saved = await saver.saveStepResult(
            'bodyGeneration',
            '# 第5章 新稿\n\n这是会覆盖实稿的新正文。',
            CHAP_DIR,
            '第5章',
            '第1卷',
        );

        expect(saved).toBe(false);
        expect(saver.getLastPendingBodyPath()).toContain('/.pending/');
        expect(await fs.read(bodyPath)).toContain('他把剑收回鞘里');
        expect(await fs.read(bodyPath)).not.toContain('会覆盖实稿');
    });

    it('parse 模式：蒸馏行从正文剥离，正文其余保留', async () => {
        const saver = makeSaver(fs, { distillBackflowMode: 'parse' });
        const ok = await saver.saveStepResult('bodyGeneration', RAW_WITH_DISTILL, CHAP_DIR, '第5章', '第1卷');
        expect(ok).toBe(true);

        const paths = await listAllPaths(fs);
        const bodyPath = paths.find((p) => p.endsWith('.md') && p.includes('第5章') && !p.includes('待确认'));
        expect(bodyPath).toBeDefined();
        const body = await fs.read(readBodyPath(bodyPath));
        expect(body).toContain('他把剑收回鞘里');
        for (const tag of ['C|第5章', 'EL|', 'T|公元', 'CF|', 'PH|', 'OP|']) {
            expect(body).not.toContain(tag);
        }
    });

    it('parse 模式：写出机器侧车供「一键应用」消费', async () => {
        const saver = makeSaver(fs, { distillBackflowMode: 'parse' });
        await saver.saveStepResult('bodyGeneration', RAW_WITH_DISTILL, CHAP_DIR, '第5章', '第1卷');

        const recordPath = '测试项目/03-大纲与章节/正文/第1卷/第5章_正文.蒸馏回流.json';
        const raw = await fs.read(recordPath);
        expect(JSON.parse(raw)).toMatchObject({ chapterName: '第5章', chapterNum: 5 });
        expect(raw).toContain('"kind": "C"');
        expect(raw).toContain('"kind": "PH"');
    });

    it('重写后不再含蒸馏块：旧侧车被清理', async () => {
        const saver = makeSaver(fs, { distillBackflowMode: 'parse' });
        await saver.saveStepResult('bodyGeneration', RAW_WITH_DISTILL, CHAP_DIR, '第5章', '第1卷');
        const recordPath = '测试项目/03-大纲与章节/正文/第1卷/第5章_正文.蒸馏回流.json';
        expect(await fs.exists(recordPath)).toBe(true);

        await saver.saveStepResult('bodyGeneration', '他收回剑，转身离开。', CHAP_DIR, '第5章', '第1卷');
        expect(await fs.exists(recordPath)).toBe(false);
    });

    it('saveDistillArtifacts：纯蒸馏行（auto 模式）写出清单/侧车/账本', async () => {
        const saver = makeSaver(fs, {});
        const bodyPath = '测试项目/03-大纲与章节/正文/第1卷/第7章_正文.md';
        const ok = await saver.saveDistillArtifacts(
            distillRaw(7, '公元-2-4-20', '公元-2-4-21'),
            bodyPath,
            '第7章',
            7,
        );
        expect(ok).toBe(true);
        expect(await fs.exists('测试项目/03-大纲与章节/正文/第1卷/第7章_正文.蒸馏回流.json')).toBe(true);
        expect(await fs.exists('测试项目/03-大纲与章节/正文/第1卷/第7章_正文.蒸馏回流待确认.md')).toBe(true);
        expect(await fs.exists(LEDGER_PATH)).toBe(true);
    });

    it('saveDistillArtifacts：云笔协议 v2 走清单/侧车/账本', async () => {
        const saver = makeSaver(fs, {});
        const bodyPath = '测试项目/03-大纲与章节/正文/第1卷/第9章_正文.md';
        const raw = [
            'SC|1|山门|1|林昭|清晨',
            '- 林昭拒绝缴械',
            'EL|林昭在山门拒绝缴械，章末仍在山门。|无|紧张|无|位置:山门|老道士：守门人',
            'DT|公元-2-4-20|公元-2-4-20|清晨|清晨|对话|高|山门对峙|清晨山门',
            '[蒸馏完毕]',
        ].join('\n');
        const ok = await saver.saveDistillArtifacts(raw, bodyPath, '第9章', 9, { bodyHash: 'hash-9' });
        expect(ok).toBe(true);

        const recordPath = '测试项目/03-大纲与章节/正文/第1卷/第9章_正文.蒸馏回流.json';
        const record = JSON.parse(await fs.read(recordPath)) as { version: number; rawProtocol: string };
        expect(record.version).toBe(2);
        expect(record.rawProtocol).toContain('SC|1|山门');
        const statePath = '测试项目/03-大纲与章节/正文/第1卷/第9章_正文.蒸馏状态.json';
        const state = JSON.parse(await fs.read(statePath)) as { status: string; bodyHash: string; protocolVersion: number };
        expect(state).toMatchObject({ status: 'done', bodyHash: 'hash-9', protocolVersion: 2 });
        const checklist = await fs.read('测试项目/03-大纲与章节/正文/第1卷/第9章_正文.蒸馏回流待确认.md');
        expect(checklist).toContain('云笔协议 v2');
        expect(checklist).toContain('主角事件线（EL）');
        const ledger = JSON.parse(await fs.read(LEDGER_PATH)) as { entries: Array<{ chapter: number; start: string }> };
        expect(ledger.entries.find((item) => item.chapter === 9)?.start).toBe('公元-2-4-20');
    });

    it('saveDistillArtifacts：没有 C/EL 行时返回 false 且不写产物', async () => {
        const saver = makeSaver(fs, {});
        const bodyPath = '测试项目/03-大纲与章节/正文/第1卷/第7章_正文.md';
        const ok = await saver.saveDistillArtifacts('模型只说了几句解释，没有蒸馏行。', bodyPath, '第7章', 7);
        expect(ok).toBe(false);
        expect(await fs.exists('测试项目/03-大纲与章节/正文/第1卷/第7章_正文.蒸馏回流.json')).toBe(false);
    });

    it('off 模式：不剥离、不生成清单', async () => {
        const saver = makeSaver(fs, { distillBackflowMode: 'off' });
        await saver.saveStepResult('bodyGeneration', RAW_WITH_DISTILL, CHAP_DIR, '第5章', '第1卷');
        const paths = await listAllPaths(fs);
        expect(paths.some((p) => p.includes('蒸馏回流待确认'))).toBe(false);
        const bodyPath = paths.find((p) => p.endsWith('.md') && p.includes('第5章'));
        const body = await fs.read(readBodyPath(bodyPath));
        expect(body).toContain('C|第5章');
    });

    it('普通散文里的 W| / K| 行不被误摘（安全阀）', async () => {
        const prose = '他写下两行笔记：\nW|这行是正文里的排版\nK|这行也是正文';
        const saver = makeSaver(fs, { distillBackflowMode: 'parse' });
        await saver.saveStepResult('bodyGeneration', prose, CHAP_DIR, '第5章', '第1卷');
        const paths = await listAllPaths(fs);
        expect(paths.some((p) => p.includes('蒸馏回流待确认'))).toBe(false);
        const bodyPath = paths.find((p) => p.endsWith('.md') && p.includes('第5章'));
        const body = await fs.read(readBodyPath(bodyPath));
        expect(body).toContain('W|这行是正文里的排版');
        expect(body).toContain('K|这行也是正文');
    });

    it('未设置时默认 parse（零配置即生效）', async () => {
        const saver = makeSaver(fs, {});
        await saver.saveStepResult('bodyGeneration', RAW_WITH_DISTILL, CHAP_DIR, '第5章', '第1卷');
        const paths = await listAllPaths(fs);
        const bodyPath = paths.find((p) => p.endsWith('.md') && p.includes('第5章') && !p.includes('待确认'));
        const body = await fs.read(readBodyPath(bodyPath));
        expect(body).not.toContain('C|第5章');
    });
});

describe('时间轴跨章聚合（切片2）', () => {
    let fs: MockFileSystem;

    beforeEach(async () => {
        fs = new MockFileSystem();
        await fs.mkdir('测试项目');
        await fs.write(`测试项目/${PROJECT_IDENTITY_MARKERS[1]}`, '# 作品信息\n\n测试项目。');
    });

    it('前章 T 行登记进账本，后章时间倒退时报 backwards', async () => {
        const saver = makeSaver(fs, { distillBackflowMode: 'parse' });
        await saver.saveStepResult('bodyGeneration', distillRaw(5, '公元-2-4-15', '公元-2-4-16'), chapDir(5), '第5章', '第1卷');
        await saver.saveStepResult('bodyGeneration', distillRaw(6, '公元-2-4-14', '公元-2-4-15'), chapDir(6), '第6章', '第1卷');

        const checklist = await fs.read('测试项目/03-大纲与章节/正文/第1卷/第6章_正文.蒸馏回流待确认.md');
        expect(checklist).toContain('时间轴链式校验');
        expect(checklist).toContain('第6章起始时间早于第5章结束');

        const ledger = JSON.parse(await fs.read(LEDGER_PATH)) as { entries: Array<{ chapter: number }> };
        expect(ledger.entries.map((e) => e.chapter)).toEqual([5, 6]);
    });

    it('连续四章每章 +1 天时报机械推进告警', async () => {
        const saver = makeSaver(fs, { distillBackflowMode: 'parse' });
        const dates = [
            [5, '公元-2-4-15', '公元-2-4-15'],
            [6, '公元-2-4-16', '公元-2-4-16'],
            [7, '公元-2-4-17', '公元-2-4-17'],
            [8, '公元-2-4-18', '公元-2-4-18'],
        ] as const;
        for (const [num, start, end] of dates) {
            await saver.saveStepResult('bodyGeneration', distillRaw(num, start, end), chapDir(num), `第${num}章`, '第1卷');
        }

        const checklist = await fs.read('测试项目/03-大纲与章节/正文/第1卷/第8章_正文.蒸馏回流待确认.md');
        expect(checklist).toContain('机械推进');
    });

    it('重写同一章：账本只保留一条，倒退问题随日期修正消失', async () => {
        const saver = makeSaver(fs, { distillBackflowMode: 'parse' });
        await saver.saveStepResult('bodyGeneration', distillRaw(5, '公元-2-4-15', '公元-2-4-16'), chapDir(5), '第5章', '第1卷');
        await saver.saveStepResult('bodyGeneration', distillRaw(6, '公元-2-4-14', '公元-2-4-15'), chapDir(6), '第6章', '第1卷');
        await saver.saveStepResult('bodyGeneration', distillRaw(6, '公元-2-4-16', '公元-2-4-17'), chapDir(6), '第6章', '第1卷');

        const checklist = await fs.read('测试项目/03-大纲与章节/正文/第1卷/第6章_正文.蒸馏回流待确认.md');
        expect(checklist).not.toContain('起始时间早于');

        const ledger = JSON.parse(await fs.read(LEDGER_PATH)) as { entries: Array<{ chapter: number; end: string }> };
        expect(ledger.entries.filter((e) => e.chapter === 6)).toHaveLength(1);
        expect(ledger.entries.find((e) => e.chapter === 6)?.end).toBe('公元-2-4-17');
    });
});

/** 从路径列表里取出正文文件路径（排除作品信息） */
function readBodyPath(p: string | undefined): string {
    if (!p) throw new Error('未找到正文文件');
    return p;
}
