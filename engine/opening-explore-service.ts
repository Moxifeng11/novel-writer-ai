/**
 * opening-explore-service.ts — 开书探讨答案读写
 *
 * 答案存在 `01-世界架构/设定库.md` 的受管块里：
 * 现有正文上下文已经把 settingLib 注入提示词，因此不做第二套消费方。
 */
import type { App } from 'obsidian';
import type { FileSystemPort } from '@/shared/file-system-port';
import { ObsidianFileSystem } from '@/shared/file-system-port';
import { getSettingLibPath } from '@/shared/paths';
import {
    parseOpeningExploreAnswers,
    upsertOpeningExploreAnswer,
    type OpeningExploreAnswers,
} from '@/shared/opening-explore';
import { withWriteLock } from '@/shared/write-lock';

/**
 * 读取项目的开书探讨答案。
 *
 * @param fs - 文件端口
 * @param project - 项目路径
 * @returns stepId → 答案
 * @example
 * const answers = await loadOpeningExplore(new ObsidianFileSystem(app), project);
 */
export async function loadOpeningExplore(
    fs: FileSystemPort,
    project: string,
): Promise<OpeningExploreAnswers> {
    const path = getSettingLibPath(project);
    try {
        if (await fs.exists(path)) return parseOpeningExploreAnswers(await fs.read(path));
    } catch { // silent-ok: 设定库读失败按未填写处理；保存时会重建受管块
    }
    return {};
}

/**
 * 保存一个步骤答案（写锁 + 读改写，保留设定库其他内容）。
 *
 * @param fs - 文件端口
 * @param project - 项目路径
 * @param stepId - 步骤 ID
 * @param answer - 用户输入
 * @returns 保存后的答案表
 * @example
 * const answers = await saveOpeningExploreStep(fs, project, 'hook', '雨夜葬礼');
 */
export async function saveOpeningExploreStep(
    fs: FileSystemPort,
    project: string,
    stepId: string,
    answer: string,
): Promise<OpeningExploreAnswers> {
    const path = getSettingLibPath(project);
    await withWriteLock(path, async () => {
        const existed = await fs.exists(path);
        const current = existed ? await fs.read(path) : '';
        const next = upsertOpeningExploreAnswer(current, stepId, answer);
        const dir = path.substring(0, path.lastIndexOf('/'));
        if (dir) {
            try {
                await fs.mkdir(dir);
            } catch { // silent-ok: 目录已存在
            }
        }
        await fs.write(path, next);
    });
    return loadOpeningExplore(fs, project);
}

/**
 * 保存全部答案（一次写入，用于「保存并关闭」）。
 *
 * @param fs - 文件端口
 * @param project - 项目路径
 * @param answers - 答案表
 * @returns 保存后的答案表
 * @example
 * await saveAllOpeningExplore(fs, project, { hook: '雨夜' });
 */
export async function saveAllOpeningExplore(
    fs: FileSystemPort,
    project: string,
    answers: OpeningExploreAnswers,
): Promise<OpeningExploreAnswers> {
    const path = getSettingLibPath(project);
    await withWriteLock(path, async () => {
        const existed = await fs.exists(path);
        let content = existed ? await fs.read(path) : '';
        for (const step of Object.keys(answers)) {
            content = upsertOpeningExploreAnswer(content, step, answers[step]);
        }
        const dir = path.substring(0, path.lastIndexOf('/'));
        if (dir) {
            try {
                await fs.mkdir(dir);
            } catch { // silent-ok: 目录已存在
            }
        }
        await fs.write(path, content);
    });
    return loadOpeningExplore(fs, project);
}

/**
 * App 便捷入口（命令层不用自己造 FileSystemPort）。
 *
 * @param app - Obsidian 应用
 * @param project - 项目路径
 * @param stepId - 步骤 ID
 * @param answer - 用户输入
 * @returns 保存后的答案表
 * @example
 * await saveOpeningExploreStepWithApp(app, project, 'world', '...');
 */
export async function saveOpeningExploreStepWithApp(
    app: App,
    project: string,
    stepId: string,
    answer: string,
): Promise<OpeningExploreAnswers> {
    return saveOpeningExploreStep(new ObsidianFileSystem(app), project, stepId, answer);
}
