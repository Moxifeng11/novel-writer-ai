import { App, Modal, Notice } from 'obsidian';
import NovelWriterPlugin from '@/main';
import { createLogger } from '@/shared/logger';
import { progressHandle } from '@/utils/helpers';
import { t } from '@/i18n';
import { ModalRunningGuard } from './components/modal-running-guard';
import { backupMetaFiles, buildBackupName } from '@/engine/meta-backup-service';


const log = createLogger('BackupYuanModal');
/**
 * BackupYuanModal 类。
 */
export class BackupYuanModal extends Modal {
    private plugin: NovelWriterPlugin;
    /** 长任务运行态：仅运行中才拦截关闭（审计 A-14） */
    private running = false;
    private runningGuard = new ModalRunningGuard(() => this.running);

    constructor(app: App, plugin: NovelWriterPlugin) {
        super(app);
        this.plugin = plugin;
    }

    /**
     * onOpen 方法。
     */
    onOpen(): void {
    this.modalEl.addClass('nw-scope');
        this.runningGuard.attach(this, this.app);
        const { contentEl } = this;

        // ═══ v3.4.8: 两层CSS规则 — 见 docs/CSS变量注入与两层规则_全插件避坑指南.md ═══
        const wrapper = contentEl.parentElement as HTMLElement;
        if (wrapper) {
            wrapper.addClass('nw-modal');
        }
        contentEl.empty();
        contentEl.createEl('h2', { text: '📦 备份元文件' });

        const backupButton = contentEl.createEl('button', { text: '开始备份', cls: 'nw-btn nw-btn-primary novel-writer-primary-button' });
        backupButton.onclick = async () => {
            await this.backup();
        };
    }

    private async backup(): Promise<void> {
        // 2026-12-04 消除双实现：备份逻辑走 engine/meta-backup-service（与 Agent 同源）。
        // 进度提示与结果文案仍留在 UI（界面职责）。
        const backupName = buildBackupName(new Date());

        // M3（技术审计）：持久进度通知必须持有引用并在所有出口 hide，否则永不消失
        const progressNotice = progressHandle('backup-yuan', `⏳ 正在备份元文件 → ${backupName}...`);
        this.running = true;
        try {
            const result = await backupMetaFiles({ app: this.app });
            // 有些目录扫描失败时，备份可能整棵子树缺失：不能走下面的成功文案（AR34）。
            const scanFailures = result.scanFailures ?? [];
            if (!result.ok && scanFailures.length > 0) {
                new Notice(t('backupYuan.scanIncomplete', {
                    dirs: String(scanFailures.length),
                    sample: scanFailures.slice(0, 3).join('、'),
                    copied: String(result.copied ?? 0),
                }), 10000);
                return;
            }

            if (!result.ok && result.error === 'meta-empty') {
                new Notice('❌ 元文件为空，无法备份', 5000);
                return;
            }
            if (!result.ok && (result.failed ?? 0) > 0) {
                new Notice(`⚠️ 备份不完整：${result.copied ?? 0} 个成功，${result.failed} 个失败（详见控制台）`, 10000);
                return;
            }
            if (!result.ok) {
                new Notice(`❌ 备份失败：${result.error || '未知原因'}`, 10000);
                return;
            }
            new Notice(`✅ 备份完成：${result.backupName}（${result.copied ?? 0} 个文件）`, 6000);
            this.close();
        } catch (error) {
            log.warn('[BackupYuan] backup failed:', error);
            new Notice(`❌ 备份失败：${error instanceof Error ? error.message : String(error)}`, 10000);
        } finally {
            this.running = false;
            progressNotice.hide();
        }
    }



    /**
     * onClose 方法。
     */
    onClose(): void {
        this.running = false;
        const { contentEl } = this;
        contentEl.empty();
    }
}