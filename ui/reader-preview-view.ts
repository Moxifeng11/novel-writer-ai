/**
 * reader-preview-view.ts — 读者预览（本地只读正文 + 互动点）
 *
 * 读者选择写入 `05-读者互动/responses/`，不修改章节正文。
 */
import { ItemView, Notice, WorkspaceLeaf } from 'obsidian';
import type NovelWriterPlugin from '@/main';
import { t } from '@/i18n';
import { listProjectIds } from '@/shared/project-catalog';
import { getChaptersForProject, type ChapterListEntry } from '@/ui/project-utils';
import { ReaderInteractionStore } from '@/services/reader-interaction-store';
import {
    buildInteractionReport,
    layoutInteractions,
    splitReaderParagraphs,
    type ReaderInteractionPoint,
    type ReaderResponse,
} from '@/shared/reader-interaction';

/** 读者预览视图类型 */
export const VIEW_TYPE_READER_PREVIEW = 'novel-writer-reader-preview';

/** 读者预览视图 */
export class ReaderPreviewView extends ItemView {
    private project = '';
    private activeChapter: ChapterListEntry | null = null;
    private store: ReaderInteractionStore;
    private activePoints: ReaderInteractionPoint[] = [];
    private activeResponses: ReaderResponse[] = [];
    /** 渲染代际：切章/切项目/关闭后，迟到的异步读结果必须丢弃，避免旧章内容盖住新章。 */
    private renderSeq = 0;

    /** @param leaf 工作区叶子 @param plugin 插件实例 */
    constructor(leaf: WorkspaceLeaf, private readonly plugin: NovelWriterPlugin) {
        super(leaf);
        this.store = new ReaderInteractionStore(this.app);
    }

    /** 返回视图类型标识
     * @returns 视图类型标识
     */
    getViewType(): string {
        return VIEW_TYPE_READER_PREVIEW;
    }

    /** 返回视图显示名
     * @returns 视图显示名
     */
    getDisplayText(): string {
        return t('readerPreview.title');
    }

    /** 返回视图图标
     * @returns 视图图标
     */
    getIcon(): string {
        return 'book-open';
    }

    /** 关闭视图时让在途的分章读取结果失效
     * @returns 关闭完成
     */
    async onClose(): Promise<void> {
        this.renderSeq += 1;
        await super.onClose();
    }

    /** 打开视图并渲染
     * @returns 打开完成
     */
    async onOpen(): Promise<void> {
        this.project = this.plugin.getActiveProject() || listProjectIds(this.app)[0] || '';
        this.render();
    }

    private render(): void {
        const root = this.contentEl;
        const seq = ++this.renderSeq;
        root.empty();
        root.addClass('nw-reader-preview');

        const header = root.createDiv({ cls: 'nw-rp-header' });
        header.createEl('h2', { text: t('readerPreview.title'), cls: 'nw-rp-title' });

        const projects = listProjectIds(this.app);
        const projectSelect = header.createEl('select', { cls: 'dropdown' });
        for (const project of projects) {
            const option = projectSelect.createEl('option', { value: project, text: project.split('/').pop() || project });
            if (project === this.project) option.selected = true;
        }
        projectSelect.addEventListener('change', () => {
            this.project = projectSelect.value;
            this.activeChapter = null;
            this.render();
        });

        const exportBtn = header.createEl('button', {
            cls: 'nw-rp-export',
            text: t('readerPreview.exportResults'),
        });
        exportBtn.addEventListener('click', () => { void this.exportActiveChapter(); });

        const body = root.createDiv({ cls: 'nw-rp-body' });
        const list = body.createDiv({ cls: 'nw-rp-chapters' });
        const content = body.createDiv({ cls: 'nw-rp-content' });

        if (!this.project) {
            content.createDiv({ cls: 'nw-rp-empty', text: t('readerPreview.needProject') });
            return;
        }

        const chapters = getChaptersForProject(this.app, this.project).filter((entry) => entry.file);
        if (chapters.length === 0) {
            content.createDiv({ cls: 'nw-rp-empty', text: t('readerPreview.noChapters') });
            return;
        }

        for (const chapter of chapters) {
            const item = list.createDiv({
                cls: `nw-rp-chapter${this.activeChapter?.chapter === chapter.chapter ? ' is-active' : ''}`,
                text: chapter.title || chapter.chapter,
            });
            item.addEventListener('click', () => {
                this.activeChapter = chapter;
                this.render();
            });
        }

        const current = this.activeChapter
            ?? chapters.find((entry) => entry.chapter === chapters[0].chapter)
            ?? chapters[0];
        this.activeChapter = current;
        void this.renderChapter(content, current, seq);
    }

