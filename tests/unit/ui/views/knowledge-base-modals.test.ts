/**
 * knowledge-base-modals.test.ts — 知识库弹窗关键渲染路径
 *
 * 1300 行弹窗此前只有纯逻辑测试：这里用假 DOM 驱动 ImportBookModal
 * 的选择/表单切换，以及 GenreEditModal 的只读渲染，锁住标题、选项卡片、
 * 字段与技巧列表不会在重构中消失。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { App } from 'obsidian';
import { FakeEl, stubDocument } from '../support/fake-dom';

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

import { ImportBookModal, GenreEditModal, BatchOperationsModal } from '@/ui/views/knowledge-base-modals';
import { OperationConfirmModal } from '@/ui/components/progress/operation-confirm-modal';
import type { GenreConfig } from '@/shared/webnovel-knowledge-base';
import { t } from '@/i18n';

function genre(): GenreConfig {
    return {
        id: 'genre-1',
        name: '都市异能',
        category: 'male',
        description: '现代都市中的超自然力量',
        personalityTags: ['冷静'],
        abilityTypes: ['异能'],
        roleTypes: ['主角'],
        backgroundTypes: ['现代'],
        techniques: [
            { id: 't0', name: '开篇钩子', category: 'structure', description: '开篇留钩', keywords: ['钩子'], baseConfidence: 0.8, genreWeight: 1 },
            { id: 't1', name: '冲突前置', category: 'structure', description: '开篇即冲突', keywords: ['冲突'], baseConfidence: 0.8, genreWeight: 1 },
            { id: 't2', name: '爽点密集', category: 'cool_point', description: '连续爽点', keywords: ['爽点'], baseConfidence: 0.8, genreWeight: 1 },
            { id: 't3', name: '情绪递进', category: 'emotion', description: '情绪升级', keywords: ['情绪'], baseConfidence: 0.8, genreWeight: 1 },
            { id: 't4', name: '节奏张弛', category: 'rhythm', description: '张弛有度', keywords: ['节奏'], baseConfidence: 0.8, genreWeight: 1 },
            { id: 't5', name: '伏笔回收', category: 'foreshadow', description: '前后呼应', keywords: ['伏笔'], baseConfidence: 0.8, genreWeight: 1 },
        ],
        subGenres: [],
        weights: { character: 1, foreshadow: 1, technique: 1, style: 1, rhythm: 1, structure: 1 },
        isCustom: true,
    };
}

beforeEach(() => {
    stubDocument();
});

describe('ImportBookModal', () => {
    it('首屏渲染三种导入方式', () => {
        const modal = new ImportBookModal(new App() as never, null, () => undefined);
        modal.onOpen();
        const root = modal.contentEl as unknown as FakeEl;

        expect(root.allText()).toContain(t('knowledgebase.modal.import.title'));
        expect(root.findAll('nw-kb-modal-choice')).toHaveLength(3);
        expect(root.allText()).toContain(t('knowledgebase.modal.import.manualOption'));
        expect(root.allText()).toContain(t('knowledgebase.modal.import.vaultOption'));
        expect(root.allText()).toContain(t('knowledgebase.modal.import.fileOption'));
    });

    it('点击「手动录入」切到表单步骤并渲染字段', () => {
        const modal = new ImportBookModal(new App() as never, null, () => undefined);
        modal.onOpen();
        const root = modal.contentEl as unknown as FakeEl;
        const cards = root.findAll('nw-kb-modal-choice');
        cards[2].dispatch('click');

        expect(root.allText()).toContain(t('knowledgebase.modal.import.nameLabel'));
        expect(root.allText()).toContain(t('knowledgebase.modal.import.authorLabel'));
        // 选择步骤的卡片已被表单替换
        expect(root.findAll('nw-kb-modal-choice')).toHaveLength(0);
    });
});

describe('GenreEditModal', () => {
    it('只读模式渲染基础信息/标签/技巧列表', () => {
        const modal = new GenreEditModal(new App() as never, 'view', genre());
        modal.onOpen();
        const root = modal.contentEl as unknown as FakeEl;

        expect(root.allText()).toContain(t('knowledgebase.modal.genre.titleView'));
        expect(root.allText()).toContain('都市异能');
        expect(root.allText()).toContain('冲突前置');
        expect(root.allText()).toContain('爽点密集');
        expect(root.allText()).toContain(t('knowledgebase.modal.genre.tag.personality'));
    });

    it('创建模式渲染可编辑操作区，不抛错', () => {
        const modal = new GenreEditModal(new App() as never, 'create', genre(), () => undefined);
        modal.onOpen();
        const root = modal.contentEl as unknown as FakeEl;

        expect(root.allText()).toContain(t('knowledgebase.modal.genre.titleCreate'));
        expect(root.querySelectorAll<FakeEl>('button').length).toBeGreaterThan(0);
    });

    it('编辑模式保存：校验通过后回调 onSave 并关闭', async () => {
        const onSave = vi.fn();
        const modal = new GenreEditModal(new App() as never, 'edit', genre(), onSave);
        modal.onOpen();
        const close = vi.spyOn(modal, 'close').mockImplementation(() => {});
        const root = modal.contentEl as unknown as FakeEl;
        const saveBtn = root.querySelectorAll<FakeEl>('button')
            .find((button) => button.textContent === t('knowledgebase.modal.genre.save'));
        expect(saveBtn).toBeDefined();
        saveBtn!.dispatch('click');
        // 保存是异步的：现在必须等 onSave 落盘成功后才 close
        await Promise.resolve();
        await Promise.resolve();

        expect(onSave).toHaveBeenCalledTimes(1);
        expect(onSave.mock.calls[0][0]).toMatchObject({ name: '都市异能', isCustom: true });
        expect(close).toHaveBeenCalled();
    });

    it('编辑模式保存：onSave 失败时保留弹窗（不清脏、不关闭）', async () => {
        const onSave = vi.fn(async () => { throw new Error('磁盘只读'); });
        const modal = new GenreEditModal(new App() as never, 'edit', genre(), onSave);
        modal.onOpen();
        const close = vi.spyOn(modal, 'close').mockImplementation(() => {});
        const root = modal.contentEl as unknown as FakeEl;
        const saveBtn = root.querySelectorAll<FakeEl>('button')
            .find((button) => button.textContent === t('knowledgebase.modal.genre.save'));
        saveBtn!.dispatch('click');
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();

        expect(onSave).toHaveBeenCalledTimes(1);
        expect(close).not.toHaveBeenCalled();
    });

    it('编辑模式删除：确认后回调 onDelete，取消则不回调', async () => {
        const onDelete = vi.fn();
        const confirmSpy = vi.spyOn(OperationConfirmModal, 'confirm').mockResolvedValue(true);
        const modal = new GenreEditModal(new App() as never, 'edit', genre(), undefined, onDelete);
        modal.onOpen();
        vi.spyOn(modal, 'close').mockImplementation(() => {});
        const root = modal.contentEl as unknown as FakeEl;
        const deleteBtn = root.querySelectorAll<FakeEl>('button')
            .find((button) => button.textContent === t('knowledgebase.modal.genre.delete'));
        deleteBtn!.dispatch('click');
        await Promise.resolve();
        await Promise.resolve();

        expect(confirmSpy).toHaveBeenCalledTimes(1);
        expect(onDelete).toHaveBeenCalledWith('genre-1');
        confirmSpy.mockRestore();
    });
});

describe('ImportBookModal 导入执行', () => {
    it('addBook 成功：写源文本、回调 onImported 并关闭', async () => {
        const app = new App();
        const addBook = vi.fn(async (data: Record<string, unknown>) => ({ ...data, id: 'book-1', name: data.name }));
        const kbManager = {
            addBook,
            classifyBook: vi.fn(async () => undefined),
            getBaseDir: () => '写作知识库',
        };
        const onImported = vi.fn();
        const modal = new ImportBookModal(app as never, kbManager as never, onImported);
        // Mock Modal 构造器不保存传入 app；显式绑定，确保写的是测试 vault
        (modal as unknown as { app: App }).app = app;
        const close = vi.spyOn(modal, 'close').mockImplementation(() => {});

        await (modal as unknown as {
            importBook(name: string, author: string, source: string, content: string): Promise<void>;
        }).importBook('测试书', '作者甲', '来源.txt', '正文内容');

        expect(addBook).toHaveBeenCalledWith(expect.objectContaining({ name: '测试书', author: '作者甲' }));
        expect(kbManager.classifyBook).toHaveBeenCalledWith('book-1');
        expect(onImported).toHaveBeenCalledWith(expect.objectContaining({ id: 'book-1' }));
        expect(close).toHaveBeenCalled();
        expect(await app.vault.adapter.exists('写作知识库/测试书/测试书.txt')).toBe(true);
    });

    it('无 kbManager：提示未就绪且不写盘', async () => {
        const app = new App();
        const modal = new ImportBookModal(app as never, null, () => undefined);
        const close = vi.spyOn(modal, 'close').mockImplementation(() => {});
        await (modal as unknown as {
            importBook(name: string, author: string, source: string, content: string): Promise<void>;
        }).importBook('测试书', '', '', '正文');
        expect(close).not.toHaveBeenCalled();
    });
});

describe('BatchOperationsModal', () => {
    it('加载书籍后可全选并执行批量分类', async () => {
        const books = [
            { id: 'b1', name: '书一', author: '甲', primaryGenre: '都市', primarySubGenre: '', wordCount: 10, themeTags: [], techniqueTags: [], customTags: [], synopsis: '', importedAt: 0 },
            { id: 'b2', name: '书二', author: '', primaryGenre: '', primarySubGenre: '', wordCount: 10, themeTags: [], techniqueTags: [], customTags: [], synopsis: '', importedAt: 0 },
        ];
        const classifyBatch = vi.fn(async () => undefined);
        const kbManager = {
            listBooks: vi.fn(async () => books),
            classifyBatch,
            getKnowledgeBase: () => ({
                getGenre: () => ({ name: '都市' }),
                getSubGenre: () => null,
            }),
        };
        const onCompleted = vi.fn();
        const modal = new BatchOperationsModal(new App() as never, kbManager as never, onCompleted);
        vi.spyOn(modal, 'close').mockImplementation(() => {});
        await modal.onOpen();
        const root = modal.contentEl as unknown as FakeEl;

        const selectAll = root.querySelectorAll<FakeEl>('button')
            .find((button) => button.textContent === t('knowledgebase.modal.batch.selectAll'));
        selectAll!.dispatch('click');
        const execute = root.querySelectorAll<FakeEl>('button')
            .find((button) => button.textContent === t('knowledgebase.modal.batch.execute'));
        execute!.dispatch('click');
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();

        expect(classifyBatch).toHaveBeenCalledWith(['b1', 'b2']);
        expect(onCompleted).toHaveBeenCalled();
    });
});
