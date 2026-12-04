import { App, Component, MarkdownRenderer, Modal, TFile, TFolder } from 'obsidian';
import { isVolumeOutlineFileName } from '@/shared/paths';
import NovelWriterPlugin from '@/main';
import { ContextManager } from '@/engine/context-manager';
import { mkdirp, showSuccess, showError, stripFrontmatter, progressHandle } from '@/utils/helpers';
import { getChapterFileName, findChapterFile, findBodyFileByChapterNum, normalizeChapterFiles, CHAPTER_FILE_TYPES } from '@/engine/chapter-utils';
import '@/engine/template-service';
import { ENGINE_NAMES } from '@/shared/engine-names';
import { buildPresetSelection, buildContextPrompt } from '@/shared/write-context-modules';
import {
    buildGenerationOptionsPrompt,
    buildOutlineSummaryEnding,
    normalizeContentFocus,
    normalizeContinuationMode,
    normalizePacing,
} from '@/shared/write-generation-options';
import { RE_VOLUME_HEADER, RE_OUTLINE_TABLE_ROW } from '@/shared/format-constants';
import { collectVolumeDirs, pjBodyDir, pjBodyFile, pjStepDir, pjVolumeOutlineFile, SUBDIR_BODY_ROOT, SUBDIR_STEP_ROOT, pjVolumeOutlineDir } from '@/shared/paths';
import { resolveBodyFilePath } from '@/engine/chapter-utils';
import { BodyWriter } from '@/engine/body-writer';
import { isWrittenOrSettledStatus } from '@/shared/chapter-status';
import { describeBodyFormat } from '@/shared/body-format';
import { listFolderFiles } from '@/shared/vault-tree';
import { parseBodyPathVolume, parseVolumeNumberFromText } from '@/shared/mode-content';
import { createLogger } from '@/shared/logger';
import { showErrorNotice, showSuccessNotice } from './components/notice-helpers';
import { t } from '@/i18n';
import { ModalRunningGuard } from './components/modal-running-guard';


const log = createLogger('ContinueChaptersModal');

/**
 * ContinueChaptersModal 类。
 */
export class ContinueChaptersModal extends Modal {
    private plugin: NovelWriterPlugin;
    private contextManager: ContextManager;
    /** 章节行右键等入口的预填：项目与起始章号 */
    private defaults: { project?: string; startChapter?: number };
    /** Markdown 渲染宿主：Modal 不是 Component，必须自管 load/unload */
    private renderHost = new Component();
    /** 长任务运行态：仅运行中才拦截关闭（审计 A-14） */
    private running = false;
    private runningGuard = new ModalRunningGuard(() => this.running);

    constructor(
        app: App,
        plugin: NovelWriterPlugin,
        defaults: { project?: string; startChapter?: number } = {},
    ) {
        super(app);
        this.plugin = plugin;
        this.contextManager = plugin.ctxManager;
        this.defaults = defaults;
    }

