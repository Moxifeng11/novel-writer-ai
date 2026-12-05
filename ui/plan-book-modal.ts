import { App, Modal, Notice, TFile } from 'obsidian';
import { ModalDirtyGuard } from '@/ui/components/modal-dirty-guard';
import { withButtonBusy } from '@/ui/button-busy';
import { t } from '@/i18n';
import NovelWriterPlugin from '@/main';
import { AIEngine, WorldElements } from '@/engine/ai-engine';
import { ContextManager } from '@/engine/context-manager';
import { writeVolumeOutlines, progressHandle } from '@/utils/helpers';
import { pjWorldview, pjForeshadowDB, pjTimelineBoard, SUBDIR_CHARS, SUBDIR_LOCS, SUBDIR_FACTIONS, SUBDIR_ITEMS, SUBDIR_WORLDVIEW_FILE, readProjectMeta } from '@/shared/paths';
import { parseStorySettingsFromProjectMeta, buildLongStoryPromptBlock } from '@/shared/story-structure';
import { resolveProjectMode } from '@/shared/project-mode';
import { ChapterOutlineTreeModal } from './chapter-outline-tree-modal';
import { createLogger } from '@/shared/logger';
import { OperationConfirmModal } from './components/progress';
import { scanExistingVolumes, detectVolumeConflict } from '@/shared/volume-conflict-detector';
import { isImeComposing } from '@/shared/keyboard';
import { parseFrontmatter } from '@/shared/frontmatter';
import { parseForeshadowLibrary, parseTimelineBoard } from '@/engine/ledger/ledger-parse';
import { TEMPLATE_SCAFFOLD_FILES } from '@/shared/template-scaffold-assets.generated';
import {
    formatTimelineEventsForPrompt,
    formatUnrevealedForeshadowsForPrompt,
} from '@/engine/ledger/ledger-prompt-context';
import { summarizeOutlineIssues, type OutlineIssueKind } from '@/shared/outline-annotations';


const log = createLogger('PlanBookModal');
import { showErrorNotice, showSuccessNotice, showWarningNotice } from '@/ui/components/notice-helpers';

/** 单个实体 frontmatter 摘要注入大纲上下文时的长度上限，防止超长字段拖垮 prompt（不裁剪实体数量） */
const MAX_ENTITY_SUMMARY_LENGTH = 400;

/**
 * 判断一个上下文文件是否「真的填写过」。
 *
 * 新建项目会带出模板：`- **字段**：` 后面要么为空，要么是说明文字（如「（单层/多层，由题材决定）」）。
 * 只按 `isTemplateSkeleton` 判定会被这些说明文字骗过，所以改看实质修改：
 * 与内置模板的对应行逐行比对，只要有一行的值既非空、也不等于模板说明文字，就算填写过。
 *
 * @param content - 文件全文（含 frontmatter）
 * @param template - 可选的模板全文；缺省时仅按「非空且非括号说明」判定
 * @returns true = 已有真实内容
 *
 * @example
 * hasFilledFields('- **层级数量**：（单层/多层，由题材决定）'); // => false
 * hasFilledFields('- **层级数量**：三层：凡界、灵界、九幽');     // => true
 */
export function hasFilledFields(content: string, template?: string): boolean {
    const stripFm = (text: string): string => String(text || '').replace(/^---[\s\S]*?\n---\n?/, '');
    const toFields = (text: string): Map<string, string> => {
        const map = new Map<string, string>();
        for (const raw of stripFm(text).split('\n')) {
            const m = raw.match(/^\s*[-*]?\s*\*\*([^*]+)\*\*\s*[：:]\s*(.*)$/);
            if (m) map.set(m[1].trim(), m[2].trim());
        }
        return map;
    };

    const body = stripFm(content).trim();
    if (!body) return false;
    const blank = /^(?:待定|待补充|待完善|TBD|N\/A|无|-|—|…+)?$/i;

    const fields = toFields(content);
    const templateFields = template ? toFields(template) : new Map<string, string>();
    for (const [key, value] of fields) {
        if (blank.test(value)) continue;
        // 与模板说明文字完全相同 → 仍是模板
        if (templateFields.get(key) === value) continue;
        // 无模板可比时，至少排除「整段括号说明」
        if (!template && /^[（(][\s\S]*[）)]$/.test(value)) continue;
        return true;
    }
    return false;
}

