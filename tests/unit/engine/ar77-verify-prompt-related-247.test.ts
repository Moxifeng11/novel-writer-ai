/**
 * ar77-verify-prompt-related-247.test.ts — 人名校验 prompt 必须带「相近候选」对照（AR77 缺陷 247）
 *
 * ## 真实缺陷证据（2026-12-14，deepseek-flash + 《莽荒纪》）
 *
 * A/B 对照——同样的证据、同样的 prompt，只改同批候选：
 *
 * | 候选 | 单独送审 | 与真名同批送审 |
 * |---|---|---|
 * | 孟俊连 | **0.77**（放行） | **0.05**（剔除） |
 * | 孔秀连 | **0.77** | **0.05** |
 * | 孟忻则 | **0.77** | **0.05** |
 *
 * 模型单独看「孟俊连传音道」只觉得像个名字；看到同批的「孟俊」才识别出这是
 * 「名字 + 副词连」的拼接碎片。
 *
 * ## 批次切分放大问题
 *
 * `VERIFY_BATCH_SIZE = 20` 按出场次数排序切批。121 个真实候选里，
 * 7 组「真名 + 碎片」有 **6 组被切到不同批次**，碎片因此失去了唯一的对照。
 *
 * ## 修复
 *
 * 不依赖批次归属：`extractCandidateEvidence` 把相近候选挂到 `related` 上，
 * prompt 渲染成「相近候选」行，并给出拆解规则。
 */
import { describe, expect, it } from 'vitest';
import { buildCharacterVerifyPromptWithEvidence } from '@/engine/llm-prompts';
import type { CandidateEvidence } from '@/shared/character-evidence';

function ev(
    name: string,
    totalOccurrences: number,
    related?: Array<{ name: string; occurrences: number }>,
): CandidateEvidence {
    return {
        name,
        snippets: [`${name}道。`],
        totalOccurrences,
        related,
    };
}

describe('AR77-247 prompt 渲染相近候选', () => {
    it('有 related 时渲染「相近候选」行，带对方出现次数', () => {
        const { userPrompt } = buildCharacterVerifyPromptWithEvidence([
            ev('孟俊连', 4, [{ name: '孟俊', occurrences: 62 }]),
        ]);
        expect(userPrompt).toContain('相近候选');
        expect(userPrompt).toContain('孟俊（62 次）');
    });

    it('无 related 时不渲染该行（不污染 prompt）', () => {
        const { userPrompt } = buildCharacterVerifyPromptWithEvidence([ev('纪宁', 43929)]);
        expect(userPrompt).not.toContain('相近候选');
    });

    it('多个对照一并渲染', () => {
        const { userPrompt } = buildCharacterVerifyPromptWithEvidence([
            ev('北山百微', 501, [
                { name: '百微', occurrences: 558 },
                { name: '北山', occurrences: 900 },
            ]),
        ]);
        expect(userPrompt).toContain('百微（558 次）');
        expect(userPrompt).toContain('北山（900 次）');
    });

    it('system prompt 说明「名字+副词」碎片判据', () => {
        const { systemPrompt } = buildCharacterVerifyPromptWithEvidence([ev('孟俊连', 4)]);
        // 规则必须存在，否则模型看到对照也不知道怎么用
        expect(systemPrompt).toContain('相近候选');
        expect(systemPrompt).toContain('碎片');
    });

    it('system prompt 仍要求只依据证据、不引入外部知识（247 不能破坏 230 约束）', () => {
        const { systemPrompt } = buildCharacterVerifyPromptWithEvidence([ev('孟俊连', 4)]);
        expect(systemPrompt).toContain('不要引入外部知识');
    });
});