    /**
     * onOpen 方法。
     */
    onOpen(): void {
        this.renderHost.load();
        this.modalEl.addClass('nw-scope');
        this.runningGuard.attach(this, this.app);
        const { contentEl } = this;

        // ═══ v3.4.8: 两层CSS规则 — 见 docs/CSS变量注入与两层规则_全插件避坑指南.md ═══
        const wrapper = contentEl.parentElement as HTMLElement;
        if (wrapper) {
            wrapper.addClass('nw-modal');
        }
        contentEl.empty();
        contentEl.createEl('h2', { text: '🔗 续写规划' });

        const projectSelect = contentEl.createEl('select', { cls: 'nw-select novel-writer-select' });

        const populateProjects = async () => {
            const projects = await this.contextManager.detectProjects();
            if (projects.length === 0) {
                contentEl.createEl('p', { text: '❌ 未找到项目，请先创建新项目' });
                return;
            }

            projects.forEach(project => {
                projectSelect.createEl('option', { value: project, text: project });
            });
            if (this.defaults.project && projects.includes(this.defaults.project)) {
                projectSelect.value = this.defaults.project;
            }

            const detectButton = contentEl.createEl('button', { text: '检测续写起点', cls: 'nw-btn nw-btn-primary novel-writer-primary-button' });
            detectButton.onclick = async () => {
                await this.detectContinuePoint(projectSelect.value);
            };

            const autoCreateButton = contentEl.createEl('button', { text: '自动创建章节', cls: 'nw-btn nw-btn-primary novel-writer-primary-button' });
            autoCreateButton.onclick = async () => {
                await this.autoCreateChapters(projectSelect.value);
            };

            contentEl.createEl('hr');
            contentEl.createEl('h3', { text: '✨ 自动生成续写内容' });
            contentEl.createEl('p', { text: '读取前一章正文和本章大纲，调用AI生成章节正文内容。' });

            const startChapterInput = contentEl.createEl('input', {
                type: 'text',
                placeholder: '起始章号（留空则从最后一章已完成正文+1开始）',
                cls: 'nw-input novel-writer-input'
            });
            if (this.defaults.startChapter && this.defaults.startChapter > 0) {
                startChapterInput.value = String(this.defaults.startChapter);
            }

            const generateContentButton = contentEl.createEl('button', { text: '自动生成续写内容', cls: 'nw-btn nw-btn-primary novel-writer-primary-button' });
            generateContentButton.onclick = async () => {
                await this.autoGenerateContents(projectSelect.value, startChapterInput.value);
            };
        };

        void populateProjects();
    }

    private async detectContinuePoint(project: string): Promise<void> {
        const outlineContent = await this.readMergedOutline(project);
        if (!outlineContent) {
            showError('未找到分卷大纲，请先执行全书规划');
            return;
        }
        const chapters = this.parseOutlineChapters(outlineContent);

        let lastCompleteChapter = 0;
        let lastChapterFile = 0;

        for (const chapter of chapters) {
            for (const vol of this.getVolumes(project)) {
                // v4.0: 正文文件直接通过 pjBodyFile 查找
                // 卷号解析走唯一真源（D2 收敛），解析失败保留 0
                const vN = parseVolumeNumberFromText(vol);
                const bodyPath = vN > 0 ? resolveBodyFilePath(this.app, project, vN, chapter.num) : '';
                const bodyFile = bodyPath ? (this.app.vault.getAbstractFileByPath(bodyPath) as TFile | null) : null;
                if (bodyFile) {
                    lastChapterFile = chapter.num;
                    try {
                        const cache = this.app.metadataCache.getFileCache(bodyFile);
                        const status = cache?.frontmatter?.status;
                        if (isWrittenOrSettledStatus(status)) {
                            lastCompleteChapter = chapter.num;
                        }
                    } catch (e) { log.warn('[小说工坊] 操作失败:', e); }
                }
            }
        }

        let resultMsg = `## 续写检测结果\n\n`;
        resultMsg += `- **大纲总章节数**: ${chapters.length}\n`;
        resultMsg += `- **已创建章节文件**: ${lastChapterFile}\n`;
        resultMsg += `- **已完成正文**: ${lastCompleteChapter}\n\n`;

        if (lastCompleteChapter === chapters.length) {
            resultMsg += `✅ 全书已完成！`;
        } else {
            const nextChapter = lastCompleteChapter + 1;
            // 卷归属同样按大纲（多卷项目不能永远显示最后一个已存在卷）
            const nextChapterInfo = chapters.find(c => c.num === nextChapter);
            const targetVol = nextChapterInfo
                ? this.resolveChapterVolume(project, nextChapterInfo)
                : this.findVolumeForChapter(project, nextChapter);
            resultMsg += `📌 续写起点：**第${nextChapter}章**（${targetVol}）\n\n`;
            resultMsg += `需要创建的章节：${nextChapter} - ${chapters.length}（共${chapters.length - lastCompleteChapter}章）`;
        }

        // v4.76.0：原实现把 Markdown 串直接赋给 innerHTML——`targetVol`（大纲卷名，AI 可控）
        // 本身是注入面，而 `##`/`**` 又会原样显示。改为 MarkdownRenderer.render 渲染到容器。
        const resultEl = this.contentEl.createDiv({ cls: 'nw-continue-result' });
        // Modal 不是 Component：用本弹窗自管的 Component 作为渲染宿主，
        // onClose 时统一 unload，避免把 plugin 注册表当弹窗生命周期用。
        await MarkdownRenderer.render(this.app, resultMsg, resultEl, '', this.renderHost);
    }

