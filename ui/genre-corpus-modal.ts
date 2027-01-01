/**
 * genre-corpus-modal.ts — 题材语料管理弹窗（AR77 缺陷 360）
 *
 * ## 为什么需要
 *
 * 题材语料分三层（357）：builtin（内置种子）< learned（LLM 从拆解中学到）< user（用户手改）。
 * 此前用户只能手改 `写作知识库/_config/genre-corpus-overrides.json`——
 * 「维护成本推给用户」。本弹窗把三层**看得见、改得了、撤得掉**：
 *
 * - 列出全部题材（10 套），选中一个看它的 5 张子表（种族/境界/势力/器物/功法）；
 * - 每条标出来源徽章：`内置` / `学习`（带书名+次数）/ `用户`；
 * - **新增** user 条目（名字 + 类别）→ 写 `user` 层；
 * - **撤销** learned 条目（一键删掉学到的词）→ 写 `learned` 层；
 * - 删除 user 条目。
 *
 * 保存后同步 `GenreCorpusRegistry.setOverrides`，后续拆解/写作立即生效。
 */

import { App, Modal, Notice, Setting } from 'obsidian';
import type NovelWriterPlugin from '@/main';
import { GenreCorpusRegistry } from '@/engine/genre/genre-corpus/genre-corpus-registry';
import type { GenreCorpus, GenreCorpusEntry } from '@/engine/genre/genre-corpus/corpus-types';
import {
    applyUserCorpusEdit,
    loadCorpusOverrides,
    saveCorpusOverrides,
    undoLearnedCorpusEntry,
    type GenreCorpusBuckets,
    type GenreCorpusOverridesFile,
    type LearnedCorpusCandidate,
} from '@/engine/genre/genre-corpus/genre-corpus-learner';
import { kbGenreCorpusOverridesFile } from '@/shared/paths';
import { createLogger } from '@/shared/logger';
import { t } from '@/i18n';

const log = createLogger('GenreCorpusModal');

/** 子表元信息（顺序即展示顺序） */
const KIND_META: Array<{ field: keyof GenreCorpusBuckets; kind: LearnedCorpusCandidate['kind']; labelKey: string }> = [
    { field: 'races', kind: 'race', labelKey: 'knowledgebase.genreCorpus.kindRace' },
    { field: 'powerTiers', kind: 'powerTier', labelKey: 'knowledgebase.genreCorpus.kindPowerTier' },
    { field: 'factions', kind: 'faction', labelKey: 'knowledgebase.genreCorpus.kindFaction' },
    { field: 'artifacts', kind: 'artifact', labelKey: 'knowledgebase.genreCorpus.kindArtifact' },
    { field: 'techniques', kind: 'technique', labelKey: 'knowledgebase.genreCorpus.kindTechnique' },
];

/**
 * 题材语料管理弹窗。
 */
export class GenreCorpusModal extends Modal {
    private genreId = '';
    private overrides: GenreCorpusOverridesFile = { version: 1, updatedAt: 0, learned: {}, user: {}, lastLearnedAt: {} };
    private body: HTMLElement | null = null;
    private newName = '';
    private newKind: LearnedCorpusCandidate['kind'] = 'race';
    private busy = false;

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

    /** 打开弹窗：加载覆盖层并渲染 */
    onOpen(): void {
        // 2027-01-01：补 nw-scope/nw-modal —— 全插件统一 Modal 命名空间（尺寸/圆角/主题变量），
        // 旧实现只在 contentEl 挂私有类 → 尺寸退化为 Obsidian 默认 560px 且无 nw-modal 样式。
        this.modalEl.addClass('nw-scope', 'nw-modal');
        this.contentEl.addClass('nw-genre-corpus-modal');
        this.contentEl.createEl('h2', { text: t('knowledgebase.genreCorpus.title') });
        this.contentEl.createEl('p', {
            text: t('knowledgebase.genreCorpus.desc'),
            cls: 'setting-item-description',
        });
        this.body = this.contentEl.createDiv({ cls: 'nw-genre-corpus-body' });
        void this.reload();
    }

    /** 关闭时清理 */
    onClose(): void {
        this.contentEl.empty();
    }

    private getAdapter() {
        return this.app.vault.adapter;
    }

