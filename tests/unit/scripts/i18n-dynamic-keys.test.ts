/**
 * i18n-dynamic-keys.test.ts — labelKey/descKey 动态键提取与资源校验
 *
 * 2026-11-30 线上缺陷：fingerprint.view.v1dim.* 前缀写错，t(labelKey)
 * 只显示键名，check:i18n 的 t('literal') 扫描抓不到。本测试锁提取口径：
 * 只认 i18n 属性名白名单 + 必须含点，数据键/无点值不得误报。
 */
import { describe, expect, it } from 'vitest';
import {
    I18N_KEY_OWNERS,
    extractDynamicI18nKeys,
    extractTemplateI18nKeys,
    extractTernaryI18nKeys,
    matchesTemplateKey,
    findUnknownDynamicKeys,
} from '../../../scripts/lib/i18n-dynamic-keys.mjs';

describe('extractDynamicI18nKeys', () => {
    it('提取 labelKey/descKey/nameKey 等含点键', () => {
        const src = [
            "const a = { labelKey: 'fingerprint.v1dim.sentenceRhythm' };",
            "const b = { descKey: \"settings.writing.bodyConfirmDesc\", nameKey: 'knowledgebase.view.title' };",
            "const c = { hintKey: 'cowrite.save.emptyBody' };",
        ].join('\n');
        expect(extractDynamicI18nKeys(src)).toEqual([
            { owner: 'labelKey', key: 'fingerprint.v1dim.sentenceRhythm' },
            { owner: 'descKey', key: 'settings.writing.bodyConfirmDesc' },
            { owner: 'nameKey', key: 'knowledgebase.view.title' },
            { owner: 'hintKey', key: 'cowrite.save.emptyBody' },
        ]);
    });

    it('忽略无点值、非白名单属性与普通数据键', () => {
        const src = [
            "const a = { labelKey: 'noDotsHere' };",
            "const b = { entityStatus: 'entityStatus' };",
            "const c = { key: 'fingerprint.v1dim.rhetoric' };",
            "const d = { labelKey: 123 };",
        ].join('\n');
        expect(extractDynamicI18nKeys(src)).toEqual([]);
    });

    it('属性名白名单覆盖常见 i18n 字段', () => {
        for (const owner of ['labelKey', 'descKey', 'unitKey', 'pluralKey', 'ariaKey', 'i18nKey']) {
            expect(I18N_KEY_OWNERS).toContain(owner);
        }
    });
});

describe('findUnknownDynamicKeys', () => {
    const known = new Set(['fingerprint.v1dim.rhetoric', 'settings.writing.bodyConfirmDesc']);

    it('存在的键不报，缺失的键带文件/属性名返回', () => {
        const files = [
            {
                path: 'ui/a.ts',
                source: "const x = { labelKey: 'fingerprint.v1dim.rhetoric', descKey: 'settings.writing.bodyConfirmDesc' };",
            },
            {
                path: 'ui/b.ts',
                source: "const y = { labelKey: 'fingerprint.view.v1dim.wrong' };",
            },
        ];
        expect(findUnknownDynamicKeys(files, known)).toEqual([
            { path: 'ui/b.ts', owner: 'labelKey', key: 'fingerprint.view.v1dim.wrong' },
        ]);
    });
});

describe('模板/三元动态键', () => {
    it('模板字面量保留全部片段（支持多个占位符）', () => {
        const src = 't(`story.structure.${id}.stage.${index}.name`)';
        expect(extractTemplateI18nKeys(src)).toEqual([
            { parts: ['story.structure.', '.stage.', '.name'], raw: 'story.structure.${id}.stage.${index}.name' },
        ]);
    });

    it('matchesTemplateKey 按首/尾/中间片段顺序匹配', () => {
        const parts = ['story.structure.', '.stage.', '.name'];
        expect(matchesTemplateKey('story.structure.qichengzhuanhe.stage.0.name', parts)).toBe(true);
        expect(matchesTemplateKey('story.structure.qichengzhuanhe.stage.0.purpose', parts)).toBe(false);
        expect(matchesTemplateKey('other.structure.qichengzhuanhe.stage.0.name', parts)).toBe(false);
    });

    it('三元表达式提取两个字面量键', () => {
        const src = "t(pending ? 'fullwriter.selector.cardNextPending' : 'fullwriter.selector.cardNextLatest')";
        expect(extractTernaryI18nKeys(src)).toEqual([
            'fullwriter.selector.cardNextPending',
            'fullwriter.selector.cardNextLatest',
        ]);
        expect(extractTernaryI18nKeys("t('static.key')")).toEqual([]);
    });
});