    private async autoCreateChapters(project: string): Promise<void> {
        // 双击会在首个 await 期间进入两次；必须在任何 await 之前占位
        if (this.running) return;
        this.running = true;
        const outlineContent = await this.readMergedOutline(project);
        if (!outlineContent) {
            this.running = false;
            showError('未找到分卷大纲，请先执行全书规划');
            return;
        }
        const chapters = this.parseOutlineChapters(outlineContent);

        let lastChapterFile = 0;
        for (const chapter of chapters) {
            for (const vol of this.getVolumes(project)) {
                // 卷号解析走唯一真源（D2 收敛），解析失败保留 0
                const vN = parseVolumeNumberFromText(vol);
                const bodyPath = vN > 0 ? resolveBodyFilePath(this.app, project, vN, chapter.num) : '';
                const bodyFile = bodyPath ? (this.app.vault.getAbstractFileByPath(bodyPath) as TFile | null) : null;
                if (bodyFile) lastChapterFile = chapter.num;
            }
        }

        const startChapter = lastChapterFile + 1;
        const targetChapters = chapters.filter(c => c.num >= startChapter);

        if (targetChapters.length === 0) {
            this.running = false;
            showSuccess('所有章节文件已创建');
            return;
        }

        const notice = progressHandle('continue-create', `⏳ 正在创建章节：0/${targetChapters.length}`);
        this.running = true;
        let done = 0;

        // 常驻进度条必须在 finally 里关：旧实现只在成功路径 hide()，
        // 中途 create 抛错（同名/只读/权限）会留下永久「正在创建章节 k/N」横幅，且错误不可见。
        try {
        for (const chapter of targetChapters) {
            const volume = this.resolveChapterVolume(project, chapter);
            const chapName = `第${chapter.num}章`;
            // 卷号解析走唯一真源（D2 收敛），解析失败保留 0
            const volN = parseVolumeNumberFromText(volume);
            // v4.0: basePath = 步骤结果目录；正文写入 pjBodyFile
            const basePath = volN > 0
                ? pjStepDir(project, volN, chapter.num)
                : `${project}/${SUBDIR_STEP_ROOT}/${volume}/${chapName}`;
            const bodyDir = volN > 0
                ? pjBodyDir(project, volN)
                : `${project}/${SUBDIR_BODY_ROOT}/${volume}`;

            await mkdirp(this.app, basePath);
            await mkdirp(this.app, bodyDir);

            // 【规范化】将旧格式文件统一迁移为标准格式
            const chapFolder = this.app.vault.getAbstractFileByPath(basePath);
            if (chapFolder instanceof TFolder) {
                await normalizeChapterFiles(this.app, chapFolder, chapName);
            }

            // v4.0: 正文位于 bodyDir
            const bodyPath = volN > 0 ? pjBodyFile(project, volN, chapter.num) : `${bodyDir}/${chapName}_正文.md`;
            const outlinePath = `${basePath}/${getChapterFileName(chapName, CHAPTER_FILE_TYPES.outline)}`;
            const infoPath = `${basePath}/${getChapterFileName(chapName, CHAPTER_FILE_TYPES.infoPlan)}`;

            const templateService = this.plugin.engineRegistry.get(ENGINE_NAMES.TEMPLATE_SERVICE);
            const vars = {
                project,
                volume,
                chapterName: chapName,
                chapterNumber: chapter.num,
            };

            const existingBody = findBodyFileByChapterNum(listFolderFiles<TFile>(this.app.vault, bodyDir), bodyDir, chapter.num, chapName);
            if (!existingBody) {
                const bodyContent = await templateService.getBodyTemplate(vars);
                await this.app.vault.create(bodyPath, bodyContent);
            }

            const existingOutline = findChapterFile(listFolderFiles<TFile>(this.app.vault, basePath), basePath, '大纲摘要');
            if (!existingOutline) {
                const outlineContent = await templateService.getOutlineTemplate(vars);
                await this.app.vault.create(outlinePath, outlineContent);
            }

            const existingInfo = findChapterFile(listFolderFiles<TFile>(this.app.vault, basePath), basePath, '信息规划');
            if (!existingInfo) {
                const infoContent = await templateService.getInfoPlanTemplate(vars);
                await this.app.vault.create(infoPath, infoContent);
            }

            done++;
            notice.setMessage(`⏳ 正在创建章节：${done}/${targetChapters.length}`);
        }
        } catch (e) {
            log.error('[ContinueChapters] 批量创建章节中断:', e);
            showError(
                `创建章节中断：已创建 ${done}/${targetChapters.length} 章。${e instanceof Error ? e.message : String(e)}`,
            );
            return;
        } finally {
            this.running = false;
            notice.hide();
        }

        showSuccess(`自动创建完成：${done}个章节`);
    }

