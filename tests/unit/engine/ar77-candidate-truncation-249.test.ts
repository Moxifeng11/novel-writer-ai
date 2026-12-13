/**
 * ar77-candidate-truncation-249.test.ts — 候选表不能被数量上限截断（AR77 缺陷 249）
 *
 * ## 现象（2026-12-14 全本重拆，deepseek-flash + 《莽荒纪》81 个角色）
 *
 * 报告里有 `### 高冠侍`（6 次），没有 `### 高冠侍者`（6 次）。
 *
 * 原文：
 * - 「这**高冠侍者**面白无须，气息yīn冷」
 * - 「**高冠侍者**一拂袖」
 * - 「**高冠侍者**目光扫过这九十六人」
 *
 * ## 根因
 *
 * `extractNameCandidates` 末尾 `.slice(0, 50)` 硬截断。真实候选中
 * `高冠侍者` 排在 50 名之外 → 被丢弃；`高冠侍` 来自姓氏正则
 * `高[\u4e00-\u9fa5]{1,2}` 的贪婪匹配（`高` + 「冠侍」），侥幸进榜。
 *
 * 归并判据（缺陷 244/245）本来能把 `高冠侍` 并进 `高冠侍者`：
 * 6 >= 6 × 0.8 且 6 >= 3。但**真名不在候选表里**，归并无从发生——
 * 于是报告留下的偏偏是被截断的碎片。
 *
 * ## 为什么这是「名单」形态
 *
 * 数量上限就是隐式名单：它假定「第 51 名以后都不重要」。
 * 用户已明确规矩——不用名单/常数拍板，交给 LLM 判断。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();

describe('AR77-249 候选表不被数量上限截断', () => {
    const src = readFileSync(
        join(ROOT, 'engine/deconstructors/character-deconstructor.ts'),
        'utf8',
    );

    /**
     * 截取 extractNameCandidates 方法体。
     *
     * 注意：`appendMinedNameCandidates` 定义在它**之前**，不能拿它当结束锚点。
     * 这里用方法自身的下一个 `private ` / `static ` 定义作结束。
     */
    function extractNameCandidatesBody(): string {
        const start = src.indexOf('private extractNameCandidates(');
        expect(start).toBeGreaterThan(0);
        const rest = src.slice(start + 1);
        const nextDef = rest.search(/\n {4}(?:private |static |public )/);
        expect(nextDef).toBeGreaterThan(0);
        return rest.slice(0, nextDef);
    }

    it('extractNameCandidates 不再 slice(0, 50)', () => {
        // 方法体内可能仍有「原本是 .slice(0, 50)」这类解释性注释，
        // 只检查**非注释行**里没有实际截断调用。
        const codeLines = extractNameCandidatesBody()
            .split('\n')
            .map(line => line.trim())
            .filter(line => line.length > 0 && !line.startsWith('//') && !line.startsWith('*'));
        expect(codeLines.some(line => line.includes('.slice(0, 50)'))).toBe(false);
    });

    it('统计门槛（count >= 5）仍在，不放开低质量候选', () => {
        expect(extractNameCandidatesBody()).toContain('count >= 5');
    });

    it('噪声词过滤仍在（无上限但仍有质量门槛）', () => {
        expect(extractNameCandidatesBody()).toContain(
            'SemanticAnalyzer.filterNoiseWords(sortedCandidates)',
        );
    });

    it('回归防护：源码记录缺陷 249 与真实案例', () => {
        expect(src).toContain('AR77 缺陷 249');
        expect(src).toContain('高冠侍者');
    });

    it('用共现统计召回 4 字长名（不靠姓氏表放宽，不靠固定长度）', () => {
        // `高冠侍` 在原文中 6 次后继全是「者」→ 应产出 `高冠侍者`
        const body = extractNameCandidatesBody();
        expect(body).toContain('collectTrailingExtensionCandidates');
        // 实现里必须有「后继字符唯一 + 占比 ≥ 0.8」的判据
        expect(src).toContain('followers.size !== 1');
        expect(src).toContain('count / total < 0.8');
    });

    it('说话动词不算长名扩展（避免把 238 的碎片又造回来）', () => {
        expect(src).toContain('DIALOGUE_VERBS.some(v => v.startsWith(follower))');
    });
});
