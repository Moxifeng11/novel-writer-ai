/**
 * ar77-genre-corpus-356-359.test.ts — 题材语料补全 + 自我迭代学习 + verify 题材参照 + LLM 兜底
 *
 * 缺陷 356：补 6 套题材语料（scifi/urban/history/military/romance/mystery）→ 共 10 套。
 * 缺陷 357：题材语料自我迭代（内置种子 < learned < user 三层合并；LLM 策展后写入 vault
 *           覆盖层 `_config/genre-corpus-overrides.json`；可溯源 source/fromBook/count）。
 * 缺陷 358：角色 verify prompt 注入题材语料参照（防 巨龙/精灵/紫府 被当人名）。
 * 缺陷 359：detectWithLLM 接入调度器（纯统计 generic 时 LLM 兜底）。
 */
import { describe, expect, it, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GenreCorpusRegistry } from '../../../engine/genre/genre-corpus/genre-corpus-registry';
import {
    CORPUS_LEARN_MIN_CONFIDENCE,
    filterLearnableCandidates,
    loadCorpusOverrides,
    mapWorldbuildingCategoryToCorpusKind,
    mergeCorpusWithOverrides,
    mergeLearnedIntoOverrides,
    saveCorpusOverrides,
    type GenreCorpusBuckets,
    type GenreCorpusOverridesFile,
} from '../../../engine/genre/genre-corpus/genre-corpus-learner';
import { buildCharacterVerifyPromptWithEvidence } from '../../../engine/llm-prompts';
import { LLMEnhancer } from '../../../engine/llm-enhancer';

const ROOT = process.cwd();
const schedulerSrc = readFileSync(join(ROOT, 'engine/deconstruction-scheduler.ts'), 'utf8');
const enhSrc = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');
const promptsSrc = readFileSync(join(ROOT, 'engine/llm-prompts.ts'), 'utf8');
const mainSrc = readFileSync(join(ROOT, 'main.ts'), 'utf8');

describe('AR77-356 题材语料补全：6 套新题材（scifi/urban/history/military/romance/mystery）', () => {
    beforeEach(() => {
        GenreCorpusRegistry.resetInstance();
    });

    it('共 10 套语料：cultivation/fantasy/mystery_occult/wuxia + 6 套新增', () => {
        const ids = GenreCorpusRegistry.getInstance().listGenreIds();
        for (const id of ['cultivation', 'fantasy', 'mystery_occult', 'wuxia', 'scifi', 'urban', 'history', 'military', 'romance', 'mystery']) {
            expect(ids, `应含 ${id}`).toContain(id);
        }
    });

    it('scifi 语料：机甲/星舰/外星人/曲率引擎 等', () => {
        const names = GenreCorpusRegistry.getInstance().listTerms('scifi').map(t => t.name);
        expect(names).toEqual(expect.arrayContaining(['机甲', '飞船', '外星人', '曲率引擎', '虫洞']));
    });

    it('urban 语料：总裁/CEO/商战/豪门 等', () => {
        const names = GenreCorpusRegistry.getInstance().listTerms('urban').map(t => t.name);
        expect(names).toEqual(expect.arrayContaining(['总裁', '商战', '豪门', '董事长']));
    });

    it('history / military / romance / mystery 语料各含对应领域术语', () => {
        const r = GenreCorpusRegistry.getInstance();
        expect(r.listTerms('history').map(t => t.name)).toEqual(expect.arrayContaining(['皇帝', '宰相', '科举', '圣旨']));
        expect(r.listTerms('military').map(t => t.name)).toEqual(expect.arrayContaining(['元帅', '军团', '战术', '导弹']));
        expect(r.listTerms('romance').map(t => t.name)).toEqual(expect.arrayContaining(['告白', '甜宠', '情书', '结婚']));
        expect(r.listTerms('mystery').map(t => t.name)).toEqual(expect.arrayContaining(['侦探', '嫌疑人', '凶手', '证据']));
    });
});

