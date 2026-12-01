/**
 * assertion-store.ts — 断言库的读写与增量合并
 *
 * 三条硬规则（本项目踩过的坑，务必保持）：
 *  1. **区分「文件不存在」与「读取失败」**：不存在 = 首次运行，可写空；
 *     读取失败 = 数据可能还在，**绝不能**用空数组覆盖（否则丢历史断言）。
 *  2. **写入走临时文件 + rename**：中途崩溃不会留下半截 JSON。
 *  3. **读—改—写持锁**：并发结算会丢条目（与章节摘要索引同一类问题）。
 */

import type { FileSystemPort } from '@/shared/file-system-port';
import { pjAssertionsFile, pjConsistencyDir } from '@/shared/paths';
import { withWriteLock } from '@/shared/write-lock';
import { mergeAssertions } from './assertion-extract';
import type { FactAssertion } from './assertion-model';

/** 断言库文件格式 */
export interface PersistedAssertions {
    /** 格式版本，便于后续迁移 */
    version: number;
    /** 最后更新时间（ISO） */
    updatedAt: string;
    /** 断言列表 */
    assertions: FactAssertion[];
}

/** 当前格式版本 */
export const ASSERTIONS_FORMAT_VERSION = 1;

/** 读取结果：区分「不存在」「读取成功」「读取失败」 */
export type AssertionLoadOutcome =
    | { status: 'ok'; assertions: FactAssertion[] }
    | { status: 'missing' }
    | { status: 'read-failed'; reason: string };

/**
 * 原子写入文本：目标已存在时直接覆盖，否则临时文件 + rename。
 *
 * 为什么不能一律 rename：Obsidian 的 `adapter.rename` 在**目标已存在**时抛
 * `Destination file already exists!`——实测第二次运行一致性审核就崩在这。
 * 因此存在即走 write（Obsidian 的 modify 本身是覆盖语义），不存在才用 tmp+rename
 * 拿到「中途崩溃不留半截文件」的原子性。
 *
 * @param fs - 文件系统端口
 * @param path - 目标路径
 * @param content - 内容
 */
export async function writeTextAtomic(
    fs: FileSystemPort,
    path: string,
    content: string,
): Promise<void> {
    if (await fs.exists(path)) {
        await fs.write(path, content);
        return;
    }
    const tmpPath = `${path}.tmp`;
    await fs.write(tmpPath, content);
    await fs.rename(tmpPath, path);
}

/**
 * 读取断言库。
 *
 * @param fs - 文件系统端口
 * @param project - 项目路径
 * @returns 读取结果（三态，调用方必须分别处理）
 */
export async function loadAssertions(
    fs: FileSystemPort,
    project: string,
): Promise<AssertionLoadOutcome> {
    const path = pjAssertionsFile(project);
    let exists = false;
    try {
        exists = await fs.exists(path);
    } catch (error) {
        return { status: 'read-failed', reason: `检查断言库失败：${describeError(error)}` };
    }
    if (!exists) return { status: 'missing' };

    let raw: string;
    try {
        raw = await fs.read(path);
    } catch (error) {
        return { status: 'read-failed', reason: `读取断言库失败：${describeError(error)}` };
    }

    try {
        const parsed = JSON.parse(raw) as Partial<PersistedAssertions>;
        const list = Array.isArray(parsed.assertions) ? parsed.assertions : [];
        return { status: 'ok', assertions: list.filter(isPersistedAssertion) };
    } catch (error) {
        // 解析失败也要当作「读取失败」：内容可能仍可人工挽救，不能覆盖
        return { status: 'read-failed', reason: `断言库 JSON 解析失败：${describeError(error)}` };
    }
}

/**
 * 写入断言库（临时文件 + rename，持锁）。
 *
 * @param fs - 文件系统端口
 * @param project - 项目路径
 * @param assertions - 断言列表
 * @param now - 时间戳（测试可注入）
 */
export async function saveAssertions(
    fs: FileSystemPort,
    project: string,
    assertions: readonly FactAssertion[],
    now: () => Date = () => new Date(),
): Promise<void> {
    const path = pjAssertionsFile(project);
    await withWriteLock(path, () => writeAssertionsUnlocked(fs, project, assertions, now));
}

