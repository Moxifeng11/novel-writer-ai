/**
 * project-create-service.ts — 长篇小说项目创建服务
 *
 * 从 CreateProjectModal 抽取的创建逻辑，供表单弹窗与对话引导 Agent 共用。
 * 只做纯创建动作：模板复制、.project、创作指南、写作配置、打开工作台；
 * 交互（覆盖确认）通过回调注入，方便 Agent 以对话形式确认。
 */
import { App, Notice, TFile, TFolder } from 'obsidian';
import { WritingProfileManager } from '@/engine/writing-profile';
import {
    SUBDIR_SETTING_LIB_FILE,
    SUBDIR_WRITING_STYLE_FILE,
    SUBDIR_WORLD_ARCH,
    PJ_FANFIC_DIR,
    PJ_WORLD_ARCH_DIR,
    PJ_TEMPLATE_DIR,
    PJ_OUTLINE_DIR,
    pjFanficDir,
    pjProjectMeta,
    pjProjectInfoFile,
    PROJECT_INFO_FILE,
    PROJECT_INFO_FIELDS,
    templateFingerprintsFile,
    projectFingerprintsFile,
    projectFingerprintLibraryDir,
} from '@/shared/paths';
import { createLogger } from '@/shared/logger';
import { ensureTemplateScaffold } from '@/shared/template-scaffold';
import { TEMPLATE_SCAFFOLD_FILES } from '@/shared/template-scaffold-assets.generated';
import { writeVaultText } from '@/shared/file-system-port';
import { newProjectPath } from '@/domains/kernel/project-locator';
import { removeProjectDirectory } from '@/shared/project-catalog';
import { fanficSettingsFileName, isFanficApproved } from '@/ui/full-writer/fanfic-settings-utils';
import { buildCreationModeMetaSection, type CreationModeMeta } from '@/shared/creation-mode';
import type { LongStorySettings } from '@/shared/story-structure';
import { t } from '@/i18n';
import { progressHandle } from '@/utils/helpers';

const log = createLogger('ProjectCreateService');

/** 作品信息写入需要的最小字段集合 */
interface ProjectInfoInput {
    name: string;
    genre: string;
    projectType: string;
    description: string;
    targetWords: number;
}

