/**
 * knowledge-migration-service.ts — 世界观/设定库迁移（M13/M14 收尾）
 *
 * 单份 md（多级 H2）→ 条目卡 + 派生视图；dry-run 只出计划。
 */

import { App, TFile } from 'obsidian';
import { createLogger } from '@/shared/logger';
import {
    extractKnowledgePreamble,
    parseKnowledgeEntries,
    renderKnowledgeCard,
    renderSettingLib,
    renderWorldview,
    type KnowledgeEntryCard,
} from '@/shared/knowledge-card-model';

const log = createLogger('KnowledgeMigration');

/** 迁移结果 */
export interface KnowledgeMigrationResult {
    dryRun: boolean;
    /** 世界观条目数 */
    worldview: number;
    /** 设定条目数 */
    setting: number;
    /** 写入的卡片文件 */
    cards: string[];
    /** 备份文件 */
    backups: string[];
    /** 失败项 */
    failures: Array<{ path: string; reason: string }>;
    /** 摘要 */
    summary: string;
}

/** 事务写入通道（由插件侧注入 FileTxService） */
export interface KnowledgeWriteTx {
    run(project: string, writes: ReadonlyArray<{ path: string; content: string }>): Promise<unknown>;
}

/** ID 分配器（pathFor 由调用方用最终 ID 生成路径） */
export type KnowledgeIdAllocator = (
    type: 'worldview' | 'setting',
    pathFor: (id: string) => string,
) => Promise<string>;

/**
 * 世界观/设定库迁移服务。
 */
export class KnowledgeMigrationService {
    /**
     * @param app - Obsidian 应用
     * @param allocate - ID 分配器
     */
    constructor(
        private readonly app: App,
        private readonly allocate: KnowledgeIdAllocator,
        private readonly tx?: KnowledgeWriteTx,
    ) {}

    /**
     * 预览迁移计划。
     *
     * @param project - 项目路径
     * @returns 条目与摘要
     */
    async plan(project: string): Promise<{ worldview: KnowledgeEntryCard[]; setting: KnowledgeEntryCard[]; summary: string }> {
        const worldview = parseKnowledgeEntries(await this.readText(this.worldviewPath(project)), 'WLD');
        const setting = parseKnowledgeEntries(await this.readText(this.settingPath(project)), 'SET');
        return {
            worldview,
            setting,
            summary: `世界观条目 ${worldview.length} 条；设定条目 ${setting.length} 条`,
        };
    }

