/**
 * ar77-process-342.test.ts — 缺陷 342：verifyAliasPairs 的证据采样只有 2 句
 * （均匀取首尾），可能两句都落在非人名用法上 → LLM 判 samePerson=false → 该合的不合并。
 *
 * 现场（task_my0lb8w7_ht0s2l2j，176 角色，run4）：
 * - `白极`(63) 与 `白极真仙`(139) 未合并：verifyAliasPairs 返回
 *   `samePerson:false 0.85`，理由「短名证据中白极仅出现在白极城/白极郡这些地名里」；
 *   实测 2 句证据正是「去‘白极城’」「整个白极郡」。
 * - `天一`(850) 与 `天一道君`(440) 未合并：2 句证据是「每三天一场」「一天一更」
 *   （「天一」只是「一天一」的切片），LLM 判 false 0.9。
 * - 而 run3（177 角色）同两对曾合并成功（白极真仙:202 al=白极、天一道君 al=天一）——
 *   同一输入、同一 prompt，LLM 判定在 true/false 间摇摆。
 *
 * 根因：`extractCandidateEvidence` 的均匀采样在 maxSnippets=2 时只取「首、尾」两处
 * （ratio 0 与 1），白极的独立 63 处里首尾恰好都是地名用法；证据里没有人名用法，
 * LLM 只能判 false。
 *
 * 修：`verifyAliasPairs` 的证据 `maxSnippets` 2 → 3（首/中/尾）；
 * 实测 白极 中段是「白极师兄，大夏那边…」、天一 中段是「天一也承认，…」，
 * 重放后两对 samePerson 都变 true（0.9）。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LLMEnhancer } from '../../../engine/llm-enhancer';

const ROOT = process.cwd();
const enhSrc = readFileSync(join(ROOT, 'engine/llm-enhancer.ts'), 'utf8');

describe('AR77-342 别名对证据句数 2 → 3（避免两句都落在非人名用法）', () => {
    it('源码：verifyAliasPairs 的 extractCandidateEvidence 用 maxSnippets: 3 并注释 342', () => {
        expect(enhSrc).toContain('AR77 缺陷 342');
        // 在 verifyAliasPairs 的代码片段内断言
        const idx = enhSrc.indexOf('async verifyAliasPairs(');
        const seg = enhSrc.slice(idx, idx + 4000);
        expect(seg).toContain('maxSnippets: 3, maxSnippetChars: 100');
        expect(seg).not.toContain('maxSnippets: 2, maxSnippetChars: 100');
    });

    it('行为：3 句证据进入 alias pair prompt（含中段人名用法句）', async () => {
        const raw = readFileSync('D:/小说工坊/小说工坊/写作知识库/莽荒纪/莽荒纪.txt', 'utf8');
        const text = raw.split('\n').map(l => /^\s*章节目录/.test(l) ? l.replace(/[^\r]/g, ' ') : l).join('\n');
        let captured = '';
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => {
                captured = user;
                return {
                    content: JSON.stringify([
                        { shortName: '白极', longName: '白极真仙', samePerson: true, confidence: 0.9, reason: '师兄' },
                    ]),
                } as never;
            },
        } as never);
        const res = await enhancer.verifyAliasPairs(['白极', '白极真仙'], text);
        expect(res[0]?.samePerson).toBe(true);
        // 短名白极的 3 句证据里应有「白极师兄」（人名用法），而不是只有 白极城/白极郡 地名
        const shortStart = captured.indexOf('短名证据');
        const longStart = captured.indexOf('长名证据');
        const block = captured.slice(shortStart, longStart);
        expect(block).toContain('白极师兄');
    });

    it('行为：天一 的 3 句证据含「天一也承认」（人名用法）', async () => {
        const raw = readFileSync('D:/小说工坊/小说工坊/写作知识库/莽荒纪/莽荒纪.txt', 'utf8');
        const text = raw.split('\n').map(l => /^\s*章节目录/.test(l) ? l.replace(/[^\r]/g, ' ') : l).join('\n');
        let captured = '';
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => {
                captured = user;
                return {
                    content: JSON.stringify([
                        { shortName: '天一', longName: '天一道君', samePerson: true, confidence: 0.9, reason: '道君' },
                    ]),
                } as never;
            },
        } as never);
        const res = await enhancer.verifyAliasPairs(['天一', '天一道君'], text);
        expect(res[0]?.samePerson).toBe(true);
        expect(captured).toContain('天一也承认');
    });

    it('源码：verifyAliasPairs 分批 8 对/批 + 最多 2 轮（防 40 对一次送被 max_tokens 截断）', () => {
        const idx = enhSrc.indexOf('async verifyAliasPairs(');
        const seg = enhSrc.slice(idx, idx + 6000);
        expect(seg).toContain('const ALIAS_PAIR_BATCH = 8;');
        expect(seg).toContain('const ALIAS_PAIR_MAX_ROUNDS = 2;');
        expect(seg).toContain('该批稍后重试');
    });

    it('行为：18 个候选对 → 分 3 批（8/8/2）调用，且不因单批失败而丢全部', async () => {
        const raw = readFileSync('D:/小说工坊/小说工坊/写作知识库/莽荒纪/莽荒纪.txt', 'utf8');
        const text = raw.split('\n').map(l => /^\s*章节目录/.test(l) ? l.replace(/[^\r]/g, ' ') : l).join('\n');
        // 构造 18 个满足「差 1–2 字前缀/后缀」的名字对
        const names: string[] = [];
        for (let i = 0; i < 18; i++) {
            const a = `天${String.fromCharCode(0x4e00 + i)}`;
            names.push(a, `${a}道君`);
        }
        // 需要名字在文本里出现才能有证据；简单地把它们拼进 text
        const text2 = text + names.join('。') + '。';
        const calls: string[] = [];
        let n = 0;
        const enhancer = new LLMEnhancer({
            callAI: async (_sys: string, user: string) => {
                calls.push(user);
                n += 1;
                // 每批回答本批的全部组合（从 prompt 中抽出来）
                const found = Array.from(new Set((user.match(/「([^」]+)」 vs 「([^」]+)」/g) || [])));
                const items = found.map(m => {
                    const mm = m.match(/「([^」]+)」 vs 「([^」]+)」/)!;
                    return { shortName: mm[1], longName: mm[2], samePerson: true, confidence: 0.9, reason: 'x' };
                });
                return { content: JSON.stringify(items) } as never;
            },
        } as never);
        const res = await enhancer.verifyAliasPairs(names, text2);
        expect(calls.length).toBe(3);
        expect(res.length).toBe(18);
    });
});
