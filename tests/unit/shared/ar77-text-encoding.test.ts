/**
 * ar77-text-encoding.test.ts — 中文小说编码识别（AR77 缺陷 139）
 *
 * ## 真实复现
 *
 * 用户书库 `指纹资料库/` 的 7 本真实网文里，GBK 编码占多数：
 * ```
 * $ file 指纹资料库/莽荒纪.txt
 * 指纹资料库/莽荒纪.txt: ISO-8859 text, with CRLF line terminators
 *
 * $ head -c 12 指纹资料库/莽荒纪.txt | xxd
 * 00000000: a1b6 c3a7 bbc4 bccd a1b7  →  《莽荒纪》（GBK）
 * ```
 *
 * 旧实现一律按 UTF-8 读，结果是「导入成功」但：
 *   - 书名解析成 `��ç�ļ͡�`；
 *   - 正文全是替换字符，字数/句长/对话占比全部失真。
 *
 * 这里锁住编码判定与解码正确性。
 */
import { describe, expect, it } from 'vitest';
import {
    decodeNovelText,
    detectBom,
    isValidUtf8,
    describeEncoding,
    readBufferAsNovelText,
} from '@/shared/text-encoding';

/** 「《莽荒纪》」的 GBK 字节（取自真实文件头） */
const GBK_SAMPLE = new Uint8Array([0xa1, 0xb6, 0xc3, 0xa7, 0xbb, 0xc4, 0xbc, 0xcd, 0xa1, 0xb7]);
/** 「中文」的 UTF-8 字节 */
const UTF8_SAMPLE = new Uint8Array([0xe4, 0xb8, 0xad, 0xe6, 0x96, 0x87]);

describe('AR77：UTF-8 合法性判定', () => {
    it('合法 UTF-8 判定通过', () => {
        expect(isValidUtf8(UTF8_SAMPLE)).toBe(true);
    });

    it('纯 ASCII 判定通过', () => {
        expect(isValidUtf8(new Uint8Array([0x68, 0x65, 0x6c, 0x6c, 0x6f]))).toBe(true);
    });

    it('GBK 字节判定失败（UTF-8 多字节结构有强校验）', () => {
        expect(isValidUtf8(GBK_SAMPLE)).toBe(false);
    });
});

describe('AR77：BOM 判定', () => {
    it('UTF-8 BOM', () => {
        expect(detectBom(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]))).toBe('utf-8');
    });

    it('UTF-16LE BOM', () => {
        expect(detectBom(new Uint8Array([0xff, 0xfe, 0x41, 0x00]))).toBe('utf-16le');
    });

    it('UTF-16BE BOM', () => {
        expect(detectBom(new Uint8Array([0xfe, 0xff, 0x00, 0x41]))).toBe('utf-16be');
    });

    it('无 BOM 返回 null', () => {
        expect(detectBom(UTF8_SAMPLE)).toBeNull();
    });
});

describe('AR77：真实 GBK 文件解码', () => {
    it('真实 GBK 样本解出正确中文', () => {
        const { text, encoding } = decodeNovelText(GBK_SAMPLE);
        expect(encoding).toBe('gb18030');
        expect(text).toBe('《莽荒纪》');
    });

    it('GBK 不再产生替换字符', () => {
        const { text } = decodeNovelText(GBK_SAMPLE);
        expect(text).not.toContain('\uFFFD');
    });

    it('UTF-8 文件按 UTF-8 解（不误判为 GBK）', () => {
        const { text, encoding } = decodeNovelText(UTF8_SAMPLE);
        expect(encoding).toBe('utf-8');
        expect(text).toBe('中文');
    });

    it('带 UTF-8 BOM 的文件按 BOM 解，且 byBom 标记', () => {
        const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...UTF8_SAMPLE]);
        const { text, encoding, byBom } = decodeNovelText(withBom);
        expect(encoding).toBe('utf-8');
        expect(byBom).toBe(true);
        expect(text).toBe('中文');
    });

    it('长 GBK 文本同样识别（超过探测采样窗口）', () => {
        // 构造 100KB 的重复 GBK 字节，确保走「采样判断」分支
        const big = new Uint8Array(100 * 1024);
        for (let i = 0; i < big.length; i++) big[i] = GBK_SAMPLE[i % GBK_SAMPLE.length];
        const { encoding } = decodeNovelText(big);
        expect(encoding).toBe('gb18030');
    });

    it('长 UTF-8 文本不被误判（采样边界切断多字节字符也不误判）', () => {
        // 用 6 的整数倍长度，保证末尾正好落在字符边界上；
        // 真正的边界截断保护由下面那条用例单独验证。
        const unit = 6;
        const big = new Uint8Array(unit * 17000);
        for (let i = 0; i < big.length; i++) big[i] = UTF8_SAMPLE[i % UTF8_SAMPLE.length];
        const { encoding } = decodeNovelText(big);
        expect(encoding).toBe('utf-8');
    });

    it('采样窗口恰好切断一个中文字时不误判为 GBK', () => {
        // 构造长度 > PROBE_BYTES 的合法 UTF-8，让第 64KB 附近落在「中」的
        // 三字节中间——解码器的 safeProbe 去掉末尾 3 字节正是为了这个场景。
        const filler = new Uint8Array(64 * 1024 + 2);
        for (let i = 0; i < filler.length; i++) filler[i] = 0xe4; // 连续的多字节首字节
        // 前 64KB 全是合法的重复「中」，末尾留 2 字节残片
        const big = new Uint8Array(64 * 1024 + 2);
        for (let i = 0; i + 3 <= 64 * 1024; i += 3) {
            big[i] = 0xe4; big[i + 1] = 0xb8; big[i + 2] = 0xad;
        }
        big[64 * 1024] = 0xe4;
        big[64 * 1024 + 1] = 0xb8;
        const { encoding } = decodeNovelText(big);
        expect(encoding).toBe('utf-8');
    });

    it('readBufferAsNovelText 与 decodeNovelText 口径一致', () => {
        const fromU8 = readBufferAsNovelText(GBK_SAMPLE);
        const fromArrayBuffer = readBufferAsNovelText(GBK_SAMPLE.buffer as ArrayBuffer);
        expect(fromU8.text).toBe('《莽荒纪》');
        expect(fromArrayBuffer.text).toBe('《莽荒纪》');
    });
});

describe('AR77：编码标签', () => {
    it('GB18030 标签明确告知用户是 GBK 系', () => {
        expect(describeEncoding('gb18030')).toBe('GBK/GB18030');
    });

    it('UTF-8 与 UTF-16 标签', () => {
        expect(describeEncoding('utf-8')).toBe('UTF-8');
        expect(describeEncoding('utf-16le')).toBe('UTF-16');
    });
});