    /**
     * 执行迁移。
     *
     * @param project - 项目路径
     * @param dryRun - 是否只预览
     * @returns 迁移结果
     */
    async migrate(project: string, dryRun = true): Promise<KnowledgeMigrationResult> {
        const { worldview, setting, summary } = await this.plan(project);
        const cards: string[] = [];
        const backups: string[] = [];
        const failures: KnowledgeMigrationResult['failures'] = [];
        if (dryRun) {
            return { dryRun: true, worldview: worldview.length, setting: setting.length, cards, backups, failures, summary };
        }

        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const pending: Array<{ path: string; content: string }> = [];
        const cardPaths: string[] = [];
        const writtenWorldview: KnowledgeEntryCard[] = [];
        for (const card of worldview) {
            try {
                const id = await this.allocate('worldview', (nextId) => this.cardPathWithId(project, 'worldview', nextId, card));
                const path = this.cardPathWithId(project, 'worldview', id, card);
                pending.push({ path, content: renderKnowledgeCard({ ...card, id }, {
                    id,
                    type: 'worldview',
                    tags: '[nw/设定/世界观]',
                }) });
                cardPaths.push(path);
                writtenWorldview.push({ ...card, id });
            } catch (error) {
                failures.push({ path: this.cardPathWithId(project, 'worldview', '?', card), reason: String(error) });
            }
        }
        const writtenSetting: KnowledgeEntryCard[] = [];
        for (const card of setting) {
            try {
                const id = await this.allocate('setting', (nextId) => this.cardPathWithId(project, 'setting', nextId, card));
                const path = this.cardPathWithId(project, 'setting', id, card);
                pending.push({ path, content: renderKnowledgeCard({ ...card, id }, {
                    id,
                    type: 'setting',
                    tags: '[nw/设定/设定库]',
                }) });
                cardPaths.push(path);
                writtenSetting.push({ ...card, id });
            } catch (error) {
                failures.push({ path: this.cardPathWithId(project, 'setting', '?', card), reason: String(error) });
            }
        }

        // 派生视图要保留原文开头（frontmatter 世界名称/项目名称 + 简介）：
        // 项目改名同步世界观、向导自动填充都依赖这些字段，丢了对用户不可见但会静默失效。
        const replacements: Array<{ original: string; cards: readonly KnowledgeEntryCard[]; render: (cards: readonly KnowledgeEntryCard[], preamble: string) => string }> = [
            { original: this.worldviewPath(project), cards: writtenWorldview, render: renderWorldview },
            { original: this.settingPath(project), cards: writtenSetting, render: renderSettingLib },
        ];
        for (const { original, cards: written, render } of replacements) {
            if (written.length === 0) continue;
            const backup = `${project}/_versions/migration/${stamp}/${original.split('/').pop() ?? 'doc.md'}`;
            try {
                const text = await this.readText(original);
                if (!text) continue;
                const derived = render(written, extractKnowledgePreamble(text));
                pending.push({ path: backup, content: text });
                pending.push({ path: original, content: derived });
                backups.push(backup);
            } catch (error) {
                failures.push({ path: original, reason: String(error) });
            }
        }

        // C5：多文件写入走事务（注入 FileTxService 时失败自动回滚）
        try {
            await this.ensureDirs(pending.map(write => write.path));
            if (this.tx) await this.tx.run(project, pending);
            else for (const write of pending) await this.writeFile(write.path, write.content);
            cards.push(...cardPaths);
        } catch (error) {
            failures.push({ path: '(事务)', reason: String(error) });
            cards.length = 0;
            backups.length = 0;
        }

        log.info(`世界观/设定迁移完成：卡片 ${cards.length}，备份 ${backups.length}，失败 ${failures.length}`);
        return {
            dryRun: false,
            worldview: writtenWorldview.length,
            setting: writtenSetting.length,
            cards,
            backups,
            failures,
            summary,
        };
    }

    /** 世界观总览路径 */
    private worldviewPath(project: string): string {
        return `${project}/01-世界架构/世界观总览.md`;
    }

    /** 设定库路径 */
    private settingPath(project: string): string {
        return `${project}/01-世界架构/设定库.md`;
    }

    /** 条目卡路径（用最终 ID） */
    private cardPathWithId(project: string, kind: 'worldview' | 'setting', id: string, card: KnowledgeEntryCard): string {
        const dir = kind === 'worldview' ? '世界观' : '设定';
        const safe = (card.title || '未命名').replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
        return `${project}/01-世界架构/${dir}/${id}_${safe}.md`;
    }

    /** 事务写入前先建好目标目录（FileTx 只写文件，不建目录） */
    private async ensureDirs(paths: readonly string[]): Promise<void> {
        const dirs = new Set<string>();
        for (const path of paths) {
            const dir = path.split('/').slice(0, -1).join('/');
            if (dir) dirs.add(dir);
        }
        for (const dir of dirs) {
            if (!this.app.vault.getAbstractFileByPath(dir)) {
                // silent-ok: 并发/已存在时创建失败可忽略，真正的写权限问题会在事务写入时暴露
                await this.app.vault.createFolder(dir).catch(() => undefined);
            }
        }
    }

    /** 读文本 */
    private async readText(path: string): Promise<string> {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) return '';
        try {
            return await this.app.vault.read(file);
        } catch { // silent-ok: 读不到按空处理，迁移跳过
            return '';
        }
    }

    /** 写文件（自动建目录） */
    private async writeFile(path: string, content: string): Promise<void> {
        const dir = path.split('/').slice(0, -1).join('/');
        if (dir && !this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir);
        const existing = this.app.vault.getAbstractFileByPath(path);
        if (existing instanceof TFile) await this.app.vault.modify(existing, content);
        else await this.app.vault.create(path, content);
    }
}
