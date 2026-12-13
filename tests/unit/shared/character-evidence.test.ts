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

/**
 * AR77 缺陷 247：批次切分把「真名」和它的拼接碎片拆开，碎片逃过 LLM 校验。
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
 * 121 个真实候选按出场次数切 20 一批，7 组「真名+碎片」里 6 组被切开。
 *
 * ## 修复
 *
 * 不依赖批次归属：抽取证据时把「只差 1–2 字、互为前缀/后缀」的其它候选
 * 直接挂到每个候选的 `related` 上，prompt 渲染成对照行。
 */
describe('AR77-247 相近候选对照', () => {
    it('「孟俊连」能拿到「孟俊」作为对照（差 1 字、前缀关系）', () => {
        const text = '孟俊连传音道。孟俊点头。';
        const out = extractCandidateEvidence(text, ['孟俊连', '孟俊']);
        const frag = out.find(e => e.name === '孟俊连');
        expect(frag?.related?.some(r => r.name === '孟俊')).toBe(true);
    });

    it('「北山百微」与「百微」互为后缀对照（差 2 字）', () => {
        const text = '北山百微公子也来了。百微点头。';
        const out = extractCandidateEvidence(text, ['北山百微', '百微']);
        const long = out.find(e => e.name === '北山百微');
        expect(long?.related?.some(r => r.name === '百微')).toBe(true);
        const short = out.find(e => e.name === '百微');
        expect(short?.related?.some(r => r.name === '北山百微')).toBe(true);
    });

    it('无包含关系的候选不挂对照（纪宁 vs 苏尤姬）', () => {
        const text = '纪宁点头。苏尤姬笑道。';
        const out = extractCandidateEvidence(text, ['纪宁', '苏尤姬']);
        expect(out[0].related).toBeUndefined();
        expect(out[1].related).toBeUndefined();
    });

    it('差 3 字以上不挂对照（避免放宽过度）', () => {
        const text = '北山百微公子来了。微点头。';
        const out = extractCandidateEvidence(text, ['北山百微', '微']);
        expect(out[0].related).toBeUndefined();
    });

    it('对照带上对方的全书出现次数（供模型判断谁更完整）', () => {
        // 注意：「孟俊连」内部也含「孟俊」子串，所以孟俊的出现次数 = 10 + 1。
        // 这与生产统计口径一致（occurrencesOf 数子串命中），不做特殊处理。
        const text = '孟俊点头。'.repeat(10) + '孟俊连传音道。';
        const out = extractCandidateEvidence(text, ['孟俊连', '孟俊']);
        const frag = out.find(e => e.name === '孟俊连');
        const rel = frag?.related?.find(r => r.name === '孟俊');
        expect(rel?.occurrences).toBe(11);
    });

    it('同一批里多组碎片各自都能拿到对照（不依赖批次归属）', () => {
        const text = [
            '孟俊连传音道。孟俊点头。',
            '孔秀连道。孔秀点头。',
            '孟忻则是脆声道。孟忻点头。',
        ].join('');
        const out = extractCandidateEvidence(text, [
            '孟俊连', '孟俊', '孔秀连', '孔秀', '孟忻则', '孟忻',
        ]);
        const byName = new Map(out.map(e => [e.name, e]));
        expect(byName.get('孟俊连')?.related?.some(r => r.name === '孟俊')).toBe(true);
        expect(byName.get('孔秀连')?.related?.some(r => r.name === '孔秀')).toBe(true);
        expect(byName.get('孟忻则')?.related?.some(r => r.name === '孟忻')).toBe(true);
    });
});
