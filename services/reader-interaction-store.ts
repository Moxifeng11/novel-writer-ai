/**
 * reader-interaction-store.ts — 读者互动点与选择记录
 *
 * 路径：`<项目>/05-读者互动/interactions.json` 与 `responses/<章节>.json`。
 * 只写互动数据，不触碰章节正文。
 *
 * 写入语义（AR43）：文件存在但解析失败时，先把原始内容留档为
 * `*.corrupt-<时间戳>.json` 再按空集合重建；读不出（占用/权限）或留档失败时
 * 中止写入并保留原文件。展示路径（list/listResponses）仍按「读失败 = 空集合」降级。
 */
import type { App } from 'obsidian';
import { normalizePath } from 'obsidian';
import { withWriteLock } from '@/shared/write-lock';
import { createLogger } from '@/shared/logger';
import type { ReaderInteractionPoint, ReaderResponse } from '@/shared/reader-interaction';

const log = createLogger('ReaderInteractionStore');

interface InteractionFile {
    version: number;
    points: ReaderInteractionPoint[];
}

interface ResponseFile {
    version: number;
    chapter: string;
    responses: ReaderResponse[];
}

/**
 * JSON 读取结果。
 *
 * failed 表示「文件存在但读不出/解析不了」，写入口**不得**按空集合覆盖写：
 * 一次「读空 + 覆盖写」就会静默洗掉该项目全部互动点或整章选择记录。
 */
interface JsonReadResult<T> {
    items: T[];
    failed: boolean;
    reason?: 'read' | 'parse';
    /** 解析失败时的原始内容，用于留档 */
    raw?: string;
}

const DIR = '05-读者互动';
const VERSION = 1;

