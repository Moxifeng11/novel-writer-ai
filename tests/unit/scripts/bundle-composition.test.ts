/**
 * bundle-composition 单元测试
 *
 * 缺陷背景：check-bundle.mjs 只在体积相对基线涨 >10% 时 warning，且不说「谁涨的」。
 * 归因逻辑（scripts/lib/bundle-composition.mjs）一旦算错份额，排查会指向错误模块，
 * 所以这里锁住三件事：
 * 1. metafile → 模块/目录层归因的口径（bytesInOutput 求和、降序、份额分母）；
 * 2. 产物名定位（main.js 多输出、路径带目录时仍能命中）；
 * 3. 报告格式化不丢行、数字对齐可读（脚本直接用它输出）。
 */
import { describe, expect, it } from 'vitest';
import {
    formatComposition,
    parseLayer,
    summarizeMetafile,
} from '../../../scripts/lib/bundle-composition.mjs';

/** 造一份最小 metafile：一个 main.js 输出 + 若干 inputs */
function fakeMetafile(inputs: Record<string, number>) {
    return {
        inputs: {},
        outputs: {
            'main.js': {
                bytes: 1,
                inputs: Object.fromEntries(
                    Object.entries(inputs).map(([p, bytes]) => [p, { bytesInOutput: bytes }]),
                ),
            },
        },
    };
}

describe('parseLayer', () => {
    it('按顶层目录归层', () => {
        expect(parseLayer('engine/scene-body-generator.ts')).toBe('engine');
        expect(parseLayer('ui/full-writer/unit-writer-controller.ts')).toBe('ui');
        expect(parseLayer('shared/write-context-modules.ts')).toBe('shared');
        expect(parseLayer('i18n/messages/zh-CN.ts')).toBe('i18n');
        expect(parseLayer('services/project-scoped-state-service.ts')).toBe('services');
        expect(parseLayer('domains/kernel/tool-catalog-aggregator.ts')).toBe('domains');
    });

    it('顶层文件归 root，未知目录归 other', () => {
        expect(parseLayer('main.ts')).toBe('root');
        expect(parseLayer('manifest.json')).toBe('root');
        expect(parseLayer('weird-place/thing.ts')).toBe('other');
    });

    it('兼容反斜杠与 ./ 前缀（Windows metafile）', () => {
        expect(parseLayer('ui\\scene-confirm-modal.ts')).toBe('ui');
        expect(parseLayer('./engine/step-runner.ts')).toBe('engine');
    });

    it('空值不抛错', () => {
        expect(parseLayer(undefined)).toBe('root');
        expect(parseLayer('')).toBe('root');
    });
});

describe('summarizeMetafile', () => {
    it('份额分母是模块字节和，top 按降序截断', () => {
        const summary = summarizeMetafile(
            fakeMetafile({
                'shared/a.ts': 300,
                'engine/b.ts': 200,
                'ui/c.ts': 100,
                'i18n/messages/zh-CN.ts': 400,
            }),
            { top: 2 },
        );
        expect(summary.totalBytes).toBe(1000);
        expect(summary.moduleCount).toBe(4);
        expect(summary.topModules.map((m) => m.path)).toEqual([
            'i18n/messages/zh-CN.ts',
            'shared/a.ts',
        ]);
        expect(summary.topModules[0].share).toBeCloseTo(0.4);
        expect(summary.topModules[1].share).toBeCloseTo(0.3);
    });

    it('目录层按字节降序且模块数正确', () => {
        const summary = summarizeMetafile(
            fakeMetafile({
                'engine/a.ts': 100,
                'engine/b.ts': 50,
                'ui/c.ts': 30,
                'shared/d.ts': 20,
            }),
        );
        expect(summary.layers.map((l) => l.layer)).toEqual(['engine', 'ui', 'shared']);
        expect(summary.layers[0]).toMatchObject({ bytes: 150, modules: 2 });
        expect(summary.layers[0].share).toBeCloseTo(0.75);
    });

    it('过滤 0 字节模块，空 inputs 不除零', () => {
        const withZero = summarizeMetafile(
            fakeMetafile({ 'engine/a.ts': 100, 'engine/empty.ts': 0 }),
        );
        expect(withZero.moduleCount).toBe(1);
        const empty = summarizeMetafile({ outputs: { 'main.js': { inputs: {} } } });
        expect(empty.totalBytes).toBe(0);
        expect(empty.topModules).toEqual([]);
        expect(empty.layers).toEqual([]);
    });

    it('产物名可带目录/后缀位定位，找不到时报错列出已有产物', () => {
        const summary = summarizeMetafile(
            { outputs: { 'pages/main.js': { inputs: { 'ui/a.ts': { bytesInOutput: 5 } } } } },
            { outputName: 'main.js' },
        );
        expect(summary.totalBytes).toBe(5);
        expect(() => summarizeMetafile(fakeMetafile({}), { outputName: 'missing.js' })).toThrow(
            /找不到产物 missing\.js/,
        );
    });

    it('top 非法时回落 20', () => {
        const inputs = Object.fromEntries(
            Array.from({ length: 25 }, (_, i) => [`engine/m${i}.ts`, 100 - i]),
        );
        const summary = summarizeMetafile(fakeMetafile(inputs), { top: 0 });
        expect(summary.topModules).toHaveLength(20);
    });
});

describe('formatComposition', () => {
    it('输出标题、Top 模块、目录层三段，且包含百分比', () => {
        const summary = summarizeMetafile(
            fakeMetafile({ 'shared/a.ts': 1024, 'ui/b.ts': 1024 }),
            { top: 2 },
        );
        const lines = formatComposition(summary).join('\n');
        expect(lines).toContain('产物 main.js');
        expect(lines).toContain('Top 模块：');
        expect(lines).toContain('按目录层：');
        expect(lines).toContain('shared/a.ts');
        expect(lines).toContain('50.00%');
        expect(lines).toContain('1 KB');
    });
});
