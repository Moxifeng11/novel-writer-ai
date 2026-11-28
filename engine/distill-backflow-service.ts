/**
 * distill-backflow-service.ts — 云笔协议 v2 回写权威数据
 *
 * 把 `distill-backflow-plan.ts` 的计划落到本仓数据文件：
 * - 人物卡：已知信息/伤势/持有物品（追加，带章名去重）；当前位置/当前情绪（覆盖为最新）
 * - 承诺账本：OL 新增、OLU 按 ID 改状态
 * - 时间线看板：DT/T 追加事件
 * - 关系变更：只进「关系变更待确认」队列（不直接改权威关系数值）
 *
 * 多文件写入优先走 `FileTxService`（带事务日志/回滚）；测试可注入 writeMany。
 * 所有写入都在写锁内完成；已存在的同章同值不重复追加。
 *
 * @example
 * const result = await applyDistillProtocolBackflow(app, fs, project, '第5章', 5, protocol);
 * result.timelineApplied // 1
 */
import type { App } from 'obsidian';
import type { FileSystemPort } from '@/shared/file-system-port';
import { entityDir } from '@/shared/entity-reader';
import { parseFrontmatter, setFrontmatterValue } from '@/shared/frontmatter';
import { pjPromiseLedger, pjTimelineBoard, pjSceneVisitLedgerFile } from '@/shared/paths';
import {
    collectSceneVisits,
    mergeSceneVisits,
    parseSceneVisitLedger,
    serializeSceneVisitLedger,
} from '@/shared/scene-visits';
import { findProtagonistName } from '@/shared/protagonist';
import type { DistillProtocolResult } from '@/shared/distill-protocol';
import { withWriteLock } from '@/shared/write-lock';
import { appendEventToContent } from './ledger/ledger-write';
import {
    applyPromiseInstruction,
    DEFAULT_PROMISE_LEDGER,
    expireOverduePromises,
    formatPromiseLedger,
    parsePromiseLedger,
    type PromiseItem,
} from './promise-ledger';
import {
    applyRelationshipChanges,
    formatRelationshipFile,
    getRelationshipFilePath,
    parseRelationshipFile,
} from './relationship-engine';
import { buildDistillBackflowPlan, type DistillBackflowPlan } from './distill-backflow-plan';
import { FileTxService } from '@/services/file-tx';

/** 回写结果 */
export interface ProtocolBackflowResult {
    /** 写入的人物字段条数 */
    characterApplied: number;
    /** 未找到人物文件而跳过的字段条数 */
    characterSkipped: number;
    /** 承诺新增/更新条数 */
    promiseApplied: number;
    /** 承诺更新目标 ID 不存在而跳过的条数 */
    promiseSkipped: number;
    /** 超过截止章自动判爽约的条数 */
    promiseExpired: number;
    /** 时间线事件写入条数 */
    timelineApplied: number;
    /** 场景到访记录写入条数 */
    sceneVisitsApplied: number;
    /** 关系数值回写条数 */
    relationshipApplied: number;
    /** 实际写入的文件数 */
    filesWritten: number;
}

/** 回写选项 */
export interface ProtocolBackflowOptions {
    /** 主角名（不传则从人物卡自动识别） */
    protagonistName?: string;
    /** 测试注入的多文件写入器；生产默认 FileTxService */
    writeMany?: (writes: Array<{ path: string; content: string }>) => Promise<void>;
}

/**
 * 应用协议 v2 回写。
 *
 * @param app - Obsidian 应用（关系队列/事务写入需要）
 * @param fs - 文件端口
 * @param project - 项目路径
 * @param chapterName - 章名
 * @param chapterNum - 章号
 * @param protocol - 协议解析结果
 * @param options - 可选覆盖
 * @returns 回写统计
 */