/** 章节名 → 安全的记录文件名（去掉空白与路径非法字符） */
function safeChapterName(chapter: string): string {
    return chapter.replace(/[\\/:*?"<>|\s]/g, '');
}

/** 读者互动存储 */
export class ReaderInteractionStore {
    constructor(private readonly app: App) {}

    /** 读取项目全部互动点
     *
     * 展示路径按「读失败 = 空集合」降级（不阻断弹窗列表），写入前会经
     * {@link loadPointsForWrite} 重新校验，不会把损坏文件当空库覆盖（AR43）。
     *
     * @param project 项目路径
     * @returns 该项目全部互动点；文件不存在或读不出时返回空数组
     */
    async list(project: string): Promise<ReaderInteractionPoint[]> {
        const result = await this.readPoints(project);
        if (result.failed) {
            log.warn('互动点文件读取失败，按空列表展示（写入前会重新校验）:', result.reason);
        }
        return result.items;
    }

    /** 新增或更新互动点
     * @param project 项目路径
     * @param point 互动点
     * @returns 写入完成
     */
    async upsert(project: string, point: ReaderInteractionPoint): Promise<void> {
        await withWriteLock(`${project}|reader-interactions`, async () => {
            const points = await this.loadPointsForWrite(project);
            const index = points.findIndex((item) => item.id === point.id);
            if (index >= 0) points[index] = point;
            else points.push(point);
            await this.writeJson(project, 'interactions.json', { version: VERSION, points } satisfies InteractionFile);
        });
    }

    /** 删除互动点
     * @param project 项目路径
     * @param id 互动点 id
     * @returns 写入完成
     */
    async remove(project: string, id: string): Promise<void> {
        await withWriteLock(`${project}|reader-interactions`, async () => {
            const points = (await this.loadPointsForWrite(project)).filter((item) => item.id !== id);
            await this.writeJson(project, 'interactions.json', { version: VERSION, points } satisfies InteractionFile);
        });
    }

    /** 记录一次读者选择
     * @param project 项目路径
     * @param chapter 章节名
     * @param response 选择记录
     * @returns 写入完成
     */
    async recordResponse(project: string, chapter: string, response: ReaderResponse): Promise<void> {
        const safeChapter = safeChapterName(chapter);
        const rel = `${project}/${DIR}/responses/${safeChapter}.json`;
        await withWriteLock(`${project}|reader-responses|${safeChapter}`, async () => {
            const file = await this.loadResponsesForWrite(project, chapter, safeChapter);
            file.responses.push(response);
            await this.writeAbsolute(rel, file);
        });
    }

    /** 读取某章的选择记录
     *
     * 展示路径按「读失败 = 空集合」降级，写入前会经 {@link loadResponsesForWrite}
     * 重新校验，不会把损坏文件当空记录覆盖（AR43）。
     *
     * @param project 项目路径
     * @param chapter 章节名
     * @returns 该章选择记录；文件不存在或读不出时返回空数组
     */
    async listResponses(project: string, chapter: string): Promise<ReaderResponse[]> {
        const safeChapter = safeChapterName(chapter);
        const result = await this.readResponses(project, safeChapter);
        if (result.failed) {
            log.warn('读者选择记录读取失败，按空列表展示（写入前会重新校验）:', result.reason);
        }
        return result.items;
    }

    /** 导出某章互动结果为 Markdown 报告（写 `05-读者互动/导出/`）
     * @param project 项目路径
     * @param chapter 章节名
     * @param markdown 报告正文
     * @returns 写入的 vault 相对路径
     */
    async exportReport(project: string, chapter: string, markdown: string): Promise<string> {
        const safeChapter = safeChapterName(chapter);
        const rel = `${project}/${DIR}/导出/${safeChapter}-互动结果.md`;
        await this.writeText(rel, markdown);
        return rel;
    }

    /** 读取互动点文件，并区分「文件不存在」「读失败」「解析失败」三种情况。 */
    private async readPoints(project: string): Promise<JsonReadResult<ReaderInteractionPoint>> {
        return this.readJsonFile<ReaderInteractionPoint>(
            `${project}/${DIR}/interactions.json`,
            (parsed) => {
                const file = parsed as InteractionFile;
                if (!Array.isArray(file?.points)) throw new Error('points 不是数组');
                return file.points;
            },
        );
    }

    /** 读取某章选择记录，并区分「文件不存在」「读失败」「解析失败」三种情况。 */
    private async readResponses(project: string, safeChapter: string): Promise<JsonReadResult<ReaderResponse>> {
        return this.readJsonFile<ReaderResponse>(
            `${project}/${DIR}/responses/${safeChapter}.json`,
            (parsed) => {
                const file = parsed as ResponseFile;
                if (!Array.isArray(file?.responses)) throw new Error('responses 不是数组');
                return file.responses;
            },
        );
    }

    private async readJsonFile<T>(rel: string, extract: (parsed: unknown) => T[]): Promise<JsonReadResult<T>> {
        const filePath = normalizePath(rel);
        const adapter = this.app.vault.adapter;
        try {
            if (!(await adapter.exists(filePath))) return { items: [], failed: false };
        } catch (e) {
            log.warn('数据文件存在性检查失败:', e);
            return { items: [], failed: true, reason: 'read' };
        }
        let raw: string;
        try {
            raw = await adapter.read(filePath);
        } catch (e) {
            log.warn('数据文件读取失败:', e);
            return { items: [], failed: true, reason: 'read' };
        }
        try {
            return { items: extract(JSON.parse(raw)), failed: false };
        } catch (e) {
            log.warn('数据文件解析失败，写入前会先留档:', e);
            return { items: [], failed: true, reason: 'parse', raw };
        }
    }

    /**
     * 互动点写入口读取：读失败绝不按空集合继续，否则「空数组 + 覆盖写」会抹掉全部互动点。
     *
     * - 解析失败：先留档为 `interactions.corrupt-<时间戳>.json`，再按空集合重建；
     * - 读取失败（文件存在但读不出）或留档失败：无法保证可恢复，抛错中止写入。
     */
    private async loadPointsForWrite(project: string): Promise<ReaderInteractionPoint[]> {
        const result = await this.readPoints(project);
        if (!result.failed) return result.items;
        if (result.reason === 'parse' && typeof result.raw === 'string') {
            if (await this.archiveCorrupt(result.raw, `${project}/${DIR}/interactions.corrupt-${Date.now()}.json`)) {
                return [];
            }
        }
        throw new Error('[ReaderInteractionStore] 互动点文件读取失败，已中止写入以免覆盖原文件');
    }

    /**
     * 选择记录写入口读取：损坏时先留档再重建，读不出时中止写入。
     *
     * @param project 项目路径
     * @param chapter 章节名（写入重建文件时保留）
     * @param safeChapter 安全章节名（用于文件名）
     * @returns 可安全追写的记录文件
     */
    private async loadResponsesForWrite(project: string, chapter: string, safeChapter: string): Promise<ResponseFile> {
        const result = await this.readResponses(project, safeChapter);
        if (!result.failed) {
            // 记录文件缺 version/chapter 字段时补齐，避免把残缺结构继续写出去
            return { version: VERSION, chapter, responses: result.items };
        }
        if (result.reason === 'parse' && typeof result.raw === 'string') {
            const backupRel = `${project}/${DIR}/responses/${safeChapter}.corrupt-${Date.now()}.json`;
            if (await this.archiveCorrupt(result.raw, backupRel)) {
                return { version: VERSION, chapter, responses: [] };
            }
        }
        throw new Error('[ReaderInteractionStore] 读者选择记录读取失败，已中止写入以免覆盖原文件');
    }

    /**
     * 把损坏内容留档为同目录 `*.corrupt-<时间戳>.json`。
     *
     * @param raw 损坏文件的原始内容
     * @param rel 留档文件的 vault 相对路径
     * @returns 是否留档成功；返回 false 时调用方**不得**覆盖原文件
     */
    private async archiveCorrupt(raw: string, rel: string): Promise<boolean> {
        const backupPath = normalizePath(rel);
        try {
            // write-entry-allow: 损坏留档是互动数据目录里的旁路文件，不走 Markdown 写入通道
            await this.app.vault.adapter.write(backupPath, raw);
            log.warn('互动数据损坏，已留档:', backupPath);
            return true;
        } catch (e) {
            log.error('互动数据留档失败，已中止写入以免覆盖原文件:', e);
            return false;
        }
    }

    private async writeJson(project: string, name: string, data: unknown): Promise<void> {
        await this.writeAbsolute(`${project}/${DIR}/${name}`, data);
    }

    private async writeAbsolute(rel: string, data: unknown): Promise<void> {
        const dir = rel.slice(0, rel.lastIndexOf('/'));
        try {
            await this.app.vault.adapter.mkdir(normalizePath(dir));
        } catch { // silent-ok: mkdir 仅确保目录存在，已存在视为成功
            // 目录已存在
        }
        await this.app.vault.adapter.write(normalizePath(rel), JSON.stringify(data, null, 2)); // write-entry-allow: 读者互动 JSON，不走 Markdown 写入通道
    }

    private async writeText(rel: string, text: string): Promise<void> {
        const dir = rel.slice(0, rel.lastIndexOf('/'));
        try {
            await this.app.vault.adapter.mkdir(normalizePath(dir));
        } catch { // silent-ok: mkdir 仅确保目录存在，已存在视为成功
            // 目录已存在
        }
        await this.app.vault.adapter.write(normalizePath(rel), text); // write-entry-allow: 读者互动导出报告，不属于正文写入通道
    }
}
