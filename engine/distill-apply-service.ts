/**
 * distill-apply-service.ts — 蒸馏回流「一键应用」的落盘服务
 *
 * 把 `.蒸馏回流.json` 侧车写进「剧情记忆/第N章_摘要.md」的受管块：
 * 本章 C/EL/T/CF/M/K/G/L/W 全部进入本章摘要；PH/OP 回填相邻章摘要
 * （相邻章摘要不存在时跳过，不提前为空章节造摘要）。
 *
 * 安全边界：只写派生的剧情记忆，不碰角色/伏笔/势力等权威数据表（R-D6）。
 *
 * @example
 * const record = parseDistillRecord(await fs.read(recordPath));
 * if (record) await applyDistillBackflow(app, fs, project, record);
 */
import type { App } from 'obsidian';
import type { FileSystemPort } from '@/shared/file-system-port';
import { chapterNumber } from '@/shared/chapter-ref';
import { pjChapterDigestDir, pjChapterDigestFile } from '@/shared/paths';
import {
    appendBackfillLine,
    collectBackfillTargets,
    extractAppliedFields,
    renderBackfillTarget,
    renderDistillBlock,
    replaceDistillBlock,
} from '@/shared/distill-apply';
import type { DistillRecord } from '@/shared/distill-records';
import { withWriteLock } from '@/shared/write-lock';
import { buildChapterDigest, formatChapterDigest } from './memory/chapter-digest';

/** 应用结果（供命令提示与测试断言） */
export interface DistillApplyResult {
    /** 本章摘要文件路径 */
    digestPath: string;
    /** 写入本章摘要的蒸馏条数（不含 PH/OP） */
    appliedItems: number;
    /** 成功写入相邻章摘要的补写条数 */
    backfillApplied: number;
    /** 相邻章摘要不存在而跳过的补写条数 */
    backfillSkipped: number;
}

/**
 * 应用一份蒸馏侧车到章节摘要。
 *
 * 幂等：同一记录重复应用只保留一个受管块/一行补写。
 *
 * @param app - Obsidian 应用（摘要写入需要 vault 索引时使用）
 * @param fs - 文件端口
 * @param project - 项目路径
 * @param record - 蒸馏侧车记录
 * @returns 应用结果
 * @example
 * const result = await applyDistillBackflow(app, fs, '长篇小说/书A', record);
 * result.appliedItems // 7
 */
export async function applyDistillBackflow(
    app: App,
    fs: FileSystemPort,
    project: string,
    record: DistillRecord,
): Promise<DistillApplyResult> {
    void app;
    const chapterKey = record.chapterName || `第${record.chapterNum}章`;
    const fields = extractAppliedFields(record);
    const block = renderDistillBlock(fields);
    if (!block) {
        throw new Error('distill record has no applicable content');
    }

    await fs.mkdir(pjChapterDigestDir(project)).catch(() => { /* 目录已存在或由写入兜底 */ });
    const digestPath = await findChapterDigestPath(fs, project, record.chapterNum, chapterKey);

    await withWriteLock(digestPath, async () => {
        let content = '';
        if (await fs.exists(digestPath)) {
            content = await fs.read(digestPath);
        }
        if (!content.trim()) {
            // 摘要还没生成（本章未结算）：先造一份只含蒸馏信息的最小摘要，
            // 后续结算会重写基础字段，但受管块会被保留。
            content = formatChapterDigest(buildChapterDigest({
                chapterKey,
                title: chapterKey,
                bodyText: fields.hook || '',
                events: fields.eventLine ? [fields.eventLine] : [],
                timeSpan: fields.timeSpan,
            }));
        }
        await fs.write(digestPath, replaceDistillBlock(content, block));
    });

    let backfillApplied = 0;
    let backfillSkipped = 0;
    for (const item of collectBackfillTargets(record)) {
        const targetPath = await findChapterDigestPath(fs, project, item.targetChapter, `第${item.targetChapter}章`);
        if (!targetPath || !(await fs.exists(targetPath))) {
            backfillSkipped += 1;
            continue;
        }
        const line = renderBackfillTarget(item);
        await withWriteLock(targetPath, async () => {
            const content = await fs.read(targetPath);
            const next = appendBackfillLine(content, line);
            if (next !== content) await fs.write(targetPath, next);
        });
        backfillApplied += 1;
    }

    return {
        digestPath,
        appliedItems: record.lines.filter((line) => line.kind !== 'PH' && line.kind !== 'OP').length,
        backfillApplied,
        backfillSkipped,
    };
}

/**
 * 找某章已有的摘要文件（摘要文件名可能带章名），找不到则返回默认路径。
 *
 * @param fs - 文件端口
 * @param project - 项目路径
 * @param chapterNum - 章号
 * @param fallbackKey - 找不到时的默认章名
 * @returns 摘要路径
 */
async function findChapterDigestPath(
    fs: FileSystemPort,
    project: string,
    chapterNum: number,
    fallbackKey: string,
): Promise<string> {
    if (Number.isFinite(chapterNum) && chapterNum > 0) {
        try {
            const files = await fs.listFiles(pjChapterDigestDir(project));
            const found = files.find((file) => file.name.endsWith('_摘要.md') && chapterNumber(file.name) === chapterNum);
            if (found) return found.path;
        } catch {
            // 目录不存在/读取失败：走默认路径
        }
    }
    return pjChapterDigestFile(project, fallbackKey);
}
