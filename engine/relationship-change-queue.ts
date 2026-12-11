/**
 * relationship-change-queue.ts — 协同写作关系变更待确认队列
 *
 * 协同守卫检测到的关系变化过去只进事实队列，永远不会写 `关系状态.md`。
 * 现在单独落一个待确认队列：用户确认后，下一次结算把队列合并进 V2 权威文件；
 * 未确认不写权威数据。
 */
import { App, TFile } from 'obsidian';
import { pjRelationChangeQueue } from '@/shared/paths';
import { ObsidianFileSystem, ObsidianVaultMeta } from '@/shared/file-system-port';
import { withWriteLock } from '@/shared/write-lock';
import { normalizeLedgerName } from './ledger/ledger-model';

/** 待确认关系变更 */
export interface PendingRelationshipChange {
    chapter: string;
    charA: string;
    charB: string;
    dimension: 'trust' | 'attraction' | 'fear' | 'resentment' | 'dependence';
    delta: number;
    reason: string;
    source: string;
}

const HEADER = `# 关系变更待确认\n\n> 协同写作检测到的关系变化；确认后在下一次结算写入 关系状态.md。\n\n| 章 | 角色A | 角色B | 维度 | 增量 | 原因 | 来源 |\n|---|---|---|---|---|---|---|\n`;

const DIMENSIONS = new Set(['trust', 'attraction', 'fear', 'resentment', 'dependence']);

/**
 * 解析队列表格
 *
 * @param content - 文件内容
 * @returns 变更列表
 */
export function parseRelationshipChangeQueue(content: string): PendingRelationshipChange[] {
    const rows: PendingRelationshipChange[] = [];
    for (const line of String(content ?? '').split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('|') || /^\|[\s:|-]+\|$/.test(trimmed)) continue;
        const cells = trimmed.split('|').slice(1, -1).map((cell) => cell.trim());
        if (cells.length < 6) continue;
        const dimension = cells[3].toLowerCase();
        if (!DIMENSIONS.has(dimension)) continue;
        const delta = Number.parseInt(cells[4].replace(/[^\d+-]/g, ''), 10);
        if (!Number.isFinite(delta)) continue;
        rows.push({
            chapter: cells[0],
            charA: cells[1],
            charB: cells[2],
            dimension: dimension as PendingRelationshipChange['dimension'],
            delta,
            reason: cells[5],
            source: cells[6] || 'co-writer',
        });
    }
    return rows;
}

/**
 * 追加关系变更（同章同关系同维度同原因幂等）
 *
 * @param app - Obsidian 应用
 * @param project - 项目
 * @param chapter - 章名
 * @param changes - 变更
 * @param source - 来源
 * @returns 新增行数
 */
export async function appendRelationshipChanges(
    app: App,
    project: string,
    chapter: string,
    changes: Array<Omit<PendingRelationshipChange, 'chapter' | 'source'>>,
    source = 'co-writer',
): Promise<number> {
    if (changes.length === 0) return 0;
    const path = pjRelationChangeQueue(project);
    const fs = new ObsidianFileSystem(app);
    const meta = new ObsidianVaultMeta(app);
    let appended = 0;

    await withWriteLock(path, async () => {
        const file = meta.getAbstractFileByPath(path);
        const content = file instanceof TFile ? await fs.read(path) : HEADER;
        const existing = new Set(parseRelationshipChangeQueue(content).map(keyOf));
        const rows: string[] = [];
        for (const change of changes) {
            const item: PendingRelationshipChange = { ...change, chapter, source };
            const key = keyOf(item);
            if (existing.has(key)) continue;
            existing.add(key);
            rows.push(formatRow(item));
            appended++;
        }
        if (rows.length === 0) return;
        const base = content.trimEnd();
        const next = base.startsWith('#') ? `${base}\n${rows.join('\n')}\n` : `${HEADER}${rows.join('\n')}\n`;
        if (!(file instanceof TFile)) {
            const dir = path.slice(0, path.lastIndexOf('/'));
            await fs.mkdir(dir).catch(() => {});
        }
        await fs.write(path, next);
    });
    return appended;
}

/**
 * 读取待确认变更
 *
 * @param app - Obsidian 应用
 * @param project - 项目
 * @returns 变更列表
 */
export async function loadPendingRelationshipChanges(app: App, project: string): Promise<PendingRelationshipChange[]> {
    const path = pjRelationChangeQueue(project);
    const fs = new ObsidianFileSystem(app);
    const meta = new ObsidianVaultMeta(app);
    const file = meta.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return [];
    try {
        return parseRelationshipChangeQueue(await fs.read(path));
    } catch {
        return [];
    }
}

/**
 * 消费队列（结算成功写入 V2 后清空；返回被消费的条目）
 *
 * 传 `applied` 时只移除这一批（按去重键）：结算在锁外读到队列后，
 * 期间协同可能又追加了新的变更，整表清空会把它们一并丢掉。
 *
 * @param app - Obsidian 应用
 * @param project - 项目
 * @param applied - 本次已写入权威文件的条目；省略时清空整队并返回全部
 * @returns 被消费的变更列表
 */
