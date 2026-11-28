/**
 * scene-visits.ts — 场景到访账本（SC → 地图消费链）
 *
 * 云笔的 GEO 地图把每个地点变成可展示节点，并在 `地图内容.访问记录` 里记录：
 * - `来源=outline`、`状态=已规划`：大纲阶段计划到访
 * - `来源=distill`、`状态=已来过`：正文蒸馏确认主角实际到访
 *
 * 本仓用项目级 JSON 承载同一语义，供地图视图与正文上下文消费。
 * 纯数据层：不读盘、不调用模型。
 *
 * @example
 * const ledger = mergeSceneVisits(parseSceneVisitLedger(raw), collectSceneVisits(protocol, 3, '第3章'));
 * formatSceneVisitsForPrompt(ledger, 4)
 */
import type { DistillProtocolResult } from './distill-protocol';

/** 账本版本 */
export const SCENE_VISIT_LEDGER_VERSION = 1;

/** 单条到访记录 */
export interface SceneVisitRecord {
    chapter: number;
    chapterName: string;
    location: string;
    source: 'distill' | 'outline';
    status: 'visited' | 'planned';
    /** ISO 时间（distill 实际到访） */
    at?: string;
    /** 该场在场人物（地图「相关要素」用；旧账本允许缺失） */
    characters?: string[];
}

/** 项目级到访账本 */
export interface SceneVisitLedger {
    version: number;
    records: SceneVisitRecord[];
}

/**
 * 解析到访账本；坏 JSON / 缺字段降级为空账本。
 *
 * @param raw - 文件原文
 * @returns 账本
 * @example
 * parseSceneVisitLedger('not-json').records.length // 0
 */
export function parseSceneVisitLedger(raw: string | null | undefined): SceneVisitLedger {
    const empty: SceneVisitLedger = { version: SCENE_VISIT_LEDGER_VERSION, records: [] };
    if (!raw) return empty;
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch { // silent-ok: 坏账本按空处理，扫描/地图仍可用
        return empty;
    }
    if (!parsed || typeof parsed !== 'object') return empty;
    const source = parsed as { records?: unknown };
    const records: SceneVisitRecord[] = [];
    for (const item of Array.isArray(source.records) ? source.records : []) {
        if (!item || typeof item !== 'object') continue;
        const record = item as Record<string, unknown>;
        const chapter = Number(record.chapter);
        const location = typeof record.location === 'string' ? record.location.trim() : '';
        if (!Number.isFinite(chapter) || chapter <= 0 || !location) continue;
        const status = record.status === 'planned' ? 'planned' : 'visited';
        const visitSource = record.source === 'outline' ? 'outline' : 'distill';
        const characters = normalizeCharacters(record.characters);
        records.push({
            chapter: Math.floor(chapter),
            chapterName: typeof record.chapterName === 'string' ? record.chapterName : `第${chapter}章`,
            location,
            source: visitSource,
            status,
            ...(typeof record.at === 'string' ? { at: record.at } : {}),
            ...(characters.length > 0 ? { characters } : {}),
        });
    }
    return { version: SCENE_VISIT_LEDGER_VERSION, records: dedupe(records) };
}

/**
 * 序列化到访账本。
 *
 * @param ledger - 账本
 * @returns JSON 文本
 * @example
 * serializeSceneVisitLedger({ version: 1, records: [] }).endsWith('\n') // true
 */
export function serializeSceneVisitLedger(ledger: SceneVisitLedger): string {
    return `${JSON.stringify({ version: SCENE_VISIT_LEDGER_VERSION, records: [...ledger.records].sort(compareRecord) }, null, 2)}\n`;
}

/**
 * 合并新记录（同章/同地点/同来源/同状态幂等）。
 *
 * @param ledger - 原账本
 * @param additions - 新记录
 * @returns 新账本
 * @example
 * mergeSceneVisits(parseSceneVisitLedger(null), [{ chapter: 1, chapterName: '第1章', location: '山门', source: 'distill', status: 'visited' }]).records.length // 1
 */
