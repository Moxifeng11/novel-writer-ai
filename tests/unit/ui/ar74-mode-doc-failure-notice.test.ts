/**
 * ar74-mode-doc-failure-notice.test.ts — 长任务失败提示必须留痕（AR74 缺陷 103）
 *
 * 真实事故：剧本「分镜表」生成跑到 304 秒失败，回来查看时错误通知早已在 8 秒后自动消失，
 * 界面只剩空表格骨架——用户无法判断「是没生成」还是「生成了没写进来」。
 *
 * 契约：
 *   - 生成失败提示常驻（timeout: 0），由用户手动关闭；
 *   - 标题带已等待秒数，说明这次失败花了多久；
 *   - 用户主动取消（关窗）仍不弹失败提示。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const modalSrc = fs.readFileSync(path.join(root, 'ui/mode-document-modal.ts'), 'utf8');
const zh = fs.readFileSync(path.join(root, 'i18n/messages/zh-CN.ts'), 'utf8');
const en = fs.readFileSync(path.join(root, 'i18n/messages/en-US.ts'), 'utf8');

describe('模式文档失败提示', () => {
    it('失败通知常驻而非 8 秒自动消失', () => {
        expect(modalSrc).toMatch(/generateFailedAfter[\s\S]{0,120}timeout:\s*0/);
    });

    it('标题带已等待秒数', () => {
        expect(modalSrc).toMatch(/t\('modeDoc\.generateFailedAfter',\s*\{\s*seconds\s*\}\)/);
        expect(zh).toMatch(/generateFailedAfter:\s*'AI 生成失败（已等待 \{seconds\} 秒）'/);
        expect(en).toMatch(/generateFailedAfter:\s*"[^"]*\{seconds\}[^"]*"/);
    });

    it('用户取消仍不弹失败提示', () => {
        expect(modalSrc).toMatch(/if \(!this\._genAbort\?\.signal\.aborted\)/);
    });
});
