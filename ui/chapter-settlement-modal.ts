import { App, Modal, TFolder } from 'obsidian';
import { SUBDIR_STEP_ROOT } from '@/shared/paths';
import { parseChapterNumberFromName } from '@/shared/mode-content';

import NovelWriterPlugin from '@/main';
import '@/engine/chapter-utils';
import { FullWriterView, VIEW_TYPE as FULL_WRITER_VIEW_TYPE } from './full-writer-view';
import { SettlementEngine } from '@/engine/settlement-engine';
import { ENGINE_NAMES } from '@/shared/engine-names';
import { OperationConfirmModal } from './components/progress';
import { showSuccessNotice, showWarningNotice, showErrorNotice } from './components/notice-helpers';
import { settleChapter } from '@/engine/settlement-service';
import { t } from '@/i18n';

interface SettlementTargetChapter {
    project: string;
    chapDir: string;
    chapName: string;
    bodyPath: string;
}

/**
 * 章节结算弹窗。
 */
export class ChapterSettlementModal extends Modal {
    private plugin: NovelWriterPlugin;
    private settlementEngine: SettlementEngine;
    private initialProject?: string;
    private initialVolume?: string;
    private initialChapterNum?: number;
    private initialChapterName?: string;

    constructor(app: App, plugin: NovelWriterPlugin, initial?: { project: string; volume: string; chapterNum: number; chapterName?: string }) {
        super(app);
        this.plugin = plugin;
        this.settlementEngine = plugin.engineRegistry.get(ENGINE_NAMES.SETTLEMENT_ENGINE);
        this.initialProject = initial?.project;
        this.initialVolume = initial?.volume;
        this.initialChapterNum = initial?.chapterNum;
        this.initialChapterName = initial?.chapterName;
    }

    /**
     * onOpen 方法。
     */
    onOpen(): void {
    this.modalEl.addClass('nw-scope');
        const { contentEl } = this;
        const wrapper = contentEl.parentElement as HTMLElement;
        if (wrapper) {
            wrapper.addClass('nw-modal');
        }
        contentEl.empty();
        contentEl.createEl('h2', { text: '📋 章节结算' });

        const target = this.resolveTargetChapter();
        if (!target) {
            contentEl.createEl('p', { text: '❌ 请先打开章节正文文件，或从协同写作完成入口打开。' });
            return;
        }

        contentEl.createEl('p', { text: `正在结算 ${target.project} → ${target.chapName}` });
        contentEl.createEl('p', {
            cls: 'setting-item-description',
            text: '优先使用分析报告执行完整结算；如果缺少分析报告，将生成轻量章节结算表。'
        });

        const settleButton = contentEl.createEl('button', { text: '执行结算', cls: 'nw-btn nw-btn-primary novel-writer-primary-button' });
        settleButton.onclick = async () => {
            settleButton.disabled = true;
            settleButton.setText('结算中...');
            try {
                await this.executeSettlement(target);
            } finally {
                settleButton.disabled = false;
                settleButton.setText('执行结算');
            }
        };
    }

