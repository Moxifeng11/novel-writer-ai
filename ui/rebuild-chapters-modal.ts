import { isRebuildableSkeleton } from '@/shared/rebuild-guard';
import '@/shared/paths';
import { App, Modal, Notice, TFile, TFolder } from 'obsidian';
import NovelWriterPlugin from '@/main';
import { ContextManager } from '@/engine/context-manager';
import { AIEngine } from '@/engine/ai-engine';
import { mkdirp, progressHandle } from '@/utils/helpers';
import '@/engine/template-service';
import { ENGINE_NAMES } from '@/shared/engine-names';
import { getChapterFileName, CHAPTER_FILE_TYPES, normalizeChapterFiles, getChapterFile, findBodyFileByChapterNum } from '@/engine/chapter-utils';
import { readMergedVolumeOutline } from '@/utils/helpers';
import { pjBodyDir, pjBodyFile, pjStepDir, SUBDIR_BODY_ROOT, SUBDIR_STEP_ROOT, pjForeshadowDB, pjTimelineBoard } from '@/shared/paths';
import { isWrittenOrSettledStatus, readFrontmatterStatus } from '@/shared/chapter-status';
import { createLogger } from '@/shared/logger';
import { showSuccessNotice, showWarningNotice, showErrorNotice } from './components/notice-helpers';
import { OperationConfirmModal } from './components/progress/operation-confirm-modal';
import { t } from '@/i18n';
import { ModalRunningGuard } from './components/modal-running-guard';


import { ObsidianFrontmatter } from '@/shared/file-system-port';
import { withWriteLock } from '@/shared/write-lock';
const log = createLogger('RebuildChaptersModal');
/**
 * RebuildChaptersModal 类。
 */
export class RebuildChaptersModal extends Modal {
    private plugin: NovelWriterPlugin;
    private contextManager: ContextManager;
    private aiEngine: AIEngine;
    /** 长任务运行态：仅运行中才拦截关闭（审计 A-14） */
    private running = false;
    private runningGuard = new ModalRunningGuard(() => this.running);

    constructor(app: App, plugin: NovelWriterPlugin) {
        super(app);
        this.plugin = plugin;
        this.contextManager = plugin.ctxManager;
        this.aiEngine = plugin.aiEngine;
    }

    /**
     * onOpen 方法。
     */
    onOpen(): void {
    this.modalEl.addClass('nw-scope');
        this.runningGuard.attach(this, this.app);
        const { contentEl } = this;

        // ═══ v3.4.8: 两层CSS规则 — 见 docs/CSS变量注入与两层规则_全插件避坑指南.md ═══
        const wrapper = contentEl.parentElement as HTMLElement;
        if (wrapper) {
            wrapper.addClass('nw-modal');
        }
        contentEl.empty();
        contentEl.createEl('h2', { text: '🔧 重建章节' });

        const projectSelect = contentEl.createEl('select', { cls: 'nw-select novel-writer-select' });
        const volSelect = contentEl.createEl('select', { cls: 'nw-select novel-writer-select' });
        const startInput = contentEl.createEl('input', {
            type: 'text',
            placeholder: '起始章号',
            cls: 'nw-input novel-writer-input'
        });
        const endInput = contentEl.createEl('input', {
            type: 'text',
            placeholder: '结束章号',
            cls: 'nw-input novel-writer-input'
        });

        const populateProjects = async () => {
            const projects = await this.contextManager.detectProjects();
            if (projects.length === 0) {
                contentEl.createEl('p', { text: '❌ 未找到项目，请先创建新项目' });
                return;
            }

            projects.forEach(project => {
                projectSelect.createEl('option', { value: project, text: project });
            });

            await this.populateVolumes(projectSelect.value, volSelect);

            projectSelect.onchange = async () => {
                await this.populateVolumes(projectSelect.value, volSelect);
            };

            const rebuildButton = contentEl.createEl('button', { text: '开始重建', cls: 'nw-btn nw-btn-primary novel-writer-primary-button' });
            rebuildButton.onclick = async () => {
                const project = projectSelect.value;
                const volume = volSelect.value;
                const startNum = parseInt(startInput.value);
                const endNum = parseInt(endInput.value);

                if (!startNum || !endNum || startNum > endNum) {
                    new Notice('❌ 请输入有效的起止章号', 5000);
                    return;
                }

                await this.rebuild(project, volume, startNum, endNum);
            };
        };

        void populateProjects();
    }

