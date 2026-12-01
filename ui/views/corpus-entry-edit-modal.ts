import { App, Modal, Setting } from 'obsidian';
import type { CorpusEntry } from '@/engine/corpus/corpus-types';
import type { CorpusEntryEdit } from '@/engine/corpus/corpus-merge';
import { t } from '@/i18n';

/**
 * 语料条目人工编辑弹窗。
 *
 * 只收集作者显式改动的字段（标题/摘要/标签），落盘由调用方走
 * {@link import('@/engine/corpus/corpus-merge').applyCorpusEdit} 与 CorpusStore 完成，
 * 保证「合并/编辑」与检索共用同一套字段口径。
 */
export class CorpusEntryEditModal extends Modal {
    private readonly entry: CorpusEntry;
    private readonly onSave: (edit: CorpusEntryEdit) => void;
    private titleValue: string;
    private summaryValue: string;
    private tagsValue: string;

    constructor(app: App, entry: CorpusEntry, onSave: (edit: CorpusEntryEdit) => void) {
        super(app);
        this.entry = entry;
        this.onSave = onSave;
        this.titleValue = entry.title;
        this.summaryValue = entry.summary;
        this.tagsValue = entry.tags.join('，');
    }

    /** 渲染标题/摘要/标签三段表单与取消、保存按钮；保存时把改动交给构造时传入的 onSave。 */
    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass('nw-corpus-edit-modal');
        contentEl.createEl('h2', { text: t('knowledgebase.corpus.editTitle') });

        new Setting(contentEl)
            .setName(t('knowledgebase.corpus.fieldTitle'))
            .addText((text) => text
                .setValue(this.titleValue)
                .onChange((value) => { this.titleValue = value; }));

        new Setting(contentEl)
            .setName(t('knowledgebase.corpus.fieldSummary'))
            .addTextArea((area) => {
                area.setValue(this.summaryValue);
                area.inputEl.rows = 5;
                area.onChange((value) => { this.summaryValue = value; });
            });

        new Setting(contentEl)
            .setName(t('knowledgebase.corpus.fieldTags'))
            .setDesc(t('knowledgebase.corpus.fieldTagsDesc'))
            .addText((text) => text
                .setValue(this.tagsValue)
                .onChange((value) => { this.tagsValue = value; }));

        const actions = contentEl.createDiv({ cls: 'modal-button-container' });
        actions.createEl('button', {
            text: t('knowledgebase.corpus.cancel'),
        }).addEventListener('click', () => this.close());
        const save = actions.createEl('button', {
            cls: 'mod-cta',
            text: t('knowledgebase.corpus.save'),
        });
        save.addEventListener('click', () => {
            this.onSave(this.collect());
            this.close();
        });
    }

    /** 关闭弹窗时清空内容，避免复用时残留旧条目文本。 */
    onClose(): void {
        this.contentEl.empty();
    }

    private collect(): CorpusEntryEdit {
        return {
            title: this.titleValue,
            summary: this.summaryValue,
            tags: this.tagsValue.split(/[,，、;；]+/u).map((tag) => tag.trim()).filter((tag) => tag.length > 0),
        };
    }
}
