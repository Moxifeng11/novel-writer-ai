/**
 * AR57 缺陷 75：协同写作关闭时未冲刷场景大纲的待保存编辑——改完立即关视图会丢编辑。
 *
 * 复现（真实路径）：
 *  1. 协同写作视图 → 场景大纲面板（`SceneOutlineController`）→ 修改场景卡某字段；
 *  2. `markDirty()` 启动 1s 防抖 `saveTimer`，此时磁盘还是旧内容；
 *  3. 用户在 1 秒内关闭视图 → `CoWritingView#performClose` 清了 dashboardRefreshTimer、
 *     预览定时器、几个 AbortController 与 emitter，**但没有冲刷 `sceneOutlineController`**；
 *  4. `saveTimer` 随控制器一起被丢弃，编辑从未落盘，也没有任何提示。
 *
 * 对照：`loadScenes()`（切章）里已经做了同样的事——清定时器 + `if (this.isDirty) await this.saveScenes()`，
 * 说明「切上下文前必须先冲刷」是既有契约，只是关闭视图这条路径漏了。
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));
vi.mock('obsidian', async (importOriginal) => {
    const actual = await importOriginal<typeof import('obsidian')>();
    return {
        ...actual,
        Notice: class { constructor() { /* absorb */ } setMessage(): this { return this; } hide(): void { /* no-op */ } },
    };
});

import { SceneOutlineController } from '@/ui/full-writer/scene-outline-controller';

type Internals = {
    saveTimer: number | null;
    isDirty: boolean;
    pendingSaveTarget: { project: string; volNum: number; chapNum: number } | null;
    flushPendingSave(): Promise<boolean>;
    saveScenes(): Promise<boolean>;
};

/** 造一个只带被测状态的最小控制器 */
function makeController(overrides: Partial<Record<string, unknown>> = {}) {
    const deps = {
        app: { vault: { adapter: { exists: async () => false } } },
        getProject: () => '长篇小说/测试',
        getChapterNum: () => 1,
        getVolume: () => '第1卷',
        getChapDir: () => '长篇小说/测试/03-大纲与章节/步骤结果/第1卷/第1章',
        ...overrides,
    };
    const controller = Object.create(SceneOutlineController.prototype) as Internals;
    controller.saveTimer = null;
    controller.isDirty = false;
    controller.pendingSaveTarget = null;
    // 注入 deps（私有字段，测试用）
    (controller as unknown as { deps: unknown }).deps = deps;
    return { controller, deps };
}

describe('AR57 场景大纲关闭前必须冲刷待保存编辑（缺陷 75）', () => {
    it('存在 flushPendingSave 方法（旧实现没有，关闭视图会丢编辑）', () => {
        const { controller } = makeController();
        expect(typeof (controller as unknown as { flushPendingSave?: unknown }).flushPendingSave).toBe('function');
    });

    it('没有脏数据时 flush 立即返回 false，不写盘', async () => {
        const { controller } = makeController();
        const saveScenes = vi.fn(async () => true);
        (controller as unknown as { saveScenes: typeof saveScenes }).saveScenes = saveScenes;
        const flushed = await controller.flushPendingSave();
        expect(flushed).toBe(false);
        expect(saveScenes).not.toHaveBeenCalled();
    });

    it('有在途定时器 + 脏数据时 flush 清定时器并立即写盘（不等 1s）', async () => {
        const { controller } = makeController();
        const saveScenes = vi.fn(async () => true);
        (controller as unknown as { saveScenes: typeof saveScenes }).saveScenes = saveScenes;
        // 模拟 markDirty 后的状态：定时器在途、数据脏
        controller.saveTimer = window.setTimeout(() => undefined, 10_000);
        controller.isDirty = true;
        controller.pendingSaveTarget = { project: '长篇小说/测试', volNum: 1, chapNum: 1 };

        const flushed = await controller.flushPendingSave();
        expect(flushed).toBe(true);
        expect(saveScenes).toHaveBeenCalledTimes(1);
        expect(controller.saveTimer).toBeNull();
    });

    it('flush 后不再有定时器（关闭后不会迟到写盘）', async () => {
        const { controller } = makeController();
        (controller as unknown as { saveScenes: unknown }).saveScenes = vi.fn(async () => true);
        controller.saveTimer = window.setTimeout(() => undefined, 10_000);
        controller.isDirty = true;
        await controller.flushPendingSave();
        expect(controller.saveTimer).toBeNull();
    });

    it('写盘失败时 flush 返回 false（调用方可提示），但仍清掉定时器', async () => {
        const { controller } = makeController();
        (controller as unknown as { saveScenes: unknown }).saveScenes = vi.fn(async () => false);
        controller.saveTimer = window.setTimeout(() => undefined, 10_000);
        controller.isDirty = true;
        const flushed = await controller.flushPendingSave();
        expect(flushed).toBe(false);
        expect(controller.saveTimer).toBeNull();
    });
});