    private async populateVolumes(project: string, selectEl: HTMLSelectElement): Promise<void> {
        selectEl.empty();
        const volDirs: string[] = [];
        for (const f of this.app.vault.getFiles()) {
            // v4.0：卷目录位于 正文/ 与 步骤结果/ 之下
            const m = f.path.match(new RegExp(`${project}/(?:${SUBDIR_BODY_ROOT}|${SUBDIR_STEP_ROOT})/(第\\d+卷)/`));
            if (m && !volDirs.includes(m[1])) volDirs.push(m[1]);
        }
        volDirs.sort((a, b) => {
            const numA = parseInt(a.match(/\d+/)?.[0] || '0');
            const numB = parseInt(b.match(/\d+/)?.[0] || '0');
            return numA - numB;
        });
        if (volDirs.length === 0) {
            selectEl.createEl('option', { value: '', text: '未找到卷目录' });
        } else {
            volDirs.forEach(vol => {
                selectEl.createEl('option', { value: vol, text: vol });
            });
        }
    }

    /**
     * 在路径锁内删除表格中匹配指定章节的数据行（D3-3）。
     *
     * 锁内重新读取文件，避免用重建开始时的旧快照覆盖并发结算/分析追加的行；
     * 表头与分隔行不参与匹配（章节列不会等于表头文字）。
     *
     * @param path - 台账文件路径（伏笔库 / 时间线看板）
     * @param shouldRemove - 按切分后的单元格判断是否删除该行
     */
    /**
     * 重建前备份台账文件（伏笔库/时间线看板），避免删行不可恢复。
     *
     * @param project - 项目路径
     * @param chapNames - 将被清理的章节名（仅用于日志）
     */
    private async backupLedgersBeforeRebuild(project: string, chapNames: readonly string[]): Promise<void> {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const dir = `${project}/_versions/rebuild/${stamp}`;
        for (const path of [pjForeshadowDB(project), pjTimelineBoard(project)]) {
            const file = this.app.vault.getAbstractFileByPath(path);
            if (!(file instanceof TFile)) continue;
            try {
                const content = await this.app.vault.read(file);
                const target = `${dir}/${path.split('/').pop()}`;
                if (!this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir).catch(() => undefined);
                await this.app.vault.create(target, content);
                log.info(`[重建] 已备份台账 ${path} → ${target}（清理 ${chapNames.length} 章行）`);
            } catch (error) {
                log.warn('[重建] 台账备份失败，跳过删行以免不可恢复:', path, error);
                throw error;
            }
        }
    }

