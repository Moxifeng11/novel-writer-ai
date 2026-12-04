/**
 * batch-create-service.ts — 按全书规划批量建章的无头入口（2026-12-03）
 *
 * ## 为什么抽出来
 *
 * 原实现是 `ui/batch-create-modal.ts::batchCreateAll` 的私有方法，混着
 * Notice 进度条、`this.running` UI 状态、结果面板渲染。Agent 无法复用，
 * 只能在工具里重写一遍「建目录 + 套模板 + 落盘 + 校验」——那就是两份实现。
 *
 * ## 拆分原则
 *
 * - 本服务只做「写文件」：建卷目录、写各步骤骨架、写正文骨架、落盘校验；
 * - 进度通过回调上报，不碰 Notice；
 * - 结果返回结构化数据，由调用方决定怎么展示。
 *
 * ## 幂等
 *
 * 已存在的步骤文件与正文一律跳过（与弹窗原行为一致），因此重复执行安全。
 */
import type { App } from 'obsidian';
import { TFolder, TFile } from 'obsidian';
import { mkdirp } from '@/utils/helpers';
import { listFolderFiles } from '@/shared/vault-tree';
import {
    getChapterFileName,
    normalizeChapterFiles,
    findChapterFile,
    findBodyFileV4,
} from '@/engine/chapter-utils';
import { pjBodyDir, pjBodyFile, pjStepDir } from '@/shared/paths';
import type { VolumePlan } from '@/shared/volume-plan';
import { countPlannedChapters } from '@/shared/volume-plan';
import type { CreationMode } from '@/shared/creation-mode';
import {
    ensureModeContentStructure,
    modeBodyDir,
    modeUnitFileName,
    buildShortUnitSkeleton,
    buildScriptUnitSkeleton,
} from '@/shared/mode-content';
import { writeVaultText } from '@/shared/file-system-port';
import { createLogger } from '@/shared/logger';

const log = createLogger('BatchCreateService');

/** 建章时每个章节要写的步骤骨架（与弹窗 STEP_FILE_TYPES 同源取用） */
export interface BatchCreateSkeleton {
    /** 章节文件类型（用于 getChapterFileName） */
    type: string;
    /** 模板 key（用于 getStepTemplate） */
    templateKey: string;
}

/** 建章结果 */
export interface BatchCreateOutcome {
    /** 处理的卷数 */
    volumes: number;
    /** 计划章节总数 */
    totalChapters: number;
    /** 实际建成/已存在的章节数 */
    createdChapters: number;
    /** 新建文件数 */
    createdFiles: number;
    /** 失败项（章节标签 + 原因） */
    failures: string[];
    /** 落盘校验异常（应存在但缺失/为空的文件） */
    invalidFiles: string[];
}

/** 模板服务的最小契约（避免本服务依赖具体实现类） */
export interface BatchCreateTemplatePort {
    getStepTemplate(templateKey: string, vars: Record<string, unknown>): Promise<string>;
    getBodyTemplate(vars: Record<string, unknown>): Promise<string>;
}

/** 依赖注入 */
export interface BatchCreateDeps {
    app: App;
    template: BatchCreateTemplatePort;
    /** 步骤骨架清单（由调用方提供，保持与 UI 同源） */
    skeletons: readonly BatchCreateSkeleton[];
    /** 单章完成回调（用于进度上报；不传则静默） */
    onProgress?: (done: number, total: number) => void;
}

/**
 * 按全书规划批量创建章节骨架（长篇）。
 *
 * @param deps - 依赖
 * @param project - 项目路径
 * @param volumes - 分卷规划（含卷号与章号列表）
 * @returns 结构化结果
 * @example
 * ```ts
 * const outcome = await batchCreateChapters(deps, '长篇小说/某书', plan.volumes);
 * outcome.failures; // 失败章节
 * ```
 */
export async function batchCreateChapters(
    deps: BatchCreateDeps,
    project: string,
    volumes: readonly VolumePlan[],
): Promise<BatchCreateOutcome> {
    const { app, template, skeletons } = deps;
    const sortedVolumes = [...volumes].sort((a, b) => a.volumeNumber - b.volumeNumber);
    const totalChapters = countPlannedChapters({ volumes: [...volumes], issues: [] });
    const outcome: BatchCreateOutcome = {
        volumes: sortedVolumes.length,
        totalChapters,
        createdChapters: 0,
        createdFiles: 0,
        failures: [],
        invalidFiles: [],
    };
    const writtenFiles: WrittenFile[] = [];
    let processed = 0;

    for (const volume of sortedVolumes) {
        const volN = volume.volumeNumber;
        try {
            await mkdirp(app, pjBodyDir(project, volN));
        } catch (error) {
            outcome.failures.push(`第${volN}卷：创建正文目录失败（${errorText(error)}）`);
            continue;
        }

        for (const chapterNumber of volume.chapterNumbers) {
            const chapterName = `第${chapterNumber}章`;
            const chapterLabel = `第${volN}卷第${chapterNumber}章`;
            try {
                const stepDir = pjStepDir(project, volN, chapterNumber);
                await mkdirp(app, stepDir);

                const stepFolder = app.vault.getAbstractFileByPath(stepDir);
                if (stepFolder instanceof TFolder) {
                    await normalizeChapterFiles(app, stepFolder, chapterName);
                }

                const vars = {
                    project,
                    volume: volume.volumeLabel,
                    chapterName,
                    chapterNumber,
                    creationMode: 'long' as CreationMode,
                    unitLabel: '章',
                };

                // 本章步骤目录内的文件只列一次（避免骨架循环里重复遍历）
                const chapterFiles = listFolderFiles<TFile>(app.vault, stepDir, { recursive: false });
                for (const { type, templateKey } of skeletons) {
                    const existing = findChapterFile(chapterFiles, stepDir, type);
                    if (existing) {
                        writtenFiles.push({ label: `${chapterLabel} ${type}`, path: existing.path });
                        continue;
                    }
                    const filePath = `${stepDir}/${getChapterFileName(chapterName, type)}`;
                    const fileContent = await template.getStepTemplate(templateKey, vars);
                    await app.vault.create(filePath, fileContent);
                    writtenFiles.push({ label: `${chapterLabel} ${type}`, path: filePath });
                    outcome.createdFiles++;
                }

                const existingBody = findBodyFileV4(app, project, volN, chapterNumber);
                if (existingBody) {
                    writtenFiles.push({ label: `${chapterLabel} 正文`, path: existingBody.path });
                } else {
                    const bodyPath = pjBodyFile(project, volN, chapterNumber);
                    const bodyContent = await template.getBodyTemplate(vars);
                    await app.vault.create(bodyPath, bodyContent);
                    writtenFiles.push({ label: `${chapterLabel} 正文`, path: bodyPath });
                    outcome.createdFiles++;
                }

                outcome.createdChapters++;
            } catch (error) {
                log.warn(`创建${chapterLabel}失败:`, error);
                outcome.failures.push(`${chapterLabel}：${errorText(error)}`);
            }

            processed++;
            deps.onProgress?.(processed, totalChapters);
        }
    }

    outcome.invalidFiles = await verifyWrittenFiles(app, writtenFiles);
    return outcome;
}

