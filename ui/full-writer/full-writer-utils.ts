import 'obsidian';
import { ALL_FULL_STEPS, FullStep } from '@/engine/step-runner';
import type { GatheredContext } from '@/engine/context-manager';
import { parseChapterLocation, pjStepDir, projectIdFromPath } from '@/shared/paths';
import { createLogger } from '@/shared/logger';
import { chapterNumber } from '@/shared/chapter-ref';
import { parseChapterNumberFromName, parseVolumeNumberFromText } from '@/shared/mode-content';


const log = createLogger('FullWriterUtils');
/**
 * calcResumeStepIndex 函数。
 * @param stepCompleted - 步骤完成状态
 * @returns 数值结果
 */
export function calcResumeStepIndex(stepCompleted: Set<string>): number {
    for (const step of ALL_FULL_STEPS) {
        if (step.index === 0 || step.auto) continue;
        const sk = step.key;
        if (sk && !stepCompleted.has(sk)) {
            log.debug('[小说工坊] calcResumeStepIndex: 第一个未完成 =', step.label, 'stepCompleted=', [...stepCompleted]);
            return step.index;
        }
    }
    return 7;
}

/**
 * rebuildChapDir 函数。
 * @param project - 项目（路径或对象）
 * @param chapterName - 章节名
 * @param volume - 卷
 * @param chapterNum - 章号
 * @returns 文本结果
 */
export function rebuildChapDir(
    project: string,
    chapterName: string,
    volume: string,
    chapterNum?: number
): string {
    // 卷号/章号解析走唯一真源（D2 收敛），失败时保留原兜底值（卷 1 / 传入章号或 1）
    const volN = parseVolumeNumberFromText(volume) || 1;
    const chapN = parseChapterNumberFromName(chapterName) || (chapterNum || 1);
    return pjStepDir(project, volN, chapN);
}

/**
 * 章节路径反解（工作台用）。
 * 标准路径交给 shared/paths.parseChapterLocation；无法识别时退回“项目 + 空章节”，
 * 项目仍走 projectIdFromPath，避免 v4 结构下把「长篇小说」当项目（B2）。
 *
 * @param path - 章节路径
 * @returns 项目名与章节名
 */
export function parseChapterFromPath(path: string): {
    project: string;
    volume: string;
    chapterName: string;
    chapterNum: number;
} {
    const parsed = parseChapterLocation(path);
    if (parsed) return parsed;
    return {
        project: projectIdFromPath(path),
        volume: '',
        chapterName: '',
        chapterNum: 0,
    };
}

/**
 * estimateTotalChars 函数。
 * @param context - 上下文
 * @param stepResults - 步骤结果列表
 * @param systemPromptEl - 系统提示词元素
 * @param userPromptEl - 用户提示词元素
 * @returns 数值结果
 */
export function estimateTotalChars(
    context: GatheredContext | null,
    stepResults: Record<string, string>,
    systemPromptEl?: HTMLTextAreaElement,
    userPromptEl?: HTMLTextAreaElement
): number {
    let total = 0;
    if (context) {
        total += JSON.stringify(context.data).length;
    }
    for (const result of Object.values(stepResults)) {
        total += result.length;
    }
    if (systemPromptEl) total += systemPromptEl.value.length;
    if (userPromptEl) total += userPromptEl.value.length;
    return total;
}

/**
 * findStepByIndex 函数。
 * @param logicalIndex - 逻辑索引
  * @returns FullStep 或 undefined
 */
export function findStepByIndex(logicalIndex: number): FullStep | undefined {
    return ALL_FULL_STEPS.find(s => s.index === logicalIndex);
}

/**
 * 抽取章节数值。
 * @param chapterName - 章节名
 * @returns 数值结果
 */
export function extractChapterNumber(chapterName: string): number {
    // 旧实现取字符串里第一个数字：『第2卷 第12章』会得到 2。
    return chapterNumber(chapterName) ?? 0;
}