/** 大纲质量问题类别的界面文案（静态 t() 键，便于 i18n 门禁逐条校验） */
function outlineIssueLabel(kind: OutlineIssueKind): string {
    if (kind === 'blueprint-degraded') return t('planBook.outlineIssue.blueprintDegraded');
    if (kind === 'volume-degraded') return t('planBook.outlineIssue.volumeDegraded');
    if (kind === 'cross-volume-warning') return t('planBook.outlineIssue.crossVolumeWarning');
    if (kind === 'cross-volume-critical') return t('planBook.outlineIssue.crossVolumeCritical');
    return t('planBook.outlineIssue.chapterNumberGaps');
}

/**
 * 计划书籍弹窗。
 */
export class PlanBookModal extends Modal {
    /** 未保存修改守卫（审计 A-5 / C#3）：自定义提示词与三参数此前 Esc 直接丢 */
    private dirtyGuard = new ModalDirtyGuard();
    private plugin: NovelWriterPlugin;
    private aiEngine: AIEngine;
    private contextManager: ContextManager;
    /**
     * 调用方指定的项目（工作台向导传入当前项目）。
     * 不传时才回落到「检测到的第一个项目」——否则从项目 B 的向导打开本弹窗，
     * 默认可能选中项目 A，生成后会写进 A 的分卷大纲。
     */
    private preferredProject?: string;
    /** 全书规划的在途请求中止器：关闭/取消时真正中止 AI 调用（缺陷 89） */
    private _planAbort: AbortController | null = null;

    constructor(app: App, plugin: NovelWriterPlugin, preferredProject?: string) {
        super(app);
        this.plugin = plugin;
        this.aiEngine = plugin.aiEngine;
        this.contextManager = plugin.ctxManager;
        this.preferredProject = preferredProject;
    }

