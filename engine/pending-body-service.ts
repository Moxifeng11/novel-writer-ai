/**
 * pending-body-service.ts — 待确认正文（`.pending/`）扫描与采用/弃用
 *
 * 云笔「生成四态」里的「完成待确认」：正文先写 `.pending/`，用户决定后才进正文。
 * `BodyWriter` 已提供 `requireConfirm` / `adoptPending` / `discardPending`；
 * 本服务补「有哪些待确认」「批量采用/弃用」的读取层，供 UI 与命令复用。
 *
 * `.pending` 是点开头目录，Obsidian 默认不索引，必须走 `adapter.list` 递归。
 */
import type { App } from 'obsidian';
import { pjBodyDir, SUBDIR_BODY_ROOT } from '@/shared/paths';
import { BodyWriter } from './body-writer';

/** 一条待确认正文 */
export interface PendingBodyItem {
    /** `.pending/` 中的文件路径 */
    path: string;
    /** 采用后写入的正文路径 */
    targetPath: string;
    /** 章节名（`第3章_雾中山门`） */
    chapterName: string;
    /** 章号（无法识别时为 0） */
    chapterNum: number;
    /** 卷号（无法识别时为 0） */
    volumeNum: number;
    /** 正文字符数（不含 frontmatter） */
    wordCount: number;
    /** 预览（前 400 字） */
    preview: string;
    /** 文件修改时间（毫秒；拿不到为 0） */
    updatedAt: number;
}

/**
 * 扫描项目下所有待确认正文。
 *
 * @param app - Obsidian 应用
 * @param project - 项目路径
 * @returns 待确认列表（按章号升序）
 * @example
 * const items = await listPendingBodies(app, '书A');
 * items[0].targetPath // '书A/03-大纲与章节/正文/第1卷/第3章_正文.md'
 */
export async function listPendingBodies(app: App, project: string): Promise<PendingBodyItem[]> {
    const root = `${project}/${SUBDIR_BODY_ROOT}`;
    const adapter = app.vault.adapter;
    const files: string[] = [];
    await collectPendingFiles(adapter, root, files, 0);
    const out: PendingBodyItem[] = [];
    for (const path of files) {
        try {
            const raw = await adapter.read(path);
            const stat = await adapter.stat(path);
            const name = path.split('/').pop()?.replace(/\.md$/i, '') || '';
            const chapterNum = parseNum(name, /第(\d+)章/);
            const volumeNum = parseNum(path, /\/正文\/第(\d+)卷\//);
            const body = raw.replace(/^---[\s\S]*?\n---\n?/, '').trim();
            out.push({
                path,
                targetPath: path.replace(/\/\.pending\//, '/'),
                chapterName: name || `第${chapterNum}章`,
                chapterNum,
                volumeNum,
                wordCount: body.length,
                preview: body.slice(0, 400),
                updatedAt: stat?.mtime ?? 0,
            });
        } catch { // silent-ok: 单个待确认文件读失败不阻塞列表；用户可手动打开 .pending
        }
    }
    return out.sort((a, b) => (a.chapterNum - b.chapterNum) || a.path.localeCompare(b.path));
}

/**
 * 采用一条待确认正文（走 BodyWriter 完整落盘流程）。
 *
 * @param app - Obsidian 应用
 * @param project - 项目路径
 * @param item - 待确认项
 * @returns 采用后的正文路径
 * @example
 * await adoptPendingBody(app, project, items[0]);
 */
export async function adoptPendingBody(app: App, project: string, item: PendingBodyItem): Promise<string> {
    const writer = new BodyWriter({ app });
    const result = await writer.adoptPending(item.path, {
        path: item.targetPath,
        project,
        chapterNum: item.chapterNum || undefined,
        chapterName: item.chapterName,
        volume: item.volumeNum > 0 ? `第${item.volumeNum}卷` : '',
        writingMode: 'continue',
    });
    return result.path;
}

/**
 * 弃用一条待确认正文（只删 `.pending` 文件，正文不动）。
 *
 * @param app - Obsidian 应用
 * @param item - 待确认项
 * @returns 是否删除
 * @example
 * await discardPendingBody(app, items[0]);
 */
export async function discardPendingBody(app: App, item: PendingBodyItem): Promise<boolean> {
    return new BodyWriter({ app }).discardPending(item.path);
}

/**
 * 同时采用/弃用多条（单条失败不影响其余）。
 *
 * @param app - Obsidian 应用
 * @param project - 项目路径
 * @param items - 待确认项
 * @param action - adopt / discard
 * @returns 成功与失败条数
 * @example
 * await resolvePendingBodies(app, project, items, 'adopt');
 */
export async function resolvePendingBodies(
    app: App,
    project: string,
    items: readonly PendingBodyItem[],
    action: 'adopt' | 'discard',
): Promise<{ done: number; failed: number }> {
    let done = 0;
    let failed = 0;
    for (const item of items) {
        try {
            if (action === 'adopt') await adoptPendingBody(app, project, item);
            else await discardPendingBody(app, item);
            done += 1;
        } catch { // silent-ok: 单条失败继续处理其余条目；调用方展示 failed 计数
            failed += 1;
        }
    }
    return { done, failed };
}

/** 递归找 `.pending` 目录下的 md 文件（点目录不在 vault 索引里） */
async function collectPendingFiles(
    adapter: App['vault']['adapter'],
    dir: string,
    out: string[],
    depth: number,
): Promise<void> {
    if (depth > 6) return;
    let listed: { files: string[]; folders: string[] };
    try {
        listed = await adapter.list(dir);
    } catch { // silent-ok: 目录不存在/无权限，按空处理
        return;
    }
    for (const folder of listed.folders ?? []) {
        const name = folder.split('/').pop() || '';
        if (name === '.pending') {
            try {
                const pending = await adapter.list(folder);
                for (const file of pending.files ?? []) {
                    if (file.toLowerCase().endsWith('.md')) out.push(file);
                }
            } catch { // silent-ok: 单个 .pending 目录读失败跳过
            }
            continue;
        }
        await collectPendingFiles(adapter, folder, out, depth + 1);
    }
}

/** 从字符串里取第一个数字 */
function parseNum(value: string, pattern: RegExp): number {
    const match = value.match(pattern);
    return match ? parseInt(match[1], 10) : 0;
}

/**
 * 卷目录下的待确认目录路径。
 *
 * @param project - 项目路径
 * @param volumeNum - 卷号
 * @returns `.pending` 目录路径
 * @example
 * pendingBodyDir('书A', 1) // '书A/03-大纲与章节/正文/第1卷/.pending'
 */
export function pendingBodyDir(project: string, volumeNum: number): string {
    return `${pjBodyDir(project, volumeNum)}/.pending`;
}
