/**
 * command-ui-executor.ts — 命令的 UI 执行层
 *
 * 从 core/command-registry.ts 拆分而来：core 不再 import 任何 ui 模块，
 * 只按命令 id 委托本执行器。Modal 构造、视图打开、旧命令提示与编辑器选区
 * 读取都集中在这里。core 侧仅保留命令定义表、注册与无 UI 依赖的逻辑
 * （示例项目导入、信息债刷新、元素提取、版本保存等）。
 */

import { App, Editor, MarkdownView, Notice } from 'obsidian';
import type NovelWriterPlugin from '@/main';
import { CommandIds } from '@/shared/command-ids';

import { getCreationModeLabel } from '@/shared/creation-mode';
import { actionKind } from '@/shared/action-contract';
import { readOnlyCommandDenyReason } from '@/shared/read-only-guard';
import { COMMAND_MODE_LABELS, commandAllowedModes } from '@/shared/command-mode-rules';
import { resolveProjectMode } from '@/shared/project-mode';
import type { CommandUiPayload, CommandUiPort, VersionFileContext } from '@/shared/command-ui-port';
import { createLogger } from '@/shared/logger';
import { getExecutionLedger } from '@/services/execution-ledger';
import { revealLeafCompat } from '@/shared/workspace-reveal';
import { projectIdFromPath, resolveDistillRecordPath, pjWorldview, distillRecordPathForBody } from '@/shared/paths';
import { parseDistillRecord } from '@/shared/distill-records';
import { applyDistillBackflow } from '@/engine/distill-apply-service';
import { runDistillBatch } from '@/engine/distill-batch-service';
import { scanDistillCandidates, summarizeDistillCandidates } from '@/shared/distill-status';
import { StepResultSaver } from '@/engine/step-result-saver';
import { entityDir } from '@/shared/entity-reader';
import { ObsidianFileSystem, ObsidianFrontmatter } from '@/shared/file-system-port';
import type { ChapterVersionService } from '@/services/chapter-version-service';
import { ChapterVersionModal } from './chapter-version-modal';
import { RenameProjectModal } from './rename-project-modal';
import { CreateProjectModal } from './create-project-modal';
import { listProjectIds } from '@/shared/project-catalog';
import { PreResearchModal } from './pre-research-modal';
import { ModeDocumentModal } from './mode-document-modal';
import { OperationConfirmModal } from './components/progress';
import { showErrorNotice, showSuccessNotice, showWarningNotice } from './components/notice-helpers';
import { openSceneConfirmForChapter } from './services/scene-confirm-entry';
import { t } from '@/i18n';
import { getTtsPlayer } from './tts/tts-player';
import { ConsistencyAuditModal } from './consistency-audit-modal';
import { FactStoreModal } from './fact-store-modal';

import { runGraphValidation } from '@/engine/graph/graph-validation-trigger';
import { PlanBookModal } from './plan-book-modal';
import { ChapterOutlineTreeModal } from './chapter-outline-tree-modal';
import { StorySettingsModal } from './story-settings-modal';
import { openProjectMemoryManager } from './services/memory-manager-host';
import { ReviewChapterModal } from './review-chapter-modal';
import { QualityDashboardModal } from './quality-dashboard-modal';
import { StoryLinkageModal } from './story-linkage-modal';
import { BatchCreateModal } from './batch-create-modal';
import { BatchNovelsModal } from './batch-novels-modal';
import { GenerateWorldviewModal } from './generate-worldview-modal';
import { GenerateCharacterModal } from './generate-character-modal';
import { GenerateFactionModal } from './generate-faction-modal';
import { GenerateLocationModal } from './generate-location-modal';
import { GenerateItemModal } from './generate-item-modal';
import { CrossVolumeStateModal } from './cross-volume-state-modal';
import { StyleDistillerModal } from './style-distiller-modal';
import { ContextInjectorModal } from './context-injector-modal';
import { ExpandTextModal } from './expand-text-modal';
import { OutlineExpandModal } from './outline-expand-modal';
import { ChapterSettlementModal } from './chapter-settlement-modal';
import { IdeationModal } from './ideation-modal';
import { OpeningExploreModal } from './opening-explore-modal';
import { GoldenOpeningModal } from './golden-opening-modal';
import { StepResultViewerModal } from './step-result-viewer-modal';
import { WorldMapModal } from './world-map-modal';
import { PendingBodiesModal } from './pending-bodies-modal';
import { VolumeIntroModal } from './volume-intro-modal';
import { ContinueChaptersModal } from './continue-chapters-modal';
import { DiagnoseWriterModal } from './diagnose-writer-modal';
import { TomatoRankModal } from './tomato-rank-modal';
import { RebuildChaptersModal } from './rebuild-chapters-modal';
import { BackupYuanModal } from './backup-yuan-modal';
import { ProtectYuanModal } from './protect-yuan-modal';
import { NovelTagsModal } from './novel-tags-modal';
import { AiBuilderModal } from './ai-builder-modal';
import { AddFanficSettingModal } from './add-fanfic-setting-modal';
import { UnifiedEntityManagerModal } from './unified-entity-manager-modal';
import { UnifiedEntityGenerateModal } from './unified-entity-generate-modal';
import { ExportManuscriptModal } from './export-manuscript-modal';
import { ManuscriptPrecheckModal } from './manuscript-precheck-modal';
import { RewriteSuggestionModal } from './rewrite-suggestion-modal';
import { VIEW_TYPE_WRITING_FINGERPRINT } from './views/writing-fingerprint-view';
import { VIEW_TYPE_KNOWLEDGE_BASE } from './views/knowledge-base-view';

createLogger('CommandUiExecutor');



