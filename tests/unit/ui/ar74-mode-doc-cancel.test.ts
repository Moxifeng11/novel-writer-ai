/**
 * ar74-mode-doc-cancel.test.ts — 模式文档生成可取消（AR74 缺陷 100）
 *
 * 真实事故：剧本/短篇的「场景圣经 / 分集大纲 / 分镜表 / 故事核 / 分节大纲」点 AI 生成后
 * 只有静态「生成中…」，没有任何取消入口；实测关掉弹窗后：
 *   1. 请求继续跑到最长 300 秒超时并继续计费；
 *   2. 期间还会弹出「输入加密口令」模态框，而生成按钮仍显示「生成中…」——
 *      用户看到的是「卡死」，实际是在等一个被遮住的口令框。
 *
 * 契约：
 *   - service 接受并透传 signal 到 mode-document-writer；
 *   - 弹窗每次生成新建 AbortController，关闭弹窗 abort；
 *   - 生成文案带已等待秒数，指明「关闭弹窗可取消」；
 *   - 用户中止不弹「生成失败」错误。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const serviceSrc = fs.readFileSync(path.join(root, 'engine/mode-doc-service.ts'), 'utf8');
const modalSrc = fs.readFileSync(path.join(root, 'ui/mode-document-modal.ts'), 'utf8');
const zh = fs.readFileSync(path.join(root, 'i18n/messages/zh-CN.ts'), 'utf8');
const en = fs.readFileSync(path.join(root, 'i18n/messages/en-US.ts'), 'utf8');

describe('模式文档生成可取消', () => {
    it('service 选项接受 signal 并透传给 generateModeDocument', () => {
        expect(serviceSrc).toMatch(/signal\?:\s*AbortSignal/);
        expect(serviceSrc).toMatch(/signal:\s*options\.signal/);
    });

    it('弹窗持有 AbortController 并在 onClose 中止', () => {
        expect(modalSrc).toMatch(/_genAbort:\s*AbortController \| null/);
        expect(modalSrc).toMatch(/this\._genAbort = new AbortController\(\)/);
        expect(modalSrc).toMatch(/onClose\(\): void \{[\s\S]*?this\._genAbort\?\.abort\(\)/);
    });

    it('每次生成用新中止器，不会复用上次已取消的信号', () => {
        expect(modalSrc).toMatch(/this\._genAbort\?\.abort\(\);[\s\S]*?this\._genAbort = new AbortController\(\)/);
    });

    it('生成文案带已等待秒数并提示可关闭取消', () => {
        expect(modalSrc).toMatch(/t\('modeDoc\.generatingElapsed',\s*\{\s*seconds\s*\}\)/);
        expect(zh).toContain('generatingElapsed');
        expect(zh).toMatch(/已等待 \{seconds\} 秒/);
        expect(en).toMatch(/\{seconds\}s elapsed/);
    });

    it('用户中止（关窗）不弹生成失败提示', () => {
        expect(modalSrc).toMatch(/if \(!this\._genAbort\?\.signal\.aborted\)/);
    });
});
