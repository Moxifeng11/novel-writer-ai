/**
 * knowledge-base-modals-logic.test.ts — 知识库弹窗纯逻辑
 *
 * 覆盖从弹窗抽出的分类变更检测、书名校验、题材草稿校验，
 * 以及题材编辑器的技巧分类键表（下拉与只读标签共用）。
 */
import { describe, it, expect } from 'vitest';
import {
    MIN_GENRE_TECHNIQUES,
    detectGenreChanges,
    isValidBookName,
    validateGenreDraft,
} from '@/ui/views/kb-modals-logic';
import { techniqueCategories } from '@/ui/views/knowledge-base-modals';

describe('detectGenreChanges', () => {
    it('undefined 与空串等价，不算改动', () => {
        expect(detectGenreChanges(
            { genreChannel: undefined, primaryGenre: '', primarySubGenre: null as never },
            { genreChannel: '', primaryGenre: '', primarySubGenre: '' },
        )).toEqual({
            channelChanged: false,
            genreChanged: false,
            subGenreChanged: false,
            anyChanged: false,
        });
    });

    it('任一字段变化都置 anyChanged', () => {
        const result = detectGenreChanges(
            { genreChannel: 'male', primaryGenre: '都市', primarySubGenre: '异能' },
            { genreChannel: 'male', primaryGenre: '都市', primarySubGenre: '修真' },
        );
        expect(result.channelChanged).toBe(false);
        expect(result.genreChanged).toBe(false);
        expect(result.subGenreChanged).toBe(true);
        expect(result.anyChanged).toBe(true);
    });
});

describe('isValidBookName', () => {
    it('空白名不通过，前后空格不算有效字符', () => {
        expect(isValidBookName('')).toBe(false);
        expect(isValidBookName('   ')).toBe(false);
        expect(isValidBookName(undefined)).toBe(false);
        expect(isValidBookName(' 书A ')).toBe(true);
    });
});

describe('validateGenreDraft', () => {
    const techniques = Array.from({ length: MIN_GENRE_TECHNIQUES }, (_, i) => ({ name: `技巧${i + 1}` }));

    it('完整草稿通过', () => {
        expect(validateGenreDraft({ name: '都市异能', category: 'male', techniques })).toEqual({ ok: true });
    });

    it('缺书名/缺渠道分别返回结构化错误码', () => {
        expect(validateGenreDraft({ name: '  ', category: 'male', techniques }))
            .toEqual({ ok: false, code: 'needName' });
        expect(validateGenreDraft({ name: '都市异能', category: '', techniques }))
            .toEqual({ ok: false, code: 'needChannel' });
    });

    it('技巧少于 5 条拒绝', () => {
        expect(validateGenreDraft({ name: '都市异能', category: 'male', techniques: techniques.slice(0, 4) }))
            .toEqual({ ok: false, code: 'needTechniques' });
    });

    it('技巧名为空返回 0 基下标（界面展示时 +1）', () => {
        const withEmpty = techniques.map((item, i) => (i === 2 ? { name: '   ' } : item));
        expect(validateGenreDraft({ name: '都市异能', category: 'male', techniques: withEmpty }))
            .toEqual({ ok: false, code: 'techniqueNameRequired', index: 2 });
    });
});

describe('techniqueCategories', () => {
    it('覆盖 7 类技巧且标签已本地化（不是键名）', () => {
        const categories = techniqueCategories();
        expect(categories.map((item) => item.value)).toEqual([
            'structure', 'cool_point', 'emotion', 'rhythm', 'genre', 'style', 'foreshadow',
        ]);
        for (const item of categories) {
            expect(item.label.length).toBeGreaterThan(0);
            expect(item.label).not.toContain('knowledgebase.');
        }
    });
});
