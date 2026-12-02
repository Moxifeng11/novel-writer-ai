/**
 * context-metrics-modal.ts — 上下文注入量体检面板
 *
 * 展示 `plugin.measureContextMetrics` 的结果：旧策略整份注入 vs 当前场景精确注入，
 * 以及结论与建议（是否值得开启严格模式/去重开关）。
 *
 * 2026-12-02（T2）：新增「最近一次生成的模块账本」，直接读取 step-runner 记录的
 * 注入账本，按模块列出字符/token/占比；token 统一用 shared/context-budget 的
 * 2.2 字/token 口径，不再与面板各用一套 chars/2。
 */

import { App, Modal } from 'obsidian';
import type NovelWriterPlugin from '@/main';
import { t } from '@/i18n';
import { CHARS_PER_TOKEN } from '@/shared/context-budget';

/**
 * 注入量体检面板。
 */
export class ContextMetricsModal extends Modal {
    /** 加载代际：关闭后迟到的统计结果不再渲染 */
    private loadSeq = 0;

    /**
     * @param app - Obsidian 应用
     * @param plugin - 插件实例
     * @param project - 项目路径
     */
    constructor(
        app: App,
        private readonly plugin: NovelWriterPlugin,
        private readonly project: string,
    ) {
        super(app);
    }

    /** 打开面板并加载数据 */
    onOpen(): void {
        const seq = ++this.loadSeq;
        const { contentEl } = this;
        contentEl.empty();
        contentEl.createEl('h3', { text: t('contextMetrics.title') });
        contentEl.createEl('p', {
            text: t('contextMetrics.project', { project: this.project }),
            cls: 'setting-item-description',
        });
        const loading = contentEl.createEl('p', { text: t('contextMetrics.loading') });

        void this.load(loading, seq);
    }

    /** 关闭时清理 */
    onClose(): void {
        this.loadSeq += 1;
        this.contentEl.empty();
    }

    /** 加载并渲染统计结果 */
    private async load(loading: HTMLElement, seq: number): Promise<void> {
        try {
            const result = await this.plugin.measureContextMetrics(this.project, 1);
            if (seq !== this.loadSeq) return;
            loading.remove();
            const { contentEl } = this;
            const table = contentEl.createEl('table');
            const head = table.createEl('thead').createEl('tr');
            head.createEl('th', { text: t('contextMetrics.colStrategy') });
            head.createEl('th', { text: t('contextMetrics.colChars') });
            head.createEl('th', { text: t('contextMetrics.colTokens') });
            const body = table.createEl('tbody');
            const beforeRow = body.createEl('tr');
            beforeRow.createEl('td', { text: t('contextMetrics.legacyRow', { count: String(result.legacyFiles) }) });
            beforeRow.createEl('td', { text: String(result.beforeChars) });
            beforeRow.createEl('td', { text: String(Math.ceil(result.beforeChars / CHARS_PER_TOKEN)) });
            const afterRow = body.createEl('tr');
            afterRow.createEl('td', { text: t('contextMetrics.sceneRow') });
            afterRow.createEl('td', { text: String(result.afterChars) });
            afterRow.createEl('td', { text: String(Math.ceil(result.afterChars / CHARS_PER_TOKEN)) });

            contentEl.createEl('h4', { text: t('contextMetrics.conclusion') });
            contentEl.createEl('pre', { text: result.report });

            const ratio = result.beforeChars > 0 ? Math.round((1 - result.afterChars / result.beforeChars) * 1000) / 10 : 0;
            contentEl.createEl('p', {
                text: ratio >= 50
                    ? t('contextMetrics.ratioHigh', { pct: String(ratio) })
                    : t('contextMetrics.ratioLow', { pct: String(ratio) }),
            });

            this.renderRecentLedger(contentEl);
        } catch (error) {
            if (seq !== this.loadSeq) return;
            loading.setText(t('contextMetrics.failed', { msg: error instanceof Error ? error.message : String(error) }));
        }
    }

    /** 最近一次正文生成的逐模块账本（内存中，来自 step-runner） */
    private renderRecentLedger(contentEl: HTMLElement): void {
        const recent = this.plugin.getLastInjectionLedger(this.project);
        contentEl.createEl('h4', { text: t('contextMetrics.recentTitle') });
        if (!recent) {
            contentEl.createEl('p', { text: t('contextMetrics.recentEmpty'), cls: 'setting-item-description' });
            return;
        }
        contentEl.createEl('p', {
            text: t('contextMetrics.recentMeta', {
                chapter: recent.chapter,
                time: new Date(recent.recordedAt).toLocaleString(),
            }),
            cls: 'setting-item-description',
        });
        const ledgerTable = contentEl.createEl('table');
        const head = ledgerTable.createEl('thead').createEl('tr');
        head.createEl('th', { text: t('contextMetrics.colModule') });
        head.createEl('th', { text: t('contextMetrics.colCategory') });
        head.createEl('th', { text: t('contextMetrics.colChars') });
        head.createEl('th', { text: t('contextMetrics.colTokens') });
        head.createEl('th', { text: t('contextMetrics.colShare') });
        const body = ledgerTable.createEl('tbody');
        const total = recent.ledger.totalEstTokens;
        for (const entry of recent.ledger.entries) {
            const row = body.createEl('tr');
            row.createEl('td', { text: entry.label || entry.key });
            row.createEl('td', { text: entry.category });
            row.createEl('td', { text: String(entry.chars) });
            row.createEl('td', { text: String(entry.estTokens) });
            const pct = total > 0 ? Math.round((entry.estTokens / total) * 100) : 0;
            row.createEl('td', { text: t('contextMetrics.share', { pct: String(pct) }) });
        }
    }
}