    /**
     * 自动生成续写内容：读取前一章正文和本章大纲，调用AI生成正文并写入文件
     */
    private async autoGenerateContents(project: string, startChapterInput: string): Promise<void> {
        // 防重入：旧实现按钮从不 disabled，双击会并发跑两轮 AI 并重复写正文
        if (this.running) return;
        this.running = true;
        let progress: ReturnType<typeof progressHandle> | null = null;
        try {
            if (!this.plugin.hasAiCredentials) {
                showError('请先配置 API 密钥或本地模型端点');
                return;
            }

            const outlineContent = await this.readMergedOutline(project);
            if (!outlineContent) {
                showError('未找到分卷大纲，请先执行全书规划');
                return;
            }
            const chapters = this.parseOutlineChapters(outlineContent);
            if (chapters.length === 0) {
                showError('未解析到章节信息');
                return;
            }

            // 确定起始章号
            let startChapter = 0;
            if (startChapterInput && startChapterInput.trim()) {
                startChapter = parseInt(startChapterInput.trim(), 10);
                if (isNaN(startChapter) || startChapter < 1) {
                    showError('起始章号无效');
                    return;
                }
            } else {
                // 自动检测：最后一章已完成正文 + 1
                let lastComplete = 0;
                for (const chapter of chapters) {
                    for (const vol of this.getVolumes(project)) {
                        const vN = parseVolumeNumberFromText(vol);
                        const bodyPath = vN > 0 ? resolveBodyFilePath(this.app, project, vN, chapter.num) : '';
                        const bodyFile = bodyPath ? (this.app.vault.getAbstractFileByPath(bodyPath) as TFile | null) : null;
                        if (bodyFile) {
                            try {
                                const cache = this.app.metadataCache.getFileCache(bodyFile);
                                const status = cache?.frontmatter?.status;
                                if (isWrittenOrSettledStatus(status)) {
                                    lastComplete = chapter.num;
                                }
                            } catch (e) { log.warn('[小说工坊] 操作失败:', e); }
                        }
                    }
                }
                startChapter = lastComplete + 1;
            }

            const targetChapters = chapters.filter(c => c.num >= startChapter);
            if (targetChapters.length === 0) {
                showSuccess('所有章节内容已生成');
                return;
            }

            // 加载项目上下文
            const promptCtx = await this.plugin.ctxManager.buildPromptSection(project);
            const worldView = promptCtx.worldView || '';
            const settingLib = promptCtx.settingLib ? promptCtx.settingLib.slice(0, 1500) : '';
            const writingStyle = promptCtx.writingStyle ? promptCtx.writingStyle.slice(0, 1000) : '';
            const timelineEvents = promptCtx.timeline ? promptCtx.timeline.slice(0, 500) : '';

            // 构建角色信息摘要
            let characters = '';
            if (promptCtx.rawCharacters && promptCtx.rawCharacters.length > 0) {
                const charLines = promptCtx.rawCharacters.map(ch => {
                    const name = ch.name || ch.姓名 || '';
                    if (!name) return '';
                    return `- ${name}：身份=${ch['身份'] || '—'}，性格=${ch['性格标签'] || '—'}，动机=${ch['核心动机'] || '—'}，状态=${ch['当前状态'] || '—'}`;
                }).filter(Boolean);
                characters = charLines.join('\n').slice(0, 2000);
            }

            progress = progressHandle('continue-generate', `⏳ 正在生成续写内容：0/${targetChapters.length}`);
            const notice = progress;
            this.running = true;
            let done = 0;
            // 续写输出与正文落盘共用同一份格式契约
            const bodyFormat = await new BodyWriter({ app: this.app }).resolveContract(project);

            for (const chapter of targetChapters) {
                const volume = this.resolveChapterVolume(project, chapter);
                const chapName = `第${chapter.num}章`;
                const volN = parseVolumeNumberFromText(volume);

                notice.setMessage(`⏳ 正在生成 ${chapName}（${done}/${targetChapters.length}）`);

                // 1. 读取前一章正文最后 1500 字（尾部太短会丢失承接所需的人物/场景状态）
                // 2026-12-03 续写衔接模式：大纲摘要模式改用上一章大纲摘要作为开头依据，
                // 省 token；正文模式（默认）沿用实际结尾原文。
                const continuationMode = normalizeContinuationMode(this.plugin.settings.continuationMode);
                let prevTail: string;
                if (continuationMode === 'outlineSummary') {
                    const prevOutline = await this.readPreviousChapterOutline(project, chapter.num);
                    prevTail = prevOutline ? buildOutlineSummaryEnding(prevOutline) : await this.readPreviousChapterTail(project, chapter.num);
                } else {
                    prevTail = await this.readPreviousChapterTail(project, chapter.num);
                }

                // 2. 读取本章大纲摘要
                const outlineSummary = await this.readChapterOutlineSummary(project, chapter, volN);

                // 3. 定位正文文件（不存在则创建）
                const bodyDir = volN > 0
                    ? pjBodyDir(project, volN)
                    : `${project}/${SUBDIR_BODY_ROOT}/${volume}`;
                const bodyPath = volN > 0 ? pjBodyFile(project, volN, chapter.num) : `${bodyDir}/${chapName}_正文.md`;
                let bodyFile = findBodyFileByChapterNum(listFolderFiles<TFile>(this.app.vault, bodyDir), bodyDir, chapter.num, chapName);
                if (!bodyFile) {
                    await mkdirp(this.app, bodyDir);
                    const templateService = this.plugin.engineRegistry.get(ENGINE_NAMES.TEMPLATE_SERVICE);
                    const bodyContent = await templateService.getBodyTemplate({
                        project, volume, chapterName: chapName, chapterNumber: chapter.num
                    });
                    bodyFile = await this.app.vault.create(bodyPath, bodyContent);
                }

                // 4. 构建系统提示词
                // 2026-12-03 修分裂：此前这条链路用硬编码简化 prompt，完全绕过
                // 专注模式 / 写作视角 / 续写衔接 / 内容侧重 / 节奏——同一功能两套提示词。
                // 现把设置里的机制统一拼进来（与主流水线同源：shared/write-*）。
                const preset = this.plugin.settings.writeContextPreset || 'focus';
                const view = this.plugin.settings.writingPerspective || 'thirdLimited';
                const contextBlock = buildContextPrompt(buildPresetSelection(preset), view);
                const optionsBlock = buildGenerationOptionsPrompt({
                    continuationMode: normalizeContinuationMode(this.plugin.settings.continuationMode),
                    contentFocus: normalizeContentFocus(this.plugin.settings.contentFocus),
                    pacing: normalizePacing(this.plugin.settings.writingPace),
                });
                const contextParts = [contextBlock, optionsBlock].filter(part => part.trim());

                const sysPrompt = `你是专业小说写手，根据前文和大纲续写下一章正文。
要求：
1. 连续性：本章首句无缝承接前一章结尾
2. 字数：≥2500字
3. 对话和动作推动剧情
4. 分段与缩进严格按下方【输出格式】执行
5. 标题行 '# 第X章' 后面只写标题（2-15字）
6. 不使用破折号、分号、省略号
7. 感叹号≤3个
8. 无排比、无抒情升华、无过度心理描写

${describeBodyFormat({ ...bodyFormat, allowTitle: true })}

${contextParts.join('\n\n')}`;

                // 5. 构建用户提示词
                let userContent = `请撰写第${chapter.num}章正文，输出完整 .md 格式，标题为 # 第${chapter.num}章。\n\n`;
                if (prevTail) userContent += `【前文最后1500字】\n${prevTail}\n\n`;
                userContent += `【本章大纲摘要】\n${outlineSummary}\n\n`;
                if (worldView) userContent += `【世界观概述】\n${worldView.slice(0, 500)}\n\n`;
                if (settingLib) userContent += `【设定库】\n${settingLib}\n\n`;
                if (writingStyle) userContent += `【文笔风格要求】\n${writingStyle}\n\n`;
                if (timelineEvents) userContent += `【时间线事件】\n${timelineEvents}\n\n`;
                if (characters) userContent += `【角色信息】\n${characters}\n\n`;
                userContent += `请直接输出正文内容，以 # 第${chapter.num}章 开头。`;

                // 6. 调用 AI 生成
                const result = await this.plugin.aiEngine.callAI(
                    sysPrompt,
                    userContent,
                    undefined,
                    0.7,
                    this.plugin.settings.maxOutput
                );

                if (result.error) {
                    showErrorNotice(result.error, { title: `第${chapter.num}章生成失败`, timeout: 8000 });
                    continue;
                }

                if (!result.content || result.content.trim().length < 100) {
                    showErrorNotice(`第${chapter.num}章生成内容为空`, { timeout: 8000 });
                    continue;
                }

                // 7. 统一落盘入口（保留原有 frontmatter、统一标题与缩进）
                const writer = new BodyWriter({ app: this.app });
                /**
                 * 待确认模式（2026-11-27）：按设置决定是否先落 .pending/ 等用户确认。
                 * - 'off'        → 直接写（旧行为）
                 * - 'overwrite'  → 仅覆盖已有正文时确认（新建章节不打扰）
                 * - 'always'     → 每次确认
                 */
                const confirmMode = this.plugin.settings.bodyConfirmMode ?? 'overwrite';
                const shouldConfirm = confirmMode === 'always'
                    || (confirmMode === 'overwrite' && Boolean(await this.app.vault.adapter.exists(bodyFile.path)));
                const writeResult = await writer.write({
                    path: bodyFile.path,
                    raw: result.content,
                    chapterNum: chapter.num,
                    chapterName: chapName,
                    volume,
                    project,
                    writingMode: 'continue',
                    naturalize: this.plugin.settings.naturalParagraphMode !== false,
                    requireConfirm: shouldConfirm,
                });
                if (shouldConfirm && writeResult.pendingPath) {
                    // 批量续写里逐章弹窗会打断流程：只提示路径，由用户在「待确认」区统一处理
                    showSuccessNotice(
                        t('cowrite.generateConfirm.pendingNotice', {
                            num: String(chapter.num),
                            path: writeResult.pendingPath,
                        }),
                        { timeout: 8000 },
                    );
                }

                done++;
                notice.setMessage(`⏳ 正在生成续写内容：${done}/${targetChapters.length}`);
            }

            this.running = false;
            notice.hide();
            showSuccess(`续写内容生成完成：${done}/${targetChapters.length} 章`);
        } catch (e) {
            this.running = false;
            log.error('[小说工坊] 自动生成续写内容失败:', e);
            showError(`生成失败：${e instanceof Error ? e.message : String(e)}`);
        } finally {
            this.running = false;
            progress?.hide();
        }
    }