    private resolveTargetChapter(): SettlementTargetChapter | null {
        if (this.initialProject && this.initialVolume && this.initialChapterNum) {
            const chapName = this.initialChapterName || `第${this.initialChapterNum}章`;
            return {
                project: this.initialProject,
                chapDir: `${this.initialProject}/03-大纲与章节/步骤结果/${this.initialVolume}/${chapName}`,
                chapName,
                bodyPath: `${this.initialProject}/03-大纲与章节/正文/${this.initialVolume}/${chapName}_正文.md`
            };
        }

        // 工作台/项目页没有 activeFile：用界面当前章节，避免结算入口点进来无法执行
        const target = this.plugin.getActiveChapterTarget();
        if (target) {
            return {
                project: target.project,
                chapDir: target.chapDir,
                chapName: target.chapterName,
                bodyPath: target.bodyPath,
            };
        }

        const activeFile = this.app.workspace.getActiveFile();
        if (!activeFile) return null;

        const path = activeFile.path;
        const project = projectIdFromPath(path);
        const bodyMatch = path.match(/^(.+?)\/03-大纲与章节\/正文\/(第\d+卷)\/(第\d+章)[^/]*_正文\.md$/);
        if (bodyMatch) {
            const volume = bodyMatch[2];
            const chapName = bodyMatch[3];
            return {
                project,
                chapDir: `${project}/${SUBDIR_STEP_ROOT}/${volume}/${chapName}`,
                chapName,
                bodyPath: path
            };
        }

        const stepMatch = path.match(/^(.+?)\/03-大纲与章节\/步骤结果\/(第\d+卷)\/(第\d+章)\//);
        if (stepMatch) {
            const volume = stepMatch[2];
            const chapName = stepMatch[3];
            return {
                project,
                chapDir: `${project}/${SUBDIR_STEP_ROOT}/${volume}/${chapName}`,
                chapName,
                bodyPath: resolveBodyFilePath(this.app, project, volumeNumber(volume), parseInt(chapName.match(/\d+/)?.[0] || '0', 10))
            };
        }

        return null;
    }

    private async executeSettlement(target: SettlementTargetChapter): Promise<void> {
        await this.ensureFolder(target.chapDir);

        // 2026-12-04 消除双实现：结算逻辑走 engine/settlement-service（与 Agent 同源）。
        // 需要人确认的分支（已结算重跑 / 无报告转轻结算）通过 confirm 回调交给本弹窗，
        // Notice 文案与「结算后刷新工作台」仍留在 UI（界面职责）。
        // 章号/卷号解析走唯一真源（R-A5：禁自写章/节/集正则）
        const chapterNum = parseChapterNumberFromName(target.chapName);
        const volumeNumber = parseChapterNumberFromName(target.chapDir.match(/第[0-9]+卷/)?.[0] || '');

        const outcome = await settleChapter(
            {
                app: this.app,
                engine: this.settlementEngine,
                confirm: async (request) => {
                    if (request.kind === 'already-settled') {
                        return OperationConfirmModal.confirm(this.app, {
                            title: '本章已结算',
                            description: request.detail,
                            warning: '若你之后手动改过实体卡或伏笔库，重新结算可能覆盖这些手改。',
                            confirmText: '仍要重新结算',
                            cancelText: '取消',
                        });
                    }
                    // 两种「报告不可用」的成因合并到同一个确认框，但标题/说明要区分：
                    // - 报告文件不存在（no-report）
                    // - 报告存在但没有可应用指令（empty-instructions，多为空模板），
                    //   此时 request.detail 已说明成因，标题不能再说「未找到分析报告」。
                    const isMissingReport = request.kind === 'light-settlement'
                        && request.detail.includes('未找到分析报告');
                    return OperationConfirmModal.confirm(this.app, {
                        title: isMissingReport ? '未找到分析报告' : '分析报告没有可应用指令',
                        description: request.detail,
                        warning: '轻结算只根据正文 frontmatter 更新实体出场状态，不会更新关系、伏笔、时间线与成长记录；如需完整结算，请先重新生成分析报告。',
                        confirmText: '执行轻结算',
                        cancelText: '取消',
                    });
                },
            },
            {
                project: target.project,
                chapDir: target.chapDir,
                chapName: target.chapName,
                bodyPath: target.bodyPath,
                volumeNumber,
                chapterNumber: chapterNum,
            },
        );

        if (!outcome.ok) {
            if (outcome.aborted === 'user-declined' || outcome.aborted === 'no-report') return;
            if (outcome.aborted === 'empty-instructions') {
                // AR77 缺陷 127：这条分支只会在用户**主动放弃**轻结算后到达——
                // 现在的流程是「报告无指令 → 问是否轻结算 → 用户说不」。
                // 旧文案让用户「改用轻结算」，但当时没有任何入口，等于空指引。
                showWarningNotice('分析报告没有可应用指令，已按你的选择跳过结算；如需落结算表，可重新执行并选择「执行轻结算」', { timeout: 9000 });
                return;
            }
            if (outcome.aborted === 'rolled-back') {
                showWarningNotice(`本次结算失败并已回滚（${outcome.failure || '未知原因'}）；未写结算表、未标记正文 settled，请修正报告后重试`, { title: '结算未完成', timeout: 10000 });
                return;
            }
            if (outcome.aborted === 'rollback-incomplete') {
                showWarningNotice(
                    t('chapterSettlement.rollbackIncomplete', { detail: outcome.failure || t('chapterSettlement.unknownReason') }),
                    { title: t('chapterSettlement.notCompletedTitle'), timeout: 12000 },
                );
                return;
            }
            if (outcome.aborted === 'partial-failure') {
                showWarningNotice(
                    t('chapterSettlement.partialFailure', { detail: outcome.failure || t('chapterSettlement.unknownReason') }),
                    { title: t('chapterSettlement.notCompletedTitle'), timeout: 12000 },
                );
                return;
            }
            if (outcome.aborted === 'light-partial') {
                showWarningNotice(
                    t('chapterSettlement.lightPartial', { detail: outcome.failure || t('chapterSettlement.unknownReason') }),
                    { title: t('chapterSettlement.notCompletedTitle'), timeout: 12000 },
                );
                return;
            }
            showErrorNotice(outcome.failure || '结算失败', { timeout: 8000 });
            return;
        }

        if (outcome.mode === 'light') {
            showSuccessNotice(`轻结算完成（${outcome.wordCount ?? 0} 字）`, { title: '轻结算完成', timeout: 6000 });
            await this.refreshWorkspaceAndClose();
            return;
        }

        if (outcome.artifactWarning) showWarningNotice(outcome.artifactWarning, { timeout: 8000 });
        showSuccessNotice(`更新${outcome.updated ?? 0}项，新建${outcome.created ?? 0}项`, { title: '结算完成', timeout: 8000 });
        await this.refreshWorkspaceAndClose();
    }
    private async ensureFolder(path: string): Promise<void> {
        const parts = path.split('/').filter(Boolean);
        let current = '';
        for (const part of parts) {
            current = current ? `${current}/${part}` : part;
            const existing = this.app.vault.getAbstractFileByPath(current);
            if (!existing) {
                await this.app.vault.createFolder(current);
            } else if (!(existing instanceof TFolder)) {
                throw new Error(`无法创建目录，路径已被文件占用：${current}`);
            }
        }
    }

    private async refreshWorkspaceAndClose(): Promise<void> {
        const wsLeaves = this.plugin.app.workspace.getLeavesOfType(FULL_WRITER_VIEW_TYPE);
        for (const leaf of wsLeaves) {
            const view = leaf.view;
            if (view instanceof FullWriterView && typeof view.refreshContextBar === 'function') {
                view.refreshContextBar();
            }
        }
        this.close();
    }

    /**
     * onClose 方法。
     */
    onClose(): void {
        const { contentEl } = this;
        contentEl.empty();
    }
}
import { projectIdFromPath } from '@/shared/paths';

import { resolveBodyFilePath } from '@/engine/chapter-utils';
import { volumeNumber } from '@/shared/chapter-target';