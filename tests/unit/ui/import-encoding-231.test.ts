import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { countCjkAndWords } from '../../../shared/word-count';
import { decodeNovelText } from '../../../shared/text-encoding';

/**
 * AR77 缺陷 231：单本导入破坏源文件编码，连锁引发主线程冻结。
 *
 * ## 完整根因链（2026-12-12 真实事故）
 *
 * 1. `knowledge-base-modals.ts:178` 用 `vault.read(file)` 读源文件
 *    —— 该 API 按 **UTF-8** 解码，而《莽荒纪》是 **GB18030**。
 * 2. 解码失败产生大量 U+FFFD + ASCII，实测：
 *    - 原始：9,428,103 字节 GB18030 → 366 万汉字
 *    - 导入后：20,246,858 字节乱码 / 7,790,420 字符 / **仅 29,091 个 CJK 汉字**
 * 3. 乱码被 `fs.write` 原样写回书目录源文件 → **源文件永久破坏**。
 * 4. 拆解时 `countCjkAndWords` 只数到 29,091 字 < `maxDirectWords` 300,000
 *    → 判定「短文本，1 段」→ 不进 Worker 分块阶段。
 * 5. 但 `text.length` = 7,790,420，后续按字符遍历的算法跑 779 万次，
 *    全程主线程 → **100% 单核占用 17 分钟以上，UI 完全冻结，无法取消**。
 *
 * ## 修复
 *
 * 1. 单本导入改用 `readVaultTextAutoDecoded`（批量导入一直在用，单本漏了）。
 * 2. 字数用 `countCjkWordsAndNumbers` 而非 `content.length`。
 * 3. `SegmentAwareBreakdown.run` 加 `text.length` 兜底分段：
 *    长度 > `maxDirectWords * 4` 时强制分段，保护主线程。
 */

const ROOT = process.cwd();

/** 构造「编码错误」文本：大量替换字符 + 少量 CJK */
function buildMojibakeText(charCount: number, cjkCount: number): string {
    const cjk = '纪'.repeat(cjkCount);
    const filler = '\uFFFD'.repeat(Math.max(0, charCount - cjkCount));
    return cjk + filler;
}

describe('AR77-231 编码错误文本的计数特征', () => {
    it('乱码文本的 CJK 字数远小于字符数（这是 1 段误判的根因）', () => {
        // 复现实测比例：7,790,420 字符 / 29,091 CJK
        const text = buildMojibakeText(100_000, 400);
        const cjkWords = countCjkAndWords(text);
        expect(text.length).toBe(100_000);
        expect(cjkWords).toBe(400);
        // 关键：CJK 字数 < 30 万阈值 → 会被判成「短文本」
        expect(cjkWords).toBeLessThan(300_000);
        // 但字符数是它的 250 倍
        expect(text.length / cjkWords).toBeGreaterThan(200);
    });

    it('正常中文文本的字符/字数比接近 1（对照）', () => {
        const normal = '纪宁点头，他转身离开了房间。'.repeat(1000);
        const cjkWords = countCjkAndWords(normal);
        const ratio = normal.length / cjkWords;
        // 正常中文（含标点）比例应 < 1.5
        expect(ratio).toBeLessThan(1.5);
    });
});

describe('AR77-231 编码解码器', () => {
    it('GB18030 字节能正确解码（不是 U+FFFD）', () => {
        // 「莽荒纪」的 GB18030 编码
        const gbkBytes = new Uint8Array([0xC3, 0xA7, 0xBB, 0xC4, 0xBC, 0xCD]);
        const { text, encoding } = decodeNovelText(gbkBytes);
        expect(encoding).toBe('gb18030');
        expect(text).toBe('莽荒纪');
        expect(text).not.toContain('\uFFFD');
    });

    it('UTF-8 字节能正确解码', () => {
        const utf8Bytes = new TextEncoder().encode('纪宁点头。');
        const { text, encoding } = decodeNovelText(utf8Bytes);
        expect(encoding).toBe('utf-8');
        expect(text).toBe('纪宁点头。');
    });

    it('UTF-8 解码器对 GBK 字节会产生替换字符（复现缺陷）', () => {
        const gbkBytes = new Uint8Array([0xC3, 0xA7, 0xBB, 0xC4, 0xBC, 0xCD]);
        // 模拟 vault.read 的行为
        const wrong = new TextDecoder('utf-8', { fatal: false }).decode(gbkBytes);
        // 解码失败 → 替换字符
        expect(wrong).toContain('\uFFFD');
        expect(wrong).not.toBe('莽荒纪');
    });
});

describe('AR77-231 导入路径必须用编码探测', () => {
    it('单本导入不再直接用 vault.read', () => {
        const src = readFileSync(
            join(ROOT, 'ui/views/knowledge-base-modals.ts'),
            'utf8',
        );
        // 缺陷写法
        expect(src).not.toContain('const content = await this.app.vault.read(file);');
        // 修复后
        expect(src).toContain('readVaultTextAutoDecoded(this.app, file)');
    });

    it('字数用 CJK 口径而非 content.length', () => {
        const src = readFileSync(
            join(ROOT, 'ui/views/knowledge-base-modals.ts'),
            'utf8',
        );
        expect(src).not.toContain('const wordCount = content.length;');
        expect(src).toContain('countCjkWordsAndNumbers(content)');
    });
});

describe('AR77-231 分段判断必须有长度兜底', () => {
    it('SegmentAwareBreakdown 用 text.length 兜底强制分段', () => {
        const src = readFileSync(
            join(ROOT, 'engine/segment-aware-breakdown.ts'),
            'utf8',
        );
        expect(src).toContain('const lengthFloor = this.options.maxDirectWords * 4;');
        expect(src).toContain('const tooLongByChars = text.length > lengthFloor;');
        // 分段条件必须同时看两个维度
        expect(src).toContain('if (totalWords <= this.options.maxDirectWords && !tooLongByChars)');
    });

    it('兜底阈值能拦住实测的乱码文本', () => {
        // 实测：7,790,420 字符 / 29,091 CJK，maxDirectWords = 300,000
        const textLen = 7_790_420;
        const cjkWords = 29_091;
        const maxDirectWords = 300_000;
        const lengthFloor = maxDirectWords * 4;

        // 旧逻辑：判为短文本（这就是缺陷）
        expect(cjkWords <= maxDirectWords).toBe(true);
        // 新逻辑：长度兜底拦住
        expect(textLen > lengthFloor).toBe(true);
    });
});
