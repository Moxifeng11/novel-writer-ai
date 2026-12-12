import { describe, it, expect } from 'vitest';
import {
    extractCandidateEvidence,
    type CandidateEvidence,
} from '../../../shared/character-evidence';

/**
 * AR77 缺陷 230：证据式人名校验。
 *
 * ## 问题
 *
 * `verifyCharactersWithLLM` 旧实现给模型的是「候选名单 + text.slice(0, 12000)」。
 * 对 366 万字的《莽荒纪》，这只有 0.33%。真实分布：
 *
 * | 角色 | 全书出现 | 首次位置 |
 * |---|---|---|
 * | 纪宁 | 43,929 | 0% |
 * | 余薇 | 1,316 | **18.4%** |
 * | 苏尤姬 | 1,033 | **79.1%** |
 * | 夏皇 | 1,203 | **25%** |
 *
 * 这些真角色在样本里一次都没出现，模型只能靠名字形态猜。
 *
 * ## 本测试验证
 *
 * 证据抽取必须：从全文均匀采样（不能只取开头）、返回真实句子、标记未出现。
 */

/** 构造一个「角色只出现在后半段」的文本 */
function buildLateAppearanceText(): string {
    const filler = '他走了很久，山风穿过树林。'.repeat(2000); // 约 2 万字
    const late = '余薇轻轻点头，眼中带笑。余薇说她会等他回来。';
    return filler + late;
}

describe('AR77-230 extractCandidateEvidence 基础行为', () => {
    it('抽取包含候选名的真实句子', () => {
        const text = '纪宁点头。旁白。纪宁笑道，我知道。';
        const [ev] = extractCandidateEvidence(text, ['纪宁']);
        expect(ev.name).toBe('纪宁');
        expect(ev.totalOccurrences).toBe(2);
        expect(ev.snippets.length).toBe(2);
        for (const s of ev.snippets) {
            expect(s).toContain('纪宁');
        }
    });

    it('未出现的候选返回空片段并标记 0 次', () => {
        const [ev] = extractCandidateEvidence('纪宁点头。', ['苏尤姬']);
        expect(ev.snippets).toEqual([]);
        expect(ev.totalOccurrences).toBe(0);
    });

    it('空文本/空名字安全返回', () => {
        expect(extractCandidateEvidence('', ['纪宁'])[0].snippets).toEqual([]);
        expect(extractCandidateEvidence('纪宁点头。', [''])[0].snippets).toEqual([]);
    });

    it('去重相同句子', () => {
        // 同一句里出现两次「纪宁」
        const text = '纪宁对纪宁说，别怕。';
        const [ev] = extractCandidateEvidence(text, ['纪宁'], { maxSnippets: 2 });
        expect(ev.totalOccurrences).toBe(2);
        // 去重后只剩一条
        expect(ev.snippets.length).toBe(1);
    });
});

describe('AR77-230 均匀采样（不能只取开头）', () => {
    it('角色只出现在文本末尾时仍能抽到证据', () => {
        const text = buildLateAppearanceText();
        const [ev] = extractCandidateEvidence(text, ['余薇']);
        expect(ev.totalOccurrences).toBe(2);
        // 关键：必须抽到证据，不能因为「只取开头」而返回空
        expect(ev.snippets.length).toBeGreaterThan(0);
        expect(ev.snippets[0]).toContain('余薇');
    });

    it('开头密集出现的词不会占满全部片段', () => {
        // 开头 100 次，中间 1 次，结尾 1 次
        const head = '周围很静。'.repeat(100);
        const mid = '他环顾周围，什么也没有。';
        const tail = '周围的人都散了。';
        const text = head + mid.repeat(3) + tail;
        const [ev] = extractCandidateEvidence(text, ['周围'], { maxSnippets: 3 });
        // 等距采样：应覆盖到尾部，而不是全部来自开头
        const fromTail = ev.snippets.some(s => s.includes('都散了'));
        expect(fromTail).toBe(true);
    });

    it('maxSnippets 限制生效', () => {
        const text = '纪宁走了。'.repeat(50);
        const [ev] = extractCandidateEvidence(text, ['纪宁'], { maxSnippets: 2 });
        expect(ev.snippets.length).toBeLessThanOrEqual(2);
    });

    it('maxSnippetChars 限制单条长度', () => {
        const longSentence = '纪宁' + '走'.repeat(500) + '。';
        const [ev] = extractCandidateEvidence(longSentence, ['纪宁'], { maxSnippetChars: 60 });
        expect(ev.snippets[0].length).toBeLessThanOrEqual(60);
        expect(ev.snippets[0]).toContain('纪宁');
    });
});

describe('AR77-230 一批候选的结果映射', () => {
    it('返回顺序与输入 names 一致', () => {
        const text = '纪宁点头。周围很静。';
        const names = ['纪宁', '周围', '不存在'];
        const out: CandidateEvidence[] = extractCandidateEvidence(text, names);
        expect(out.map(e => e.name)).toEqual(names);
        expect(out[0].snippets.length).toBeGreaterThan(0);
        expect(out[1].snippets.length).toBeGreaterThan(0);
        expect(out[2].snippets.length).toBe(0);
    });

    it('真实角色 vs 伪角色的证据内容不同', () => {
        const text = [
            '纪宁点头。',
            '纪宁笑道，我不是那个意思。',
            '周围一片寂静。',
            '众人环顾周围，什么也没发现。',
            '他出身白学宫。',
            '白学宫的弟子都来了。',
        ].join('');
        const out = extractCandidateEvidence(text, ['纪宁', '周围', '白学宫'], {
            maxSnippets: 2,
            maxSnippetChars: 60,
        });
        // 真角色：句子以名字为主语
        expect(out[0].snippets.some(s => s.startsWith('纪宁'))).toBe(true);
        // 方位词：名字在句中但不作主语
        expect(out[1].snippets.some(s => s.includes('一片寂静'))).toBe(true);
        // 机构名：出现在「出身」「弟子」这类语境
        expect(out[2].snippets.some(s => s.includes('出身') || s.includes('弟子'))).toBe(true);
    });
});
