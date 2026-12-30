/**
 * ar77-genre-corpus-353-355.test.ts — 题材语料库 + 题材识别接入 + worldbuilding 语料召回
 *
 * 缺陷 353：题材语料库（西幻 种族树：巨龙→五色龙/金属龙/宝石龙/元素龙/魔龙；
 *           修仙 境界阶梯：炼气→筑基→…、紫府→万象→元神→返虚→天仙→真仙→道祖→世界神；
 *           诡秘 序列/魔药/非凡者…）。
 * 缺陷 354：题材识别接入拆解流程 + 抽样改全文均匀 5 段（旧实现只取前 5000 字）。
 * 缺陷 355：worldbuilding 召回接题材语料 + classify prompt 注入语料参照。
 */
import { describe, expect, it, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GenreCorpusRegistry, buildGenreCorpusReference } from '../../../engine/genre/genre-corpus/genre-corpus-registry';
import { GenreDetector } from '../../../engine/genre/genre-detector';
import { GenreConfigRegistry } from '../../../engine/genre/genre-config-registry';
import { ForeshadowDeconstructor } from '../../../engine/deconstructors/foreshadow-deconstructor';
import { buildWorldbuildingClassifyPrompt } from '../../../engine/llm-prompts';

const ROOT = process.cwd();
const schedulerSrc = readFileSync(join(ROOT, 'engine/deconstruction-scheduler.ts'), 'utf8');
const wmSrc = readFileSync(join(ROOT, 'engine/deconstruction-worker-manager.ts'), 'utf8');
const workerSrc = readFileSync(join(ROOT, 'engine/deconstructors/deconstruction-worker.ts'), 'utf8');
const charSrc = readFileSync(join(ROOT, 'engine/deconstructors/character-deconstructor.ts'), 'utf8');
const foreSrc = readFileSync(join(ROOT, 'engine/deconstructors/foreshadow-deconstructor.ts'), 'utf8');
const promptsSrc = readFileSync(join(ROOT, 'engine/llm-prompts.ts'), 'utf8');
const enhSrc = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');

describe('AR77-353 题材语料库（GenreCorpusRegistry）', () => {
    beforeEach(() => {
        GenreCorpusRegistry.resetInstance();
    });

    it('内置 3 个题材语料：cultivation / fantasy / mystery_occult', () => {
        const r = GenreCorpusRegistry.getInstance();
        expect(r.listGenreIds()).toEqual(expect.arrayContaining(['cultivation', 'fantasy', 'mystery_occult', 'wuxia']));
    });

    it('西幻语料含 巨龙树（五色龙/金属龙/宝石龙/元素龙/魔龙）与 泰坦/精灵/地精/哥布林/食人魔', () => {
        const r = GenreCorpusRegistry.getInstance();
        const names = r.listTerms('fantasy').map(t => t.name);
        for (const n of ['巨龙', '五色龙', '金属龙', '宝石龙', '元素龙', '魔龙', '泰坦', '精灵', '地精', '哥布林', '食人魔']) {
            expect(names, `西幻语料应含 ${n}`).toContain(n);
        }
        // 五色龙的 parent 是 巨龙
        const five = r.listTerms('fantasy').find(t => t.name === '五色龙');
        expect(five?.parent).toBe('巨龙');
        expect(five?.kind).toBe('race');
    });

    it('修仙语料含境界阶梯（紫府/万象/元神/返虚/天仙/真仙/道祖/世界神）与派系（斗气/武道）', () => {
        const r = GenreCorpusRegistry.getInstance();
        const terms = r.listTerms('cultivation');
        const names = terms.map(t => t.name);
        for (const n of ['炼气期', '筑基期', '金丹期', '元婴期', '紫府', '万象', '元神', '返虚', '天仙', '真仙', '道祖', '世界神', '永恒帝君']) {
            expect(names, `修仙语料应含 ${n}`).toContain(n);
        }
        const zifu = terms.find(t => t.name === '紫府');
        expect(zifu?.kind).toBe('powerTier');
        expect(typeof zifu?.order).toBe('number');
    });

    it('诡秘语料含 序列/魔药/非凡者/半神/天使/封印物/占卜', () => {
        const r = GenreCorpusRegistry.getInstance();
        const names = r.listTerms('mystery_occult').map(t => t.name);
        for (const n of ['序列 9', '魔药', '非凡者', '半神', '天使', '真神', '封印物', '占卜']) {
            expect(names).toContain(n);
        }
    });

    it('题材 id 别名归一：xuanhuan_xianxia → cultivation、qihuan_xifang → fantasy', () => {
        const r = GenreCorpusRegistry.getInstance();
        expect(r.getCorpus('xuanhuan_xianxia')?.genreId).toBe('cultivation');
        expect(r.getCorpus('qihuan_xifang')?.genreId).toBe('fantasy');
        expect(r.listTerms('xuanhuan_xianxia').length).toBeGreaterThan(0);
    });

    it('buildGenreCorpusReference 输出可注入 prompt 的参照文本（含种族/境界两类）', () => {
        const ref = buildGenreCorpusReference('fantasy');
        expect(ref).toContain('题材语料');
        expect(ref).toContain('种族/物种');
        expect(ref).toContain('巨龙');
        const cult = buildGenreCorpusReference('cultivation');
        expect(cult).toContain('境界/等级');
        expect(cult).toContain('紫府');
    });
});

