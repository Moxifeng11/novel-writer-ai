/**
 * fact-store-modal.ts — 事实库浏览与编辑视图
 *
 * 事实库是结构化事实的唯一持久源，用户必须能**看见并修正它**：
 * 模型抽错一条事实，若只能改 JSON，等于把维护成本推给用户。
 *
 * 能力：
 *  - 按主体分组浏览（章节/类型/值/有效区间/原文引文）
 *  - 行内编辑值、有效结束章
 *  - 删除单条、标记忽略（保留但排除出第二意见）
 *  - 重建本章（force 重拆）
 *  - **写入前整批校验**：非法数据拒绝写入，绝不把库写坏（复用 fact-store-edit）
 */

import { Modal, Notice, type App } from 'obsidian';
import type NovelWriterPlugin from '@/main';
import { t } from '@/i18n';
import { ObsidianFileSystem } from '@/shared/file-system-port';
import { withWriteLock } from '@/shared/write-lock';
import { pjFactStoreFile } from '@/shared/paths';
import { createFactStore, loadFactStore, saveFactStore, type FactStore } from '@/engine/consistency/fact-store';
import { listProjectIds } from '@/shared/project-catalog';
import { CommandIds } from '@/shared/command-ids';
import type { FactMetadata } from '@/engine/context/knowledge-fact-nodes';
import { removeFact, sameFact, setIgnored, summarizeEditState, updateFact, validateFactList } from './fact-store-edit';
import {
    emptyStateHint,
    formatFactLine,
    formatHeader,
    formatTypeBadge,
    groupBySubject,
} from './fact-store-format';

/** 弹窗内一次编辑意图（保存时在锁内重放到最新库，而不是整表覆盖） */
type FactEditOperation =
    | { kind: 'update'; target: FactMetadata; patch: Parameters<typeof updateFact>[2] }
    | { kind: 'ignore'; target: FactMetadata; ignored: boolean }
    | { kind: 'remove'; target: FactMetadata };

/**
 * 事实库浏览/编辑弹窗。
 */
export class FactStoreModal extends Modal {
    private store: FactStore = createFactStore();
    private project = '';
    private warnings: string[] = [];
    private body: HTMLElement | null = null;

    /**
     * @param app - Obsidian 应用
     * @param plugin - 插件实例
     */
    constructor(
        app: App,
        private plugin: NovelWriterPlugin,
    ) {
        super(app);
    }

    /**
     * 打开时加载并渲染。
     */
    onOpen(): void {
        this.contentEl.addClass('nw-fact-store-modal');
        this.body = this.contentEl.createDiv({ cls: 'nw-fact-store-body' });
        void this.reload();
    }

    /**
     * 重新加载事实库并渲染。
     */
    private async reload(): Promise<void> {
        const body = this.body;
        if (!body) return;
        body.empty();
        this.project = this.resolveProject();
        if (!this.project) {
            body.createEl('p', { text: '请先打开一个项目（项目内任意文件）。' });
            return;
        }
        try {
            const fs = new ObsidianFileSystem(this.app);
            const loaded = await loadFactStore(fs, pjFactStoreFile(this.project));
            if (loaded.status === 'read-failed') {
                this.store = createFactStore();
                this.warnings = [`事实库不可读（${loaded.error ?? '未知错误'}），为避免覆盖已停用编辑`];
            } else {
                this.store = loaded.store;
                this.warnings = [];
            }
        } catch (error) {
            this.store = createFactStore();
            this.warnings = [`事实库读取异常：${error instanceof Error ? error.message : String(error)}`];
        }
        this.renderBody();
    }

    /**
     * 渲染主体内容。
     */
    private renderBody(): void {
        const body = this.body;
        if (!body) return;
        body.empty();
        const stats = summarizeEditState(this.store.facts);
        body.createEl('p', {
            text: `项目：${this.project} ｜ ${formatHeader(this.store.facts)}`
                + (stats.ignored > 0 ? ` ｜ 已忽略 ${stats.ignored} 条` : ''),
        });
        for (const warning of this.warnings) {
            body.createEl('p', { text: `⚠️ ${warning}`, cls: 'nw-fact-warning' });
        }
        if (this.store.facts.length === 0) {
            body.createEl('p', { text: emptyStateHint() });
            body.createEl('p', { text: `文件位置：${pjFactStoreFile(this.project)}`, cls: 'nw-fact-path' });
            return;
        }

        const list = body.createDiv({ cls: 'nw-fact-groups' });
        for (const group of groupBySubject(this.store.facts)) {
            const section = list.createDiv({ cls: 'nw-fact-group' });
            section.createEl('h3', { text: `${group.subject}（${group.facts.length}）` });
            const ul = section.createEl('ul');
            for (const fact of group.facts) this.renderFactRow(ul, fact);
        }
        const footer = body.createDiv({ cls: 'nw-fact-footer' });
        footer.createEl('p', {
            text: `文件位置：${pjFactStoreFile(this.project)}（视图内编辑会直接写入该文件）`,
            cls: 'nw-fact-path',
        });
        const rebuild = footer.createEl('button', { text: '重建本章事实（需某章已选中）' });
        rebuild.addEventListener('click', () => {
            // 只弹「请去别处运行」等于死按钮：这里直接打开真正能按章重拆的质量面板
            this.close();
            void this.plugin.executeCommand?.(CommandIds.QUALITY_DASHBOARD);
        });
    }

