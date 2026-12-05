/**
 * AR54 缺陷 72：章节摘要解析只认 LF，CRLF/BOM 摘要整章读不到。
 *
 * 数据：`<项目>/04-项目总控/剧情记忆/<章>_摘要.md`（用户可见的 Markdown）。
 * 插件写出时用 LF，但用户用记事本/外部编辑器改过后会变 CRLF（Windows 默认），
 * 旧的记事本还会加 BOM。
 *
 * 旧 `parseChapterDigest` 用 `/^---\n([\s\S]*?)\n---/`：
 *   - CRLF：`---\r\n` 不匹配 `---\n` → 整份摘要返回 null
 *   - BOM：`^---` 不匹配 → 同样 null
 *
 * 影响链：`parseChapterDigest` 返回 null →
 *   - `engine/memory/chapter-digest.ts:303` 的批量读取跳过该章（长程记忆里整章消失）
 *   - `engine/consistency/consistency-audit-wiring.ts:144` 的一致性审计拿不到该章摘要
 *     （在场人物/未回收线索/未兑现承诺全部缺席，审计结论偏松）
 * 且无任何提示 —— 用户只会觉得「模型忘了前面写过什么」。
 *
 * 修复口径与 AR47 一致：边界复用 `shared/frontmatter` 的 FRONTMATTER_BLOCK_PATTERN。
 */
import { describe, expect, it } from 'vitest';
import { formatChapterDigest, parseChapterDigest, type ChapterDigest } from '@/engine/memory/chapter-digest';

const DIGEST: ChapterDigest = {
    chapterKey: '第3章',
    chapterNum: 3,
    title: '试炼',
    involved: ['林昭', '沈砚'],
    events: ['闯入剑冢', '得到残剑'],
    unresolved: ['血玉来历'],
    facts: ['沈砚是内应'],
    promises: ['三日内赴约'],
    endingHook: '门外传来脚步声',
    timeSpan: '一日',
    generatedAt: '2026-12-05T00:00:00.000Z',
};

type DigestLike = ReturnType<typeof parseChapterDigest>;

function expectParsed(digest: DigestLike) {
    expect(digest).not.toBeNull();
    expect(digest!.chapterKey).toBe('第3章');
    expect(digest!.involved).toEqual(['林昭', '沈砚']);
    expect(digest!.events).toEqual(['闯入剑冢', '得到残剑']);
    expect(digest!.unresolved).toEqual(['血玉来历']);
    expect(digest!.endingHook).toBe('门外传来脚步声');
}

const LF = formatChapterDigest(DIGEST);
const CRLF = LF.replace(/\n/g, '\r\n');
const BOM_LF = `\uFEFF${LF}`;
const BOM_CRLF = `\uFEFF${CRLF}`;

describe('AR54 章节摘要解析容忍 BOM/CRLF（缺陷 72）', () => {
    it('LF 摘要正常解析（基准）', () => {
        expectParsed(parseChapterDigest(LF, '第3章'));
    });

    it('CRLF 摘要（外部编辑器另存）仍能解析', () => {
        expectParsed(parseChapterDigest(CRLF, '第3章'));
    });

    it('BOM 开头摘要仍能解析', () => {
        expectParsed(parseChapterDigest(BOM_LF, '第3章'));
    });

    it('BOM + CRLF 组合仍能解析', () => {
        expectParsed(parseChapterDigest(BOM_CRLF, '第3章'));
    });

    it('正文含三横线的 CRLF 摘要不会截断 frontmatter', () => {
        const withDashes = CRLF.replace('# 第3章 剧情摘要', '# 第3章 剧情摘要\n\n---\n\n分节');
        expectParsed(parseChapterDigest(withDashes, '第3章'));
    });

    it('完全没有 frontmatter 时仍返回 null（不误判）', () => {
        const plain = '# 只有正文\r\n\r\n没有 frontmatter';
        expect(parseChapterDigest(plain, '第3章')).toBeNull();
    });
});