describe('AR77-354 题材识别接入（抽样均匀 + 语料信号 + 任务题材注入）', () => {
    beforeEach(() => {
        GenreConfigRegistry.resetInstance();
        GenreCorpusRegistry.resetInstance();
    });

    it('行为：只靠语料信号（紫府/万象/元神/返虚）也能识别为 cultivation', () => {
        const text = '他突破紫府，又入万象，再成元神，终至返虚。'.repeat(20);
        const r = new GenreDetector().detect(text);
        expect(r.genreId).toBe('cultivation');
    });

    it('行为：只靠语料信号（哥布林/食人魔/五色龙/金属龙/泰坦）识别为 fantasy', () => {
        const text = '哥布林、食人魔、五色龙、金属龙、泰坦激战。'.repeat(20);
        const r = new GenreDetector().detect(text);
        expect(r.genreId).toBe('fantasy');
    });

    it('行为：诡秘语料信号（序列/魔药/非凡者/占卜）识别为 mystery_occult', () => {
        const text = '非凡者服下魔药，序列晋升，占卜结果指向非凡者。'.repeat(20);
        const r = new GenreDetector().detect(text);
        expect(r.genreId).toBe('mystery_occult');
    });

    it('源码：调度器 runTask 识别题材并写入 task.genreId；applyGenreToDeconstructors 下发', () => {
        expect(schedulerSrc).toContain('AR77 缺陷 354');
        expect(schedulerSrc).toContain('task.genreId');
        expect(schedulerSrc).toContain('const detector = new GenreDetector();');
        expect(schedulerSrc).toContain('detector.detect(task.preprocessedText.cleaned)');
        expect(schedulerSrc).toContain('applyGenreToDeconstructors(');
        expect(schedulerSrc).toContain('setCurrentGenreId');
    });

    it('源码：worker 管理器与 worker 载荷下发 genreId；character/foreshadow 有 setGenreId', () => {
        expect(wmSrc).toContain('setCurrentGenreId');
        expect(wmSrc).toContain('payload.genreId = this.currentGenreId');
        expect(workerSrc).toContain('input.genreId');
        expect(workerSrc).toContain('applyGenreIfChanged');
        expect(charSrc).toContain('setGenreId(genreId: string)');
        expect(foreSrc).toContain('setGenreId(genreId: string)');
    });
});

describe('AR77-355 worldbuilding 召回接语料 + prompt 参照', () => {
    it('无 LLM：setGenreId(cultivation) 召回 紫府/万象/元神/返虚 等境界词；其它题材不召回', async () => {
        const sample = '他踏入紫府，又入万象，终成元神，再登返虚。'.repeat(20);
        const dc = new ForeshadowDeconstructor();
        dc.setGenreId('cultivation');
        const r = await dc.extractWorldbuilding(sample);
        const names = r.entries.map(e => e.name);
        expect(names).toContain('紫府');
        expect(names).toContain('万象');
        expect(names).toContain('元神');
        expect(names).toContain('返虚');

        // 同一文本用西幻语料跑：紫府不在西幻语料里 → 不召回
        const dc2 = new ForeshadowDeconstructor();
        dc2.setGenreId('fantasy');
        const r2 = await dc2.extractWorldbuilding(sample);
        expect(r2.entries.map(e => e.name)).not.toContain('紫府');
    });

    it('无 LLM：setGenreId(fantasy) 召回 巨龙/精灵/哥布林/地精 等种族（旧关键词表没有）', async () => {
        const sample = '巨龙与精灵结盟，哥布林和地精在旁窥伺，食人魔咆哮。'.repeat(20);
        const dc = new ForeshadowDeconstructor();
        dc.setGenreId('fantasy');
        const r = await dc.extractWorldbuilding(sample);
        const names = r.entries.map(e => e.name);
        expect(names).toContain('巨龙');
        expect(names).toContain('精灵');
        expect(names).toContain('哥布林');
        expect(names).toContain('地精');
    });

    it('prompt：buildWorldbuildingClassifyPrompt 注入题材语料参照（含 题材语料参照/巨龙/紫府）', () => {
        const { systemPrompt } = buildWorldbuildingClassifyPrompt(
            [{ name: '巨龙', contexts: ['巨龙咆哮'] }],
            buildGenreCorpusReference('fantasy'),
        );
        expect(systemPrompt).toContain('题材语料参照');
        expect(systemPrompt).toContain('巨龙');
        expect(systemPrompt).toContain('判为对应类别');
    });

    it('源码：foreshadow 用 buildGenreCorpusReference 调 classifyWorldbuildingWithLLM；enhancer 透传', () => {
        expect(foreSrc).toContain('buildGenreCorpusReference(this.genreId)');
        expect(foreSrc).toContain('collectCorpusCandidates');
        expect(enhSrc).toContain('genreReference?: string');
        expect(enhSrc).toContain('buildWorldbuildingClassifyPrompt(batch, genreReference)');
        expect(promptsSrc).toContain('genreReference?: string');
    });
});
