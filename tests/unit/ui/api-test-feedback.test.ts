/**
 * api-test-feedback.test.ts — 连接测试必须有可见反馈（2026-12-02）
 *
 * 用户反馈：「按钮有反馈，但是没反馈信息，所以我也不知道具体问题是什么。」
 *
 * 真因（两处叠加）：
 * 1. 模型行测试按钮是 `try { await test } finally { 复原按钮 }`，**没有 catch**。
 *    测试过程抛异常时按钮被 finally 复原（所以「有反馈」），但结果区从未写入，
 *    用户看不到任何原因，异常还变成未处理 rejection 静默丢失。
 * 2. 结果区容器不在文档里（设置页重建 / 渠道详情未渲染）时直接 return，
 *    这次结果被丢掉，同样表现为「点了什么都没有」。
 *
 * 这里钉住：源码里测试按钮必须有 catch 且写入 error 结果；
 * 结果区缺失时不得丢弃（留待补渲染）。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const apiSource = fs.readFileSync(path.join(root, 'ui/settings/api-section.ts'), 'utf8');

describe('API 连接测试反馈', () => {
    it('测试按钮有 catch 分支，把异常写成 error 结果', () => {
        const block = apiSource.slice(
            apiSource.indexOf('testProviderConnectivity({'),
            apiSource.indexOf('testBtn.disabled = false;'),
        );
        expect(block).toContain('catch (e)');
        expect(block).toMatch(/level:\s*'error'/);
        expect(block).toContain('modelTestCrashed');
    });

    it('结果区不可用时不静默丢弃（保留在 Map 等补渲染）', () => {
        const block = apiSource.slice(
            apiSource.indexOf('private renderModelTestResults'),
            apiSource.indexOf('private renderProviderCapabilityRows'),
        );
        expect(block).toContain('isConnected');
        // 注释要说明「为什么不能直接丢」
        expect(block).toMatch(/补渲染|丢掉/);
    });

    it('关键提示文案走 i18n（zh/en 都有）', () => {
        const zh = fs.readFileSync(path.join(root, 'i18n/messages/zh-CN.ts'), 'utf8');
        const en = fs.readFileSync(path.join(root, 'i18n/messages/en-US.ts'), 'utf8');
        for (const key of ['modelTestCrashed', 'modelTestCrashHint']) {
            expect(zh).toContain(`${key}:`);
            expect(en).toContain(`${key}:`);
        }
    });
});
