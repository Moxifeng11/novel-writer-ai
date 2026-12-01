import { App } from 'obsidian';
import { t } from '@/i18n';
import type NovelWriterPlugin from '@/main';
import type { EndingTractionEngine, EndingTractionState, PlotThread } from '@/engine/ending-traction-engine';
import { CoWriteFacade } from '@/ui/services/co-write-facade';
import { showErrorNotice } from '@/ui/components/notice-helpers';
import { createLogger } from '@/shared/logger';
import type { SceneCardAuditResult } from '@/shared/scene-card-audit';
import { sceneCardFieldLabel } from './scene-card-audit-controller';

const log = createLogger('FullWriterCheckup');

/** 自动体检最小间隔（毫秒）。checkTraction 每次读分卷大纲，避免频繁 IO。 */
const MIN_INTERVAL_MS = 20_000;

/**
 * 把底层 AI 错误翻成用户能行动的一句话。
 * 密钥 / 鉴权类统一指向设置页，其余原样透出，避免又变成「看不懂的技术细节」。
 * @param raw - 引擎记录的原始错误信息
 * @returns 面向用户的错误文案
 */
export function checkupErrorText(raw: string): string {
    if (/401|403|authenticat|unauthor|api[\s_-]?key|invalid key/i.test(raw)) {
        return t('fullwriter.ck.errorAuth');
    }
    return raw;
}

const RISK_LABEL: Record<EndingTractionState['divergenceRisk'], string> = {
    low: t('fullwriter.ck.riskLow'),
    medium: t('fullwriter.ck.riskMid'),
    high: t('fullwriter.ck.riskHigh'),
};

const RISK_CLASS: Record<EndingTractionState['divergenceRisk'], string> = {
    low: 'nw-fw-checkup-risk nw-fw-checkup-risk--low',
    medium: 'nw-fw-checkup-risk nw-fw-checkup-risk--medium',
    high: 'nw-fw-checkup-risk nw-fw-checkup-risk--high',
};

const THREAD_TYPE_LABEL: Record<PlotThread['type'], string> = {
    main: t('fullwriter.ck.threadMain'),
    subplot: t('fullwriter.ck.threadSub'),
    romance: t('fullwriter.ck.threadRomance'),
    mystery: t('fullwriter.ck.threadMystery'),
};

const THREAD_STATUS_LABEL: Record<PlotThread['status'], string> = {
    active: t('fullwriter.ck.statusActive'),
    dormant: t('fullwriter.ck.statusDormant'),
    resolved: t('fullwriter.ck.statusResolved'),
    abandoned: t('fullwriter.ck.statusAbandoned'),
};

/**
 * 写作体检条依赖。
 */
export interface FullWriterCheckupDeps {
    app: App;
    plugin: NovelWriterPlugin;
    getProject: () => string;
    getVolume: () => string;
    getChapterNum: () => number;
    /** 单测注入点：默认按项目新建并 initialize 真实的 EndingTractionEngine */
    createEngine?: (project: string) => Promise<EndingTractionEngine>;
    /** 分镜卡审计（旁路）；失败只显示不可用，不影响结尾牵引力体检 */
    getSceneAudit?: () => Promise<SceneCardAuditResult | null>;
}

/**
 * 全屏写作视图的「写作体检」条。
 *
 * 复用 EndingTractionEngine.checkTraction（先正则解析分卷大纲，规则没命中才回退 AI），
 * 展示整体进度 / 偏离风险 / 首要建议，可展开看全部情节线与建议。
 * AI 回退失败时引擎会记录原因，这里把原因显式画出来并给一次性 Notice，
 * 避免「密钥无效」被显示成「未解析到情节线」。
 * 与协同写作的 LiveAnalysisController 解耦：那边强依赖 CoWritingView 的编辑器与面板。
 */
export class FullWriterCheckupController {
    private readonly deps: FullWriterCheckupDeps;

    /** 已弹过 Notice 的「项目|原因」组合，避免每次切章都重复提示 */
    private readonly notifiedErrors = new Set<string>();

    private rootEl: HTMLElement | null = null;
    private progressEl: HTMLElement | null = null;
    private fillEl: HTMLElement | null = null;
    private riskEl: HTMLElement | null = null;
    private sceneAuditEl: HTMLElement | null = null;
    private tipEl: HTMLElement | null = null;
    private timeEl: HTMLElement | null = null;
    private detailBtn: HTMLElement | null = null;
    private refreshBtn: HTMLElement | null = null;
    private detailsEl: HTMLElement | null = null;

    private engine: EndingTractionEngine | null = null;
    private engineProject = '';
    private lastState: EndingTractionState | null = null;
    private lastSceneAudit: SceneCardAuditResult | null = null;
    private sceneAuditError = '';
    private lastAt = 0;
    private seq = 0;
    private busy = false;
    private expanded = false;

