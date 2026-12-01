/**
 * scene-card-audit-controller.ts — 专注模式右栏「分镜卡体检」卡片
 *
 * 只读当前章节的 Scene 展开文件并展示完整度；点击问题切到
 * `sceneExpand` 步骤。无项目/无章节/无场景卡时给出明确空态。
 */
import type { App } from 'obsidian';
import { t } from '@/i18n';
import { readSceneCardAudit } from '@/services/scene-card-audit-service';
import type { SceneCardAuditResult, SceneCardIssue } from '@/shared/scene-card-audit';

/** 分镜卡体检控制器依赖 */
export interface SceneCardAuditDeps {
    app: App;
    getProject: () => string;
    getVolume: () => string;
    getChapterNum: () => number;
    onOpenSceneStep: () => void;
}

const FIELD_LABEL_KEYS: Record<string, string> = {
    pov: 'fullwriter.sceneAudit.field.pov',
    time: 'fullwriter.sceneAudit.field.time',
    location: 'fullwriter.sceneAudit.field.location',
    objective: 'fullwriter.sceneAudit.field.objective',
    conflict: 'fullwriter.sceneAudit.field.conflict',
    turn: 'fullwriter.sceneAudit.field.turn',
    exit_state: 'fullwriter.sceneAudit.field.exit_state',
    entry_state: 'fullwriter.sceneAudit.field.entry_state',
    emotion_arc: 'fullwriter.sceneAudit.field.emotion_arc',
    foreshadow_plant: 'fullwriter.sceneAudit.field.foreshadow_plant',
    foreshadow_recover: 'fullwriter.sceneAudit.field.foreshadow_recover',
    craft_notes: 'fullwriter.sceneAudit.field.craft_notes',
};

/** 字段名 → 当前语言文案；供体检条详情复用
 * @param field 场景卡字段名
 * @returns 当前语言下的字段文案
 */
export function sceneCardFieldLabel(field: string): string {
    return t(FIELD_LABEL_KEYS[field] || field);
}

/** 分镜卡体检卡片控制器 */
export class SceneCardAuditController {
    private readonly deps: SceneCardAuditDeps;
    private root: HTMLElement | null = null;
    private bodyEl: HTMLElement | null = null;
    private refreshToken = 0;
    private lastResult: SceneCardAuditResult | null = null;

    /** @param deps 读取项目/章节与跳转步骤的回调 */
    constructor(deps: SceneCardAuditDeps) {
        this.deps = deps;
    }

    /** 挂载到容器顶部（右栏上下文面板内），并立即刷新
     * @param container 右栏上下文面板根节点
     * @returns 无
     */
    render(container: HTMLElement): void {
        const root = container.createDiv({ cls: 'nw-fw-scene-audit' });
        container.prepend(root);
        this.root = root;

        const header = root.createDiv({ cls: 'nw-fw-scene-audit-header' });
        header.createSpan({ text: t('fullwriter.sceneAudit.title'), cls: 'nw-fw-scene-audit-title' });
        const refreshBtn = header.createEl('button', {
            text: t('fullwriter.sceneAudit.refresh'),
            cls: 'nw-fw-scene-audit-refresh',
        });
        refreshBtn.addEventListener('click', () => { void this.refresh(); });

        this.bodyEl = root.createDiv({ cls: 'nw-fw-scene-audit-body' });
        void this.refresh();
    }

    /** 重新读取当前章节并渲染；切章/保存后调用
     * @returns 刷新完成
     */
    async refresh(): Promise<void> {
        const token = ++this.refreshToken;
        const body = this.bodyEl;
        if (!body) return;

        const project = this.deps.getProject();
        const chapterNum = this.deps.getChapterNum();
        if (!project || !chapterNum) {
            this.lastResult = null;
            body.empty();
            body.createDiv({ text: t('fullwriter.sceneAudit.needProject'), cls: 'nw-fw-scene-audit-empty' });
            return;
        }

        try {
            const volNum = parseInt(this.deps.getVolume().match(/\d+/)?.[0] || '1', 10);
            const result = await readSceneCardAudit(this.deps.app, project, volNum, chapterNum);
            if (token !== this.refreshToken) return;
            this.lastResult = result;
            this.renderResult(body, result);
        } catch (e) {
            if (token !== this.refreshToken) return;
            this.lastResult = null;
            body.empty();
            body.createDiv({
                text: `${t('fullwriter.sceneAudit.unavailable')}: ${e instanceof Error ? e.message : String(e)}`,
                cls: 'nw-fw-scene-audit-empty',
            });
        }
    }

