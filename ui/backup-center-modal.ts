/**
 * backup-center-modal.ts — 版本与备份中心
 *
 * 聚合 `_versions/` 版本快照、步骤/结算产物与插件配置备份；
 * 版本条目可直接回滚（当前内容自动存为 rollback 版本）。
 */
import { App, Modal, Notice, TFile } from 'obsidian';
import type NovelWriterPlugin from '@/main';
import { listProjectIds } from '@/shared/project-catalog';
import { projectDisplayName } from '@/domains/kernel/project-locator';
import { ENGINE_NAMES } from '@/shared/engine-names';
import { collectBackupCenter, type BackupCenterEntry, type BackupCenterReport } from '@/services/backup-center-service';
import type { ChapterVersionService } from '@/services/chapter-version-service';
import { ChapterVersionModal } from './chapter-version-modal';
import { OperationConfirmModal } from './components/progress';
import { showErrorNotice, showSuccessNotice } from './components/notice-helpers';
import { createEmptyState } from './components/empty-state';
import { t } from '@/i18n';

const KIND_LABEL: Record<BackupCenterEntry['kind'], string> = {
    version: '🗂 版本快照',
    'step-result': '🧾 步骤/结算产物',
    'settings-backup': '⚙️ 配置备份',
};

const KIND_ORDER: BackupCenterEntry['kind'][] = ['version', 'step-result', 'settings-backup'];

/**
 * 版本与备份中心弹窗。
 */
export class BackupCenterModal extends Modal {
    private readonly plugin: NovelWriterPlugin;
    private readonly project: string;
    private bodyEl: HTMLElement | null = null;
    private loading = false;
    /** 加载代际：关闭/重开后丢弃迟到的扫描结果，避免旧报告渲染进新弹窗 */
    private loadSeq = 0;
    /** 回滚/历史按钮的防重入锁，避免双击弹两个确认框或两个历史弹窗 */
    private actionBusy = false;
    /** 已展开全部条目的分类（默认每类只渲染前 60 条，避免大项目一次铺几千行） */
    private revealedKinds = new Set<BackupCenterEntry['kind']>();

    /**
     * @param app - Obsidian 应用实例
     * @param plugin - 插件实例
     * @param project - 项目 ID；空时取当前项目或第一个项目
     */
    constructor(app: App, plugin: NovelWriterPlugin, project?: string) {
        super(app);
        this.plugin = plugin;
        this.project = project || plugin.getActiveProject() || listProjectIds(app)[0] || '';
    }

    /** 打开并加载。 */
    onOpen(): void {
        this.modalEl.addClass('nw-scope', 'nw-modal');
        this.titleEl.setText('🗂 版本与备份中心');
        this.contentEl.empty();
        this.contentEl.addClass('nw-backup-center');
        this.bodyEl = this.contentEl.createDiv();
        void this.load();
    }

    /** 关闭时清空并让在途扫描失效。 */
    onClose(): void {
        this.loadSeq += 1;
        this.loading = false;
        this.bodyEl = null;
        this.contentEl.empty();
    }

    private async load(): Promise<void> {
        if (!this.bodyEl || this.loading) return;
        const bodyEl = this.bodyEl;
        const seq = ++this.loadSeq;
        this.loading = true;
        this.revealedKinds.clear();
        bodyEl.empty();
        if (!this.project) {
            bodyEl.appendChild(createEmptyState({
                icon: 'folder',
                title: t('emptyState.noProject.title'),
                description: t('emptyState.noProject.backupDesc'),
            }));
            this.loading = false;
            return;
        }
        const loading = bodyEl.createDiv({ cls: 'nw-unit-loading', text: '正在扫描版本与备份…' });
        try {
            const report = await collectBackupCenter(this.app, this.project);
            if (seq !== this.loadSeq || bodyEl !== this.bodyEl) return;
            loading.remove();
            this.render(report);
        } catch (error) {
            if (seq !== this.loadSeq || bodyEl !== this.bodyEl) return;
            loading.remove();
            const box = bodyEl.createDiv({ cls: 'nw-flow-error' });
            box.createDiv({ cls: 'nw-flow-error-title', text: '备份扫描失败' });
            box.createDiv({ cls: 'nw-flow-error-detail', text: error instanceof Error ? error.message : String(error) });
        } finally {
            if (seq === this.loadSeq) this.loading = false;
        }
    }

