/**
 * distill-backflow-service — 协议 v2 回写权威数据
 *
 * 验收：人物连续性追加（带章名去重）、承诺新增、时间线追加、统计正确。
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { MockFileSystem } from '../../../shared/file-system-port';
import { parseDistillProtocol } from '../../../shared/distill-protocol';
import { pjPromiseLedger, pjTimelineBoard, pjSceneVisitLedgerFile } from '../../../shared/paths';
import { applyDistillProtocolBackflow } from '../../../engine/distill-backflow-service';

const PROJECT = '长篇小说/书A';
const CHAR_DIR = `${PROJECT}/01-世界架构/人物`;
const RAW = [
    'SC|1|山门|1|林昭|清晨',
    '- 林昭拒绝缴械',
    'EL|林昭在山门拒绝缴械，章末仍在山门。|无|从犹豫转为坚定|无|伤势/疲劳:右手擦伤;财务现状:现金23元;随身物品:断剑;位置:山门|老道士：守门人',
    'PI|林昭|断剑|获得|1|随身携带',
    'CR|林昭|老道士|师徒|老道士收她为徒',
    'OL|悬念|老道士为何说她来早了|林昭|15|18|高',
    'DT|公元-2-4-17|公元-2-4-17|清晨|清晨|对话|高|山门对峙|清晨山门',
    '[蒸馏完毕]',
].join('\n');

function characterContent(): string {
    return [
        '---',
        '姓名: 林昭',
        '身份: 主角',
        '已知信息: ""',
        '伤势: ""',
        '持有物品: ""',
        '当前位置: ""',
        '当前情绪: ""',
        '---',
        '',
        '# 林昭',
    ].join('\n');
}

describe('applyDistillProtocolBackflow', () => {
    let fs: MockFileSystem;

    beforeEach(async () => {
        fs = new MockFileSystem();
        await fs.mkdir(CHAR_DIR);
        await fs.write(`${CHAR_DIR}/林昭.md`, characterContent());
    });

    async function writeMany(writes: Array<{ path: string; content: string }>): Promise<void> {
        for (const write of writes) {
            const dir = write.path.substring(0, write.path.lastIndexOf('/'));
            if (dir) await fs.mkdir(dir).catch(() => undefined);
            await fs.write(write.path, write.content);
        }
    }

    it('人物连续性/承诺/时间线全部落盘，重复应用幂等', async () => {
        const protocol = parseDistillProtocol(RAW);
        const first = await applyDistillProtocolBackflow({} as never, fs, PROJECT, '第3章', 3, protocol, { writeMany });
        expect(first.characterApplied).toBeGreaterThan(0);
        expect(first.promiseApplied).toBe(1);
        expect(first.timelineApplied).toBe(1);
        expect(first.sceneVisitsApplied).toBeGreaterThan(0);
        expect(first.relationshipApplied).toBeGreaterThan(0);
        expect(first.filesWritten).toBeGreaterThanOrEqual(5);

        const character = await fs.read(`${CHAR_DIR}/林昭.md`);
        expect(character).toContain('伤势:');
        expect(character).toContain('右手擦伤（第3章）');
        expect(character).toContain('断剑（第3章 获得）');
        expect(character).toContain('当前位置: 山门');
        expect(character).toContain('当前情绪: 从犹豫转为坚定');

        const promises = await fs.read(pjPromiseLedger(PROJECT));
        expect(promises).toContain('老道士为何说她来早了');
        expect(promises).toContain('第15章');

        const timeline = await fs.read(pjTimelineBoard(PROJECT));
        expect(timeline).toContain('山门对峙');
        expect(timeline).toContain('公元-2-4-17');

        const relationship = await fs.read(`${PROJECT}/01-世界架构/关系状态.md`);
        expect(relationship).toContain('林昭 ↔ 老道士');
        expect(relationship).toContain('trust');

        const visits = await fs.read(pjSceneVisitLedgerFile(PROJECT));
        expect(visits).toContain('山门');
        expect(visits).toContain('第3章');

        // 重复应用：同章同值不重复追加
        const before = await fs.read(`${CHAR_DIR}/林昭.md`);
        await applyDistillProtocolBackflow({} as never, fs, PROJECT, '第3章', 3, protocol, { writeMany });
        const after = await fs.read(`${CHAR_DIR}/林昭.md`);
        expect(after.match(/右手擦伤（第3章）/g)).toHaveLength(1);
        expect(after.length).toBeGreaterThanOrEqual(before.length);
    });

    it('权威账本存在但读失败：中止回写，不覆盖旧数据', async () => {
        const promisePath = pjPromiseLedger(PROJECT);
        await fs.write(promisePath, '# 承诺账本\n\n| 1 | 旧承诺 | 悬念 | 第1章 | 甲 | 第3章 | open | 第1章 | 保留 |\n');
        const original = await fs.read(promisePath);
        let failPromiseRead = true;
        const brokenFs = new class extends MockFileSystem {
            async read(path: string): Promise<string> {
                if (failPromiseRead && path === promisePath) throw new Error('模拟账本读取失败');
                return super.read(path);
            }
        }();
        await brokenFs.mkdir(CHAR_DIR);
        await brokenFs.write(`${CHAR_DIR}/林昭.md`, characterContent());
        await brokenFs.write(promisePath, original);
        const writes: Array<{ path: string; content: string }> = [];

        await expect(applyDistillProtocolBackflow(
            {} as never,
            brokenFs,
            PROJECT,
            '第3章',
            3,
            parseDistillProtocol(RAW),
            { writeMany: async (items) => { writes.push(...items); } },
        )).rejects.toThrow('读取承诺账本失败');
        expect(writes).toEqual([]);
        failPromiseRead = false;
        expect(await brokenFs.read(promisePath)).toBe(original);
    });

    it('人物不存在时计入 characterSkipped，不抛错', async () => {
        const protocol = parseDistillProtocol(RAW.replace(/林昭/g, '不存在的人'));
        const result = await applyDistillProtocolBackflow({} as never, fs, PROJECT, '第3章', 3, protocol, { writeMany });
        expect(result.characterSkipped).toBeGreaterThan(0);
        expect(result.filesWritten).toBeGreaterThanOrEqual(1);
    });
});
