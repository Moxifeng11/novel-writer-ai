/**
 * ar73-command-project-resolution.test.ts — 命令层项目解析优先级（AR73 缺陷 97）
 *
 * 真实事故：用户切换到短篇项目的文件后点「短篇故事核」，
 * 被提示「仅适用于短篇小说项目；当前项目是长篇小说」——因为命令层优先读取陈旧的
 * 工作台上下文（还停在上一个长篇项目），而不是当前活动文件所在项目。
 *
 * 契约：resolveProject 必须复用 plugin.getActiveProject()（活动文件优先、工作台回退、
 * 且对已删除项目做校验），不得自己把工作台排到前面。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const src = fs.readFileSync(path.join(root, 'ui/command-ui-executor.ts'), 'utf8');

function resolveBlock(): string {
    const start = src.indexOf('const resolveProject = (): string | undefined => {');
    expect(start).toBeGreaterThan(-1);
    return src.slice(start, src.indexOf('};', start) + 2);
}

describe('命令层项目解析', () => {
    it('直接复用 getActiveProject（活动文件优先）', () => {
        const block = resolveBlock();
        expect(block).toContain('getActiveProject()');
    });

    it('不再把工作台上下文排在活动文件之前', () => {
        const block = resolveBlock();
        const wbIndex = block.indexOf('getWorkbenchContext');
        const activeIndex = block.indexOf('getActiveProject');
        // 要么完全不读工作台上下文，要么它出现在 getActiveProject 之后
        expect(wbIndex === -1 || wbIndex > activeIndex).toBe(true);
    });

    it('仍优先使用调用方显式传入的 payload.project', () => {
        const block = resolveBlock();
        expect(block.indexOf('payload?.project')).toBeLessThan(block.indexOf('getActiveProject'));
    });
});
