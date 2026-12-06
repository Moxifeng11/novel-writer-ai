/**
 * ar76-settlement-relation-sync.test.ts — 结算后自动同步关系设定图（缺陷 117）
 *
 * 真实事故：`01-世界架构/关系状态.md` 有 1 对关系（沈默↔阿福，5 维数值 + 历史），
 * 但设定实体图读的是 `04-项目总控/设定图/关系.json`，内容始终是 `edges: []`。
 *
 * 根因：`syncRelationGraph` 只有「高级维护」弹窗里两个按钮会调用
 * （`ui/advanced-maintenance-modal.ts:145/:150`），结算完成**不触发**。
 * 用户看到的实体图因此永远没有关系边。
 *
 * 契约：结算产物落盘后自动跑一次 `syncRelationGraph(project, false)`；
 * 失败只告警，不阻断结算（关系同步是派生增强，不是结算成立条件）。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const runner = fs.readFileSync(path.join(root, 'engine/step-runner.ts'), 'utf8');

describe('结算后自动同步关系设定图', () => {
    it('结算成功路径调用 syncRelationGraph(project, false)', () => {
        expect(runner).toMatch(/syncRelationGraph\(project,\s*false\)/);
    });

    it('同步失败只 warn，不 throw（不阻断结算结果）', () => {
        // 调用点必须在 try/catch 里，且 catch 只 log.warn
        expect(runner).toMatch(/try\s*\{[\s\S]{0,200}syncRelationGraph\(project,\s*false\)[\s\S]{0,400}catch[\s\S]{0,120}log\.warn/);
    });

    it('同步在结算产物写入之后执行（顺序断言）', () => {
        const artifactIdx = runner.indexOf('settlementArtifactNotice(artifactReport)');
        const syncIdx = runner.indexOf('syncRelationGraph(project, false)');
        expect(artifactIdx).toBeGreaterThan(0);
        expect(syncIdx).toBeGreaterThan(artifactIdx);
    });

    it('注释说明为何需要自动同步（关系状态.md 与关系.json 是两份）', () => {
        expect(runner).toContain('关系.json');
        expect(runner).toMatch(/高级维护|手动/);
    });
});