    constructor(deps: FullWriterCheckupDeps) {
        this.deps = deps;
    }

    /**
     * 挂载体检条。重复调用会先释放旧 DOM，避免容器重渲染后残留引用。
     * @param container - 宿主容器（全屏写作主容器）
     */
    render(container: HTMLElement): void {
        this.dispose();
        const root = container.createDiv({ cls: 'novel-writer-fw-checkup' });
        const row = root.createDiv({ cls: 'nw-fw-checkup-row' });

        row.createSpan({ text: '🎯', cls: 'nw-fw-checkup-icon' });
        row.createSpan({ text: t('fullwriter.ck.title'), cls: 'nw-fw-checkup-title' });
        this.progressEl = row.createSpan({ text: '—', cls: 'nw-fw-checkup-progress' });

        const track = row.createDiv({ cls: 'nw-fw-checkup-track' });
        this.fillEl = track.createDiv({ cls: 'nw-fw-checkup-fill' });

        this.riskEl = row.createSpan({ text: t('fullwriter.ck.riskNone'), cls: 'nw-fw-checkup-risk' });
        this.sceneAuditEl = row.createSpan({ text: '', cls: 'nw-fw-checkup-scene' });
        this.tipEl = row.createSpan({ text: t('fullwriter.ck.waiting'), cls: 'nw-fw-checkup-tip' });

        const actions = row.createDiv({ cls: 'nw-fw-checkup-actions' });
        this.timeEl = actions.createSpan({ text: '', cls: 'nw-fw-checkup-time' });
        this.refreshBtn = actions.createEl('button', { text: t('common.refresh'), cls: 'nw-fw-checkup-btn' });
        this.refreshBtn.onclick = () => { void this.refresh(true); };
        this.detailBtn = actions.createEl('button', { text: t('fullwriter.ck.detailBtn'), cls: 'nw-fw-checkup-btn nw-fw-checkup-btn--detail' });
        this.detailBtn.onclick = () => this.toggleDetails();

        this.detailsEl = root.createDiv({ cls: 'nw-fw-checkup-details' });

        this.rootEl = root;
        void this.refresh(true);
    }

    /**
     * 刷新体检结果。
     * @param force - true 时忽略最小间隔（手动刷新 / 正文生成完成后）
     */
    async refresh(force = false): Promise<void> {
        if (!this.rootEl) return;
        const project = this.deps.getProject();
        const chapterNum = this.deps.getChapterNum();
        if (!project || !chapterNum) {
            this.applyIdle(t('fullwriter.ck.idleHint'));
            return;
        }
        if (this.busy) return;
        if (!force && this.lastAt > 0 && Date.now() - this.lastAt < MIN_INTERVAL_MS) return;

        const volumeNum = parseInt(String(this.deps.getVolume()).replace(/\D/g, ''), 10) || 1;
        const token = ++this.seq;
        this.busy = true;
        this.setControlsEnabled(false);
        this.paintTip(t('fullwriter.ck.checking'), false);

        try {
            const engine = await this.ensureEngine(project);
            if (token !== this.seq) return;
            const state = await engine.checkTraction(volumeNum, chapterNum);
            if (token !== this.seq) return;
            await this.refreshSceneAudit();
            if (token !== this.seq) return;
            this.lastAt = Date.now();
            this.applyState(state);
            this.reportPlotParseFailure(engine, state);
        } catch (e) {
            if (token !== this.seq) return;
            const message = e instanceof Error ? e.message : String(e);
            log.warn('体检失败:', e);
            this.paintTip(t('fullwriter.ck.checkFailed', { msg: message }), true);
        } finally {
            if (token === this.seq) {
                this.busy = false;
                this.setControlsEnabled(true);
            }
        }
    }

    /** 释放 DOM 引用与引擎缓存（视图卸载时调用） */
    dispose(): void {
        this.seq += 1;
        this.busy = false;
        this.rootEl?.empty();
        this.rootEl = null;
        this.progressEl = null;
        this.fillEl = null;
        this.riskEl = null;
        this.sceneAuditEl = null;
        this.tipEl = null;
        this.timeEl = null;
        this.detailBtn = null;
        this.refreshBtn = null;
        this.detailsEl = null;
        this.engine = null;
        this.engineProject = '';
        this.lastState = null;
        this.lastSceneAudit = null;
        this.sceneAuditError = '';
        this.lastAt = 0;
    }