    /**
     * onOpen 方法。
     */
    onOpen(): void {
    this.modalEl.addClass('nw-scope');
        // 迁入 styles.css 的样式统一挂在这个根类下，避免 .novel-writer-input/-textarea
        // 等通用类影响其他界面（v4.80.0 批量 A）
        this.modalEl.addClass('novel-writer-plan-book-modal');
        const { contentEl } = this;

        // ═══ v3.4.8: 两层CSS规则 — 见 docs/CSS变量注入与两层规则_全插件避坑指南.md ═══
        const wrapper = contentEl.parentElement as HTMLElement;
        if (wrapper) {
            wrapper.addClass('nw-modal');
        }

        contentEl.empty();
        contentEl.createEl('h2', { text: t('planBook.title') });


        const projectSelect = contentEl.createEl('select', { cls: 'nw-select novel-writer-select' });
        
        const populateProjects = async () => {
            let projects = await this.contextManager.detectProjects();
            if (projects.length === 0) {
                projects = this.fallbackDetectProjects();
            }
            const hadProjects = projects.length > 0;
            // 全书规划只会写 03-大纲与章节/分卷大纲，必须只列长篇项目：
            // 旧实现按字符串排序取第一个，剧本/短篇可能排在长篇前，直接把分卷大纲写进别的模式。
            const longProjects: string[] = [];
            for (const project of projects) {
                if (await resolveProjectMode(this.app, project) === 'long') longProjects.push(project);
            }
            projects = longProjects;
            if (projects.length === 0) {
                const errorEl = contentEl.createEl('p', { text: t(hadProjects ? 'planBook.longOnly' : 'planBook.noProject') });
                const retryBtn = contentEl.createEl('button', { text: t('planBook.retry'), cls: 'nw-btn', attr: { title: t('planBook.retryTip') } });
                retryBtn.onclick = () => {
                    errorEl.remove();
                    retryBtn.remove();
                    void populateProjects();
                };
                return;
            }

            projects.forEach(project => {
                projectSelect.createEl('option', { value: project, text: project });
            });
            // 优先选中调用方指定的项目；不在列表里时保留第一个（并提示，避免静默写错项目）
            if (this.preferredProject && projects.includes(this.preferredProject)) {
                projectSelect.value = this.preferredProject;
            } else if (this.preferredProject) {
                new Notice(t('planBook.preferredProjectMissing', { name: this.preferredProject }), 6000);
            }

            // 基本参数区域
            const paramsSection = contentEl.createDiv({ cls: 'novel-writer-plan-section' });
            paramsSection.createEl('h4', { text: t('planBook.basicParams'), cls: 'novel-writer-section-title' });

            const totalCharsRow = paramsSection.createDiv({ cls: 'novel-writer-input-row' });
            totalCharsRow.createEl('label', { text: t('planBook.totalCharsLabel'), cls: 'novel-writer-input-label' });
            // P-16：回填上次用的参数，避免每次重填
            const lastParams = this.plugin.settings?.planBookLastParams;
            const totalCharsInput = totalCharsRow.createEl('input', {
                type: 'text',
                placeholder: t('planBook.totalCharsPlaceholder'),
                cls: 'nw-input novel-writer-input',
                value: lastParams?.totalChars || t('planBook.totalCharsDefault')
            });
            totalCharsInput.addEventListener('input', () => this.dirtyGuard.markDirty());

            const volCountRow = paramsSection.createDiv({ cls: 'novel-writer-input-row' });
            volCountRow.createEl('label', { text: t('planBook.volCountLabel'), cls: 'novel-writer-input-label' });
            const volCountInput = volCountRow.createEl('input', {
                type: 'text',
                placeholder: t('planBook.volCountPlaceholder'),
                cls: 'nw-input novel-writer-input',
                value: lastParams?.volCount || '3'
            });
            volCountInput.addEventListener('input', () => this.dirtyGuard.markDirty());

            const chapWordsRow = paramsSection.createDiv({ cls: 'novel-writer-input-row' });
            chapWordsRow.createEl('label', { text: t('planBook.chapWordsLabel'), cls: 'novel-writer-input-label' });
            const chapWordsInput = chapWordsRow.createEl('input', {
                type: 'text',
                placeholder: t('planBook.chapWordsPlaceholder'),
                cls: 'nw-input novel-writer-input',
                value: lastParams?.chapWords || '2500'
            });
            chapWordsInput.addEventListener('input', () => this.dirtyGuard.markDirty());

            // 上下文预览区域
            const contextSection = contentEl.createDiv({ cls: 'novel-writer-plan-section' });
            contextSection.createEl('h4', { text: t('planBook.contextSection'), cls: 'novel-writer-section-title' });
            const contextPreview = contextSection.createDiv({ cls: 'novel-writer-context-preview' });
            contextPreview.createEl('p', { text: t('planBook.loadingContext'), cls: 'novel-writer-muted' });

            // 自定义提示词区域
            const promptSection = contentEl.createDiv({ cls: 'novel-writer-plan-section' });
            promptSection.createEl('h4', { text: t('planBook.customPromptSection'), cls: 'novel-writer-section-title' });
            const customPromptInput = promptSection.createEl('textarea', {
                cls: 'nw-textarea novel-writer-textarea',
                attr: { rows: '5', placeholder: t('planBook.customPromptPlaceholder') }
            });
            customPromptInput.addEventListener('input', () => this.dirtyGuard.markDirty());

            // 预设提示词（点击即插入）
            const presetSection = promptSection.createDiv({ cls: 'novel-writer-preset-section' });
            presetSection.createSpan({ text: t('planBook.presetSection'), cls: 'novel-writer-muted', attr: { style: 'font-size:12px; margin-right:8px;' } });

            const presets = [
                { label: t('planBook.presetStructure'), prompt: '每卷必须有明确的三幕结构：铺垫（30%）→ 冲突升级（50%）→ 高潮与收尾（20%）。每卷结尾设置钩子，驱动读者翻页。' },
                { label: t('planBook.presetRhythm'), prompt: '章节节奏遵循张弛交替：动作章→喘息章→悬念章循环。每3章一个小高潮，每卷末一个反转。避免连续3章以上同一情绪基调。' },
                { label: t('planBook.presetCharacterArc'), prompt: '主角每卷至少完成一个阶段性成长。配角不能沦为工具人，每个配角必须有独立动机和至少1个高光时刻。反派智商在线，行动有逻辑。' },
                { label: t('planBook.presetConflict'), prompt: '每卷冲突层层递进：个人冲突→团队冲突→势力冲突→世界观冲突。不要一卷内把所有冲突全部引爆，保留层层揭秘的空间。' },
                { label: t('planBook.presetForeshadow'), prompt: '每卷埋设3-5个伏笔，其中至少2个在本卷内回收。重要伏笔跨卷布局。伏笔必须与主线和人物弧线产生因果关联，不能是无意义的谜语。' },
                { label: t('planBook.presetCoolPoints'), prompt: '每章至少1个爽点（打脸/突破/获得/反转）。重要爽点间隔不超过2章。爽点类型交替：实力突破→打脸反派→获得宝物→身份揭晓→收服同伴。' },
                { label: t('planBook.presetHook'), prompt: '每章结尾必须设置钩子：悬念式（他推开门，看到的是...）、反转式（脑海中响起的声音，竟是自己的）、危机式（一道剑光已到眼前）。禁止平淡收尾。' },
                { label: t('planBook.presetInfo'), prompt: '世界观信息采用"冰山式"逐步释放。每章新设定不超过2个。揭露大设定前必须铺垫至少3章。禁止信息倾泻式的大段设定解说。' },
            ];

            const presetContainer = promptSection.createDiv({ attr: { style: 'display:flex; flex-wrap:wrap; gap:6px; margin-top:8px;' } });
            for (const p of presets) {
                const chip = presetContainer.createEl('button', {
                    text: p.label,
                    cls: 'nw-plan-chip',
                    attr: { title: p.prompt },
                });
                chip.addEventListener('click', () => {
                    const current = customPromptInput.value.trim();
                    const sep = current ? '\n' : '';
                    customPromptInput.value = current + sep + p.prompt;
                    customPromptInput.focus();
                });

            }

            // 异步加载上下文预览
            const selectedProject = projectSelect.value;
            void this.loadContextPreview(selectedProject, contextPreview);

            projectSelect.onchange = () => {
                void this.loadContextPreview(projectSelect.value, contextPreview);
            };

            const planButton = contentEl.createEl('button', { text: t('planBook.generateBtn'), cls: 'nw-btn nw-btn-primary novel-writer-primary-button', attr: { title: '生成全书规划（分卷大纲 + 章节分配）' } });
            this.dirtyGuard.attach(this, this.app);
            planButton.onclick = () => withButtonBusy(planButton, t("planBook.generating"), async () => {
                const project = projectSelect.value;
                const totalChars = totalCharsInput.value;
                const volCount = parseInt(volCountInput.value) || 3;
                const chapWords = parseInt(chapWordsInput.value) || 2500;
                const customPrompt = customPromptInput.value.trim();

                // 回填的数据必须真的写回：此前只读 planBookLastParams 从不赋值，
                // 「记住上次参数」永远是默认值。
                this.plugin.settings.planBookLastParams = {
                    totalChars: totalCharsInput.value,
                    volCount: volCountInput.value,
                    chapWords: chapWordsInput.value,
                };
                try {
                    await this.plugin.saveSettings();
                } catch (e) { // silent-ok: 记住参数是便利功能，保存失败不应阻断生成
                    log.warn('[NovelWriter] failed to remember plan-book params:', e);
                }

                await this.generatePlan(project, totalChars, volCount, chapWords, customPrompt);
            });
        };

        void populateProjects();
    }

