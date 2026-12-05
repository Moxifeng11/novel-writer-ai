/**
 * character-batch-generation.test.ts — 人物批量生成的分批与失败诊断（AR66 缺陷 87）
 *
 * 真实事故：向导里一次生成 5 个人物，单次请求输出被上限截断，约 10 分钟后结果页
 * 显示「0 待保存」，除一条短暂 notice 外没有任何原因说明，用户既不知道失败原因，
 * 也拿不到 AI 原始输出。
 *
 * 契约：
 * - 生成按批进行（每批 2 个），避免单次输出超长被截断；
 * - 全部被丢弃时结果页必须给出原因、建议与可展开的原始输出。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const source = fs.readFileSync(path.join(root, 'ui/generate-character-modal.ts'), 'utf8');

describe('人物生成分批', () => {
    it('按 BATCH_SIZE 分批生成，而不是一次请求全部', () => {
        expect(source).toContain('const BATCH_SIZE = 2');
        expect(source).toContain('totalBatches');
        expect(source).toMatch(/for \(let batch = 0; batch < totalBatches; batch\+\+\)/);
    });

    it('每批传入本批数量与本批名称', () => {
        expect(source).toMatch(/batchCount/);
        expect(source).toMatch(/nameList\.slice\(batch \* BATCH_SIZE/);
    });
});

describe('全部丢弃时的诊断信息', () => {
    it('结果页渲染失败原因与原始输出入口', () => {
        expect(source).toContain('allDroppedTitle');
        expect(source).toContain('allDroppedHint');
        expect(source).toContain('allDroppedRawSummary');
        expect(source).toContain('_lastFailedRawOutput');
    });

    it('空结果且存在原始输出时保存现场', () => {
        expect(source).toMatch(/characters\.length === 0 && result\.content\.trim\(\)/);
    });
});