    /**
     * 读取前一章的大纲摘要（供「续写衔接=大纲摘要模式」使用）。
     *
     * 与 readPreviousChapterTail 同一卷定位口径，找不到返回空串
     * （调用方会回落到正文结尾，不静默丢衔接信息）。
     *
     * @param project - 项目路径
     * @param chapterNum - 当前章号
     * @returns 上一章大纲摘要；无则空串
     */
    private async readPreviousChapterOutline(project: string, chapterNum: number): Promise<string> {
        if (chapterNum <= 1) return '';
        const prevNum = chapterNum - 1;
        for (const vol of this.getVolumes(project)) {
            const parsedVol = parseBodyPathVolume(`${vol}/`);
            const vN = parsedVol ? parsedVol.volume : 0;
            if (vN <= 0) continue;
            const stepDir = pjStepDir(project, vN, prevNum);
            const folder = this.app.vault.getAbstractFileByPath(stepDir);
            if (!folder) continue;
            const files = listFolderFiles<TFile>(this.app.vault, stepDir);
            const outlineFile = files.find(file => file.name.includes(CHAPTER_FILE_TYPES.outline));
            if (outlineFile) {
                try {
                    const raw = await this.app.vault.read(outlineFile);
                    return raw.replace(/^---\n[\s\S]*?\n---\n?/, '').trim();
                } catch (e) { log.warn('read previous chapter outline failed:', e); }
            }
        }
        return '';
    }

