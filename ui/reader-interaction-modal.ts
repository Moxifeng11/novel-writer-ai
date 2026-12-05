/**
 * reader-interaction-modal.ts — 为某个场景编辑读者互动点
 *
 * 从场景卡工具栏打开；数据写 `05-读者互动/interactions.json`，不写正文。
 */
import { App, Modal, Notice } from 'obsidian';
import { t } from '@/i18n';
import { ReaderInteractionStore } from '@/services/reader-interaction-store';
import {
    validateInteractionPoint,
    type ReaderInteractionPoint,
    type ReaderInteractionType,
} from '@/shared/reader-interaction';

const TYPE_I18N: Record<ReaderInteractionType, string> = {
    choice: 'readerInteraction.type.choice',
    poll: 'readerInteraction.type.poll',
    comment: 'readerInteraction.type.comment',
};

const ERROR_I18N: Record<string, string> = {
    'chapter-required': 'readerInteraction.error.chapterRequired',
    'scene-required': 'readerInteraction.error.sceneRequired',
    'prompt-required': 'readerInteraction.error.promptRequired',
    'options-required': 'readerInteraction.error.optionsRequired',
};

/** 读者互动点编辑弹窗 */
export class ReaderInteractionModal extends Modal {
    private readonly store: ReaderInteractionStore;
    private readonly project: string;
    private readonly chapter: string;
    private readonly sceneIndex: number;
    private editingId = '';
    /** 保存中：防止双击为同一条新互动点生成两个随机 id */
    private saving = false;
    /** 列表渲染代际：连续保存/删除时只允许最后一次结果落到列表 */
    private listSeq = 0;
    private listEl: HTMLElement | null = null;
    private typeSelect!: HTMLSelectElement;
    private promptInput!: HTMLInputElement;
    private optionsInput!: HTMLTextAreaElement;
    private revealInput!: HTMLInputElement;

    constructor(app: App, project: string, chapter: string, sceneIndex: number) {
        super(app);
        this.store = new ReaderInteractionStore(app);
        this.project = project;
        this.chapter = chapter;
        this.sceneIndex = sceneIndex;
    }

    /** 渲染表单与已有互动点
     * @returns 无
     */
    onOpen(): void {
        this.modalEl.addClass('nw-reader-interaction-modal');
        this.titleEl.setText(t('readerInteraction.title', { chapter: this.chapter, scene: this.sceneIndex }));
        this.renderForm();
        this.listEl = this.contentEl.createDiv({ cls: 'nw-ri-list' });
        void this.refreshList();
    }

    /** 清理弹窗内容
     * @returns 无
     */
    onClose(): void {
        // 关闭后迟到的 list 结果不再渲染到已分离的 DOM
        this.listSeq += 1;
        this.listEl = null;
        this.contentEl.empty();
    }

    private renderForm(): void {
        const form = this.contentEl.createDiv({ cls: 'nw-ri-form' });

        this.typeSelect = form.createEl('select', { cls: 'dropdown' });
        const types: ReaderInteractionType[] = ['choice', 'poll', 'comment'];
        for (const type of types) {
            this.typeSelect.createEl('option', { value: type, text: t(TYPE_I18N[type]) });
        }

        this.promptInput = form.createEl('input', {
            cls: 'nw-ri-input',
            attr: { placeholder: t('readerInteraction.promptPlaceholder') },
        });
        this.optionsInput = form.createEl('textarea', {
            cls: 'nw-ri-input',
            attr: { placeholder: t('readerInteraction.optionsPlaceholder'), rows: '3' },
        });
        this.revealInput = form.createEl('input', {
            cls: 'nw-ri-input',
            attr: { placeholder: t('readerInteraction.revealPlaceholder') },
        });

        const actions = form.createDiv({ cls: 'nw-ri-actions' });
        const saveBtn = actions.createEl('button', { text: t('readerInteraction.save'), cls: 'mod-cta' });
        saveBtn.addEventListener('click', () => { void this.save(); });
        const resetBtn = actions.createEl('button', { text: t('readerInteraction.reset') });
        resetBtn.addEventListener('click', () => this.resetForm());
    }

    private async save(): Promise<void> {
        if (this.saving) return;
        const point: ReaderInteractionPoint = {
            id: this.editingId || `ri-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            chapter: this.chapter,
            sceneIndex: this.sceneIndex,
            type: this.typeSelect.value as ReaderInteractionType,
            prompt: this.promptInput.value.trim(),
            options: this.optionsInput.value.split('\n').map((line) => line.trim()).filter(Boolean),
            revealAfter: this.revealInput.value.trim() || undefined,
        };
        const error = validateInteractionPoint(point);
        if (error) {
            new Notice(t(ERROR_I18N[error] || 'readerInteraction.error.promptRequired'), 5000);
            return;
        }
        this.saving = true;
        try {
            await this.store.upsert(this.project, point);
            new Notice(t('readerInteraction.saved'), 3000);
            this.resetForm();
            await this.refreshList();
        } catch {
            new Notice(t('readerInteraction.saveFailed'), 6000);
        } finally {
            this.saving = false;
        }
    }

    private async refreshList(): Promise<void> {
        const list = this.listEl;
        if (!list) return;
        const seq = ++this.listSeq;
        const points = (await this.store.list(this.project))
            .filter((point) => point.chapter === this.chapter && point.sceneIndex === this.sceneIndex);
        if (seq !== this.listSeq || list !== this.listEl) return;
        list.empty();
        if (points.length === 0) {
            list.createDiv({ cls: 'nw-ri-empty', text: t('readerInteraction.empty') });
            return;
        }
        for (const point of points) {
            const row = list.createDiv({ cls: 'nw-ri-item' });
            row.createDiv({ cls: 'nw-ri-item-title', text: `[${t(TYPE_I18N[point.type])}] ${point.prompt}` });
            row.createDiv({ cls: 'nw-ri-item-options', text: point.options.join(' / ') });
            const edit = row.createEl('button', { text: t('readerInteraction.edit') });
            edit.addEventListener('click', () => this.fillForm(point));
            const del = row.createEl('button', { text: t('readerInteraction.delete') });
            del.addEventListener('click', () => {
                void this.store.remove(this.project, point.id)
                    .then(() => this.refreshList())
                    .catch(() => {
                        new Notice(t('readerInteraction.deleteFailed'), 6000);
                    });
            });
        }
    }

    private fillForm(point: ReaderInteractionPoint): void {
        this.editingId = point.id;
        this.typeSelect.value = point.type;
        this.promptInput.value = point.prompt;
        this.optionsInput.value = point.options.join('\n');
        this.revealInput.value = point.revealAfter || '';
    }

    private resetForm(): void {
        this.editingId = '';
        this.promptInput.value = '';
        this.optionsInput.value = '';
        this.revealInput.value = '';
    }
}
