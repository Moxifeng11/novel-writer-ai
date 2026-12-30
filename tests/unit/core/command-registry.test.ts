import { afterEach, describe, it, expect, vi } from 'vitest';

vi.mock('../../../main', () => ({
    default: class NovelWriterPlugin {},
}));

import { CommandRegistry, CommandIds } from '../../../core/command-registry';
import { COMMAND_MODE_RULES } from '../../../shared/command-mode-rules';
import { setLocale } from '../../../i18n';

/**
 * CommandRegistry 的命令注册护栏。
 *
 * 背景：core 层不允许依赖 ui，44 个 Modal 构造与视图方法迁至 ui/command-ui-executor.ts。
 * 这里先钉住「迁移前后注册的命令 id 集合完全一致」，再钉住「UI 命令走注入端口、
 * 非 UI 命令仍留在 core 执行」，避免搬迁时漏注册或把业务命令一起搬走。
 */

/** 重构前 registerInternalCommands 注册的全部命令 id（61 项；旧写入链 4 条已于 v4.96.x 删除） */
const EXPECTED_REGISTERED_IDS: string[] = [
    CommandIds.CREATE_PROJECT,
    CommandIds.AGENT_GUIDE,
    CommandIds.CREATE_SHORT,
    CommandIds.CREATE_SCRIPT,
    CommandIds.SHORT_RESEARCH,
    CommandIds.SCRIPT_RESEARCH,
    CommandIds.SHORT_STORY_CORE,
    CommandIds.SHORT_OUTLINE,
    CommandIds.SCRIPT_SCENE_BIBLE,
    CommandIds.SCRIPT_OUTLINE,
    CommandIds.SCRIPT_STORYBOARD,
    CommandIds.IMPORT_EXAMPLE,
    CommandIds.MCP_MANAGER,
    CommandIds.PLAN_BOOK,
    CommandIds.VOLUME_INTRO,
    CommandIds.BATCH_NOVELS,
    CommandIds.CONTINUE_CHAPTERS,
    CommandIds.DIAGNOSE,
    CommandIds.TOMATO_RANK,
    CommandIds.REBUILD_CHAPTERS,
    CommandIds.BACKUP_META,
    CommandIds.PROTECT_META,
    CommandIds.TAGS_ANALYSIS,
    CommandIds.AI_BUILDER,
    CommandIds.ADD_FANFIC,
    CommandIds.REVIEW_CHAPTER,
    CommandIds.TARGETED_REVISION,
    CommandIds.QUALITY_DASHBOARD,
    CommandIds.QUALITY_LOOP,
    CommandIds.RECOVER_SETTLEMENT,
    CommandIds.ADVANCED_MAINTENANCE,
    CommandIds.BATCH_CREATE,
    CommandIds.WORLDVIEW,
    CommandIds.CHARACTER,
    CommandIds.FACTION,
    CommandIds.LOCATION,
    CommandIds.ITEM,
    CommandIds.ENTITY_MANAGER,
    CommandIds.ENTITY_GENERATE,
    CommandIds.REFRESH_INFO_DEBT,
    CommandIds.CROSS_VOLUME_STATE,
    CommandIds.STYLE_DISTILLER,
    CommandIds.CONTEXT_INJECTOR,
    CommandIds.CHAPTER_SETTLEMENT,
    CommandIds.IDEATION,
    CommandIds.OPENING_EXPLORE,
    CommandIds.GOLDEN_OPENING,
    CommandIds.STEP_RESULT_VIEWER,
    CommandIds.WORLD_MAP,
    CommandIds.PENDING_BODIES,
    // 逐场确认生成：断点续写的场景向导一级入口
    CommandIds.SCENE_CONFIRM,
    // 章节大纲树：分卷大纲场景级编辑一级入口
    CommandIds.CHAPTER_OUTLINE_TREE,
    // 故事结构：叙述结构/创作模式编辑一级入口
    CommandIds.STORY_STRUCTURE,
    // 记忆管理：风格/偏好记忆项目级入口
    CommandIds.MEMORY_MANAGER,
    // Rev 186：关联索引看板（时间线/伏笔 ↔ 设定库/全书规划）
    CommandIds.STORY_LINKAGE_BOARD,
    CommandIds.APPLY_DISTILL_BACKFLOW,
    CommandIds.RUN_DISTILL_BATCH,
    // B7：只读故事一致性校验
    CommandIds.VALIDATE_STORY_GRAPH,
    CommandIds.BATCH_DECONSTRUCT,
    CommandIds.FULL_WRITER,
    CommandIds.SWITCH_PROVIDER,
    CommandIds.EXTRACT_ELEMENTS,
    CommandIds.CHARACTER_RECOGNITION,
    CommandIds.POPULATE_SETTING_LIB_INTERNAL,
    CommandIds.CO_WRITING,
    CommandIds.READER_PREVIEW,
    CommandIds.EXPAND_TEXT,
    CommandIds.OUTLINE_EXPAND,
    CommandIds.REWRITE_SUGGESTION,
    CommandIds.EXPORT_MANUSCRIPT,
    CommandIds.TEXT_PRECHECK,
    CommandIds.TTS_READ_CHAPTER,
    CommandIds.TTS_READ_SELECTION,
    CommandIds.TTS_STOP,
    CommandIds.FINGERPRINT_LIBRARY,
    CommandIds.OPEN_KNOWLEDGE_BASE,
    CommandIds.CLEAR_WORLDVIEW_CACHE,
    CommandIds.WORLDVIEW_CACHE_STATS,
    CommandIds.PLANNING_CANVAS,
    CommandIds.MEMORY_GRAPH,
    CommandIds.VERSION_HISTORY,
    CommandIds.SAVE_VERSION,
    // Rev 180：叙事总览补进 registry，快捷工具点击不再 fallback 到 Obsidian 命令面板
    CommandIds.NARRATIVE_OVERVIEW,
    // 2026-10-29：Agent 工作台「设置」入口此前指向不存在的命令，补真实注册
    CommandIds.OPEN_SETTINGS,
    CommandIds.MIGRATE_ENTITY_LINKS,
    CommandIds.PROJECT_SIDE_PANEL,
    CommandIds.GENERATE_BASES,
    CommandIds.MIGRATE_NAMESPACE_TAGS,
    CommandIds.MIGRATE_LEDGER_CARDS,
    CommandIds.CONTEXT_METRICS,
    CommandIds.REBUILD_UNIT_OUTLINE,
    CommandIds.COMPLETE_PROPERTIES,
    // 命令面板已注册「创作流程」但不在 UI 委托表 → exec 找不到、点了无反应；补进来
    CommandIds.CREATION_FLOW,
    CommandIds.WRITING_STATS,
    CommandIds.TOGGLE_PET,
    // v4.72.0（用户拍板）：Agent 端口口径统一后，三个「可见不可执行」的调色板命令进 registry
    CommandIds.RENAME_PROJECT,
    CommandIds.PRUNE_SESSIONS,
    CommandIds.POPULATE_SETTING_LIB,
    // v4.73.0（用户拍板）：统一入口七命令补进 registry（面板可点但 registry 无执行体的缺口）
    CommandIds.OPEN_HOME,
    CommandIds.JOB_CENTER,
    CommandIds.PROJECT_HEALTH,
    CommandIds.ASSET_REGISTRY,
    CommandIds.USAGE_LEDGER,
    CommandIds.BACKUP_CENTER,
    CommandIds.OPEN_ONBOARDING,
    // 一致性审核（S1 断言层 + S2 配对器合成入口）
    CommandIds.CONSISTENCY_AUDIT,
  CommandIds.FACT_STORE,
    // AR77 缺陷 360：题材语料管理（builtin/learned/user 三层查看与编辑）
    CommandIds.GENRE_CORPUS,
];

