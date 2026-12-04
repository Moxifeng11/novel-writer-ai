/**
 * feature-split-lib.test.ts — R-A8「同类能力多套实现」逐处检测纯函数与门禁接线
 *
 * 缺陷背景（2026-12-04 代码库梳理 §5.2）：旧门禁是文件级的——文件里命中 does 即成员，
 * 命中 channel 就整文件放行。于是「文件顶部 import 了真源、内部又写第二套自写实现」
 * 永远不红；D2 序号解析收敛因此漏掉了 continue-chapters-modal.ts 里 2 处自写卷号解析。
 *
 * 本文件锁两件事：
 * 1. 判定逻辑：同一文件里「一处走通道、一处没走」必须只报没走的那处；siteWindow
 *    边界、文件级/逐处豁免、过期豁免（snippet 对不上源码）都要按设计工作；
 * 2. 真实接线：门禁脚本确实 import 并调用 analyzeFamily、--check 对「分裂或过期豁免」
 *    都 exit 1——防止只留纯函数、脚本却没接上（死代码）。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    analyzeFamily,
    buildSiteExemptions,
    findSites,
    nearestChannelDistance,
} from '../../../scripts/lib/feature-split-lib.mjs';

const GATE_SOURCE = readFileSync(new URL('../../../scripts/check-feature-split.mjs', import.meta.url), 'utf8');

/** 逐处判定用的最小能力族 */
function family(overrides: Record<string, unknown> = {}) {
    return {
        id: 'test-family',
        title: '测试族',
        why: '测试用',
        does: /bodyWriter\.write/,
        channel: /buildContextPrompt/,
        siteWindow: 2,
        ...overrides,
    };
}