    /**
     * 渲染单条事实行（含编辑控件）。
     *
     * @param ul - 列表容器
     * @param fact - 事实
     */
    private renderFactRow(ul: HTMLElement, fact: FactMetadata): void {
        const li = ul.createEl('li', { cls: fact.ignored ? 'nw-fact-ignored' : '' });
        li.createSpan({ text: `第${fact.chapter}章 `, cls: 'nw-fact-chapter' });
        li.createSpan({ text: `[${formatTypeBadge(fact.type)}] `, cls: 'nw-fact-type' });
        li.createSpan({ text: formatFactLine(fact), cls: 'nw-fact-line' });

        const controls = li.createDiv({ cls: 'nw-fact-controls' });
        const valueInput = controls.createEl('input', { type: 'text' });
        valueInput.value = fact.value;
        valueInput.setAttribute('aria-label', '事实值');
        const saveValue = controls.createEl('button', { text: '改值' });
        saveValue.addEventListener('click', () => {
            void this.applyEdit(fact, { value: valueInput.value });
        });

        if (fact.validTo !== null && fact.validTo !== undefined) {
            const endInput = controls.createEl('input', { type: 'text' });
            endInput.value = String(fact.validTo);
            endInput.setAttribute('aria-label', '有效结束章');
            const saveEnd = controls.createEl('button', { text: '改区间' });
            saveEnd.addEventListener('click', () => {
                const parsed = Number(endInput.value);
                void this.applyEdit(fact, { validTo: Number.isFinite(parsed) ? parsed : null });
            });
        }

        const ignoreBtn = controls.createEl('button', { text: fact.ignored ? '恢复' : '忽略' });
        ignoreBtn.addEventListener('click', () => {
            void this.applyOperation({ kind: 'ignore', target: fact, ignored: !fact.ignored });
        });

        const removeBtn = controls.createEl('button', { text: '删除' });
        removeBtn.addEventListener('click', () => {
            void this.applyOperation({ kind: 'remove', target: fact });
        });

        if (fact.quote) {
            li.createDiv({ text: `「${fact.quote.slice(0, 60)}」`, cls: 'nw-fact-quote' });
        }
    }

    /**
     * 应用一次编辑并保存。
     *
     * @param fact - 目标事实
     * @param patch - 修改字段
     */
    private async applyEdit(fact: FactMetadata, patch: Parameters<typeof updateFact>[2]): Promise<void> {
        await this.applyOperation({ kind: 'update', target: fact, patch });
    }

    /**
     * 在路径锁内重读最新库、应用单条编辑意图后再写回。
     *
     * 不能把打开弹窗时的整表快照直接覆盖：结算/拆解可能已在锁内新增本章事实，
     * 整表写回会把这些新事实静默删掉。这里只重放用户这次操作（改值/忽略/删除）。
     *
     * @param op - 编辑操作
     */
    private async applyOperation(op: FactEditOperation): Promise<void> {
        const path = pjFactStoreFile(this.project);
        const fs = new ObsidianFileSystem(this.app);
        try {
            const outcome = await withWriteLock(path, async (): Promise<{
                ok: boolean;
                reason?: string;
                store?: FactStore;
            }> => {
                const latest = await loadFactStore(fs, path);
                if (latest.status === 'read-failed') {
                    return { ok: false, reason: t('factEdit.reasonReadFailed') };
                }
                const exists = latest.store.facts.some(fact => sameFact(fact, op.target));
                if (!exists && op.kind !== 'remove') {
                    return { ok: false, reason: t('factEdit.reasonStaleRow') };
                }
                const facts = op.kind === 'update'
                    ? updateFact(latest.store.facts, op.target, op.patch)
                    : op.kind === 'ignore'
                        ? setIgnored(latest.store.facts, op.target, op.ignored)
                        : removeFact(latest.store.facts, op.target);
                const check = validateFactList(facts);
                if (!check.ok) return { ok: false, reason: check.reason };
                const next: FactStore = { ...latest.store, facts, updatedAt: new Date().toISOString() };
                const saved = await saveFactStore(fs, path, next);
                return saved ? { ok: true, store: next } : { ok: false, reason: t('factEdit.reasonReadOnly') };
            });
            if (!outcome.ok) {
                new Notice(t('factEdit.notSaved', { reason: outcome.reason ?? '' }));
                // 刷新为磁盘最新，避免用户继续在旧视图上重复操作
                await this.reload();
                return;
            }
            this.store = outcome.store ?? this.store;
            new Notice(t('factEdit.saved', { count: summarizeEditState(this.store.facts).active }));
            this.renderBody();
        } catch (error) {
            new Notice(t('factEdit.saveFailed', { error: error instanceof Error ? error.message : String(error) }));
        }
    }

    /**
     * 解析当前项目（无活动文件时回退到唯一项目）。
     *
     * @returns 项目路径或 null
     */
    private resolveProject(): string {
        const direct = this.plugin.getActiveProject();
        if (direct) return direct;
        try {
            const ids = listProjectIds(this.app);
            if (ids.length === 1) return ids[0];
        } catch {
            // silent-ok: 项目列表不可用按「无项目」处理，视图显示引导文案
        }
        return '';
    }

    /**
     * 关闭时清理。
     */
    onClose(): void {
        this.contentEl.empty();
    }
}
