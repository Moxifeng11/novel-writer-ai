/**
 * AR54 缺陷 71：目标模式的「指针更新失败」被吞，新目标成为孤儿且后续进度记到旧目标上。
 *
 * 数据布局（services/goal-service.ts）：
 *   `<项目>/04-项目总控/goal/<id>.json`  目标本体
 *   `<项目>/04-项目总控/goal/latest.md` 指针（一行 = 当前目标 id）
 *
 * 旧 `save()`：
 *   1. fileTx 写 `<id>.json`（成功）
 *   2. fileTx 写 `latest.md`（失败时 catch 只 log.warn，然后 **正常返回 path**）
 *
 * 复现（真实路径）：
 *   用户已有目标 A（latest.md → A）。让 Agent `create_goal` 建目标 B：
 *   步骤 1 写入 B.json 成功，步骤 2 写 latest.md 失败（文件被占用/权限/磁盘满）→
 *   `save()` 返回成功、工具回「目标已创建：B」。
 *   但 `readLatest()` 仍读 latest.md → 返回 **A**：
 *   - 用户 `read_goal` 看到的是旧目标 A，B 看起来从未建过；
 *   - 之后 `update_goal` 把进度 append 到 A 上（以为在推进 B）；
 *   - B.json 成为永远读不到的孤儿。
 *
 * 修复要求：指针写失败必须让 `save()` 抛错（工具据此报失败），否则调用方无法感知
 * 「本体已写但当前目标没切过去」这种半成品状态。
 */
import { describe, expect, it, vi } from 'vitest';
import { App, TFile, Vault } from 'obsidian';
import { GoalService } from '@/services/goal-service';
import { createGoal } from '@/shared/goal-model';
import { pjGoalDir } from '@/shared/paths';

const PROJECT = '长篇小说/目标测试';
const GOAL_DIR = pjGoalDir(PROJECT);
const POINTER = `${GOAL_DIR}/latest.md`;

interface MockVault extends Vault {
    _seedFile(path: string, content: string): unknown;
    readByPath(path: string): Promise<string>;
    _store: Map<string, string>;
}

/** 最小 FileTxService：直接写文件（模拟 fileTx.run 成功路径） */
function makeFileTx(vault: MockVault, failOn: (path: string) => boolean = () => false) {
    return {
        run: async (_project: string, writes: Array<{ path: string; content: string }>) => {
            for (const write of writes) {
                if (failOn(write.path)) throw new Error(`写入失败（模拟）：${write.path}`);
                vault._store.set(write.path, write.content);
            }
            return { id: 'tx', state: 'committed', ops: [] };
        },
    } as never;
}

function makeEnv(seed: Record<string, string> = {}) {
    const vault = new Vault() as MockVault;
    const app = new App();
    app.vault = vault;
    for (const [path, content] of Object.entries(seed)) vault._seedFile(path, content);
    return { app, vault };
}

describe('AR54 目标指针写入失败不得被吞（缺陷 71）', () => {
    it('指针写失败时 save 必须抛错（旧实现返回成功）', async () => {
        const { app, vault } = makeEnv();
        const service = new GoalService(app, makeFileTx(vault, path => path === POINTER));
        const goal = createGoal('目标B', '完成 B');
        await expect(service.save(PROJECT, goal)).rejects.toThrow();
    });

    it('指针写失败后 readLatest 不会把新目标当成当前目标（避免「假成功」）', async () => {
        const oldGoal = createGoal('目标A', '完成 A');
        const { app, vault } = makeEnv({
            [`${GOAL_DIR}/${oldGoal.id}.json`]: JSON.stringify(oldGoal),
            [POINTER]: oldGoal.id + '\n',
        });
        const service = new GoalService(app, makeFileTx(vault, path => path === POINTER));
        const newGoal = createGoal('目标B', '完成 B');
        await service.save(PROJECT, newGoal).catch(() => undefined);
        // 指针没更新：readLatest 仍返回 A（这正是不能静默成功的理由）
        const latest = await service.readLatest(PROJECT);
        expect(latest?.id).toBe(oldGoal.id);
    });

    it('指针写成功时 readLatest 返回新目标（正常路径回归）', async () => {
        const { app, vault } = makeEnv();
        const service = new GoalService(app, makeFileTx(vault));
        const goal = createGoal('目标C', '完成 C');
        await service.save(PROJECT, goal);
        const latest = await service.readLatest(PROJECT);
        expect(latest?.id).toBe(goal.id);
        expect(latest?.title).toBe('目标C');
    });

    it('本体写失败时不写指针（不留半成品指针）', async () => {
        const { app, vault } = makeEnv();
        const goal = createGoal('目标D', '完成 D');
        const service = new GoalService(app, makeFileTx(vault, path => path.endsWith('.json')));
        await expect(service.save(PROJECT, goal)).rejects.toThrow();
        // 指针不应存在（本体没写成功）
        expect(vault._store.has(POINTER)).toBe(false);
    });

    it('create() 在指针失败时同样抛错（不向上报成功）', async () => {
        const { app, vault } = makeEnv();
        const service = new GoalService(app, makeFileTx(vault, path => path === POINTER));
        await expect(service.create(PROJECT, '目标E', '完成 E')).rejects.toThrow();
    });

    it('readLatest 在目标 JSON 损坏时返回 null（既有降级语义回归）', async () => {
        const { app, vault } = makeEnv({
            [POINTER]: 'goal-1\n',
            [`${GOAL_DIR}/goal-1.json`]: '{ 截断',
        });
        const service = new GoalService(app, makeFileTx(vault));
        await expect(service.readLatest(PROJECT)).resolves.toBeNull();
    });
});
