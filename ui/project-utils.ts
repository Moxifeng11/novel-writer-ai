/**
 * project-utils.ts — 项目/章节查询工具函数 (v3.4.9 提取自 full-writer-view.ts)
 *
 * 提取:
 *   - sortChaptersByNumber (L1702)
 *   - getNextChapter (L1711)
 *   - getProjectCover (L1538)
 */

import { App, TFile, TFolder, Notice } from 'obsidian';
import { showErrorNotice, showSuccessNotice, showWarningNotice } from './components/notice-helpers';
import { readTitle, CHAPTER_FILE_TYPES } from '@/engine/chapter-utils';
import { ensureWritingStyleFolder, findWritingStyleFile, getWritingStyleWritePath } from './writing-style-paths';
import { readProjectMeta, SUBDIR_BODY_ROOT, SUBDIR_STEP_ROOT } from '@/shared/paths';
import { listFolderFiles } from '@/shared/vault-tree';
import { isWrittenOrSettledStatus } from '@/shared/chapter-status';
import { readMergedVolumeOutline, extractVolumeFromPath } from '@/utils/helpers';
import { RE_VOLUME_RANGE, FIELD_TOTAL_WORDS, FIELD_TOTAL_CHAPTERS } from '@/shared/format-constants';
import { createLogger } from '@/shared/logger';
import { CREATION_MODE_SPECS, getCreationModeLabel, parseCreationModeMeta, type CreationMode } from '@/shared/creation-mode';
import { isChapterWritten } from '@/shared/chapter-progress';
import { listModeUnits, type ModeUnitInfo } from '@/shared/mode-content';
import { getStoryStructure } from '@/shared/story-structure';
import { coverMediaTypeForExt, type BookCover } from '@/engine/export/epub-builder';


import { ProjectScopedStateService, type ProjectScopedStateDeps } from '@/services/project-scoped-state-service';
const log = createLogger('ProjectUtils');
/**
 * 按章号数字排序
 *
 * @param chapters - 章节列表
 * @returns 结果数组
 */
export function sortChaptersByNumber<T extends { chapter: string }>(chapters: T[]): T[] {
    return chapters.sort((a, b) => {
        const numA = parseInt(a.chapter.match(/\d+/)?.[0] || '0');
        const numB = parseInt(b.chapter.match(/\d+/)?.[0] || '0');
        return numA - numB;
    });
}

/**
 * 获取下一章待写章节
 *
 * @param sortedChapters - 排序后的章节
  * @returns T 或 null
 */
export function getNextChapter<T extends { chapter: string; status: string; written?: boolean }>(
    sortedChapters: T[],
): T | null {
    // 生产条目带规范化 written；旧调用/测试构造的最小对象退回 status 兼容
    const isWritten = (c: T): boolean => c.written ?? isWrittenOrSettledStatus(c.status);
    const next = sortedChapters.find(c => !isWritten(c));
    return next || (sortedChapters.length > 0 ? sortedChapters[sortedChapters.length - 1] : null);
}

/**
 * 获取项目封面资源路径
 *
 * @param app - Obsidian 应用实例
 * @param project - 项目（路径或对象）
  * @returns 文本结果 或 null
 */
export function getProjectCover(app: App, project: string): string | null {
    const extensions = ['png', 'jpg', 'jpeg', 'webp'];
    for (const ext of extensions) {
        const path = `${project}/封面/cover.${ext}`;
        const file = app.vault.getAbstractFileByPath(path);
        if (file instanceof TFile) {
            return app.vault.getResourcePath(file);
        }
    }
    return null;
}

/**
 * 找到项目封面文件本体（getProjectCover 只给资源 URL，读二进制需要 TFile）
 *
 * @param app - Obsidian 应用实例
 * @param project - 项目（路径或对象）
  * @returns string } 结果 或 null
 */
export function findProjectCoverFile(app: App, project: string): { file: TFile; ext: string } | null {
    for (const ext of ['png', 'jpg', 'jpeg', 'webp']) {
        const file = app.vault.getAbstractFileByPath(`${project}/封面/cover.${ext}`);
        if (file instanceof TFile) return { file, ext };
    }
    return null;
}