    private async generatePlan(project: string, totalChars: string, volumes: number, wordsPerChapter: number, customPrompt?: string): Promise<void> {
        if (!this.plugin.hasAiCredentials) {
            new Notice(t('planBook.noApiKey'), 5000);
            return;
        }
        // 写盘前再校验一次模式：下拉值可能被脚本/旧状态改成长篇以外项目。
        if (await resolveProjectMode(this.app, project) !== 'long') {
            showErrorNotice(t('planBook.longOnly'), { timeout: 6000 });
            return;
        }

        let worldView = '';
        try {
            const wf = this.app.vault.getAbstractFileByPath(pjWorldview(project));
            if (wf instanceof TFile) worldView = await this.app.vault.read(wf);
        } catch (e) { log.warn('[小说工坊] 操作失败:', e); }

        let genreInfo: { genre: string; theme: string } | null = null;

        if (!worldView) {
            const confirmGenerate = await OperationConfirmModal.confirm(this.app, {
                title: t('planBook.genWorldviewTitle'),
                description: t('planBook.genWorldviewDesc'),
                confirmText: t('planBook.genWorldviewConfirm'),
                cancelText: t('planBook.cancel'),
            });
            if (confirmGenerate) {
                genreInfo = await this.promptForGenre();
                if (!genreInfo) return;

                const genNotice = progressHandle('plan-book-worldview', t('planBook.generatingWorldview'));
                // generateWorldview 需要5个参数：世界名称、项目名称、题材、主题、自定义提示词
                const worldviewResult = await this.aiEngine.generateWorldview(project, project, genreInfo?.genre || '', genreInfo?.theme || '', customPrompt || '');
                genNotice.hide();

                if (worldviewResult.error) {
                    showErrorNotice(worldviewResult.error, { title: t('planBook.worldviewFailed'), timeout: 8000 });
                    return;
                }

                const worldviewPath = pjWorldview(project);
                const worldviewContent = `---
tags: [世界观]
---

# 世界观总览

${worldviewResult.content}`;

                try {
                    const existingWorldview = this.app.vault.getAbstractFileByPath(worldviewPath);
                    if (existingWorldview instanceof TFile) {
                        await this.app.vault.modify(existingWorldview, worldviewContent);
                    } else {
                        await this.app.vault.create(worldviewPath, worldviewContent);
                    }
                    worldView = worldviewResult.content;
                    showSuccessNotice(t('planBook.worldviewDone'), { timeout: 3000 });
                } catch {
                    showErrorNotice(t('planBook.worldviewWriteFailed'), { timeout: 5000 });
                    return;
                }
            } else {
                return;
            }
        }

        // 卷冲突检测：已有正文章节与新规划卷数不一致时给出明确提示
        try {
            const existingBodyFiles = this.app.vault.getMarkdownFiles()
                .map(f => f.path)
                .filter(p => p.startsWith(`${project}/03-大纲与章节/正文/`));
            const existingVolumes = scanExistingVolumes(project, existingBodyFiles);
            // 此阶段尚无新规划的每卷章节数，先只比较卷数量，避免误报章节不匹配
            const conflict = detectVolumeConflict(existingVolumes, volumes, existingVolumes.chaptersPerVolume);
            if (conflict.conflictType !== 'none') {
                showWarningNotice(t('planBook.volumeConflict', { msg: conflict.message }), { timeout: 8000 });
            }
        } catch (e) {
            log.warn('[PlanBookModal] 卷冲突检测失败，跳过:', e);
        }

        const genNotice = progressHandle('plan-book-outline', t('planBook.phase1Planning'));
        // 每次生成用新的中止器：上一次取消后不应影响这一次
        this._planAbort = new AbortController();
        // 长任务必须让用户能中止并看到已等待时长：旧实现只有一个静态「生成中」，
        // 卡住时用户既不知道等了多久，也关不掉（缺陷 89）。
        const planStartedAt = Date.now();
        let lastPhaseMessage = t('planBook.phase1Planning');
        const elapsedTimer = window.setInterval(() => {
            const seconds = Math.floor((Date.now() - planStartedAt) / 1000);
            genNotice.setMessage(t('planBook.generatingElapsed', { seconds, phase: lastPhaseMessage }));
        }, 10_000);

        // 收集项目已有元素传入AI，让大纲规划基于已有世界观
        const existingWorldElements: WorldElements = {
            characters: await this.readContextFile(project, SUBDIR_CHARS),
            locations: await this.readContextFile(project, SUBDIR_LOCS),
            factions: await this.readContextFile(project, SUBDIR_FACTIONS),
            items: await this.readContextFile(project, SUBDIR_ITEMS),
            // 伏笔库/时间线看板的数据在正文表格里（frontmatter 只有 tags），
            // 必须走台账解析器，否则大纲永远被告知「已有伏笔：无 / 已有时间线事件：无」。
            foreshadows: await this.readForeshadowsSummary(project),
            timelineEvents: await this.readTimelineSummary(project),
        };

        // 故事结构 + 一句话故事：此前只进章节 prompt，不参与分卷/章节规划。
        // 读 .project 的点文件需要 adapter，失败按「未设置」处理并继续规划。
        let storyContext = '';
        try {
            const meta = await readProjectMeta(this.app, project);
            const storySettings = meta ? parseStorySettingsFromProjectMeta(meta) : null;
            if (storySettings) storyContext = buildLongStoryPromptBlock(storySettings);
        } catch (e) {
            log.warn('[PlanBookModal] failed to read story settings; planning without story constraints:', e);
        }

        try {
            const result = await this.aiEngine.generateOutline(worldView, {
                totalWords: String(this.parseTotalWords(totalChars)),
                volumes: volumes,
                wordsPerChapter: wordsPerChapter,
                theme: genreInfo?.theme || '',
                genre: genreInfo?.genre || '',
                storyContext,
            }, existingWorldElements, customPrompt, (phase: string, current: number, total: number) => {
                if (phase === 'skeleton' || phase === 'blueprint') {
                    lastPhaseMessage = t('planBook.phase1Planning');
                } else if (phase === 'volume') {
                    lastPhaseMessage = t('planBook.phase2Volume', { current, total });
                } else if (phase === 'validation') {
                    lastPhaseMessage = t('planBook.phase3Verify');
                } else if (phase === 'repair') {
                    lastPhaseMessage = t('planBook.phase4Fix', { current, total });
                }
                genNotice.setMessage(lastPhaseMessage);
            }, project, this._planAbort.signal);

            window.clearInterval(elapsedTimer);
            genNotice.hide();
            this._planAbort = null;

            if (result.error) {
                showErrorNotice(result.error, { title: t('planBook.planFailed'), timeout: 12000 });
                return;
            }

            // v4.0：按卷拆分写入 分卷大纲/第N卷_分卷大纲.md（全书总览归入第1卷头部）
            const volCount = await writeVolumeOutlines(this.app, project, result.content || '');

            // 生成端共追加 5 类质量注释（蓝图降级/分卷降级/跨卷警告/跨卷关键问题/
            // 全局章号缺口）；旧实现只识别其中 2 类，其余会被当成「全书规划已生成」（AR38）。
            const content = result.content || '';
            const issues = summarizeOutlineIssues(content);
            if (issues.hasIssues) {
                const labels = issues.kinds.map(outlineIssueLabel).join('、');
                showWarningNotice(t('planBook.planDoneWithIssues', {
                    count: volCount,
                    issueCount: String(issues.kinds.length),
                    issues: labels,
                }), { timeout: 12000 });
            } else {
                showSuccessNotice(t('planBook.planDone', { count: volCount }), { timeout: 3000 });
            }

            // v4.2: 统一使用 ChapterOutlineTreeModal 展示完整的章节冲突预览
            // 替换旧版 renderOutlineTree（只能解析 #### 第X章 格式，不兼容 v4.0 表格格式）
            // 生成已落盘 = 本次编辑已产出结果，先解除脏标记，避免成功后被问「丢弃修改」
            this.dirtyGuard.markClean();
            this.close();
            new ChapterOutlineTreeModal(this.app, this.plugin, project).open();
        } catch (error) {
            window.clearInterval(elapsedTimer);
            this._planAbort = null;
            genNotice.hide();
            const errorMsg = (error as { message?: string }).message || t('planBook.genFailedGeneric');
            showErrorNotice(errorMsg, { title: t('planBook.planFailed'), timeout: 12000 });
            log.error('[小说工坊] 大纲生成异常:', error);
        }
    }

