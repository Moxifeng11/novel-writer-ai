/**
 * ar73-mode-doc-budget.test.ts — 模式文档输出预算上限（AR73 缺陷 98）
 *
 * 真实事故：短篇故事核点「AI 生成」后 5 分钟只等到「请求超时」——因为请求沿用了
 * 供应商 maxOutput（131072），慢模型在巨大输出预算下无法在超时内返回。
 *
 * 契约：模式文档（故事核/分节大纲/场景圣经/剧本大纲/分镜）的输出预算不超过 8192。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const src = fs.readFileSync(path.join(root, 'engine/mode-doc-service.ts'), 'utf8');

describe('模式文档输出预算', () => {
    it('定义 8192 上限常量', () => {
        expect(src).toMatch(/MODE_DOC_MAX_OUTPUT_TOKENS\s*=\s*8192/);
    });

    it('引擎未就绪返回稳定错误码，不写界面文案', () => {
        expect(src).toContain("MODE_DOC_ERROR_ENGINE_NOT_READY = 'engine-not-ready'");
    });

    it('调用 AI 时不再直接沿用 settings.maxOutput', () => {
        expect(src).not.toMatch(/maxTokens:\s*plugin\.settings\.maxOutput\s*\|\|/);
        expect(src).toMatch(/maxTokens:\s*Math\.min\([^)]*MODE_DOC_MAX_OUTPUT_TOKENS\)/);
    });
});
