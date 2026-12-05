/**
 * agent-types.ts — 对话引导 Agent 的纯类型与流定义
 *
 * 参考 DeepSeek Harness 的分层：Memory（会话槽位）/ Tools（Port 注入的宿主能力）
 * / Planner（guide-flow 阶段定义）/ Runner（ConversationEngine）。
 * 引擎层不依赖 Obsidian 与 UI：宿主能力通过 GuideAgentPort 注入。
 */
import type { CreationFlowSnapshot } from '@/shared/creation-flow';
import type { LongStorySettings, StoryStructureId } from '@/shared/story-structure';

/**
 * Agent 引导流程 id。
 */
export type AgentFlowId =
    | 'root'
    | 'long_variant'
    | 'create_long_original'
    | 'create_long_fanfic'
    | 'create_short'
    | 'create_script'
    | 'resume'
    | 'done';

/**
 * Agent 选择卡。
 */
export interface AgentChip {
    label: string;
    value: string;
    /** 预期效果/说明 */
    description?: string;
    /** 适用场景 */
    bestFor?: string;
    /** 风险提示 */
    risk?: string;
    /** 操作预览 */
    preview?: string;
}

/**
 * Agent 消息。
 */
export interface AgentMessage {
    role: 'agent' | 'system';
    text: string;
    chips?: AgentChip[];
}

/**
 * Agent 槽位集合。
 */
export interface AgentSlots {
    mode?: 'create' | 'resume';
    /** 用户在最前端选择的创作类型 */
    creationType?: 'long' | 'short' | 'script';
    /** 引导模式 / 自动模式 */
    executionMode?: 'guided' | 'auto';
    projectName?: string;
    genre?: string;
    projectType?: 'original' | 'fanfic';
    /** 长篇小说原创/同人两条路径 */
    longVariant?: 'original' | 'fanfic';
    channel?: string;
    sourceWork?: string;
    fanficType?: string;
    canonScope?: string;
    structureId?: StoryStructureId;
    tone?: string;
    goldenFinger?: string;
    shortCategory?: string;
    premise?: string;
    coreConflict?: string;
    emotionalPromise?: string;
    reversals?: string;
    endingPayoff?: string;
    characterCore?: string;
    scriptGenre?: string;
    logline?: string;
    hook3s?: string;
    payoff?: string;
    characters?: string;
    scenes?: string;
    targetEpisodes?: string;
    paywallEpisode?: string;
    /** 结构槽位上点了「智能随机」时置位 */
    useSmartRandom?: boolean;
    /** 继续现有项目时选中的项目 */
    pickedProject?: string;
}

/**
 * Agent 上下文。
 */
export interface AgentContext {
    projects: string[];
    activeProject: string | null;
}

/**
 * 新建长篇意图参数。
 */
export interface CreateLongIntentParams {
    projectName: string;
    genre: string;
    projectType: 'original' | 'fanfic';
    sourceWork?: string;
    channel?: string;
    fanficType?: string;
    canonScope?: string;
    storySettings: LongStorySettings;
}

/**
 * 短篇前期调研槽位。
 */
export interface ShortPreResearchSlots {
    primaryCategory: string;
    premise: string;
    coreConflict: string;
    emotionalPromise: string;
    reversals: string;
    endingPayoff: string;
    characterCore: string;
}

/**
 * 新建短篇意图参数。
 */
export interface CreateShortIntentParams {
    projectName: string;
    targetWords: number;
    targetSections: number;
    preResearch: ShortPreResearchSlots;
}

/**
 * 剧本前期调研槽位。
 */
export interface ScriptPreResearchSlots {
    scriptGenre: string;
    logline: string;
    hook3s: string;
    coreConflict: string;
    payoff: string;
    characters: string;
    scenes: string;
    targetEpisodes: number;
    paywallEpisode: number;
}

/**
 * 新建剧本意图参数。
 */
export interface CreateScriptIntentParams {
    projectName: string;
    genre: string;
    preResearch: ScriptPreResearchSlots;
}

/**
 * Agent 意图联合类型。
 */