    private async loadContextPreview(project: string, container: HTMLElement): Promise<void> {
        container.empty();

        const files: { name: string; path: string; status: string }[] = [
            { name: t('planBook.fileWorldview'), path: `${project}/${SUBDIR_WORLDVIEW_FILE}`, status: t('planBook.statusMissing') },
            { name: t('planBook.fileCharacters'), path: `${project}/${SUBDIR_CHARS}`, status: t('planBook.statusMissing') },
            { name: t('planBook.fileFactions'), path: `${project}/${SUBDIR_FACTIONS}`, status: t('planBook.statusMissing') },
            { name: t('planBook.fileLocations'), path: `${project}/${SUBDIR_LOCS}`, status: t('planBook.statusMissing') },
            { name: t('planBook.fileItems'), path: `${project}/${SUBDIR_ITEMS}`, status: t('planBook.statusMissing') },
        ];

        for (const file of files) {
            const abstractFile = this.app.vault.getAbstractFileByPath(file.path);
            if (abstractFile) {
                if (abstractFile instanceof TFile) {
                    // 文件存在 ≠ 已填写：新建项目自带的是空模板（只有字段名与冒号）。
                    // 旧实现一律显示「✅ 已找到」，用户按提示生成全书规划，AI 实际拿到空世界观，
                    // 最终只报「请检查 API 配置」，把用户引向错误方向（缺陷 85）。
                    // 判据不能只看 isTemplateSkeleton：模板里的说明文字会被当成实质内容。
                    let content = '';
                    try {
                        content = await this.app.vault.read(abstractFile);
                    } catch (e) { // silent-ok: 读取失败按未填写处理，下方提示用户先补充
                        log.warn('[PlanBookModal] 读取上下文文件失败:', file.path, e);
                    }
                    // 与内置模板对照：用户没动过的文件，字段值与模板完全一致
                    const templateKey = file.path.startsWith(`${project}/`)
                        ? file.path.slice(project.length + 1)
                        : '';
                    const template = templateKey ? (TEMPLATE_SCAFFOLD_FILES[templateKey] ?? '') : '';
                    file.status = hasFilledFields(content, template)
                        ? t('planBook.statusFound')
                        : t('planBook.statusBlank');
                } else {
                    // 是文件夹
                    const filesInFolder = this.app.vault.getFiles().filter(f => f.path.startsWith(file.path));
                    file.status = t('planBook.statusFoundCount', { count: filesInFolder.length });
                }
            }
        }

        const list = container.createEl('ul', { cls: 'novel-writer-context-list' });
        for (const file of files) {
            const li = list.createEl('li');
            li.createSpan({ text: file.name, cls: 'novel-writer-context-name' });
            li.createSpan({ text: ' — ', cls: 'novel-writer-context-sep' });
            const statusSpan = li.createSpan({ text: file.status, cls: 'novel-writer-context-status' });
            if (file.status.includes('✅')) {
                statusSpan.addClass('novel-writer-status-ok');
            } else {
                statusSpan.addClass('novel-writer-status-missing');
            }
        }

        // 提示信息
        const tip = container.createEl('p', { cls: 'novel-writer-context-tip' });
        tip.createEl('strong', { text: t('planBook.tipLabel') });
        tip.createSpan({ text: t('planBook.tipBody') });
    }

