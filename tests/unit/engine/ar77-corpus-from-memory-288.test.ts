/**
 * ar77-corpus-from-memory-288.test.ts — 语料提取不得再吃被废弃的旧报告格式（AR77 缺陷 288）
 *
 * ## 问题（2026-12-21 实测）
 *
 * 缺陷 237 把报告 frontmatter 标量化后，`人设提取.md` 里已没有
 * `{ "characters": [...] }` 的 JSON（正文是 Markdown 表格）。
 * `parseCharacterEntries(raw)` 对当前报告返回 **0 条** → `extractCorpusUnits`
 * 静默 `return 0` → `data/corpus-units.json` 里 2026-12-12 的 86 条旧语料
 * （51 条「主角」、触发器含「余薇师 / 纪宁连 / 余薇魂」碎片）永远不更新。
 *
 * 同时语料复核还在用旧 `buildCharacterVerifyPrompt`（只看前 12,000 字 + Top-120 截断），
 * 没有跟上证据式校验。
 *
 * ## 修复
 *
 * 1. `extractCorpusUnits(task, characterResult?)` 优先使用本轮拆解内存里的角色结果；
 * 2. 去掉 Top-120 截断；
 * 3. 语料复核改用 `buildCharacterVerifyPromptWithEvidence` + `extractCandidateEvidence(全文)`。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCharacterEntries } from '@/shared/corpus-builder';
import { pluginCorpusUnitsFile } from '@/shared/paths';
import { DeconstructionScheduler } from '../../../engine/deconstruction-scheduler';

const ROOT = process.cwd();
const schedSrc = readFileSync(join(ROOT, 'engine/deconstruction-scheduler.ts'), 'utf8');

function createMemoryApp() {
    const files = new Map<string, string>();
    const adapter = {
        exists: async (p: string) => files.has(p),
        read: async (p: string) => {
            const v = files.get(p);
            if (v === undefined) throw new Error('not found');
            return v;
        },
        write: async (p: string, d: string) => {
            files.set(p, d);
        },
        mkdir: async () => undefined,
    };
    return { app: { vault: { adapter } } as any, files };
}

function settingsObj(llmEnabled: boolean) {
    return () => ({
        deconstructionEngine: {
            defaultQualityLevel: 'fast' as const,
            enableAutoUpgrade: true,
            enabledDimensions: ['character'] as any[],
            includeCommercial: false,
            includeReadability: false,
            includeZhuque: false,
            zhuqueMaxChars: 20000,
            vectorEnabled: false,
            vectorModel: 'bge-m3',
            vectorCacheSize: 5000,
            vectorBatchSize: 32,
            llmEnabled,
            llmModel: 'deepseek-flash',
            maxConcurrency: 1,
            textSampleLimit: 10,
            dimensionConcurrency: 3,
        },
    });
}

describe('AR77-288 语料提取来源与校验', () => {
    it('源码记录缺陷 288 并支持内存结果参数', () => {
        expect(schedSrc).toContain('AR77 缺陷 288');
        expect(schedSrc).toContain('private async extractCorpusUnits(task: BreakdownTask, characterResult?: CharacterAnalysisResult)');
        expect(schedSrc).toContain('await this.extractCorpusUnits(\n                        task,\n                        dimensionResults.get(\'character\') as CharacterAnalysisResult | undefined,');
    });

    it('不再有 Top-120 截断，也不再调用旧 buildCharacterVerifyPrompt', () => {
        expect(schedSrc).not.toContain('CORPUS_VERIFY_TOP_N');
        expect(schedSrc).not.toContain('buildCharacterVerifyPrompt(batch, sample)');
        // 2027-01-01：verify 语料复核补传 genreReference（第二参），断言放宽为含调用
        expect(schedSrc).toContain('buildCharacterVerifyPromptWithEvidence(\n                    batch,');
        expect(schedSrc).toContain('extractCandidateEvidence(fullText, names');
    });

    it('标量化后的报告格式 parseCharacterEntries 返回 0（旧路径失效证据）', () => {
        const scalarReport = [
            '---',
            '{"charactersCount": 2, "stats_totalCharacters": 2}',
            '---',
            '',
            '# 某书 - 人设提取报告',
            '',
            '| 姓名 | 定位 | 分级 |',
            '|------|------|------|',
            '| 纪宁 | 主角 | 主角 |',
        ].join('\n');
        expect(parseCharacterEntries(scalarReport)).toEqual([]);
    });

    it('extractCorpusUnits 用内存结果生成语料并整体替换同书旧单元', async () => {
        const { app, files } = createMemoryApp();
        const scheduler = new DeconstructionScheduler(
            app as any,
            { getBook: async () => ({ id: 'b1', name: '测试书' }), setBreakdownStatus: async () => {} } as any,
            undefined,
            undefined,
            undefined,
            settingsObj(false),
        );
        try {
            // 旧语料：同书 1 条旧单元 + 他书 1 条（应保留他书）
            const oldFile = {
                version: 1,
                updatedAt: 1,
                units: [
                    { id: 'old1', kind: 'character', name: '旧角色', triggers: ['旧角色'], kernel: '主角。性格：旧。', source: '知识库:测试书', weight: 1 },
                    { id: 'old2', kind: 'character', name: '他书角色', triggers: ['他书角色'], kernel: '主角。性格：他。', source: '知识库:其他书', weight: 1 },
                ],
            };
            files.set(pluginCorpusUnitsFile(), JSON.stringify(oldFile));

            const characterResult = {
                characters: [
                    { name: '纪宁', aliases: ['白衣纪宁'], role: 'protagonist', appearanceCount: 100, mentionCount: 100, personality: ['理性'], abilities: ['剑法'], firstAppearance: 0, lastAppearance: 1 },
                    { name: '余薇', aliases: [], role: 'supporting', appearanceCount: 20, mentionCount: 20, personality: ['温和'], abilities: [], firstAppearance: 0.1, lastAppearance: 0.9 },
                ],
            } as any;
            const task = { bookName: '测试书', dimensions: ['character'], sourceText: '纪宁和余薇。' } as any;
            const written = await (scheduler as any).extractCorpusUnits(task, characterResult) as number;
            expect(written).toBeGreaterThan(0);

            // 重新读盘：旧同书单元被替换，他书保留，新角色在
            const savedRaw = files.get(pluginCorpusUnitsFile()) ?? '';
            const saved = JSON.parse(savedRaw);
            const names = saved.units.map((u: any) => u.name);
            expect(names).toEqual(expect.arrayContaining(['纪宁', '余薇', '他书角色']));
            expect(names).not.toContain('旧角色');
        } finally {
            scheduler.destroy();
        }
    });
});
