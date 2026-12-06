/**
 * ar74-outline-batching.test.ts — 大纲分批生成（AR74 缺陷 101）
 *
 * 真实事故：剧本项目目标 90 集，点「分集大纲 → AI 生成」后按钮只有一个静态「生成中…」，
 * 301 秒后超时，编辑区仍是空骨架——一次请求要求模型产出 90 集大纲，永远跑不完。
 *
 * 契约：
 *   - `planOutlineBatches` 把目标单元切成固定上限的批次；
 *   - 批次覆盖 1..total 且连续无重叠；
 *   - 生成器在大纲类且批数 > 1 时按批请求，批间检查 signal.aborted；
 *   - 单批为空不丢弃已生成批次。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { planOutlineBatches } from '../../../engine/mode-document-writer';

const root = path.resolve(__dirname, '../../..');
const writerSrc = fs.readFileSync(path.join(root, 'engine/mode-document-writer.ts'), 'utf8');
const serviceSrc = fs.readFileSync(path.join(root, 'engine/mode-doc-service.ts'), 'utf8');
const modalSrc = fs.readFileSync(path.join(root, 'ui/mode-document-modal.ts'), 'utf8');

describe('大纲分批计划', () => {
    it('90 集按 6 集一批切分（实测 6 集/批单批 40–60 秒）', () => {
        const batches = planOutlineBatches(90);
        expect(batches.length).toBe(15);
        expect(batches[0]).toEqual({ start: 1, end: 6 });
        expect(batches[14]).toEqual({ start: 85, end: 90 });
    });

    it('批次连续覆盖且无重叠', () => {
        const batches = planOutlineBatches(37, 10);
        expect(batches).toEqual([
            { start: 1, end: 10 },
            { start: 11, end: 20 },
            { start: 21, end: 30 },
            { start: 31, end: 37 },
        ]);
    });

    it('目标为 0 或负数时返回空数组', () => {
        expect(planOutlineBatches(0)).toEqual([]);
        expect(planOutlineBatches(-5)).toEqual([]);
    });

    it('单批能装下时只返回一批（保持原「一次生成整份」）', () => {
        expect(planOutlineBatches(6).length).toBe(1);
    });
});

describe('分批生成接线', () => {
    it('生成器按批请求并在批间检查取消', () => {
        expect(writerSrc).toMatch(/planOutlineBatches\(targetUnits\)/);
        expect(writerSrc).toMatch(/batches\.length > 1/);
        expect(writerSrc).toMatch(/options\.signal\?\.aborted/);
        expect(writerSrc).toMatch(/options\.onBatch\?\./);
    });

    it('单批为空时不丢弃已生成批次', () => {
        expect(writerSrc).toMatch(/if \(text\) parts\.push\(text\)/);
    });

    it('service 与弹窗透传 onBatch 进度', () => {
        expect(serviceSrc).toMatch(/onBatch\?: \(batch: number, totalBatches: number, startUnit: number, endUnit: number\)/);
        expect(serviceSrc).toMatch(/onBatch: options\.onBatch/);
        expect(modalSrc).toMatch(/onBatch: \(batch, total, start, end\)/);
        expect(modalSrc).toMatch(/t\('modeDoc\.generatingBatch'/);
    });

    it('已完成后按实际批速度估算剩余时间（ETA）', () => {
        expect(modalSrc).toMatch(/doneBatches/);
        expect(modalSrc).toMatch(/t\('modeDoc\.generatingBatchEta'/);
        const zh = fs.readFileSync(path.join(root, 'i18n/messages/zh-CN.ts'), 'utf8');
        const en = fs.readFileSync(path.join(root, 'i18n/messages/en-US.ts'), 'utf8');
        expect(zh).toMatch(/generatingBatchEta:[\s\S]*预计剩余约 \{minutes\} 分钟/);
        expect(en).toMatch(/generatingBatchEta:[\s\S]*\{minutes\} min remaining/);
    });
});