    private async promptForGenre(): Promise<{ genre: string; theme: string } | null> {
        return new Promise((resolve) => {
            let settled = false;
            const finish = (value: { genre: string; theme: string } | null): void => {
                if (settled) return;
                settled = true;
                resolve(value);
            };
            const modal = new (class extends Modal {
                constructor(app: App) {
                    super(app);
                }

                /**
                 * onOpen 方法。
                 */
                onOpen(): void {
    this.modalEl.addClass('nw-scope');
                    this.modalEl.addClass('novel-writer-plan-book-modal');
                    const { contentEl } = this;
                    contentEl.empty();
                    contentEl.createEl('h3', { text: t('planBook.genreThemeTitle') });

                    contentEl.createEl('p', { text: t('planBook.genreLabel'), cls: 'novel-writer-muted' });
                    const genres = ['玄幻', '仙侠', '都市', '科幻', '悬疑', '历史', '言情', '奇幻', '武侠', '末世'];
                    const customInput = contentEl.createEl('input', {
                        type: 'text',
                        placeholder: t('planBook.genrePlaceholder'),
                        cls: 'nw-input novel-writer-input'
                    });

                    const tagContainer = contentEl.createDiv();
                    genres.forEach(genre => {
                        const tag = tagContainer.createEl('button', { text: genre, cls: 'novel-writer-tag' });
                        tag.onclick = () => {
                            customInput.value = genre;
                        };
                    });

                    contentEl.createEl('p', { text: t('planBook.themeLabel'), cls: 'novel-writer-muted' });
                    const themeInput = contentEl.createEl('input', {
                        type: 'text',
                        placeholder: t('planBook.themePlaceholder'),
                        cls: 'nw-input novel-writer-input'
                    });

                    const confirmBtn = contentEl.createEl('button', { text: t('planBook.confirmBtn'), cls: 'nw-btn nw-btn-primary novel-writer-primary-button' });
                    confirmBtn.onclick = () => {
                        const genreValue = customInput.value.trim();
                        const themeValue = themeInput.value.trim();
                        finish(genreValue ? { genre: genreValue, theme: themeValue } : null);
                        this.close();
                    };

                    const handleEnter = (e: KeyboardEvent) => {
                        // IME 组字中回车是确认候选，不能提前关闭弹窗只提交半截题材
                        if (isImeComposing(e)) return;
                        if (e.key === 'Enter') {
                            const genreValue = customInput.value.trim();
                            const themeValue = themeInput.value.trim();
                            finish(genreValue ? { genre: genreValue, theme: themeValue } : null);
                            this.close();
                        }
                    };
                    customInput.addEventListener('keydown', handleEnter);
                    themeInput.addEventListener('keydown', handleEnter);
                }

                /**
                 * onClose 方法。
                 */
                onClose(): void {
                    // Esc/点遮罩关闭也必须 resolve：否则 withButtonBusy 的 finally
                    // 永不执行，「生成全书规划」按钮会永久停在“生成中”。
                    finish(null);
                    const { contentEl } = this;
                    contentEl.empty();
                }
            })(this.app);

            modal.open();
        });
    }

