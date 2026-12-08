/**
 * ar77-foreshadow-paragraph-index.test.ts — 段落索引必须与全文同源（AR77 缺陷 162）
 *
 * ## 这是我上一轮自己引入的质量回归
 *
 * 缺陷 156 把分块路径改成「块级纯统计（Worker）+ combine 后向量一次」时，
 * 向量增强收到的是 `sampleTextForLLM(text)`（≤1.6 万字抽样）。但 foreshadow
 * 维度内部这样用：
 *
 * ```ts
 * const paragraphs = splitParagraphs(text);          // ← 抽样文本切出的段
 * const idx = f.firstAppearance.paragraphIndex;      // ← 全文坐标系下的段号
 * text: paragraphs[idx] || f.name                     // ← 张冠李戴
 * ```
 *
 * `firstAppearance.paragraphIndex` 是统计阶段在**全文**上算出来的。用抽样文本
 * 重新切分时段数远少于全文，索引全部错位 → 语义向量算在无关段落上 →
 * 伏笔类型修正、回收检测、`position`（进时间线）都会失真。
 *
 * ## 修复
 *
 * `enhanceWithVector(baseResult, text, fullTextParagraphs?)` 增加第三个参数：
 * 调用方传入与索引同源的全文段落。分块路径在 `SchedulerSegmentIntegration`
 * 里传 `splitParagraphs(全文)`。
 *
 * ## 本测试锁什么
 *
 * 1. 传了全文段落时，取到的埋设段落必须来自传入数组（而非抽样文本重新切分）；
 * 2. 不传时退回自行切分（`analyzeWithVector` 的旧行为仍正确，因为那里 text 就是全文）；
 * 3. 段落数不足时安全退出（不产生半成品结果）。
 */
import { describe, expect, it, vi } from 'vitest';
import { ForeshadowDeconstructor } from '@/engine/deconstructors/foreshadow-deconstructor';
import type { VectorEnhancer } from '@/engine/vector-enhancer';

/** 构造一个能记录「被嵌入的文本」的向量增强器替身。 */
function makeRecordingVectorEnhancer(): { enhancer: VectorEnhancer; embedded: string[] } {
    const embedded: string[] = [];
    const enhancer = {
        isAvailable: async () => true,
        embedTexts: async (texts: string[]) => {
            embedded.push(...texts);
            // 维度数随意，只要能算余弦即可
            return texts.map(() => [1, 0, 0]);
        },
        cosineSimilarity: () => 0.5,
    } as unknown as VectorEnhancer;
    return { enhancer, embedded };
}

const PARAGRAPHS = [
    '第一段：少年背剑下山，师父交代了三件事。',
    '第二段：山门外的石碑裂了一道缝。',
    '第三段：镇上的人都在传那座古墓的传闻。',
    '第四段：夜里他梦见一柄断剑。',
    '第五段：第二天清晨，断剑真的出现在枕边。',
    '第六段：他想起师父说过的「剑在人在」。',
    '第七段：集市上有人兜售一张残破的地图。',
    '第八段：地图的边角画着与石碑相同的裂纹。',
    '第九段：他决定往北走。',
    '第十段：北方的天空颜色不太对。',
    '第十一段：路上遇到一个不肯说名字的老人。',
    '第十二段：老人给了他半块玉佩。',
];

