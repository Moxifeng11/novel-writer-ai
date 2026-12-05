/**
 * dashboard-status.ts — 协同写作状态栏与人工率仪表盘
 *
 * 从 `ui/co-writing-view.ts` 抽出：字数/目标/保存状态展示、精准模式人工率面板。
 * 纯格式化函数与 DOM 渲染分离，便于锁定字数进度与脏状态判定。
 */
import { isDirtySaveState, parseSaveState } from '@/ui/co-writing/save-state';
import { t } from '@/i18n';

/** 状态栏宿主。 */
export interface StatusBarHost {
    /** 状态栏容器 */
    statusBar: HTMLElement | null;
    /** 字数展示元素 */
    wordCountDisplay: { setText(text: string): void } | null;
    /** 目标展示元素 */
    wordGoalDisplay: { setText(text: string): void; setAttribute?(name: string, value: string): void } | null;
    /** 项目名 */
    project: string;
    /** 卷名 */
    volume: string;
    /** 章节名 */
    chapterName: string;
    /** 章号 */
    chapterNum: number;
    /** 正文 */
    editorText: string;
    /** 目标字数 */
    wordGoal: number;
    /** 目标来源短标签（大纲/项目/默认）；不传则不标注 */
    wordGoalSource?: string;
}

/**
 * 生成状态栏文本。
 *
 * @param opts - 状态栏字段（项目/卷/章节/字数）
 * @param opts.project - 项目名
 * @param opts.volume - 卷名
 * @param opts.chapterName - 章节名
 * @param opts.chapterNum - 章号
 * @param opts.wordCount - 字数
 * @returns 状态栏文本
 * @example
 * ```ts
 * formatStatusLine({ project: '项目', volume: '第1卷', chapterName: '风起', chapterNum: 3, wordCount: 1200 });
 * ```
 */
export function formatStatusLine(opts: {
    project: string;
    volume: string;
    chapterName: string;
    chapterNum: number;
    wordCount: number;
}): string {
    return t('cowrite.dash.statusLine', { project: opts.project || t('cowrite.dash.noProject'), volume: opts.volume, chapter: opts.chapterName || `第${opts.chapterNum}章`, words: opts.wordCount });
}

/**
 * 计算目标字数进度（0–100）。
 *
 * @param count - 当前字数
 * @param goal - 目标字数
 * @returns 进度百分比
 * @example
 * ```ts
 * computeWordGoalProgress(1500, 3000);
 * ```
 */
export function computeWordGoalProgress(count: number, goal: number): number {
    return Math.min(100, Math.round(count / goal * 100));
}

/**
 * 是否为未保存/加载中的脏状态。
 *
 * @param state - 保存状态文本
 * @returns 是否显示脏标记
 * @example
 * ```ts
 * isDirtyState('编辑中');
 * ```
 */
export function isDirtyState(state: string): boolean {
    // i18n 跨层数据⑤：先按枚举解析（兼容历史中文/英文文案），解析不到再按中文兜底
    const parsed = parseSaveState(state);
    return parsed ? isDirtySaveState(parsed) : state !== '已保存' && state !== '已加载';
}

/**
 * 渲染状态栏字数与目标。
 *
 * @param host - 状态栏宿主
 * @example
 * ```ts
 * renderStatusBar({ statusBar, wordCountDisplay, wordGoalDisplay, project, volume, chapterName, chapterNum, editorText, wordGoal });
 * ```
 */
export function renderStatusBar(host: StatusBarHost): void {
    if (!host.statusBar) return;
    const count = host.editorText.trim().length;
    // 原地更新文本，不做 empty() + createSpan 整栏重建：
    // 每次自动保存会刷新 2 次（saving/saved），整栏重建既产生 DOM 抖动，
    // 也会把「待结算」徽标等其它子节点一起抹掉（结算检查是异步追加的）。
    const line = formatStatusLine({
        project: host.project,
        volume: host.volume,
        chapterName: host.chapterName,
        chapterNum: host.chapterNum,
        wordCount: count,
    });
    const existing = host.statusBar.firstElementChild;
    if (existing) {
        existing.setText(line);
    } else {
        // 首次写入：先清掉可能残留的裸文本节点，再建 span。
        // 只更新 firstElementChild 会把旧文本留在原地，出现两句互相矛盾的状态（缺陷 94）。
        host.statusBar.empty();
        host.statusBar.createSpan({ text: line });
    }
    host.wordCountDisplay?.setText(String(count));
    if (host.wordGoalDisplay) {
        const progress = computeWordGoalProgress(count, host.wordGoal);
        // E-03：标注目标来源，避免用户误以为是全局默认值
        const sourceTag = host.wordGoalSource ? `（${host.wordGoalSource}）` : '';
        host.wordGoalDisplay.setText(t('cowrite.dash.goalProgress', { goal: host.wordGoal, source: sourceTag, progress }));
        host.wordGoalDisplay.setAttribute?.('title', host.wordGoalSource
            ? t('cowrite.dash.goalSourceTip', { source: host.wordGoalSource })
            : t('cowrite.dash.goalTip'));
    }
}

/**
 * 更新保存状态显示。
 *
 * @param display - 保存状态元素
 * @param state - 状态文本
 * @example
 * ```ts
 * updateSaveStateDisplay(display, '编辑中');
 * ```
 */
export function updateSaveStateDisplay(
    display: (HTMLElement & { setText(text: string): void; toggleClass(cls: string, value: boolean): void }) | null,
    state: string,
): void {
    if (!display) return;
    display.setText(state);
    display.toggleClass('is-dirty', isDirtyState(state));
}