export function mergeSceneVisits(ledger: SceneVisitLedger, additions: SceneVisitRecord[]): SceneVisitLedger {
    return { version: SCENE_VISIT_LEDGER_VERSION, records: dedupe([...ledger.records, ...additions]) };
}

/**
 * 从云笔协议结果提取实际到访（SC 且主角在场=1）。
 *
 * @param protocol - 协议解析结果
 * @param chapterNum - 章号
 * @param chapterName - 章名
 * @param at - ISO 时间
 * @returns 到访记录
 * @example
 * collectSceneVisits(parseDistillProtocol(raw), 3, '第3章').length // 2
 */
export function collectSceneVisits(
    protocol: DistillProtocolResult,
    chapterNum: number,
    chapterName: string,
    at = new Date().toISOString(),
): SceneVisitRecord[] {
    if (!Number.isFinite(chapterNum) || chapterNum <= 0) return [];
    const out: SceneVisitRecord[] = [];
    for (const scene of protocol.场景脚本列表) {
        const location = String(scene.地点 ?? '').trim();
        if (!location || scene.主角是否在场 !== 1) continue;
        const characters = normalizeCharacters(scene.人物);
        out.push({
            chapter: Math.floor(chapterNum),
            chapterName,
            location,
            source: 'distill',
            status: 'visited',
            at,
            ...(characters.length > 0 ? { characters } : {}),
        });
    }
    return dedupe(out);
}

/** 大纲里的一个场景（计划到访输入） */
export interface PlannedSceneInput {
    location: string;
    characters?: string[];
}

/**
 * 从大纲/Scene展开提取计划到访（`来源=outline / 状态=已规划`）。
 *
 * @param chapterNum - 章号
 * @param chapterName - 章名
 * @param scenes - 场景列表
 * @returns 到访记录（同章同地点合并，人物取并集）
 * @example
 * collectPlannedVisits(3, '第3章', [{ location: '山门', characters: ['林昭'] }]).length // 1
 */
export function collectPlannedVisits(
    chapterNum: number,
    chapterName: string,
    scenes: readonly PlannedSceneInput[],
): SceneVisitRecord[] {
    if (!Number.isFinite(chapterNum) || chapterNum <= 0) return [];
    const byLocation = new Map<string, SceneVisitRecord>();
    for (const scene of scenes) {
        const location = normalizeLocationName(scene.location);
        if (!location) continue;
        const characters = normalizeCharacters(scene.characters);
        const previous = byLocation.get(location);
        if (previous) {
            previous.characters = unionCharacters(previous.characters, characters);
            continue;
        }
        byLocation.set(location, {
            chapter: Math.floor(chapterNum),
            chapterName: chapterName || `第${chapterNum}章`,
            location,
            source: 'outline',
            status: 'planned',
            ...(characters.length > 0 ? { characters } : {}),
        });
    }
    return [...byLocation.values()];
}

/**
 * 解析一个 `*_Scene展开.md` 文件为计划到访。
 *
 * 支持 `location:` / `地点:` 与 `characters:` / `人物:`；章号从路径里的 `第N章` 取。
 * 文件没有场景标题时按全文的 location 行兜底。
 *
 * @param path - 文件路径（须含 `第N章`）
 * @param content - 文件正文
 * @returns 计划到访记录；无法识别章号时返回空数组
 * @example
 * parseScenePlanFile('项目/03-大纲与章节/步骤结果/第1卷/第2章/第2章_Scene展开.md', raw)
 */
export function parseScenePlanFile(path: string, content: string): SceneVisitRecord[] {
    const chapterNum = chapterNumberFromPath(path);
    if (!chapterNum) return [];
    const chapterName = chapterNameFromPath(path, chapterNum);
    return collectPlannedVisits(chapterNum, chapterName, parsePlannedScenes(content));
}

/**
 * 用新扫描结果整体替换账本里的 outline 计划（手动改大纲后不残留旧计划）。
 *
 * @param ledger - 原账本
 * @param planned - 全量计划到访
 * @returns 新账本
 * @example
 * replaceOutlineVisits(ledger, [])
 */