/**
 * 无锁写入断言库：只允许「已经持有该路径写锁」的调用方使用。
 *
 * mergeAndSaveAssertions 在锁内读-合并-写，若再调 saveAssertions 会二次抢同一把锁
 * 而自锁（withWriteLock 是链式队列，同 key 嵌套必然等待自己）。
 *
 * @param fs - 文件系统端口
 * @param project - 项目路径
 * @param assertions - 断言列表
 * @param now - 时间戳（测试可注入）
 */
async function writeAssertionsUnlocked(
    fs: FileSystemPort,
    project: string,
    assertions: readonly FactAssertion[],
    now: () => Date,
): Promise<void> {
    const path = pjAssertionsFile(project);
    // silent-ok: 目录已存在是正常情况（mkdir 会抛 EEXIST）；真正的创建/写权限问题会在下面的 write 抛错
    await fs.mkdir(pjConsistencyDir(project)).catch(() => undefined);
    const payload: PersistedAssertions = {
        version: ASSERTIONS_FORMAT_VERSION,
        updatedAt: now().toISOString(),
        assertions: [...assertions],
    };
    // 复用统一原子写：目标已存在时必须覆盖（直接 rename 会抛
    // `Destination file already exists!`，实测第二次运行就崩在这）
    await writeTextAtomic(fs, path, JSON.stringify(payload, null, 2));
}

/** 增量合并结果 */
export interface MergeAssertionsResult {
    /** 合并后的总数 */
    total: number;
    /** 本次新增条数 */
    added: number;
    /** 是否成功落盘；false 时**没有**覆盖既有数据 */
    saved: boolean;
    /** 失败原因（saved=false 时给出） */
    reason?: string;
}

/**
 * 增量合并新断言并落盘。
 *
 * 读取失败时**拒绝写入**，把原因返回给调用方（而不是静默覆盖历史）。
 *
 * @param fs - 文件系统端口
 * @param project - 项目路径
 * @param incoming - 本次抽到的断言
 * @returns 合并结果
 */
export async function mergeAndSaveAssertions(
    fs: FileSystemPort,
    project: string,
    incoming: readonly FactAssertion[],
): Promise<MergeAssertionsResult> {
    const path = pjAssertionsFile(project);
    // 读-合并-写必须在同一把路径锁内：否则两次并发抽断言的「读」都基于旧库，
    // 后写会用少一条的合并结果覆盖前写（静默丢断言）。
    return withWriteLock(path, async (): Promise<MergeAssertionsResult> => {
        const loaded = await loadAssertions(fs, project);
        if (loaded.status === 'read-failed') {
            return { total: incoming.length, added: 0, saved: false, reason: loaded.reason };
        }
        const existing = loaded.status === 'ok' ? loaded.assertions : [];
        const merged = mergeAssertions(existing, incoming);
        // 锁内调用无锁写：saveAssertions 会二次抢同一把锁而自锁
        await writeAssertionsUnlocked(fs, project, merged, () => new Date());
        return { total: merged.length, added: merged.length - existing.length, saved: true };
    });
}

/**
 * 运行时校验：从 JSON 里读出来的条目必须是合法断言（防止旧格式/手改损坏）。
 *
 * @param value - 未知值
 * @returns 是否为合法断言
 */
export function isPersistedAssertion(value: unknown): value is FactAssertion {
    if (!value || typeof value !== 'object') return false;
    const a = value as Partial<FactAssertion>;
    const nonEmpty = (v: unknown): boolean => typeof v === 'string' && v.length > 0;
    // 主语/谓语/值/章节/引文都必须非空：空引文等于没有证据，不能进断言库
    return nonEmpty(a.id)
        && nonEmpty(a.kind)
        && nonEmpty(a.subject)
        && nonEmpty(a.predicate)
        && nonEmpty(a.value)
        && nonEmpty(a.chapterKey)
        && nonEmpty(a.quote)
        && nonEmpty(a.source);
}

/**
 * 把未知异常转成可读原因。
 *
 * @param error - 异常
 * @returns 可读文本
 */
function describeError(error: unknown): string {
    if (error instanceof Error) return error.message;
    return String(error);
}