describe('findSites', () => {
    it('返回 1-based 行号与 trim 后的整行文本', () => {
        const sites = findSites('a\n  const n = x.match(/第1章/);  \n', /\.match\(/);
        expect(sites).toHaveLength(1);
        expect(sites[0]).toEqual({ line: 2, text: 'const n = x.match(/第1章/);' });
    });

    it('多处命中按出现顺序返回行号', () => {
        const sites = findSites('x.match(/a/)\nmid\nx.match(/b/)', /\.match\(/);
        expect(sites.map(site => site.line)).toEqual([1, 3]);
    });

    it('传入的正则没有 g 标志时也能找出全部命中', () => {
        const regex = /\.match\(/;
        const sites = findSites('x.match(/a/)\n\nx.match(/b/)', regex);
        expect(sites).toHaveLength(2);
        // 不修改传入对象
        expect(regex.flags).toBe('');
    });

    it('零宽匹配不会死循环', () => {
        const sites = findSites('ab', /(?=b)/);
        expect(sites).toHaveLength(1);
    });
});

describe('nearestChannelDistance', () => {
    it('取最近 channel 命中的行距', () => {
        expect(nearestChannelDistance(20, [18, 40])).toBe(2);
    });

    it('没有 channel 命中时返回 Infinity', () => {
        expect(nearestChannelDistance(20, [])).toBe(Infinity);
    });
});

describe('buildSiteExemptions', () => {
    it('snippet 与源码行一致时映射到该行', () => {
        const sources = new Map([['a.ts', 'line1\nconst x = 1;\nline3']]);
        const built = buildSiteExemptions(sources, [{ file: 'a.ts', snippet: 'const x = 1;', reason: 'r' }]);
        expect(built.stale).toEqual([]);
        expect(built.byFile.get('a.ts')?.get(2)).toBe(0);
    });

    it('snippet 已不存在时报过期（代码改过，豁免不能静默放行）', () => {
        const sources = new Map([['a.ts', 'line1\nconst x = 2;']]);
        const built = buildSiteExemptions(sources, [{ file: 'a.ts', snippet: 'const x = 1;', reason: 'r' }]);
        expect(built.stale).toHaveLength(1);
        expect(built.stale[0].reason).toContain('已不存在');
    });

    it('文件不存在时报过期', () => {
        const built = buildSiteExemptions(new Map(), [{ file: 'gone.ts', snippet: 'x', reason: 'r' }]);
        expect(built.stale).toHaveLength(1);
        expect(built.stale[0].reason).toContain('文件不存在');
    });
});

describe('analyzeFamily（逐处判定）', () => {
    it('同文件一处走通道、一处没走：只报没走的那处（旧文件级模型的漏检）', () => {
        const source = ['buildContextPrompt();', 'bodyWriter.write();', '', '', '', 'bodyWriter.write();'].join('\n');
        const result = analyzeFamily({ sources: new Map([['a.ts', source]]), family: family() });
        expect(result.members).toEqual(['a.ts']);
        expect(result.splitSites).toHaveLength(1);
        expect(result.splitSites[0].line).toBe(6);
    });

    it('行距恰好等于 siteWindow 算走通道，多一行不算', () => {
        const within = ['buildContextPrompt();', '', 'bodyWriter.write();'].join('\n');
        const outside = ['buildContextPrompt();', '', '', 'bodyWriter.write();'].join('\n');
        expect(analyzeFamily({ sources: new Map([['a.ts', within]]), family: family() }).splitSites).toHaveLength(0);
        expect(analyzeFamily({ sources: new Map([['a.ts', outside]]), family: family() }).splitSites).toHaveLength(1);
    });

    it('文件级 exempt 整文件跳过，并计入 exemptFileCount', () => {
        const file = 'skip.ts';
        const familyDef = family({ exempt: { [file]: '合理例外' } });
        const result = analyzeFamily({ sources: new Map([[file, 'bodyWriter.write();']]), family: familyDef });
        expect(result.members).toEqual([file]);
        expect(result.splitSites).toHaveLength(0);
        expect(result.exemptFileCount).toBe(1);
    });

    it('siteExempt 命中检测点时计为逐处豁免，不算分裂', () => {
        const file = 'a.ts';
        const familyDef = family({ siteExempt: [{ file, snippet: 'bodyWriter.write();', reason: '已确认' }] });
        const result = analyzeFamily({ sources: new Map([[file, 'bodyWriter.write();']]), family: familyDef });
        expect(result.splitSites).toHaveLength(0);
        expect(result.exemptedSiteCount).toBe(1);
        expect(result.stale).toEqual([]);
    });

    it('siteExempt 的 snippet 过期时进 stale', () => {
        const file = 'a.ts';
        const familyDef = family({ siteExempt: [{ file, snippet: 'bodyWriter.write({ old });', reason: '已确认' }] });
        const result = analyzeFamily({ sources: new Map([[file, 'bodyWriter.write();']]), family: familyDef });
        expect(result.splitSites).toHaveLength(1);
        expect(result.stale).toHaveLength(1);
        expect(result.stale[0].reason).toContain('已不存在');
    });

    it('豁免没有命中任何检测点（snippet 还在但用途变了）也报过期', () => {
        const file = 'a.ts';
        const source = 'const other = 1;\nbodyWriter.write();';
        const familyDef = family({
            does: /never-matches-anything/,
            siteExempt: [{ file, snippet: 'const other = 1;', reason: '已确认' }],
        });
        const result = analyzeFamily({ sources: new Map([[file, source]]), family: familyDef });
        expect(result.stale).toHaveLength(1);
        expect(result.stale[0].reason).toContain('没有命中任何检测点');
    });

    it('没有命中 does 的文件不算成员', () => {
        const result = analyzeFamily({ sources: new Map([['b.ts', 'const x = 1;']]), family: family() });
        expect(result.members).toEqual([]);
        expect(result.splitSites).toEqual([]);
    });
});

describe('门禁脚本接线', () => {
    it('脚本 import 并实际调用逐处分析（不是只留纯函数）', () => {
        const importIndex = GATE_SOURCE.indexOf("from './lib/feature-split-lib.mjs'");
        const callIndex = GATE_SOURCE.indexOf('analyzeFamily({');
        expect(importIndex).toBeGreaterThan(-1);
        expect(callIndex).toBeGreaterThan(importIndex);
    });

    it('--check 对「有分裂」或「有过期豁免」都 exit 1', () => {
        expect(GATE_SOURCE).toMatch(/checkMode && \(blocking > 0 \|\| staleTotal > 0\)/);
        expect(GATE_SOURCE).toContain('process.exit(1)');
    });

    it('保留按处判定的两个新要素，不再用文件级 channel 放行', () => {
        expect(GATE_SOURCE).toContain('siteWindow');
        expect(GATE_SOURCE).toContain('siteExempt');
        expect(GATE_SOURCE).not.toContain('family.channel.test(src)');
    });
});