    /**
     * 读取指定目录下所有 .md 文件的 frontmatter 摘要，拼接为上下文文本
     * 排除文件名含"模板"的文件
     */
    private async readContextFile(project: string, subPath: string): Promise<string> {
        const folderPath = `${project}/${subPath}`;
        const isCharacter = subPath.includes('人物');
        const truncate = (s: string): string => s.length > MAX_ENTITY_SUMMARY_LENGTH ? s.slice(0, MAX_ENTITY_SUMMARY_LENGTH) + '…' : s;

        interface CharacterEntry { prefix: string; fields: string[]; }
        const characters: CharacterEntry[] = [];
        const otherLines: string[] = [];

        for (const file of this.app.vault.getFiles()) {
            if (file.path.startsWith(folderPath) &&
                file.name.endsWith('.md') &&
                !file.name.includes('模板')) {
                try {
                    const content = await this.app.vault.read(file);
                    // frontmatter 解析走 shared 真源：兼容 BOM/CRLF（Windows 保存的卡）。
                    // 旧实现用 LF-only 正则，CRLF 人物卡/势力卡会被整张跳过。
                    const fm = parseFrontmatter(content);
                    const fields: string[] = [];
                    let identity = '';
                    for (const [key, rawValue] of Object.entries(fm)) {
                        const value = rawValue.trim();
                        if (!value) continue;
                        if (key === '身份') {
                            identity = value;
                        }
                        if (key !== 'tags') {
                            fields.push(`${key}：${value}`);
                        }
                    }
                    if (fields.length > 0) {
                        if (isCharacter) {
                            let prefix = '【配角】';
                            if (identity.includes('主角')) {
                                prefix = '【主角】';
                            } else if (/反|敌|魔|黑/.test(identity)) {
                                prefix = '【反派】';
                            }
                            characters.push({ prefix, fields });
                        } else {
                            otherLines.push(`- ${truncate(fields.join(' | '))}`);
                        }
                    }
                } catch (e) {
                    log.warn('Failed to read context file:', file.path, e);
                }
            }
        }

        if (isCharacter) {
            // 排序：【主角】最前，【反派】中间，【配角】最后
            const order: Record<string, number> = { '【主角】': 0, '【反派】': 1, '【配角】': 2 };
            characters.sort((a, b) => order[a.prefix] - order[b.prefix]);
            for (const c of characters) {
                otherLines.push(`${c.prefix} - ${truncate(c.fields.join(' | '))}`);
            }
        }

        return otherLines.join('\n');
    }