    private render(report: BackupCenterReport): void {
        if (!this.bodyEl) return;
        // 「显示更多」会带着同一份报告重渲染，这里先清空，避免头部/汇总重复叠一层。
        this.bodyEl.empty();
        const head = this.bodyEl.createDiv({ cls: 'nw-project-health-head' });
        head.createEl('h3', { text: `《${projectDisplayName(report.project)}》` });
        head.createSpan({ cls: 'nw-project-health-meta', text: `回滚记录 ${report.rollbackCount} 条` });
        const refresh = head.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: '刷新' });
        refresh.addEventListener('click', () => { void this.load(); });

        const summary = this.bodyEl.createDiv({ cls: 'nw-project-health-summary' });
        for (const kind of KIND_ORDER) {
            const chip = summary.createDiv({ cls: 'nw-project-health-chip' });
            chip.createSpan({ text: KIND_LABEL[kind].replace(/^\S+\s/, '') });
            chip.createEl('strong', { text: String(report.summary[kind]) });
        }

        if (report.entries.length === 0) {
            this.bodyEl.appendChild(createEmptyState({
                icon: 'folder',
                title: t('emptyState.backupEmpty.title'),
                description: t('emptyState.backupEmpty.desc'),
            }));
            return;
        }

        for (const kind of KIND_ORDER) {
            const entries = report.entries.filter(entry => entry.kind === kind);
            if (entries.length === 0) continue;
            const section = this.bodyEl.createDiv({ cls: 'nw-asset-kind' });
            section.createEl('h4', { text: `${KIND_LABEL[kind]}（${entries.length}）` });
            const list = section.createDiv({ cls: 'nw-asset-list' });
            const expanded = this.revealedKinds.has(kind);
            const visible = expanded ? entries : entries.slice(0, 60);
            for (const entry of visible) this.renderEntry(list, entry);
            if (visible.length < entries.length) {
                const more = list.createEl('button', {
                    cls: 'nw-btn nw-btn-secondary',
                    text: t('backupCenterPanel.showMore', { count: entries.length - visible.length }),
                });
                more.addEventListener('click', () => {
                    this.revealedKinds.add(kind);
                    this.render(report);
                });
            }
        }
    }

    private renderEntry(host: HTMLElement, entry: BackupCenterEntry): void {
        const row = host.createDiv({ cls: 'nw-asset-row' });
        const main = row.createDiv({ cls: 'nw-asset-row-main' });
        main.createSpan({ cls: 'nw-asset-name', text: entry.label });
        if (entry.updatedAt) {
            main.createSpan({ cls: 'nw-asset-version', text: new Date(entry.updatedAt).toLocaleString() });
        }
        row.createDiv({ cls: 'nw-asset-impact', text: entry.detail });

        const open = row.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: '打开' });
        open.addEventListener('click', () => {
            const file = this.app.vault.getAbstractFileByPath(entry.path);
            if (file instanceof TFile) {
                void this.app.workspace.getLeaf(false).openFile(file);
                this.close();
            } else {
                showErrorNotice(`文件不存在或不可索引：${entry.path}`);
            }
        });

        if (entry.version) {
            const rollback = row.createEl('button', { cls: 'nw-btn nw-btn-primary', text: '回滚' });
            rollback.addEventListener('click', () => { void this.rollback(entry); });

            const history = row.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: '📜 历史' });
            history.addEventListener('click', () => { void this.openVersionHistory(entry); });
        }
    }

    private async rollback(entry: BackupCenterEntry): Promise<void> {
        const version = entry.version;
        if (!version?.sourcePath || this.actionBusy) return;
        this.actionBusy = true;
        try {
            const confirmed = await OperationConfirmModal.confirm(this.app, {
                title: `回滚到 ${version.contentKey} v${version.version}`,
                description: '当前内容会自动保存为一个 rollback 版本，然后再写入目标版本。',
                warning: '回滚会覆盖当前文件内容；如需保留请先手动保存版本。',
                confirmText: '继续回滚',
                cancelText: '取消',
            });
            if (!confirmed) return;
            const service = this.plugin.engineRegistry.getOrNull(ENGINE_NAMES.CHAPTER_VERSION_SERVICE)
                ?? null as ChapterVersionService | null;
            if (!service) {
                new Notice('版本服务未初始化，请重启插件后再试', 6000);
                return;
            }
            try {
                const current = await this.app.vault.adapter.read(version.sourcePath);
                const result = await service.rollbackToVersion(version, current);
                if (!result.success) {
                    showErrorNotice('回滚失败：写入被拒绝', { timeout: 6000 });
                    return;
                }
                showSuccessNotice(`已回滚到 v${version.version}（当前内容已自动备份）`, { timeout: 5000 });
                this.close();
            } catch (error) {
                showErrorNotice(`回滚失败：${error instanceof Error ? error.message : String(error)}`, { timeout: 8000 });
            }
        } finally {
            this.actionBusy = false;
        }
    }

    /**
     * 打开版本历史弹窗（复用 ChapterVersionModal），支持版本对比与恢复。
     *
     * 读取 sourcePath 当前内容作为对比基准；回滚/保存版本均以落盘的最新内容为准，
     * 回滚成功后刷新备份列表。
     *
     * @param entry - 备份中心条目（须包含 version 元数据）
     */
    private async openVersionHistory(entry: BackupCenterEntry): Promise<void> {
        const version = entry.version;
        if (!version?.sourcePath || this.actionBusy) return;
        this.actionBusy = true;
        try {
            const service = this.plugin.engineRegistry.getOrNull(ENGINE_NAMES.CHAPTER_VERSION_SERVICE)
                ?? null as ChapterVersionService | null;
            if (!service) {
                new Notice('版本服务未初始化，请重启插件后再试', 6000);
                return;
            }
            let current: string;
            try {
                current = await this.app.vault.adapter.read(version.sourcePath);
            } catch (error) {
                showErrorNotice(`读取当前文件失败：${error instanceof Error ? error.message : String(error)}`, { timeout: 8000 });
                return;
            }
            new ChapterVersionModal(this.app, {
                project: version.project,
                contentType: version.contentType,
                contentKey: version.contentKey,
                sourcePath: version.sourcePath,
                currentContent: current,
                onRollback: async (v) => {
                    try {
                        const latest = await this.app.vault.adapter.read(version.sourcePath);
                        const result = await service.rollbackToVersion(v, latest);
                        if (!result.success) {
                            throw new Error('写入被拒绝');
                        }
                        showSuccessNotice(`已回滚到 v${v.version}（当前内容已自动备份）`, { timeout: 5000 });
                        await this.load();
                    } catch (error) {
                        showErrorNotice(`回滚失败：${error instanceof Error ? error.message : String(error)}`, { timeout: 8000 });
                        throw error;
                    }
                },
                onSaveVersion: async () => {
                    try {
                        const latest = await this.app.vault.adapter.read(version.sourcePath);
                        return await service.saveVersion(
                            version.project,
                            version.contentType,
                            version.contentKey,
                            version.sourcePath,
                            latest,
                            { type: 'manual' },
                        );
                    } catch (error) {
                        showErrorNotice(`保存版本失败：${error instanceof Error ? error.message : String(error)}`, { timeout: 8000 });
                        return null;
                    }
                },
            }, this.plugin.engineRegistry).open();
        } finally {
            this.actionBusy = false;
        }
    }
}
