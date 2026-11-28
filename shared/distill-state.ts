/**
 * distill-state.ts — 章节蒸馏状态（正文哈希 + 状态机 + 过时判定）
 *
 * 云笔运行时在章节上维护 `蒸馏状态` / `正文快照哈希` / `蒸馏时间`，
 * 用 `${章节ID}_${正文哈希}_${模型}` 做幂等。本仓没有服务端章节表，
 * 用正文同目录的 `.蒸馏状态.json` 承载同一职责。
 *
 * 纯数据层：不读盘、不调用模型。
 *
 * @example
 * const state = parseDistillState(raw);
 * isDistillFresh(state, hashContent(body)) // 正文没变且已成功
 */
import { hashContent } from './versioned-registry';

/** 状态文件结构版本 */
export const DISTILL_STATE_VERSION = 1;

/** 蒸馏状态 */
export type DistillStateStatus =
    /** 待蒸馏（尚无结果） */
    | 'pending'
    /** 正在调用模型 */
    | 'processing'
    /** 已完成（有结果侧车） */
    | 'done'
    /** 失败（模型错误/输出不完整） */
    | 'failed';

/** 章节蒸馏状态文件 */
export interface DistillState {
    version: number;
    chapterName: string;
    chapterNum: number;
    /** 正文哈希（FNV-1a 十六进制） */
    bodyHash: string;
    status: DistillStateStatus;
    /** 使用的模型（default 表示项目默认） */
    model?: string;
    /** 协议版本（当前 2） */
    protocolVersion?: number;
    startedAt?: string;
    finishedAt?: string;
    /** 失败原因 */
    error?: string;
    /** 回写权威数据的时间（writeback 模式） */
    appliedAt?: string;
}

/**
 * 解析状态文件。坏 JSON / 缺关键字段返回 null。
 *
 * @param raw - 文件原文
 * @returns 状态或 null
 * @example
 * parseDistillState('not-json') // null
 */
export function parseDistillState(raw: string | null | undefined): DistillState | null {
    if (!raw) return null;
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch { // silent-ok: 坏 JSON 视为无状态，由批量扫描重新判定
        return null;
    }
    if (!parsed || typeof parsed !== 'object') return null;
    const source = parsed as Record<string, unknown>;
    const status = source.status;
    if (!['pending', 'processing', 'done', 'failed'].includes(String(status))) return null;
    const chapterNum = Number(source.chapterNum);
    return {
        version: DISTILL_STATE_VERSION,
        chapterName: typeof source.chapterName === 'string' ? source.chapterName : '',
        chapterNum: Number.isFinite(chapterNum) ? chapterNum : 0,
        bodyHash: typeof source.bodyHash === 'string' ? source.bodyHash : '',
        status: status as DistillStateStatus,
        ...(typeof source.model === 'string' ? { model: source.model } : {}),
        ...(Number.isFinite(Number(source.protocolVersion)) ? { protocolVersion: Number(source.protocolVersion) } : {}),
        ...(typeof source.startedAt === 'string' ? { startedAt: source.startedAt } : {}),
        ...(typeof source.finishedAt === 'string' ? { finishedAt: source.finishedAt } : {}),
        ...(typeof source.error === 'string' ? { error: source.error } : {}),
        ...(typeof source.appliedAt === 'string' ? { appliedAt: source.appliedAt } : {}),
    };
}

/**
 * 序列化状态文件（2 空格缩进 + 末尾换行）。
 *
 * @param state - 状态
 * @returns JSON 文本
 * @example
 * serializeDistillState(state).endsWith('\n') // true
 */
export function serializeDistillState(state: DistillState): string {
    return `${JSON.stringify({ ...state, version: DISTILL_STATE_VERSION }, null, 2)}\n`;
}

/**
 * 正文哈希：剥离 frontmatter 后取 FNV-1a。
 *
 * 自动蒸馏与批量扫描都用这一口径，保证「同正文」判定一致。
 *
 * @param content - 正文文件全文（可含 frontmatter）
 * @returns 哈希（8 位十六进制）
 * @example
 * distillBodyHash('---\n章: 第1章\n---\n正文') === distillBodyHash('正文') // 可能不同：标题行仍在
 */
export function distillBodyHash(content: string): string {
    const body = String(content ?? '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
    return hashContent(body);
}

/**
 * 判定「当前正文的蒸馏结果是否可直接复用」。
 *
 * @param state - 已有状态（可为 null）
 * @param bodyHash - 当前正文哈希
 * @returns 是否新鲜（done 且哈希一致）
 * @example
 * isDistillFresh({ ...state, status: 'done', bodyHash: 'abc' }, 'abc') // true
 */
export function isDistillFresh(state: DistillState | null, bodyHash: string): boolean {
    return Boolean(state && state.status === 'done' && state.bodyHash === bodyHash);
}

/**
 * 判定「processing 是否已超时」（进程崩溃/插件重载后不应永久占用）。
 *
 * @param state - 状态
 * @param now - 当前时间戳
 * @param timeoutMs - 超时阈值（默认 15 分钟）
 * @returns 是否可重新领取
 * @example
 * isDistillProcessingExpired({ ...state, status: 'processing', startedAt: '2000-01-01T00:00:00Z' }) // true
 */
export function isDistillProcessingExpired(state: DistillState | null, now = Date.now(), timeoutMs = 15 * 60_000): boolean {
    if (!state || state.status !== 'processing') return false;
    const started = Date.parse(state.startedAt || '');
    if (!Number.isFinite(started)) return true;
    return now - started > timeoutMs;
}