    /**
     * 读取前一章正文的最后 1500 字作为续写上下文
     */
    private async readPreviousChapterTail(project: string, chapterNum: number): Promise<string> {
        if (chapterNum <= 1) return '';
        const prevNum = chapterNum - 1;
        for (const vol of this.getVolumes(project)) {
            // 卷号解析走唯一真源（D2 收敛），解析失败保留 0
            const vN = parseVolumeNumberFromText(vol);
            if (vN <= 0) continue;
            const bodyPath = resolveBodyFilePath(this.app, project, vN, prevNum);
            const bodyFile = this.app.vault.getAbstractFileByPath(bodyPath) as TFile | null;
            if (bodyFile) {
                try {
                    const content = await this.app.vault.read(bodyFile);
                    const clean = content.replace(/^---\n[\s\S]*?\n---\n?/, '').trim();
                    return clean.slice(-1500);
                } catch (e) { log.warn('[小说工坊] 读取前一章正文失败:', e); }
            }
        }
        return '';
    }

    /**
     * 读取本章大纲摘要：合并章节分配表中的核心冲突描述和大纲摘要文件内容
     */
    private async readChapterOutlineSummary(project: string, chapter: ChapterInfo, volN: number): Promise<string> {
        const parts: string[] = [];
        if (chapter.conflict) {
            parts.push(`核心冲突：${chapter.conflict}`);
        }
        if (volN > 0) {
            const basePath = pjStepDir(project, volN, chapter.num);
            const outlineFile = findChapterFile(listFolderFiles<TFile>(this.app.vault, basePath), basePath, '大纲摘要');
            if (outlineFile) {
                try {
                    const content = stripFrontmatter(await this.app.vault.read(outlineFile));
                    if (content.trim().length > 20) {
                        parts.push(content.slice(0, 800));
                    }
                } catch (e) { log.warn('[小说工坊] 读取大纲摘要失败:', e); }
            }
        }
        return parts.join('\n\n');
    }