    private async reload(): Promise<void> {
        try {
            const path = kbGenreCorpusOverridesFile();
            const overrides = await loadCorpusOverrides(
                async (p: string) => {
                    if (!(await this.getAdapter().exists(p))) return null;
                    return await this.getAdapter().read(p);
                },
                path,
            );
            this.overrides = overrides;
            const registry = GenreCorpusRegistry.getInstance();
            registry.setOverrides(overrides.learned, overrides.user);
            const ids = registry.listGenreIds();
            if (!this.genreId || !ids.includes(this.genreId)) this.genreId = ids[0] ?? '';
            this.render();
        } catch (e) {
            log.warn('[GenreCorpusModal] failed to load corpus overrides:', e);
            new Notice(t('knowledgebase.genreCorpus.loadFailed'));
        }
    }

    private async persist(next: GenreCorpusOverridesFile): Promise<boolean> {
        const path = kbGenreCorpusOverridesFile();
        const writeText = async (p: string, content: string): Promise<void> => {
            const dir = p.split('/').slice(0, -1).join('/');
            await this.getAdapter().mkdir(dir).catch(() => undefined);
            await this.getAdapter().write(p, content); // write-entry-allow: 题材语料覆盖层是 _config 下的 JSON 配置（索引外派生数据，非用户可见 Markdown）
        };
        const ok = await saveCorpusOverrides(writeText, path, next);
        if (ok) {
            this.overrides = { ...next };
            GenreCorpusRegistry.getInstance().setOverrides(next.learned, next.user);
        }
        return ok;
    }

    private render(): void {
        const body = this.body;
        if (!body) return;
        body.empty();
        const registry = GenreCorpusRegistry.getInstance();
        const ids = registry.listGenreIds();

        new Setting(body)
            .setName(t('knowledgebase.genreCorpus.genre'))
            .setDesc(t('knowledgebase.genreCorpus.genreDesc'))
            .addDropdown((dd) => {
                for (const id of ids) {
                    const c = registry.getCorpus(id);
                    dd.addOption(id, c ? `${c.displayName}（${id}）` : id);
                }
                dd.setValue(this.genreId);
                dd.onChange((value) => {
                    this.genreId = value;
                    this.render();
                });
            });

        const corpus: GenreCorpus | undefined = registry.getCorpus(this.genreId);
        if (!corpus) return;

        const learned = this.overrides.learned[this.genreId] ?? {};
        const user = this.overrides.user[this.genreId] ?? {};
        const countOf = (b: Partial<GenreCorpusBuckets> | undefined): number =>
            KIND_META.reduce((n, k) => n + (b?.[k.field]?.length ?? 0), 0);
        // 2027-01-01：节流键改为 `genreId::bookId`（每本书每题材各学一次）；
        // 看板显示该题材最近一次学习时间（取所有 book 键/旧 genreId 键中最大者）。
        const lastMap = this.overrides.lastLearnedAt ?? {};
        let last: number | undefined;
        for (const [k, v] of Object.entries(lastMap)) {
            if (typeof v !== 'number' || !Number.isFinite(v)) continue;
            if (k === this.genreId || k.startsWith(`${this.genreId}::`)) {
                if (last === undefined || v > last) last = v;
            }
        }
        body.createEl('p', {
            text: t('knowledgebase.genreCorpus.stats', {
                learned: countOf(learned),
                user: countOf(user),
                last: last
                    ? t('knowledgebase.genreCorpus.lastLearned', { time: new Date(last).toLocaleString() })
                    : t('knowledgebase.genreCorpus.neverLearned'),
            }),
            cls: 'setting-item-description',
        });

        const addRow = body.createDiv({ cls: 'nw-genre-corpus-add' });
        new Setting(addRow)
            .setName(t('knowledgebase.genreCorpus.addTitle'))
            .setDesc(t('knowledgebase.genreCorpus.addDesc'))
            .addText((text) => {
                text.setPlaceholder(t('knowledgebase.genreCorpus.addPlaceholder'))
                    .setValue(this.newName)
                    .onChange((v) => { this.newName = v; });
            })
            .addDropdown((dd) => {
                for (const k of KIND_META) dd.addOption(k.kind, t(k.labelKey));
                dd.setValue(this.newKind);
                dd.onChange((v) => { this.newKind = v as LearnedCorpusCandidate['kind']; });
            })
            .addButton((btn) => btn.setButtonText(t('knowledgebase.genreCorpus.addButton')).onClick(() => { void this.addUserEntry(); }));

        for (const meta of KIND_META) {
            const entries: GenreCorpusEntry[] = corpus[meta.field] ?? [];
            const section = body.createDiv({ cls: 'nw-genre-corpus-section' });
            section.createEl('h3', { text: `${t(meta.labelKey)}（${entries.length}）` });
            const listEl = section.createDiv({ cls: 'nw-genre-corpus-list' });
            if (entries.length === 0) {
                listEl.createSpan({ text: t('knowledgebase.genreCorpus.none'), cls: 'setting-item-description' });
                continue;
            }
            for (const e of entries) {
                const row = listEl.createDiv({ cls: 'nw-genre-corpus-row' });
                const source = e.source ?? 'builtin';
                const badge = source === 'user'
                    ? t('knowledgebase.genreCorpus.badgeUser')
                    : source === 'learned'
                        ? t('knowledgebase.genreCorpus.badgeLearned')
                        : t('knowledgebase.genreCorpus.badgeBuiltin');
                const extra = source === 'learned' && e.fromBook
                    ? t('knowledgebase.genreCorpus.learnedExtra', { book: e.fromBook, count: e.count ?? 0 })
                    : '';
                row.createSpan({ text: `${e.name}${extra}` });
                row.createSpan({ text: `[${badge}]`, cls: `nw-genre-corpus-badge nw-genre-corpus-badge-${source}` });
                if (source === 'user') {
                    const del = row.createEl('button', { text: t('knowledgebase.genreCorpus.deleteButton') });
                    del.addEventListener('click', () => { void this.removeUserEntry(meta.kind, e.name); });
                } else if (source === 'learned') {
                    const undo = row.createEl('button', { text: t('knowledgebase.genreCorpus.undoButton') });
                    undo.addEventListener('click', () => { void this.undoLearned(meta.kind, e.name); });
                }
            }
        }
    }