    /** 分镜卡审计是旁路：失败只记录，不影响主检查 */
    private async refreshSceneAudit(): Promise<void> {
        this.lastSceneAudit = null;
        this.sceneAuditError = '';
        if (!this.deps.getSceneAudit) return;
        try {
            this.lastSceneAudit = await this.deps.getSceneAudit();
        } catch (e) {
            this.sceneAuditError = e instanceof Error ? e.message : String(e);
        }
    }

    private paintSceneAudit(): void {
        const el = this.sceneAuditEl;
        if (!el) return;
        if (this.sceneAuditError) {
            el.textContent = t('fullwriter.ck.sceneAuditUnavailable');
            el.className = 'nw-fw-checkup-scene nw-fw-checkup-scene--error';
            return;
        }
        const audit = this.lastSceneAudit;
        if (!audit) {
            el.textContent = '';
            el.className = 'nw-fw-checkup-scene';
            return;
        }
        el.textContent = audit.empty
            ? t('fullwriter.sceneAudit.empty')
            : t('fullwriter.ck.sceneAuditSummary', { done: audit.complete, total: audit.total });
        el.className = audit.empty || audit.incomplete > 0
            ? 'nw-fw-checkup-scene nw-fw-checkup-scene--warn'
            : 'nw-fw-checkup-scene nw-fw-checkup-scene--ok';
    }

    private async ensureEngine(project: string): Promise<EndingTractionEngine> {
        if (this.engine && this.engineProject === project) return this.engine;
        const engine = this.deps.createEngine
            ? await this.deps.createEngine(project)
            : await this.createDefaultEngine(project);
        this.engine = engine;
        this.engineProject = project;
        return engine;
    }

    private async createDefaultEngine(project: string): Promise<EndingTractionEngine> {
        // 不直接 new：EndingTractionEngine 在引擎守卫里是 allowedInstances=1 的 p1-deferred 类，
        // 统一走 CoWriteFacade.createEndingTractionEngine（唯一构造点，同 monitor-panel-a/b）。
        const facade = new CoWriteFacade({ plugin: this.deps.plugin });
        return facade.createEndingTractionEngine(project);
    }

    /**
     * 情节线为空且引擎记录了 AI 解析失败时，把真实原因写进提示并给一次性 Notice。
     * 只有「确实尝试过 AI 但失败」才改写，纯大纲缺失仍走引擎自带的建议文案。
     * @param engine - 当前项目的情节线引擎
     * @param state - 本次体检结果
     */
    private reportPlotParseFailure(engine: EndingTractionEngine, state: EndingTractionState): void {
        if (state.threads.length > 0) return;
        const raw = typeof engine.getPlotThreadError === 'function' ? engine.getPlotThreadError() : null;
        if (!raw) return;
        const message = checkupErrorText(raw);
        this.paintTip(t('fullwriter.ck.checkUnavailable', { msg: message }), true);
        const key = `${this.engineProject}|${message}`;
        if (this.notifiedErrors.has(key)) return;
        this.notifiedErrors.add(key);
        showErrorNotice(t('fullwriter.ck.errorNotice', { msg: message }), {
            title: t('fullwriter.ck.errorNoticeTitle'),
        });
    }

    private applyState(state: EndingTractionState): void {
        this.lastState = state;
        const pct = Math.max(0, Math.min(100, Math.round(state.overallProgress)));
        if (this.progressEl) this.progressEl.textContent = `${pct}%`;
        if (this.fillEl) {
            this.fillEl.classList.remove('nw-fw-checkup-fill--empty');
            this.fillEl.style.setProperty('--nw-fw-checkup-pct', `${pct}%`);
        }
        if (this.riskEl) {
            this.riskEl.textContent = t('fullwriter.ck.riskValue', { level: RISK_LABEL[state.divergenceRisk] });
            this.riskEl.className = RISK_CLASS[state.divergenceRisk];
        }
        const tip = state.recommendations[0] ?? t('fullwriter.ck.stableTip');
        this.paintTip(tip, false);
        if (this.timeEl) this.timeEl.textContent = t('fullwriter.ck.lastChecked', { time: formatClock(new Date()) });
        this.paintSceneAudit();
        this.renderDetails(state);
    }

    private applyIdle(message: string): void {
        this.lastSceneAudit = null;
        this.sceneAuditError = '';
        this.paintSceneAudit();
        if (this.progressEl) this.progressEl.textContent = '—';
        // 空态用修饰类归零进度条（门禁禁止字面量内联样式，动态值才允许写 CSS 变量）
        this.fillEl?.classList.add('nw-fw-checkup-fill--empty');
        if (this.riskEl) {
            this.riskEl.textContent = t('fullwriter.ck.riskNone');
            this.riskEl.className = 'nw-fw-checkup-risk';
        }
        this.paintTip(message, false);
        if (this.timeEl) this.timeEl.textContent = '';
        this.setControlsEnabled(false);
        this.detailsEl?.empty();
    }

