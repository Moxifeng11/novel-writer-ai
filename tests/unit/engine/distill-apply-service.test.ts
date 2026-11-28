/**
 * distill-apply-service — 「一键应用」落盘（T9 切片2）
 *
 * 验收：
 * ① 本章 C/EL/T 等写入剧情记忆摘要的受管块；摘要不存在时自动创建
 * ② 重复应用幂等；结算重写摘要时受管块不丢
 * ③ PH/OP 回填已有相邻章摘要；目标摘要不存在时跳过并计数
 * ④ 只写派生记忆，不碰权威数据表
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { MockFileSystem } from '../../../shared/file-system-port';
import { buildDistillRecord, buildProtocolRecord, parseDistillRecord, serializeDistillRecord } from '../../../shared/distill-records';
import { parseDistillLines } from '../../../shared/distill-contract';
import { pjChapterDigestFile } from '../../../shared/paths';
import { applyDistillBackflow } from '../../../engine/distill-apply-service';
import { buildChapterDigest, parseChapterDigest, writeChapterDigest } from '../../../engine/memory/chapter-digest';

const PROJECT = '长篇小说/书A';

const RAW = [
    'C|第5章 雨夜|主角夺回剑谱|有人在山门外等他|山门开启来人是师兄|我这把剑不认第二个人',
    'EL|夺回剑谱后发现有内应，追杀者其实是师兄派来',
    'T|公元-2-4-15|公元-2-4-16|正常',
    'CF|剑谱下落|推进|藏剑阁已空',
    'PH|他在山门外看见一个不该出现的人',
    'OP|师兄把剑谱放在桌上，说了一句他听不懂的话',
].join('\n');

function makeRecord(): ReturnType<typeof buildDistillRecord> {
    return buildDistillRecord(parseDistillLines(RAW), '第5章 雨夜', 5, { errors: [], warnings: [] }, '2026-11-29T00:00:00.000Z');
}

describe('蒸馏清单一键应用', () => {
    let fs: MockFileSystem;

    beforeEach(async () => {
        fs = new MockFileSystem();
        await fs.mkdir(PROJECT);
    });

    it('摘要不存在时创建，并写入 C/EL/T 受管块', async () => {
        const result = await applyDistillBackflow({} as never, fs, PROJECT, makeRecord());
        expect(result.appliedItems).toBeGreaterThan(0);

        const digestPath = pjChapterDigestFile(PROJECT, '第5章 雨夜');
        expect(result.digestPath).toBe(digestPath);
        const content = await fs.read(digestPath);
        expect(content).toContain('NW-DISTILL:START');
        expect(content).toContain('- 章节摘要：主角夺回剑谱');
        expect(content).toContain('- 事件线：');
        expect(content).toContain('- 时间跨度：公元-2-4-15 → 公元-2-4-16');

        const digest = parseChapterDigest(content);
        expect(digest?.distillSummary).toBe('主角夺回剑谱');
        expect(digest?.distillHook).toBe('有人在山门外等他');
    });

    it('重复应用幂等，且更新为新摘要', async () => {
        await applyDistillBackflow({} as never, fs, PROJECT, makeRecord());
        const updated = buildDistillRecord(
            parseDistillLines(RAW.replace('主角夺回剑谱', '主角夺回剑谱并发现内应')),
            '第5章 雨夜', 5, { errors: [], warnings: [] }, '2026-11-29T01:00:00.000Z',
        );
        await applyDistillBackflow({} as never, fs, PROJECT, updated);

        const content = await fs.read(pjChapterDigestFile(PROJECT, '第5章 雨夜'));
        expect(content.match(/NW-DISTILL:START/g)).toHaveLength(1);
        expect(content).toContain('主角夺回剑谱并发现内应');
    });

    it('相邻章摘要存在时回填 PH/OP，缺失时跳过并计数', async () => {
        await fs.write(pjChapterDigestFile(PROJECT, '第4章'), '# 第4章 剧情摘要\n\n- 关键事件：旧事件\n');
        // 第6章摘要不存在 → OP 应跳过
        const result = await applyDistillBackflow({} as never, fs, PROJECT, makeRecord());

        const prev = await fs.read(pjChapterDigestFile(PROJECT, '第4章'));
        expect(prev).toContain('第4章 章尾悬念 ← 他在山门外看见一个不该出现的人');
        expect(result.backfillApplied).toBe(1);
        expect(result.backfillSkipped).toBe(1);
        expect(result.outlineApplied).toBe(0);
        expect(result.outlineSkipped).toBe(4);

        const current = await fs.read(pjChapterDigestFile(PROJECT, '第5章 雨夜'));
        expect(current).toContain('第6章 章首承接 ← 师兄把剑谱放在桌上');
    });

    it('PH/OP 同时回填相邻章大纲摘要与信息规划（缺失跳过、重复幂等）', async () => {
        const stepRoot = `${PROJECT}/03-大纲与章节/步骤结果/第1卷`;
        await fs.mkdir(`${stepRoot}/第4章`);
        await fs.mkdir(`${stepRoot}/第6章`);
        await fs.write(`${stepRoot}/第4章/第4章_大纲摘要.md`, '# 第4章 大纲摘要\n\n- **结尾钩子**：旧钩子\n');
        await fs.write(`${stepRoot}/第4章/第4章_信息规划.md`, '# 第4章 信息规划\n\n## 章末钩子\n- 钩子内容：旧内容\n');
        await fs.write(`${stepRoot}/第6章/第6章_大纲摘要.md`, '# 第6章 大纲摘要\n\n- **结尾钩子**：待定\n');

        const first = await applyDistillBackflow({} as never, fs, PROJECT, makeRecord());
        expect(first.outlineApplied).toBe(3);
        expect(first.outlineSkipped).toBe(1);

        const outline4 = await fs.read(`${stepRoot}/第4章/第4章_大纲摘要.md`);
        expect(outline4).toContain('- **结尾钩子**：旧钩子');
        expect(outline4).toContain('- 章尾悬念：他在山门外看见一个不该出现的人');
        const plan4 = await fs.read(`${stepRoot}/第4章/第4章_信息规划.md`);
        expect(plan4).toContain('- 章末钩子：他在山门外看见一个不该出现的人');
        const outline6 = await fs.read(`${stepRoot}/第6章/第6章_大纲摘要.md`);
        expect(outline6).toContain('- 章首承接：师兄把剑谱放在桌上，说了一句他听不懂的话');

        await applyDistillBackflow({} as never, fs, PROJECT, makeRecord());
        const outline4Again = await fs.read(`${stepRoot}/第4章/第4章_大纲摘要.md`);
        expect(outline4Again.match(/章尾悬念：他在山门外/g)).toHaveLength(1);
    });

    it('云笔协议 v2 侧车：写本章摘要，不做 PH/OP 相邻章补写', async () => {
        const raw = [
            'SC|1|山门|1|林昭|清晨',
            '- 林昭拒绝缴械',
            'EL|林昭在山门拒绝缴械，章末仍在山门。|无|紧张|无|位置:山门|老道士：守门人',
            'PI|林昭|断剑|获得|1|随身携带',
            'OL|悬念|老道士为何说她来早了|林昭|5|8|高',
            'DT|公元-2-4-20|公元-2-4-20|清晨|清晨|对话|高|山门对峙|清晨山门',
            '[蒸馏完毕]',
        ].join('\n');
        const record = buildProtocolRecord(raw, '第5章 雨夜', 5, '2026-11-29T00:00:00.000Z', 1);
        const round = parseDistillRecord(serializeDistillRecord(record));
        expect(round?.protocol?.是否有效).toBe(true);
        expect(round?.rawProtocol).toContain('SC|1|山门');

        const result = await applyDistillBackflow({} as never, fs, PROJECT, record);
        expect(result.appliedItems).toBeGreaterThan(0);
        expect(result.backfillApplied).toBe(0);
        expect(result.outlineApplied).toBe(0);

        const content = await fs.read(pjChapterDigestFile(PROJECT, '第5章 雨夜'));
        expect(content).toContain('NW-DISTILL:START');
        expect(content).toContain('云笔协议 v2');
        expect(content).toContain('林昭在山门拒绝缴械');
    });

    it('结算重写摘要时保留受管块', async () => {
        await applyDistillBackflow({} as never, fs, PROJECT, makeRecord());
        const digestPath = pjChapterDigestFile(PROJECT, '第5章 雨夜');

        const settlementDigest = buildChapterDigest({
            chapterKey: '第5章 雨夜',
            bodyText: '结算后的新结尾。',
            events: ['结算事件'],
            generatedAt: '2026-11-29T02:00:00.000Z',
        });
        await writeChapterDigest({} as never, fs, PROJECT, settlementDigest);

        const content = await fs.read(digestPath);
        expect(content).toContain('结算事件');
        expect(content).toContain('NW-DISTILL:START');
        expect(content).toContain('- 章节摘要：主角夺回剑谱');
    });
});
