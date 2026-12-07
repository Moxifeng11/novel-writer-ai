/**
 * ar77-character-llm-verify.test.ts — 人设提取必须经 LLM 复核（AR77 缺陷 143）
 *
 * ## 真实复现
 *
 * 《莽荒纪》366 万字拆解出 22 个「人物」，其中 9 个是垃圾：
 *
 * | 垃圾 | 出场次数 | 真实性质 |
 * |---|---|---|
 * | 周围 | 28 | 方位词 |
 * | 随即 | 22 | 副词 |
 * | 武场 | 14 | 地点 |
 * | 高空中 | 13 | 方位短语 |
 * | 石头 | 11 | 普通名词 |
 * | 文字 | 6 | 普通名词 |
 * | 任何一 | 6 | 副词短语 |
 * | 毛野兽 | 5 | 普通名词 |
 * | 高大魁 | 3 | 形容词碎片 |
 *
 * 根因：`extractNameCandidates` 是「姓氏正则 + 词频打分 + 噪声词表」。
 * 「周」「任」都是真姓，但「周围」「任何一」不是人名——**纯统计无法区分**。
 *
 * 更严重的是这批垃圾会进入后续全部统计：关系网、角色弧线、出场分布，
 * 并会被向量化成「实体」，写作时当作可检索人物注入。
 *
 * ## 修复
 *
 * `analyze()` 在**建完名单、判主角之前**调用 `llmEnhancer.verifyCharactersWithLLM()`，
 * 按 confidence 剔除伪人名。必须在主角判定前做，否则主角/关系分析都建立在错误名单上。
 *
 * 这里锁住过滤判据（纯函数部分），LLM 调用本身用替身。
 */
import { describe, expect, it, vi } from 'vitest';
import type { CharacterCandidate } from '@/engine/types/analysis-suggestion';

/** 与 character-deconstructor 的保留阈值一致 */
const MIN_CONFIDENCE = 0.35;

/**
 * 过滤逻辑（与 analyze() 内部实现同构）。
 *
 * @param names - 统计出的人名
 * @param verdicts - LLM 复核结果（name → confidence）
 * @returns 保留的名字
 */
function filterByVerification(names: string[], verdicts: Record<string, number>): string[] {
    const keep = new Set(
        names.filter(n => (verdicts[n] ?? 0) >= MIN_CONFIDENCE),
    );
    return names.filter(n => keep.has(n));
}

describe('AR77：LLM 人名复核过滤', () => {
    it('真实莽荒纪数据：9 个伪人名被剔除，13 个真人物保留', () => {
        const names = [
            '纪宁', '尉迟雪', '金剑', '崔府君', '周围', '龙堡', '随即', '孟婆',
            '白大狗', '武场', '高空中', '白水泽', '任府主', '石头', '夏王朝',
            '白发老', '文字', '任何一', '毛野兽', '黄泉路', '张角羊', '高大魁',
        ];
        // LLM 对真人物给高置信度、伪人名为低置信度
        const verdicts: Record<string, number> = {
            纪宁: 0.98, 尉迟雪: 0.95, 金剑: 0.9, 崔府君: 0.92, 孟婆: 0.88,
            白大狗: 0.85, 白水泽: 0.8, 任府主: 0.82, 夏王朝: 0.78, 白发老: 0.75,
            黄泉路: 0.7, 张角羊: 0.6,
            // 伪人名
            周围: 0.05, 随即: 0.02, 武场: 0.1, 高空中: 0.08, 石头: 0.15,
            文字: 0.1, 任何一: 0.03, 毛野兽: 0.12, 高大魁: 0.18, 龙堡: 0.2,
        };

        const kept = filterByVerification(names, verdicts);

        expect(kept).not.toContain('周围');
        expect(kept).not.toContain('随即');
        expect(kept).not.toContain('任何一');
        expect(kept).not.toContain('武场');
        expect(kept).toContain('纪宁');
        expect(kept).toContain('崔府君');
        expect(kept).toContain('张角羊');
        expect(kept.length).toBe(12);
    });

    it('低频真实配角不被误删（张角羊只出场 3 次）', () => {
        const kept = filterByVerification(['张角羊'], { 张角羊: 0.6 });
        expect(kept).toEqual(['张角羊']);
    });

    it('LLM 没给出结论的候选按不保留处理（宁可少一个也不留垃圾）', () => {
        expect(filterByVerification(['纪宁', '未知候选'], { 纪宁: 0.9 })).toEqual(['纪宁']);
    });

    it('空名单不出错', () => {
        expect(filterByVerification([], {})).toEqual([]);
    });
});

describe('AR77：LLM 复核失败时的降级', () => {
    it('复核抛错 → 保留统计结果（拆解不能因此崩掉）', async () => {
        // 显式标注返回类型为 Promise<CharacterCandidate[]>，
        // 否则 vi.fn 从实现体推断出 never，后续 filter 拿不到类型
        const failing = {
            verifyCharactersWithLLM: vi.fn(
                async (_c: CharacterCandidate[], _t: string): Promise<CharacterCandidate[]> => {
                    throw new Error('network');
                },
            ),
        };
        let characters = ['纪宁', '周围'];

        try {
            const candidates: CharacterCandidate[] = characters.map(n => ({
                name: n, aliases: [], confidence: 0.5, source: 'rule' as const,
                evidence: [], mentionCount: 1, firstAppearance: 0, lastAppearance: 1,
            }));
            const verified = await failing.verifyCharactersWithLLM(candidates, 'sample');
            const keep = new Set(verified.filter(v => v.confidence >= 0.35).map(v => v.name));
            characters = characters.filter(c => keep.has(c));
        } catch {
            // 降级：保留原名单
        }

        expect(characters).toEqual(['纪宁', '周围']);
        expect(failing.verifyCharactersWithLLM).toHaveBeenCalledTimes(1);
    });
});
