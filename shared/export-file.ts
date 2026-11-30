/**
 * export-file.ts — 统一的「导出文件」入口（v6.3 跨端加固）
 *
 * 桌面端：沿用 blob + `<a download>` 下载（与改造前逐字一致的行为）。
 * 移动端：`<a download>` 无下载器、blob URL 不可用，改为把内容写入 vault 根下的
 *        「导出文件」目录，并在提示中给出实际路径。
 *
 * 统一入口的目的：此前 7 处导出各自复制同一段 blob 代码，移动端全部静默失效。
 */
import type { App } from 'obsidian';
import { Notice, Platform, TFile } from 'obsidian';
import { createLogger } from './logger';
import { sanitizeName } from './paths';

const log = createLogger('ExportFile');

/** 移动端回退写入的目录（放在 vault 根下，便于用户找到） */
export const EXPORT_FALLBACK_DIR = '导出文件';

/**
 * 与 vault 落盘同一套名称净化：非法字符、保留名、超长名统一处理。
 *
 * @param name - 名称（可含扩展名）
 * @returns 安全文件名
 */
function sanitizeFileName(name: string): string {
    return sanitizeName(name);
}

/**
 * 导出文件选项列表结构定义。
 */
export interface ExportFileOptions {
    /** MIME 类型，默认 text/plain;charset=utf-8 */
    mime?: string;
    /** 桌面端成功后的提示文案；移动端会用实际落点路径代替 */
    successMessage?: string;
    /**
     * 强制写入 vault 的「导出文件」目录。
     * 用于对“一定能拿到文件”要求高于下载体验的场景（如诊断包）。
     */
    preferVault?: boolean;
}

/**
 * 导出文件结果结构定义。
 */
export interface ExportFileResult {
    ok: boolean;
    mode: 'download' | 'vault';
    path?: string;
    error?: string;
}

/**
 * 导出文本内容到用户可获取的位置（桌面=下载，移动=写入 vault）。
 * @param app - Obsidian 应用实例
 * @param filename - 文件名
 * @param content - 内容
 * @param options - 配置项
  * @returns ExportFileResult 实例
 */
export async function exportTextFile(
    app: App,
    filename: string,
    content: string,
    options?: ExportFileOptions
): Promise<ExportFileResult> {
    const safeName = sanitizeFileName(filename);

    // v4.79.0：改用官方 Platform.isMobile（App.isMobile 未在类型里声明，且强转写法会绕过
    // check:obsidian-api 的 app.isMobile 正则）。
    const isMobile = Platform.isMobile === true;

    if (isMobile || options?.preferVault === true) {
        try {
            if (!(await app.vault.adapter.exists(EXPORT_FALLBACK_DIR))) {
                await app.vault.adapter.mkdir(EXPORT_FALLBACK_DIR);
            }
            const path = `${EXPORT_FALLBACK_DIR}/${safeName}`;
            const existing = app.vault.getAbstractFileByPath(path);
            if (existing instanceof TFile) {
                await app.vault.modify(existing, content);
            } else {
                await app.vault.create(path, content);
            }
            new Notice(`✅ 已导出到「${path}」`, 5000);
            return { ok: true, mode: 'vault', path };
        } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            log.warn('[小说工坊] 移动端导出失败:', message);
            new Notice(`❌ 导出失败：${message}`, 5000);
            return { ok: false, mode: 'vault', error: message };
        }
    }

    const blob = new Blob([content], { type: options?.mime || 'text/plain;charset=utf-8' });
    return downloadBlob(blob, safeName, options);
}

/**
 * 导出二进制内容（EPUB / DOCX）。与文本导出同源：
 * 桌面走下载，移动端/`preferVault` 写入 vault 的「导出文件」目录。
 * @param app - Obsidian 应用实例
 * @param filename - 文件名
 * @param data - 数据
 * @param options - 配置项
  * @returns ExportFileResult 实例
 */
export async function exportBinaryFile(
    app: App,
    filename: string,
    data: Uint8Array,
    options?: ExportFileOptions
): Promise<ExportFileResult> {
    const safeName = sanitizeFileName(filename);
    const mime = options?.mime || 'application/octet-stream';
    const isMobile = Platform.isMobile === true;
    // 只取视图本身，避免把底层 buffer 的多余字节一起写出
    const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;

    if (isMobile || options?.preferVault === true) {
        try {
            if (!(await app.vault.adapter.exists(EXPORT_FALLBACK_DIR))) {
                await app.vault.adapter.mkdir(EXPORT_FALLBACK_DIR);
            }
            const path = `${EXPORT_FALLBACK_DIR}/${safeName}`;
            const existing = app.vault.getAbstractFileByPath(path);
            if (existing instanceof TFile) {
                await app.vault.modifyBinary(existing, buffer);
            } else {
                await app.vault.createBinary(path, buffer);
            }
            new Notice(`✅ 已导出到「${path}」`, 5000);
            return { ok: true, mode: 'vault', path };
        } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            log.warn('[小说工坊] 二进制导出失败:', message);
            new Notice(`❌ 导出失败：${message}`, 5000);
            return { ok: false, mode: 'vault', error: message };
        }
    }

    return downloadBlob(new Blob([buffer], { type: mime }), safeName, options);
}

/**
 * 桌面端下载：Electron 下载异步启动，blob URL 必须延迟释放
 *
 * @param blob - 二进制数据
 * @param safeName - 安全名称
 * @param options - 配置项
  * @returns ExportFileResult 实例
 */
function downloadBlob(blob: Blob, safeName: string, options?: ExportFileOptions): ExportFileResult {
    const url = URL.createObjectURL(blob);
    const a = createEl('a');
    a.href = url;
    a.download = safeName;
    a.className = 'nw-u-d-none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    if (options?.successMessage) {
        new Notice(options.successMessage, 5000);
    }
    return { ok: true, mode: 'download' };
}