    private async removeChapterRows(path: string, shouldRemove: (cols: string[]) => boolean): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) return;
        await withWriteLock(path, async () => {
            const current = await this.app.vault.read(file);
            const next = current.split('\n').filter(line => {
                if (!line.match(/^\|.*\|/)) return true;
                const cols = line.split('|').map(s => s.trim());
                if (cols.length < 2) return true;
                if (cols[0] === '#' || cols[0].includes('---')) return true;
                return !shouldRemove(cols);
            }).join('\n');
            if (next !== current) await this.app.vault.modify(file, next);
        });
    }

    private async rebuild(project: string, volume: string, startNum: number, endNum: number): Promise<void> {
        // v4.0：合并读取 分卷大纲/第N卷_分卷大纲.md（兼容旧单文件）
        const plan = await readMergedVolumeOutline(this.app, project);
        if (!plan || plan.trim().length === 0) {
            new Notice('❌ 未找到分卷大纲', 5000);
            return;
        }

        const rows = this.parseChapRows(plan, volume);
        const volN = parseInt(volume.match(/\d+/)?.[0] || '0');
        const total = endNum - startNum + 1;

        const confirm = await OperationConfirmModal.confirm(this.app, {
            title: t('common.confirmTexts.rebuildChapters.title', { start: startNum, end: endNum, total }),
            description: t('common.confirmTexts.rebuildChapters.desc'),
            warning: t('common.confirmTexts.rebuildChapters.warning'),
            confirmText: t('common.confirm'),
            cancelText: t('common.cancel'),
        });
        if (!confirm) return;

        let mainNotice = progressHandle('rebuild-chapters', `⏳ 正在重建章节: 0/${total}`);
        this.running = true;

        try {
            const chapNames = Array.from({ length: total }, (_, i) => `第${startNum + i}章`);
            // 重建前先备份伏笔库/时间线看板：下面会按章删行，失败即中止，
            // 旧实现备份函数存在但从未调用，删掉的行不可恢复。
            try {
                await this.backupLedgersBeforeRebuild(project, chapNames);
            } catch (e) {
                mainNotice.hide();
                this.running = false;
                showErrorNotice(t('common.confirmTexts.rebuildChapters.backupFailed', {
                    error: e instanceof Error ? e.message : String(e),
                }), { timeout: 8000 });
                return;
            }
            // D3-3（维度② r3）：伏笔库/时间线看板与结算、分析报告是同一写域，
            // 必须在同一路径锁内「重读 → 过滤 → 写回」，否则重建期间的并发追加会被旧快照覆盖。
            await this.removeChapterRows(
                pjForeshadowDB(project),
                (cols) => cols.length >= 4 && chapNames.includes(cols[3].trim()),
            );
            await this.removeChapterRows(
                pjTimelineBoard(project),
                (cols) => cols.length >= 2 && chapNames.includes(cols[1].trim()),
            );
        // silent-ok: 清理失败仅留冗余文件，下次重建重试
        } catch (e) { log.warn('清理伏笔/时间线失败:', e); }

        const templateService = this.plugin.engineRegistry.get(ENGINE_NAMES.TEMPLATE_SERVICE);

        let done = 0;
        let preserved = 0;
        // U7（技术审计）：批量单项失败此前仅写日志用户不可见，收集失败清单供结束汇总
        const failures: string[] = [];
        for (let n = startNum; n <= endNum; n++) {
            const chapName = `第${n}章`;
            const bodyDir = pjBodyDir(project, volN);
            const stepDir = pjStepDir(project, volN, n);

            const vars = {
                project,
                volume,
                chapterName: chapName,
                chapterNumber: n,
            };

            mainNotice.hide();
            mainNotice = progressHandle('rebuild-chapters', `⏳ 正在重建: ${chapName}（${done}/${total}）`);

            try {
                await mkdirp(this.app, bodyDir);
                await mkdirp(this.app, stepDir);

                const stepFolder = this.app.vault.getAbstractFileByPath(stepDir);
                if (stepFolder instanceof TFolder) {
                    await normalizeChapterFiles(this.app, stepFolder, chapName);
                }

                const row = rows?.find(r => r.num === n);

                // 按章号精确找本卷本章正文：旧实现用 findChapterFile(bodyDir)，
                // 文件名不匹配时走 frontmatter 兜底，会返回同卷第一章，
                // 导致后续空章被误判「正文已保留」甚至改错章的 status。
                const bodyFile = findBodyFileByChapterNum(this.app.vault.getFiles(), `${bodyDir}/`, n, chapName) ?? null;
                let bodyExists = false;
                if (bodyFile) {
                    const bodyContent = await this.app.vault.read(bodyFile);
                    const bodyBody = bodyContent.replace(/^---[\s\S]*?---/, '').trim();
                    const hasWrittenStatus = isWrittenOrSettledStatus(readFrontmatterStatus(bodyContent));
                    if (hasWrittenStatus) {
                        bodyExists = true;
                        preserved++;
                    } else if (bodyBody.length > 500) {
                        bodyExists = true;
                        preserved++;
                        // 有实质内容但无完稿标记 → 设 draft 状态（协同写作逻辑一致）
                        await new ObsidianFrontmatter(this.app).processFrontmatter(bodyFile, (fm) => {
                            if (!fm['status'] || fm['status'] === 'pending' || fm['status'] === 'draft') {
                                fm['status'] = 'draft';
                            }
                        });
                    }
                }
                if (!bodyExists) {
                    const bodyContent = await templateService.getBodyTemplate(vars);
                    const bodyPath = pjBodyFile(project, volN, n);
                    if (!this.app.vault.getAbstractFileByPath(bodyPath)) {
                        await this.app.vault.create(bodyPath, bodyContent);
                    }
                }

                const stepFolderForInfo = stepFolder instanceof TFolder ? stepFolder : null;
                const infoFile = stepFolderForInfo ? getChapterFile(stepFolderForInfo, CHAPTER_FILE_TYPES.infoPlan) : null;
                let infoExists = false;
                if (infoFile) {
                    const infoContent = await this.app.vault.read(infoFile);
                    const infoBody = infoContent.replace(/^---[\s\S]*?---/, '').trim();
                    if (infoBody.length > 150) infoExists = true;
                }
                if (!infoExists) {
                    const infoContent = await templateService.getInfoPlanTemplate(vars);
                    const infoPath = `${stepDir}/${getChapterFileName(chapName, CHAPTER_FILE_TYPES.infoPlan)}`;
                    const existingInfo = this.app.vault.getAbstractFileByPath(infoPath);
                    if (existingInfo instanceof TFile) {
                        await this.app.vault.modify(existingInfo, infoContent);
                    } else if (!existingInfo) {
                        await this.app.vault.create(infoPath, infoContent);
                    }
                }

                const outlineFile = stepFolderForInfo ? getChapterFile(stepFolderForInfo, CHAPTER_FILE_TYPES.outline) : null;
                let outlineExists = false;
                if (outlineFile) {
                    const outlineContent = await this.app.vault.read(outlineFile);
                    const outlineBody = outlineContent.replace(/^---[\s\S]*?---/, '').trim();
                    // 2026-11-28 修真实缺陷：此处原为内联判定
                    //   outlineBody.includes('（待 auto_writer') || includes('（待定）') || length < 100
                    // `length < 100` 正是 `shared/rebuild-guard.ts` 文件头明确要废弃的启发式
                    // ——它会把用户手写的短大纲当骨架整篇覆盖。且内联版只认 2 个占位符，
                    // 而 guard 认 8 个（含「请填写」「本节待补充」等）。
                    // guard 模块此前只有一句副作用空 import，从未被调用。
                    const isSkeleton = isRebuildableSkeleton(outlineBody);
                    if (!isSkeleton) outlineExists = true;
                }
                if (!outlineExists) {
                    let outlineContent = await templateService.getOutlineTemplate(vars);
                    if (row?.conflict) {
                        outlineContent = outlineContent.replace('> 钩子内容：', `> 核心冲突：${row.conflict}\n\n> 钩子内容：`);
                    }
                    const outlinePath = `${stepDir}/${getChapterFileName(chapName, CHAPTER_FILE_TYPES.outline)}`;
                    const existingOutline = this.app.vault.getAbstractFileByPath(outlinePath);
                    if (existingOutline instanceof TFile) {
                        await this.app.vault.modify(existingOutline, outlineContent);
                    } else if (!existingOutline) {
                        await this.app.vault.create(outlinePath, outlineContent);
                    }
                }

                done++;
                showSuccessNotice(`${chapName}完成（${done}/${total}）${bodyExists ? '〔正文已保留〕' : ''}`, { timeout: 5000 });
            } catch (e) {
                log.warn('重建失败:', chapName, e);
                failures.push(chapName);
            }
        }

        this.running = false;
        mainNotice.hide();
        // U7：失败项汇总反馈（截取前 5 个避免 Notice 过长，完整原因见控制台日志）
        if (failures.length > 0) {
            showWarningNotice(`成功 ${done}/${total} 章，失败 ${failures.length} 章（${failures.slice(0, 5).join('、')}${failures.length > 5 ? ' 等' : ''}），原因详见控制台`, { title: '重建完成', timeout: 10000 });
        } else {
            showSuccessNotice(`${done}/${total} 章${preserved > 0 ? `（保留 ${preserved} 章已有正文）` : ''}`, { title: '重建完成', timeout: 8000 });
        }
        this.close();
    }

    private parseChapRows(plan: string, volName: string): { num: number; name: string; conflict: string }[] | null {
        const vs = plan.match(new RegExp(`### ${volName}[\\s\\S]*?(?=### 第\\d+卷|$)`))?.[0] || '';
        const rows: { num: number; name: string; conflict: string }[] = [];
        const lines = vs.split('\n');
        let inTable = false;

        for (const l of lines) {
            if (l.trim() === '| 章号 | 核心冲突 |') {
                inTable = true;
                continue;
            }
            if (inTable && l.match(/^\|.*\|/)) {
                if (l.includes('---')) continue;
                const c = l.split('|').map(s => s.trim()).filter(Boolean);
                if (c.length >= 1 && (c[0] === '...' || c[0] === '…')) continue;
                if (c.length >= 1 && /^\d+$/.test(c[0])) {
                    rows.push({ num: parseInt(c[0]), name: '', conflict: (c.length >= 2 ? c[1] : '') || '' });
                }
            }
            if (inTable && l.startsWith('#')) break;
        }

        return rows.length ? rows : null;
    }

    /**
     * onClose 方法。
     */
    onClose(): void {
        this.running = false;
        const { contentEl } = this;
        contentEl.empty();
    }
}