    private parseOutlineChapters(content: string): ChapterInfo[] {
        const chapters: ChapterInfo[] = [];
        const lines = content.split('\n');
        let currentVol = '';

        for (const line of lines) {
            const volMatch = line.match(RE_VOLUME_HEADER);
            if (volMatch) {
                currentVol = volMatch[1];
                continue;
            }

            const chapMatch = line.match(RE_OUTLINE_TABLE_ROW);
            if (chapMatch) {
                chapters.push({
                    num: parseInt(chapMatch[1]),
                    conflict: chapMatch[2].trim(),
                    volume: currentVol
                });
            }
        }

        return chapters;
    }

    private getVolumes(project: string): string[] {
        // 项目名可能含正则元字符，卷目录解析走 shared/paths 的安全实现
        const paths = listFolderFiles<TFile>(this.app.vault, `${project}/03-大纲与章节`, { recursive: true }).map(f => f.path);
        return collectVolumeDirs(paths, project).sort((a, b) => parseVolumeNumberFromText(a) - parseVolumeNumberFromText(b));
    }

    private findVolumeForChapter(project: string, chapterNum: number): string {
        // v4.0: 该方法保留同步签名，但实际无法异步读取，沿用前次扫描结果。
        // 建章/续写请优先用 resolveChapterVolume（先认大纲卷归属），这里只做旧版单文件大纲的兜底粗判。
        let currentVol = '第1卷';
        // 在已存在的卷里挑 chapter.num 所在卷（按现存正文文件存在性）
        for (const vol of this.getVolumes(project)) {
            // 卷号解析走唯一真源（D2 收敛），解析失败保留 0
            const vN = parseVolumeNumberFromText(vol);
            if (vN > 0) {
                const path = pjBodyFile(project, vN, chapterNum);
                if (this.app.vault.getAbstractFileByPath(path)) return vol;
                currentVol = vol;
            }
        }
        return currentVol;
    }

