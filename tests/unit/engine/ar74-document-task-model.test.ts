/**
 * ar74-document-task-model.test.ts — 模式文档走独立任务档（AR74 缺陷 102）
 *
 * 真实测量：sensenova-6.8-flash-lite 生成「6 集分集大纲」耗时 134,383 ms，
 * 输出 358 字符（约 2.7 字符/秒）。90 集即便按 6 集/批也是 15 批 ≈ 33 分钟。
 * 这类结构化长文档需要独立可配的模型档位，不能跟正文共用 proModel。
 *
 * 契约：
 *   - `AiTask` 含 'document'；
 *   - `resolveTaskModel(settings, 'document')` 支持 taskBudgets 覆盖，默认回落 proModel；
 *   - `taskKindOfTask('document')` 有明确采样档；
 *   - 模式文档服务通过 `resolveTaskModel` 取模型，不再直读 settings.proModel。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { resolveTaskModel } from '../../../shared/task-model';
import { taskKindOfTask } from '../../../shared/ai-task-profile';

const root = path.resolve(__dirname, '../../..');
const serviceSrc = fs.readFileSync(path.join(root, 'engine/mode-doc-service.ts'), 'utf8');

const baseSettings = {
    defaultModel: 'default-m',
    flashModel: 'flash-m',
    proModel: 'pro-m',
};

describe('模式文档任务档', () => {
    it('document 档默认回落 proModel', () => {
        expect(resolveTaskModel(baseSettings, 'document')).toBe('pro-m');
    });

    it('document 档支持 taskBudgets 覆盖', () => {
        const settings = {
            ...baseSettings,
            taskBudgets: { document: { model: 'fast-long-m' } },
        };
        expect(resolveTaskModel(settings, 'document')).toBe('fast-long-m');
    });

    it('覆盖值支持跨供应商模型名（不受 proModel 影响）', () => {
        const settings = {
            ...baseSettings,
            taskBudgets: { document: { model: 'gpt-5.6-sol' } },
        };
        expect(resolveTaskModel(settings, 'document')).toBe('gpt-5.6-sol');
    });

    it('没有 proModel 时回落到 defaultModel', () => {
        const settings = { defaultModel: 'only-default', flashModel: '', proModel: '' };
        expect(resolveTaskModel(settings, 'document')).toBe('only-default');
    });

    it('采样档位有明确归属（不落到未定义分支）', () => {
        expect(taskKindOfTask('document')).toBe('body-generation');
    });

    it('模式文档服务改用 resolveTaskModel 取模型', () => {
        expect(serviceSrc).toContain("resolveTaskModel(plugin.settings, 'document')");
        expect(serviceSrc).not.toMatch(/model:\s*plugin\.settings\.proModel\s*\|\|/);
    });
});
