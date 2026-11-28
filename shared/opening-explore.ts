/**
 * opening-explore.ts — 开书探讨（云笔 11 步的本地实现）
 *
 * 云笔用 11 步逐步问出「开篇/世界观/主角/金手指/冲突/势力/力量/货币/地图/情节脉络/自由讨论」，
 * 每步带引导说明、输入占位与快速想法；情节脉络强制依赖前 9 步。
 *
 * 本仓把它落到 `01-世界架构/设定库.md` 的受管块：
 * - 写在这里 = 自动进入正文上下文（settingLib），不需要再造一套消费方
 * - 每步独立标记，重复保存幂等，手改外层内容不丢
 *
 * 纯函数；读写盘由 `engine/opening-explore-service.ts` 负责。
 */

/** 单个探讨步骤 */
export interface OpeningExploreStep {
    /** 稳定 ID（写进标记） */
    id: string;
    /** 设定库里的中文小标题 */
    heading: string;
    /** 标题文案键 */
    titleKey: string;
    /** 引导说明文案键 */
    guideKey: string;
    /** 输入占位文案键 */
    placeholderKey: string;
    /** 快速想法文案键（3 条） */
    ideaKeys: [string, string, string];
    /** 前置步骤（全部有答案才解锁） */
    dependsOn?: string[];
}

/** 11 步定义（顺序即展示顺序） */
export const OPENING_EXPLORE_STEPS: readonly OpeningExploreStep[] = [
    {
        id: 'hook',
        heading: '开篇钩子',
        titleKey: 'openingExplore.steps.hook.title',
        guideKey: 'openingExplore.steps.hook.guide',
        placeholderKey: 'openingExplore.steps.hook.placeholder',
        ideaKeys: ['openingExplore.steps.hook.idea1', 'openingExplore.steps.hook.idea2', 'openingExplore.steps.hook.idea3'],
    },
    {
        id: 'world',
        heading: '世界观',
        titleKey: 'openingExplore.steps.world.title',
        guideKey: 'openingExplore.steps.world.guide',
        placeholderKey: 'openingExplore.steps.world.placeholder',
        ideaKeys: ['openingExplore.steps.world.idea1', 'openingExplore.steps.world.idea2', 'openingExplore.steps.world.idea3'],
    },
    {
        id: 'protagonist',
        heading: '主角身份',
        titleKey: 'openingExplore.steps.protagonist.title',
        guideKey: 'openingExplore.steps.protagonist.guide',
        placeholderKey: 'openingExplore.steps.protagonist.placeholder',
        ideaKeys: ['openingExplore.steps.protagonist.idea1', 'openingExplore.steps.protagonist.idea2', 'openingExplore.steps.protagonist.idea3'],
    },
    {
        id: 'cheat',
        heading: '金手指',
        titleKey: 'openingExplore.steps.cheat.title',
        guideKey: 'openingExplore.steps.cheat.guide',
        placeholderKey: 'openingExplore.steps.cheat.placeholder',
        ideaKeys: ['openingExplore.steps.cheat.idea1', 'openingExplore.steps.cheat.idea2', 'openingExplore.steps.cheat.idea3'],
    },
    {
        id: 'conflict',
        heading: '核心冲突',
        titleKey: 'openingExplore.steps.conflict.title',
        guideKey: 'openingExplore.steps.conflict.guide',
        placeholderKey: 'openingExplore.steps.conflict.placeholder',
        ideaKeys: ['openingExplore.steps.conflict.idea1', 'openingExplore.steps.conflict.idea2', 'openingExplore.steps.conflict.idea3'],
    },
    {
        id: 'factions',
        heading: '势力阵营',
        titleKey: 'openingExplore.steps.factions.title',
        guideKey: 'openingExplore.steps.factions.guide',
        placeholderKey: 'openingExplore.steps.factions.placeholder',
        ideaKeys: ['openingExplore.steps.factions.idea1', 'openingExplore.steps.factions.idea2', 'openingExplore.steps.factions.idea3'],
    },
    {
        id: 'power',
        heading: '力量体系',
        titleKey: 'openingExplore.steps.power.title',
        guideKey: 'openingExplore.steps.power.guide',
        placeholderKey: 'openingExplore.steps.power.placeholder',
        ideaKeys: ['openingExplore.steps.power.idea1', 'openingExplore.steps.power.idea2', 'openingExplore.steps.power.idea3'],
    },
    {
        id: 'economy',
        heading: '货币体系',
        titleKey: 'openingExplore.steps.economy.title',
        guideKey: 'openingExplore.steps.economy.guide',
        placeholderKey: 'openingExplore.steps.economy.placeholder',
        ideaKeys: ['openingExplore.steps.economy.idea1', 'openingExplore.steps.economy.idea2', 'openingExplore.steps.economy.idea3'],
    },
    {
        id: 'map',
        heading: '地图',
        titleKey: 'openingExplore.steps.map.title',
        guideKey: 'openingExplore.steps.map.guide',
        placeholderKey: 'openingExplore.steps.map.placeholder',
        ideaKeys: ['openingExplore.steps.map.idea1', 'openingExplore.steps.map.idea2', 'openingExplore.steps.map.idea3'],
    },
    {
        id: 'plot',
        heading: '情节脉络',
        titleKey: 'openingExplore.steps.plot.title',
        guideKey: 'openingExplore.steps.plot.guide',
        placeholderKey: 'openingExplore.steps.plot.placeholder',
        ideaKeys: ['openingExplore.steps.plot.idea1', 'openingExplore.steps.plot.idea2', 'openingExplore.steps.plot.idea3'],
        dependsOn: ['hook', 'world', 'protagonist', 'cheat', 'conflict', 'factions', 'power', 'economy', 'map'],
    },
    {
        id: 'free',
        heading: '自由讨论',
        titleKey: 'openingExplore.steps.free.title',
        guideKey: 'openingExplore.steps.free.guide',
        placeholderKey: 'openingExplore.steps.free.placeholder',
        ideaKeys: ['openingExplore.steps.free.idea1', 'openingExplore.steps.free.idea2', 'openingExplore.steps.free.idea3'],
    },
];