    private async addUserEntry(): Promise<void> {
        if (this.busy) return;
        const name = this.newName.trim();
        if (name.length < 2) {
            new Notice(t('knowledgebase.genreCorpus.tooShort'));
            return;
        }
        this.busy = true;
        try {
            const curUser = this.overrides.user[this.genreId] ?? {};
            const nextUser = applyUserCorpusEdit(curUser, { kind: this.newKind, op: 'add', name });
            const ok = await this.persist({
                ...this.overrides,
                user: { ...this.overrides.user, [this.genreId]: nextUser },
            });
            if (ok) {
                this.newName = '';
                new Notice(t('knowledgebase.genreCorpus.added', { name }));
                this.render();
            } else {
                new Notice(t('knowledgebase.genreCorpus.saveFailed'));
            }
        } finally {
            this.busy = false;
        }
    }

    private async removeUserEntry(kind: LearnedCorpusCandidate['kind'], name: string): Promise<void> {
        if (this.busy) return;
        this.busy = true;
        try {
            const curUser = this.overrides.user[this.genreId] ?? {};
            const nextUser = applyUserCorpusEdit(curUser, { kind, op: 'remove', name });
            const ok = await this.persist({
                ...this.overrides,
                user: { ...this.overrides.user, [this.genreId]: nextUser },
            });
            if (ok) {
                new Notice(t('knowledgebase.genreCorpus.removed', { name }));
                this.render();
            }
        } finally {
            this.busy = false;
        }
    }

    private async undoLearned(kind: LearnedCorpusCandidate['kind'], name: string): Promise<void> {
        if (this.busy) return;
        this.busy = true;
        try {
            const nextLearned = undoLearnedCorpusEntry(this.overrides.learned, this.genreId, kind, name);
            // 2027-01-01 审计备注：撤销学到的词后清掉该题材的节流时间戳，
            // 否则 12h 窗口内同书同题材重拆无法把被撤销的词重新学回来。
            const nextLast: Record<string, number> = {};
            for (const [k, v] of Object.entries(this.overrides.lastLearnedAt ?? {})) {
                if (k === this.genreId || k.startsWith(`${this.genreId}::`)) continue;
                nextLast[k] = v;
            }
            const ok = await this.persist({ ...this.overrides, learned: nextLearned, lastLearnedAt: nextLast });
            if (ok) {
                new Notice(t('knowledgebase.genreCorpus.undone', { name }));
                this.render();
            }
        } finally {
            this.busy = false;
        }
    }
}
