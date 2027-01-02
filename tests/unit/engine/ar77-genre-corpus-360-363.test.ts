/**
 * ar77-genre-corpus-360-363.test.ts — 题材语料用户层编辑 + 学习节流 + 四维题材参照 + 跨书验证
 *
 * 缺陷 360：用户层（user）编辑入口 + 语料质量看板（GenreCorpusModal + GENRE_CORPUS 命令）。
 * 缺陷 361：学习节流（同题材 12 小时内不重复调 LLM 策展；lastLearnedAt 持久化）。
 * 缺陷 362：其他维度接入题材参照（alias / relation / gender / personality 四个 prompt）。
 * 363：诡秘之主跨书验证（mystery_occult 语料命中 + 参照注入 + verify 术语 0.05 的语料基础）。
 */
import { describe, expect, it, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { App } from 'obsidian';
import { stubDocument, asFake } from '../ui/support/fake-dom';
import {
    CORPUS_LEARN_ADMIT_SCORE,
    CORPUS_LEARN_HARD_FLOOR,
    CORPUS_LEARN_MIN_CONFIDENCE,
    CORPUS_LEARN_THROTTLE_MS,
    admitLearnCandidate,
    applyUserCorpusEdit,
    buildCorpusLearnKey,
    filterLearnableCandidates,
    isCorpusLearnThrottled,
    loadCorpusOverrides,
    markCorpusLearned,
    mergeCorpusWithOverrides,
    saveCorpusOverrides,
    scoreLearnCandidate,
    undoLearnedCorpusEntry,
    type GenreCorpusOverridesFile,
} from '../../../engine/genre/genre-corpus/genre-corpus-learner';
import { GenreCorpusRegistry, buildGenreCorpusReference } from '../../../engine/genre/genre-corpus/genre-corpus-registry';
import { GenreDetector } from '../../../engine/genre/genre-detector';
import {
    buildAliasPairPrompt,
    buildCharacterPersonalityPrompt,
    buildGenderVerifyPrompt,
    buildRelationTypePrompt,
} from '../../../engine/llm-prompts';
import { GenreCorpusModal } from '@/ui/genre-corpus-modal';

const ROOT = process.cwd();
const schedulerSrc = readFileSync(join(ROOT, 'engine/deconstruction-scheduler.ts'), 'utf8');
const enhSrc = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');
const promptsSrc = readFileSync(join(ROOT, 'engine/llm-prompts.ts'), 'utf8');
const modalSrc = readFileSync(join(ROOT, 'ui/genre-corpus-modal.ts'), 'utf8');
const registrySrc = readFileSync(join(ROOT, 'core/command-registry.ts'), 'utf8');
const executorSrc = readFileSync(join(ROOT, 'ui/command-ui-executor.ts'), 'utf8');

describe('AR77-361 学习节流（12 小时内同题材不重复策展）', () => {
    it('窗口内（<12h）判为节流；窗口外（>=12h）放行', () => {
        const now = 1_000_000_000;
        expect(isCorpusLearnThrottled({ cultivation: now - 1000 }, 'cultivation', now)).toBe(true);
        expect(isCorpusLearnThrottled({ cultivation: now - CORPUS_LEARN_THROTTLE_MS + 1 }, 'cultivation', now)).toBe(true);
        expect(isCorpusLearnThrottled({ cultivation: now - CORPUS_LEARN_THROTTLE_MS }, 'cultivation', now)).toBe(false);
        expect(isCorpusLearnThrottled({ cultivation: now - CORPUS_LEARN_THROTTLE_MS - 1 }, 'cultivation', now)).toBe(false);
    });

    it('从未学过 / 非法值 → 不节流（允许学习）', () => {
        const now = 1_000_000_000;
        expect(isCorpusLearnThrottled(undefined, 'cultivation', now)).toBe(false);
        expect(isCorpusLearnThrottled({}, 'cultivation', now)).toBe(false);
        expect(isCorpusLearnThrottled({ cultivation: 0 }, 'cultivation', now)).toBe(false);
        expect(isCorpusLearnThrottled({ cultivation: Number.NaN }, 'cultivation', now)).toBe(false);
        expect(isCorpusLearnThrottled({ cultivation: -1 }, 'cultivation', now)).toBe(false);
    });

    it('markCorpusLearned 返回新映射且不修改入参', () => {
        const prev = { fantasy: 123 };
        const next = markCorpusLearned(prev, 'cultivation', 456);
        expect(next).toEqual({ fantasy: 123, cultivation: 456 });
        expect(prev).toEqual({ fantasy: 123 });
        expect(markCorpusLearned(undefined, 'wuxia', 789)).toEqual({ wuxia: 789 });
    });

    it('节流按题材独立：同题材节流不影响其他题材', () => {
        const now = 1_000_000_000;
        const map = { cultivation: now - 1000 };
        expect(isCorpusLearnThrottled(map, 'cultivation', now)).toBe(true);
        expect(isCorpusLearnThrottled(map, 'fantasy', now)).toBe(false);
    });

    it('覆盖层读写保留 lastLearnedAt 字段', async () => {
        let written = '';
        const ok = await saveCorpusOverrides(
            async (_p, content) => { written = content; },
            '写作知识库/_config/genre-corpus-overrides.json',
            {
                version: 1,
                updatedAt: 0,
                learned: {},
                user: {},
                lastLearnedAt: { cultivation: 123456 },
            },
        );
        expect(ok).toBe(true);
        const parsed = JSON.parse(written) as GenreCorpusOverridesFile;
        expect(parsed.lastLearnedAt).toEqual({ cultivation: 123456 });

        const loaded = await loadCorpusOverrides(async () => written, 'x.json');
        expect(loaded.lastLearnedAt).toEqual({ cultivation: 123456 });
    });

    it('旧版覆盖层缺 lastLearnedAt → 读成空映射（向后兼容）', async () => {
        const legacy = JSON.stringify({ version: 1, updatedAt: 1, learned: {}, user: {} });
        const loaded = await loadCorpusOverrides(async () => legacy, 'x.json');
        expect(loaded.lastLearnedAt).toEqual({});
    });

    it('源码：调度器学习前检查节流、保存时写 lastLearnedAt（每本书每题材）', () => {
        expect(schedulerSrc).toContain('AR77 缺陷 361');
        expect(schedulerSrc).toContain('isCorpusLearnThrottled(overrides.lastLearnedAt, genreId, Date.now(), bookKey)');
        expect(schedulerSrc).toContain('markCorpusLearned(overrides.lastLearnedAt, genreId, Date.now(), bookKey)');
        expect(schedulerSrc).toContain('const bookKey = task.bookId');
    });
});

describe('AR77-360 用户层（user）编辑与撤销', () => {
    it('applyUserCorpusEdit add：写入 user 层条目（source=user）', () => {
        const next = applyUserCorpusEdit({}, { kind: 'race', op: 'add', name: ' 龙裔 ' });
        expect(next.races).toEqual([{ name: '龙裔', source: 'user' }]);
        expect(next.powerTiers).toBeUndefined();
    });

    it('applyUserCorpusEdit add 同名覆盖；remove 删除；不修改入参', () => {
        const prev = { races: [{ name: '龙裔', source: 'user' as const, note: '旧' }] };
        const added = applyUserCorpusEdit(prev, { kind: 'race', op: 'add', name: '龙裔', note: '新' });
        expect(added.races).toEqual([{ name: '龙裔', source: 'user', note: '新' }]);
        const removed = applyUserCorpusEdit(prev, { kind: 'race', op: 'remove', name: '龙裔' });
        expect(removed.races).toEqual([]);
        expect(prev.races).toHaveLength(1);
    });

    it('applyUserCorpusEdit：空名忽略；五类 kind 各自落桶', () => {
        expect(applyUserCorpusEdit({}, { kind: 'race', op: 'add', name: '   ' })).toEqual({});
        const kinds = ['race', 'powerTier', 'faction', 'artifact', 'technique'] as const;
        let buckets = {};
        for (const k of kinds) buckets = applyUserCorpusEdit(buckets, { kind: k, op: 'add', name: `词${k}` });
        const b = buckets as Record<string, Array<{ name: string }>>;
        expect(b.races?.[0]?.name).toBe('词race');
        expect(b.powerTiers?.[0]?.name).toBe('词powerTier');
        expect(b.factions?.[0]?.name).toBe('词faction');
        expect(b.artifacts?.[0]?.name).toBe('词artifact');
        expect(b.techniques?.[0]?.name).toBe('词technique');
    });

    it('undoLearnedCorpusEntry 只删目标词条，不修改入参', () => {
        const learned = {
            cultivation: {
                races: [
                    { name: '巨人', source: 'learned' as const },
                    { name: '凶兽', source: 'learned' as const },
                ],
            },
        };
        const next = undoLearnedCorpusEntry(learned, 'cultivation', 'race', '巨人');
        expect(next.cultivation.races).toEqual([{ name: '凶兽', source: 'learned' }]);
        expect(learned.cultivation.races).toHaveLength(2);
        // 不存在的题材/词条：原样返回
        expect(undoLearnedCorpusEntry(learned, 'fantasy', 'race', '巨人')).toEqual(learned);
        expect(undoLearnedCorpusEntry(learned, 'cultivation', 'race', '不存在')).toEqual(learned);
    });

    it('registry.setOverrides：user 层同名覆盖 learned / builtin（优先级最高）', () => {
        GenreCorpusRegistry.resetInstance();
        const reg = GenreCorpusRegistry.getInstance();
        reg.setOverrides(
            { cultivation: { races: [{ name: '龙裔', source: 'learned' }] } },
            { cultivation: { races: [{ name: '龙裔', source: 'user', note: '手改' }] } },
        );
        const corpus = reg.getCorpus('cultivation');
        const entry = corpus?.races.find(r => r.name === '龙裔');
        expect(entry?.source).toBe('user');
        expect(entry?.note).toBe('手改');
    });

    it('GENRE_CORPUS 命令在三处接线：command-ids / registry / executor', () => {
        expect(registrySrc).toContain('CommandIds.GENRE_CORPUS');
        expect(registrySrc).toContain("addCommand({ id: CommandIds.GENRE_CORPUS");
        expect(executorSrc).toContain('case CommandIds.GENRE_CORPUS:');
        expect(executorSrc).toContain("import('./genre-corpus-modal')");
        expect(modalSrc).toContain('class GenreCorpusModal extends Modal');
    });

    it('弹窗：打开后渲染题材下拉、统计、用户/学习徽章与撤销/删除按钮', async () => {
        stubDocument();
        GenreCorpusRegistry.resetInstance();
        const app = new App();
        const modal = new GenreCorpusModal(app, {} as never);
        modal.onOpen();
        await new Promise(resolve => setTimeout(resolve, 20));
        const root = asFake(modal.contentEl);
        const text = root.allText();
        expect(text).toContain('题材语料管理');
        expect(text).toContain('种族/物种');
        // 默认选中第一个题材（cultivation），列表里应有内置条目与「内置」徽章
        expect(root.findAll('nw-genre-corpus-badge-builtin').length).toBeGreaterThan(0);
        expect(root.findAll('nw-genre-corpus-row').length).toBeGreaterThan(0);
        expect(root.findAll('nw-genre-corpus-modal').length + (root.hasClass('nw-genre-corpus-modal') ? 1 : 0)).toBeGreaterThan(0);
    });

    it('弹窗：新增用户词条写 user 层并落到覆盖层 JSON；删除后移除', async () => {
        stubDocument();
        GenreCorpusRegistry.resetInstance();
        const app = new App();
        const modal = new GenreCorpusModal(app, {} as never);
        modal.onOpen();
        await new Promise(resolve => setTimeout(resolve, 20));

        const inner = modal as unknown as {
            genreId: string;
            newName: string;
            newKind: string;
            addUserEntry: () => Promise<void>;
            removeUserEntry: (kind: string, name: string) => Promise<void>;
        };
        inner.genreId = 'cultivation';
        inner.newName = '龙裔';
        inner.newKind = 'race';
        await inner.addUserEntry();

        const path = '写作知识库/_config/genre-corpus-overrides.json';
        const modalApp = (modal as unknown as { app: App }).app;
        const saved = await modalApp.vault.adapter.read(path);
        expect(saved).toContain('龙裔');
        expect(GenreCorpusRegistry.getInstance().getCorpus('cultivation')?.races.some(r => r.name === '龙裔' && r.source === 'user')).toBe(true);

        await inner.removeUserEntry('race', '龙裔');
        expect(GenreCorpusRegistry.getInstance().getCorpus('cultivation')?.races.some(r => r.name === '龙裔')).toBe(false);
    });
});

describe('AR77-362 四维接入题材参照（alias / relation / gender / personality）', () => {
    const ref = '题材语料（cultivation）：境界：紫府、金丹；种族：人族';

    it('buildAliasPairPrompt：带 genreReference 时注入「题材语料参照」，不带时不注入', () => {
        const pairs = [{ shortName: '紫府', longName: '紫府神君', shortSnippets: ['紫府'], longSnippets: ['紫府神君'] }];
        expect(buildAliasPairPrompt(pairs, ref).systemPrompt).toContain('题材语料参照（AR77 缺陷 362）');
        expect(buildAliasPairPrompt(pairs, ref).systemPrompt).toContain('紫府');
        expect(buildAliasPairPrompt(pairs).systemPrompt).not.toContain('题材语料参照');
    });

    it('buildRelationTypePrompt：带 genreReference 时注入题材语料参照', () => {
        const pairs = [{ a: '紫府', b: '金丹', contexts: ['紫府与金丹'] }];
        expect(buildRelationTypePrompt(pairs, ref).systemPrompt).toContain('题材语料参照（AR77 缺陷 362）');
        expect(buildRelationTypePrompt(pairs, ref).systemPrompt).toContain('不是人物名');
        expect(buildRelationTypePrompt(pairs).systemPrompt).not.toContain('题材语料参照');
    });

    it('buildGenderVerifyPrompt：带 genreReference 时注入题材语料参照', () => {
        const items = [{ name: '紫府', snippets: ['紫府'] }];
        expect(buildGenderVerifyPrompt(items, ref).systemPrompt).toContain('题材语料参照（AR77 缺陷 362）');
        expect(buildGenderVerifyPrompt(items).systemPrompt).not.toContain('题材语料参照');
    });

    it('buildCharacterPersonalityPrompt：带 genreReference 时注入题材语料参照', () => {
        const items = [{ name: '紫府', snippets: ['紫府'] }];
        expect(buildCharacterPersonalityPrompt(items, ref).systemPrompt).toContain('题材语料参照（AR77 缺陷 362）');
        expect(buildCharacterPersonalityPrompt(items).systemPrompt).not.toContain('题材语料参照');
    });

    it('源码：enhancer 四处调用都带 this.options.genreReference，缓存键都含 genre', () => {
        expect(enhSrc).toContain('buildAliasPairPrompt(batch, this.options.genreReference)');
        expect(enhSrc).toContain('buildRelationTypePrompt(batch, this.options.genreReference)');
        expect(enhSrc).toContain('buildGenderVerifyPrompt(batch, this.options.genreReference)');
        expect(enhSrc).toContain('buildCharacterPersonalityPrompt(batch, this.options.genreReference)');
        expect(enhSrc).toContain('::genre=${this.options.genreReference ?? \'\'}');
        // prompts.ts 四个 builder 都声明了 genreReference 参数
        for (const fn of ['buildAliasPairPrompt', 'buildRelationTypePrompt', 'buildGenderVerifyPrompt', 'buildCharacterPersonalityPrompt']) {
            expect(promptsSrc).toContain(`${fn}(`);
        }
        expect((promptsSrc.match(/题材语料参照（AR77 缺陷 362）/g) ?? []).length).toBeGreaterThanOrEqual(4);
    });
});

describe('AR77-363 诡秘之主跨书验证（mystery_occult 语料基础）', () => {
    beforeEach(() => {
        GenreCorpusRegistry.resetInstance();
    });

    it('mystery_occult 语料含 序列/魔药/非凡者/封印物/占卜/通灵/灵视 等术语', () => {
        const names = GenreCorpusRegistry.getInstance().listTerms('mystery_occult').map(t => t.name);
        expect(names).toEqual(expect.arrayContaining(['魔药', '非凡者', '封印物', '占卜', '通灵', '灵视', '序列途径']));
        expect(names).toContain('序列 9');
        expect(names).toContain('序列 0');
        expect(GenreCorpusRegistry.getInstance().listSignalWords('mystery_occult')).toContain('序列');
    });

    it('buildGenreCorpusReference(mystery_occult) 含 序列/魔药/非凡者，供四维 prompt 注入', () => {
        const ref = buildGenreCorpusReference('mystery_occult');
        expect(ref).toContain('序列');
        expect(ref).toContain('魔药');
        expect(ref).toContain('非凡者');
        expect(ref).toContain('封印物');
    });

    it('诡秘风味文本 → 题材识别命中 mystery_occult（语料信号参与打分）', () => {
        const text = '魔药 非凡者 封印物 占卜 塔罗 通灵 灵视 序列 半神 天使 真神 仪式 '.repeat(4);
        const res = new GenreDetector().detect(text);
        expect(res.genreId).toBe('mystery_occult');
        expect(res.confidence).toBeGreaterThan(0.4);
    });
});


describe('2027-01-01 每本书每题材各学一次 + 多信号准入（弃单一置信度）', () => {
    it('节流键按 genreId::bookId：不同书互不阻塞，同书同题材窗口内节流', () => {
        const now = 1_000_000_000;
        const map = markCorpusLearned(undefined, 'cultivation', now - 1000, 'kb_A');
        expect(Object.keys(map)).toEqual(['cultivation::kb_A']);
        expect(isCorpusLearnThrottled(map, 'cultivation', now, 'kb_A')).toBe(true);
        expect(isCorpusLearnThrottled(map, 'cultivation', now, 'kb_B')).toBe(false);
        expect(isCorpusLearnThrottled(map, 'fantasy', now, 'kb_A')).toBe(false);
        expect(buildCorpusLearnKey('cultivation', 'kb_A')).toBe('cultivation::kb_A');
        expect(buildCorpusLearnKey('cultivation')).toBe('cultivation');
    });

    it('旧覆盖层只有 genreId 键：不阻塞新书（返回 false）', () => {
        const now = 1_000_000_000;
        const old = { cultivation: now - 1000 };
        expect(isCorpusLearnThrottled(old, 'cultivation', now, 'kb_A')).toBe(false);
        expect(isCorpusLearnThrottled(old, 'cultivation', now)).toBe(true);
    });

    it('markCorpusLearned 带 bookId 不修改入参', () => {
        const prev = { 'cultivation::kb_A': 5 };
        const next = markCorpusLearned(prev, 'cultivation', 9, 'kb_B');
        expect(next).toEqual({ 'cultivation::kb_A': 5, 'cultivation::kb_B': 9 });
        expect(prev).toEqual({ 'cultivation::kb_A': 5 });
    });

    it('scoreLearnCandidate：高置信+高频+跨章+语料来源 >> 低置信单次挖掘词', () => {
        const strong = scoreLearnCandidate({
            name: '紫府', kind: 'powerTier', confidence: 0.85, count: 176,
            chapterCount: 8, totalChapters: 20, origin: 'keyword',
        });
        const weak = scoreLearnCandidate({
            name: '某词', kind: 'race', confidence: 0.7, count: 1,
            chapterCount: 1, totalChapters: 20, origin: 'mined',
        });
        expect(strong.score).toBeGreaterThanOrEqual(CORPUS_LEARN_ADMIT_SCORE);
        expect(weak.score).toBeLessThan(CORPUS_LEARN_ADMIT_SCORE);
        expect(strong.score).toBeGreaterThan(weak.score + 0.2);
    });

    it('admitLearnCandidate：硬下限 <0.45 直接拒；>硬下限但综合分不足也拒；全信号强则准入', () => {
        expect(admitLearnCandidate({ name: 'a', kind: 'race', confidence: 0.44, count: 500, chapterCount: 20, totalChapters: 20, origin: 'keyword' }).admitted).toBe(false);
        expect(admitLearnCandidate({ name: 'b', kind: 'race', confidence: 0.5, count: 1, chapterCount: 0, totalChapters: 20, origin: 'mined' }).admitted).toBe(false);
        expect(admitLearnCandidate({ name: 'c', kind: 'race', confidence: 0.8, count: 60, chapterCount: 5, totalChapters: 20, origin: 'keyword' }).admitted).toBe(true);
        expect(CORPUS_LEARN_HARD_FLOOR).toBe(0.45);
        expect(CORPUS_LEARN_ADMIT_SCORE).toBe(0.62);
    });

    it('filterLearnableCandidates：不再单靠 0.9 置信度放行「单次挖掘低频词」；高频跨章词以中等置信度也能入', () => {
        const builtin = {
            genreId: 'cultivation', displayName: '修仙', version: 1,
            races: [], powerTiers: [], factions: [], artifacts: [], techniques: [], detectorSignals: [],
        };
        const fresh = filterLearnableCandidates([
            { name: '孤例词', kind: 'race', confidence: 0.9, count: 1, chapterCount: 1, totalChapters: 20, origin: 'mined' },
            { name: '通名词', kind: 'race', confidence: 0.72, count: 120, chapterCount: 9, totalChapters: 20, origin: 'keyword' },
            { name: '低置信词', kind: 'race', confidence: 0.4, count: 999, chapterCount: 20, totalChapters: 20, origin: 'keyword' },
        ], builtin);
        expect(fresh.races.map(e => e.name)).toEqual(['通名词']);
    });

    it('mergeCorpusWithOverrides：不修改内置条目对象（修 mutation 泄漏）', () => {
        const builtin = {
            genreId: 'cultivation', displayName: '修仙', version: 1,
            races: [{ name: '人族', note: '内置' }],
            powerTiers: [], factions: [], artifacts: [], techniques: [], detectorSignals: [],
        };
        const merged = mergeCorpusWithOverrides(
            builtin,
            { races: [{ name: '人族', source: 'learned', fromBook: 'X' }] },
            undefined,
        );
        expect(merged?.races[0].source).toBe('learned');
        expect(builtin.races[0]).toEqual({ name: '人族', note: '内置' });
        expect((builtin.races[0] as { source?: string }).source).toBeUndefined();
    });
});


describe('2027-01-01 题材命名空间修复（拆解器 setGenreId / foreshadow 权重 / technique 注入）', () => {
    it('ForeshadowDeconstructor.setGenreId 注入 genreConfig + genreForeshadowKeywords（检测器 id）', async () => {
        const { ForeshadowDeconstructor } = await import('../../../engine/deconstructors/foreshadow-deconstructor');
        const fd = new ForeshadowDeconstructor();
        fd.setGenreId('cultivation');
        const cfg = (fd as unknown as { genreConfig?: { genreId?: string; foreshadowTypes?: string[] } }).genreConfig;
        const kws = (fd as unknown as { genreForeshadowKeywords: string[] }).genreForeshadowKeywords;
        expect(cfg?.genreId).toBe('cultivation');
        expect(kws).toContain('功法');
        expect(kws).toContain('天劫');
    });

    it('ForeshadowDeconstructor：mystery_occult 的伏笔关键词来自 preset（封印物/仪式 等）', async () => {
        const { ForeshadowDeconstructor } = await import('../../../engine/deconstructors/foreshadow-deconstructor');
        const fd = new ForeshadowDeconstructor();
        fd.setGenreId('mystery_occult');
        const kws = (fd as unknown as { genreForeshadowKeywords: string[] }).genreForeshadowKeywords;
        expect(kws).toContain('封印物');
        expect(kws).toContain('仪式');
    });

    it('源码：foreshadow genreTypeWeights 含检测器 id 键（cultivation/fantasy/…），不再只认 KB id', () => {
        const src = readFileSync(join(ROOT, 'engine/deconstructors/foreshadow-deconstructor.ts'), 'utf8');
        expect(src).toContain('cultivation: { item: 1.2');
        expect(src).toContain('mystery_occult: { item: 1.1');
        expect(src).toContain('fantasy: { item: 1.15');
    });

    it('TechniqueDeconstructor 有 setGenreId（旧实现缺 → 调度器调用被静默跳过）', async () => {
        const { TechniqueDeconstructor } = await import('../../../engine/deconstructors/technique-deconstructor');
        const td = new TechniqueDeconstructor();
        expect(typeof (td as unknown as { setGenreId?: unknown }).setGenreId).toBe('function');
        (td as unknown as { setGenreId: (id: string) => void }).setGenreId('cultivation');
        expect((td as unknown as { getGenreId?: () => string }).getGenreId?.()).toBe('cultivation');
        const fw = (td as unknown as { frameworkGenreConfig?: { genreId?: string } }).frameworkGenreConfig;
        expect(fw?.genreId).toBe('cultivation');
    });

    it('三个拆解器都有 setGenreId 方法（调度器 applyGenreToDeconstructors 不再静默跳过）', async () => {
        const { ForeshadowDeconstructor } = await import('../../../engine/deconstructors/foreshadow-deconstructor');
        const { CharacterDeconstructor } = await import('../../../engine/deconstructors/character-deconstructor');
        const { TechniqueDeconstructor } = await import('../../../engine/deconstructors/technique-deconstructor');
        for (const D of [ForeshadowDeconstructor, CharacterDeconstructor, TechniqueDeconstructor]) {
            const inst = new (D as unknown as new () => Record<string, unknown>)();
            expect(typeof inst.setGenreId).toBe('function');
            expect(typeof inst.getGenreId).toBe('function');
        }
    });
});


describe('2027-01-01 语义别名/链式别名也注入题材参照（缺陷 362 补齐）', () => {
    it('源码：verifySemanticAliasPairs 的 systemPrompt 带 genreReference 段，缓存键含 genre', () => {
        expect(enhSrc).toContain('const semanticGenreHint');
        expect(enhSrc).toContain('const systemPrompt = SEMANTIC_ALIAS_SYSTEM_PROMPT + semanticGenreHint');
        expect(enhSrc).toContain('semalias::');
        expect(enhSrc).toContain("`::genre=${this.options.genreReference ?? ''}`");
    });

    it('源码：verifyChainedAliasPairs 的 systemPrompt 带 genreReference 段，缓存键含 genre', () => {
        expect(enhSrc).toContain('const chainGenreHint');
        expect(enhSrc).toContain('chainalias::');
        expect(enhSrc).toContain('${chainGenreHint}');
    });

    it('源码：两处注入的措辞与四维一致（题材设定术语不是人物名）', () => {
        expect(enhSrc).toContain('是题材设定术语，不是人物名');
    });
});


describe('2027-01-01 审计残留修复（P1/P2）', () => {
    it('loadCorpusOverrides：坏 JSON 返回 loadOk=false（调度器据此放弃写盘，不清空 user 层）', async () => {
        const bad = await loadCorpusOverrides(async () => '{bad json', 'x.json');
        expect(bad.loadOk).toBe(false);
        const missing = await loadCorpusOverrides(async () => null, 'x.json');
        expect(missing.loadOk).toBe(true);
        const good = await loadCorpusOverrides(async () => JSON.stringify({ version: 1, updatedAt: 1, learned: {}, user: {} }), 'x.json');
        expect(good.loadOk).toBe(true);
    });

    it('mergeCorpusWithOverrides：同桶重名条目也不原地修改入参（byName 指向 clone）', () => {
        const learned = { races: [{ name: '甲', source: 'learned' as const }] };
        const user = { races: [{ name: '甲', source: 'user' as const }, { name: '甲', source: 'user' as const, note: 'x' }] };
        const merged = mergeCorpusWithOverrides(undefined, learned, user);
        // user 名字以最后一次为准，且 learned 入参对象不应被改
        expect(merged?.races.find(r => r.name === '甲')?.source).toBe('user');
        expect(learned.races[0].source).toBe('learned');
    });

    it('buildGenreCorpusReference：顶层优先+子类轮询，fantasy 含精灵/地精/哥布林/五色龙，cultivation 含紫府/万象', () => {
        GenreCorpusRegistry.resetInstance();
        const f = buildGenreCorpusReference('fantasy');
        expect(f).toContain('精灵');
        expect(f).toContain('地精');
        expect(f).toContain('哥布林');
        expect(f).toContain('五色龙');
        const c = buildGenreCorpusReference('cultivation');
        expect(c).toContain('紫府');
        expect(c).toContain('万象');
    });

    it('GENRE_ALIASES：知识库 id（gudai_yanqing/lishi_junshi/xuanyi_tuili）能查到语料', () => {
        GenreCorpusRegistry.resetInstance();
        const r = GenreCorpusRegistry.getInstance();
        expect(r.getCorpus('gudai_yanqing')?.genreId).toBe('romance');
        expect(r.getCorpus('lishi_junshi')?.genreId).toBe('military');
        expect(r.getCorpus('xuanyi_tuili')?.genreId).toBe('mystery_occult');
        expect(r.getCorpus('xiandai_yanqing')?.genreId).toBe('romance');
    });

    it('admitLearnCandidate：未舍入的原始值判准（0.4496 不应通过 0.45 硬下限）', () => {
        expect(admitLearnCandidate({ name: 'x', kind: 'race', confidence: 0.4496 }).admitted).toBe(false);
    });

    it('ForeshadowDeconstructor.setGenreId：知识库 id 也归一映射（xuanhuan_xianxia → cultivation preset）', async () => {
        const { ForeshadowDeconstructor } = await import('../../../engine/deconstructors/foreshadow-deconstructor');
        const fd = new ForeshadowDeconstructor();
        fd.setGenreId('xuanhuan_xianxia');
        const kws = (fd as unknown as { genreForeshadowKeywords: string[] }).genreForeshadowKeywords;
        expect(kws).toContain('天劫');
    });

    it('TechniqueDeconstructor.setGenreId：知识库 id 也归一（qihuan_xifang → fantasy preset）', async () => {
        const { TechniqueDeconstructor } = await import('../../../engine/deconstructors/technique-deconstructor');
        const td = new TechniqueDeconstructor();
        (td as unknown as { setGenreId: (id: string) => void }).setGenreId('qihuan_xifang');
        const fw = (td as unknown as { frameworkGenreConfig?: { genreId?: string } }).frameworkGenreConfig;
        expect(fw?.genreId).toBe('fantasy');
    });

    it('CharacterDeconstructor.setGenreId：mystery 映射 xuanyi_tuili + 同步 adaptiveGenreConfig', async () => {
        const { CharacterDeconstructor } = await import('../../../engine/deconstructors/character-deconstructor');
        const cd = new CharacterDeconstructor();
        (cd as unknown as { setGenreId: (id: string) => void }).setGenreId('mystery');
        const cfg = (cd as unknown as { genreConfig?: { id?: string } }).genreConfig;
        const adaptive = (cd as unknown as { adaptiveGenreConfig?: { genreId?: string } }).adaptiveGenreConfig;
        expect(cfg?.id).toBe('xuanyi_tuili');
        expect(adaptive?.genreId).toBe('mystery');
    });

    it('源码：分段 handler 的 technique 非向量分支调 analyzeTechnique（不再误调 vector 版）', () => {
        const seg = readFileSync(join(ROOT, 'engine/scheduler-segment-integration.ts'), 'utf8');
        expect(seg).toContain('technique: useVector ? this.workerManager.analyzeTechniqueWithVector.bind(this.workerManager) : this.workerManager.analyzeTechnique.bind(this.workerManager)');
    });

    it('源码：combineForeshadowResults 合并各段 worldbuilding（按名称聚合）', () => {
        const agg = readFileSync(join(ROOT, 'engine/incremental-result-aggregator.ts'), 'utf8');
        expect(agg).toContain('wbByName');
        expect(agg).toContain('mergedWorldbuilding');
    });

    it('源码：非分段 breakdownForeshadow 也调用 learnGenreCorpusFromWorldbuilding', () => {
        const idx = schedulerSrc.indexOf('private async breakdownForeshadow');
        const tail = schedulerSrc.slice(idx, idx + 6000);
        expect(tail).toContain('learnGenreCorpusFromWorldbuilding(task, result, task.bookName)');
    });

    it('源码：学习节流无新词（freshCount===0）也持久化 lastLearnedAt', () => {
        expect(schedulerSrc).toContain('const persistLearnedAt');
        expect(schedulerSrc).toContain('await persistLearnedAt();');
    });

    it('源码：foreshadow/technique/character setGenreId 均有 KB id 归一映射', () => {
        const fore = readFileSync(join(ROOT, 'engine/deconstructors/foreshadow-deconstructor.ts'), 'utf8');
        const tech = readFileSync(join(ROOT, 'engine/deconstructors/technique-deconstructor.ts'), 'utf8');
        const ch = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');
        expect(fore).toContain('KB_TO_DETECTOR_GENRE');
        expect(tech).toContain('TECH_KB_TO_DETECTOR_GENRE');
        expect(ch).toContain("mystery: 'xuanyi_tuili'");
        expect(ch).toContain('this.adaptiveGenreConfig = adaptive;');
    });

    it('源码：verifyChainedAliasPairs 缓存命中补回无证据保留集合；语义别名空结果不缓存', () => {
        expect(enhSrc).toContain('2027-01-01 审计 P1：缓存里只存了「带共现证据对」的 LLM 结果');
        expect(enhSrc).toContain('if (results.length > 0 && pending.length === 0)');
    });

    it('源码：curate 缓存键含 displayName 与 existingNames 摘要', () => {
        expect(enhSrc).toContain('const existingDigest = existingNames.slice(0, 40).join');
    });
});


describe('2027-01-01 审计残留修复 · 续', () => {
    it('源码：非分段 foreshadow 保存后调 learnGenreCorpusFromWorldbuilding；foreshadow 有 sourceKind 透传', () => {
        expect(schedulerSrc).toContain('await this.learnGenreCorpusFromWorldbuilding(task, result, task.bookName);');
        expect(schedulerSrc).toContain('const kind = e.sourceKind ?? mapWorldbuildingCategoryToCorpusKind(e.category);');
    });

    it('源码：character analyze 单块补齐关系/性格/性别 LLM 复核', () => {
        const ch = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');
        expect(ch).toContain('enriched = await this.refineRelationTypesWithLLM(text, enriched, this.llmEnhancer);');
        expect(ch).toContain('enriched = await this.refinePersonalitiesWithLLM(text, enriched, this.llmEnhancer);');
        expect(ch).toContain('enriched = await this.refineGendersWithLLM(text, enriched, this.llmEnhancer);');
    });

    it('源码：setLlmEnhancer/initDeconstructors 重建后恢复 currentGenreId', () => {
        expect(schedulerSrc).toContain('if (this.currentGenreId) {');
        expect(schedulerSrc).toContain('this.applyGenreToDeconstructors(this.currentGenreId);');
    });

    it('源码：ensureLlmEnhancer 创建时带 genreReference；verifyCorpusCharacters 传 genreReference', () => {
        expect(schedulerSrc).toContain('genreReference: this.currentGenreReference,');
        expect(schedulerSrc).toContain('buildCharacterVerifyPromptWithEvidence(');
        expect(schedulerSrc).toContain("task.genreId ? buildGenreCorpusReference(task.genreId) : undefined,");
    });

    it('curate prompt 不再写 0.7 门槛，并说明多信号准入', () => {
        const prompts = readFileSync(join(ROOT, 'engine/llm-prompts.ts'), 'utf8');
        expect(prompts).not.toContain('0.7 以上才入库');
        expect(prompts).toContain('多信号综合判定');
    });
});


describe('2027-01-02 多信号判决模块（shared/verdict-signals）+ 6 条 prompt 通道补齐', () => {
    it('verdict-signals：admitVerdict 用多信号而非单一 confidence', async () => {
        const m = await import('../../../shared/verdict-signals');
        // 高置信单点：准入
        expect(m.admitVerdict('alias', { confidence: 0.9, mentions: 100, snippets: 3 }).admitted).toBe(true);
        // 中等置信 + 强证据：准入（旧单点 0.5 阈值也可以，但综合分更高）
        expect(m.admitVerdict('alias', { confidence: 0.55, mentions: 500, snippets: 3 }).admitted).toBe(true);
        // 低置信 + 弱证据：拒
        expect(m.admitVerdict('alias', { confidence: 0.2 }).admitted).toBe(false);
        // 硬下限：AI 自己都不确定
        expect(m.admitVerdict('gender', { confidence: 0.3, mentions: 9999, snippets: 3 }).admitted).toBe(false);
        expect(m.VERDICT_THRESHOLDS.alias.legacyConfidence).toBe(0.5);
    });

    it('verdict-signals：scoreVerdict 分项权重符合定义（confidence 0.6 / evidence 0.25 / consistency 0.15）', async () => {
        const m = await import('../../../shared/verdict-signals');
        const b = m.scoreVerdict({ confidence: 1, mentions: 100, snippets: 3, consistency: 1 });
        expect(b.score).toBeGreaterThan(0.95);
        const low = m.scoreVerdict({ confidence: 0.1, mentions: 1, snippets: 0, consistency: 0 });
        expect(low.score).toBeLessThan(0.2);
    });

    it('源码：character-deconstructor 四处（别名/关系/性格/性别）改用 admitVerdict', () => {
        const ch = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');
        expect(ch).toContain("admitVerdict('alias'");
        expect(ch).toContain("admitVerdict('relation'");
        expect(ch).toContain("admitVerdict('personality'");
        expect(ch).toContain("admitVerdict('gender'");
        expect(ch).not.toContain('const RELATION_LLM_MIN_CONFIDENCE = 0.3;');
        expect(ch).not.toContain('const PERSONALITY_LLM_MIN_CONFIDENCE = 0.4;');
        expect(ch).not.toContain('const GENDER_LLM_MIN_CONFIDENCE = 0.5;');
    });

    it('源码：scheduler-segment-integration 别名合并也改用 admitVerdict', () => {
        const seg = readFileSync(join(ROOT, 'engine/scheduler-segment-integration.ts'), 'utf8');
        expect(seg).toContain("admitVerdict('alias'");
    });

    it('6 条 prompt builder 均接收 genreReference 并在有值时注入「题材语料参照」', async () => {
        const p = await import('../../../engine/llm-prompts');
        const ref = '题材语料（修仙）：种族/物种：人族、妖族';
        const checks: Array<[string, string]> = [
            [p.buildTitleAliasPrompt(['甲', '乙'], '甲看着乙。', ref).systemPrompt, 'title'],
            [p.buildForeshadowTypePrompt([{ name: '紫府', contexts: ['紫府'] }], ref).systemPrompt, 'foreType'],
            [p.buildEntityMiningPrompt(['紫府'], '文本', ref).systemPrompt, 'entityMining'],
            [p.buildTechniqueVerifyPrompt([{ name: '御剑术', count: 3, confidence: 0.8 }], '文本', ref).systemPrompt, 'techVerify'],
            [p.buildWorldbuildingMinePrompt(['紫府'], '文本', ref).systemPrompt, 'wbMine'],
            [p.buildCompoundWordPrompt([{ character: '甲', word: '甲道人', count: 3, total: 3, snippets: ['甲道人'] }], ref).systemPrompt, 'compound'],
        ];
        for (const [sys, label] of checks) {
            expect(sys, label).toContain('题材语料参照');
            expect(sys, label).toContain('人族');
        }
        // 不传 genreReference：不注入
        expect(p.buildTitleAliasPrompt(['甲', '乙'], '文本').systemPrompt).not.toContain('题材语料参照');
        expect(p.buildEntityMiningPrompt(['紫府'], '文本').systemPrompt).not.toContain('题材语料参照');
    });

    it('源码：enhancer 6 条通道均传 this.options.genreReference 且缓存键含 genre', () => {
        expect(enhSrc).toContain('this.options.genreReference,');
        expect(enhSrc).toContain('batchNames,');
        expect(enhSrc).toContain('textSample,');
        expect(enhSrc).toContain('buildCompoundWordPrompt(batch, this.options.genreReference)');
        expect(enhSrc).toContain('buildForeshadowTypePrompt(batch, this.options.genreReference)');
        expect(enhSrc).toContain('buildEntityMiningPrompt(batch, sampleText, this.options.genreReference)');
        expect(enhSrc).toContain('buildTechniqueVerifyPrompt(candidates, sampleText, this.options.genreReference)');
        expect(enhSrc).toContain('buildWorldbuildingMinePrompt(batch, sampleText, this.options.genreReference)');
    });
});


describe('2027-01-02 未修复内容收尾（prompt 通道 / 多信号 / §3.6）', () => {
    it('verdict-signals：admitVerdict 分场景硬下限（alias/gender 0.35 / relation/personality 0.25）', async () => {
        const m = await import('../../../shared/verdict-signals');
        expect(m.VERDICT_THRESHOLDS.alias.hardFloor).toBe(0.35);
        expect(m.VERDICT_THRESHOLDS.gender.hardFloor).toBe(0.35);
        expect(m.VERDICT_THRESHOLDS.relation.hardFloor).toBe(0.25);
        expect(m.VERDICT_THRESHOLDS.personality.hardFloor).toBe(0.25);
        expect(m.legacyConfidencePass('alias', 0.5)).toBe(true);
        expect(m.legacyConfidencePass('alias', 0.49)).toBe(false);
    });

    it('源码：单块 character analyze 的别名/关系/性格/性别均走 admitVerdict（不再单阈值常量）', () => {
        const ch = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');
        expect(ch).not.toContain('const GENDER_LLM_MIN_CONFIDENCE');
        expect(ch).not.toContain('const PERSONALITY_LLM_MIN_CONFIDENCE');
        expect(ch).not.toContain('const RELATION_LLM_MIN_CONFIDENCE');
        expect(ch).toContain("admitVerdict('gender'");
        expect(ch).toContain("admitVerdict('personality'");
        expect(ch).toContain("admitVerdict('relation'");
        expect(ch).toContain("admitVerdict('alias'");
    });

    it('源码：hasBlockingConsistencyIssue 接入 step-runner（high 严重度阻断标完成）', () => {
        const sr = readFileSync(join(ROOT, 'engine/step-runner.ts'), 'utf8');
        expect(sr).toContain('hasBlockingConsistencyIssue(consistencyIssues)');
        expect(sr).toContain('consistencyBlockFailure');
        expect(sr).toContain('设定与正文不一致（高严重度）');
    });

    it('源码：kb-config-panel 有题材偏好导出/导入/重置按钮（可选 host 回调）', () => {
        const panel = readFileSync(join(ROOT, 'ui/views/kb-config-panel.ts'), 'utf8');
        expect(panel).toContain('exportGenrePreference');
        expect(panel).toContain('importGenrePreference');
        expect(panel).toContain('resetGenrePreference');
        expect(panel).toContain("t('knowledgebase.genrePref.export')");
    });

    it('源码：main.ts 启动时注入 GenreConfigRegistry 自定义 loader 并 reload', () => {
        expect(readFileSync(join(ROOT, 'main.ts'), 'utf8')).toContain('registry.setCustomConfigLoader');
        expect(readFileSync(join(ROOT, 'main.ts'), 'utf8')).toContain('await registry.reloadCustomConfigs()');
    });

    it('源码：executorKind 生成器解析 plugin.openX + import 辅助（openSceneConfirmForChapter → Modal）', () => {
        const gen = readFileSync(join(ROOT, 'scripts/audit-agent-reachability.mjs'), 'utf8');
        expect(gen).toContain('classifyPluginOpen');
        expect(gen).toContain('classifyImportedHelper');
        const reach = JSON.parse(readFileSync(join(ROOT, 'docs/generated/agent-reachability.json'), 'utf8')) as {
            summary: { byExecutorKind: Record<string, number> };
            commands: Array<{ id: string; executorKind: string }>;
        };
        const byId = new Map(reach.commands.map(c => [c.id, c.executorKind]));
        expect(byId.get('JOB_CENTER')).toBe('open-modal');
        expect(byId.get('WRITING_STATS')).toBe('open-modal');
        expect(byId.get('SCENE_CONFIRM')).toBe('open-modal');
        expect(byId.get('MEMORY_MANAGER')).toBe('open-modal');
        expect(byId.get('EXPAND_TEXT')).toBe('open-modal');
        expect(byId.get('FINGERPRINT_LIBRARY')).toBe('open-view');
        expect(byId.get('OPEN_KNOWLEDGE_BASE')).toBe('open-view');
        expect(byId.get('VERSION_HISTORY')).toBe('open-modal');
        expect(reach.summary.byExecutorKind['open-modal']).toBeGreaterThan(60);
    });
});

describe('2027-01-02 下一轮候选：6 条 prompt 通道缓存键锁 genre + 链式别名多信号准入', () => {
    it('6 条通道缓存键带 genre：同题材命中缓存（不再调 LLM），换题材重新调', async () => {
        const { LLMEnhancer } = await import('../../../engine/llm-enhancer');
        const mkCaller = () => {
            const state = { calls: 0 };
            const caller = {
                callAI: async () => {
                    state.calls += 1;
                    return { content: '[]' } as never;
                },
            };
            return { state, caller };
        };
        const runs: Array<{ label: string; run: (enh: InstanceType<typeof LLMEnhancer>) => Promise<unknown> }> = [
            {
                label: 'title',
                run: enh => enh.extractTitlesAndAliases(
                    [{ name: '纪宁', aliases: [], confidence: 0.9, source: 'rule', evidence: [], mentionCount: 1, firstAppearance: 0, lastAppearance: 1 }],
                    '纪宁点头。',
                ),
            },
            {
                label: 'compound',
                run: enh => enh.classifyCompoundWordsWithLLM([
                    { character: '纪宁', word: '纪宁点头', count: 3, total: 3, snippets: ['纪宁点头。'] },
                ]),
            },
            {
                label: 'entityType',
                run: enh => enh.classifyEntityTypesWithLLM([{ name: '纪宁', contexts: ['纪宁点头。'] }]),
            },
            {
                label: 'mine',
                run: enh => enh.mineEntitiesWithLLM(['纪宁'], '纪宁点头。'),
            },
            {
                label: 'tech',
                run: enh => enh.verifyTechniquesWithLLM([{ name: '系统流', count: 3, confidence: 0.8 }], '系统流文本。'),
            },
            {
                label: 'wbmine',
                run: enh => enh.mineWorldbuildingWithLLM(['灵石'], '灵石文本。'),
            },
        ];
        for (const { label, run } of runs) {
            const { state, caller } = mkCaller();
            const enh = new LLMEnhancer(caller as never, { llmModel: 'm', genreReference: '题材语料（修仙）：种族：人族' });
            await run(enh);
            expect(state.calls, `${label} 首次调用 LLM`).toBe(1);
            await run(enh);
            expect(state.calls, `${label} 同题材命中缓存`).toBe(1);
            enh.setGenreReference('题材语料（西幻）：种族：巨龙');
            await run(enh);
            expect(state.calls, `${label} 换题材后缓存键变化，重新调 LLM`).toBe(2);
            enh.setGenreReference(undefined);
            await run(enh);
            expect(state.calls, `${label} 去题材后再调 LLM`).toBe(3);
        }
    });

    it('链式别名准入改多信号：0.4 置信 + 大量共现证据可准入（旧单点 0.5 会拒）；0.3 低于硬下限仍拒', async () => {
        const { LLMEnhancer } = await import('../../../engine/llm-enhancer');
        const text = '北冥道君与纪宁并肩而行。\n'.repeat(40) + '北冥道君点头。\n'.repeat(10) + '纪宁点头。\n'.repeat(10);
        const mk = (confidence: number) => new LLMEnhancer({
            callAI: async () => ({
                content: JSON.stringify([
                    { shortName: '北冥道君', longName: '纪宁', samePerson: true, confidence, reason: '同人' },
                ]),
            }) as never,
        } as never);
        const admitted = await mk(0.4).verifyChainedAliasPairs(['北冥道君', '纪宁'], [{ name: '北冥道君', root: '纪宁' }], text);
        expect(admitted.has('北冥道君|纪宁')).toBe(true);
        const denied = await mk(0.3).verifyChainedAliasPairs(['北冥道君', '纪宁'], [{ name: '北冥道君', root: '纪宁' }], text);
        expect(denied.has('北冥道君|纪宁')).toBe(false);
    });

    it('源码：链式别名不再用单点常量，改用 admitVerdict(\'alias\')', () => {
        expect(enhSrc).not.toContain('CHAIN_ALIAS_MIN_CONFIDENCE');
        const idx = enhSrc.indexOf('async verifyChainedAliasPairs(');
        const block = enhSrc.slice(idx, idx + 9000);
        expect(block).toContain("admitVerdict('alias'");
        expect(block).toContain('snippets: Math.max(1, coCount)');
    });

    it('零引用导出已清理：KB 3 个死方法 / analyzeAllProjectHealth / canonSourceFingerprint', () => {
        const kb = readFileSync(join(ROOT, 'services/knowledge-base-manager.ts'), 'utf8');
        expect(kb).not.toContain('classifyAllUncategorized');
        expect(kb).not.toContain('getGenreClassifier');
        expect(kb).not.toContain('getPreferenceMemory');
        const ph = readFileSync(join(ROOT, 'services/project-health-service.ts'), 'utf8');
        expect(ph).not.toContain('analyzeAllProjectHealth');
        const cr = readFileSync(join(ROOT, 'services/canon-research-service.ts'), 'utf8');
        expect(cr).not.toContain('canonSourceFingerprint');
    });
});

