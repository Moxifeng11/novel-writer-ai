/**
 * scene-card-audit-service.ts — 读取并审计一章的场景分镜卡
 *
 * 场景卡的真实落点是「第N章_Scene展开.md」（与
 * `ui/full-writer/scene-outline-controller.ts#loadScenes` 一致），
 * 不是章节正文的 frontmatter。本服务只读，不写盘。
 */
import type { App } from 'obsidian';
import { TFile } from 'obsidian';
import { pjStepFile } from '@/shared/paths';
import { parseSceneCards } from '@/shared/scene-card-parser';
import { auditSceneCards, type SceneCardAuditResult } from '@/shared/scene-card-audit';

/** 从 Scene 展开文件路径读取审计结果；文件不存在时返回 empty 审计
 * @param app Obsidian 应用实例
 * @param project 项目路径
 * @param volNum 卷号
 * @param chapNum 章号
 * @returns 场景卡审计结果
 */
export async function readSceneCardAudit(
    app: App,
    project: string,
    volNum: number,
    chapNum: number,
): Promise<SceneCardAuditResult> {
    if (!project || !chapNum) return auditSceneCards([]);
    const path = pjStepFile(project, volNum, chapNum, 'Scene展开');
    const file = app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return auditSceneCards([]);
    const content = await app.vault.cachedRead(file);
    return readSceneCardAuditFromText(content);
}

/** 纯文本入口，便于测试与复用
 * @param content Scene 展开文件正文
 * @returns 场景卡审计结果
 */
export function readSceneCardAuditFromText(content: string): SceneCardAuditResult {
    return auditSceneCards(parseSceneCards(content));
}