export function replaceOutlineVisits(ledger: SceneVisitLedger, planned: readonly SceneVisitRecord[]): SceneVisitLedger {
    return {
        version: SCENE_VISIT_LEDGER_VERSION,
        records: dedupe([...ledger.records.filter((record) => record.source !== 'outline'), ...planned]),
    };
}

/**
 * 只替换某一章的 outline 计划（单章 Scene展开落盘时用）。
 *
 * @param ledger - 原账本
 * @param chapterNum - 章号
 * @param planned - 本章计划到访
 * @returns 新账本
 * @example
 * replaceOutlineVisitsForChapter(ledger, 3, planned)
 */
export function replaceOutlineVisitsForChapter(
    ledger: SceneVisitLedger,
    chapterNum: number,
    planned: readonly SceneVisitRecord[],
): SceneVisitLedger {
    const kept = ledger.records.filter(
        (record) => record.source !== 'outline' || record.chapter !== chapterNum,
    );
    return { version: SCENE_VISIT_LEDGER_VERSION, records: dedupe([...kept, ...planned]) };
}

/**
 * 渲染「计划到访」提示词片段（当前章 + 下一章）。
 *
 * @param ledger - 账本
 * @param currentChapter - 当前章号
 * @returns 提示词片段；无计划时返回空串
 * @example
 * formatPlannedVisitsForPrompt(ledger, 3) // '【地图计划】...'
 */
export function formatPlannedVisitsForPrompt(ledger: SceneVisitLedger, currentChapter: number): string {
    const byChapter = new Map<number, Set<string>>();
    for (const record of ledger.records) {
        if (record.status !== 'planned') continue;
        if (record.chapter < currentChapter || record.chapter > currentChapter + 1) continue;
        const locations = byChapter.get(record.chapter) ?? new Set<string>();
        locations.add(record.location);
        byChapter.set(record.chapter, locations);
    }
    if (byChapter.size === 0) return '';
    const rows = [...byChapter.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([chapter, locations]) => `- 第${chapter}章：${[...locations].slice(0, 8).join('、')}`);
    return ['【地图计划（大纲安排，供空间连续性参考）】', ...rows].join('\n');
}

/**
 * 汇总每个地点的到访章（按章号升序）。
 *
 * @param ledger - 账本
 * @returns 地点 → 章节列表
 * @example
 * visitsByLocation(ledger).get('山门')?.visited // [1, 3]
 */
export function visitsByLocation(ledger: SceneVisitLedger): Map<string, { visited: number[]; planned: number[] }> {
    const map = new Map<string, { visited: number[]; planned: number[] }>();
    for (const record of ledger.records) {
        const target = map.get(record.location) ?? { visited: [], planned: [] };
        const list = record.status === 'planned' ? target.planned : target.visited;
        if (!list.includes(record.chapter)) list.push(record.chapter);
        map.set(record.location, target);
    }
    for (const value of map.values()) {
        value.visited.sort((a, b) => a - b);
        value.planned.sort((a, b) => a - b);
    }
    return map;
}

/**
 * 渲染正文上下文用的地点到访摘要（只取当前章之前的最近到访）。
 *
 * @param ledger - 账本
 * @param currentChapter - 当前章号
 * @param limit - 地点上限
 * @returns 提示词片段；没有记录时返回空串
 * @example
 * formatSceneVisitsForPrompt(ledger, 5) // '【地图到访】...'
 */
