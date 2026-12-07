/**
 * usage-ledger-modal.ts — AI 用量账本
 *
 * 展示最近 AI 调用的 token/耗时/状态汇总，以及按模型/按项目/按来源分布；
 * 数据来自 services/usage-ledger（插件数据目录，不进用户 vault）。
 */
import { App, Modal } from 'obsidian';
import type NovelWriterPlugin from '@/main';
import {
    dailyTrend,
    pricingSourceByModel,
    getUsageLedger,
    summarizeUsageFailures,
    type UsageRecord,
    type UsageFailureKind,
} from '@/services/usage-ledger';
import { t } from '@/i18n';
import { createEmptyState } from './components/empty-state';

/**
 * 失败类别 → 文案（AR77 缺陷 126）。
 *
 * 账本里每条失败都带完整错误文本，旧界面只显示「N 失败」这个数字，
 * 用户无法知道「为什么失败」。这里按类别聚合展示，并附一条代表性原文。
 */
const FAILURE_LABEL: Record<UsageFailureKind, () => string> = {
    'key-locked': () => t('usageLedger.failure.keyLocked'),
    auth: () => t('usageLedger.failure.auth'),
    quota: () => t('usageLedger.failure.quota'),
    'rate-limit': () => t('usageLedger.failure.rateLimit'),
    timeout: () => t('usageLedger.failure.timeout'),
    network: () => t('usageLedger.failure.network'),
    server: () => t('usageLedger.failure.server'),
    aborted: () => t('usageLedger.failure.aborted'),
    other: () => t('usageLedger.failure.other'),
};

function formatTokens(value: number): string {
    if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
    if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
    return String(value);
}

function formatDuration(ms: number): string {
    if (ms >= 60_000) return `${Math.round(ms / 60_000)}m${Math.round((ms % 60_000) / 1000)}s`;
    if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
    return `${ms}ms`;
}

/**
 * 费用聚合展示（元）：有任何已计费记录时显示金额，否则（未配置单价）显示 '—'。
 */
function formatCostYuan(value: number): string {
    return value > 0 ? `¥${value.toFixed(4)}` : '—';
}

/**
 * AI 用量账本弹窗。
 */
export class UsageLedgerModal extends Modal {
    private readonly plugin: NovelWriterPlugin;
    private bodyEl: HTMLElement | null = null;
    private unsubscribe: (() => void) | null = null;
    /**
     * 打开代际：账本 load 是异步的，用户可能在加载完成前就关闭弹窗。
     * 关闭后 onOpen 的续体不能继续订阅/渲染，否则订阅永远没人取消，
     * 账本每次记账都会回调到已销毁的弹窗。
     */
    private openSeq = 0;

    /**
     * @param app - Obsidian 应用实例
     * @param plugin - 插件实例
     */
    constructor(app: App, plugin: NovelWriterPlugin) {
        super(app);
        this.plugin = plugin;
    }

    /** 打开并订阅账本变化。 */
    async onOpen(): Promise<void> {
        const seq = ++this.openSeq;
        this.modalEl.addClass('nw-scope', 'nw-modal');
        this.titleEl.setText('💰 AI 用量账本');
        this.contentEl.empty();
        this.contentEl.addClass('nw-usage-ledger');
        this.bodyEl = this.contentEl.createDiv();
        const ledger = getUsageLedger(this.plugin.app);
        await ledger.load();
        if (seq !== this.openSeq) return;
        this.unsubscribe = ledger.subscribe(() => this.render());
        this.render();
    }

    /** 关闭时取消订阅。 */
    onClose(): void {
        this.openSeq += 1;
        this.unsubscribe?.();
        this.unsubscribe = null;
        this.bodyEl = null;
        this.contentEl.empty();
    }