    /**
     * 读取伏笔库正文表格，产出大纲提示词里的「已有伏笔」摘要（只含未揭示条目）。
     * 读取/解析失败返回空串：不应阻断开书规划。
     *
     * @param project - 项目相对路径
     * @returns 未揭示伏笔摘要；文件不存在或解析失败时为空串
     */
    private async readForeshadowsSummary(project: string): Promise<string> {
        const path = pjForeshadowDB(project);
        try {
            const file = this.app.vault.getAbstractFileByPath(path);
            if (!(file instanceof TFile)) return '';
            const content = await this.app.vault.read(file);
            return formatUnrevealedForeshadowsForPrompt(parseForeshadowLibrary(content, path).records);
        } catch (e) {
            log.warn('Failed to read foreshadow ledger; planning without existing foreshadows:', e);
            return '';
        }
    }

    /**
     * 读取时间线看板正文表格，产出大纲提示词里的「已有时间线事件」摘要。
     * 读取/解析失败返回空串：不应阻断开书规划。
     *
     * @param project - 项目相对路径
     * @returns 时间线事件摘要；文件不存在或解析失败时为空串
     */
    private async readTimelineSummary(project: string): Promise<string> {
        const path = pjTimelineBoard(project);
        try {
            const file = this.app.vault.getAbstractFileByPath(path);
            if (!(file instanceof TFile)) return '';
            const content = await this.app.vault.read(file);
            return formatTimelineEventsForPrompt(parseTimelineBoard(content, path).records);
        } catch (e) {
            log.warn('Failed to read timeline board; planning without existing events:', e);
            return '';
        }
    }

    private parseTotalWords(raw: string): number {
        const cleaned = raw.replace(/[,，\s]/g, '');
        if (cleaned.includes('万')) {
            const n = parseFloat(cleaned);
            return isNaN(n) ? 1000000 : Math.round(n * 10000);
        }
        if (cleaned.includes('亿')) {
            const n = parseFloat(cleaned);
            return isNaN(n) ? 10000000 : Math.round(n * 100000000);
        }
        const n = parseInt(cleaned);
        return isNaN(n) || n === 0 ? 1000000 : n;
    }


    private fallbackDetectProjects(): string[] {
        const projectDirs = new Set<string>();
        for (const file of this.app.vault.getFiles()) {
            const parts = file.path.split('/');
            if (parts.length < 2) continue;
            const rootDir = parts[0];
            if (rootDir.startsWith('.') || rootDir === '元文件') continue;
            if (parts.length === 2 && parts[1] === '.project') {
                projectDirs.add(rootDir);
            }
            if (parts[1] === '01-世界架构') {
                projectDirs.add(rootDir);
            }
        }
        return Array.from(projectDirs).sort();
    }

    /**
     * onClose 方法。
     */
    onClose(): void {
        // 关闭弹窗必须中止在途生成：旧实现不传 signal，用户关掉界面后请求继续跑、
        // 继续计费，表现为「卡了十几分钟」（缺陷 89）。
        this._planAbort?.abort();
        this._planAbort = null;
        const { contentEl } = this;
        contentEl.empty();
    }
}