/** 本地日期（YYYY-MM-DD）：不能用 toISOString，否则 UTC+8 凌晨会落到前一天 */
function localDateStamp(now = new Date()): string {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

/** 匹配「**开始日期**：YYYY-MM-DD」整行，日期改由 today 覆盖 */
function dateLinePattern(): RegExp {
    return new RegExp(`^(\\*\\*${PROJECT_INFO_FIELDS.startDate}\\*\\*[：:])\\s*\\d{4}-\\d{2}-\\d{2}\\s*$`, 'm');
}

/**
 * 把新建项目表单里的真实信息填进用户可见的 `作品信息.md`。
 *
 * 模板是全局 `元文件/作品信息.md` 的原样复制：字段全空，且「开始日期」可能带着
 * 上一个项目的旧值。这里只填仍然为空的字段（不覆盖用户/模板里已有的自定义内容），
 * 并把开始日期修正为今天。
 *
 * @param app - Obsidian 应用实例
 * @param projectId - 项目路径
 * @param input - 表单信息
 * @param now - 当前时间（测试注入；默认取系统时间）
 *
 * @example
 * await fillProjectInfo(app, '长篇小说/示例', { name: '示例', genre: '仙侠', projectType: 'original', description: '简介', targetWords: 1000000 });
 */
export async function fillProjectInfo(
    app: App,
    projectId: string,
    input: ProjectInfoInput,
    now: Date = new Date(),
): Promise<void> {
    const path = pjProjectInfoFile(projectId);
    const file = app.vault.getAbstractFileByPath(path);
    let content = file instanceof TFile ? await app.vault.read(file) : '';
    // Fallback skeleton when the global template is missing, so form values have a target.
    // Reuse the scaffold source instead of duplicating UI copy here.
    if (!content.trim()) {
        content = TEMPLATE_SCAFFOLD_FILES[PROJECT_INFO_FILE] || '';
        if (!content.trim()) return;
    }
    const today = localDateStamp(now);

    /** Replace only still-empty values; keep existing content untouched. */
    const fillLine = (text: string, label: string, value: string): string => {
        if (!value) return text;
        const pattern = new RegExp(`^(\\*\\*${label}\\*\\*[：:])\\s*$`, 'm');
        return pattern.test(text) ? text.replace(pattern, `$1${value}`) : text;
    };

    content = fillLine(content, PROJECT_INFO_FIELDS.summary, input.description);
    content = fillLine(content, PROJECT_INFO_FIELDS.type, input.genre || input.projectType);
    content = fillLine(content, PROJECT_INFO_FIELDS.targetWords, input.targetWords > 0 ? String(input.targetWords) : '');
    // Normalize start date to today so a new project never inherits the template owner's date.
    content = content.replace(dateLinePattern(), `$1${today}`);
    content = fillLine(content, PROJECT_INFO_FIELDS.startDate, today);

    if (file instanceof TFile) {
        await app.vault.modify(file, content);
    } else {
        await app.vault.create(path, content);
    }
}


/** 只声明创建流程实际用到的插件能力，避免 ui service 反向 import main 造成循环依赖。 */
export interface ProjectCreatePluginHost {
    engineRegistry: { get<T>(name: string): T };
    openFullWriterView?: () => Promise<void>;
}

/**
 * CreateLongProjectParams 类型定义。
 */
export interface CreateLongProjectParams {
    projectName: string;
    genre: string;
    description?: string;
    projectType: 'original' | 'fanfic';
    sourceWork?: string;
    sourceWorldview?: string;
    /** 已通过人工审核的同人设定路径；fanfic 时必须 */
    fanficSettingPath?: string;
    creationMeta: CreationModeMeta;
    /** 已存在同名项目时的覆盖确认；未提供时用交互确认 */
    confirmOverwrite?: () => Promise<boolean>;
}

/**
 * CreateLongProjectResult 类型定义。
 */
export interface CreateLongProjectResult {
    created: boolean;
    projectId: string;
    fileCount: number;
    reason?: string;
    /**
     * 「不影响成败但必须告知用户」的降级项（如某份模板/指南复制失败）。
     *
     * DSH-20261113-27：这些原本只 log.warn，用户看到「✅ 创建完成（N 个文件）」
     * 却不知道少了几份文件。现在汇总进结果，由调用方展示。
     */
    warnings?: string[];
}

/**
 * 写入「创作模式指南」文件。
 * @param app - Obsidian 应用实例
 * @param project - 项目（路径或对象）
 * @param meta - 元数据
 * @returns 是否写入成功（false 时调用方应汇总成用户可见警告）
 */
export async function writeCreationModeGuideFile(app: App, project: string, meta: CreationModeMeta): Promise<boolean> {
    const path = `${project}/00-系统模板/创作模式指南.md`;
    const { buildCreationModeGuide } = await import('@/shared/creation-mode');
    try {
        await writeVaultText(app, path, buildCreationModeGuide(meta));
        return true;
    } catch (e) {
        // 返回 false 让调用方汇总成用户可见警告（DSH-20261113-27）
        log.warn('[ProjectCreate] 写创作模式指南失败:', e);
        return false;
    }
}

/**
 * 写入「故事结构指南」文件。
 * @param app - Obsidian 应用实例
 * @param project - 项目（路径或对象）
 * @param settings - 设置
 * @returns 是否写入成功（false 时调用方应汇总成用户可见警告）
 */
export async function writeStoryStructureGuideFile(app: App, project: string, settings: LongStorySettings): Promise<boolean> {
    const path = `${project}/00-系统模板/故事结构指南.md`;
    const { buildStoryStructureGuide } = await import('@/shared/story-structure');
    try {
        await writeVaultText(app, path, buildStoryStructureGuide(settings));
        return true;
    } catch (e) {
        // 返回 false 让调用方汇总成用户可见警告（DSH-20261113-27）
        log.warn('[ProjectCreate] 写故事结构指南失败:', e);
        return false;
    }
}

/**
 * 创建长篇小说项目；覆盖被拒绝或同人设定未审核时 created=false。
 *
 * @param app - Obsidian 应用实例
 * @param plugin - 插件实例
 * @param params - 参数集合
  * @returns CreateLongProjectResult 实例
 */
export async function createLongNovelProject(
    app: App,
    plugin: ProjectCreatePluginHost,
    params: CreateLongProjectParams,
): Promise<CreateLongProjectResult> {
    const adapter = app.vault.adapter;
    const { projectName, genre, projectType, creationMeta } = params;
    const description = params.description || '';
    const sourceWork = params.sourceWork || '';
    const sourceWorldview = params.sourceWorldview || '';
    const fanficSettingPath = params.fanficSettingPath || '';

    if (projectType === 'fanfic' && fanficSettingPath) {
        try {
            const selected = app.vault.getAbstractFileByPath(fanficSettingPath);
            if (selected instanceof TFile) {
                const content = await app.vault.read(selected);
                if (!isFanficApproved(content)) {
                    return { created: false, projectId: '', fileCount: 0, reason: t('createProject.service.denyNotApproved') };
                }
            }
        } catch (e) {
            log.warn('[ProjectCreate] 校验同人设定审核状态失败:', e);
            return { created: false, projectId: '', fileCount: 0, reason: t('createProject.service.denyUnreadable') };
        }
    }

    const selectedFanficFileName = fanficSettingPath
        ? fanficSettingPath.split('/').pop() || ''
        : '';
    const fanficTargetFileName = selectedFanficFileName || fanficSettingsFileName(sourceWork);
    const projectId = newProjectPath(projectName, 'long');
    const exists = await adapter.exists(projectId);
    /** 覆盖创建时旧项目先改名备份；新项目成功后才真正删除，失败则恢复 */
    let overwriteBackup: string | null = null;
    if (exists) {
        if (!params.confirmOverwrite) {
            return { created: false, projectId, fileCount: 0, reason: t('createProject.service.denyExists') };
        }
        const overwrite = await params.confirmOverwrite();
        if (!overwrite) {
            return { created: false, projectId, fileCount: 0, reason: t('createProject.service.denyCancelled') };
        }

        // 旧实现先永久删除再建新项目：模板扫描为空/写入失败时旧稿无法恢复。
        // 改为原子改名为旁路备份，成功后再清理；失败时恢复原目录。
        // 备份目录用 `_` 前缀，避免被 listProjectIds/isProjectDirectory 当成项目
        const parentDir = projectId.includes('/') ? projectId.slice(0, projectId.lastIndexOf('/')) : '';
        const backupPath = `${parentDir ? `${parentDir}/` : ''}_nw-overwrite-backup-${Date.now()}`;
        const oldFolder = app.vault.getAbstractFileByPath(projectId);
        if (!(oldFolder instanceof TFolder)) {
            return { created: false, projectId, fileCount: 0, reason: t('createProject.service.denyExists') };
        }
        try {
            await app.fileManager.renameFile(oldFolder, backupPath);
            overwriteBackup = backupPath;
        } catch (error) {
            log.error('[ProjectCreate] failed to rename existing project for backup; overwrite aborted:', error);
            return { created: false, projectId, fileCount: 0, reason: t('createProject.service.denyOverwriteBackup') };
        }
        await new Promise(r => window.setTimeout(r, 300));
    }

    const notice = progressHandle('project-create', t('createProject.service.creating', { name: projectName }));
    const projectRootId = projectId;
    let count = 0;
    /** 复制失败的文件（不影响成败，但必须告知用户少了什么） */
    const failedCopies: string[] = [];
    /** 其他非致命降级（如装饰性指南写入失败） */
    const warnings: string[] = [];

    try {
        const shouldCopyTemplatePath = (path: string): boolean => {
            if (path.startsWith(`${PJ_OUTLINE_DIR}/步骤结果`)) return false;
            if (path.startsWith(`${PJ_OUTLINE_DIR}/正文`)) return false;
            if (projectType === 'original' && path.startsWith(PJ_FANFIC_DIR)) return false;
            if (projectType === 'fanfic' && new RegExp(`^${PJ_FANFIC_DIR.replace(/[/\\]/g, '\\/')}/(斗罗大陆设定|哈利波特设定)\\.md$`).test(path)) return false;
            // 写作规则 v4：唯一来源是 vault 的 元文件/00-系统模板/写作规则.md，
            // 项目内不再持有副本（否则会回到「多来源冲突」的老问题）。
            if (path === '元文件/00-系统模板/写作规则.md') return false;
            return true;
        };

        const scanDir = async (dirPath: string): Promise<{ files: string[], dirs: string[] }> => {
            const result: { files: string[], dirs: string[] } = { files: [], dirs: [] };
            const list = await adapter.list(dirPath);
            for (const dir of list.folders) {
                const dirName = dir.substring(dir.lastIndexOf('/') + 1);
                if (dirName.startsWith('_') || dirName.startsWith('.')) continue;
                if (!shouldCopyTemplatePath(dir)) continue;
                result.dirs.push(dir);
                const sub = await scanDir(dir);
                result.files.push(...sub.files);
                result.dirs.push(...sub.dirs);
            }
            for (const file of list.files) {
                if (!shouldCopyTemplatePath(file)) continue;
                result.files.push(file);
            }
            return result;
        };

        const scaffold = await ensureTemplateScaffold(app);
        if (scaffold.failed > 0) {
            log.warn('[ProjectCreate] 模板自举存在失败项:', scaffold);
        }

        const source = await scanDir('元文件');
        if (source.files.length === 0) {
            notice.hide();
            return { created: false, projectId: projectRootId, fileCount: 0, reason: t('createProject.service.denyNoTemplates') };
        }

        const dirsToCreate = new Set<string>();
        for (const f of source.files) {
            const newPath = f.replace('元文件', projectRootId);
            const parent = newPath.substring(0, newPath.lastIndexOf('/'));
            dirsToCreate.add(parent);
        }
        for (const d of source.dirs) {
            dirsToCreate.add(d.replace('元文件', projectRootId));
        }

        const sortedDirs = [...dirsToCreate].sort((a, b) => a.split('/').length - b.split('/').length);
        for (const dir of sortedDirs) {
            try {
                if (!(await adapter.exists(dir))) {
                    await adapter.mkdir(dir);
                }
            } catch (e) { // silent-ok: 目录建不出来的真实后果会在后续文件写入时体现并计入 failedCopies
                log.warn('创建目录失败:', dir, e);
            }
        }

        for (const srcPath of source.files) {
            const destPath = srcPath.replace('元文件', projectRootId);
            try {
                const content = await adapter.read(srcPath);
                await writeVaultText(app, destPath, content);
                count++;
            } catch (fileErr) { // silent-ok: 汇总到 failedCopies，由「创建完成」提示统一展示
                failedCopies.push(destPath);
                log.warn(`复制失败: ${srcPath}`, fileErr);
            }
        }

        const rootCopies: Array<{ srcs: string[]; dst: string; existing: string[] }> = [
            {
                srcs: [
                    `${PJ_TEMPLATE_DIR}/设定库模板.md`,
                    `${PJ_WORLD_ARCH_DIR}/设定库模板.md`,
                    `${PJ_WORLD_ARCH_DIR}/设定库.md`,
                ],
                dst: `${projectRootId}/${SUBDIR_SETTING_LIB_FILE}`,
                existing: [
                    `${projectRootId}/${SUBDIR_SETTING_LIB_FILE}`,
                    `${projectRootId}/${SUBDIR_WORLD_ARCH}/设定库模板.md`,
                ],
            },
            {
                srcs: [
                    `${PJ_WORLD_ARCH_DIR}/文笔风格模板.md`,
                    `${PJ_TEMPLATE_DIR}/文笔风格模板.md`,
                ],
                dst: `${projectRootId}/${SUBDIR_WRITING_STYLE_FILE}`,
                existing: [
                    `${projectRootId}/${SUBDIR_WRITING_STYLE_FILE}`,
                    `${projectRootId}/${SUBDIR_WORLD_ARCH}/文笔风格模板.md`,
                ],
            },
        ];
        for (const { srcs, dst, existing } of rootCopies) {
            try {
                if (await adapter.exists(dst)) continue;
                let templateFilePath = '';
                for (const p of existing) {
                    if (p === dst) continue;
                    if (await adapter.exists(p)) { templateFilePath = p; break; }
                }
                if (templateFilePath) {
                    const content = await adapter.read(templateFilePath);
                    await writeVaultText(app, dst, content);
                    count++;
                    continue;
                }
                let srcContent: string | null = null;
                for (const s of srcs) {
                    if (await adapter.exists(s)) { srcContent = await adapter.read(s); break; }
                }
                if (srcContent === null) {
                    log.warn('[ProjectCreate] 跳过根级文件复制：未找到任何模板源', { dst, srcs });
                    continue;
                }
                await writeVaultText(app, dst, srcContent);
                count++;
            } catch (e) { // silent-ok: 汇总到 failedCopies，由「创建完成」提示统一展示
                failedCopies.push(dst);
                log.warn('复制根级文件失败:', dst, e);
            }
        }

        try {
            const tplFpPath = templateFingerprintsFile();
            if (await adapter.exists(tplFpPath)) {
                const tplFpContent = await adapter.read(tplFpPath);
                const tplFingerprints = JSON.parse(tplFpContent) as Array<{
                    id: string;
                    name: string;
                    source: string;
                    scope: string;
                    enabled: boolean;
                    tags: string[];
                    stats: unknown;
                    features: unknown;
                    samples: string[];
                    extractedAt: number;
                    sourceText?: string;
                }>;
                const enabledFps = tplFingerprints.filter(fp => fp.enabled);
                if (enabledFps.length > 0) {
                    const projectFps = enabledFps.map(fp => ({
                        ...fp,
                        id: fp.id,
                        scope: 'project' as const,
                        samples: [],
                    }));
                    const projFpDir = projectFingerprintLibraryDir(projectRootId);
                    if (!(await adapter.exists(projFpDir))) {
                        await adapter.mkdir(projFpDir);
                    }
                    const projFpPath = projectFingerprintsFile(projectRootId);
                    // write-entry-allow: 项目指纹库是 JSON。
                    await adapter.write(projFpPath, JSON.stringify(projectFps, null, 2));
                    count += enabledFps.length;
                }
            }
        } catch (e) { // silent-ok: 指纹是增强项，失败不阻断项目结构；调用方可在指纹库查看空态
            log.warn('[ProjectCreate] 模板指纹复制失败:', e);
        }

        try {
            const projectFile = pjProjectMeta(projectRootId);
            let projectContent = `# ${projectName}

## 题材
${genre}

## 类型
${projectType}

${description ? `## 描述\n${description}\n\n` : ''}${buildCreationModeMetaSection(creationMeta)}\n\n`;

            if (projectType === 'fanfic') {
                projectContent += `## 同人设定路径\n${pjFanficDir(projectRootId)}/${fanficTargetFileName}\n\n`;
                if (sourceWork) {
                    projectContent += `## 原作名称\n${sourceWork}\n\n`;
                }
                if (sourceWorldview) {
                    projectContent += `## 原作世界观简述\n${sourceWorldview}\n\n`;
                }
            }

            const existingProjectFile = app.vault.getAbstractFileByPath(projectFile);
            if (existingProjectFile instanceof TFile) {
                await app.vault.modify(existingProjectFile, projectContent);
            } else {
                await app.vault.create(projectFile, projectContent);
            }
        } catch (e) {
            // DSH-20261113-27 A 档：.project 写不出来 = 项目对插件根本不存在，
            // 必须让创建失败，不能提示「创建完成」然后留一个空壳目录。
            throw new Error(`写入 .project 失败，项目未创建：` + (e instanceof Error ? e.message : String(e)));
        }

        try {
            // 用户填写的简介/题材/目标字数此前只写进 .project（点文件，不在 Obsidian 索引内），
            // 用户可见的 作品信息.md 仍是模板原样复制：简介/主角/类型/目标字数全空，
            // 且开始日期沿用全局模板里的旧值（真实事故：新项目显示上月日期，缺陷 84）。
            await fillProjectInfo(app, projectRootId, {
                name: projectName,
                genre,
                projectType,
                description,
                targetWords: creationMeta.targetWords,
            });
        } catch (e) { // silent-ok: 作品信息是展示文件，失败不影响项目结构与 .project，创建仍成立
            log.warn('[ProjectCreate] fill project info failed (project creation unaffected):', e);
        }

        if (projectType === 'fanfic' && fanficSettingPath) {
            const dstPath = `${pjFanficDir(projectRootId)}/${fanficTargetFileName}`;
            try {
                const content = await adapter.read(fanficSettingPath);
                await writeVaultText(app, dstPath, content);
                count++;
            } catch (e) {
                // A 档：同人项目没把设定复制过去 = 同人约束全部失效，而 .project 已声称绑定该路径
                throw new Error('复制同人设定失败，项目未创建：' + (e instanceof Error ? e.message : String(e)));
            }
        }

        if (!(await writeCreationModeGuideFile(app, projectRootId, creationMeta))) {
            warnings.push(t('createProject.service.guideModeFailed'));
        }
        if (creationMeta.storySettings
            && !(await writeStoryStructureGuideFile(app, projectRootId, creationMeta.storySettings))) {
            warnings.push(t('createProject.service.guideStructureFailed'));
        }

        try {
            const profileManager = plugin.engineRegistry.get<WritingProfileManager>('writingProfileManager');
            const templateProfilePath = WritingProfileManager.getConfigFilePath('元文件');
            let writingProfile;
            try {
                if (await adapter.exists(templateProfilePath)) {
                    writingProfile = await profileManager.load('元文件');
                    writingProfile.projectName = projectName;
                    writingProfile.projectType = projectType;
                    writingProfile.creationMode = creationMeta.mode;
                    writingProfile.shortCategory = creationMeta.shortCategory;
                    writingProfile.scriptGenre = creationMeta.scriptGenre;
                    writingProfile.targetWords = creationMeta.targetWords;
                    writingProfile.targetUnits = creationMeta.targetUnits;
                    writingProfile.createdAt = new Date().toISOString();
                    writingProfile.updatedAt = new Date().toISOString();
                    if (writingProfile.genre && genre) {
                        writingProfile.genre.primary = genre;
                        if (!writingProfile.genre.tags.includes(genre)) {
                            writingProfile.genre.tags.push(genre);
                        }
                    }
                    log.info('[ProjectCreate] 从模板继承写作配置');
                }
            } catch (e) { // silent-ok: 明确有兜底（下方 if (!writingProfile) 生成默认配置），不是静默降级
                log.warn('[ProjectCreate] 从模板继承写作配置失败，生成默认配置:', e);
            }
            if (!writingProfile) {
                writingProfile = profileManager.generateDefault(genre, projectName, projectType);
                writingProfile.creationMode = creationMeta.mode;
                writingProfile.shortCategory = creationMeta.shortCategory;
                writingProfile.scriptGenre = creationMeta.scriptGenre;
                writingProfile.targetWords = creationMeta.targetWords;
                writingProfile.targetUnits = creationMeta.targetUnits;
                log.info('[ProjectCreate] 生成默认写作配置');
            }
            await profileManager.save(projectRootId, writingProfile);
        } catch (e) { // silent-ok: 写作配置是可选增强，项目结构与 .project 已落盘，创建成功成立
            log.warn('[ProjectCreate] 初始化写作配置失败（不影响项目创建）:', e);
        }

        notice.hide();
        // DSH-20261113-27：部分失败不再静默——提示里写清少了什么
        if (failedCopies.length > 0) {
            warnings.push(t('createProject.service.copyFailedList', {
                count: failedCopies.length,
                files: failedCopies.slice(0, 5).join(t('createProject.service.listSep')),
            }));
        }
        const warnText = failedCopies.length > 0
            ? t('createProject.service.copyWarn', {
                count: failedCopies.length,
                files: failedCopies.slice(0, 3).join(t('createProject.service.listSep'))
                    + (failedCopies.length > 3 ? '…' : ''),
            })
            : '';
        new Notice(t('createProject.service.created', { name: projectName, count }) + warnText, failedCopies.length > 0 ? 12000 : 5000);

        try {
            if (typeof plugin.openFullWriterView === 'function') {
                await plugin.openFullWriterView();
            }
        } catch (e) { // silent-ok: 打开工作台是可选增强，项目已创建成功
            log.warn('[ProjectCreate] 打开 FullWriterView 失败:', e);
        }

        app.workspace.trigger('novel-writer:project-created', {
            projectName: projectRootId,
            projectType,
        });

        // 新项目已完整创建，旧项目备份可以清理；删除失败就保留旁路目录，不冒险
        if (overwriteBackup) {
            await removeProjectDirectory(app, overwriteBackup).catch((cleanupError) => { // silent-ok: 备份保留比误删安全，失败不影响创建结果
                log.warn('[ProjectCreate] overwrite succeeded but backup cleanup failed; keep backup dir:', overwriteBackup, cleanupError);
            });
        }

        return { created: true, projectId: projectRootId, fileCount: count, warnings };
    } catch (e) {
        notice.hide();
        log.error('[ProjectCreate] 创建项目失败:', e);
        // 中途失败会留下模板/世界架构等身份标志，listProjectIds 会把它当成项目，
        // 用户重试时又被「项目已存在」拦住。这里清掉半成品目录（旧项目在覆盖分支已删除）。
        try {
            await removeProjectDirectory(app, projectRootId);
        } catch (cleanupError) { // silent-ok: 清理失败不掩盖原始创建错误
            log.warn('[ProjectCreate] failed to clean partial project dir after create error:', cleanupError); // silent-ok: 清理失败不掩盖原始创建错误
        }
        // 覆盖创建失败：把旧项目从备份名改回原路径，避免用户失去整本书
        if (overwriteBackup) {
            const backupFolder = app.vault.getAbstractFileByPath(overwriteBackup);
            if (backupFolder instanceof TFolder) {
                try {
                    await app.fileManager.renameFile(backupFolder, projectId);
                } catch (restoreError) {
                    log.error('[ProjectCreate] failed to restore old project from backup; backup kept:', overwriteBackup, restoreError);
                    new Notice(t('createProject.service.overwriteRestoreFailed', { path: overwriteBackup }), 12000);
                }
            }
        }
        return { created: false, projectId: projectRootId, fileCount: count, reason: e instanceof Error ? e.message : String(e) };
    }
}
