/**
 * pending-bodies-modal.ts — 待确认正文管理（生成四态的「待确认」出口）
 *
 * `.pending/` 里的正文由 `BodyWriter.write({ requireConfirm: true })` 产生
 * （目前主链路是「续写规划」）。这里集中展示并提供「采用 / 弃用」，
 * 避免用户只能看到一条路径提示、还要自己找文件。
 */
import { App, Modal, Notice } from 'obsidian';
import {
    adoptPendingBody,
    discardPendingBody,
    listPendingBodies,
    type PendingBodyItem,
} from '@/engine/pending-body-service';
import { showErrorNotice, showSuccessNotice } from '@/ui/components/notice-helpers';
import { prepareSideDrawer } from '@/ui/components/side-drawer';
import { t } from '@/i18n';

/**
 * 待确认正文弹窗。
 */
export class PendingBodiesModal extends Modal {
    private readonly project: string;
    private listEl: HTMLElement | null = null;
    private detailEl: HTMLElement | null = null;
    private items: PendingBodyItem[] = [];
    private selected: PendingBodyItem | null = null;
    /** 加载代际：关闭后迟到扫描结果丢弃，避免写入已分离的 DOM */
    private loadSeq = 0;
    /** 采用/弃用防重入：双击只执行一次写入 */
    private resolving = false;

    /**
     * @param app - Obsidian 应用
     * @param project - 项目路径
     */
    constructor(app: App, project: string) {
        super(app);
        this.project = project;
    }

    /** 打开时加载。 */
    onOpen(): void {
        this.modalEl.addClass('nw-scope', 'nw-modal');
        if (!prepareSideDrawer(this)) {
            new Notice(t('sideDrawer.finishCurrent'));
            this.close();
            return;
        }
        this.titleEl.setText(t('pendingBodies.title'));
        this.contentEl.empty();
        this.contentEl.addClass('nw-pending-bodies');
        const content = this.contentEl.createDiv({ cls: 'nw-pending-bodies-content' });
        this.listEl = content.createDiv({ cls: 'nw-pending-bodies-list' });
        this.detailEl = content.createDiv({ cls: 'nw-pending-bodies-detail' });
        void this.load();
    }

    /** 关闭时清空。 */
    onClose(): void {
        this.loadSeq += 1;
        this.listEl = null;
        this.detailEl = null;
        this.resolving = false;
        this.contentEl.empty();
    }

    /** 扫描并渲染列表。 */
    private async load(): Promise<void> {
        const listEl = this.listEl;
        if (!listEl) return;
        const seq = ++this.loadSeq;
        listEl.empty();
        const items = await listPendingBodies(this.app, this.project);
        if (seq !== this.loadSeq || listEl !== this.listEl) return;
        this.items = items;
        if (this.items.length === 0) {
            listEl.createEl('p', { cls: 'nw-pending-bodies-empty', text: t('pendingBodies.empty') });
            if (this.detailEl) this.detailEl.empty();
            this.selected = null;
            return;
        }
        if (!this.selected || !this.items.some((item) => item.path === this.selected?.path)) {
            this.selected = this.items[0];
        }
        for (const item of this.items) {
            const row = listEl.createDiv({ cls: 'nw-pending-bodies-item' });
            row.dataset.path = item.path;
            row.tabIndex = 0;
            row.setAttribute('role', 'button');
            row.addEventListener('keydown', (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                this.selected = item;
                this.renderDetail();
                this.markSelected();
            });
            row.createDiv({ cls: 'nw-pending-bodies-name', text: item.chapterName });
            row.createDiv({
                cls: 'nw-pending-bodies-meta',
                text: t('pendingBodies.itemMeta', { words: String(item.wordCount) }),
            });
            row.addEventListener('click', () => {
                this.selected = item;
                this.renderDetail();
                this.markSelected();
            });
        }
        this.markSelected();
        this.renderDetail();
    }

    /** 选中态 */
    private markSelected(): void {
        if (!this.listEl) return;
        for (const el of this.listEl.querySelectorAll('.nw-pending-bodies-item')) {
            const row = el as HTMLElement;
            row.toggleClass('is-selected', row.dataset.path === this.selected?.path);
        }
    }

    /** 右侧详情 */
    private renderDetail(): void {
        if (!this.detailEl || !this.selected) return;
        const item = this.selected;
        this.detailEl.empty();
        this.detailEl.createEl('h4', { text: item.chapterName });
        this.detailEl.createDiv({
            cls: 'nw-pending-bodies-meta',
            text: t('pendingBodies.detailMeta', { words: String(item.wordCount) }),
        });
        this.detailEl.createEl('code', { cls: 'nw-pending-bodies-path', text: item.targetPath });
        this.detailEl.createEl('pre', { cls: 'nw-pending-bodies-preview', text: item.preview });
        const actions = this.detailEl.createDiv({ cls: 'nw-pending-bodies-actions' });
        const adopt = actions.createEl('button', {
            cls: 'nw-btn nw-btn-primary',
            text: t('pendingBodies.adopt'),
        });
        adopt.addEventListener('click', () => void this.resolve('adopt'));
        const discard = actions.createEl('button', {
            cls: 'nw-btn nw-btn-secondary',
            text: t('pendingBodies.discard'),
        });
        discard.addEventListener('click', () => void this.resolve('discard'));
    }

    /** 采用/弃用当前项 */
    private async resolve(action: 'adopt' | 'discard'): Promise<void> {
        if (this.resolving || !this.selected) return;
        this.resolving = true;
        const item = this.selected;
        try {
            if (action === 'adopt') {
                const path = await adoptPendingBody(this.app, this.project, item);
                showSuccessNotice(t('pendingBodies.adopted', { path }));
            } else {
                await discardPendingBody(this.app, item);
                showSuccessNotice(t('pendingBodies.discarded', { name: item.chapterName }));
            }
            this.selected = null;
            await this.load();
        } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            showErrorNotice(t('pendingBodies.failed', { error: message }));
        } finally {
            this.resolving = false;
        }
    }
}
