import type { TFile } from 'obsidian';
/**
 * text-encoding.ts — 中文小说文本编码识别与解码（AR77 缺陷 139）
 *
 * ## 真实复现
 *
 * 用户书库 `指纹资料库/` 的 7 本真实网文里，GBK 编码的占多数：
 * ```
 * $ file 指纹资料库/莽荒纪.txt
 * 指纹资料库/莽荒纪.txt: ISO-8859 text, with CRLF line terminators
 *
 * $ head -c 12 指纹资料库/莽荒纪.txt | xxd
 * 00000000: a1b6 c3a7 bbc4 bccd a1b7  →  《莽荒纪》（GBK）
 * ```
 *
 * 旧实现一律按 UTF-8 读（`file.text()` / `vault.read`），结果是：
 *   - 书名解析成 `��ç�ļ͡�`、`����������⡶www.tianyabook.com��`；
 *   - 正文全是替换字符，拆解的统计指标（字数/句长/对话占比）全部失真；
 *   - 却仍然「导入成功」，用户不知道数据已经坏了。
 *
 * ## 判据
 *
 * 只做**字节级探测**，不猜语义：
 *   1. 有 BOM（UTF-8 / UTF-16LE / UTF-16BE）→ 按 BOM 解；
 *   2. 纯 ASCII 或合法 UTF-8（`fatal: true` 不抛错）→ 按 UTF-8 解；
 *   3. 否则按 GB18030 解（GBK 的超集，兼容国标扩展区）。
 *
 * 为什么不引入第三方编码探测库：文件头几 KB 的 UTF-8 合法性判断对中文小说
 * 已经足够——UTF-8 的多字节结构有强校验，GBK 文本几乎不可能全程碰巧合法。
 * 引入依赖会让插件包体和启动成本都变大，收益不抵。
 */

/** 解码结果 */
export interface DecodedText {
    /** 解码后的文本 */
    text: string;
    /** 实际使用的编码 */
    encoding: 'utf-8' | 'utf-16le' | 'utf-16be' | 'gb18030';
    /** 是否通过 BOM 判定（false = 内容探测） */
    byBom: boolean;
}

/** 探测用的采样字节数：只需文件头足够判断编码，不必读全文件 */
const PROBE_BYTES = 64 * 1024;

/**
 * 判断一段字节是否是合法 UTF-8。
 *
 * 用 `TextDecoder('utf-8', { fatal: true })` 做严格解码：遇到非法序列直接抛错。
 * 这比自己写状态机可靠——浏览器实现是按 WHATWG 标准校验的。
 *
 * @param bytes - 待检测字节
 * @returns 是否合法 UTF-8
 * @example
 * isValidUtf8(new Uint8Array([0xe4, 0xb8, 0xad])) // true（「中」）
 * isValidUtf8(new Uint8Array([0xa1, 0xb6]))       // false（GBK 的「《」）
 */
export function isValidUtf8(bytes: Uint8Array): boolean {
    try {
        new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        return true;
    } catch {
        return false;
    }
}

/**
 * 按 BOM 判定编码（最高优先级）。
 *
 * @param bytes - 文件头字节
 * @returns 命中的编码；无 BOM 时返回 null
 * @example
 * detectBom(new Uint8Array([0xef, 0xbb, 0xbf, 0x61])) // 'utf-8'
 */
export function detectBom(bytes: Uint8Array): DecodedText['encoding'] | null {
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
    return null;
}

/**
 * 把原始字节解码成文本，自动识别 UTF-8 / UTF-16 / GB18030。
 *
 * @param bytes - 完整文件字节
 * @returns 解码结果（文本 + 实际编码）
 * @example
 * const { text, encoding } = decodeNovelText(bytes);
 * // GBK 文件：encoding === 'gb18030'，text 以「《莽荒纪》」开头
 */
export function decodeNovelText(bytes: Uint8Array): DecodedText {
    const bom = detectBom(bytes);
    if (bom) {
        return { text: new TextDecoder(bom).decode(bytes), encoding: bom, byBom: true };
    }

    // 采样判断：够长的文件只看头部，避免对 14MB 文件做两次全量解码
    const probe = bytes.length > PROBE_BYTES ? bytes.subarray(0, PROBE_BYTES) : bytes;

    // 采样边界可能切断一个多字节字符。只去掉固定字节数不够——
    // 必须在窗口末尾**回退到最近的字符边界**。
    //
    // 反例（测试抓到过）：窗口末 2 字节是「中」的 `e4 b8`，固定去 3 字节后
    // 仍以 `e4` 开头却缺后续字节 → 严格 UTF-8 解码抛错 → 整份 UTF-8 文件被
    // 误判成 GBK，正文全变乱码。
    const safeProbe = trimToCharBoundary(probe);

    if (isValidUtf8(safeProbe)) {
        return { text: new TextDecoder('utf-8').decode(bytes), encoding: 'utf-8', byBom: false };
    }
    // GB18030 是 GBK 的超集，TextDecoder 在 Chromium 里对 'gb18030' 与 'gbk'
    // 走同一套映射表；用超集名字可以顺带解出扩展区字符。
    return { text: new TextDecoder('gb18030').decode(bytes), encoding: 'gb18030', byBom: false };
}

