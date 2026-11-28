/**
 * distill-batch-service — 批量蒸馏编排
 *
 * 验收：逐章状态 processing→done/failed、模型失败计数、取消生效。
 */
import { describe, it, expect } from 'vitest';
import { MockFileSystem } from '../../../shared/file-system-port';
import { runDistillBatch } from '../../../engine/distill-batch-service';
import type { DistillCandidate } from '../../../shared/distill-status';
import type { DistillState } from '../../../shared/distill-state';

const PROJECT = '长篇小说/书A';

function candidate(n: number, status: DistillCandidate['status'] = 'missing'): DistillCandidate {
    return {
        path: `${PROJECT}/03-大纲与章节/正文/第1卷/第${n}章_正文.md`,
        chapterName: `第${n}章`,
        chapterNum: n,
        bodyHash: 'old',
        status,
    };
}

describe('runDistillBatch', () => {
    it('逐章 processing→保存/失败，跳过 done', async () => {
        const fs = new MockFileSystem();
        for (let n = 1; n <= 3; n++) {
            await fs.mkdir(`${PROJECT}/03-大纲与章节/正文/第1卷`);
            await fs.write(candidate(n).path, `第${n}章正文`);
        }
        const states: Array<{ path: string; state: DistillState }> = [];
        const progress: number[] = [];
        const result = await runDistillBatch({
            fs,
            callAI: async () => 'SC|1|山门|1|林昭|清晨\nEL|事件|无|紧张|无|无|老道士',
            saveArtifacts: async (_raw, path) => !path.includes('第2章'),
            writeState: async (path, state) => {
                states.push({ path, state });
                await fs.write(`${path}.蒸馏状态.json`, JSON.stringify(state));
            },
            onProgress: (done) => progress.push(done),
        }, [candidate(1), candidate(2), candidate(3, 'done')]);

        expect(result.saved).toBe(1);
        expect(result.failed).toBe(1);
        expect(progress).toEqual([1, 2]);
        expect(states.filter((item) => item.state.status === 'processing')).toHaveLength(2);
        expect(states.some((item) => item.path.includes('第2章') && item.state.status === 'failed')).toBe(true);
        // done 章节不调用模型/不写状态
        expect(states.some((item) => item.path.includes('第3章'))).toBe(false);
    });

    it('取消后停止后续章节', async () => {
        const fs = new MockFileSystem();
        await fs.mkdir(`${PROJECT}/03-大纲与章节/正文/第1卷`);
        for (let n = 1; n <= 3; n++) await fs.write(candidate(n).path, `第${n}章正文`);
        let calls = 0;
        const result = await runDistillBatch({
            fs,
            callAI: async () => {
                calls += 1;
                return 'SC|1|山门|1|林昭|清晨\nEL|事件|无|紧张|无|无|老道士';
            },
            saveArtifacts: async () => true,
            writeState: async () => undefined,
            isCancelled: () => calls >= 1,
        }, [candidate(2), candidate(3)]);
        expect(result.cancelled).toBe(true);
        expect(result.saved).toBe(1);
        expect(calls).toBe(1);
    });
});