describe('AR77 缺陷 162：foreshadow 段落索引与全文同源', () => {
    it('传入全文段落时，嵌入取的是传入数组里的那段（不是抽样文本重切）', async () => {
        const { enhancer, embedded } = makeRecordingVectorEnhancer();
        const deconstructor = new ForeshadowDeconstructor(enhancer);

        const baseResult = {
            foreshadows: [
                {
                    id: 'foreshadow_0',
                    name: '断剑',
                    type: 'item' as const,
                    description: '测试',
                    firstAppearance: { position: 0.25, paragraphIndex: 3, excerpt: '夜里他梦见一柄断剑' },
                    importantAppearances: [],
                    totalAppearances: 3,
                    importance: 0.8,
                },
            ],
            typeDistribution: { item: 1 } as never,
            stats: { totalForeshadows: 1, resolvedCount: 0, unresolvedCount: 1, avgImportance: 0.8 },
            timeline: [],
        };

        // 抽样文本只有 3 段 —— 若内部拿它切分，paragraphIndex=3 会越界
        const sampleText = '抽样段落一。\n\n抽样段落二。\n\n抽样段落三。';

        const fullText = PARAGRAPHS.join('\n\n');
        await deconstructor.enhanceWithVector(baseResult as never, sampleText, fullText);

        // 关键断言：嵌入文本里出现了 PARAGRAPHS[3]（全文坐标系下的第 4 段）
        expect(embedded.some(t => t.includes('夜里他梦见一柄断剑'))).toBe(true);
        // 而不是退化成名字兜底
        expect(embedded.every(t => t !== '断剑')).toBe(true);
    });

    it('不传全文段落时退回自行切分（analyzeWithVector 旧行为，text 即全文）', async () => {
        const { enhancer, embedded } = makeRecordingVectorEnhancer();
        const deconstructor = new ForeshadowDeconstructor(enhancer);

        const fullText = PARAGRAPHS.join('\n\n');
        const baseResult = {
            foreshadows: [
                {
                    id: 'foreshadow_0',
                    name: '断剑',
                    type: 'item' as const,
                    description: '测试',
                    firstAppearance: { position: 0.25, paragraphIndex: 3, excerpt: '夜里他梦见一柄断剑' },
                    importantAppearances: [],
                    totalAppearances: 3,
                    importance: 0.8,
                },
            ],
            typeDistribution: { item: 1 } as never,
            stats: { totalForeshadows: 1, resolvedCount: 0, unresolvedCount: 1, avgImportance: 0.8 },
            timeline: [],
        };

        await deconstructor.enhanceWithVector(baseResult as never, fullText);

        expect(embedded.some(t => t.includes('夜里他梦见一柄断剑'))).toBe(true);
    });

    it('段落数不足 10 时安全退出，不产生半成品', async () => {
        const { enhancer, embedded } = makeRecordingVectorEnhancer();
        const deconstructor = new ForeshadowDeconstructor(enhancer);

        const baseResult = {
            foreshadows: [
                {
                    id: 'foreshadow_0',
                    name: '断剑',
                    type: 'item' as const,
                    description: '测试',
                    firstAppearance: { position: 0.5, paragraphIndex: 1, excerpt: '短文本' },
                    importantAppearances: [],
                    totalAppearances: 2,
                    importance: 0.5,
                },
            ],
            typeDistribution: { item: 1 } as never,
            stats: { totalForeshadows: 1, resolvedCount: 0, unresolvedCount: 1, avgImportance: 0.5 },
            timeline: [],
        };

        const out = await deconstructor.enhanceWithVector(
            baseResult as never,
            '短文本\n\n只有两段。',
            '短文本\n\n只有两段。',
        );

        // 段数 < 10 → 直接返回原结果，不嵌入任何东西
        expect(embedded).toEqual([]);
        expect(out).toBe(baseResult);
    });

    it('向量增强器不可用时原样返回，不抛错', async () => {
        const deconstructor = new ForeshadowDeconstructor(undefined);
        const baseResult = { foreshadows: [], typeDistribution: {}, stats: {}, timeline: [] };
        const out = await deconstructor.enhanceWithVector(
            baseResult as never,
            'x',
            PARAGRAPHS.join('\n\n'),
        );
        expect(out).toBe(baseResult);
    });
});

/**
 * 缺陷 162 的第二个受害者：structure（起承转合 QCCH）。
 *
 * `enhanceQCCHSegments` 按 `chapter.startPosition * text.length` 切章节文本。
 * 传抽样文本（1.6 万字，含「……省略……」标记）会让章节比例切到错误位置，
 * 起承转合判定整块失真。
 */
import { StructureDeconstructor } from '@/engine/deconstructors/structure-deconstructor';

describe('AR77 缺陷 162：structure 章节切分必须基于全文', () => {
    function makeEnhancer() {
        const embedded: string[] = [];
        const enhancer = {
            isAvailable: async () => true,
            embedTexts: async (texts: string[]) => {
                embedded.push(...texts);
                return texts.map(() => [1, 0, 0]);
            },
            cosineSimilarity: () => 0.5,
        } as unknown as VectorEnhancer;
        return { enhancer, embedded };
    }

    it('传 fullText 时，章节文本从全文按比例切出（而非抽样文本）', async () => {
        const { enhancer, embedded } = makeEnhancer();
        const deconstructor = new StructureDeconstructor(enhancer);

        // 全文：4 个等长章节，标记「第一章」…「第四章」便于识别
        const chapters = ['第一章内容甲甲甲', '第二章内容乙乙乙', '第三章内容丙丙丙', '第四章内容丁丁丁'];
        const fullText = chapters.join('\n\n');

        // 抽样文本：只有前两章（模拟 sampleTextForLLM 截断）
        const sampleText = '抽样内容完全不同甲甲甲 \n\n 抽样内容完全不同乙乙乙';

        const baseResult = {
            rhythmUnits: chapters.map((_, i) => ({
                level: 'chapter' as const,
                startPosition: i / chapters.length,
                endPosition: (i + 1) / chapters.length,
            })),
            qcchSegments: [{ name: '起', startPosition: 0, endPosition: 0.25 }],
        };

        await deconstructor.enhanceWithVector(baseResult as never, sampleText, fullText);

        // 传了全文 → 嵌入里应出现「第四章内容丁丁丁」（只有全文才有）
        expect(embedded.some(t => t.includes('第四章内容丁丁丁'))).toBe(true);
        // 不应出现抽样文本的标记
        expect(embedded.every(t => !t.includes('抽样内容完全不同'))).toBe(true);
    });
});