export type AgentIntent =
    | { kind: 'create_long_project'; params: CreateLongIntentParams }
    | { kind: 'create_short_project'; params: CreateShortIntentParams }
    | { kind: 'create_script_project'; params: CreateScriptIntentParams }
    | { kind: 'open_wizard'; project: string }
    | { kind: 'open_flow'; project: string }
    | { kind: 'open_story_settings'; project: string }
    | { kind: 'open_full_writer'; project: string }
    | { kind: 'open_pre_research'; mode: 'short' | 'script'; project?: string }
    | { kind: 'none' };

/**
 * Agent 单回合结果。
 */
export interface AgentTurnResult {
    messages: AgentMessage[];
    intent: AgentIntent;
    /** 会话是否已结束（用户取消或完成全部菜单） */
    done: boolean;
}

/**
 * Agent 动作类型。
 */
export type AgentActionKind = 'create_project' | 'open_wizard' | 'open_flow' | 'open_story_settings' | 'open_full_writer' | 'open_pre_research';

/**
 * 章节摘要。
 */
export interface AgentChapterSummary {
    chapter: string;
    volume: string;
    title: string;
    status: string;
    hasBody: boolean;
    /** 是否已写（仅 written/settled 或旧文件按体量判定）；骨架 false */
    written: boolean;
    /** 正文文件字节数 */
    size: number;
}

/**
 * 项目状态摘要。
 */
export interface AgentProjectStatus {
    project: string;
    mode: 'long' | 'short' | 'script';
    structureId: string;
    /** 章节条目总数（已写 + 骨架） */
    totalChapters: number;
    /** 规划章数（条目总数与最大章号取较大值） */
    plannedChapters: number;
    /** 已写章节数 */
    writtenChapters: number;
    /** 待写骨架数 */
    skeletonChapters: number;
    /** status -> 数量（pending/written/settled） */
    byStatus: Record<string, number>;
    /** 最后一章已写章节名；无已写时为 '' */
    latestWrittenChapter: string;
    /** 建议续写的章名（最新已写 + 1） */
    nextChapterToWrite: string;
    /**
     * 统一创作阶段快照（与 UI 创作流程同源，见 `shared/creation-flow.ts`）。
     * 由端口投影，engine 只读不定义阶段；旧端口未提供时省略。
     */
    flow?: CreationFlowSnapshot;
}

/**
 * 命令摘要。
 */
export interface AgentCommandSummary {
    id: string;
    name: string;
    group: string;
}

/** read_file 的结果（吸收 dsh context/file-reference：按需读取，不整库进上下文） */
export interface AgentFileReadResult {
    path: string;
    content: string;
    /** 本次返回的起止行（1-based） */
    startLine: number;
    endLine: number;
    /** 文件总行数 */
    totalLines: number;
    /** 是否还有未返回的内容（用 offset 继续读） */
    truncated: boolean;
    /** 文件字节数 */
    size: number;
}

/** write_file 的写入结果 */
export interface AgentFileWriteResult {
    path: string;
    /** true = 新建，false = 覆盖/追加已有文件 */
    created: boolean;
    /** 写入后的字节数（UTF-8 近似） */
    bytes: number;
}

/** delete_file 的删除结果 */
export interface AgentFileDeleteResult {
    path: string;
    deleted: boolean;
    /** true = 进系统回收站，false = 永久删除 */
    trashed: boolean;
}

/** delete_project 的删除结果 */
export interface AgentProjectDeleteResult {
    project: string;
    deleted: boolean;
    reason?: string;
}

/** search_vault 的一条命中 */
export interface AgentVaultSearchHit {
    path: string;
    /** 1-based 行号 */
    line: number;
    /** 该行摘要（已压空白/截断） */
    text: string;
}

/**
 * 对话引导 Agent 端口。
 */
