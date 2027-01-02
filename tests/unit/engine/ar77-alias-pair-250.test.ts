/**
 * ar77-alias-pair-250.test.ts — 别名对归并：同一角色不能占两条（AR77 缺陷 250）
 *
 * ## 现象（2026-12-14 最终全本重拆，deepseek-flash + 《莽荒纪》123 个角色）
 *
 * 包含关系碎片 0，声音指纹碎片 0，但出现 9 组**两边都是真角色**的条目：
 *
 * | 短名 | 长名 | 长/短 | 真实关系 |
 * |---|---|---|---|
 * | 黎星 | 黎星宫主 | 0.79 | 同人 |
 * | 金阳 | 金阳神君 | 0.77 | 同人 |
 * | 徐符 | 徐符仙人 | 0.74 | 同人 |
 * | 陆吾 | 陆吾真神 | 0.46 | 同人 |
 * | 侯五城 | 侯五城主 | 0.55 | 同人 |
 * | 龙鲸 | 龙鲸妖王 | 0.22 | **不同指代**（龙鲸是族名） |
 * | 白衣 | 白衣少年 | 0.23 | **不同指代**（泛称） |
 *
 * 两组都通过了「是不是角色」校验（0.68–0.74），于是各占一条。
 *
 * ## 为什么不能用阈值
 *
 * 同人组 0.46–0.79 与不同指代组 0.22–0.23 **有重叠区间**，任何单一常数
 * 都分不开。必须看语义（证据里是不是同一个体）。
 *
 * ## 修复
 *
 * `LLMEnhancer.verifyAliasPairs`：为「只差 1–2 字、互为前缀/后缀」的候选对
 * 构造带原文证据的判定请求，`samePerson && confidence >= 0.6` 时把短名并入长名。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALIAS_MERGE_MIN_CONFIDENCE } from '../../../engine/deconstructors/character-deconstructor';

const ROOT = process.cwd();

describe('AR77-250 别名归并阈值', () => {
    it('阈值必须低于同人组的最低置信度（否则侯五城会被漏掉）', () => {
        // 真实调用实测同人组：0.95 / 0.90 / 0.85 / 0.80 / 0.55
        const SAME_MIN = 0.55;
        expect(ALIAS_MERGE_MIN_CONFIDENCE).toBeLessThanOrEqual(SAME_MIN);
    });

    it('真假分界在 samePerson 布尔值上，不靠置信度数值', () => {
        // 不同指代组实测也给高置信度（0.60–0.85）——若只靠数值判断会误并。
        // 所以实现必须同时检查 samePerson === true。
        expect(ALIAS_MERGE_MIN_CONFIDENCE).toBeGreaterThan(0.3);
        const deconSrc = readFileSync(
            join(ROOT, 'engine/deconstructors/character-deconstructor.ts'),
            'utf8',
        );
        // 2027-01-02：别名合并改为多信号准入（admitVerdict），samePerson===true 守卫仍保留
        expect(deconSrc).toContain('r.samePerson === true');
    });
});

describe('AR77-250 源码已接入别名归并', () => {
    const enhancerSrc = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');
    const deconSrc = readFileSync(
        join(ROOT, 'engine/deconstructors/character-deconstructor.ts'),
        'utf8',
    );
    const segSrc = readFileSync(join(ROOT, 'engine/scheduler-segment-integration.ts'), 'utf8');

    it('LLMEnhancer 有 verifyAliasPairs 方法', () => {
        expect(enhancerSrc).toContain('async verifyAliasPairs(');
        expect(enhancerSrc).toContain('aliasPairCache');
    });

    it('只对「差 1–2 字且互为前后缀」的候选对发起判定（不做 O(n²) 全量比较）', () => {
        expect(enhancerSrc).toContain('longName.startsWith(shortName) || longName.endsWith(shortName)');
        expect(enhancerSrc).toContain('byLen');
    });

    it('判定带原文证据（不是只看名字形态）', () => {
        expect(enhancerSrc).toContain('buildAliasPairPrompt(batch, this.options.genreReference)');
        expect(enhancerSrc).toContain('shortSnippets');
        expect(enhancerSrc).toContain('longSnippets');
    });

    it('单块路径（analyze）已接入', () => {
        expect(deconSrc).toContain('verifyAliasPairs(names, text)');
        expect(deconSrc).toContain('别名归并：');
    });

    it('分段路径（verifyCombinedCharacters）已接入', () => {
        expect(segSrc).toContain('verifyAliasPairs(names, textSample)');
        expect(segSrc).toContain('别名归并：');
    });

    it('归并时把短名的出场/对话次数累加到长名（不丢统计）', () => {
        expect(segSrc).toContain('target.appearanceCount = Number(target.appearanceCount ?? 0)');
        expect(deconSrc).toContain('dst.appearanceCount = (dst.appearanceCount ?? 0)');
    });

    it('短名转为长名的别名（可追溯，不是静默删除）', () => {
        expect(deconSrc).toContain('dst.aliases = Array.from(new Set([...(dst.aliases ?? []), c.name]))');
    });
});