    private render(): void {
        if (!this.bodyEl) return;
        this.bodyEl.empty();
        const ledger = getUsageLedger(this.plugin.app);
        const records = ledger.list(200);
        const summary = ledger.summary(200);
        const pricingSources = pricingSourceByModel(records);

        const head = this.bodyEl.createDiv({ cls: 'nw-project-health-head' });
        head.createEl('h3', { text: '最近调用' });
        const refresh = head.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: '刷新' });
        refresh.addEventListener('click', () => this.render());
        const clear = head.createEl('button', { cls: 'nw-btn nw-btn-secondary', text: '清空' });
        clear.addEventListener('click', () => {
            void ledger.clear().then(() => this.render());
        });

        const summaryEl = this.bodyEl.createDiv({ cls: 'nw-usage-summary' });
        const cards: Array<[string, string]> = [
            ['调用', `${summary.okCalls} 成功 / ${summary.failedCalls} 失败`],
            ['Token', `${formatTokens(summary.totalTokens)}（入 ${formatTokens(summary.promptTokens)} / 出 ${formatTokens(summary.completionTokens)}）`],
            ['总耗时', formatDuration(summary.durationMs)],
            ['费用(元)', formatCostYuan(summary.costYuan)],
        ];
        for (const [label, value] of cards) {
            const card = summaryEl.createDiv({ cls: 'nw-usage-card' });
            card.createDiv({ cls: 'nw-usage-card-label', text: label });
            card.createDiv({ cls: 'nw-usage-card-value', text: value });
        }

        // 最近 14 天趋势（token 柱高 + 费用标注），缺数据日期补 0 保持连续
        const trend = dailyTrend(records, 14);
        const trendEl = this.bodyEl.createDiv({ cls: 'nw-usage-trend' });
        trendEl.createEl('h4', { text: '最近 14 天' });
        const chart = trendEl.createDiv({ cls: 'nw-usage-trend-chart' });
        const maxTokens = Math.max(1, ...trend.map(point => point.tokens));
        for (const point of trend) {
            const column = chart.createDiv({ cls: 'nw-usage-trend-col' });
            const height = Math.max(2, Math.round((point.tokens / maxTokens) * 100));
            const bar = column.createDiv({ cls: 'nw-usage-trend-bar' });
            bar.style.height = `${height}%`;
            if (point.tokens === 0) bar.addClass('nw-is-empty');
            column.setAttribute('title', `${point.date} · ${formatTokens(point.tokens)} token · ${point.calls} 次 · ${formatCostYuan(point.costYuan)} 元`);
            column.createDiv({ cls: 'nw-usage-trend-label', text: point.date.slice(5) });
        }

        // 失败原因聚合（AR77 缺陷 126）：只给「N 失败」数字，用户无法判断该改什么配置。
        // 账本里每条失败都带完整错误文本，这里按类别聚合并附一条原文。
        const failureGroups = summarizeUsageFailures(records);
        if (failureGroups.length > 0) {
            const failuresEl = this.bodyEl.createDiv({ cls: 'nw-usage-failures' });
            failuresEl.createEl('h4', { text: t('usageLedger.failureTitle', { count: summary.failedCalls }) });
            const table = failuresEl.createEl('table', { cls: 'nw-usage-table' });
            const failHead = table.createEl('tr');
            for (const label of [
                t('usageLedger.failureKind'),
                t('usageLedger.failureCount'),
                t('usageLedger.failureSample'),
            ]) failHead.createEl('th', { text: label });
            for (const group of failureGroups) {
                const row = table.createEl('tr');
                row.createEl('td', { text: FAILURE_LABEL[group.kind]() });
                row.createEl('td', { text: String(group.count) });
                const sample = String(group.sample || '').replace(/\s+/g, ' ').trim();
                const sampleCell = row.createEl('td', {
                    text: sample.length > 120 ? `${sample.slice(0, 120)}…` : (sample || '—'),
                    cls: 'nw-usage-failure-sample',
                });
                if (sample) sampleCell.setAttribute('title', sample);
            }
        }

        if (summary.byModel.length > 0) {
            const models = this.bodyEl.createDiv({ cls: 'nw-usage-models' });
            const pricingNote = models.createEl('p', { cls: 'nw-usage-note' });
            pricingNote.setText('费用为估算值：优先用「设置 → API → 编辑模型」里填写的单价；未填写的模型按内置参考价估算，可随时覆盖。');
            models.createEl('h4', { text: '按模型' });
            const table = models.createEl('table', { cls: 'nw-usage-table' });
            const headRow = table.createEl('tr');
            for (const label of ['模型', '调用', 'Token', '耗时', '费用(元)', '计价']) headRow.createEl('th', { text: label });
            for (const model of summary.byModel) {
                const row = table.createEl('tr');
                row.createEl('td', { text: model.model });
                row.createEl('td', { text: `${model.okCalls}✓ / ${model.failedCalls}✗` });
                row.createEl('td', { text: formatTokens(model.totalTokens) });
                row.createEl('td', { text: formatDuration(model.durationMs) });
                row.createEl('td', { text: formatCostYuan(model.costYuan) });
            row.createEl('td', { text: pricingSources[model.model] === 'user' ? '自定义' : (pricingSources[model.model] === 'default' ? '参考价' : '—') });
            }
        }

        // 按项目：依赖调用链挂的 usage scope；「(未归因)」行偏大说明有调用点漏挂归因
        if (summary.byProject.length > 0) {
            const projects = this.bodyEl.createDiv({ cls: 'nw-usage-projects' });
            projects.createEl('h4', { text: '按项目' });
            const table = projects.createEl('table', { cls: 'nw-usage-table' });
            const headRow = table.createEl('tr');
            for (const label of ['项目', '调用', 'Token', '耗时']) headRow.createEl('th', { text: label });
            for (const project of summary.byProject) {
                const row = table.createEl('tr');
                row.createEl('td', { text: project.project });
                row.createEl('td', { text: `${project.okCalls}✓ / ${project.failedCalls}✗` });
                row.createEl('td', { text: formatTokens(project.totalTokens) });
                row.createEl('td', { text: formatDuration(project.durationMs) });
            }
        }

        // 按来源：哪条链（步骤/单元写作/Agent/裸 AI）最烧 token 一目了然
        if (summary.bySource.length > 0) {
            const sources = this.bodyEl.createDiv({ cls: 'nw-usage-sources' });
            sources.createEl('h4', { text: '按来源' });
            const table = sources.createEl('table', { cls: 'nw-usage-table' });
            const headRow = table.createEl('tr');
            for (const label of ['来源', '调用', 'Token']) headRow.createEl('th', { text: label });
            for (const source of summary.bySource) {
                const row = table.createEl('tr');
                row.createEl('td', { text: source.source });
                row.createEl('td', { text: String(source.calls) });
                row.createEl('td', { text: formatTokens(source.totalTokens) });
            }
        }

        if (records.length === 0) {
            this.bodyEl.appendChild(createEmptyState({
                icon: 'chart',
                title: t('emptyState.usageEmpty.title'),
                description: t('emptyState.usageEmpty.desc'),
            }));
            return;
        }

        const list = this.bodyEl.createDiv({ cls: 'nw-usage-list' });
        for (const record of records.slice(0, 50)) this.renderRecord(list, record);
    }

    private renderRecord(host: HTMLElement, record: UsageRecord): void {
        const row = host.createDiv({ cls: `nw-usage-row nw-is-${record.status}` });
        const main = row.createDiv({ cls: 'nw-usage-row-main' });
        main.createSpan({ cls: 'nw-usage-model', text: record.model });
        main.createSpan({
            cls: 'nw-usage-status',
            text: record.status === 'ok' ? '✅' : record.status === 'aborted' ? '⏹ 已取消' : '❌',
        });
        // 归因徽标：来源必有；项目/步骤仅在实际归因到时展示（对应三条调用链的 scope）
        const attribution: string[] = [`来源 ${record.source}`];
        if (record.project) {
            attribution.push(record.stepKey ? `${record.project} · ${record.stepKey}` : record.project);
        }
        const meta = [
            new Date(record.at).toLocaleString(),
            `${formatTokens(record.totalTokens)} tok`,
            formatDuration(record.durationMs),
            ...attribution,
            // 配置了单价的记录追加估算费用；未配置不显示（避免误导为 0 元）
            ...(record.costYuan !== undefined ? [`¥${record.costYuan.toFixed(4)}`] : []),
        ];
        row.createDiv({
            cls: 'nw-usage-meta',
            text: `${meta.join(' · ')}${record.error ? ` · ${record.error}` : ''}`,
        });
    }
}