describe('AR77-357 题材语料自我迭代（学习层/用户层合并 + LLM 策展）', () => {
    beforeEach(() => {
        GenreCorpusRegistry.resetInstance();
    });

    it('mergeCorpusWithOverrides：learned 条目并入 builtin（不修改入参），同名 user 覆盖 learned', () => {
        const builtin = {
            genreId: 'fantasy', displayName: '西幻', version: 1,
            races: [{ name: '巨龙', source: 'builtin' as const }],
            powerTiers: [], factions: [], artifacts: [], techniques: [], detectorSignals: [],
        };
        const learned: Partial<GenreCorpusBuckets> = {
            races: [{ name: '龙裔', source: 'learned' as const, fromBook: '某书', count: 30 }],
        };
        const user: Partial<GenreCorpusBuckets> = {
            races: [{ name: '龙裔', source: 'user' as const, note: '用户改的' }],
        };
        const merged = mergeCorpusWithOverrides(builtin, learned, user)!;
        expect(merged.races.map(r => r.name)).toEqual(['巨龙', '龙裔']);
        // 同名条目：user 覆盖 learned（source 变 user）
        const dragon = merged.races.find(r => r.name === '龙裔')!;
        expect(dragon.source).toBe('user');
        // 入参未被修改
        expect(builtin.races).toHaveLength(1);
    });

    it('filterLearnableCandidates：低于阈值/内置已有/超长/过短 被拒；合格条目分桶', () => {
        const builtin = {
            genreId: 'cultivation', displayName: '修仙', version: 1,
            races: [], powerTiers: [{ name: '炼气期' }], factions: [], artifacts: [], techniques: [], detectorSignals: [],
        };
        const fresh = filterLearnableCandidates([
            { name: '紫府', kind: 'powerTier', confidence: 0.85, fromBook: '莽荒纪', count: 176 },
            { name: '炼气期', kind: 'powerTier', confidence: 0.95 }, // 内置已有 → 跳过
            { name: '某低置信词', kind: 'race', confidence: 0.3 },   // 低于 0.7 → 跳过
            { name: '一个非常非常长的短语', kind: 'race', confidence: 0.9 }, // 超长 → 跳过
            { name: '龙', kind: 'race', confidence: 0.9 },           // 过短 → 跳过
            { name: '宗门', kind: 'faction', confidence: 0.8 },
        ], builtin);
        expect(fresh.powerTiers.map(e => e.name)).toEqual(['紫府']);
        expect(fresh.factions.map(e => e.name)).toEqual(['宗门']);
        expect(fresh.races).toHaveLength(0);
        expect(fresh.powerTiers[0].source).toBe('learned');
        expect(fresh.powerTiers[0].fromBook).toBe('莽荒纪');
        expect(CORPUS_LEARN_MIN_CONFIDENCE).toBe(0.7);
    });

    it('mergeLearnedIntoOverrides：同一 genreId 多次学习累积，不重复追加同名', () => {
        const first = mergeLearnedIntoOverrides({}, 'cultivation', {
            races: [], powerTiers: [{ name: '紫府', source: 'learned' }], factions: [], artifacts: [], techniques: [],
        });
        const second = mergeLearnedIntoOverrides(first, 'cultivation', {
            races: [], powerTiers: [{ name: '紫府', source: 'learned' }, { name: '万象', source: 'learned' }], factions: [], artifacts: [], techniques: [],
        });
        expect(second.cultivation.powerTiers!.map(e => e.name)).toEqual(['紫府', '万象']);
    });

    it('mapWorldbuildingCategoryToCorpusKind：race→race、magic_system→powerTier、organization→faction、technology→artifact，其余 null', () => {
        expect(mapWorldbuildingCategoryToCorpusKind('race')).toBe('race');
        expect(mapWorldbuildingCategoryToCorpusKind('magic_system')).toBe('powerTier');
        expect(mapWorldbuildingCategoryToCorpusKind('organization')).toBe('faction');
        expect(mapWorldbuildingCategoryToCorpusKind('technology')).toBe('artifact');
        expect(mapWorldbuildingCategoryToCorpusKind('geography')).toBeNull();
        expect(mapWorldbuildingCategoryToCorpusKind('history')).toBeNull();
    });

    it('loadCorpusOverrides / saveCorpusOverrides 往返（内存 IO）', async () => {
        let disk = '';
        const writeText = async (_p: string, content: string): Promise<void> => { disk = content; };
        const readText = async (_p: string): Promise<string | null> => disk || null;
        const data: GenreCorpusOverridesFile = {
            version: 1, updatedAt: 0,
            learned: { cultivation: { powerTiers: [{ name: '紫府', source: 'learned' }] } },
            user: {},
        };
        expect(await saveCorpusOverrides(writeText, 'x.json', data)).toBe(true);
        const back = await loadCorpusOverrides(readText, 'x.json');
        expect(back.learned.cultivation.powerTiers![0].name).toBe('紫府');
    });

    it('loadCorpusOverrides：坏 JSON 返回空覆盖且不抛', async () => {
        const back = await loadCorpusOverrides(async () => '{bad json', 'x.json');
        expect(back.learned).toEqual({});
        expect(back.user).toEqual({});
    });

    it('GenreCorpusRegistry.getCorpus 已并入 learned 覆盖层（registry.setOverrides 后生效）', () => {
        const reg = GenreCorpusRegistry.getInstance();
        const before = reg.getCorpus('cultivation')!;
        expect(before.powerTiers.some(p => p.name === '测试新境界')).toBe(false);
        reg.setOverrides({ cultivation: { powerTiers: [{ name: '测试新境界', source: 'learned' }] } }, {});
        const after = reg.getCorpus('cultivation')!;
        expect(after.powerTiers.some(p => p.name === '测试新境界')).toBe(true);
        // 内置仍保留
        expect(after.powerTiers.some(p => p.name === '紫府')).toBe(true);
    });

    it('源码：调度器 foreshadow 保存后调用 learnGenreCorpusFromWorldbuilding；main.ts 启动加载覆盖层', () => {
        expect(schedulerSrc).toContain('learnGenreCorpusFromWorldbuilding');
        expect(schedulerSrc).toContain('curateGenreCorpusWithLLM');
        expect(schedulerSrc).toContain('kbGenreCorpusOverridesFile');
        expect(mainSrc).toContain('loadCorpusOverrides');
        expect(mainSrc).toContain('GenreCorpusRegistry');
    });

    it('源码：enhancer 有 curateGenreCorpusWithLLM 与 buildGenreCorpusCuratePrompt；prompt 要求判 other 拒专名', () => {
        expect(enhSrc).toContain('curateGenreCorpusWithLLM');
        expect(promptsSrc).toContain('buildGenreCorpusCuratePrompt');
        expect(promptsSrc).toContain('本书专有名词');
    });
});

