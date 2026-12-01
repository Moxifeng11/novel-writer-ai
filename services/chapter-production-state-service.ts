/**
 * chapter-production-state-service.ts — 读取章节生产阶段
 *
 * 事实来源：大纲摘要 / Scene 展开 / 正文（调用方传入）/ 质量控制报告 /
 * 正文 frontmatter status。只读，不写盘。
 */
import type { App } from 'obsidian';
import { TFile } from 'obsidian';
import { pjStepFile } from '@/shared/paths';
import { isSettledStatus, readFrontmatterStatus } from '@/shared/chapter-status';
import { computeChapterProductionState, type ChapterProductionState } from '@/shared/chapter-production-state';
import { readSceneCardAudit } from './scene-card-audit-service';

/** 章节文件类型（与 engine/chapter-utils.ts 的 CHAPTER_FILE_TYPES 同名） */
const OUTLINE_FILE = '大纲摘要';
const QUALITY_FILE = '质量控制';

/**
 * 计算当前章节生产阶段。
 *
 * @param app - Obsidian App
 * @param project - 项目路径
 * @param volNum - 卷号
 * @param chapNum - 章号
 * @param bodyText - 当前正文（编辑器或内存），用于判断 hasBody 与 settled
 * @returns 阶段与 blockers
 */
export async function readChapterProductionState(
    app: App,
    project: string,
    volNum: number,
    chapNum: number,
    bodyText: string,
): Promise<ChapterProductionState> {
    if (!project || !chapNum) {
        return computeChapterProductionState({
            hasOutline: false,
            sceneCards: { total: 0, complete: 0, incomplete: 0, empty: true, coverage: 0, issues: [] },
            hasBody: false,
            hasQualityReport: false,
            isSettled: false,
        });
    }

    const outlineFile = app.vault.getAbstractFileByPath(pjStepFile(project, volNum, chapNum, OUTLINE_FILE));
    const qualityFile = app.vault.getAbstractFileByPath(pjStepFile(project, volNum, chapNum, QUALITY_FILE));
    const sceneCards = await readSceneCardAudit(app, project, volNum, chapNum);
    const hasBody = String(bodyText || '').trim().length > 0;

    return computeChapterProductionState({
        hasOutline: outlineFile instanceof TFile,
        sceneCards,
        hasBody,
        hasQualityReport: qualityFile instanceof TFile,
        isSettled: isSettledStatus(readFrontmatterStatus(bodyText)),
    });
}
