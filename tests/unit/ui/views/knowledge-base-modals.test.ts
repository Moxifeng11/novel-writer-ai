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

import { ImportBookModal, GenreEditModal } from '@/ui/views/knowledge-base-modals';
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
            { id: 't1', name: '冲突前置', category: 'structure', description: '开篇即冲突', keywords: ['冲突'], baseConfidence: 0.8, genreWeight: 1 },
            { id: 't2', name: '爽点密集', category: 'cool_point', description: '连续爽点', keywords: ['爽点'], baseConfidence: 0.8, genreWeight: 1 },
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
});
