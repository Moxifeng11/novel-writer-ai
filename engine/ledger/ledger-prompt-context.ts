/**
 * ledger-prompt-context.ts — 把故事台账记录压成提示词可用的摘要文本
 *
 * 开书规划（PlanBookModal）需要把项目已有的伏笔/时间线事件作为「已有元素」传给
 * 大纲生成器；这些数据在伏笔库/时间线看板的正文表格里，只能经权威解析器读取。
 * 格式化放在 engine 层，UI 只负责取文件内容，避免界面层再写一套表格解析。
 */
import type { EventRecord, ForeshadowRecord } from './ledger-model';

/** 摘要最多注入的条数，防止历史很长时把 prompt 撑爆 */
const DEFAULT_PROMPT_RECORD_LIMIT = 30;

/**
 * 未揭示伏笔摘要：每条一行，供大纲生成器避免重复埋设已有伏笔。
 *
 * @param records - parseForeshadowLibrary 解析出的全部伏笔记录
 * @param limit - 最多输出的条数
 * @returns 每行形如 `- 名称（重要程度：高；埋设：第1章；计划回收：第5章）`；无未揭示伏笔时返回空串
 * @example
 * formatUnrevealedForeshadowsForPrompt([{ name: '血玉来历', status: 'unrevealed', importance: '高' } as never])
 * // => '- 血玉来历（重要程度：高；埋设：未定；计划回收：未定）'
 */
export function formatUnrevealedForeshadowsForPrompt(
    records: readonly ForeshadowRecord[],
    limit: number = DEFAULT_PROMPT_RECORD_LIMIT,
): string {
    const lines: string[] = [];
    for (const record of records) {
        if (lines.length >= limit) break;
        if (record.status !== 'unrevealed') continue;
        const name = record.name.trim();
        if (!name) continue;
        const importance = record.importance.trim() || '未知';
        const buryChapter = record.buryChapter.trim() || '未定';
        const plannedReveal = record.plannedReveal.trim() || '未定';
        lines.push(`- ${name}（重要程度：${importance}；埋设：${buryChapter}；计划回收：${plannedReveal}）`);
    }
    return lines.join('\n');
}

/**
 * 时间线事件摘要：每条一行，供大纲生成器承接既定剧情节奏。
 *
 * @param records - parseTimelineBoard 解析出的全部事件记录
 * @param limit - 最多输出的条数
 * @returns 每行形如 `- 第1章｜时间：深夜｜事件：码头遇袭｜影响：局势紧张`；无事件时返回空串
 * @example
 * formatTimelineEventsForPrompt([{ name: '码头遇袭', chapterKey: '第1章', time: '深夜', impact: '' } as never])
 * // => '- 第1章｜时间：深夜｜事件：码头遇袭'
 */
export function formatTimelineEventsForPrompt(
    records: readonly EventRecord[],
    limit: number = DEFAULT_PROMPT_RECORD_LIMIT,
): string {
    const lines: string[] = [];
    for (const record of records) {
        if (lines.length >= limit) break;
        const name = record.name.trim() || '未命名事件';
        const chapter = record.chapterKey.trim()
            || (record.chapterNum !== null ? `第${record.chapterNum}章` : '章号未定');
        const time = record.time.trim() || '未定';
        let line = `- ${chapter}｜时间：${time}｜事件：${name}`;
        const impact = record.impact.trim();
        if (impact) line += `｜影响：${impact}`;
        lines.push(line);
    }
    return lines.join('\n');
}