export interface GuideAgentPort {
    createProject(params: CreateLongIntentParams): Promise<{ created: boolean; projectId: string; fileCount: number; reason?: string }>;
    createShortProject?(params: CreateShortIntentParams): Promise<{ created: boolean; projectId: string; fileCount: number; reason?: string }>;
    createScriptProject?(params: CreateScriptIntentParams): Promise<{ created: boolean; projectId: string; fileCount: number; reason?: string }>;
    openWizard(project: string): Promise<boolean>;
    /** 打开「创作流程」页（三模式通用）；非长篇没有初始化向导时用它 */
    openFlow?(project?: string): boolean | Promise<boolean>;
    openStorySettings(project: string): boolean;
    /**
     * 打开工作台；传 project 时定位到该项目的第一个未写章节（返回值可异步）
     *
     * @param project - 项目（路径或对象）
      * @returns 结果
     */
    openFullWriter(project?: string): boolean | Promise<boolean>;
    openPreResearch(mode: 'short' | 'script', project?: string): boolean;
    /** 可选：用 AI 把自然语言解析成槽位；失败/未提供时回退到 chips 匹配 */
    aiParse?(text: string, ctx: AgentContext, missing: string[]): Promise<Partial<AgentSlots> | null>;
    // ─── 工作台扩展（创作工作台 / Harness 工具使用；规则引擎可忽略）───
    /** 打开句级协同写作（有活动章节时） */
    openCoWriting?(): boolean;
    /** 列出项目章节与状态 */
    listChapters?(project: string): Promise<AgentChapterSummary[]>;
    /** 在工作台打开指定章节 */
    openChapter?(project: string, chapterName: string): boolean;
    /** 项目状态摘要（模式/结构/章节统计/最新章） */
    getProjectStatus?(project: string): Promise<AgentProjectStatus | null>;
    /** 执行任意插件命令（命令面板全集）；长流程命令可返回 Promise（Agent 可等待派发结果） */
    runCommand?(commandId: string, project?: string): boolean | Promise<boolean>;
    /**
     * 高成本/破坏性命令的用户确认（吸收 dsh user-approval）。
     * 未提供时，这类命令会被直接拒绝，而不是静默执行。
     */
    confirmDangerousAction?(request: { title: string; detail: string }): Promise<boolean>;
    /** 可用命令清单（按分组） */
    listCommands?(): AgentCommandSummary[];
    // ─── 文件检索（吸收 dsh context/file-reference 与 search）───
    /** 读取库内文本文件的指定行窗口；路径校验与截断由实现负责 */
    readFile?(path: string, options?: { offset?: number; limit?: number }): Promise<AgentFileReadResult | null>;
    /** 在库内做关键词检索（只搜文本文件），返回命中的行 */
    searchVault?(query: string, options?: { limit?: number; folder?: string }): Promise<AgentVaultSearchHit[]>;
    /** 当前可识别项目（删除/创建后重新读取；不传则用会话开始时的快照） */
    listProjects?(): string[];
    /** 创建/覆盖/追加库内文本文件；完整权限入口 */
    writeFile?(path: string, content: string, options?: { append?: boolean }): Promise<AgentFileWriteResult>;
    /** 删除库内文件（默认进系统回收站） */
    deleteFile?(path: string, options?: { permanent?: boolean }): Promise<AgentFileDeleteResult>;
    /** 移动/重命名库内文件 */
    moveFile?(from: string, to: string): Promise<{ from: string; to: string }>;
    /** 局部替换文件内容（唯一匹配；newText 为空即删除该段） */
    patchFile?(path: string, oldText: string, newText: string): Promise<{ changed: boolean; error?: string }>;
    /** 读取章节正文全文 */
    readChapter?(project: string, chapterName: string): Promise<{ path: string; content: string } | null>;
    /** 写入章节正文（保留既有版本历史机制） */
    writeChapter?(project: string, chapterName: string, content: string): Promise<{ path: string; ok: boolean; error?: string }>;
    /** 检索设定卡（人物/地点/势力/物品/设定） */
    memorySearch?(project: string, query: string, limit?: number): Promise<Array<{ path: string; name: string; type: string; summary: string }>>;
    /** 局部替换设定卡内容 */
    memoryPatch?(path: string, oldText: string, newText: string): Promise<{ changed: boolean; error?: string }>;
    /** 统一打开视图（viewId：planning/memory/wizard/flow/full-writer/story-settings/pre-research/co-writing） */
    openView?(viewId: string, project?: string): Promise<boolean>;
    // ─── 写作步骤级操作（2026-12-02：让 Agent 能像用户一样逐步推进）───
    /**
     * 列出某章的写作步骤状态（11 步：上下文加载/信息规划/情节蒸馏/…/章节结算）。
     *
     * @param project - 项目
     * @param chapter - 章节名（如「第1章」）
     * @returns 每步的 key/index/label/是否完成；找不到章节返回 null
     */
    listWriteSteps?(project: string, chapter: string): Promise<AgentWriteStepInfo[] | null>;
    /**
     * 读取某一步的已落盘结果（`03-大纲与章节/步骤结果/第N卷/第M章/<stepKey>.md`）。
     *
     * @param project - 项目
     * @param chapter - 章节名
     * @param stepKey - 步骤 key（如 infoPlan / outline / bodyGeneration）
     * @returns 文件路径与内容；未产出返回 null
     */
    readWriteStep?(project: string, chapter: string, stepKey: string): Promise<{ path: string; content: string } | null>;
    /**
     * 执行单个写作步骤（真正调用引擎跑这一步，不是只打开界面）。
     *
     * @param project - 项目
     * @param chapter - 章节名
     * @param stepKey - 步骤 key
     * @returns 是否成功与失败原因
     */
    runWriteStep?(project: string, chapter: string, stepKey: string): Promise<{ ok: boolean; error?: string; saved?: boolean }>;
    /**
     * 覆写某一步的已落盘结果（人工/AI 修订该步产物后继续下一步）。
     *
     * @param project - 项目
     * @param chapter - 章节名
     * @param stepKey - 步骤 key
     * @param content - 新内容（整份覆盖）
     * @returns 写入结果
     */
    writeWriteStep?(project: string, chapter: string, stepKey: string, content: string): Promise<{ ok: boolean; path?: string; error?: string }>;
    /** 彻底删除项目目录（含点文件）；调用方必须已确认 */
    deleteProject?(project: string): Promise<AgentProjectDeleteResult>;
    // ─── 写作生成选项（2026-12-03 第二批控件的 Agent 入口）───
    /**
     * 读取当前写作生成选项（续写衔接 / 内容侧重 / 节奏）。
     *
     * @returns 当前生效值（只读投影）
     */
    getWriteOptions?(): AgentWriteOptions;
    /**
     * 更新写作生成选项（部分更新：只改传入的键）。
     *
     * 语义与设置页同源（`shared/write-generation-options.ts`）：
     * 侧重只加权重不增删大纲事件，节奏只调密度不改字数。
     *
     * @param patch - 部分更新（pacing 传空串 = 清除）
     * @returns 更新后的生效值与被拒绝的非法输入
     */
    setWriteOptions?(patch: {
        continuationMode?: string;
        contentFocus?: readonly string[];
        pacing?: string;
    }): Promise<{ options: AgentWriteOptions; rejected: Array<{ field: string; value: unknown; reason: string }> }>;
    // ─── 只读体检（2026-12-03 口径 A：结构化返回，不再只开窗）───
    /**
     * 跑项目文面体检（错别字/重复词/标点混用/引号配对，纯本地规则不调 AI）。
     *
     * @param project - 项目路径
     * @returns 体检报告；项目无效返回 null
     */
    precheckManuscript?(project: string): Promise<AgentPrecheckSummary | null>;
    /**
     * 项目体检（重复正文 / 未结算 / frontmatter 异常 / 目录孤儿文件）。
     *
     * @param project - 项目路径
     * @returns 体检摘要；项目无效返回 null
     */
    checkProjectHealth?(project: string): Promise<AgentHealthSummary | null>;
    /**
     * 编译全书稿件（**只编译不落盘**）：返回编译结果统计与内容。
     *
     * 与「成稿导出」弹窗的 compileManuscript 同一实现；本方法不写文件，
     * 供 Agent 先检查篇幅/空章再决定是否需要用户手动导出。
     *
     * @param project - 项目路径
     * @param options - 输出格式与标题开关
     * @returns 编译结果；项目无效返回 null
     */
    compileManuscript?(project: string, options?: {
        format?: 'markdown' | 'text' | 'html';
        includeVolumeHeadings?: boolean;
        includeChapterTitles?: boolean;
    }): Promise<AgentManuscriptCompileResult | null>;
    /**
     * 跑单章连贯性审查并返回报告正文。
     *
     * 审查过程静默（不弹 Notice/进度条），报告同时落盘到步骤目录，
     * 与「连贯性审查」弹窗共用 `ReviewAgent.reviewChapter`。
     *
     * @param project - 项目路径
     * @param chapter - 章节名（如「第1章」）
     * @returns 报告内容与路径；失败返回错误原因
     */
    reviewChapter?(project: string, chapter: string): Promise<{ ok: boolean; path?: string; content?: string; error?: string }>;
    /**
     * 跑定向修订闭环（改正文）。
     *
     * 复用 `plugin.autoReviseChapter`：读正文 → 校验 → 只改问题处 → 落盘 → 复检。
     * 有守卫（长度/内容不变则保留原稿）与轮次上限，不会无限重写。
     *
     * @param project - 项目路径
     * @param chapter - 章节名
     * @param options - 最大轮次与每轮任务数
     * @returns 修订结果摘要
     */
    reviseChapter?(project: string, chapter: string, options?: {
        maxRounds?: number;
        maxTasks?: number;
    }): Promise<{
        ok: boolean;
        passed?: boolean;
        wrote?: boolean;
        rounds?: number[];
        abortedReason?: string;
        pendingHuman?: boolean;
        error?: string;
    }>;
    /**
     * 按全书规划批量创建章节骨架（幂等：已存在的文件跳过）。
     *
     * @param project - 项目路径
     * @returns 结构化结果；项目无规划返回 null
     */
    batchCreateChapters?(project: string): Promise<{
        ok: boolean;
        volumes?: number;
        totalChapters?: number;
        createdChapters?: number;
        createdFiles?: number;
        failures?: string[];
        invalidFiles?: string[];
        error?: string;
    }>;
    /**
     * 结算单章（回写实体/伏笔/时间线/关系/账本，并把正文标 settled）。
     *
     * 需要人确认的分支（已结算重跑、无分析报告转轻结算）由端口按设置决定；
     * Agent 场景下 `allowRerun`/`allowLight` 默认 false（fail-closed）。
     *
     * @param project - 项目路径
     * @param chapter - 章节名
     * @param options - 是否允许重跑/轻结算
     * @returns 结算结果
     */
    settleChapter?(project: string, chapter: string, options?: {
        allowRerun?: boolean;
        allowLight?: boolean;
    }): Promise<{
        ok: boolean;
        mode?: 'full' | 'light' | 'none';
        aborted?: string;
        failure?: string;
        updated?: number;
        created?: number;
        wordCount?: number;
        lightFailures?: { entities: string[]; foreshadow: boolean; bodyFrontmatter: boolean };
        artifactWarning?: string;
        error?: string;
    }>;
    /**
     * 扫描项目的蒸馏候选（缺失/过时/失败）。
     *
     * @param project - 项目路径
     * @returns 摘要与待处理数量；项目无效返回 null
     */
    scanDistill?(project: string): Promise<{
        total: number;
        missing: number;
        stale: number;
        failed: number;
        done: number;
        pending: number;
    } | null>;
    /**
     * 执行批量蒸馏（只处理缺失/过时/失败的章节，已完成的跳过）。
     *
     * @param project - 项目路径
     * @returns 结构化结果
     */
    runDistillBatch?(project: string): Promise<{
        ok: boolean;
        pending?: number;
        saved?: number;
        failed?: number;
        cancelled?: boolean;
        errors?: string[];
        writebackApplied?: boolean;
        /** writeback 成功回写的章数 */
        writebackAppliedCount?: number;
        /** writeback 回写失败的章数（抛错或部分权威数据写入失败） */
        writebackFailed?: number;
        /** writeback 失败明细（章名 + 原因） */
        writebackErrors?: string[];
        error?: string;
    }>;
    /**
     * 跑生成后校验（B1 四项检查），返回结构化报告。
     *
     * 只读，不改正文；`revise_chapter` 会消费同一套报告。
     *
     * @param project - 项目路径
     * @param chapter - 章节名
     * @returns 校验结果
     */
    checkChapter?(project: string, chapter: string): Promise<{
        ok: boolean;
        passed?: boolean;
        counts?: Record<string, number>;
        issues?: Array<{ kind: string; severity: string; message: string; suggestion?: string }>;
        error?: string;
    }>;
    /**
     * 生成并落盘一批实体（势力/地点/物品）。
     *
     * 需要项目已有世界观；缺世界观时返回 `no-worldview`，应先跑世界观生成。
     *
     * @param project - 项目路径
     * @param kind - 实体种类
     * @param options - 数量与自定义要求
     * @returns 生成与落盘结果
     */
    generateEntities?(project: string, kind: 'factions' | 'locations' | 'items', options?: {
        count?: number;
        customPrompt?: string;
        names?: string[];
    }): Promise<{
        ok: boolean;
        kind?: string;
        generated?: number;
        saved?: {
            created: number;
            renamed: number;
            skipped: number;
            failed: number;
            failures: Array<{ name: string; error: string }>;
        };
        error?: string;
    }>;
    /**
     * 生成并写入世界观总览（覆盖已有文件）。
     *
     * @param project - 项目路径
     * @param options - 题材/主题/自定义要求
     * @returns 结果
     */
    generateWorldview?(project: string, options?: {
        genre?: string;
        theme?: string;
        customPrompt?: string;
    }): Promise<{ ok: boolean; chars?: number; error?: string }>;
    /**
     * 生成并写入短篇/剧本专属文档（故事核/分节大纲/场景圣经/分集大纲/分镜表）。
     *
     * 已有内容时默认拒绝覆盖（返回 `already-exists`），需显式 overwrite。
     *
     * @param project - 项目路径
     * @param mode - 创作模式（short / script）
     * @param kind - 文档类型
     * @param options - 生成要求与是否覆盖
     * @returns 结果
     */
    generateModeDoc?(project: string, mode: 'short' | 'script', kind: 'storyCore' | 'outline' | 'bible' | 'storyboard', options?: {
        instruction?: string;
        overwrite?: boolean;
    }): Promise<{
        ok: boolean;
        mode?: string;
        kind?: string;
        path?: string;
        chars?: number;
        error?: string;
    }>;
    /**
     * 重命名项目目录（含外部 scoped state 迁移）。
     *
     * 高风险：会移动整个项目目录并迁移版本/偏好/会话等状态。
     *
     * @param project - 旧项目路径
     * @param newName - 新项目名（不含路径分隔符）
     * @returns 结果与警告
     */
    renameProject?(project: string, newName: string): Promise<{
        ok: boolean;
        oldProject?: string;
        newProject?: string;
        warnings?: string[];
        stateComplete?: boolean;
        error?: string;
    }>;
    /**
     * 导入内置示例项目（幂等：已存在时只补缺失文件，不覆盖用户改动）。
     *
     * @returns 结果
     */
    importExampleProject?(): Promise<{ ok: boolean; project?: string; created?: boolean; repaired?: number; error?: string }>;
    /**
     * 清理超出保留上限的旧 AI 分析会话与 Agent 会话（最近各 30 个不动）。
     *
     * @returns 各目标删除数量
     */
    pruneSessions?(): Promise<{
        ok: boolean;
        total?: number;
        byTarget?: Array<{ label: string; removed: number }>;
        error?: string;
    }>;
    /**
     * 备份 `元文件/` 到带时间戳的目录（不改原文件）。
     *
     * @returns 备份目录名与复制统计
     */
    backupMetaFiles?(): Promise<{
        ok: boolean;
        backupName?: string;
        copied?: number;
        failed?: number;
        failures?: string[];
        /** 扫描阶段读取失败的目录；非空表示这些目录下的文件未进备份，不能当作完整备份 */
        scanFailures?: string[];
        error?: string;
    }>;
    /**
     * 扫描笔记级迁移的待改动项（只读）。
     *
     * @param project - 项目路径
     * @param kind - entityLinks / namespaceTags / completeProperties
     * @returns 统一形状的扫描结果
     */
    scanNoteMigration?(project: string, kind: 'entityLinks' | 'namespaceTags' | 'completeProperties'): Promise<{
        kind: string;
        scanned: number;
        changes: number;
        samples: string[];
        error?: string;
    }>;
    /**
     * 执行笔记级迁移（写入）。调用前应已 scan 并向用户确认。
     *
     * @param project - 项目路径
     * @param kind - 迁移种类
     * @returns 写入统计；部分/全部文件写入失败时 failed > 0（全失败时 ok 为 false）
     */
    applyNoteMigration?(project: string, kind: 'entityLinks' | 'namespaceTags' | 'completeProperties'): Promise<{
        ok: boolean;
        kind: string;
        written: number;
        applied?: number;
        /** 写失败的文件数；> 0 时表示部分改动已生效，需向用户说明 */
        failed?: number;
        error?: string;
    }>;
    /**
     * 生成/刷新项目的 Bases 看板。
     *
     * @param project - 项目路径
     * @returns 写入文件列表
     */
    generateProjectBases?(project: string): Promise<{ ok: boolean; files?: string[]; error?: string }>;
    /**
     * 重建短篇/剧本的派生大纲视图（以各节/各集文件为真源）。
     *
     * @param project - 项目路径
     * @param mode - short / script
     * @param dryRun - true=只预览不写
     * @returns 摘要与失败明细；failures 非空时不得当作重建完成
     */
    rebuildUnitOutline?(project: string, mode: 'short' | 'script', dryRun: boolean): Promise<{
        ok: boolean;
        summary?: string;
        /** 读取单元或写入派生文件失败项；非空时界面/工具必须列出 */
        failures?: Array<{ path: string; reason: string }>;
        error?: string;
    }>;
    /**
     * 迁移台账与设定为条目卡（先预览再执行）。
     *
     * @param project - 项目路径
     * @param dryRun - true=只预览不写
     * @returns 台账与知识库两部分摘要；有 failures 时不得当作迁移完成
     */
    migrateLedgerAndKnowledge?(project: string, dryRun: boolean): Promise<{
        ok: boolean;
        ledgerSummary?: string;
        knowledgeSummary?: string;
        /** 实际写入的台账卡片数（dryRun 时为 0） */
        ledgerCards?: number;
        /** 实际写入的知识库卡片数（dryRun 时为 0） */
        knowledgeCards?: number;
        /** 未成功写入的条目；有值时 ok 为 false，界面/工具必须列出并提示重试 */
        failures?: Array<{ part: 'ledger' | 'knowledge'; path: string; reason: string }>;
        error?: string;
    }>;
    /**
     * 把 `元文件/` 设为只读保护（仅桌面端）。
     *
     * @returns 结果；移动端/非文件系统 vault 返回明确原因
     */
    protectMetaFiles?(): Promise<{ ok: boolean; error?: string; manualHint?: string }>;
    /**
     * 生成四版全书简介（不写文件）。
     *
     * @param project - 项目路径
     * @param length - 篇幅档位
     * @returns 四版简介文本
     */
    generateSynopsis?(project: string, length?: 'short' | 'standard' | 'long'): Promise<{
        ok: boolean;
        variants?: Array<{ style: string; title: string; text: string; wordCount: number }>;
        error?: string;
    }>;
    /**
     * 恢复中断的结算（按结算回滚日志回滚崩溃/退出遗留的半套写入）。
     *
     * @param project - 项目路径
     * @param chapter - 可选：只恢复指定章
     * @param dryRun - true=只预览（默认）
     * @returns 各章恢复情况
     */
    recoverInterruptedSettlement?(project: string, chapter: string | undefined, dryRun: boolean): Promise<{
        ok: boolean;
        rows?: Array<{ chapterName: string; entries: number; reverted: number; failed: number; cleaned?: boolean }>;
        error?: string;
    }>;
    /**
     * 生成跨卷状态快照（人物状态/未揭示伏笔/时间线），供下一卷继承。
     *
     * @param project - 项目路径
     * @param volumeName - 卷名（如「第1卷」）
     * @returns 快照路径与聚合统计
     */
    generateCrossVolumeSnapshot?(project: string, volumeName: string): Promise<{
        ok: boolean;
        path?: string;
        lastChapter?: number;
        characterCount?: number;
        foreshadowCount?: number;
        error?: string;
    }>;
    /**
     * 高级维护：同步关系图 / 重建断言索引（均支持 dryRun）。
     *
     * @param project - 项目路径
     * @param action - sync=关系图同步 / assertions=断言索引重建
     * @param dryRun - true=只预览
     * @returns 摘要
     */
    runMaintenance?(project: string, action: 'sync' | 'assertions', dryRun: boolean): Promise<{
        ok: boolean;
        summary?: string;
        error?: string;
    }>;
    // ─── 长流程执行登记表（v4.21）───
    /** 最近的命令执行记录（新→旧），供 Agent 汇报「刚才那次跑得怎么样」 */
    getExecutionLedger?(limit?: number): AgentCommandRunRecord[];
}