/** 设定库受管容器开始标记 */
export const EXPLORE_CONTAINER_START = '<!-- NW-EXPLORE:START -->';
/** 设定库受管容器结束标记 */
export const EXPLORE_CONTAINER_END = '<!-- NW-EXPLORE:END -->';

/** 答案表（stepId → 文本） */
export type OpeningExploreAnswers = Record<string, string>;

/**
 * 从设定库正文解析开书探讨答案。
 *
 * @param markdown - 设定库全文
 * @returns stepId → 答案；没有受管块时为空对象
 * @example
 * parseOpeningExploreAnswers('<!-- NW-EXPLORE:hook:START -->\n### 开篇钩子\n雨夜\n<!-- NW-EXPLORE:hook:END -->').hook // '雨夜'
 */
export function parseOpeningExploreAnswers(markdown: string): OpeningExploreAnswers {
    const answers: OpeningExploreAnswers = {};
    if (!markdown) return answers;
    for (const step of OPENING_EXPLORE_STEPS) {
        const re = new RegExp(`<!-- NW-EXPLORE:${step.id}:START -->([\\s\\S]*?)<!-- NW-EXPLORE:${step.id}:END -->`);
        const match = markdown.match(re);
        if (!match) continue;
        const text = match[1].replace(new RegExp(`^\\s*###\\s*${escapeRegExp(step.heading)}\\s*`), '').trim();
        if (text) answers[step.id] = text;
    }
    return answers;
}

/**
 * 写入/覆盖一个步骤答案（幂等；空答案删除该步骤）。
 *
 * @param markdown - 原设定库全文（可为空）
 * @param stepId - 步骤 ID
 * @param answer - 用户输入
 * @returns 新全文
 * @example
 * const next = upsertOpeningExploreAnswer(existing, 'hook', '雨夜，葬礼');
 */
export function upsertOpeningExploreAnswer(markdown: string, stepId: string, answer: string): string {
    const step = OPENING_EXPLORE_STEPS.find((item) => item.id === stepId);
    if (!step) return markdown;
    const answers = parseOpeningExploreAnswers(markdown);
    const text = answer.trim();
    if (text) answers[stepId] = text;
    else delete answers[stepId];
    return replaceExploreContainer(markdown, answers);
}

/**
 * 前 9 步是否已经全部有答案（情节脉络解锁条件）。
 *
 * @param step - 当前步骤
 * @param answers - 答案表
 * @returns 未完成的前置步骤
 * @example
 * missingExploreDependencies(OPENING_EXPLORE_STEPS[9], { hook: '...' }).length // 8
 */
export function missingExploreDependencies(
    step: OpeningExploreStep,
    answers: OpeningExploreAnswers,
): string[] {
    return (step.dependsOn ?? []).filter((id) => !String(answers[id] ?? '').trim());
}

/**
 * 探讨进度。
 *
 * @param answers - 答案表
 * @returns 已完成步数与总步数
 * @example
 * exploreProgress({ hook: 'x' }) // { done: 1, total: 11 }
 */
export function exploreProgress(answers: OpeningExploreAnswers): { done: number; total: number } {
    return {
        done: OPENING_EXPLORE_STEPS.filter((step) => String(answers[step.id] ?? '').trim().length > 0).length,
        total: OPENING_EXPLORE_STEPS.length,
    };
}

/** 用答案表重建受管容器，替换或追加到原全文 */
function replaceExploreContainer(markdown: string, answers: OpeningExploreAnswers): string {
    const block = renderExploreContainer(answers);
    const pattern = new RegExp(`${escapeRegExp(EXPLORE_CONTAINER_START)}[\\s\\S]*?${escapeRegExp(EXPLORE_CONTAINER_END)}\\s*`);
    if (pattern.test(markdown)) {
        const next = markdown.replace(pattern, block ? `${block}\n` : '');
        return next.trimEnd() + '\n';
    }
    if (!block) return markdown;
    const base = markdown.trimEnd();
    return `${base ? `${base}\n\n` : ''}${block}\n`;
}

/** 生成受管容器；没有答案时返回空串 */
function renderExploreContainer(answers: OpeningExploreAnswers): string {
    const rows: string[] = [];
    for (const step of OPENING_EXPLORE_STEPS) {
        const text = String(answers[step.id] ?? '').trim();
        if (!text) continue;
        rows.push(
            `<!-- NW-EXPLORE:${step.id}:START -->`,
            `### ${step.heading}`,
            text,
            `<!-- NW-EXPLORE:${step.id}:END -->`,
        );
    }
    if (rows.length === 0) return '';
    return [
        EXPLORE_CONTAINER_START,
        '## 开书探讨',
        '> 由插件「开书探讨」生成；修改请用该入口，手改也会保留。',
        '',
        ...rows,
        EXPLORE_CONTAINER_END,
    ].join('\n');
}

/** 正则转义 */
function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