    /** 最近一次审计结果（契约测试/体检条复用）
     * @returns 最近一次审计结果；未刷新时为 null
     */
    getLastResult(): SceneCardAuditResult | null {
        return this.lastResult;
    }

    /** 释放 DOM 引用
     * @returns 无
     */
    dispose(): void {
        this.refreshToken += 1;
        this.root = null;
        this.bodyEl = null;
        this.lastResult = null;
    }

    private renderResult(body: HTMLElement, result: SceneCardAuditResult): void {
        body.empty();

        const summary = body.createDiv({ cls: 'nw-fw-scene-audit-summary' });
        summary.createSpan({ text: t('fullwriter.sceneAudit.count', { done: result.complete, total: result.total }) });
        if (!result.empty) {
            summary.createSpan({
                text: t('fullwriter.sceneAudit.coverage', { pct: result.coverage }),
                cls: 'nw-fw-scene-audit-coverage',
            });
        }

        if (result.empty) {
            body.createDiv({ text: t('fullwriter.sceneAudit.empty'), cls: 'nw-fw-scene-audit-empty' });
            body.createDiv({ text: t('fullwriter.sceneAudit.emptyHint'), cls: 'nw-fw-scene-audit-hint' });
            this.renderOpenButton(body);
            return;
        }

        const byScene = new Map<number, { name: string; errors: SceneCardIssue[]; warns: SceneCardIssue[] }>();
        for (const issue of result.issues) {
            const entry = byScene.get(issue.sceneIndex) ?? { name: issue.sceneName, errors: [], warns: [] };
            if (issue.severity === 'error') entry.errors.push(issue);
            else entry.warns.push(issue);
            byScene.set(issue.sceneIndex, entry);
        }

        for (const [sceneIndex, entry] of byScene) {
            if (!entry.errors.length && !entry.warns.length) continue;
            const row = body.createDiv({ cls: 'nw-fw-scene-audit-row' });
            row.addEventListener('click', () => this.deps.onOpenSceneStep());
            const label = entry.name
                ? `${t('fullwriter.sceneAudit.sceneLabel', { n: sceneIndex })}：${entry.name}`
                : t('fullwriter.sceneAudit.sceneLabel', { n: sceneIndex });
            row.createDiv({ text: label, cls: 'nw-fw-scene-audit-scene' });
            if (entry.errors.length) {
                row.createDiv({
                    text: t('fullwriter.sceneAudit.missingFields', { fields: this.fieldNames(entry.errors) }),
                    cls: 'nw-fw-scene-audit-missing',
                });
            }
            if (entry.warns.length) {
                row.createDiv({
                    text: t('fullwriter.sceneAudit.optionalFields', { fields: this.fieldNames(entry.warns) }),
                    cls: 'nw-fw-scene-audit-optional',
                });
            }
        }

        if (result.incomplete > 0) this.renderOpenButton(body);
    }

    private renderOpenButton(parent: HTMLElement): void {
        const btn = parent.createEl('button', {
            text: t('fullwriter.sceneAudit.openScene'),
            cls: 'nw-fw-scene-audit-open',
        });
        btn.addEventListener('click', () => this.deps.onOpenSceneStep());
    }

    private fieldNames(issues: readonly SceneCardIssue[]): string {
        const seen = new Set<string>();
        const names: string[] = [];
        for (const issue of issues) {
            if (seen.has(issue.field)) continue;
            seen.add(issue.field);
            names.push(sceneCardFieldLabel(issue.field));
        }
        return names.join('、');
    }
}