/**
 * 写作生成选项的只读投影（Agent 工具读写用）。
 *
 * 与设置字段 `continuationMode` / `contentFocus` / `writingPace` 一一对应。
 */
export interface AgentWriteOptions {
    /** 续写衔接模式 */
    continuationMode: 'bodyText' | 'outlineSummary';
    /** 内容侧重（多选，空数组 = 不干预） */
    contentFocus: string[];
    /** 节奏；null = 未指定（不注入） */
    pacing: 'fast' | 'medium' | 'slow' | null;
}

/**
 * 文面体检的 Agent 投影（只保留模型需要的信息，不含逐条行列细节）。
 *
 * 完整问题列表（带行列号）仍由弹窗展示；Agent 只需要知道「有多少、在哪几章、
 * 什么规则最多」，以及前若干条用于快速判断。
 */
export interface AgentPrecheckSummary {
    /** 问题总数 */
    total: number;
    /** 按严重度 */
    bySeverity: { error: number; warning: number; info: number };
    /** 按规则计数 */
    byRule: Record<string, number>;
    /** 有问题的章节数 */
    chaptersWithIssues: number;
    /** 参与扫描的章节数 */
    chaptersScanned: number;
    /** 前若干条问题（避免把整本塞进上下文） */
    topIssues: Array<{
        chapter: string;
        rule: string;
        severity: string;
        message: string;
        line?: number;
    }>;
}