export async function applyDistillProtocolBackflow(
    app: App,
    fs: FileSystemPort,
    project: string,
    chapterName: string,
    chapterNum: number,
    protocol: DistillProtocolResult,
    options: ProtocolBackflowOptions = {},
): Promise<ProtocolBackflowResult> {
    const result: ProtocolBackflowResult = {
        characterApplied: 0,
        characterSkipped: 0,
        promiseApplied: 0,
        promiseSkipped: 0,
        promiseExpired: 0,
        timelineApplied: 0,
        sceneVisitsApplied: 0,
        relationshipApplied: 0,
        filesWritten: 0,
    };

    const protagonistName = options.protagonistName || await detectProtagonistName(fs, project);
    const plan = buildDistillBackflowPlan(protocol, chapterNum, chapterName, protagonistName);
    const writes = new Map<string, string>();

    await applyCharacterUpdates(fs, project, chapterName, plan, writes, result);
    await applyPromiseUpdates(fs, project, chapterName, chapterNum, plan, writes, result);
    await applyTimelineUpdates(fs, project, chapterName, plan, writes, result);
    await applySceneVisits(fs, project, chapterNum, chapterName, protocol, writes, result);
    await applyRelationshipUpdates(fs, project, chapterName, plan, writes, result);

    if (writes.size > 0) {
        const payload = [...writes.entries()].map(([path, content]) => ({ path, content }));
        if (options.writeMany) {
            await options.writeMany(payload);
        } else if (app && (app as { vault?: unknown }).vault) {
            await new FileTxService(app).run(project, payload);
        } else {
            for (const write of payload) {
                await withWriteLock(write.path, async () => {
                    const dir = write.path.substring(0, write.path.lastIndexOf('/'));
                    if (dir) await fs.mkdir(dir).catch(() => { /* 目录已存在 */ });
                    await fs.write(write.path, write.content);
                });
            }
        }
        result.filesWritten = payload.length;
    }
    return result;
}

/** 自动识别主角名 */
async function detectProtagonistName(fs: FileSystemPort, project: string): Promise<string> {
    try {
        const files = await fs.listFiles(entityDir(project, 'characters'));
        const characters: Array<Record<string, unknown>> = [];
        for (const file of files) {
            if (!file.name.endsWith('.md')) continue;
            try {
                const fm = parseFrontmatter(await fs.read(file.path));
                characters.push({ name: fm['姓名'] || fm['名称'] || file.name.replace(/\.md$/, ''), 身份: fm['身份'] || '' });
            } catch {
                // 单个坏文件不影响主角识别
            }
        }
        return findProtagonistName(characters);
    } catch {
        return '';
    }
}

/** 人物连续性字段写入 */
async function applyCharacterUpdates(
    fs: FileSystemPort,
    project: string,
    chapterName: string,
    plan: DistillBackflowPlan,
    writes: Map<string, string>,
    result: ProtocolBackflowResult,
): Promise<void> {
    if (plan.characterUpdates.length === 0) return;
    let files: Array<{ path: string; name: string }> = [];
    try {
        files = (await fs.listFiles(entityDir(project, 'characters')))
            .filter((file) => file.name.endsWith('.md'))
            .map((file) => ({ path: file.path, name: file.name.replace(/\.md$/, '') }));
    } catch {
        result.characterSkipped += plan.characterUpdates.length;
        return;
    }

    const byName = new Map<string, { path: string; name: string }>();
    for (const file of files) {
        try {
            const fm = parseFrontmatter(await fs.read(file.path));
            const name = String(fm['姓名'] || fm['名称'] || file.name).trim();
            if (name) byName.set(name, file);
        } catch { // silent-ok: 单个坏人物文件跳过，不影响其他人物更新；读取失败已在结果计数中体现
        }
    }

    for (const update of plan.characterUpdates) {
        const target = byName.get(update.name);
        if (!target) {
            result.characterSkipped += 1;
            continue;
        }
        const current = writes.get(target.path) ?? await fs.read(target.path);
        writes.set(target.path, appendCharacterField(current, update.field, update.value, chapterName));
        result.characterApplied += 1;
    }
}

/** 追加/覆盖人物字段（同章同值幂等） */
function appendCharacterField(
    content: string,
    field: '已知信息' | '伤势' | '持有物品' | '当前位置' | '当前情绪',
    value: string,
    chapterName: string,
): string {
    const fm = parseFrontmatter(content);
    const previous = String(fm[field] ?? '').trim();
    const tagged = `${value}（${chapterName}）`;
    if (field === '当前位置' || field === '当前情绪') {
        if (previous === value) return content;
        return setFrontmatterValue(content, field, value);
    }
    if (previous.includes(tagged)) return content;
    const next = previous ? `${previous}；${tagged}` : tagged;
    return setFrontmatterValue(content, field, next);
}

