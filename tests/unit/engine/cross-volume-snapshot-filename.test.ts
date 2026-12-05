/**
 * AR55 缺陷 73：跨卷状态快照用未消毒的卷名拼文件名，非法字符导致写盘失败或写到子目录。
 *
 * 复现（真实路径）：Agent 工具 `generate_cross_volume_snapshot`（`host-tools.ts:2334`）
 * 的 `volume` 参数由模型/用户自由填写，直接传进
 * `generateCrossVolumeSnapshot(app, project, volumeName)`。
 * 该函数只做 `parseVolumeNumberFromText(volumeName) > 0` 校验（能解析出数字即可），
 * 随后用**原始字符串**拼路径：
 *
 *   `${pjControlDir(project)}/${volumeName}_状态快照.md`
 *
 * 卷名来自用户可编辑的分卷大纲（`**卷名**：《XX》`），完全可能含
 * `/ : ? * " < > |` 或超长中文。含 `/` 会写到不存在的子目录（写盘失败或错位落盘），
 * 含 `:` 在 Windows 直接失败，超长名在 macOS/Linux 超 255 字节失败。
 * 同仓已有 `sanitizeName`（控制字符/保留名/超长截断+哈希）却没有用在这里，
 * 而同文件的 `chapter-utils.ts#getChapterFileName` 已经走了 `safeName`。
 */
import { describe, expect, it } from 'vitest';
import { Vault } from 'obsidian';
import { generateCrossVolumeSnapshot } from '@/engine/cross-volume-snapshot-service';

interface MockVault extends Vault {
    _seedFile(path: string, content: string): unknown;
    _store: Map<string, string>;
}

function makeEnv(seed: Record<string, string> = {}) {
    const vault = new Vault() as MockVault;
    const app = { vault } as never;
    for (const [path, content] of Object.entries(seed)) vault._seedFile(path, content);
    return { app, vault, deps: { app } as never };
}

const PROJECT = '长篇小说/卷名测试';
const CONTROL_DIR = `${PROJECT}/04-项目总控`;

describe('AR55 跨卷快照文件名对卷名消毒（缺陷 73）', () => {
    it('普通卷名正常生成（基准）', async () => {
        const { deps, vault } = makeEnv();
        const out = await generateCrossVolumeSnapshot(deps, PROJECT, '第1卷');
        expect(out.ok).toBe(true);
        const paths = [...vault._store.keys()];
        expect(paths.some(p => p === `${CONTROL_DIR}/第1卷_状态快照.md`)).toBe(true);
    });

    it('卷名含 / 时不得写到子目录（消毒成单段文件名）', async () => {
        const { deps, vault } = makeEnv();
        const out = await generateCrossVolumeSnapshot(deps, PROJECT, '第1卷/上');
        expect(out.ok).toBe(true);
        const paths = [...vault._store.keys()];
        const written = paths.filter(p => p.endsWith('_状态快照.md'));
        expect(written).toHaveLength(1);
        // 必须是 04-项目总控 下的单个文件名段，不能多出目录层
        const rel = written[0].slice(`${CONTROL_DIR}/`.length);
        expect(rel.includes('/')).toBe(false);
        expect(written[0].startsWith(`${CONTROL_DIR}/`)).toBe(true);
    });

    it('卷名含 Windows 非法字符时不产生非法文件名', async () => {
        const illegal = '第1卷:*?"<>|';
        const { deps, vault } = makeEnv();
        const out = await generateCrossVolumeSnapshot(deps, PROJECT, illegal);
        expect(out.ok).toBe(true);
        const written = [...vault._store.keys()].filter(p => p.endsWith('_状态快照.md'));
        expect(written).toHaveLength(1);
        const fileName = written[0].split('/').pop() || '';
        // 不得残留任何 Windows 非法文件名字符
        expect(/[\\/:*?"<>|]/.test(fileName)).toBe(false);
    });

    it('超长卷名被截断且保留稳定哈希（不会超 255 字节）', async () => {
        const longName = `第1卷${'很长的卷名'.repeat(40)}`;
        const { deps, vault } = makeEnv();
        const out = await generateCrossVolumeSnapshot(deps, PROJECT, longName);
        expect(out.ok).toBe(true);
        const written = [...vault._store.keys()].filter(p => p.endsWith('_状态快照.md'));
        expect(written).toHaveLength(1);
        const fileName = written[0].split('/').pop() || '';
        expect(new TextEncoder().encode(fileName).length).toBeLessThanOrEqual(255);
    });

    it('卷名无数字时仍拒绝（既有校验回归）', async () => {
        const { deps, vault } = makeEnv();
        const out = await generateCrossVolumeSnapshot(deps, PROJECT, '无序章');
        expect(out.ok).toBe(false);
        expect(out.ok === false && out.error).toBe('invalid-volume');
        expect([...vault._store.keys()].some(p => p.endsWith('_状态快照.md'))).toBe(false);
    });
});

describe('AR55 cross-volume-integration 读写同规则（缺陷 73 同源）', () => {
    it('generateSnapshot 与 getSnapshotContext 对同一卷名使用同一路径', async () => {
        const { CrossVolumeIntegrator } = await import('@/engine/cross-volume-integration');
        const { Vault } = await import('obsidian');
        const vault = new Vault() as MockVault;
        const app = { vault } as never;
        const integrator = new CrossVolumeIntegrator(app);

        const volume = '第1卷/上';
        // 生成（写）后立刻读回：若两侧路径规则不一致，就读不到
        await integrator.generateSnapshot(PROJECT, volume, `${PROJECT}/04-项目总控`);
        const context = await integrator.getSnapshotContext(PROJECT, volume);
        expect(context.length).toBeGreaterThan(0);
        expect(context).toContain('状态快照');

        // 落盘必须只有单段文件名，不产生子目录
        const written = [...vault._store.keys()].filter(p => p.endsWith('_状态快照.md'));
        expect(written).toHaveLength(1);
        const rel = written[0].slice(`${PROJECT}/04-项目总控/`.length);
        expect(rel.includes('/')).toBe(false);
    });
});