interface Harness {
    registry: CommandRegistry;
    register: ReturnType<typeof vi.fn>;
    ui: any;
    refreshInfoDebt: ReturnType<typeof vi.fn>;
    detectProjects: ReturnType<typeof vi.fn>;
}

function makeHarness(): Harness {
    const register = vi.fn();
    const refreshInfoDebt = vi.fn();
    const detectProjects = vi.fn(async () => ['长篇小说/书A']);
    const ui = { executeCommand: vi.fn(async () => true) };
    const registry = new CommandRegistry({
        app: {} as never,
        registry: { register } as never,
        aiEngine: { extractElements: vi.fn(async () => ({ error: undefined })) },
        ctxManager: {},
        foreshadowManager: { refreshInfoDebt, detectProjects },
        plugin: {} as never,
        getActiveProject: () => null,
        openProviderSwitcher: vi.fn(),
        refreshFullWriterContextPanel: vi.fn(),
        populateSettingLib: vi.fn(async () => {}),
        isWorkbenchContext: () => false,
        ui,
    } as never);
    return { registry, register, ui, refreshInfoDebt, detectProjects };
}

function findCallback(register: ReturnType<typeof vi.fn>, id: string): (() => Promise<void>) | undefined {
    const call = register.mock.calls.find((args) => args[0] === id);
    return call?.[1] as (() => Promise<void>) | undefined;
}

