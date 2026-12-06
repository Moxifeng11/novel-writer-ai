/**
 * ar75-one-click-gate.test.ts — 「一键完成」不再逐步骤弹确认框（AR75 缺陷 109）
 *
 * 真实事故：点「🚀 一键完成本章」后，流程在正文、质量控制、分析报告三个高成本步骤
 * 各弹一次「即将执行…确认后开始」，实测需手动点 2–3 次确认，与「一键」语义矛盾。
 * 更隐蔽的后果：用户中途离开，流程就静默停在那里——实测「分析报告」卡了 319 秒，
 * 实际是在等「开始」确认框，一度被误判为模型很慢。
 *
 * 契约：
 *   - 「一键完成/逐步完成」运行期间 confirmStepGate 自动放行；
 *   - 运行结束（含异常/cancel）必须复位标志，否则之后的手动单步执行会被静默放行；
 *   - 手动单步/重试路径仍按用户 stepGateMode 设置弹确认。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const view = fs.readFileSync(path.join(root, 'ui/full-writer-view.ts'), 'utf8');

describe('一键完成的步骤门禁', () => {
    it('声明运行期标志', () => {
        expect(view).toMatch(/private oneClickRunActive = false;/);
    });

    it('门禁在标志为真时直接放行，不弹确认框', () => {
        expect(view).toMatch(/confirmStepGate:[\s\S]{0,220}this\.oneClickRunActive\s*\?\s*Promise\.resolve\(true\)/);
    });

    it('运行时置位、finally 复位（异常/取消也不泄漏）', () => {
        expect(view).toMatch(/this\.oneClickRunActive = true;/);
        expect(view).toMatch(/\}\s*finally\s*\{\s*this\.oneClickRunActive = false;/);
    });

    it('手动单步执行仍在标志为假时走确认弹窗', () => {
        expect(view).toMatch(/OperationConfirmModal\.confirm\(this\.app,\s*\{\s*title: t\('settings\.writing\.stepGateDialogTitle'/);
    });
});
