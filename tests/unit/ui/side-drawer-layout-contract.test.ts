/**
 * 侧抽屉与居中弹窗的类名共存约定（2026-12-02 修复「弹窗不居中 / 内容贴边」）
 *
 * 缺陷现场：6 个弹窗同时挂了 `nw-modal`（居中尺寸类）与 `nw-side-drawer`
 * （贴右满高），两套规则抢同一元素。实测宽屏 2019px 下：
 *   - width 被 `.modal.nw-scope.nw-modal`（0,3,0）钉成 640px，抽屉 520px 失效；
 *   - `.modal-content` 的 `padding:0` 压掉抽屉的 14/16/18，内容顶边、右侧被裁。
 *
 * 这里把修法钉在**构建产物**上（不是源片段），防止以后调样式时无声回退：
 *  1. 抽屉选择器带 `.nw-scope`，与 nw-modal 同级特异性，靠源文件顺序取胜；
 *  2. 抽屉的 fixed/满高表现只在 ≥1440px 生效，窄屏回落 Obsidian 居中；
 *  3. 内容内边距在媒体查询外，两态都保留留白，且新建项目（自带三段内边距）排除。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const css = fs
    .readFileSync(path.join(root, 'styles.css'), 'utf8')
    .replace(/\r\n/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '');

/** 取出所有含给定选择器的规则块（选择器 + 块体） */
function rulesFor(selectorFragment: string): { selector: string; body: string }[] {
    const out: { selector: string; body: string }[] = [];
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = m[1].trim();
        if (selector.includes(selectorFragment)) {
            out.push({ selector, body: m[2] });
        }
    }
    return out;
}

describe('侧抽屉布局约定', () => {
    it('抽屉定位规则以 .nw-scope.nw-side-drawer 同特指选择器出现', () => {
        // 历史缺陷：只写 .modal.nw-side-drawer（0,2,0），被 .modal.nw-scope.nw-modal（0,3,0）压过
        const rules = rulesFor('.nw-scope.nw-side-drawer');
        expect(rules.length).toBeGreaterThan(0);
        const positioned = rules.find((r) => /position:\s*fixed/.test(r.body));
        expect(positioned, '抽屉的 fixed 定位规则必须带 .nw-scope').toBeTruthy();
    });

    it('抽屉的 fixed 满高表现被收进 ≥1440px 媒体查询', () => {
        const wideIndex = css.indexOf('@media (min-width: 1440px)');
        expect(wideIndex, '缺少宽屏媒体查询').toBeGreaterThan(-1);
        // fixed 定位规则必须出现在该媒体查询之后（即位于其块内）
        const positionedIndex = css.indexOf('position: fixed');
        const drawerFixedBlocks = [...css.matchAll(/\.modal\.nw-scope\.nw-side-drawer\s*\{[\s\S]*?\}/g)]
            .map((m) => m.index ?? -1)
            .filter((i) => i > wideIndex);
        expect(drawerFixedBlocks.length, '抽屉定位块必须在宽屏媒体查询内').toBeGreaterThan(0);
    });

    it('内容内边距在媒体查询外，宽屏抽屉与窄屏居中两态都保留留白', () => {
        // 找到那条统一内边距规则，确认它不在任何 @media 块内
        const padRule = [...css.matchAll(/\.modal\.nw-scope\.nw-side-drawer:not\([^)]+\)\s*>\s*\.modal-content\s*\{[^}]*\}/g)];
        expect(padRule.length, '缺少统一内容内边距规则').toBeGreaterThan(0);
        const ruleIndex = padRule[0].index ?? 0;

        // 计算该位置所处的 @media 深度：0 表示在媒体查询外
        let depth = 0;
        const mediaRanges: [number, number][] = [];
        for (const m of css.matchAll(/@media[^{]*\{/g)) {
            const start = m.index ?? 0;
            let i = start + m[0].length;
            let d = 1;
            for (; i < css.length && d > 0; i++) {
                if (css[i] === '{') d++;
                else if (css[i] === '}') d--;
            }
            mediaRanges.push([start, i]);
        }
        const insideMedia = mediaRanges.some(([s, e]) => ruleIndex > s && ruleIndex < e);
        expect(insideMedia, '内容内边距规则必须在媒体查询外（两态共用）').toBe(false);
        expect(depth).toBe(0);
    });

    it('新建项目弹窗被排除在统一内边距之外（自带头/身/脚三段内边距）', () => {
        const rule = [...css.matchAll(/\.modal\.nw-scope\.nw-side-drawer:not\(([^)]+)\)/g)];
        const excluded = rule.map((m) => m[1]);
        expect(excluded.some((s) => s.includes('nw-create-project-modal'))).toBe(true);
    });

    it('窄屏回落：宽档编辑器保持 720px，不退回 640px', () => {
        const narrowIndex = css.indexOf('@media (max-width: 1439px)');
        expect(narrowIndex, '缺少窄屏媒体查询').toBeGreaterThan(-1);
        const narrow = css.slice(narrowIndex, narrowIndex + 400);
        expect(narrow).toContain('nw-drawer--wide');
        expect(narrow).toMatch(/width:\s*min\(var\(--nw-drawer-wide\)/);
    });
});

/**
 * 2026-12-02 用户要求：所有功能弹窗改回居中，右侧留给其他合理步骤。
 * 这里钉住「不再有 UI 文件调用 prepareSideDrawer」这条契约。
 */
describe('弹窗居中契约（2026-12-02）', () => {
    it('没有弹窗再调用 prepareSideDrawer（右侧抽屉机制保留但不再被业务使用）', () => {
        const uiDir = path.join(root, 'ui');
        const offenders: string[] = [];
        const walk = (dir: string): void => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) walk(full);
                else if (entry.name.endsWith('.ts') && !entry.name.startsWith('side-drawer')) {
                    const text = fs.readFileSync(full, 'utf8');
                    if (text.includes('prepareSideDrawer(')) {
                        offenders.push(path.relative(root, full));
                    }
                }
            }
        };
        walk(uiDir);
        expect(offenders).toEqual([]);
    });

    it('居中态弹窗有内容内边距（不会被 .modal-content{padding:0} 压成贴边）', () => {
        // 世界地图 / 待确认正文 / 脑洞构思 / 黄金开篇 都脱离了抽屉，
        // 需要自己的 padding 锚点；开书探讨见 47-opening-explore.css。
        // 这几条写在同一处合并选择器里，按「整条规则同时含类名与 padding」判断。
        const rule = css.match(/\.modal\.nw-scope \.modal-content\.nw-world-map[\s\S]{0,400}?\{[^}]*\}/)?.[0] || '';
        expect(rule).not.toBe('');
        for (const cls of ['nw-world-map', 'nw-pending-bodies', 'nw-ideation', 'nw-golden-opening']) {
            expect(rule).toContain(cls);
        }
        expect(rule).toContain('16px 20px 20px');
    });
});
