/**
 * scene-confirm-entry.ts — 逐场确认向导的章节级入口
 *
 * 命令面板与工作台章节列表共用：解析「Scene展开 + 大纲摘要/情节蒸馏」，
 * 缺失/读取失败只提示不生成；真正的正文写入仍由向导内的 BodyWriter 完成。
 */
import { TFile, type App } from 'obsidian';
import type NovelWriterPlugin from '@/main';
import { listFolderFiles } from '@/shared/vault-tree';
import { findChapterFile, CHAPTER_FILE_TYPES } from '@/engine/chapter-utils';
import { openSceneConfirmWizard } from '@/ui/scene-confirm-modal';
import { showErrorNotice, showWarningNotice } from '@/ui/components/notice-helpers';
import { t } from '@/i18n';

/** 逐场确认的章节定位（章节目录由调用方按标准步骤目录给出） */
export interface SceneConfirmChapterRef {
    project: string;
    /** 形如 `第1章` */
    chapterName: string;
    chapterNumber: number;
    /** 形如 `第1卷`；缺省按第 1 卷展示 */
    volumeName?: string;
    /** 本章步骤结果目录 */
    chapDir: string;
}

/**
 * 打开指定章节的逐场确认向导。
 *
 * @param app - Obsidian App
 * @param plugin - 插件实例
 * @param ref - 章节定位
 */
export async function openSceneConfirmForChapter(
    app: App,
    plugin: NovelWriterPlugin,
    ref: SceneConfirmChapterRef,
): Promise<void> {
    const files = listFolderFiles<TFile>(app.vault, ref.chapDir, { recursive: true });
    const sceneFile = findChapterFile(files, ref.chapDir, CHAPTER_FILE_TYPES.sceneExpand);
    if (!sceneFile) {
        showWarningNotice(t('sceneConfirm.needSceneExpand'));
        return;
    }
    let expansionText: string;
    let chapterPlan = '';
    try {
        expansionText = await app.vault.read(sceneFile);
        const planFile = findChapterFile(files, ref.chapDir, CHAPTER_FILE_TYPES.outline)
            ?? findChapterFile(files, ref.chapDir, CHAPTER_FILE_TYPES.plotDistill);
        if (planFile) chapterPlan = await app.vault.read(planFile);
    } catch (e) {
        showErrorNotice(t('sceneConfirm.readFailed', { error: e instanceof Error ? e.message : String(e) }));
        return;
    }
    if (!expansionText.trim()) {
        showWarningNotice(t('sceneConfirm.needSceneExpand'));
        return;
    }
    await openSceneConfirmWizard({
        plugin,
        project: ref.project,
        chapterName: ref.chapterName,
        chapterNumber: ref.chapterNumber,
        expansionText,
        chapterPlan,
        volumeName: ref.volumeName,
    });
}