    /** 渲染单章正文与互动点
     * @param container 内容容器
     * @param chapter 章节条目
     * @param seq 渲染代际；异步返回时代际已变则丢弃本次结果
     * @returns 渲染完成
     */
    private async renderChapter(container: HTMLElement, chapter: ChapterListEntry, seq: number): Promise<void> {
        container.empty();
        // 切章瞬间旧章的互动点/回复仍在字段里；先清空，避免新章正文加载完成前点导出，
        // 把旧章互动数据写成新章的导出报告。
        this.activePoints = [];
        this.activeResponses = [];
        if (!chapter.file) return;
        const project = this.project;
        const text = await this.app.vault.cachedRead(chapter.file);
        if (seq !== this.renderSeq) return;
        const points = (await this.store.list(project))
            .filter((point) => point.chapter === chapter.chapter);
        if (seq !== this.renderSeq) return;
        const responses = await this.store.listResponses(project, chapter.chapter);
        if (seq !== this.renderSeq) return;
        this.activePoints = points;
        this.activeResponses = responses;

        // 按段揭示：有 revealAfter 的互动点插到「第一个包含锚点的段落」之后，
        // 读者读到那一段才看到问题；无锚点/锚点未命中的仍落在末尾（不丢点）。
        const paragraphs = splitReaderParagraphs(stripFrontmatter(text));
        const layout = layoutInteractions(paragraphs, points);
        const bodyEl = container.createDiv({ cls: 'nw-rp-body-text' });
        if (paragraphs.length === 0) {
            bodyEl.createDiv({ cls: 'nw-rp-empty', text: t('readerPreview.emptyBody') });
        }
        paragraphs.forEach((paragraph, index) => {
            bodyEl.createEl('p', { cls: 'nw-rp-paragraph', text: paragraph });
            for (const point of layout.inline.get(index) ?? []) {
                this.renderInteraction(bodyEl, point, responses, false);
            }
        });

        if (layout.trailing.length === 0) return;
        const interactionWrap = container.createDiv({ cls: 'nw-rp-interactions' });
        interactionWrap.createEl('h3', { text: t('readerPreview.interactions') });
        for (const point of layout.trailing) {
            this.renderInteraction(interactionWrap, point, responses, Boolean(point.revealAfter?.trim()));
        }
    }

    /** 导出当前章节的互动结果（写 05-读者互动/导出/，不动正文） */
    private async exportActiveChapter(): Promise<void> {
        const chapter = this.activeChapter;
        if (!chapter || !this.project) return;
        if (this.activePoints.length === 0) {
            new Notice(t('readerPreview.exportEmpty'), 4000);
            return;
        }
        try {
            const report = buildInteractionReport(this.project, chapter.chapter, this.activePoints, this.activeResponses);
            const path = await this.store.exportReport(this.project, chapter.chapter, report);
            new Notice(t('readerPreview.exported', { path }), 6000);
        } catch (error) {
            new Notice(t('readerPreview.exportFailed', {
                message: error instanceof Error ? error.message : String(error),
            }), 6000);
        }
    }

    /** 渲染单个互动点
     * @param container 互动区容器
     * @param point 互动点
     * @param responses 已有选择记录
     * @returns 无
     */
    private renderInteraction(
        container: HTMLElement,
        point: ReaderInteractionPoint,
        responses: Array<{ interactionId: string; choice: string }>,
        anchorMissing = false,
    ): void {
        const card = container.createDiv({ cls: 'nw-rp-interaction' });
        /** 同一张卡片的提交互斥：双击时第二次点击直接丢弃，避免重复写回应 */
        let submitting = false;
        const submit = (choice: string, button?: HTMLButtonElement): void => {
            if (!choice || submitting) return;
            submitting = true;
            if (button) button.disabled = true;
            void this.store.recordResponse(this.project, point.chapter, {
                interactionId: point.id,
                choice,
                at: Date.now(),
            }).then(() => this.render()).catch(() => {
                submitting = false;
                if (button) button.disabled = false;
                new Notice(t('readerPreview.submitFailed'), 5000);
            });
        };
        card.createDiv({ cls: 'nw-rp-interaction-prompt', text: point.prompt });
        if (anchorMissing) {
            card.createDiv({ cls: 'nw-rp-interaction-hint', text: t('readerPreview.anchorMissing') });
        }
        const related = responses.filter((response) => response.interactionId === point.id);
        if (point.type !== 'comment' && related.length > 0) {
            const counts = new Map<string, number>();
            for (const response of related) {
                counts.set(response.choice, (counts.get(response.choice) || 0) + 1);
            }
            const summary = point.options
                .map((option) => `${option} ${counts.get(option) || 0}`)
                .join(' · ');
            card.createDiv({ cls: 'nw-rp-interaction-stats', text: t('readerPreview.votes', { summary }) });
        }
        if (point.type === 'comment' && related.length > 0) {
            card.createDiv({ cls: 'nw-rp-interaction-stats', text: t('readerPreview.commentCount', { count: related.length }) });
        }
        const selected = related.find((response) => response.choice);
        if (selected) {
            card.createDiv({ cls: 'nw-rp-interaction-selected', text: t('readerPreview.selected', { choice: selected.choice }) });
            return;
        }
        if (point.type === 'comment') {
            const input = card.createEl('textarea', {
                cls: 'nw-rp-comment',
                attr: { placeholder: t('readerPreview.commentPlaceholder'), rows: '2' },
            });
            const send = card.createEl('button', { text: t('readerPreview.send') });
            send.addEventListener('click', () => submit(input.value.trim(), send));
            return;
        }
        const options = card.createDiv({ cls: 'nw-rp-options' });
        for (const option of point.options) {
            const btn = options.createEl('button', { text: option });
            btn.addEventListener('click', () => submit(option, btn));
        }
    }
}

function stripFrontmatter(text: string): string {
    const value = String(text || '');
    if (!value.startsWith('---\n')) return value;
    const end = value.indexOf('\n---', 4);
    return end >= 0 ? value.slice(end + 4).trimStart() : value;
}
