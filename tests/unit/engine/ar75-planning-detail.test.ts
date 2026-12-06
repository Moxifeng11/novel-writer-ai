/**
 * ar75-planning-detail.test.ts — 规划/可选步骤未达标时带出具体缺失小节（AR75 缺陷 113）
 *
 * 真实事故：第 3 章一键完成时停在规划阶段，界面只有
 *   「⚠️ outline 已保存但未达完成标准（部分小节缺失），已继续后续步骤」
 *   「规划不完整（缺少 outline），已停止在本步」
 * 用户不知道 outline 到底缺哪个小节，只能盲目重跑或逐个试。
 *
 * `ChapterStateManager.stepMissing` 里其实有具体明细（如「卷内定位」「章节范围」），
 * 编排器只是没把它带进文案。
 *
 * 契约：
 *   - 可选步骤未达标：文案带 `{fields}`（具体缺失小节）；
 *   - 规划不完整：每个缺失模块后附「（缺 A/B）」；
 *   - 校验没返回明细时用占位文案，不显示空括号；
 *   - 中文全部走 t()，不在 UI 层新增中文字面量。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const orchestrator = fs.readFileSync(path.join(root, 'ui/full-writer/chapter-orchestrator.ts'), 'utf8');
const zh = fs.readFileSync(path.join(root, 'i18n/messages/zh-CN.ts'), 'utf8');
const en = fs.readFileSync(path.join(root, 'i18n/messages/en-US.ts'), 'utf8');

describe('规划未达标的明细提示', () => {
    it('规划不完整时把每个模块的缺失小节带出来', () => {
        expect(orchestrator).toMatch(/state\.stepMissing\?\.\[key\]/);
        expect(orchestrator).toMatch(/t\('fullwriter\.co\.planningMissingField',\s*\{\s*module: key,\s*fields:/);
    });

    it('可选步骤未达标时带出 stepMissing 明细', () => {
        expect(orchestrator).toMatch(/this\.deps\.state\.stepMissing\?\.\[stepKey\]/);
        expect(orchestrator).toMatch(/t\('fullwriter\.co\.savedBelowStandard',\s*\{[\s\S]{0,120}fields:/);
    });

    it('无明细时有占位文案，不出现空括号', () => {
        expect(orchestrator).toMatch(/t\('fullwriter\.co\.fieldsUnknown'\)/);
        expect(zh).toMatch(/fieldsUnknown:/);
        expect(en).toMatch(/fieldsUnknown:/);
    });

    it('新增文案键齐备（中英各一条）', () => {
        expect(zh).toMatch(/planningMissingField:\s*'\{module\}（缺 \{fields\}）'/);
        expect(en).toMatch(/planningMissingField:\s*'\{module\} \(missing \{fields\}\)'/);
    });

    it('编排器里没有新增中文字面量（文案全走 t()）', () => {
        // 只检查本次新增的拼接逻辑：不应出现「（缺 」「部分小节缺失」这类直写中文
        expect(orchestrator).not.toContain('（缺 ');
        // 「部分小节缺失」在历史注释里出现过，这里只禁止它出现在文案参数位置
        expect(orchestrator).not.toMatch(/savedBelowStandard',\s*\{\s*step:\s*stepKey\s*\}\)/);
    });
});