/**
 * 把字节窗口末尾回退到最近的完整 UTF-8 字符边界。
 *
 * @param bytes - 采样窗口
 * @returns 去掉末尾不完整字符后的窗口
 * @example
 * // 末尾是 `e4 b8`（「中」的前两字节）→ 回退到该字符之前
 * trimToCharBoundary(new Uint8Array([0x61, 0xe4, 0xb8])).length // 1
 */
export function trimToCharBoundary(bytes: Uint8Array): Uint8Array {
    if (bytes.length === 0) return bytes;
    // UTF-8 单字符最长 4 字节，因此最多只需回退 4 字节
    const limit = Math.min(4, bytes.length);
    for (let back = 1; back <= limit; back++) {
        const idx = bytes.length - back;
        const byte = bytes[idx];
        // 续字节（0x80-0xBF）不是字符起点，继续往前找
        if ((byte & 0xc0) === 0x80) continue;
        // 找到字符起始字节：算它需要几个字节
        const needed = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
        // 已包含的字节数（从 idx 到窗口末尾）够用 → 字符完整，保留整个窗口
        if (needed <= back) return bytes;
        // 否则这个字符被切断 → 截到它之前
        return bytes.subarray(0, idx);
    }
    return bytes;
}

/**
 * 从文件头字节猜测「这是不是看起来像中文文本」。
 *
 * 只用于在导入时给出更友好的诊断（例如「检测到 GBK 编码，已自动转换」），
 * 不参与任何数据写入决策。
 *
 * @param encoding - 解码时使用的编码
 * @returns 给用户看的编码标签
 * @example
 * describeEncoding('gb18030') // 'GBK/GB18030'
 */
export function describeEncoding(encoding: DecodedText['encoding']): string {
    switch (encoding) {
        case 'gb18030': return 'GBK/GB18030';
        case 'utf-16le':
        case 'utf-16be': return 'UTF-16';
        default: return 'UTF-8';
    }
}

/**
 * 从浏览器 `File` 对象读出正确解码的文本（本地文件导入路径）。
 *
 * `FileReader.readAsText(file)` 不给编码时按 UTF-8 解，GBK 文件会整篇变乱码。
 * 这里先读 ArrayBuffer 再自行探测编码。
 *
 * @param file - 浏览器 File（或 Blob）
 * @returns 解码结果
 * @example
 * const { text, encoding } = await readFileAsNovelText(file);
 * if (encoding !== 'utf-8') console.log(`已按 ${describeEncoding(encoding)} 解码`);
 */
export async function readFileAsNovelText(file: Blob): Promise<DecodedText> {
    const buffer = await file.arrayBuffer();
    return decodeNovelText(new Uint8Array(buffer));
}

/**
 * 从字节流读取并解码（Node / 测试环境用）。
 *
 * @param buffer - 原始字节
 * @returns 解码结果
 * @example
 * const { text } = readBufferAsNovelText(await fs.readFile(path));
 */
export function readBufferAsNovelText(buffer: ArrayBuffer | Uint8Array): DecodedText {
    return decodeNovelText(buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer));
}

/**
 * 从 vault 文件读出正确解码的文本。
 *
 * `vault.cachedRead` / `vault.read` 都按 UTF-8 解，GBK 编码的 `.txt`（真实网文里
 * 很常见）会整篇变替换字符。这里改走 `vault.readBinary` + 编码探测。
 *
 * 读取失败时回退到 `cachedRead`——至少不会因为探测路径本身的异常让导入直接失败。
 *
 * @param app - Obsidian 应用
 * @param file - vault 文件
 * @returns 解码后的文本
 * @example
 * const text = await readVaultTextAutoDecoded(app, file);
 */
export async function readVaultTextAutoDecoded(
    app: { vault: { readBinary: (f: TFile) => Promise<ArrayBuffer>; cachedRead: (f: TFile) => Promise<string> } },
    file: TFile,
): Promise<string> {
    try {
        const buffer = await app.vault.readBinary(file);
        return decodeNovelText(new Uint8Array(buffer)).text;
    } catch {
        // 探测路径异常（权限/同步冲突等）→ 回退到原读取方式，保证导入不因此中断
        return app.vault.cachedRead(file);
    }
}