/**
 * 读取项目封面为 EPUB 封面数据；无封面或读取失败返回 undefined（导出降级为无封面）。
 * webp 不是 EPUB 核心媒体类型，但主流阅读器（Apple Books / Calibre / 微信读书）均已支持。
 * @param app - Obsidian 应用实例
 * @param project - 项目（路径或对象）
  * @returns BookCover 或 undefined
 */
export async function loadProjectCover(app: App, project: string): Promise<BookCover | undefined> {
    const found = findProjectCoverFile(app, project);
    if (!found) return undefined;
    const mediaType = coverMediaTypeForExt(found.ext);
    if (!mediaType) return undefined;
    try {
        const buffer = await app.vault.readBinary(found.file);
        return { data: new Uint8Array(buffer), mediaType, fileExt: found.ext };
    } catch (e) {
        log.warn('[project-utils] 读取封面失败，EPUB 将不含封面:', e);
        return undefined;
    }
}

/**
 * 更新项目的文笔风格模板——从最新模板合并缺失的"零、参考样本"章节
 *
 * @param app - Obsidian 应用实例
 * @param projectName - 项目名
 */
export async function updateWritingStyleTemplate(app: App, projectName: string): Promise<void> {
    const wsPath = getWritingStyleWritePath(projectName);
    const templatePath = '元文件/00-系统模板/文笔风格模板.md';

    const wsFile = await findWritingStyleFile(app, projectName, { allowPlaceholder: true });
    if (!wsFile) {
        try {
            const tplContent = await app.vault.adapter.read(templatePath);
            await ensureWritingStyleFolder(app, projectName);
            await app.vault.create(wsPath, tplContent);
            showSuccessNotice(`已为「${projectName}」创建文笔风格模板`, { timeout: 4000 });
        } catch (e) {
            showErrorNotice(`创建失败: ${(e as Error).message}`, { timeout: 5000 });
        }
        return;
    }

    const wsContent = await app.vault.read(wsFile);
    if (wsContent.includes('## 零、参考样本')) {
        new Notice('ℹ️ 文笔风格已包含参考样本，无需更新', 3000);
        return;
    }

    const tplContent = await app.vault.adapter.read(templatePath);
    const sampleMatch = tplContent.match(/## 零、参考样本[\s\S]*?(?=## 一、叙事视角)/);
    if (!sampleMatch) {
        showErrorNotice('无法从模板中提取参考样本章节', { title: '更新失败', timeout: 5000 });
        return;
    }

    const insertMarker = '# 文笔风格';
    const markerIndex = wsContent.indexOf(insertMarker);
    if (markerIndex === -1) {
        showErrorNotice('文笔风格文件格式异常，无法更新', { title: '更新失败', timeout: 5000 });
        return;
    }

    const afterMarker = markerIndex + insertMarker.length;
    let insertPos = wsContent.indexOf('\n', afterMarker);
    if (insertPos === -1) insertPos = afterMarker;

    const newContent = wsContent.slice(0, insertPos + 1) + '\n' + sampleMatch[0] + '\n\n' + wsContent.slice(insertPos + 1);
    await app.vault.modify(wsFile, newContent);
    showSuccessNotice(`已为「${projectName}」添加参考样本章节`, { timeout: 4000 });
}

/**
 * 递归删除项目目录（不可逆）。
 *
 * 唯一实现在 `shared/project-catalog.ts`（含点文件、删除后校验）；这里只做参数校验与提示。
 *
 * @param app - Obsidian 应用实例
 * @param projectName - 项目 ID
 * @param deps - 项目级状态清理端口（设置、运行时缓存、统计）
 * @returns 删除完成后的 Promise
 */
export async function deleteProject(
    app: App,
    projectName: string,
    deps: ProjectScopedStateDeps = {},
): Promise<void> {
    const target = String(projectName || '').trim().replace(/^\/+|\/+$/g, '');
    const report = await new ProjectScopedStateService(app, deps).delete(target);
    if (report.warnings.length > 0) {
        showWarningNotice(`项目已删除，但部分关联状态未清理：${report.warnings.slice(0, 3).join('；')}`, { timeout: 12000 });
        return;
    }
    showSuccessNotice(`项目「${target}」已删除`);
}

/** 章节列表条目：正文 ∪ 步骤结果骨架 */
export interface ChapterListEntry {
    chapter: string;
    volume: string;
    title: string;
    status: string;
    /** 正文文件；仅有骨架目录时为 null */
    file: TFile | null;
    /** 是否存在正文文件（骨架占位文件也算存在） */
    hasBody: boolean;
    /** 是否已写（status=written/settled，或旧文件按体量判定）；骨架 false */
    written: boolean;
    /** 正文文件字节数；无文件时 0 */
    size: number;
}

/**
 * 章节列表构建的唯一实现：正文 ∪ 步骤结果骨架目录。
 * files/folders 由调用方提供（单项目传全集，批量扫描传按项目分桶后的子集），
 * 保证「单项目查询」与「多项目一次扫描」口径完全一致。
 * @param app - Obsidian 应用实例
 * @param project - 项目（路径或对象）
 * @param files - 文件列表
 * @param folders - 文件夹列表
 * @returns 结果数组
 */
function buildChapterEntries(app: App, project: string, files: TFile[], folders: TFolder[]): ChapterListEntry[] {
    const result: ChapterListEntry[] = [];
    const seenChapters = new Set<string>();

    const candidateFiles = files.filter(file =>
        file.path.startsWith(project + '/03-大纲与章节/') &&
        file.name.includes(CHAPTER_FILE_TYPES.body) &&
        file.name.endsWith('.md')
    );

    const chaptersData = candidateFiles.map(file => {
        // 手工/导入的中文章号文件（第一章_正文.md）也要能被章节列表识别
        const chapMatch = file.path.match(/(第[0-9零〇一二两三四五六七八九十百千]+章)/);
        // v4.0：正文位于 正文/第N卷/，用统一工具提取卷名
        const volName = extractVolumeFromPath(file.path);
        if (!chapMatch) return null;
        let title = '';
        let status = '';
        try {
            title = readTitle(app, file);
            const cache = app.metadataCache.getFileCache(file);
            status = (typeof cache?.frontmatter?.['status'] === 'string' ? cache.frontmatter['status'] : '').trim();
        } catch (e) {
            log.warn('[project-utils] getChaptersForProject:', e);
        }
        return { chapMatch: chapMatch[1], volName, title, status, file };
    });

    for (const d of chaptersData) {
        if (d && !seenChapters.has(d.chapMatch)) {
            seenChapters.add(d.chapMatch);
            const size = d.file.stat?.size ?? 0;
            result.push({
                chapter: d.chapMatch,
                volume: d.volName || '',
                title: d.title,
                status: d.status,
                file: d.file,
                hasBody: true,
                written: isChapterWritten(d.status, true, size),
                size,
            });
        }
    }

    // 骨架章节：只建了 步骤结果/第N卷/第M章 目录、尚未写正文的章
    // 去重键沿用章名（全书连续章号），正文优先于骨架。
    const escapedProject = project.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const skeletonRe = new RegExp(`^${escapedProject}/03-大纲与章节/步骤结果/(第\\d+卷)/(第[0-9零〇一二两三四五六七八九十百千]+章)$`);
    for (const entry of folders) {
        const match = entry.path.match(skeletonRe);
        if (!match) continue;
        const chapter = match[2];
        if (seenChapters.has(chapter)) continue;
        seenChapters.add(chapter);
        result.push({
            chapter,
            volume: match[1],
            title: '',
            status: '',
            file: null,
            hasBody: false,
            written: false,
            size: 0,
        });
    }

    // 出口统一排序：调用方不再各自 sort（正文扫描序 + 骨架遍历序都不可靠）
    return sortChaptersByNumber(result);
}

/**
 * 获取项目所有章节列表（正文 ∪ 步骤结果骨架目录），含标题、状态、卷信息
 *
 * 2026-12-01（P3）：改为目录局部遍历。旧实现每次调用都
 * `app.vault.getFiles()` + `getAllLoadedFiles()` 各扫一遍全库，
 * 流程面板/标题栏/协同导航每次刷新都要付 O(全库) 固定开销；
 * 这里只读 `项目/03-大纲与章节/{正文,步骤结果}` 两棵子树。
 *
 * @param app - Obsidian 应用实例
 * @param project - 项目（路径或对象）
 * @returns 结果数组
 */
export function getChaptersForProject(app: App, project: string): ChapterListEntry[] {
    const bodyRoot = `${project}/${SUBDIR_BODY_ROOT}`;
    const stepRoot = `${project}/${SUBDIR_STEP_ROOT}`;
    const files = [
        ...listFolderFiles<TFile>(app.vault, bodyRoot, { recursive: true }),
        ...listFolderFiles<TFile>(app.vault, stepRoot, { recursive: true, extensions: [] }),
    ];
    const folders = collectFolders(app, stepRoot);
    return buildChapterEntries(app, project, files, folders);
}

/**
 * 按项目创作模式枚举章节/单元（长篇章节 ∪ 短篇/剧本单元）。
 *
 * 文面体检（UI）与 Agent 的 list_chapters/read_chapter/write_chapter/项目状态
 * 必须共用同一口径：短篇/剧本单元不在长篇章节扫描范围内，各写一套会让
 * 体检漏扫、Agent list 能看见的单元 read/write 却找不到。
 *
 * @param app - Obsidian 应用实例
 * @param project - 项目（路径或对象）
 * @param files - 可选的仓库文件快照（侧栏等调用方复用，避免每次全库扫描）
 * @returns 章节/单元条目（长篇按章号排序）
 */
export async function resolveProjectChapters(app: App, project: string, files?: TFile[]): Promise<ChapterListEntry[]> {
    const meta = parseCreationModeMeta(await readProjectMeta(app, project) || '');
    if (meta.mode === 'long') return sortChaptersByNumber(getChaptersForProject(app, project));
    return listModeUnits(app, project, meta.mode, files).map((unit: ModeUnitInfo) => ({
        chapter: unit.unitName,
        volume: '',
        title: unit.title,
        status: unit.status,
        file: unit.file,
        hasBody: !!unit.file,
        written: isChapterWritten(unit.status, !!unit.file, unit.file?.stat?.size ?? 0),
        size: unit.file?.stat?.size ?? 0,
    }));
}

/**
 * Collect subfolders of a directory tree (hidden dirs skipped).
 *
 * `listFolderFiles` yields files only; skeleton chapters are folders with no body yet,
 * so they need a separate folder walk. Still a local walk, not a vault-wide scan.
 *
 * @param app - Obsidian app
 * @param folderPath - root folder
 * @returns folder list
 */
function collectFolders(app: App, folderPath: string): TFolder[] {
    const out: TFolder[] = [];
    const root = app.vault.getAbstractFileByPath(folderPath);
    if (!(root instanceof TFolder)) return out;
    const stack: TFolder[] = [root];
    while (stack.length > 0) {
        const current = stack.pop();
        if (!current) continue;
        for (const child of current.children) {
            if (!(child instanceof TFolder)) continue;
            if (child.name.startsWith('.')) continue;
            out.push(child);
            stack.push(child);
        }
    }
    return out;
}

/**
 * 一次扫描产出多个项目的章节列表（项目选择页批量渲染用）。
 *
 * 旧实现每个项目各调一次 getChaptersForProject，等于对全库文件/目录遍历 N 次；
 * 这里只遍历一次，按 `项目/03-大纲与章节/` 前缀分桶后交给同一个构建函数。
 * 仅影响"遍历轮次"，章节口径与 getChaptersForProject 逐项一致。
 * @param app - Obsidian 应用实例
 * @param projects - 项目列表
 * @param files - 可选的仓库文件快照（选择页复用，避免再次全库 getFiles）
 * @returns 映射结果
 */
export function scanProjectChapters(app: App, projects: string[], files?: TFile[]): Map<string, ChapterListEntry[]> {
    const result = new Map<string, ChapterListEntry[]>();
    if (projects.length === 0) return result;

    const prefixes = projects.map(project => [`${project}/03-大纲与章节/`, project] as const);
    const buckets = new Map<string, { files: TFile[]; folders: TFolder[] }>();
    for (const project of projects) buckets.set(project, { files: [], folders: [] });

    const bucketOf = (path: string) => {
        const hit = prefixes.find(([prefix]) => path.startsWith(prefix));
        return hit ? buckets.get(hit[1]) : undefined;
    };

    for (const file of files ?? app.vault.getFiles()) {
        bucketOf(file.path)?.files.push(file);
    }
    for (const entry of app.vault.getAllLoadedFiles()) {
        if (!(entry instanceof TFolder)) continue;
        bucketOf(entry.path)?.folders.push(entry);
    }

    for (const project of projects) {
        const bucket = buckets.get(project)!;
        result.set(project, buildChapterEntries(app, project, bucket.files, bucket.folders));
    }
    return result;
}

/**
 * 读取项目元信息（题材/描述 来自 .project；字数/章节/分卷 来自合并分卷大纲）
 *
 * @param app - Obsidian 应用实例
 * @param project - 项目（路径或对象）
 * @param files - 可选的仓库文件快照（批量渲染时复用，避免逐项目全库扫描）
  * @returns string }> 结果
 */
export async function getProjectMeta(app: App, project: string, files?: TFile[]): Promise<{ genre: string; description: string; volumes: Array<{ name: string; range: string }>; totalWordsTarget: string; totalChapters: number; creationMode: CreationMode; creationModeLabel: string; shortCategory: string; scriptGenre: string; modeTargetWords: number; modeTargetUnits: number; unitLabel: string; storyStructure: string; storyStructureName: string }> {
    const result: { genre: string; description: string; volumes: Array<{ name: string; range: string }>; totalWordsTarget: string; totalChapters: number; creationMode: CreationMode; creationModeLabel: string; shortCategory: string; scriptGenre: string; modeTargetWords: number; modeTargetUnits: number; unitLabel: string; storyStructure: string; storyStructureName: string } = { genre: '', description: '', volumes: [], totalWordsTarget: '', totalChapters: 0, creationMode: 'long', creationModeLabel: '长篇小说', shortCategory: '', scriptGenre: '', modeTargetWords: CREATION_MODE_SPECS.long.targetWords.default, modeTargetUnits: CREATION_MODE_SPECS.long.targetUnits.default, unitLabel: '章', storyStructure: '', storyStructureName: '' };
    const dotContent = await readProjectMeta(app, project);
    if (dotContent) {
        const genreMatch = dotContent.match(/##\s*题材\s*\n(.+)/);
        if (genreMatch) result.genre = genreMatch[1].trim();
        const descMatch = dotContent.match(/##\s*描述\s*\n([\s\S]+?)(?=\n##|$)/);
        if (descMatch) result.description = descMatch[1].trim();
        const mode = parseCreationModeMeta(dotContent);
        result.creationMode = mode.mode;
        result.creationModeLabel = getCreationModeLabel(mode.mode);
        result.shortCategory = mode.shortCategory;
        result.scriptGenre = mode.scriptGenre;
        result.modeTargetWords = mode.targetWords;
        result.modeTargetUnits = mode.targetUnits;
        result.unitLabel = CREATION_MODE_SPECS[mode.mode].unitLabel;
        result.storyStructure = mode.storyStructure || '';
        result.storyStructureName = mode.storySettings ? getStoryStructure(mode.storySettings.structureId).name : '';
    }
    const content = await readMergedVolumeOutline(app, project, undefined, undefined, files);
    if (content) {
        const wordsMatch = content.match(new RegExp(FIELD_TOTAL_WORDS + '[：:]\\s*(.+)'));
        if (wordsMatch) result.totalWordsTarget = wordsMatch[1].trim();
        const totalMatch = content.match(new RegExp(FIELD_TOTAL_CHAPTERS + '[：:]\\s*(.+)'));
        if (totalMatch) result.totalChapters = parseInt(totalMatch[1]) || 0;
        const volRegex = new RegExp(`###\\s*第(\\d+)卷[\\s\\S]*?` + RE_VOLUME_RANGE.source, 'g');
        let volMatch: RegExpExecArray | null;
        while ((volMatch = volRegex.exec(content)) !== null) {
            result.volumes.push({ name: `第${volMatch[1]}卷`, range: volMatch[2].trim() });
        }
    }
    return result;
}
