import { App, Modal, Notice, TFile } from 'obsidian';
import { OperationConfirmModal } from './components/progress';
import NovelWriterPlugin from '@/main';
import { AIEngine } from '@/engine/ai-engine';
import { ContextManager } from '@/engine/context-manager';
import { mkdirp, showSuccess, showError, progressHandle } from '@/utils/helpers';
import { validateWorldviewOutput } from '@/shared/template-validator';
import { pjWorldview, pjSettingLib, SUBDIR_WORLD_ARCH } from '@/shared/paths';
import { createLogger } from '@/shared/logger';
import { ProjectRenameService } from '@/services/project-rename-service';
import { validateProjectName } from '@/shared/project-name';


const log = createLogger('GenerateWorldviewModal');
import { showSuccessNotice, showWarningNotice } from '@/ui/components/notice-helpers';
import { withButtonBusy } from '@/ui/button-busy';
import { ModalDirtyGuard } from './components/modal-dirty-guard';
import { t } from '@/i18n';
/**
 * 生成世界观弹窗。
 */
export class GenerateWorldviewModal extends Modal {
    private plugin: NovelWriterPlugin;
    private aiEngine: AIEngine;
    private contextManager: ContextManager;
    private timeoutTimer: number | null = null;
    /** 未保存修改的关闭确认（审计 A-5） */
    private dirtyGuard = new ModalDirtyGuard();

    constructor(app: App, plugin: NovelWriterPlugin) {
        super(app);
        this.plugin = plugin;
        this.aiEngine = plugin.aiEngine;
        this.contextManager = plugin.ctxManager;
    }

    /**
     * onOpen 方法。
     */
    onOpen(): void {
    this.modalEl.addClass('nw-scope');
        const { contentEl } = this;

        // ═══ v3.4.8: 两层CSS规则 — 见 docs/CSS变量注入与两层规则_全插件避坑指南.md ═══
        const wrapper = contentEl.parentElement as HTMLElement;
        if (wrapper) {
            wrapper.addClass('nw-modal-form');
        }
        contentEl.addClass('nw-entity-scope');
        contentEl.addClass('nw-form-stack');

        contentEl.empty();
        this.dirtyGuard.attach(this, this.app);
        contentEl.addEventListener('input', () => this.dirtyGuard.markDirty());
        contentEl.addEventListener('change', () => this.dirtyGuard.markDirty());
        contentEl.createEl('h2', { text: '🌍 生成世界观', cls: 'nw-gen-modal-heading' });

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

            // 世界名称输入框
            contentEl.createEl('label', { text: '世界名称：', cls: 'novel-writer-label' });
            const worldNameInput = contentEl.createEl('input', {
                type: 'text',
                placeholder: '输入世界名称',
                cls: 'nw-input novel-writer-input',
                value: projectSelect.value
            });

            // 当项目选择器改变时，自动更新世界名称
            projectSelect.onchange = () => {
                worldNameInput.value = projectSelect.value;
            };

            const genreTags = ['玄幻', '仙侠', '都市', '科幻', '悬疑', '历史', '言情', '奇幻', '武侠', '末世'];
            const tagContainer = contentEl.createDiv({ cls: 'novel-writer-tag-container' });
            tagContainer.createEl('p', { text: '快捷标签（点击选择）：' });

            const genreInput = contentEl.createEl('input', {
                type: 'text',
                placeholder: '输入题材（或点击上方标签）',
                cls: 'nw-input novel-writer-input'
            });

            genreTags.forEach(genre => {
                const tag = tagContainer.createEl('button', { text: genre, cls: 'novel-writer-tag-button' });
                tag.onclick = () => {
                    genreInput.value = genre;
                    genreInput.focus();
                };
            });

            const themeInput = contentEl.createEl('input', {
                type: 'text',
                placeholder: '主题（可选）',
                cls: 'nw-input novel-writer-input'
            });

            // 自定义提示词文本框
            contentEl.createEl('label', { text: '自定义提示词（可选）：', cls: 'novel-writer-label' });
            const customPromptInput = contentEl.createEl('textarea', {
                placeholder: '在此输入额外的创作要求，如：\n- 主角性格特点\n- 特殊剧情要求\n- 风格偏好\n- 避免的元素...',
                cls: 'nw-textarea novel-writer-textarea',
                attr: { rows: '5' }
            });

            const generateButton = contentEl.createEl('button', { text: '生成世界观', cls: 'nw-btn nw-btn-primary novel-writer-primary-button' });
            generateButton.onclick = async () => {
                // 防重复提交：AI 生成是付费调用，双击会并发发起两次（审计 C#1）。
                // 输入校验放在忙碌态之外，校验失败不改按钮文案。
                const project = projectSelect.value;
                const worldName = worldNameInput.value.trim() || project;
                const genre = genreInput.value.trim();
                const theme = themeInput.value.trim();
                const customPrompt = customPromptInput.value.trim();

                if (!genre) {
                    new Notice('❌ 请输入或选择题材', 3000);
                    return;
                }

                await withButtonBusy(generateButton, t('planBook.generating'), async () => {
                    await this.generateWorldview(project, worldName, genre, theme, customPrompt);
                });
            };
        };