/**
 * CommandUiExecutorDeps 类型定义。
 */
export interface CommandUiExecutorDeps {
    app: App;
    plugin: NovelWriterPlugin;
    /**
     * 版本服务（由 main 从 engineRegistry 取，避免本模块依赖 engine-registry）
     *
      * @returns ChapterVersionService 或 null
     */
    getVersionService(): ChapterVersionService | null;
}

/**
 * CommandUiExecutor 类。
 */
export class CommandUiExecutor implements CommandUiPort {
    constructor(private readonly deps: CommandUiExecutorDeps) {}

    /**
     * v4.20 实体链接迁移：扫描 → dry-run 预览 → 确认后写回。
     * 项目无关命令；未选项目时提示。
     */
    private async runEntityLinkMigration(project: string | undefined): Promise<void> {
        const { app } = this.deps;
        if (!project) {
            new Notice('请先选择一个项目（工作台项目卡或正文页）', 6000);
            return;
        }
        const { scanEntityLinkMigration, applyEntityLinkMigration } = await import('@/engine/entity-link-migrator');
        const plan = scanEntityLinkMigration(app, project);
        if (plan.changes.length === 0) {
            new Notice(`✅ 「${project}」共扫描 ${plan.scanned} 个实体，归属字段已是 wiki-link，无需迁移`, 6000);
            return;
        }
        const sample = plan.changes.slice(0, 6)
            .map((change: { entity: string; field: string; from: string; to: string | string[] }) => `${change.entity}·${change.field}: ${change.from} → ${Array.isArray(change.to) ? change.to.join('、') : change.to}`)
            .join('\n');
        const confirmed = await OperationConfirmModal.confirm(app, {
            title: '实体链接迁移（存量关系图谱化）',
            description: `扫描 ${plan.scanned} 个实体，发现 ${plan.changes.length} 处归属字段是纯字符串。\n\n${sample}

执行后这些字段将变为 wiki-link，出现在 Obsidian 关系图谱中。`,
            warning: '会直接修改实体文件 frontmatter（仅改动列出的字段）',
            confirmText: `执行迁移（${plan.changes.length} 处）`,
            cancelText: '取消',
        });
        if (!confirmed) return;
        const written = await applyEntityLinkMigration(app, project, plan);
        showSuccessNotice(`链接迁移完成：写入 ${written} 个实体文件，共 ${plan.changes.length} 处`, { timeout: 8000 });
    }