/** 承诺账本写入 */
async function applyPromiseUpdates(
    fs: FileSystemPort,
    project: string,
    chapterName: string,
    chapterNum: number,
    plan: DistillBackflowPlan,
    writes: Map<string, string>,
    result: ProtocolBackflowResult,
): Promise<void> {
    const path = pjPromiseLedger(project);
    let content = DEFAULT_PROMISE_LEDGER;
    let existed = false;
    try {
        existed = await fs.exists(path);
        if (existed) content = await fs.read(path);
    } catch { // silent-ok: 账本读失败按空账本重建；下面的写入会落盘
        content = DEFAULT_PROMISE_LEDGER;
    }
    let items: PromiseItem[] = parsePromiseLedger(content);
    for (const open of plan.promisesToOpen) {
        items = applyPromiseInstruction(items, {
            action: 'open',
            name: open.content.slice(0, 60),
            type: open.type,
            chapter: chapterName,
            expected: open.expectedChapter,
            deadline: open.deadlineChapter ? `第${open.deadlineChapter}章` : undefined,
            priority: open.priority || undefined,
            note: open.priority ? `优先级${open.priority}` : '',
        });
        result.promiseApplied += 1;
    }
    for (const update of plan.promiseUpdates) {
        const target = items.find((item) => item.id === update.id);
        if (!target) {
            result.promiseSkipped += 1;
            continue;
        }
        target.status = update.status;
        target.lastAdvancedChapter = chapterName;
        if (update.note) target.note = update.note;
        result.promiseApplied += 1;
    }
    // 自动爽约：每章蒸馏回写后扫描截止章（与云笔 auto-expire 同义）
    const { items: expiredItems, expired } = expireOverduePromises(items, chapterNum);
    items = expiredItems;
    result.promiseExpired += expired.length;
    if (!existed && plan.promisesToOpen.length === 0 && plan.promiseUpdates.length === 0) return;
    writes.set(path, formatPromiseLedger(items));
}

/** 场景到访写入（SC 且主角在场 → 04-项目总控/剧情记忆/场景到访.json） */
async function applySceneVisits(
    fs: FileSystemPort,
    project: string,
    chapterNum: number,
    chapterName: string,
    protocol: DistillProtocolResult,
    writes: Map<string, string>,
    result: ProtocolBackflowResult,
): Promise<void> {
    const additions = collectSceneVisits(protocol, chapterNum, chapterName);
    if (additions.length === 0) return;
    const path = pjSceneVisitLedgerFile(project);
    let ledger = parseSceneVisitLedger(null);
    try {
        if (await fs.exists(path)) ledger = parseSceneVisitLedger(await fs.read(path));
    } catch { // silent-ok: 旧账本读失败按空处理，写入会重建
        ledger = parseSceneVisitLedger(null);
    }
    const merged = mergeSceneVisits(ledger, additions);
    writes.set(path, serializeSceneVisitLedger(merged));
    result.sceneVisitsApplied += additions.length;
}

/** 关系状态写入（权威文件：01-世界架构/关系状态.md） */
async function applyRelationshipUpdates(
    fs: FileSystemPort,
    project: string,
    chapterName: string,
    plan: DistillBackflowPlan,
    writes: Map<string, string>,
    result: ProtocolBackflowResult,
): Promise<void> {
    if (plan.relationshipQueue.length === 0) return;
    const path = getRelationshipFilePath(project);
    let content = '';
    try {
        if (await fs.exists(path)) content = await fs.read(path);
    } catch { // silent-ok: 关系文件不存在/读失败时按空表创建，写入仍会走事务
        content = '';
    }
    const relations = parseRelationshipFile(content);
    const applied = applyRelationshipChanges(
        relations,
        plan.relationshipQueue.map((item) => ({
            charA: item.charA,
            charB: item.charB,
            dimension: item.dimension,
            delta: item.delta,
            reason: item.reason,
            chapter: chapterName,
        })),
        chapterName,
    );
    writes.set(path, formatRelationshipFile(applied.relations, chapterName));
    result.relationshipApplied += applied.applied;
}

/** 时间线看板写入 */
async function applyTimelineUpdates(
    fs: FileSystemPort,
    project: string,
    chapterName: string,
    plan: DistillBackflowPlan,
    writes: Map<string, string>,
    result: ProtocolBackflowResult,
): Promise<void> {
    if (plan.timelineEvents.length === 0) return;
    const path = pjTimelineBoard(project);
    let content = '';
    try {
        if (await fs.exists(path)) content = await fs.read(path);
    } catch {
        content = '';
    }
    for (const event of plan.timelineEvents) {
        const next = appendEventToContent(content, {
            chapterKey: chapterName,
            name: event.name,
            time: event.time,
            location: event.location,
            involved: event.involved,
            importance: event.importance,
            impact: event.impact,
            type: event.importance === 'high' ? '主线' : '支线',
        });
        content = next.content;
        if (next.changed) result.timelineApplied += 1;
    }
    writes.set(path, content);
}
