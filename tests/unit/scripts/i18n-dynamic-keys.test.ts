/**
 * i18n-dynamic-keys.test.ts — labelKey/descKey 动态键提取与资源校验
 *
 * 2026-11-30 线上缺陷：fingerprint.view.v1dim.* 前缀写错，t(labelKey)
 * 只显示键名，check:i18n 的 t('literal') 扫描抓不到。本测试锁提取口径：
 * 只认 i18n 属性名白名单 + 必须含点，数据键/无点值不得误报。
 *
 * 2026-12-05（P2B）：check:i18n 改为按处分类动态 t()——能静态校验的形态（模板/三元/
 * 常量映射/helper 返回/形参字面量/白名单属性）自动校验，其余必须在调用处写
 * `// i18n-dynamic-ok: 原因` 标注，未分类即门禁失败。本测试锁分类口径与接线。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    I18N_KEY_OWNERS,
    extractDynamicI18nKeys,
    extractTemplateI18nKeys,
    extractTernaryI18nKeys,
    matchesTemplateKey,
    findUnknownDynamicKeys,
    classifyDynamicTCalls,
    extractStringKeyMaps,
    extractReturnedStringLiterals,
    analyzeDynamicTCallSites,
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
describe('classifyDynamicTCalls（动态 t() 形态分类，P2B）', () => {
    const kinds = (source: string) => classifyDynamicTCalls(source).map(site => site.kind);

    it('字面量实参也返回 literal（analyze 里不计数）', () => {
        expect(classifyDynamicTCalls("t('status.ready')")).toEqual([
            expect.objectContaining({ kind: 'literal', text: "'status.ready'" }),
        ]);
    });

    it('模板字面量 → template，保留全部片段', () => {
        const [site] = classifyDynamicTCalls('t(`story.structure.${id}.stage.${i}.name`)');
        expect(site.kind).toBe('template');
        expect(site.parts).toEqual(['story.structure.', '.stage.', '.name']);
    });

    it('三元两分支字面量 → ternary', () => {
        const [site] = classifyDynamicTCalls("t(ok ? 'a.one' : 'a.two')");
        expect(site.kind).toBe('ternary');
        expect(site.keys).toEqual(['a.one', 'a.two']);
    });

    it('白名单属性读取 → owner-attr', () => {
        expect(kinds("t(step.titleKey); t(row.detailKey);")).toEqual(['owner-attr', 'owner-attr']);
    });

    it('常量映射查表 → map-lookup', () => {
        expect(kinds('t(KEYS[state]);')).toEqual(['map-lookup']);
    });

    it('const 别名指向映射查表 → 解析到 map-lookup', () => {
        const src = ["const KEYS = { a: 'x.one' };", 'const key = KEYS[state];', 't(key);'].join('\n');
        expect(kinds(src)).toEqual(['map-lookup']);
    });

    it('helper 调用 → helper-return', () => {
        expect(kinds('t(docTitleKey(kind));')).toEqual(['helper-return']);
    });

    it('函数形参在调用点全是字面量 → param-literals', () => {
        const src = [
            'function tab(labelKey) {',
            '    return t(labelKey);',
            '}',
            "tab('settings.tab.writing');",
            "tab('settings.tab.knowledge');",
        ].join('\n');
        expect(kinds(src)).toEqual(['param-literals']);
    });

    it('hasMessage 守卫之后 → guarded', () => {
        const src = ['if (hasMessage(message.code)) {', '    show(t(message.code));', '}'].join('\n');
        expect(kinds(src)).toEqual(['guarded']);
    });

    it('无守卫无解析的变量 → unresolved', () => {
        expect(kinds('t(unknownVar);')).toEqual(['unresolved']);
    });

    it('同一行有 i18n-dynamic-ok 原因 → annotated', () => {
        const [site] = classifyDynamicTCalls('t(dynamicKey); // i18n-dynamic-ok: 键来自运行时配置');
        expect(site.kind).toBe('annotated');
        expect(site.reason).toBe('键来自运行时配置');
    });

    it('上一行有标注也算，且原因为空不算标注', () => {
        const prevLine = ['// i18n-dynamic-ok: 同上', 't(a);'].join('\n');
        expect(classifyDynamicTCalls(prevLine)[0].kind).toBe('annotated');
        const emptyReason = 't(b); // i18n-dynamic-ok:';
        expect(classifyDynamicTCalls(emptyReason)[0].kind).toBe('unresolved');
    });
});

describe('extractStringKeyMaps', () => {
    it('只认值全是含点字面量的常量表', () => {
        const src = [
            "const KEYS = { a: 'x.one', b: 'x.two' };",
            "const DATA = { a: 'plain', b: 'plain2' };",
            "const MIXED = { a: 'x.one', b: 1 };",
        ].join('\n');
        expect(extractStringKeyMaps(src)).toEqual([{ name: 'KEYS', values: ['x.one', 'x.two'], line: 1 }]);
    });
});

describe('extractReturnedStringLiterals', () => {
    const src = [
        'function keyOf(kind) {',
        "    if (kind === 'a') return 'mode.title.a';",
        "    return 'mode.title.b';",
        '}',
        "function plain() { return 'no-dots'; }",
    ].join('\n');

    it('提取 helper 内全部含点字面量并去重', () => {
        expect(extractReturnedStringLiterals(src, 'keyOf')).toEqual(['mode.title.a', 'mode.title.b']);
    });

    it('无含点字面量 / 函数不存在 → 空数组', () => {
        expect(extractReturnedStringLiterals(src, 'plain')).toEqual([]);
        expect(extractReturnedStringLiterals(src, 'missing')).toEqual([]);
    });
});

describe('analyzeDynamicTCallSites（全仓动态 t() 分类汇总）', () => {
    const known = new Set(['story.structure.a.stage.0.name', 'x.one', 'x.two']);

    it('按形态计数，字面量不计入 sites', () => {
        const files = [
            {
                path: 'ui/a.ts',
                source: [
                    "t('status.ready');",
                    't(`story.structure.${id}.stage.0.name`);',
                    "t(ok ? 'x.one' : 'x.two');",
                    't(row.labelKey);',
                ].join('\n'),
            },
        ];
        const result = analyzeDynamicTCallSites(files, known);
        expect(result.sites.map(site => site.kind)).toEqual(['template', 'ternary', 'owner-attr']);
        expect(result.verified).toBe(3);
        expect(result.annotated).toBe(0);
        expect(result.unresolved).toEqual([]);
        expect(result.missingKeys).toEqual([]);
    });

    it('模板/三元/映射/helper 的缺失键都进 missingKeys', () => {
        const files = [
            {
                path: 'ui/b.ts',
                source: [
                    "const KEYS = { a: 'x.one', b: 'x.gone' };",
                    't(`story.structure.${id}.stage.9.gone`);',
                    't(KEYS[state]);',
                    't(docTitleKey(kind));',
                    'function docTitleKey(kind) { return "mode.gone.title"; }',
                ].join('\n'),
            },
        ];
        const result = analyzeDynamicTCallSites(files, known);
        expect(result.verified).toBe(3);
        expect(result.missingKeys.map(row => row.key)).toEqual([
            '`story.structure.${id}.stage.9.gone`',
            'x.gone',
            'mode.gone.title',
        ]);
    });

    it('未标注的裸变量进 unresolved，标注的进 annotated', () => {
        const files = [
            {
                path: 'ui/c.ts',
                source: ['t(rawKey);', 't(pinned); // i18n-dynamic-ok: 键来自运行时配置'].join('\n'),
            },
        ];
        const result = analyzeDynamicTCallSites(files, known);
        expect(result.unresolved).toEqual([{ path: 'ui/c.ts', line: 1, text: 'rawKey' }]);
        expect(result.annotated).toBe(1);
        expect(result.verified).toBe(0);
    });

    it('同名映射表跨文件重名时，调用方文件没有本地定义 → unresolved', () => {
        const files = [
            { path: 'ui/d1.ts', source: "const KEYS = { a: 'x.one' };" },
            { path: 'ui/d2.ts', source: "const KEYS = { a: 'x.two' };" },
            { path: 'ui/d3.ts', source: 't(KEYS[k]);' },
        ];
        const result = analyzeDynamicTCallSites(files, known);
        expect(result.sites).toEqual([expect.objectContaining({ path: 'ui/d3.ts', kind: 'map-lookup' })]);
        expect(result.unresolved).toEqual([{ path: 'ui/d3.ts', line: 1, text: 'KEYS[k]' }]);
    });
});

describe('check-i18n 接线（未分类不允许放行）', () => {
    const script = () => readFileSync(new URL('../../../scripts/check-i18n.mjs', import.meta.url), 'utf8');

    it('使用 analyzeDynamicTCallSites 做分类', () => {
        const text = script();
        expect(text).toContain('analyzeDynamicTCallSites(scanFiles, new Set(zhKeys))');
        expect(text).toContain('动态 t() 分类');
    });

    it('unresolved 与 missingKeys 都置 failed（不再只是 console.warn）', () => {
        const text = script();
        const unresolvedAt = text.indexOf('dynamicAnalysis.unresolved.length');
        const failedAt = text.indexOf('failed = true', unresolvedAt);
        expect(unresolvedAt).toBeGreaterThan(0);
        expect(failedAt).toBeGreaterThan(unresolvedAt);
        const missingAt = text.indexOf('dynamicAnalysis.missingKeys.length');
        expect(missingAt).toBeGreaterThan(0);
        expect(text.indexOf('failed = true', missingAt)).toBeGreaterThan(missingAt);
    });

    it('旧的「动态键调用 N 处」文件级警告已删除', () => {
        expect(script()).not.toContain('动态键调用 ');
    });
});
