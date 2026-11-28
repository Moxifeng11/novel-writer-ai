/**
 * scene-visit-sync.ts — 大纲/Scene展开 → 地图计划到访
 *
 * 云笔 GEO 地图的访问记录有两种来源：
 * - `outline / 已规划`：大纲阶段就知道会去哪些地点
 * - `distill / 已来过`：正文蒸馏确认主角实际到访
 *
 * 本文件负责第一种：扫描 `03-大纲与章节/步骤结果/**\/*_Scene展开.md` 的
 * `location:` / `characters:` 行，整体替换账本里的 outline 计划。
 * outline 记录是派生数据，可随时由大纲重建，因此按「全量替换」而非追加。
 *
 * @example
 * const result = await syncOutlineSceneVisits(app, fs, project);
 * result.planned // 12
 */
import type { App } from 'obsidian';
import type { FileSystemPort } from '@/shared/file-system-port';
import { createLogger } from '@/shared/logger';
import { pjSceneVisitLedgerFile } from '@/shared/paths';
import {
    parseScenePlanFile,
    parseSceneVisitLedger,
    replaceOutlineVisits,
    replaceOutlineVisitsForChapter,
    serializeSceneVisitLedger,
    type SceneVisitLedger,
    type SceneVisitRecord,
} from '@/shared/scene-visits';
import { withWriteLock } from '@/shared/write-lock';

const log = createLogger('SceneVisitSync');

/** 同步结果 */
export interface SceneVisitSyncResult {
    /** 扫描的 Scene展开 文件数 */
    files: number;
    /** 有场景地点的章数 */
    chapters: number;
    /** 计划到访记录数 */
    planned: number;
    /** 账本是否发生写入 */
    changed: boolean;
}

/** 项目内 Scene展开 文件前缀 */
const STEP_RESULT_PREFIX = '03-大纲与章节/步骤结果/';

/**
 * 全量扫描项目的 Scene展开，重建 outline 计划到访。
 *
 * @param app - Obsidian 应用（列文件）
 * @param fs - 文件端口
 * @param project - 项目路径
 * @returns 同步统计
 */
export async function syncOutlineSceneVisits(
    app: App,
    fs: FileSystemPort,
    project: string,
): Promise<SceneVisitSyncResult> {
    // 走 adapter 递归：Scene展开 可能刚由步骤落盘创建，vault 索引尚未更新
    const files = await listSceneFiles(app, `${project}/${STEP_RESULT_PREFIX.replace(/\/$/, '')}`);
    const scanned: SceneVisitRecord[] = [];
    const chapters = new Set<number>();
    for (const path of files) {
        try {
            const records = parseScenePlanFile(path, await fs.read(path));
            if (records.length === 0) continue;
            chapters.add(records[0].chapter);
            scanned.push(...records);
        } catch (e) { // silent-ok: 单个大纲文件读失败不阻断其余章节；地图仍显示已扫描部分
            log.warn('[SceneVisitSync] 读取 Scene展开 失败:', path, e instanceof Error ? e.message : String(e));
        }
    }
    const ledgerPath = pjSceneVisitLedgerFile(project);
    const ledger = await readLedger(fs, ledgerPath);
    const merged = replaceOutlineVisits(ledger, scanned);
    const changed = await writeLedgerIfChanged(fs, ledgerPath, ledger, merged, project);
    return { files: files.length, chapters: chapters.size, planned: scanned.length, changed };
}

/** 递归列 Scene展开（adapter 路径，不依赖 vault 索引） */
async function listSceneFiles(app: App, dir: string): Promise<string[]> {
    const out: string[] = [];
    let listed: { files: string[]; folders: string[] };
    try {
        listed = await app.vault.adapter.list(dir);
    } catch { // silent-ok: 目录不存在 = 没有计划到访
        return out;
    }
    for (const file of listed.files ?? []) {
        if (file.endsWith('_Scene展开.md')) out.push(file);
    }
    for (const folder of listed.folders ?? []) {
        out.push(...await listSceneFiles(app, folder));
    }
    return out;
}

/**
 * 单个 Scene展开 落盘后增量刷新本章计划（不重扫整项目）。
 *
 * @param fs - 文件端口
 * @param project - 项目路径
 * @param scenePath - Scene展开 文件路径
 * @param content - 文件正文
 * @returns 同步统计
 */
export async function syncOutlineSceneVisitsForContent(
    fs: FileSystemPort,
    project: string,
    scenePath: string,
    content: string,
): Promise<SceneVisitSyncResult> {
    const planned = parseScenePlanFile(scenePath, content);
    if (planned.length === 0) return { files: 1, chapters: 0, planned: 0, changed: false };
    const chapter = planned[0].chapter;
    const ledgerPath = pjSceneVisitLedgerFile(project);
    const ledger = await readLedger(fs, ledgerPath);
    const merged = replaceOutlineVisitsForChapter(ledger, chapter, planned);
    const changed = await writeLedgerIfChanged(fs, ledgerPath, ledger, merged, project);
    return { files: 1, chapters: 1, planned: planned.length, changed };
}

/** 读到账本；不存在/坏文件按空账本 */
async function readLedger(fs: FileSystemPort, path: string) {
    try {
        if (await fs.exists(path)) return parseSceneVisitLedger(await fs.read(path));
    } catch (e) { // silent-ok: 账本读失败按空重建，outline 计划可从大纲重新生成
        log.warn('[SceneVisitSync] 读取到访账本失败:', e instanceof Error ? e.message : String(e));
    }
    return parseSceneVisitLedger(null);
}

/** 内容有变化才写；写入走写锁 */
async function writeLedgerIfChanged(
    fs: FileSystemPort,
    path: string,
    before: SceneVisitLedger,
    after: SceneVisitLedger,
    project: string,
): Promise<boolean> {
    const next = serializeSceneVisitLedger(after);
    if (next === serializeSceneVisitLedger(before)) return false;
    await withWriteLock(path, async () => {
        const dir = path.substring(0, path.lastIndexOf('/'));
        if (dir) {
            try {
                await fs.mkdir(dir);
            } catch { // silent-ok: 目录已存在
            }
        }
        await fs.write(path, next);
    });
    log.info('[SceneVisitSync] 已更新计划到访:', project, `${after.records.filter((r) => r.source === 'outline').length} 条`);
    return true;
}
