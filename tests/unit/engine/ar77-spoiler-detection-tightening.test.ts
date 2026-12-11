/**
 * ar77-spoiler-detection-tightening.test.ts — 剧透检测收紧（AR77 缺陷 206）
 *
 * ## 实测证据（修复前）
 *
 * ```ts
 * { re: /(其实|原来)[^。！？]{0,12}(就是|才是|是|并非)/, ... },
 * { re: /(最终|结局|到最后|多年后|日后)[^。！？]{0,16}(死|胜|败|分开|在一起|统一|灭亡)/, ... },
 * ```
 *
 * | 输入 | 判定 | 问题 |
 * |---|---|---|
 * | 原来他就是那个传说中的剑客 | ⚠ 剧透 | 正常揭示（当章内容）|
 * | 其实这件事并非表面看起来那样 | ⚠ 剧透 | 正常叙述 |
 * | 多年后，他终于死了 | ⚠ 剧透 | 可能是回忆/倒叙 |
 *
 * 这是**提示类**（`riskLevel: medium`，只显示在建议卡片上，不拦截生成），
 * 但「其实…是」在中文里几乎必命中，卡片一直挂警告。
 *
 * ## 修法
 *
 * - 距离从 12/16 缩到 8
 * - 排除「原来如此」
 * - 「多年后/日后」从结局判据里去掉
 *
 * ## 本测试锁什么
 *
 * 1. 「多年后他终于死了」不再误报；
 * 2. 「原来如此」不再误报；
 * 3. 真揭示句式（其实他就是凶手）仍报；
 * 4. 「最终他赢了」不报（无死亡/失败结论词）。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * 从源码里读出剧透正则（保证测试锁的是真代码）。
 */
function extractSpoilerPatterns(): RegExp[] {
    const src = readFileSync('engine/co-writer-engine.ts', 'utf8');
    const block = src.slice(src.indexOf('const spoilerPatterns'), src.indexOf('for (const { re, msg } of spoilerPatterns)'));
    const out: RegExp[] = [];
    const re = /\{ re: (\/.*?\/), msg:/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(block)) !== null) {
        const body = m[1].slice(1, m[1].lastIndexOf('/'));
        out.push(new RegExp(body));
    }
    return out;
}

const PATTERNS = extractSpoilerPatterns();

function isSpoiler(text: string): boolean {
    return PATTERNS.some(re => re.test(text));
}

describe('AR77 缺陷 206：剧透检测收紧', () => {
    it('从源码里读出 3 条剧透正则', () => {
        expect(PATTERNS.length).toBe(3);
    });

    it('「多年后，他终于死了」不再误报', () => {
        expect(isSpoiler('多年后，他终于死了。')).toBe(false);
    });

    it('「原来如此」不再误报', () => {
        expect(isSpoiler('原来如此，我明白了。')).toBe(false);
    });

    it('真揭示句式仍报（其实他就是凶手）', () => {
        expect(isSpoiler('其实他就是凶手。')).toBe(true);
    });

    it('「原来他就是那个剑客」仍报（短距离揭示）', () => {
        expect(isSpoiler('原来他就是那个剑客。')).toBe(true);
    });

    it('「最终他赢了」不报（无死亡/失败结论词）', () => {
        expect(isSpoiler('最终他还是赢了。')).toBe(false);
    });

    it('「最终他还是死了」仍报（有死亡结论）', () => {
        expect(isSpoiler('最终他还是死了。')).toBe(true);
    });

    it('未来预告仍报（你会发现真相）', () => {
        expect(isSpoiler('你会发现真相的。')).toBe(true);
    });
});
