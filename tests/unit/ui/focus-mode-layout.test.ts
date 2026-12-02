/**
 * focus-mode-layout.test.ts — 专注模式三栏布局契约（2026-12-02）
 *
 * 背景：旧实现专注模式把左右栏 `display:none`，只留中间 880px 正文，
 * 两侧大片空白。用户要求「左右两侧空白处添加功能，辅助创作」。
 *
 * 新布局：左=本章情报（简报+预览），右=辅助创作（控制台/核心创作/辅助润色），
 * 中栏吃剩余宽度；<1100px 窄窗口仍退回单栏（保证窄面板可用）。
 *
 * 这里钉住样式契约，防止以后调样式时无声回退到「隐藏左右栏」。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const css = fs
    .readFileSync(path.join(root, 'styles.css'), 'utf8')
    .replace(/\r\n/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '');

/**
 * 剥离指定媒体查询块（按括号配对），得到「宽窗口主规则」。
 *
 * 窄窗口回退规则里本来就有 display:none / max-width:880px，
 * 不剥离会与主规则混在一起，把「有意保留的回退」误判成回退到旧行为时。
 *
 * @param query - 媒体查询条件
 * @returns 去掉全部该媒体查询块后的 CSS
 */
function withoutMedia(query: string): string {
    const marker = `@media ${query}`;
    let out = '';
    let cursor = 0;
    for (;;) {
        const start = css.indexOf(marker, cursor);
        if (start < 0) break;
        out += css.slice(cursor, start);
        // 括号配对找到该媒体查询块结束位置
        const open = css.indexOf('{', start);
        let depth = 0;
        let end = css.length;
        for (let i = open; i < css.length; i++) {
            if (css[i] === '{') depth++;
            else if (css[i] === '}') {
                depth--;
                if (depth === 0) { end = i + 1; break; }
            }
        }
        cursor = end;
    }
    out += css.slice(cursor);
    return out;
}

/** 宽窗口主规则（排除 <1100px 回退分支）。 */
const mainCss = withoutMedia('(max-width: 1100px)');

/**
 * 取某个选择器的**全部**规则块体（合并块 + 单独块）。
 *
 * 用 indexOf + 括号配对而不是正则：选择器里有 `.` 等正则元字符，
 * 反复转义容易出错（本测试第一版就栽在这）。
 *
 * @param selector - 选择器源码
 * @param source - 检索范围（默认宽窗口主规则）
 * @returns 所有命中块的文本
 */
function blocksOf(selector: string, source: string = mainCss): string[] {
    const out: string[] = [];
    let cursor = 0;
    for (;;) {
        const at = source.indexOf(selector, cursor);
        if (at < 0) break;
        const open = source.indexOf('{', at);
        if (open < 0) break;
        let depth = 0;
        let end = source.length;
        for (let i = open; i < source.length; i++) {
            if (source[i] === '{') depth++;
            else if (source[i] === '}') {
                depth--;
                if (depth === 0) { end = i; break; }
            }
        }
        out.push(source.slice(open + 1, end));
        cursor = end + 1;
    }
    return out;
}

/** 某选择器的规则里是否出现过指定声明片段。 */
function hasDeclaration(selector: string, fragment: string): boolean {
    return blocksOf(selector).some((block) => block.includes(fragment));
}

/**
 * 找包含指定片段的媒体查询块体。
 *
 * 全文有多个 `@media (max-width: 1100px)`（分属不同模块），
 * 按片段定位才能拿到专注模式那一个。
 *
 * @param query - 媒体查询条件
 * @param contains - 块体必须包含的片段
 * @returns 块体文本；无匹配返回空串
 */
function mediaBlockContaining(query: string, contains: string): string {
    let from = 0;
    for (;;) {
        const start = css.indexOf(`@media ${query}`, from);
        if (start < 0) return '';
        const open = css.indexOf('{', start);
        let depth = 0;
        for (let i = open; i < css.length; i++) {
            if (css[i] === '{') depth++;
            else if (css[i] === '}') {
                depth--;
                if (depth === 0) {
                    const block = css.slice(open + 1, i);
                    if (block.includes(contains)) return block;
                    from = i + 1;
                    break;
                }
            }
        }
    }
}

describe('专注模式三栏布局', () => {
    it('不再用 display:none 隐藏左右栏（旧实现的回退点）', () => {
        // 旧实现：左右栏各自有 display:none。新实现里左/右栏的块内不应出现该声明。
        expect(hasDeclaration('.nw-cowrite-root.nw-cowrite-focus .nw-cowrite-left', 'display: none')).toBe(false);
        expect(hasDeclaration('.nw-cowrite-root.nw-cowrite-focus .nw-cowrite-right', 'display: none')).toBe(false);
    });

    it('专注态主区域是三列 grid（情报 | 正文 | 辅助）', () => {
        expect(hasDeclaration('.nw-cowrite-root.nw-cowrite-focus .nw-cowrite-main', 'grid-template-columns')).toBe(true);
        expect(hasDeclaration('.nw-cowrite-root.nw-cowrite-focus .nw-cowrite-main', 'minmax(150px, 200px)')).toBe(true);
        expect(hasDeclaration('.nw-cowrite-root.nw-cowrite-focus .nw-cowrite-main', 'minmax(240px, 300px)')).toBe(true);
    });

    it('左右栏有分隔线（视觉上区分三栏，而不是空白）', () => {
        expect(hasDeclaration('.nw-cowrite-root.nw-cowrite-focus .nw-cowrite-left', 'border-right')).toBe(true);
        expect(hasDeclaration('.nw-cowrite-root.nw-cowrite-focus .nw-cowrite-right', 'border-left')).toBe(true);
    });

    it('中栏不再被 880px 限宽卡死（吃满剩余空间）', () => {
        expect(hasDeclaration('.nw-cowrite-root.nw-cowrite-focus .nw-cowrite-center', 'max-width: none')).toBe(true);
        expect(hasDeclaration('.nw-cowrite-root.nw-cowrite-focus .nw-cowrite-center', 'max-width: 880px')).toBe(false);
    });

    it('<1100px 窄窗口仍退回单栏（保证窄面板可用）', () => {
        const narrow = mediaBlockContaining('(max-width: 1100px)', '.nw-cowrite-focus .nw-cowrite-left');
        expect(narrow).toContain('.nw-cowrite-focus .nw-cowrite-left');
        expect(narrow).toContain('display: none');
    });
    it('专注态隐藏页签头，控制台直接可见（右栏=辅助创作）', () => {
        expect(hasDeclaration('.nw-cowrite-root.nw-cowrite-focus .nw-cowrite-tab-headers', 'display: none')).toBe(true);
    });

    it('建议面板与拖拽条在专注态仍隐藏（避免与右栏重复）', () => {
        // 该规则是多选择器合并块（建议面板 + 拖拽条 + 分隔条），用全文匹配更稳
        expect(css).toMatch(
            /\.nw-cowrite-root\.nw-cowrite-focus \.nw-cowrite-suggestions-panel,[\s\S]{0,160}display:\s*none/,
        );
    });
});
