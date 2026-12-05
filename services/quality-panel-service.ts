/**
 * quality-panel-service.ts — 质量面板数据（B4）
 *
 * 把每次「生成后校验 / 定向修订」的结果追加到
 * `<项目>/04-项目总控/质量面板/校验历史.json`，并提供聚合读取。
 *
 * 写入语义（AR44）：展示路径（view）允许把损坏文件降级为空；写入口（record）
 * 读到损坏文件时先把原文留档为 `校验历史.corrupt-<时间戳>.json` 再重建，
 * 文件存在但读不出或留档失败时抛错中止写入，避免「读空 + 覆盖写」清空整份历史。
 */

import { isProjectDirectory } from '@/shared/project-catalog';
import { App, TFile, normalizePath } from 'obsidian';
import { createLogger } from '@/shared/logger';
import { withWriteLock } from '@/shared/write-lock';
import {
    renderQualityPanel,
    summarizeQualityPanel,
    type QualityPanelSummary,
    type QualityRecord,
} from '@/shared/quality-panel-model';

const log = createLogger('QualityPanel');

/** 历史保留上限（避免无限增长） */
const MAX_RECORDS = 200;

/** 历史目录（相对项目根） */
const HISTORY_DIR = '04-项目总控/质量面板';

/**
 * JSON 读取结果。
 *
 * failed 表示文件存在但读不出/解析不了，写入口不得按空集合覆盖写：
 * 一次「读空 + 覆盖写」就会静默清掉整份校验历史。
 */
interface JsonReadResult<T> {
    items: T[];
    failed: boolean;
    reason?: 'read' | 'parse';
    /** 解析失败时的原始内容，用于留档 */
    raw?: string;
}

/** 面板读取结果 */
export interface QualityPanelView extends QualityPanelSummary {
    /** 渲染文本 */
    report: string;
    /** 历史文件路径 */
    path: string;
}

/**
 * 质量面板服务。
 */
export class QualityPanelService {
    /**
     * @param app - Obsidian 应用
     */
    constructor(private readonly app: App) {}

    /**
     * 追加一条记录。
     *
     * @param project - 项目路径
     * @param record - 记录
     * @returns 写入后的总条数
     */
    async record(project: string, record: QualityRecord): Promise<number> {
        this.assertProject(project);
        const path = this.historyPath(project);
        return withWriteLock(path, async () => {
            const records = await this.loadForWrite(project);
            records.push(record);
            const trimmed = records.slice(-MAX_RECORDS);
            await this.writeText(path, JSON.stringify({ version: 1, records: trimmed }, null, 2));
            log.info(`质量记录：${record.chapterName}（累计 ${trimmed.length} 条）`);
            return trimmed.length;
        });
    }

    /**
     * 读取并聚合面板。
     *
     * @param project - 项目路径
     * @returns 面板视图
     */
    async view(project: string): Promise<QualityPanelView> {
        this.assertProject(project);
        const records = await this.load(project);
        const summary = summarizeQualityPanel(records);
        return { ...summary, report: renderQualityPanel(summary), path: this.historyPath(project) };
    }

    /**
     * 校验项目真实存在（防止对不存在/拼错的项目写文件、返回「通过」误导）。
     *
     * @param project - 项目路径
     */
    private assertProject(project: string): void {
        const normalized = String(project || '').trim();
        if (!normalized || !isProjectDirectory(this.app, normalized)) {
          throw new Error(`项目不存在或不是作品目录：${normalized || '(空)'}`);
        }
    }

    /** 读历史记录（展示路径：损坏/读不出时降级为空，不写盘、不留档） */
    private async load(project: string): Promise<QualityRecord[]> {
        const result = await this.readRecords(project);
        if (result.failed) log.warn('Quality history read failed; treating as empty:', result.reason);
        return result.items;
    }

    /**
     * 写入口读取：解析失败先留档再重建；读不出或留档失败时抛错中止写入。
     */
    private async loadForWrite(project: string): Promise<QualityRecord[]> {
        const result = await this.readRecords(project);
        if (!result.failed) return result.items;
        if (result.reason === 'parse' && typeof result.raw === 'string') {
            if (await this.archiveCorrupt(result.raw, this.corruptPath(project))) return [];
        }
        throw new Error('[QualityPanel] 质量历史读取失败，已中止写入以免覆盖原文件');
    }

    /** 读取历史文件，并区分「文件不存在」「读失败」「解析失败」三种情况。 */
    private async readRecords(project: string): Promise<JsonReadResult<QualityRecord>> {
        const path = this.historyPath(project);
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) return { items: [], failed: false };
        let raw: string;
        try {
            raw = await this.app.vault.read(file);
        } catch (error) {
            log.warn('Quality history read failed:', error);
            return { items: [], failed: true, reason: 'read' };
        }
        try {
            const parsed = JSON.parse(raw) as { records?: unknown };
            if (!Array.isArray(parsed.records)) throw new Error('records 不是数组');
            return { items: parsed.records as QualityRecord[], failed: false };
        } catch (error) {
            log.warn('Quality history parse failed; archiving before write:', error);
            return { items: [], failed: true, reason: 'parse', raw };
        }
    }

    /**
     * 把损坏内容留档为同目录 `校验历史.corrupt-<时间戳>.json`。
     *
     * @param raw 损坏文件的原始内容
     * @param rel 留档文件的 vault 相对路径
     * @returns 是否留档成功；返回 false 时调用方不得覆盖原文件
     */
    private async archiveCorrupt(raw: string, rel: string): Promise<boolean> {
        const backupPath = normalizePath(rel);
        try {
            // write-entry-allow: 损坏留档是质量面板目录里的旁路文件，不走 Markdown 写入通道
            await this.app.vault.adapter.write(backupPath, raw);
            log.warn('Quality history corrupt; archived to:', backupPath);
            return true;
        } catch (error) {
            log.error('Quality history archive failed; aborting write to avoid overwriting the original:', error);
            return false;
        }
    }

    /** 写文件（自动建目录） */
    private async writeText(path: string, content: string): Promise<void> {
        const dir = path.split('/').slice(0, -1).join('/');
        if (dir && !this.app.vault.getAbstractFileByPath(dir)) {
            await this.app.vault.createFolder(dir).catch(() => undefined); // silent-ok: 已存在时忽略
        }
        const existing = this.app.vault.getAbstractFileByPath(path);
        if (existing instanceof TFile) await this.app.vault.modify(existing, content);
        else await this.app.vault.create(path, content);
    }

    /** 历史文件路径 */
    private historyPath(project: string): string {
        return `${project}/${HISTORY_DIR}/校验历史.json`;
    }

    /** 损坏历史留档路径 */
    private corruptPath(project: string): string {
        return `${project}/${HISTORY_DIR}/校验历史.corrupt-${Date.now()}.json`;
    }
}
