/**
 * reader-interaction-store.ts — 读者互动点与选择记录
 *
 * 路径：`<项目>/05-读者互动/interactions.json` 与 `responses/<章节>.json`。
 * 只写互动数据，不触碰章节正文。
 */
import type { App } from 'obsidian';
import { normalizePath } from 'obsidian';
import { withWriteLock } from '@/shared/write-lock';
import type { ReaderInteractionPoint, ReaderResponse } from '@/shared/reader-interaction';

interface InteractionFile {
    version: number;
    points: ReaderInteractionPoint[];
}

interface ResponseFile {
    version: number;
    chapter: string;
    responses: ReaderResponse[];
}

const DIR = '05-读者互动';
const VERSION = 1;

/** 读者互动存储 */
export class ReaderInteractionStore {
    constructor(private readonly app: App) {}

    /** 读取项目全部互动点
     * @param project 项目路径
     * @returns 该项目全部互动点；文件不存在时返回空数组
     */
    async list(project: string): Promise<ReaderInteractionPoint[]> {
        try {
            const raw = await this.app.vault.adapter.read(normalizePath(`${project}/${DIR}/interactions.json`));
            const parsed = JSON.parse(raw) as InteractionFile;
            return Array.isArray(parsed.points) ? parsed.points : [];
        } catch { // silent-ok: 尚无 interactions.json 时视为没有互动点
            return [];
        }
    }

    /** 新增或更新互动点
     * @param project 项目路径
     * @param point 互动点
     * @returns 写入完成
     */
    async upsert(project: string, point: ReaderInteractionPoint): Promise<void> {
        await withWriteLock(`${project}|reader-interactions`, async () => {
            const points = await this.list(project);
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
            const points = (await this.list(project)).filter((item) => item.id !== id);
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
        const safeChapter = chapter.replace(/[\\/:*?"<>|\s]/g, '');
        const rel = `${project}/${DIR}/responses/${safeChapter}.json`;
        await withWriteLock(`${project}|reader-responses|${safeChapter}`, async () => {
            let file: ResponseFile = { version: VERSION, chapter, responses: [] };
            try {
                const raw = await this.app.vault.adapter.read(normalizePath(rel));
                file = JSON.parse(raw) as ResponseFile;
            } catch { // silent-ok: 首次记录时 responses 文件尚不存在，按空记录继续
                // 首次记录
            }
            file.responses.push(response);
            await this.writeAbsolute(rel, file);
        });
    }

    /** 读取某章的选择记录
     * @param project 项目路径
     * @param chapter 章节名
     * @returns 该章选择记录；文件不存在时返回空数组
     */
    async listResponses(project: string, chapter: string): Promise<ReaderResponse[]> {
        const safeChapter = chapter.replace(/[\\/:*?"<>|\s]/g, '');
        try {
            const raw = await this.app.vault.adapter.read(normalizePath(`${project}/${DIR}/responses/${safeChapter}.json`));
            const parsed = JSON.parse(raw) as ResponseFile;
            return Array.isArray(parsed.responses) ? parsed.responses : [];
        } catch { // silent-ok: 尚无该章 responses 文件时视为没有选择记录
            return [];
        }
    }

    /** 导出某章互动结果为 Markdown 报告（写 `05-读者互动/导出/`）
     * @param project 项目路径
     * @param chapter 章节名
     * @param markdown 报告正文
     * @returns 写入的 vault 相对路径
     */
    async exportReport(project: string, chapter: string, markdown: string): Promise<string> {
        const safeChapter = chapter.replace(/[\\/:*?"<>|\s]/g, '');
        const rel = `${project}/${DIR}/导出/${safeChapter}-互动结果.md`;
        await this.writeText(rel, markdown);
        return rel;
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
