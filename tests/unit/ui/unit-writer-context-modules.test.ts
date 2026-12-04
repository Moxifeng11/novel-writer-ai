/**
 * unit-writer-context-modules.test.ts — 短篇/剧本单元写作接入上下文模块（2026-12-04）
 *
 * 背景：`engine/mode-unit-writer.ts` 的 system prompt 是硬编码数组，
 * 完全绕过专注模式/视角/衔接/侧重/节奏——与续写弹窗是同一类分裂：
 * 用户在设置页改了这些选项，在短篇/剧本单元写作里不生效。
 *
 * 本测试锁住两件事：
 * 1. 上下文接口有 `contextModules` 字段，且被拼进 system prompt；
 * 2. 调用方（unit-writer-controller）真的传了它。
 *
 * 这里做源码级断言而不是跑整个控制器：该控制器依赖大量 Obsidian 运行时，
 * 单测中只验证「接线存在」这一不变量。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (rel: string): string => readFileSync(resolve(process.cwd(), rel), 'utf8');

describe('短篇/剧本单元写作：上下文模块接线', () => {
    it('UnitWriterContext 声明了 contextModules 字段', () => {
        const src = read('engine/mode-unit-writer.ts');
        expect(src).toContain('contextModules?: string;');
    });

    it('system prompt 拼装包含 contextModules（不是只声明不用）', () => {
        const src = read('engine/mode-unit-writer.ts');
        // 关键：必须有 `ctx.contextModules` 的读取点，否则就是「死字段」
        expect(src).toContain('ctx.contextModules');
    });

    it('调用方传入了 contextModules（否则字段永远是 undefined）', () => {
        const src = read('ui/full-writer/unit-writer-controller.ts');
        expect(src).toContain('ctx.contextModules =');
    });

    it('调用方用的是共享通道，不是自己拼字符串', () => {
        const src = read('ui/full-writer/unit-writer-controller.ts');
        expect(src).toContain('buildContextPrompt');
        expect(src).toContain('buildGenerationOptionsPrompt');
    });

    it('组装失败不阻断写作（有降级分支）', () => {
        const src = read('ui/full-writer/unit-writer-controller.ts');
        // 降级标记写在 catch 上，位于赋值语句之后；用「整段 try/catch」窗口判定
        const start = src.indexOf('ctx.contextModules = [');
        expect(start).toBeGreaterThan(-1);
        const block = src.slice(start, start + 1000);
        expect(block).toContain('silent-ok');
        expect(block).toContain("ctx.contextModules = ''");
    });
});