/**
 * 项目体检的 Agent 投影。
 */
export interface AgentHealthSummary {
    /** 项目路径 */
    project: string;
    /** 创作模式 */
    mode: string;
    /** 已检查的正文数 */
    checkedBodies: number;
    /** 问题总数 */
    total: number;
    /** 按问题类别计数（值恒为全量键，0 表示该类无问题） */
    byKind: Record<string, number>;
    /** 前若干条问题 */
    topIssues: Array<{
        kind: string;
        severity: string;
        path: string;
        label: string;
        detail: string;
    }>;
}

/**
 * 稿件编译结果（Agent 投影；不含全文，避免一次塞进上下文）。
 */
export interface AgentManuscriptCompileResult {
    /** 格式 */
    format: string;
    /** 章/节/集数 */
    chapterCount: number;
    /** 卷数 */
    volumeCount: number;
    /** 总字数 */
    wordCount: number;
    /** 空单元数（有骨架无正文） */
    emptyChapters: number;
    /** 编译后内容的字符数（正文全文由 write_file 按需取，不在此返回） */
    contentChars: number;
}

/**
 * 单个写作步骤的运行时状态（Agent 用来判断「下一步该跑哪个」）。
 */
export interface AgentWriteStepInfo {
    /** 步骤序号（0-10） */
    index: number;
    /** 步骤 key（上下文加载/章节结算为空串） */
    key: string;
    /** 展示名 */
    label: string;
    /** 是否必需 */
    required: boolean;
    /** 是否已有落盘结果 */
    done: boolean;
}

/** 长流程执行记录（services/execution-ledger 的只读投影） */
export interface AgentCommandRunRecord {
    commandId: string;
    label?: string;
    project: string;
    source: 'agent' | 'ui';
    status: 'running' | 'done' | 'failed';
    startedAt: number;
    finishedAt?: number;
    detail?: string;
    failure?: string;
    settlement?: {
        updated: number;
        created: number;
        updatedForeshadows: number;
        rejected: number;
        missingEntities: number;
        linkFieldWrites: number;
        recordedBehaviors: number;
        foreshadowLoop?: { pass: boolean; summary: string };
    };
}
