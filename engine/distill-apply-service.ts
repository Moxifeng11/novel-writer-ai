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
    appendDistillField,
    collectBackfillTargets,
    extractAppliedFields,
    renderBackfillTarget,
    renderDistillBlock,
    replaceDistillBlock,
} from '@/shared/distill-apply';
import type { DistillRecord } from '@/shared/distill-records';
import { renderProtocolDigestBlock } from '@/shared/distill-protocol';
import { withWriteLock } from '@/shared/write-lock';
import { buildChapterDigest, formatChapterDigest } from './memory/chapter-digest';
import { applyDistillProtocolBackflow } from './distill-backflow-service';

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
    /** 成功写入相邻章大纲摘要/信息规划的字段条数 */
    outlineApplied: number;
    /** 相邻章大纲摘要/信息规划不存在而跳过的字段条数 */
    outlineSkipped: number;
    /** 协议 v2：写入人物字段条数 */
    characterApplied?: number;
    /** 协议 v2：写入承诺账本条数 */
    promiseApplied?: number;
    /** 协议 v2：写入时间线条数 */
    timelineApplied?: number;
    /** 协议 v2：场景到访条数 */
    sceneVisitsApplied?: number;
    /** 协议 v2：关系变更入队条数 */
    relationshipApplied?: number;
    /** 协议 v2：回写错误（不阻断摘要写入） */
    backflowErrors?: string[];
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
    const protocolBlock = record.protocol ? renderProtocolDigestBlock(record.protocol) : '';
    const fields = record.protocol ? null : extractAppliedFields(record);
    const block = protocolBlock || (fields ? renderDistillBlock(fields) : '');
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
            const seedEvent = fields?.eventLine || record.protocol?.EL列表[0]?.已经历事件线 || '';
            const dt = record.protocol?.DT列表[0];
            const seedTime = fields?.timeSpan || (dt ? `${dt.起始日期} → ${dt.结束日期}` : '');
            content = formatChapterDigest(buildChapterDigest({
                chapterKey,
                title: chapterKey,
                bodyText: fields?.hook || '',
                events: seedEvent ? [seedEvent] : [],
                timeSpan: seedTime,
            }));
        }
        await fs.write(digestPath, replaceDistillBlock(content, block));
    });

    // 协议 v2：摘要之外，继续回写人物/承诺/时间线/关系队列（权威数据）
    let backflow: Awaited<ReturnType<typeof applyDistillProtocolBackflow>> | null = null;
    const backflowErrors: string[] = [];
    if (record.protocol) {
        try {
            backflow = await applyDistillProtocolBackflow(
                app,
                fs,
                project,
                chapterKey,
                record.chapterNum,
                record.protocol,
            );
        } catch (error) {
            backflowErrors.push(error instanceof Error ? error.message : String(error));
        }
    }

    let backfillApplied = 0;
    let backfillSkipped = 0;
    let outlineApplied = 0;
    let outlineSkipped = 0;
    // 云笔协议 v2 没有 PH/OP 双向补写行（那是本仓 v1 扩展）；v2 只写本章摘要
    for (const item of record.protocol ? [] : collectBackfillTargets(record)) {
        // ① 相邻章剧情摘要（原有行为）
        const targetPath = await findChapterDigestPath(fs, project, item.targetChapter, `第${item.targetChapter}章`);
        if (!targetPath || !(await fs.exists(targetPath))) {
            backfillSkipped += 1;
        } else {
            const line = renderBackfillTarget(item);
            await withWriteLock(targetPath, async () => {
                const content = await fs.read(targetPath);
                const next = appendBackfillLine(content, line);
                if (next !== content) await fs.write(targetPath, next);
            });
            backfillApplied += 1;
        }

        // ② 相邻章大纲摘要 / 信息规划（切片3）：受管块追加，不改模板原有字段
        for (const spec of outlineFieldSpecs(item.field)) {
            const artifactPath = await findStepArtifact(fs, project, item.targetChapter, spec.suffix);
            if (!artifactPath) {
                outlineSkipped += 1;
                continue;
            }
            await withWriteLock(artifactPath, async () => {
                const content = await fs.read(artifactPath);
                const next = appendDistillField(content, spec.label, item.text);
                if (next !== content) await fs.write(artifactPath, next);
            });
            outlineApplied += 1;
        }
    }

    const protocolItems = record.protocol
        ? record.protocol.场景脚本列表.length
            + record.protocol.EL列表.length
            + record.protocol.PE列表.length
            + record.protocol.PI列表.length
            + record.protocol.CR列表.length
            + record.protocol.CF列表.length
            + record.protocol.T列表.length
            + record.protocol.OL列表.length
            + record.protocol.OLU列表.length
            + record.protocol.DT列表.length
            + record.protocol.DL列表.length
        : 0;
    return {
        digestPath,
        appliedItems: record.protocol
            ? protocolItems
            : record.lines.filter((line) => line.kind !== 'PH' && line.kind !== 'OP').length,
        backfillApplied,
        backfillSkipped,
        outlineApplied,
        outlineSkipped,
        characterApplied: backflow?.characterApplied,
        promiseApplied: backflow?.promiseApplied,
        timelineApplied: backflow?.timelineApplied,
        sceneVisitsApplied: backflow?.sceneVisitsApplied,
        relationshipApplied: backflow?.relationshipApplied,
        ...(backflowErrors.length > 0 ? { backflowErrors } : {}),
    };
}

/**
 * 补写字段 → 目标步骤文件的映射。
 *
 * 大纲摘要模板只有「结尾钩子」，信息规划模板有「开头承接/章末钩子」；
 * 统一用受管块追加，不依赖用户模板是否被改过。
 *
 * @param field - 补写字段（章尾悬念/章首承接）
 * @returns 目标文件后缀与字段名
 */
function outlineFieldSpecs(field: '章尾悬念' | '章首承接'): Array<{ suffix: string; label: string }> {
    if (field === '章尾悬念') {
        return [
            { suffix: '_大纲摘要.md', label: '章尾悬念' },
            { suffix: '_信息规划.md', label: '章末钩子' },
        ];
    }
    return [
        { suffix: '_大纲摘要.md', label: '章首承接' },
        { suffix: '_信息规划.md', label: '开头承接' },
    ];
}

/**
 * 找某章已有的步骤文件（大纲摘要/信息规划），按章号前缀匹配。
 *
 * @param fs - 文件端口
 * @param project - 项目路径
 * @param chapterNum - 目标章号
 * @param suffix - 文件名后缀（如 `_大纲摘要.md`）
 * @returns 文件路径或 null
 */
async function findStepArtifact(
    fs: FileSystemPort,
    project: string,
    chapterNum: number,
    suffix: string,
): Promise<string | null> {
    const root = `${project}/03-大纲与章节/步骤结果`;
    try {
        const files = await fs.listFiles(root);
        const prefix = `第${chapterNum}章`;
        const found = files.find((file) => file.name.startsWith(prefix) && file.name.endsWith(suffix));
        return found?.path ?? null;
    } catch {
        return null;
    }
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