export async function consumePendingRelationshipChanges(
    app: App,
    project: string,
    applied?: readonly PendingRelationshipChange[],
): Promise<PendingRelationshipChange[]> {
    const path = pjRelationChangeQueue(project);
    const fs = new ObsidianFileSystem(app);
    // 读取与清空必须在同一把锁内：旧实现先在锁外 load、再在锁内清空，
    // 这中间 appendRelationshipChanges 追加的新变更会被一并清掉（静默丢失）。
    return withWriteLock(path, async (): Promise<PendingRelationshipChange[]> => {
        const changes = await loadPendingRelationshipChanges(app, project);
        if (changes.length === 0) return [];
        if (!applied) {
            await fs.write(path, HEADER);
            return changes;
        }
        const doneKeys = new Set(applied.map(keyOf));
        const remaining = changes.filter(change => !doneKeys.has(keyOf(change)));
        const consumed = changes.filter(change => doneKeys.has(keyOf(change)));
        await fs.write(
            path,
            remaining.length === 0
                ? HEADER
                : `${HEADER}${remaining.map(formatRow).join('\n')}\n`,
        );
        return consumed;
    });
}

/**
 * 队列去重键
 *
 * @param change - 变更
 * @returns 键
 */
function keyOf(change: PendingRelationshipChange): string {
    return [
        change.chapter,
        normalizeLedgerName(change.charA),
        normalizeLedgerName(change.charB),
        change.dimension,
        change.delta,
        normalizeLedgerName(change.reason),
    ].join('|');
}

/**
 * 格式化为表格行
 *
 * @param change - 变更
 * @returns Markdown 行
 */
function formatRow(change: PendingRelationshipChange): string {
    const delta = change.delta >= 0 ? `+${change.delta}` : String(change.delta);
    return `| ${change.chapter} | ${change.charA} | ${change.charB} | ${change.dimension} | ${delta} | ${change.reason} | ${change.source} |`;
}

/**
 * 把协同实体变化（A↔B + 文本）转成待确认关系变更。
 * 文本里只有定性描述时按关键词映射小增量。
 *
 * @param changes - 实体状态变化
 * @param chapter - 章名
 * @returns 关系变更
 */
export function entityChangesToRelationshipChanges(
    changes: Array<{ entityName?: string; newStatus?: string; entityType?: string }>,
    chapter: string,
): PendingRelationshipChange[] {
    const result: PendingRelationshipChange[] = [];
    for (const change of changes) {
        if (change.entityType !== 'relationship') continue;
        const name = String(change.entityName ?? '');
        const pair = name.split(/\s*(?:↔|<->|与|和)\s*/).filter(Boolean);
        if (pair.length < 2) continue;
        const text = String(change.newStatus ?? '');
        for (const item of qualitativeDeltas(text)) {
            result.push({
                chapter,
                charA: pair[0].trim(),
                charB: pair[1].trim(),
                dimension: item.dimension,
                delta: item.delta,
                reason: text.slice(0, 120) || '关系变化',
                source: 'co-writer',
            });
        }
    }
    return result;
}

/**
 * 定性描述 → 小增量（仅协同队列使用；显式 ±N 优先）
 *
 * @param text - 描述
 * @returns 维度增量
 */
export function qualitativeDeltas(text: string): Array<{ dimension: PendingRelationshipChange['dimension']; delta: number }> {
    // AR77 缺陷 205：两处修正
    //
    // 1. **累加而非取首个**。旧实现 `if (!result.some(...)) result.push(...)`
    //    让同一维度的后续增量被丢弃 —— 一句里同时出现两个信号时只认第一个。
    // 2. **去掉 else-if 链**。旧实现是互斥的，于是
    //    「他背叛了我，但后来我信任了他」只走 `resentment +6 / trust -5` 分支，
    //    「信任 +3」完全丢失，关系变化被单方面判为恶化。
    //
    // 现在：所有命中的信号都累加，正负抵消后反映净变化。
    const acc = new Map<PendingRelationshipChange['dimension'], number>();
    const add = (dimension: PendingRelationshipChange['dimension'], delta: number): void => {
        acc.set(dimension, (acc.get(dimension) ?? 0) + delta);
    };

    if (/决裂|背叛|仇恨|反目/.test(text)) {
        add('resentment', 6);
        add('trust', -5);
    }
    if (/敌对|冲突|怀疑|争执/.test(text)) {
        add('trust', -3);
        add('resentment', 2);
    }
    if (/师徒|拜师|收徒|传功|指点/.test(text)) {
        add('trust', 2);
    }
    if (/信任|亲近|结盟|并肩|相救|帮助/.test(text)) {
        add('trust', 3);
    }
    if (/恐惧|威胁|压迫|畏惧/.test(text)) add('fear', 3);
    if (/爱慕|心动|吸引|倾心/.test(text)) add('attraction', 3);
    if (/依赖|依靠|离不开/.test(text)) add('dependence', 3);

    // 净增量为 0 的维度不输出（正负抵消）
    return [...acc.entries()]
        .filter(([, delta]) => delta !== 0)
        .map(([dimension, delta]) => ({ dimension, delta }));
}