describe('CommandRegistry 注册与 UI 委托', () => {
    it('注册的命令 id 集合与重构前快照一致', () => {
        const { registry, register } = makeHarness();

        registry.registerInternalCommands();

        const ids = register.mock.calls.map((args) => args[0]);
        expect(ids).toHaveLength(EXPECTED_REGISTERED_IDS.length);
        expect(new Set(ids)).toEqual(new Set(EXPECTED_REGISTERED_IDS));
    });

    it('UI 类命令委托注入端口执行，core 不再构造 Modal', async () => {
        const { registry, register, ui } = makeHarness();
        registry.registerInternalCommands();

        const callback = findCallback(register, CommandIds.PLAN_BOOK);
        expect(callback).toBeTypeOf('function');
        await callback?.();

        expect(ui.executeCommand).toHaveBeenCalledWith(CommandIds.PLAN_BOOK);
    });

    it('非 UI 命令保留在 core 内执行，不经过注入端口', async () => {
        const { registry, register, ui, refreshInfoDebt } = makeHarness();
        registry.registerInternalCommands();

        const callback = findCallback(register, CommandIds.REFRESH_INFO_DEBT);
        expect(callback).toBeTypeOf('function');
        await callback?.();

        expect(refreshInfoDebt).toHaveBeenCalledTimes(1);
        expect(ui.executeCommand).not.toHaveBeenCalled();
    });

    /**
     * AR77 缺陷 125：旧实现是 `refreshInfoDebt();`（不 await、无提示），
     * 用户点完只看到「没反应」，无法判断是否生效。
     * 这里锁住「必须等待完成 + 先用 detectProjects 取项目数用于回执」。
     */
    it('刷新信息债看板会等待完成并取项目数用于回执', async () => {
        const { registry, register, refreshInfoDebt, detectProjects } = makeHarness();
        registry.registerInternalCommands();

        let settled = false;
        refreshInfoDebt.mockImplementation(async () => {
            await Promise.resolve();
            settled = true;
        });

        const callback = findCallback(register, CommandIds.REFRESH_INFO_DEBT);
        await callback?.();

        expect(detectProjects).toHaveBeenCalledTimes(1);
        expect(settled).toBe(true);
    });
});

describe('命令面板与定义表一致', () => {
    it('addCommand 注册集合 === 非 internalOnly 定义集合', () => {
        const { registry } = makeHarness();
        const ids: string[] = [];
        registry.registerObsidianCommands(cmd => { ids.push(cmd.id); });
        const expected = registry.getAllCommands()
            .filter(cmd => !cmd.internalOnly)
            .map(cmd => cmd.id);
        expect(new Set(ids)).toEqual(new Set(expected));
    });
});

describe('命令 id 跨表一致性', () => {
    const allCommandIds = new Set<string>(Object.values(CommandIds));

    it('调色板可见命令都能在 InternalRegistry 中执行', () => {
        const { registry, register } = makeHarness();
        registry.registerInternalCommands();
        const executableIds = new Set(register.mock.calls.map(args => args[0] as string));
        const paletteIds: string[] = [];
        registry.registerObsidianCommands(cmd => { paletteIds.push(cmd.id); });

        // v4.73.0：七处缺口已补注册，恢复严格断言——新增面板命令必须同步 registry
        const missing = paletteIds.filter(id => !executableIds.has(id));
        expect(missing).toEqual([]);
    });

    it('InternalRegistry 的命令 id 均来自 CommandIds 清单', () => {
        const { registry, register } = makeHarness();
        registry.registerInternalCommands();

        const unknown = register.mock.calls
            .map(args => args[0] as string)
            .filter(id => !allCommandIds.has(id));
        expect(unknown).toEqual([]);
    });

    it('command-mode-rules 引用的命令 id 均真实存在', () => {
        const unknown = Object.keys(COMMAND_MODE_RULES)
            .filter(id => !allCommandIds.has(id));
        expect(unknown).toEqual([]);
    });
});

/**
 * 命令面板文案（i18n 第二期第一片）。
 *
 * 面板名称是 Obsidian 注册时写死的字符串，所以必须走 t() 在注册那一刻取当前语言；
 * 缺失键时 t() 回退成键名（形如 commands.xxx），这里直接钉住这种回退不会发生。
 */
describe('命令面板文案走 i18n', () => {
    afterEach(() => { setLocale('zh-CN'); });

    function paletteNames(): { registry: CommandRegistry; names: string[] } {
        const { registry } = makeHarness();
        const names: string[] = [];
        registry.registerObsidianCommands(cmd => { names.push(cmd.name); });
        return { registry, names };
    }

    it('中文下每条命令都有文案，且不出现键名回退', () => {
        const { registry, names } = paletteNames();
        const expected = registry.getAllCommands().filter(cmd => !cmd.internalOnly).length;
        expect(names).toHaveLength(expected);
        expect(names.filter(name => name.startsWith('commands.'))).toEqual([]);
        expect(names.filter(name => name.trim().length === 0)).toEqual([]);
        // 面板里重名会让用户没法区分，中文资源本身也要保证唯一
        expect(new Set(names).size).toBe(names.length);
    });

    it('英文下命令名里不再残留中文', () => {
        setLocale('en-US');
        const { names } = paletteNames();
        expect(names.filter(name => /[\u4e00-\u9fff]/.test(name))).toEqual([]);
        expect(names.filter(name => name.startsWith('commands.'))).toEqual([]);
    });

    it('切换语言后重新注册即可拿到对应语言的名称', () => {
        const zh = paletteNames().names;
        setLocale('en-US');
        const en = paletteNames().names;
        expect(en).not.toEqual(zh);
        expect(en[0]).toBe('New project');
    });
});