/** 一个已写入/已存在的文件（用于落盘校验） */
interface WrittenFile {
    label: string;
    path: string;
}

/**
 * 落盘校验：每个应存在的骨架/正文文件必须真实存在且非空。
 *
 * 与 `batch-create-modal::verifyWrittenFiles` 同口径（stat.size <= 0 视为异常），
 * 这样 Agent 与 UI 看到的是同一套判定。
 *
 * @param app - Obsidian 应用
 * @param files - 待校验文件
 * @returns 异常清单
 */
async function verifyWrittenFiles(app: App, files: readonly WrittenFile[]): Promise<string[]> {
    const invalid: string[] = [];
    for (const file of files) {
        try {
            const stat = await app.vault.adapter.stat(file.path);
            if (!stat || stat.size <= 0) {
                invalid.push(`${file.label} → ${file.path}（不存在或为空）`);
            }
        } catch (error) {
            invalid.push(`${file.label} → ${file.path}（校验失败：${errorText(error)}）`);
        }
    }
    return invalid;
}

/**
 * 按规划批量创建短篇/剧本的单元骨架（第1节…第N节 / 第1集…第N集）。
 *
 * 与长篇分支的区别：单元是平铺的（无卷），只写正文骨架、不建步骤目录。
 *
 * @param deps - 依赖
 * @param project - 项目路径
 * @param mode - short / script
 * @param total - 单元数
 * @returns 结构化结果（volumes 恒为 0）
 */
export async function batchCreateModeUnits(
    deps: BatchCreateDeps,
    project: string,
    mode: 'short' | 'script',
    total: number,
): Promise<BatchCreateOutcome> {
    const { app } = deps;
    const unit = mode === 'short' ? '节' : '集';
    const count = Math.max(1, total);
    const outcome: BatchCreateOutcome = {
        volumes: 0,
        totalChapters: count,
        createdChapters: 0,
        createdFiles: 0,
        failures: [],
        invalidFiles: [],
    };
    const writtenFiles: WrittenFile[] = [];

    try {
        await ensureModeContentStructure(app.vault.adapter, project, mode, app);
        const dir = modeBodyDir(project, mode);
        if (!(await app.vault.adapter.exists(dir))) await app.vault.adapter.mkdir(dir);

        // 已存在单元可能带标题/非零填充（第2节.md、第02节 开端.md），
        // 只比对规范名会新建同号文件，导致列表出现两个「第2节」。
        const unitNamePattern = new RegExp(`^第0*(\\d+)${unit}(?:[\\s_].*)?\\.md$`);
        const existingNumbers = new Set<number>();
        for (const file of listFolderFiles<TFile>(app.vault, dir, { recursive: false })) {
            const match = file.name.match(unitNamePattern);
            if (match) existingNumbers.add(parseInt(match[1], 10));
        }

        for (let n = 1; n <= count; n++) {
            const path = `${dir}/${modeUnitFileName(mode, n)}`;
            try {
                if (existingNumbers.has(n) || await app.vault.adapter.exists(path)) {
                    writtenFiles.push({ label: `第${n}${unit}`, path });
                    continue;
                }
                const content = mode === 'short'
                    ? buildShortUnitSkeleton(n)
                    : buildScriptUnitSkeleton(n);
                await writeVaultText(app, path, content);
                writtenFiles.push({ label: `第${n}${unit}`, path });
                outcome.createdFiles++;
            } catch (error) {
                outcome.failures.push(`第${n}${unit}：${errorText(error)}`);
            }
            deps.onProgress?.(n, count);
        }
        outcome.createdChapters = count - outcome.failures.length;
    } catch (error) {
        log.warn('[BatchCreateService] mode units failed:', error);
        outcome.failures.push(errorText(error));
        outcome.createdChapters = 0;
    }

    outcome.invalidFiles = await verifyWrittenFiles(app, writtenFiles);
    return outcome;
}

/**
 * 把异常转成可读文本。
 *
 * @param error - 任意异常
 * @returns 文本
 */
function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