    private paintTip(text: string, isError: boolean): void {
        if (!this.tipEl) return;
        this.tipEl.textContent = text;
        this.tipEl.title = text;
        this.tipEl.className = isError
            ? 'nw-fw-checkup-tip nw-fw-checkup-tip--error'
            : 'nw-fw-checkup-tip';
    }

    private setControlsEnabled(enabled: boolean): void {
        for (const btn of [this.refreshBtn, this.detailBtn]) {
            if (!btn) continue;
            // 直接写 DOM 属性：按钮是 <button>，禁用态交给浏览器渲染
            (btn as HTMLButtonElement).disabled = !enabled;
        }
    }

    private toggleDetails(): void {
        this.expanded = !this.expanded;
        if (this.detailBtn) this.detailBtn.textContent = this.expanded ? t('fullwriter.ck.collapseBtn') : t('fullwriter.ck.detailBtn');
        this.detailsEl?.toggleClass('nw-fw-checkup-details--open', this.expanded);
    }

    private renderDetails(state: EndingTractionState): void {
        if (!this.detailsEl) return;
        this.detailsEl.empty();

        const threads = state.threads;
        const title = this.detailsEl.createDiv({ cls: 'nw-fw-checkup-detail-title' });
        title.textContent = t('fullwriter.ck.threadsTitle', { count: threads.length });
        if (threads.length === 0) {
            this.detailsEl.createDiv({ cls: 'nw-fw-checkup-detail-item', text: t('fullwriter.ck.noThreads') });
        }
        for (const thread of threads) {
            const row = this.detailsEl.createDiv({ cls: 'nw-fw-checkup-thread' });
            row.createSpan({ text: thread.name, cls: 'nw-fw-checkup-thread-name' });
            row.createSpan({
                text: `${THREAD_TYPE_LABEL[thread.type]} · ${THREAD_STATUS_LABEL[thread.status]}`,
                cls: 'nw-fw-checkup-thread-meta',
            });
            const track = row.createDiv({ cls: 'nw-fw-checkup-track nw-fw-checkup-track--sm' });
            const fill = track.createDiv({ cls: 'nw-fw-checkup-fill' });
            fill.style.setProperty('--nw-fw-checkup-pct', `${Math.max(0, Math.min(100, Math.round(thread.currentProgress)))}%`);
            row.createSpan({ text: `${Math.round(thread.currentProgress)}%`, cls: 'nw-fw-checkup-thread-pct' });
        }

        this.detailsEl.createDiv({ cls: 'nw-fw-checkup-detail-title', text: t('fullwriter.ck.suggestionsTitle') });
        if (state.recommendations.length === 0) {
            this.detailsEl.createDiv({ cls: 'nw-fw-checkup-detail-item', text: t('fullwriter.ck.noSuggestions') });
        }
        for (const rec of state.recommendations) {
            this.detailsEl.createDiv({ cls: 'nw-fw-checkup-detail-item', text: rec });
        }

        this.detailsEl.createDiv({ cls: 'nw-fw-checkup-detail-title', text: t('fullwriter.ck.sceneAuditTitle') });
        if (this.sceneAuditError) {
            this.detailsEl.createDiv({ cls: 'nw-fw-checkup-detail-item', text: t('fullwriter.ck.sceneAuditUnavailable') });
            return;
        }
        const audit = this.lastSceneAudit;
        if (!audit) {
            this.detailsEl.createDiv({ cls: 'nw-fw-checkup-detail-item', text: t('fullwriter.ck.waiting') });
            return;
        }
        if (audit.empty) {
            this.detailsEl.createDiv({ cls: 'nw-fw-checkup-detail-item', text: t('fullwriter.sceneAudit.empty') });
            return;
        }
        const errors = audit.issues.filter((issue) => issue.severity === 'error');
        if (errors.length === 0) {
            this.detailsEl.createDiv({
                cls: 'nw-fw-checkup-detail-item',
                text: t('fullwriter.sceneAudit.count', { done: audit.complete, total: audit.total }),
            });
            return;
        }
        for (const issue of errors) {
            this.detailsEl.createDiv({
                cls: 'nw-fw-checkup-detail-item',
                text: `${t('fullwriter.sceneAudit.sceneLabel', { n: issue.sceneIndex })} · ${t('fullwriter.ck.sceneAuditMissing', { fields: sceneCardFieldLabel(issue.field) })}`,
            });
        }
    }
}

/** 最近体检时间只用时分，避免整行抖动 */
function formatClock(date: Date): string {
    const pad = (n: number): string => String(n).padStart(2, '0');
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
