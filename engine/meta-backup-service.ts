/**
 * meta-backup-service.ts — 元文件备份的无头入口（2026-12-03）
 *
 * ## 来源
 *
 * 原实现是 `ui/backup-yuan-modal.ts::backup()` 的私有方法：
 * 递归扫描 `元文件/` → 在 `元文件_备份_<时间戳>/` 重建目录树 → 逐文件复制，
 * 中间夹着 progressHandle 与 Notice。Agent 无法复用。
 *
 * ## 顺带修的真实缺陷
 *
 * 原实现用 `path.replace('元文件', backupName)` 拼接目标路径。
 * `String.replace` 只替换**第一处**，且会替换路径中间出现的同名字段——
 * 例如 `元文件/项目A/元文件说明.md` 的第二处不会被换（碰巧正确），
 * 但若项目名里含「元文件」，则会被错误改写。
 * 本服务改为「只替换开头的前缀」，语义明确。
 */
import type { App } from 'obsidian';
import { writeVaultText } from '@/shared/file-system-port';
import { createLogger } from '@/shared/logger';

const log = createLogger('MetaBackupService');

/** 备份根目录名 */
const META_DIR = '元文件';

/** 备份结果 */
export interface MetaBackupOutcome {
    ok: boolean;
    /** 目标目录名（如 元文件_备份_20261204_0915） */
    backupName?: string;
    /** 成功复制的文件数 */
    copied?: number;
    /** 失败数 */
    failed?: number;
    /** 失败文件路径（最多 20 条） */
    failures?: string[];
    error?: string;
}

/** 依赖 */
export interface MetaBackupDeps {
    app: App;
    /** 时间戳（默认 now；测试可注入） */
    now?: Date;
}

/** 扫描结果 */
interface ScanResult {
    files: string[];
    dirs: string[];
}

/**
 * 递归扫描目录下的所有文件与子目录。
 *
 * @param adapter - vault adapter
 * @param dir - 起始目录
 * @returns 文件与目录清单
 */
async function scanDir(adapter: App['vault']['adapter'], dir: string): Promise<ScanResult> {
    const result: ScanResult = { files: [], dirs: [] };
    try {
        const list = await adapter.list(dir);
        for (const folder of list.folders) {
            result.dirs.push(folder);
            const sub = await scanDir(adapter, folder);
            result.files.push(...sub.files);
            result.dirs.push(...sub.dirs);
        }
        result.files.push(...list.files);
    } catch (error) {
        log.warn('[MetaBackupService] scan failed:', dir, error);
    }
    return result;
}

/**
 * 把 `元文件/...` 前缀替换为备份目录名（只替换前缀，不碰中间同名片段）。
 *
 * @param path - 原路径
 * @param backupName - 备份目录名
 * @returns 目标路径
 */
function toBackupPath(path: string, backupName: string): string {
    if (path === META_DIR) return backupName;
    if (path.startsWith(`${META_DIR}/`)) return `${backupName}/${path.slice(META_DIR.length + 1)}`;
    return path;
}

/**
 * 构造带时间戳的备份目录名。
 *
 * @param now - 时间
 * @returns 目录名
 */
export function buildBackupName(now: Date): string {
    const pad = (n: number): string => String(n).padStart(2, '0');
    const ts = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
    return `${META_DIR}_备份_${ts}`;
}

/**
 * 备份 `元文件/` 到带时间戳的目录。
 *
 * @param deps - 依赖
 * @returns 结构化结果
 * @example
 * ```ts
 * const outcome = await backupMetaFiles({ app });
 * outcome.backupName; // '元文件_备份_20261204_0915'
 * ```
 */
export async function backupMetaFiles(deps: MetaBackupDeps): Promise<MetaBackupOutcome> {
    const { app } = deps;
    const adapter = app.vault.adapter;
    const backupName = buildBackupName(deps.now ?? new Date());

    const src = await scanDir(adapter, META_DIR);
    if (src.files.length === 0) {
        return { ok: false, backupName, error: 'meta-empty' };
    }

    // 先按层级从浅到深建目录（父目录必须先存在）
    const allDirs = new Set<string>();
    for (const file of src.files) {
        const target = toBackupPath(file, backupName);
        const slash = target.lastIndexOf('/');
        if (slash > 0) allDirs.add(target.slice(0, slash));
    }
    for (const dir of src.dirs) {
        allDirs.add(toBackupPath(dir, backupName));
    }
    const sorted = [...allDirs].sort((a, b) => a.split('/').length - b.split('/').length);
    for (const dir of sorted) {
        try {
            if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
        } catch (error) { // silent-ok: 建目录失败由后续逐文件复制各自计入 failures 并如实回报，不在此中断整次备份
            log.warn('[MetaBackupService] mkdir failed:', dir, error);
        }
    }

    let copied = 0;
    const failures: string[] = [];
    for (const file of src.files) {
        try {
            const content = await adapter.read(file);
            await writeVaultText(app, toBackupPath(file, backupName), content);
            copied++;
        } catch (error) {
            failures.push(file);
            log.warn('[MetaBackupService] copy failed:', file, error);
        }
    }

    return {
        ok: failures.length === 0,
        backupName,
        copied,
        failed: failures.length,
        // 只回前 20 条，避免大目录把结果撑爆
        failures: failures.slice(0, 20),
    };
}