describe('AR77-358 verify prompt 注入题材语料参照', () => {
    it('buildCharacterVerifyPromptWithEvidence 带 genreReference 时 systemPrompt 含题材语料参照与「不是人名」', () => {
        const { systemPrompt } = buildCharacterVerifyPromptWithEvidence(
            [{ name: '巨龙', snippets: ['巨龙咆哮。'], totalOccurrences: 100 }],
            '题材语料（西幻）：种族/物种：巨龙、精灵、哥布林；境界/等级：魔法学徒',
        );
        expect(systemPrompt).toContain('题材语料参照');
        expect(systemPrompt).toContain('巨龙');
        expect(systemPrompt).toContain('不是人名');
        expect(systemPrompt).toContain('0.05');
    });

    it('不带 genreReference 时 systemPrompt 不含题材语料参照（向后兼容）', () => {
        const { systemPrompt } = buildCharacterVerifyPromptWithEvidence([
            { name: '纪宁', snippets: ['纪宁点头。'], totalOccurrences: 100 },
        ]);
        expect(systemPrompt).not.toContain('题材语料参照');
    });

    it('LLMEnhancer.setGenreReference 写入 options.genreReference', () => {
        const enh = new LLMEnhancer({ callAI: async () => ({ content: '[]' }) } as never);
        enh.setGenreReference('题材语料（西幻）：种族/物种：巨龙');
        expect((enh as unknown as { options: { genreReference?: string } }).options.genreReference).toContain('巨龙');
        enh.setGenreReference(undefined);
        expect((enh as unknown as { options: { genreReference?: string } }).options.genreReference).toBeUndefined();
    });

    it('源码：verifyCharactersWithLLM 三处 prompt 调用都带 this.options.genreReference；缓存键含 genre', () => {
        expect(enhSrc).toContain('buildCharacterVerifyPromptWithEvidence(batch.items, this.options.genreReference)');
        expect(enhSrc).toContain('buildCharacterVerifyPromptWithEvidence(retryBatch, this.options.genreReference)');
        expect(enhSrc).toContain('genre=${this.options.genreReference ?? \'\'}');
    });
});

describe('AR77-359 detectWithLLM 接入调度器（纯统计 generic 时 LLM 兜底）', () => {
    it('源码：调度器在 detect generic 时调用 detectWithLLM（有 LLM 增强 + caller + model 时）', () => {
        expect(schedulerSrc).toContain('AR77 缺陷 359');
        expect(schedulerSrc).toContain('detector.detectWithLLM(');
        expect(schedulerSrc).toContain('isLlmEnhancementEnabled() && llmCaller && llmModel');
    });
});