    /**
     * 解析本章应落哪个卷目录（自动建章 / 自动生成续写共用）。
     *
     * 优先级：
     * 1. 已存在正文文件的卷 —— 保持历史位置，避免把已有章节复制到另一卷；
     * 2. 分卷大纲里的卷归属 —— 多卷项目新建章节必须按大纲走，否则会全部落进最后一个已存在卷；
     * 3. 旧版单文件大纲（无卷头）才回退 findVolumeForChapter 的粗判。
     */
    private resolveChapterVolume(project: string, chapter: ChapterInfo): string {
        for (const vol of this.getVolumes(project)) {
            // 卷号解析走唯一真源（D2 收敛），解析失败保留 0
            const vN = parseVolumeNumberFromText(vol);
            if (vN > 0 && this.app.vault.getAbstractFileByPath(pjBodyFile(project, vN, chapter.num))) return vol;
        }
        if (parseVolumeNumberFromText(chapter.volume) > 0) return chapter.volume;
        return this.findVolumeForChapter(project, chapter.num);
    }

    /**
     * v4.0: 合并所有「分卷大纲/第X卷_分卷大纲.md」内容，向后兼容旧的单文件 03-大纲与章节/分卷大纲.md
     */
    private async readMergedOutline(project: string): Promise<string> {
        const parts: string[] = [];
        // 旧单文件兜底
        const legacy = this.app.vault.getAbstractFileByPath(`${pjVolumeOutlineFile(project, 0)}`);
        if (legacy instanceof TFile) parts.push(await this.app.vault.read(legacy));
        // 按卷归档：扫描 03-大纲与章节/分卷大纲/*.md
        for (const f of listFolderFiles<TFile>(this.app.vault, pjVolumeOutlineDir(project))) {
            if (isVolumeOutlineFileName(f.name)) {
                try { parts.push(await this.app.vault.read(f)); } catch (e) { log.warn('[小说工坊] 读取分卷大纲失败:', f.path, e); }
            }
        }
        return parts.join('\n\n');
    }

    /**
     * onClose 方法。
     */
    onClose(): void {
        this.running = false;
        this.renderHost.unload();
        const { contentEl } = this;
        contentEl.empty();
    }
}

interface ChapterInfo {
    num: number;
    conflict: string;
    volume: string;
}
