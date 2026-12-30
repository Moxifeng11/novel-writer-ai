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
    CORPUS_LEARN_THROTTLE_MS,
    applyUserCorpusEdit,
    isCorpusLearnThrottled,
    loadCorpusOverrides,
    markCorpusLearned,
    saveCorpusOverrides,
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

    it('源码：调度器学习前检查节流、保存时写 lastLearnedAt', () => {
        expect(schedulerSrc).toContain('AR77 缺陷 361');
        expect(schedulerSrc).toContain('isCorpusLearnThrottled(overrides.lastLearnedAt, genreId)');
        expect(schedulerSrc).toContain('markCorpusLearned(overrides.lastLearnedAt, genreId)');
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