export function formatSceneVisitsForPrompt(ledger: SceneVisitLedger, currentChapter: number, limit = 12): string {
    const latest = new Map<string, number>();
    for (const record of ledger.records) {
        if (record.status !== 'visited' || record.chapter >= currentChapter) continue;
        const previous = latest.get(record.location) ?? 0;
        if (record.chapter > previous) latest.set(record.location, record.chapter);
    }
    if (latest.size === 0) return '';
    const rows = [...latest.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map(([location, chapter]) => `- ${location}（最近到访：第${chapter}章）`);
    return ['【地图到访（主角实际去过；写作时保持空间连续性）】', ...rows].join('\n');
}

/** 解析 Scene展开 里的场景（location/characters 行；无标题时全文兜底） */
function parsePlannedScenes(content: string): PlannedSceneInput[] {
    const scenes: PlannedSceneInput[] = [];
    let current: PlannedSceneInput | null = null;
    const flush = (): void => {
        if (current && current.location) scenes.push(current);
        current = null;
    };
    for (const raw of content.split(/\r?\n/)) {
        const line = raw.trim();
        if (/^#{2,4}\s*场景/.test(line)) {
            flush();
            current = { location: '', characters: [] };
            continue;
        }
        const match = line.match(/^(location|地点|characters|人物)\s*[:：]\s*(.*)$/i);
        if (!match) continue;
        if (!current) current = { location: '', characters: [] };
        if (match[1].toLowerCase() === 'location' || match[1] === '地点') {
            current.location = normalizeLocationName(match[2]);
        } else {
            current.characters = normalizeCharacters(match[2]);
        }
    }
    flush();
    return scenes;
}

/**
 * `[[山门|外门]]` / `山门（外门）` → 可读地点名。
 *
 * @param value - 原始地点值（可能是 wiki-link/数组元素/带引号文本）
 * @returns 去壳后的地点名；非字符串返回空串
 * @example
 * normalizeLocationName('[[山门|外门]]') // '山门'
 */
export function normalizeLocationName(value: unknown): string {
    if (typeof value !== 'string') return '';
    return value
        .replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, '$1')
        .replace(/^[-*]\s*/, '')
        .replace(/[`"“”']/g, '')
        .trim();
}

/** 人物串/数组 → 去重人物名（去掉「无」与空项） */
function normalizeCharacters(value: unknown): string[] {
    const raw: string[] = Array.isArray(value)
        ? value.map((item) => String(item))
        : typeof value === 'string'
            ? value.split(/[,，、;；/|]/)
            : [];
    const out: string[] = [];
    for (const item of raw) {
        const name = normalizeLocationName(item);
        if (!name || name === '无' || name === '（无）' || name === '(无)') continue;
        if (!out.includes(name)) out.push(name);
    }
    return out;
}

/** 人物并集 */
function unionCharacters(a?: readonly string[], b?: readonly string[]): string[] {
    const out: string[] = [];
    for (const name of [...(a ?? []), ...(b ?? [])]) {
        if (!out.includes(name)) out.push(name);
    }
    return out;
}

/** 路径中最后一个 `第N章` → 章号 */
function chapterNumberFromPath(path: string): number {
    const matches = [...path.matchAll(/第(\d+)章/g)];
    if (matches.length === 0) return 0;
    return parseInt(matches[matches.length - 1][1], 10);
}

/** `第2章_雾中山门_Scene展开.md` → `第2章_雾中山门` */
function chapterNameFromPath(path: string, chapterNum: number): string {
    const base = path.split('/').pop()?.replace(/\.md$/i, '') ?? '';
    const name = base.replace(/_?Scene展开$/i, '').trim();
    return name || `第${chapterNum}章`;
}

/** 去重（同章/地点/来源/状态保留最新 at，人物取并集） */
function dedupe(records: SceneVisitRecord[]): SceneVisitRecord[] {
    const map = new Map<string, SceneVisitRecord>();
    for (const record of records) {
        const key = `${record.chapter}|${record.location}|${record.source}|${record.status}`;
        const previous = map.get(key);
        if (!previous) {
            map.set(key, record);
            continue;
        }
        const latest = String(record.at || '') >= String(previous.at || '') ? record : previous;
        const characters = unionCharacters(previous.characters, record.characters);
        map.set(key, { ...latest, ...(characters.length > 0 ? { characters } : {}) });
    }
    return [...map.values()].sort(compareRecord);
}

/** 章号 → 地点 */
function compareRecord(a: SceneVisitRecord, b: SceneVisitRecord): number {
    if (a.chapter !== b.chapter) return a.chapter - b.chapter;
    return a.location.localeCompare(b.location);
}