    /** 生成/刷新项目 Bases 看板 */
    private async runGenerateBases(project: string | undefined): Promise<void> {
        const { app } = this.deps;
        if (!project) {
            new Notice('请先选择一个项目（工作台项目卡或正文页）', 6000);
            return;
        }
        const ledger = getExecutionLedger();
        const runId = ledger.begin({ commandId: 'novel-writer-generate-bases', project, source: 'ui', label: '生成项目看板' });
        try {
            const { writeProjectBases } = await import('@/engine/note-properties-service');
            const written = await writeProjectBases(app, project);
            ledger.finish(runId, { status: 'done', detail: `已生成 ${written.length} 个看板` });
            showSuccessNotice(`已生成 ${written.length} 个看板到「${project}/.看板/」；可拖到右侧栏使用`, { timeout: 7000 });
        } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            ledger.finish(runId, { status: 'failed', failure: message });
            showErrorNotice(message, { title: '生成看板失败', timeout: 6000 });
        }
    }

    /** 补齐分层标签（dry-run 预览 → 执行） */
    private async runTagMigration(project: string | undefined): Promise<void> {
        const { app } = this.deps;
        if (!project) {
            new Notice('请先选择一个项目（工作台项目卡或正文页）', 6000);
            return;
        }
        const { scanTagMigration, applyTagMigration } = await import('@/engine/note-properties-service');
        const changes = scanTagMigration(app, project);
        if (changes.length === 0) {
            new Notice(`✅ 「${project}」的笔记已含层级标签，无需迁移`, 5000);
            return;
        }
        const totalTags = changes.reduce((sum, change) => sum + change.add.length, 0);
        const sample = changes.slice(0, 8)
            .map((change) => `${change.path.split('/').pop()}：+${change.add.join('、')}`)
            .join('\n');
        const confirmed = await OperationConfirmModal.confirm(app, {
            title: '补齐分层标签（保留原标签）',
            description: `共 ${changes.length} 个文件、${totalTags} 个标签待追加。\n\n${sample}

层级标签让 Obsidian 标签面板折叠成组，并供 Bases 看板筛选。`,
            warning: '只追加 nw/* 标签，不会删除或改名任何现有标签',
            confirmText: `执行（${changes.length} 个文件）`,
            cancelText: '取消',
        });
        if (!confirmed) return;
        const result = await applyTagMigration(app, changes);
        showSuccessNotice(`标签迁移完成：写入 ${result.written} 个文件，追加 ${result.added} 个标签`, { timeout: 7000 });
    }

    /** 补齐笔记属性（dry-run 预览 → 执行，只补空值） */
    private async runPropertyCompletion(project: string | undefined): Promise<void> {
        const { app } = this.deps;
        if (!project) {
            new Notice('请先选择一个项目（工作台项目卡或正文页）', 6000);
            return;
        }
        const { scanPropertyCompletion, applyPropertyCompletion } = await import('@/engine/note-properties-service');
        const changes = scanPropertyCompletion(app, project);
        if (changes.length === 0) {
            new Notice(`✅ 「${project}」的笔记属性已完整`, 5000);
            return;
        }
        const totalProps = changes.reduce((sum, change) => sum + change.fill.length, 0);
        const sample = changes.slice(0, 8)
            .map((change) => `${change.path.split('/').pop()}：+${change.fill.map((item) => item.key).join('、')}`)
            .join('\n');
        const confirmed = await OperationConfirmModal.confirm(app, {
            title: '补齐笔记属性',
            description: `共 ${changes.length} 个文件、${totalProps} 个属性缺失。\n\n${sample}

补齐后原生属性面板与 Bases 看板才能完整显示。`,
            warning: '只补缺失的空属性，已有值一律不覆盖',
            confirmText: `执行（${changes.length} 个文件）`,
            cancelText: '取消',
        });
        if (!confirmed) return;
        const result = await applyPropertyCompletion(app, changes);
        showSuccessNotice(`属性补齐完成：写入 ${result.written} 个文件，补 ${result.filled} 个属性`, { timeout: 7000 });
    }

    /**
     * 模式守卫：命令只允许在对应项目类型下执行。
     * 返回 true 表示已拦截（调用方直接 return）。
     */
    private async isBlockedByMode(id: string, project: string | undefined): Promise<boolean> {
        const allowed = commandAllowedModes(id);
        if (!allowed || !project) return false;
        const mode = await resolveProjectMode(this.deps.app, project);
        if (allowed.includes(mode)) return false;

        const label = COMMAND_MODE_LABELS[id] || id;
        const expected = allowed.map(item => getCreationModeLabel(item)).join(' / ');
        new Notice(
            `「${label}」仅适用于${expected}项目；当前项目是${getCreationModeLabel(mode)}。`
            + `请切换到对应项目，或从「创作流程」进入。`,
            8000,
        );
        return true;
    }

    /**
     * 执行 UI 类命令。
     * 返回 false 表示该 id 不属于 UI 执行器，由调用方维持原有处理。
     * @param id - 标识
     * @param payload - 载荷
     * @returns 是否成功
     */
    async executeCommand(id: string, payload?: CommandUiPayload): Promise<boolean> {
        const { app, plugin } = this.deps;
        const resolveProject = (): string | undefined => {
            // 显式 payload 是调用方已验证的目标，原样使用。
            if (payload?.project) return payload.project;
            const workbench = this.deps.plugin.getWorkbenchContext()?.project;
            if (workbench) {
                // 工作台上下文可能在项目被删除/重命名后仍是旧路径；命令层必须校验，
                // 否则「故事结构」等写入会把已删除项目原地复活。
                try {
                    return listProjectIds(this.deps.app).includes(workbench) ? workbench : undefined;
                } catch {
                    return workbench;
                }
            }
            return this.deps.plugin.getActiveProject() ?? undefined;
        };

        if (await this.isBlockedByMode(id, resolveProject())) return true;

        // 直接走 UI 执行器的命令（editorCallback / 快捷工具 / 视图按钮）此前绕过
        // core 命令注册表的只读守卫；统一在这里拒绝，避免只读模式被扩写/改写/重命名绕过。
        const denyReason = readOnlyCommandDenyReason(plugin.settings, actionKind(id), { blockAdmin: true });
        if (denyReason) {
            new Notice(denyReason, 4000);
            return true;
        }

        switch (id) {
            // ── 项目管理类 ──
            case CommandIds.CREATE_PROJECT:
                new CreateProjectModal(app, plugin).open();
                return true;
            case CommandIds.AGENT_GUIDE:
                void plugin.openAgentWorkbench();
                return true;
            case CommandIds.CREATE_SHORT:
                new PreResearchModal(app, plugin, 'short').open();
                return true;
            case CommandIds.CREATE_SCRIPT:
                new PreResearchModal(app, plugin, 'script').open();
                return true;
            case CommandIds.CREATION_FLOW:
                void plugin.openCreationFlow(resolveProject());
                return true;
            case CommandIds.WRITING_STATS:
                plugin.openWritingStats();
                return true;
            case CommandIds.TOGGLE_PET:
                plugin.toggleWritingPet();
                return true;
            case CommandIds.MIGRATE_ENTITY_LINKS:
                void this.runEntityLinkMigration(resolveProject());
                return true;
            case CommandIds.PROJECT_SIDE_PANEL:
                void plugin.openProjectSidePanel();
                return true;
            case CommandIds.MCP_MANAGER: {
                // 动态 import：管理面板只在用户点开时加载，不占启动路径
                const { McpManagerModal } = await import('@/ui/mcp-manager-modal');
                new McpManagerModal(plugin).open();
                return true;
            }
            case CommandIds.GENERATE_BASES:
                void this.runGenerateBases(resolveProject());
                return true;
            case CommandIds.MIGRATE_NAMESPACE_TAGS:
                void this.runTagMigration(resolveProject());
                return true;
            case CommandIds.COMPLETE_PROPERTIES:
                void this.runPropertyCompletion(resolveProject());
                return true;
            case CommandIds.SHORT_RESEARCH: {
                const project = resolveProject();
                if (!project) {
                    new Notice('请先选择一个短篇项目');
                    return true;
                }
                new PreResearchModal(app, plugin, 'short', { project }).open();
                return true;
            }
            case CommandIds.SCRIPT_RESEARCH: {
                const project = resolveProject();
                if (!project) {
                    new Notice('请先选择一个剧本项目');
                    return true;
                }
                new PreResearchModal(app, plugin, 'script', { project }).open();
                return true;
            }
            case CommandIds.SHORT_STORY_CORE:
            case CommandIds.SHORT_OUTLINE:
            case CommandIds.SCRIPT_SCENE_BIBLE:
            case CommandIds.SCRIPT_OUTLINE:
            case CommandIds.SCRIPT_STORYBOARD: {
                const project = resolveProject();
                if (!project) {
                    new Notice('请先选择一个项目');
                    return true;
                }
                const config = id === CommandIds.SHORT_STORY_CORE
                    ? { mode: 'short' as const, kind: 'storyCore' as const }
                    : id === CommandIds.SHORT_OUTLINE
                        ? { mode: 'short' as const, kind: 'outline' as const }
                        : id === CommandIds.SCRIPT_SCENE_BIBLE
                            ? { mode: 'script' as const, kind: 'bible' as const }
                            : id === CommandIds.SCRIPT_OUTLINE
                                ? { mode: 'script' as const, kind: 'outline' as const }
                                : { mode: 'script' as const, kind: 'storyboard' as const };
                new ModeDocumentModal(app, plugin, config.mode, config.kind, project).open();
                return true;
            }
            case CommandIds.STORY_STRUCTURE: {
                const project = resolveProject();
                if (!project) {
                    showWarningNotice(t('story.modal.noProject'));
                    return true;
                }
                new StorySettingsModal(app, plugin, project).open();
                return true;
            }
            case CommandIds.MEMORY_MANAGER: {
                const project = resolveProject();
                if (!project) {
                    showWarningNotice(t('cowrite.mem.noProject'));
                    return true;
                }
                const target = this.deps.plugin.getActiveChapterTarget();
                const chapterName = target?.project === project ? target.chapterName : undefined;
                await openProjectMemoryManager(app, plugin, project, chapterName);
                return true;
            }
            case CommandIds.PLAN_BOOK:
                new PlanBookModal(app, plugin, resolveProject() || undefined).open();
                return true;
            case CommandIds.CHAPTER_OUTLINE_TREE: {
                const project = resolveProject();
                if (!project) {
                    showWarningNotice(t('outlineTree.noProject'));
                    return true;
                }
                new ChapterOutlineTreeModal(app, plugin, project).open();
                return true;
            }
            case CommandIds.VOLUME_INTRO:
                new VolumeIntroModal(app, plugin, plugin.getActiveProject() || undefined).open();
                return true;
            case CommandIds.BATCH_NOVELS:
                new BatchNovelsModal(app, plugin).open();
                return true;
            case CommandIds.CONTINUE_CHAPTERS:
                new ContinueChaptersModal(app, plugin).open();
                return true;
            case CommandIds.DIAGNOSE:
                new DiagnoseWriterModal(app, plugin).open();
                return true;
            case CommandIds.CONSISTENCY_AUDIT:
                void this.runConsistencyAudit();
                return true;
            case CommandIds.FACT_STORE:
                new FactStoreModal(app, plugin).open();
                return true;
            case CommandIds.TOMATO_RANK:
                new TomatoRankModal(app, plugin).open();
                return true;
            case CommandIds.REBUILD_CHAPTERS:
                new RebuildChaptersModal(app, plugin).open();
                return true;
            case CommandIds.BACKUP_META:
                new BackupYuanModal(app, plugin).open();
                return true;
            case CommandIds.PROTECT_META:
                new ProtectYuanModal(app, plugin).open();
                return true;
            case CommandIds.TAGS_ANALYSIS:
                new NovelTagsModal(app, plugin).open();
                return true;
            case CommandIds.AI_BUILDER:
                new AiBuilderModal(app, plugin).open();
                return true;
            case CommandIds.ADD_FANFIC: {
                const project = plugin.getActiveProject();
                new AddFanficSettingModal(app, plugin, project || undefined).open();
                return true;
            }

            // ── 写作辅助类 ──
            case CommandIds.REVIEW_CHAPTER:
                new ReviewChapterModal(app, plugin).open();
                return true;
            case CommandIds.TARGETED_REVISION:
                // 监听器只注册在 FullWriterView.onOpen；视图不存在时 trigger 是空操作，
                // 旧实现仍提示「已请求」，用户以为任务在跑。这里先确认宿主存在。
                if (app.workspace.getLeavesOfType('novel-writer-full-writer').length === 0) {
                    new Notice(t('fullwriter.needOpenChapter'), 6000);
                    return true;
                }
                // v4.25：通过工作台事件触发当前章的定向修订（闸门+备份+复检在 StepRunner 内）
                app.workspace.trigger('novel-writer:run-targeted-revision', {} as Record<string, never>);
                new Notice('已请求定向修订：请在写作工作台查看进度', 4000);
                return true;
            case CommandIds.QUALITY_LOOP: {
                const { QualityLoopModal } = await import('@/ui/quality-loop-modal');
                new QualityLoopModal(plugin, resolveProject()).open();
                return true;
            }
            case CommandIds.RECOVER_SETTLEMENT: {
                const { SettlementRecoveryModal } = await import('@/ui/settlement-recovery-modal');
                new SettlementRecoveryModal(plugin, resolveProject()).open();
                return true;
            }
            case CommandIds.ADVANCED_MAINTENANCE: {
                const { AdvancedMaintenanceModal } = await import('@/ui/advanced-maintenance-modal');
                new AdvancedMaintenanceModal(plugin, resolveProject()).open();
                return true;
            }
            case CommandIds.QUALITY_DASHBOARD:
                new QualityDashboardModal(app, plugin).open();
                return true;
            case CommandIds.BATCH_CREATE:
                new BatchCreateModal(app, plugin, resolveProject()).open();
                return true;
            case CommandIds.CROSS_VOLUME_STATE:
                new CrossVolumeStateModal(app, plugin).open();
                return true;
            case CommandIds.CHAPTER_SETTLEMENT:
                new ChapterSettlementModal(app, plugin).open();
                return true;
            case CommandIds.EXPAND_TEXT:
                this.expandText(payload?.editor);
                return true;
            case CommandIds.OUTLINE_EXPAND:
                this.outlineExpand(payload?.editor);
                return true;
            case CommandIds.REWRITE_SUGGESTION:
                this.rewriteSuggestion(payload?.editor);
                return true;

            // ── 知识库类 ──
            case CommandIds.WORLDVIEW:
                new GenerateWorldviewModal(app, plugin).open();
                return true;
            case CommandIds.CHARACTER:
                new GenerateCharacterModal(app, plugin).open();
                return true;
            case CommandIds.FACTION:
                new GenerateFactionModal(app, plugin).open();
                return true;
            case CommandIds.LOCATION:
                new GenerateLocationModal(app, plugin).open();
                return true;
            case CommandIds.ITEM:
                new GenerateItemModal(app, plugin).open();
                return true;
            case CommandIds.ENTITY_MANAGER: {
                const project = plugin.getActiveProject();
                if (!project) {
                    new Notice('⚠️ 请先选择或打开一个项目', 3000);
                    return true;
                }
                new UnifiedEntityManagerModal(app, plugin, project).open();
                return true;
            }
            case CommandIds.ENTITY_GENERATE: {
                const project = plugin.getActiveProject();
                new UnifiedEntityGenerateModal(app, plugin, project || undefined).open();
                return true;
            }
            case CommandIds.STYLE_DISTILLER:
                new StyleDistillerModal(app, plugin).open();
                return true;
            case CommandIds.CONTEXT_INJECTOR:
                new ContextInjectorModal(app, plugin).open();
                return true;
            // v4.75.0（用户拍板 ③b）：原「批量拆解」模态依赖 plugin.deconstructionWorkerManager，
            // 但该属性从不存在（WorkerManager 是 scheduler 的私有字段）——选第一个文件必然 TypeError，
            // 且结果只存内存、从不落盘。批量拆解真实链路在知识库：导入为书 → 勾选维度 → scheduler.addTask
            // 持久化到拆解库。命令保留，改指知识库视图。
            case CommandIds.BATCH_DECONSTRUCT:
                await this.openKnowledgeBase();
                return true;
            case CommandIds.CHARACTER_RECOGNITION: {
                const { CharacterRecognitionModal } = await import('./character-recognition-modal');
                new CharacterRecognitionModal(app, plugin).open();
                return true;
            }
            case CommandIds.FINGERPRINT_LIBRARY:
                await this.openFingerprintLibrary();
                return true;
            case CommandIds.OPEN_KNOWLEDGE_BASE:
                await this.openKnowledgeBase();
                return true;

            // ── 工具类 ──
            case CommandIds.IDEATION:
                new IdeationModal(app, plugin).open();
                return true;
            case CommandIds.OPENING_EXPLORE: {
                const project = resolveProject();
                if (!project) {
                    if (listProjectIds(app).length === 0) new CreateProjectModal(app, plugin).open();
                    else showWarningNotice(t('openingExplore.noProject'));
                    return true;
                }
                new OpeningExploreModal(app, project).open();
                return true;
            }
            case CommandIds.GOLDEN_OPENING:
                new GoldenOpeningModal(app, plugin).open();
                return true;
            case CommandIds.STEP_RESULT_VIEWER:
                new StepResultViewerModal(app, plugin).open();
                return true;
            case CommandIds.WORLD_MAP: {
                const project = resolveProject();
                if (!project) {
                    showWarningNotice(t('worldMap.noProject'));
                    return true;
                }
                new WorldMapModal(app, plugin, project).open();
                return true;
            }
            case CommandIds.PENDING_BODIES: {
                const project = resolveProject();
                if (!project) {
                    showWarningNotice(t('pendingBodies.noProject'));
                    return true;
                }
                new PendingBodiesModal(app, project).open();
                return true;
            }
            case CommandIds.SCENE_CONFIRM:
                await this.openSceneConfirmForActiveChapter();
                return true;
            case CommandIds.STORY_LINKAGE_BOARD:
                new StoryLinkageModal(app, plugin).open();
                return true;
            case CommandIds.APPLY_DISTILL_BACKFLOW:
                await this.applyDistillBackflowFromActiveFile();
                return true;
            case CommandIds.RUN_DISTILL_BATCH:
                await this.runDistillBatch(resolveProject());
                return true;
            case CommandIds.VALIDATE_STORY_GRAPH: {
                const project = resolveProject();
                if (!project) {
                    showWarningNotice('请先打开一个项目', { title: '校验故事一致性' });
                    return true;
                }
                const report = await runGraphValidation(app, project);
                if (report.skipped) {
                    showWarningNotice(`校验跳过：${report.skipped}`, { title: '校验故事一致性' });
                } else if (report.issues.length === 0) {
                    showSuccessNotice('未发现断链、孤立实体或类型冲突', { title: '校验故事一致性' });
                } else {
                    showWarningNotice(`发现 ${report.issues.length} 个问题，已写入 04-项目总控/诊断/故事一致性报告.md`, {
                        title: '校验故事一致性', timeout: 6000,
                    });
                }
                return true;
            }
            case CommandIds.EXPORT_MANUSCRIPT:
                new ExportManuscriptModal(app, plugin, resolveProject() ?? '').open();
                return true;
            case CommandIds.TEXT_PRECHECK: {
                const project = resolveProject();
                if (!project) {
                    showWarningNotice('请先打开一个项目', { title: '文面体检' });
                    return true;
                }
                new ManuscriptPrecheckModal(app, project).open();
                return true;
            }
            case CommandIds.TTS_READ_CHAPTER:
                this.ttsReadChapter(payload?.editor);
                return true;
            case CommandIds.TTS_READ_SELECTION:
                this.ttsReadSelection(payload?.editor);
                return true;
            case CommandIds.TTS_STOP:
                getTtsPlayer(this.deps.app, this.deps.plugin).stop();
                return true;
            case CommandIds.PRUNE_SESSIONS:
                // v4.34.0：手动会话清理；manual=true 忽略「启动时清理旧会话」开关
                void plugin.runSessionPrune(true);
                return true;

            // ── 版本与项目 ──
            case CommandIds.RENAME_PROJECT: {
                const project = payload?.project
                    ?? this.deps.plugin.getWorkbenchContext()?.project
                    ?? this.deps.plugin.getActiveProject()
                    ?? this.deps.app.workspace.getActiveFile()?.path.split('/')[0];
                if (!project) {
                    new Notice('请先打开项目中的文件');
                    return true;
                }
                new RenameProjectModal(this.deps.app, project, undefined, {
                    settings: {
                        getProjectLastOpened: () => this.deps.plugin.settings.projectLastOpened,
                        setProjectLastOpened: (map) => { this.deps.plugin.settings.projectLastOpened = map; },
                        save: () => this.deps.plugin.saveSettings(),
                    },
                    runtime: {
                        migrateWritingStats: (o, n) => { void this.deps.plugin.writingStats?.migrateProjectPath(o, n); },
                    },
                }).open();
                return true;
            }
            case CommandIds.VERSION_HISTORY:
                this.openVersionHistory(payload?.versionContext ?? null);
                return true;

            // ── 视图类 ──
            case CommandIds.OPEN_HOME:
                void plugin.openHomeView();
                return true;
            case CommandIds.JOB_CENTER:
                plugin.openJobCenter();
                return true;
            case CommandIds.PROJECT_HEALTH:
                plugin.openProjectHealth(resolveProject());
                return true;
            case CommandIds.ASSET_REGISTRY:
                plugin.openAssetRegistry(resolveProject());
                return true;
            case CommandIds.USAGE_LEDGER:
                plugin.openUsageLedger();
                return true;
            case CommandIds.BACKUP_CENTER:
                plugin.openBackupCenter(resolveProject());
                return true;
            case CommandIds.OPEN_ONBOARDING:
                plugin.openOnboarding();
                return true;
            case CommandIds.FULL_WRITER:
                await plugin.openFullWriterHome();
                return true;
            case CommandIds.CO_WRITING:
                await plugin.openCoWritingFromActiveContext();
                return true;

            // ── 设置 ──
            case CommandIds.OPEN_SETTINGS:
                plugin.openPluginSettings();
                return true;

            default:
                return false;
        }
    }

    // ─── 版本历史 ───

    private openVersionHistory(ctx: VersionFileContext | null): void {
        if (!ctx) {
            new Notice('请先打开一个 Markdown 文件');
            return;
        }
        const service = this.deps.getVersionService();
        if (!service) {
            showWarningNotice('版本服务未就绪，请稍后重试', { title: '版本服务未就绪' });
            return;
        }
        const readLatest = async (path: string, fallback: string): Promise<string> => {
            const adapter = this.deps.app.vault.adapter;
            try {
                return (await adapter.exists(path)) ? await adapter.read(path) : fallback;
            } catch {
                return fallback;
            }
        };
        const modal = new ChapterVersionModal(this.deps.app, {
            project: ctx.project,
            contentType: ctx.contentType,
            contentKey: ctx.contentKey,
            sourcePath: ctx.sourcePath,
            currentContent: ctx.content,
            onSaveVersion: async () => service.saveVersion(
                ctx.project,
                ctx.contentType,
                ctx.contentKey,
                ctx.sourcePath,
                await readLatest(ctx.sourcePath, ctx.content),
                { type: 'manual' },
            ),
            onRollback: async (version) => {
                // 不能用 getActiveFile()：模态框打开后用户可能切到别的笔记，
                // 会把 B 的内容当成 A 的回滚前备份，A 当前正文反而丢失。
                const latest = await readLatest(version.sourcePath, ctx.content);
                await service.rollbackToVersion(version, latest);
            },
        }, this.deps.plugin.engineRegistry);
        modal.open();
    }

    // ─── 视图与编辑器选区 ───

    private async openFingerprintLibrary(): Promise<void> {
        const { workspace } = this.deps.app;
        const existing = workspace.getLeavesOfType(VIEW_TYPE_WRITING_FINGERPRINT);
        let leaf: ReturnType<typeof workspace.getLeaf>;
        if (existing.length > 0) {
            leaf = existing[0];
            for (let i = 1; i < existing.length; i++) existing[i].detach();
        } else {
            leaf = workspace.getLeaf('tab');
        }
        await leaf.setViewState({ type: VIEW_TYPE_WRITING_FINGERPRINT, active: true });
        revealLeafCompat(workspace, leaf);
        showSuccessNotice('已打开写作指纹库');
    }

    /**
     * 应用当前章节的蒸馏侧车到剧情记忆摘要。
     *
     * 输入可以是正文、人读清单或侧车本身；找不到侧车时提示先保存章节，
     * 不尝试解析人读 Markdown（展示格式不是契约）。
     */
    private async applyDistillBackflowFromActiveFile(): Promise<void> {
        const { app } = this.deps;
        const active = app.workspace.getActiveFile();
        if (!active) {
            showWarningNotice(t('distillApply.noActive'));
            return;
        }
        const recordPath = resolveDistillRecordPath(active.path);
        if (!recordPath) {
            showWarningNotice(t('distillApply.notChapter'));
            return;
        }
        const adapter = app.vault.adapter;
        if (!(await adapter.exists(recordPath))) {
            showWarningNotice(t('distillApply.missing', { path: recordPath }));
            return;
        }
        let raw: string;
        try {
            raw = await adapter.read(recordPath);
        } catch {
            showWarningNotice(t('distillApply.readFailed'));
            return;
        }
        const record = parseDistillRecord(raw);
        if (!record) {
            showWarningNotice(t('distillApply.invalid'));
            return;
        }
        const project = projectIdFromPath(active.path);
        if (!project) {
            showWarningNotice(t('distillApply.noProject'));
            return;
        }
        const result = await applyDistillBackflow(app, new ObsidianFileSystem(app), project, record);
        showSuccessNotice(
            t('distillApply.success', { path: result.digestPath, count: String(result.appliedItems) }),
            { timeout: 8000 },
        );
        if (result.backfillSkipped > 0) {
            showWarningNotice(t('distillApply.backfillSkipped', { count: String(result.backfillSkipped) }));
        }
        const backflowTotal = (result.characterApplied ?? 0) + (result.promiseApplied ?? 0)
            + (result.timelineApplied ?? 0) + (result.sceneVisitsApplied ?? 0) + (result.relationshipApplied ?? 0);
        if (backflowTotal > 0) {
            showSuccessNotice(t('distillApply.backflowDone', {
                character: String(result.characterApplied ?? 0),
                promise: String(result.promiseApplied ?? 0),
                timeline: String(result.timelineApplied ?? 0),
                map: String(result.sceneVisitsApplied ?? 0),
                relationship: String(result.relationshipApplied ?? 0),
            }), { timeout: 8000 });
        }
        if (result.backflowErrors && result.backflowErrors.length > 0) {
            showWarningNotice(t('distillApply.backflowPartial', { error: result.backflowErrors.join('；') }));
        }
    }

    /**
     * 批量蒸馏：扫描缺失/过时/失败章节，确认后逐章执行，可取消。
     *
     * @param project - 当前项目
     */
    private async runDistillBatch(project: string | undefined): Promise<void> {
        const { app, plugin } = this.deps;
        if (!project) {
            showWarningNotice(t('distillBatch.noProject'));
            return;
        }
        const fs = new ObsidianFileSystem(app);
        const all = await scanDistillCandidates(fs, project);
        const summary = summarizeDistillCandidates(all);
        const pending = all.filter((item) => item.status === 'missing' || item.status === 'stale' || item.status === 'failed');
        if (pending.length === 0) {
            showSuccessNotice(t('distillBatch.allDone'));
            return;
        }
        const confirmed = await OperationConfirmModal.confirm(app, {
            title: t('distillBatch.confirmTitle'),
            description: t('distillBatch.confirmDesc', {
                total: String(pending.length),
                missing: String(summary.missing),
                stale: String(summary.stale),
                failed: String(summary.failed),
            }),
            warning: t('distillBatch.confirmWarning'),
            confirmText: t('distillBatch.confirmText'),
            cancelText: t('distillBatch.cancelText'),
        });
        if (!confirmed) return;

        let projectBrief = '';
        try {
            if (await fs.exists(pjWorldview(project))) projectBrief = (await fs.read(pjWorldview(project))).slice(0, 300);
        } catch { // silent-ok: 项目背景是可选上下文，读不到就不注入
            projectBrief = '';
        }
        let characterRoster = '';
        try {
            const files = await fs.listFiles(entityDir(project, 'characters'));
            characterRoster = files.filter((file) => file.name.endsWith('.md')).slice(0, 20)
                .map((file) => file.name.replace(/\.md$/, '')).join('、');
        } catch { // silent-ok: 角色名册是可选上下文，读不到就不注入
            characterRoster = '';
        }

        const saver = new StepResultSaver({
            app,
            fs,
            frontmatter: new ObsidianFrontmatter(app),
            deps: { getPlugin: () => plugin },
        });
        const notice = new Notice(t('distillBatch.running'), 0);
        let cancelled = false;
        try {
            const cancelButton = notice.messageEl.createEl('button', { text: t('distillBatch.cancel') });
            cancelButton.addEventListener('click', () => {
                cancelled = true;
                cancelButton.disabled = true;
            });
        } catch { // silent-ok: 通知栏不支持按钮时只能等当前章节结束；不影响批量执行
        }

        try {
            const result = await runDistillBatch({
                fs,
                callAI: async (systemPrompt, userPrompt, signal) => {
                    const response = await plugin.aiEngine.callAI(systemPrompt, userPrompt, undefined, 0.3, 8192, { signal });
                    return response?.content || '';
                },
                saveArtifacts: (raw, path, name, num, hash) =>
                    saver.saveDistillArtifacts(raw, path, name, num, { bodyHash: hash }),
                writeState: (path, state) => saver.writeDistillState(path, state),
                onProgress: (done, total, candidate) => notice.setMessage(t('distillBatch.progress', {
                    done: String(done),
                    total: String(total),
                    chapter: candidate.chapterName,
                })),
                isCancelled: () => cancelled,
                projectBrief,
                characterRoster,
            }, pending);
            // writeback 模式：批量蒸馏完成后统一回写权威数据（失败按章跳过，不改变蒸馏结果）
            if (plugin.settings?.distillBackflowMode === 'writeback') {
                for (const candidate of pending) {
                    try {
                        const recordPath = distillRecordPathForBody(candidate.path);
                        if (!(await fs.exists(recordPath))) continue;
                        const record = parseDistillRecord(await fs.read(recordPath));
                        if (record) await applyDistillBackflow(app, fs, project, record);
                    } catch { // silent-ok: 单章回写失败不影响其余章节；蒸馏结果已落盘
                    }
                }
            }
            notice.hide();
            if (result.cancelled) {
                showWarningNotice(t('distillBatch.cancelled', {
                    saved: String(result.saved),
                    failed: String(result.failed),
                }));
            } else {
                showSuccessNotice(t('distillBatch.done', {
                    saved: String(result.saved),
                    failed: String(result.failed),
                }), { timeout: 8000 });
            }
        } catch (error) {
            notice.hide();
            showErrorNotice(error instanceof Error ? error.message : String(error));
        }
    }

    private async openKnowledgeBase(): Promise<void> {
        const { workspace } = this.deps.app;
        const existing = workspace.getLeavesOfType(VIEW_TYPE_KNOWLEDGE_BASE);
        let leaf: ReturnType<typeof workspace.getLeaf>;
        if (existing.length > 0) {
            leaf = existing[0];
            for (let i = 1; i < existing.length; i++) existing[i].detach();
        } else {
            leaf = workspace.getLeaf('tab');
        }
        await leaf.setViewState({ type: VIEW_TYPE_KNOWLEDGE_BASE, active: true });
        revealLeafCompat(workspace, leaf);
    }

    /** 取命令面板透传的 editor；缺省时回落到当前 Markdown 视图 */
    private resolveEditor(editor?: Editor): Editor | null {
        if (editor) return editor;
        const view = this.deps.app.workspace.getActiveViewOfType(MarkdownView);
        return view?.editor ?? null;
    }

    /** 听校：朗读当前章（从 frontmatter 之后逐句念） */
    private ttsReadChapter(editor?: Editor): void {
        const activeEditor = this.resolveEditor(editor);
        if (!activeEditor) {
            showWarningNotice(t('tts.noEditor'), { title: t('tts.title') });
            return;
        }
        const label = this.deps.app.workspace.getActiveFile()?.basename ?? t('tts.untitled');
        getTtsPlayer(this.deps.app, this.deps.plugin).playChapter(activeEditor, label);
    }

    /** 听校：只朗读选中片段 */
    private ttsReadSelection(editor?: Editor): void {
        const activeEditor = this.resolveEditor(editor);
        if (!activeEditor) {
            showWarningNotice(t('tts.noEditor'), { title: t('tts.title') });
            return;
        }
        getTtsPlayer(this.deps.app, this.deps.plugin).playSelection(activeEditor);
    }

    private expandText(editor?: Editor): void {
        const activeEditor = this.resolveEditor(editor);
        if (!activeEditor) {
            new Notice('请先打开 Markdown 编辑器并选中需要扩写的段落');
            return;
        }
        const selectedText = activeEditor.getSelection();
        new ExpandTextModal(this.deps.app, this.deps.plugin, selectedText, activeEditor).open();
    }

    private outlineExpand(editor?: Editor): void {
        const activeEditor = this.resolveEditor(editor);
        if (!activeEditor) {
            new Notice('请先打开 Markdown 编辑器（选中段落可改写该段，不选则按整章扩写）');
            return;
        }
        const selectedText = activeEditor.getSelection();
        const allText = activeEditor.getValue();
        const sourceText = selectedText || allText;
        const hasSelection = selectedText.length > 0;
        const modal = new OutlineExpandModal(this.deps.app, this.deps.plugin, sourceText, {
            mode: hasSelection ? 'paragraph' : 'chapter',
            targetWords: 3000,
            // 写回语义：有选区 → 替换选区；整章扩写 → 整篇替换（一次可撤销的编辑事务）。
            // 选区在弹窗打开后被改动时退化为光标插入，避免把结果写到用户没看的地方。
            onApply: (text: string) => {
                if (hasSelection) {
                    if (activeEditor.getSelection() === selectedText) {
                        activeEditor.replaceSelection(text);
                    } else {
                        activeEditor.replaceRange(text, activeEditor.getCursor());
                    }
                    return;
                }
                const lastLine = activeEditor.lastLine();
                activeEditor.replaceRange(
                    text,
                    { line: 0, ch: 0 },
                    { line: lastLine, ch: activeEditor.getLine(lastLine).length },
                );
                activeEditor.setCursor({ line: 0, ch: 0 });
            },
        });
        modal.open();
    }

    private rewriteSuggestion(editor?: Editor): void {
        const activeEditor = this.resolveEditor(editor);
        if (!activeEditor) {
            new Notice('请先打开 Markdown 编辑器并选中需要改写的文本');
            return;
        }
        new RewriteSuggestionModal(this.deps.app, this.deps.plugin, activeEditor, activeEditor.getSelection()).open();
    }

    /**
     * 跨章一致性审核（S1 断言层 + S2 配对器 + S4 证据链视图）。
     *
     * 视图负责「重跑 / 开关模型复核 / 证据跳转」；报告同时落盘到
     * `<项目>/04-项目总控/一致性审核/矛盾.json`，便于外部排查。
     */
    private runConsistencyAudit(): void {
        // 项目解析交给视图（含「唯一项目」兜底）。
        // 这里**不能**提前判断 getActiveProject()：当已有 Modal 打开（如任务中心）时，
        // Obsidian 的 getActiveFile() 会为 null，提前 return 会让命令「执行了但没反应」
        // ——2026-11-13 实测踩过，排查耗时很久。
        new ConsistencyAuditModal(this.deps.app, this.deps.plugin).open();
    }

    /**
     * 逐场确认生成：把当前章节交给章节级入口（命令面板与工作台共用同一份解析）。
     */
    private async openSceneConfirmForActiveChapter(): Promise<void> {
        const target = this.deps.plugin.getActiveChapterTarget();
        if (!target) {
            showWarningNotice(t('sceneConfirm.needTarget'));
            return;
        }
        await openSceneConfirmForChapter(this.deps.app, this.deps.plugin, {
            project: target.project,
            chapterName: target.chapterName,
            chapterNumber: target.chapterNum,
            volumeName: target.volume,
            chapDir: target.chapDir,
        });
    }
}
