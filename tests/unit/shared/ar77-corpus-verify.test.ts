/**
 * ar77-corpus-verify.test.ts — 语料生成前的 LLM 人名校验（AR77 缺陷 149）
 *
 * ## 真实复现
 *
 * 《莽荒纪》517 万字符全量 8 维拆解（关 LLM 增强）产出的人设文件里
 * **922 个「人物」**，全量污染：
 *
 * | 伪人名 | 出场次数 |
 * |---|---|
 * | 周围 | 1670 |
 * | 高空中 | 305 |
 * | 范围 | 298 |
 * | 万魔之 / 黄毛大 / 金实物 / 龙域界 | 300+ |
 *
 * 它们被直接转成语料单元，且 `周围` 以 weight=1.00 排在触发词首位——
 * 写作时正文一出现「周围」就注入一段莫名其妙的角色内核。
 * 同一角色的 triggers 还混进了 `石矿脉`、`拜见师祖。`、`想走？` 这类碎片。
 *
 * ## 修复位置的选择
 *
 * 拆解器里已有 LLM 复核（缺陷 143），但它只在 `llmEnabled` 时生效；
 * 而全量拆解为避免缺陷 145（LLM 增强禁用 Worker）往往要关掉 LLM。
 * 所以在**语料生成这一下游消费点**再补一道门，无论拆解怎么配，
 * 落库的单元都必须经过校验。
 */
import { describe, expect, it } from 'vitest';
import { parseCharacterVerifyResponse } from '@/shared/corpus-builder';

describe('AR77：人名校验响应解析', () => {
    it('标准 JSON 数组', () => {
        const raw = '[{"name":"纪宁","isCharacter":0.98,"reason":"主角"},{"name":"周围","isCharacter":0.02,"reason":"方位词"}]';
        const out = parseCharacterVerifyResponse(raw);
        expect(out.get('纪宁')).toBe(0.98);
        expect(out.get('周围')).toBe(0.02);
    });

    it('带 Markdown 代码块', () => {
        const raw = '```json\n[{"name":"纪宁","isCharacter":0.95}]\n```';
        expect(parseCharacterVerifyResponse(raw).get('纪宁')).toBe(0.95);
    });

    it('带前后缀说明文字', () => {
        const raw = '好的，这是结果：[{"name":"纪宁","isCharacter":0.9}] 希望对你有帮助';
        expect(parseCharacterVerifyResponse(raw).get('纪宁')).toBe(0.9);
    });

    it('完全无法解析 → 空 Map（调用方按不保留处理）', () => {
        expect(parseCharacterVerifyResponse('抱歉我无法判断').size).toBe(0);
        expect(parseCharacterVerifyResponse('').size).toBe(0);
    });

    it('缺少 isCharacter 的条目被忽略', () => {
        const raw = '[{"name":"纪宁"},{"name":"周围","isCharacter":0.1}]';
        const out = parseCharacterVerifyResponse(raw);
        expect(out.has('纪宁')).toBe(false);
        expect(out.get('周围')).toBe(0.1);
    });
});

describe('AR77：保留阈值判据', () => {
    /** 与调度器 CORPUS_VERIFY_MIN_CONFIDENCE 一致（AR77 缺陷 339：对齐正式名单 0.08） */
    const MIN = 0.08;

    const keep = (verdicts: Record<string, number>, names: string[]): string[] =>
        names.filter(n => (verdicts[n] ?? 0) >= MIN);

    it('伪人名（0.05 档）全部剔除；真角色（0.8 档）保留', () => {
        const verdicts: Record<string, number> = {
            纪宁: 0.98, 余薇: 0.95, 夏皇: 0.92, 苏尤姬: 0.9,
            周围: 0.02, 范围: 0.03, 高空中: 0.05, 万魔之: 0.05,
            黄毛大: 0.05, 金实物: 0.05, 龙域界: 0.05,
            禽火神: 0.3, 万神: 0.05,
        };
        const names = Object.keys(verdicts);
        const kept = keep(verdicts, names);

        expect(kept).toContain('纪宁');
        expect(kept).toContain('余薇');
        expect(kept).toContain('禽火神'); // 0.3 ≥ 0.08：属实，不再被 0.5 阈值误杀
        expect(kept).not.toContain('周围');
        expect(kept).not.toContain('范围');
        expect(kept).not.toContain('高空中');
        expect(kept).not.toContain('万神');
        expect(kept).toHaveLength(5);
    });

    it('LLM 没给结论的候选不保留（宁可少一个真角色也不让垃圾进语料）', () => {
        expect(keep({ 纪宁: 0.9 }, ['纪宁', '未知候选'])).toEqual(['纪宁']);
    });

    it('阈值边界：恰好 0.08 保留', () => {
        expect(keep({ 某角色: 0.08 }, ['某角色'])).toEqual(['某角色']);
    });

    it('低于阈值剔除', () => {
        expect(keep({ 某角色: 0.05 }, ['某角色'])).toEqual([]);
    });
});

describe('AR77：Top N 截断', () => {
    /** 与调度器 CORPUS_VERIFY_TOP_N 一致 */
    const TOP_N = 120;

    it('922 个候选只取出现次数前 120', () => {
        const entries = Array.from({ length: 922 }, (_, i) => ({
            name: `角色${i}`,
            appearanceCount: 922 - i,
        }));
        const ranked = entries
            .slice()
            .sort((a, b) => b.appearanceCount - a.appearanceCount)
            .slice(0, TOP_N);

        expect(ranked).toHaveLength(120);
        expect(ranked[0].name).toBe('角色0');
        expect(ranked[ranked.length - 1].name).toBe('角色119');
    });
});