        void populateProjects();
    }

    private async generateWorldview(project: string, worldName: string, genre: string, theme: string, customPrompt: string): Promise<void> {
        if (!this.plugin.hasAiCredentials) {
            new Notice('❌ 请先配置 API 密钥或本地模型端点', 5000);
            return;
        }

        const genNotice = progressHandle('worldview-generate', '⏳ Phase 1: 正在规划世界观骨架...');

        let completed = false;
        this.timeoutTimer = window.setTimeout(() => {
            if (!completed) {
                new Notice('⏰ 世界观生成时间较长，请耐心等待...', 5000);
            }
        }, 30000);

        try {
            const result = await this.aiEngine.generateWorldview(
                worldName, project, genre, theme, customPrompt,
                (phase: string, current: number, total: number) => {
                    if (phase === 'skeleton') {
                        genNotice.setMessage('⏳ Phase 1: 正在规划世界观骨架...');
                    } else if (phase === 'module') {
                        genNotice.setMessage(`⏳ Phase 2: 正在生成第${current}/${total}模块...`);
                    }
                }
            );
            completed = true;

            if (this.timeoutTimer) window.clearTimeout(this.timeoutTimer);
            genNotice.hide();

            if (result.error) {
                showError(`世界观生成失败: ${result.error}`);
                return;
            }

            await mkdirp(this.app, `${project}/${SUBDIR_WORLD_ARCH}`);

            // 固定文件名，确保 gatherWorldView() 始终能读取
            const worldviewPath = pjWorldview(project);

            // v1.3.3: 生成后验证输出质量
            const validation = validateWorldviewOutput(result.content);
            if (!validation.valid) {
                showWarningNotice(`世界观生成不完整，缺失: ${validation.missingFields.slice(0,5).join(', ')}。可在文件中手动补充。`, { timeout: 8000 });
            }

            // 解析AI生成的项目名称，回退为项目文件夹名
            let generatedProjectName = project;
            const nameMatch = result.content.match(/【项目名称】(.+?)【\/项目名称】/);
            if (nameMatch) {
                generatedProjectName = nameMatch[1].trim()
                    .replace(/[\\/:*?"<>|]/g, '')  // v1.3.3: 清理非法文件名字符
                    .slice(0, 50);                    // v1.3.3: 限制最大长度
                // 从content中移除项目名称标签，保持正文干净
                result.content = result.content.replace(/【项目名称】.+?【\/项目名称】\n?/, '');
            }

            const worldviewContent = `---
tags: [世界观]
世界名称: ${worldName}
项目名称: ${generatedProjectName}
---

# ${worldName}总览

${result.content}`;

            try {
                const existingWorldview = this.app.vault.getAbstractFileByPath(worldviewPath);
                if (existingWorldview instanceof TFile) {
                    await this.app.vault.modify(existingWorldview, worldviewContent);
                } else {
                    await this.app.vault.create(worldviewPath, worldviewContent);
                }
                showSuccess('世界观已生成');
            } catch {
                showError('世界观写入失败');
                return;
            }

            // 自动重命名项目文件夹为AI生成的小说名称
            if (generatedProjectName !== project) {
                const validation = validateProjectName(generatedProjectName, [project]);
                if (!validation.valid) {
                    showWarningNotice(`AI 建议的项目名不可用：${validation.error}。保留原项目名「${project}」`, { timeout: 6000 });
                } else {
                    const confirmed = await OperationConfirmModal.confirm(this.app, {
                        title: '重命名项目',
                        description: `AI 建议将项目重命名为「${validation.normalized}」，是否重命名？

点击「取消」保留原项目名「${project}」`,
                        confirmText: '确认重命名',
                        cancelText: '取消',
                    });
                    if (!confirmed) {
                        new Notice(`已保留项目名「${project}」，可在文件浏览器中手动重命名`, 5000);
                    } else {
                        try {
                            const result = await new ProjectRenameService(this.app, {
                                settings: {
                                    getProjectLastOpened: () => this.plugin.settings.projectLastOpened,
                                    setProjectLastOpened: (map) => { this.plugin.settings.projectLastOpened = map; },
                                    save: () => this.plugin.saveSettings(),
                                },
                            }).rename(project, validation.normalized);
                            if (result.warnings.length > 0) {
                                showSuccessNotice(`项目已重命名；${result.warnings.join('；')}`, { timeout: 10000 });
                            } else {
                                showSuccess(`项目已重命名为「${validation.normalized}」`);
                            }
                            project = result.newProject;
                        } catch (renameErr) {
                            log.warn('[小说工坊] 项目文件夹重命名失败:', renameErr);
                            showWarningNotice(`自动重命名失败，项目名保留为「${project}」`, { timeout: 5000 });
                        }
                    }
                }
            }

            const worldviewFile = this.app.vault.getAbstractFileByPath(pjWorldview(project));

            if (worldviewFile instanceof TFile) {
                await this.plugin.safeOpenFile(worldviewFile);
            }

            // v1.5.2: 世界观生成后自动填充设定库，避免空白设定库+详细世界观的冲突
            const slPath = pjSettingLib(project);
            const slFile = this.app.vault.getAbstractFileByPath(slPath);
            if (slFile instanceof TFile) {
                try {
                    const slContent = await this.app.vault.read(slFile);
                    const isSlEmpty = !slContent.replace(/<!--[\s\S]*?-->/g, '').replace(/\n/g, '').trim();
                    if (isSlEmpty) {
                        new Notice('⏳ 正在自动填充设定库...', 5000);
                        const slResult = await this.aiEngine.callAI(
                            `你是一位资深网络小说设定师。请根据世界观总览填充设定库，输出完整 Markdown，跳过所有HTML注释占位符，直接填充实际内容。`,
                            `=== 世界观总览 ===\n${worldviewContent.slice(0, 5000)}\n\n=== 设定库模板 ===\n${slContent}`,
                            this.plugin.settings.flashModel, 0.5, this.plugin.settings.maxOutput
                        );
                        if (slResult?.content) {
                            await this.app.vault.modify(slFile, slResult.content);
                            showSuccessNotice('设定库已自动填充');
                        }
                    }
                } catch (e) { log.warn('[小说工坊] 自动填充设定库失败:', e); }
            }

            this.dirtyGuard.markClean();
            this.close();
        } catch (error) {
            completed = true;
            if (this.timeoutTimer) window.clearTimeout(this.timeoutTimer);
            genNotice.hide();
            showError(`世界观生成异常: ${(error as { message?: string }).message || '未知错误'}`);
        }
    }

    /**
     * onClose 方法。
     */
    onClose(): void {
        const { contentEl } = this;
        contentEl.empty();
        if (this.timeoutTimer) window.clearTimeout(this.timeoutTimer);
    }
}
