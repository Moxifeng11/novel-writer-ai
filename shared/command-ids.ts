/**
 * command-ids.ts — 命令 ID 常量（core 与 ui 共用）
 *
 * 放在 shared 层，避免 ui/command-ui-executor.ts 为了拿 id 常量反向依赖 core，
 * 进而把 core → engine → ui 的环重新连起来。
 */

export const CommandIds = {
    // ─── 项目管理类 ───
    CREATE_PROJECT: 'novel-writer-create-project',
    AGENT_GUIDE: 'novel-writer-agent-guide',
    CREATE_SHORT: 'novel-writer-create-short',
    CREATE_SCRIPT: 'novel-writer-create-script',
    SHORT_RESEARCH: 'novel-writer-short-research',
    SCRIPT_RESEARCH: 'novel-writer-script-research',
    SHORT_STORY_CORE: 'novel-writer-short-story-core',
    SHORT_OUTLINE: 'novel-writer-short-outline',
    SCRIPT_SCENE_BIBLE: 'novel-writer-script-scene-bible',
    SCRIPT_OUTLINE: 'novel-writer-script-outline',
    SCRIPT_STORYBOARD: 'novel-writer-script-storyboard',
    IMPORT_EXAMPLE: 'novel-writer-import-example',
    RENAME_PROJECT: 'novel-writer-rename-project',
    PLAN_BOOK: 'novel-writer-plan-book',
    VOLUME_INTRO: 'novel-writer-volume-intro',
    BATCH_CREATE: 'novel-writer-batch-create',
    REBUILD_CHAPTERS: 'novel-writer-rebuild',
    BACKUP_META: 'novel-writer-backup',
    PROTECT_META: 'novel-writer-protect',
    NARRATIVE_OVERVIEW: 'novel-writer-narrative-overview',

    // ─── 写作辅助类 ───
    BATCH_NOVELS: 'novel-writer-batch-novels',
    CONTINUE_CHAPTERS: 'novel-writer-continue-chapters',
    REVIEW_CHAPTER: 'novel-writer-review-chapter',
    TARGETED_REVISION: 'novel-writer-targeted-revision',
    QUALITY_DASHBOARD: 'novel-writer-quality-dashboard',
    /** 打开质量闭环面板（校验 / 定向修订 / 历史） */
    QUALITY_LOOP: 'novel-writer-quality-loop',
    /** 恢复中断结算（按结算回滚日志） */
    RECOVER_SETTLEMENT: 'novel-writer-recover-settlement',
    /** 高级维护面板（关系图同步/断言重建/基线探测/场景循环） */
    ADVANCED_MAINTENANCE: 'novel-writer-advanced-maintenance',
    CHAPTER_SETTLEMENT: 'novel-writer-chapter-settlement',
    EXPAND_TEXT: 'novel-writer-expand-text',
    OUTLINE_EXPAND: 'novel-writer-outline-expand',
    REWRITE_SUGGESTION: 'novel-writer-rewrite-suggestion',
    CROSS_VOLUME_STATE: 'novel-writer-cross-volume-state',

    // ─── 知识库类 ───
    WORLDVIEW: 'novel-writer-worldview',
    CHARACTER: 'novel-writer-character',
    FACTION: 'novel-writer-faction',
    LOCATION: 'novel-writer-location',
    ITEM: 'novel-writer-item',
    ENTITY_MANAGER: 'novel-writer-entity-manager',
    ENTITY_GENERATE: 'novel-writer-entity-generate',
    AI_BUILDER: 'novel-writer-ai-builder',
    ADD_FANFIC: 'novel-writer-add-fanfic',
    EXTRACT_ELEMENTS: 'novel-writer-extract-elements',
    CHARACTER_RECOGNITION: 'novel-writer-character-recognition',
    POPULATE_SETTING_LIB: 'novel-writer-populate-setting-lib',
    TAGS_ANALYSIS: 'novel-writer-tags',
    FINGERPRINT_LIBRARY: 'novel-writer-fingerprint-library',
    STYLE_DISTILLER: 'novel-writer-style-distiller',
    CONTEXT_INJECTOR: 'novel-writer-context-injector',
    OPEN_KNOWLEDGE_BASE: 'novel-writer-open-knowledge-base',
    /** 题材语料管理（AR77 缺陷 360：builtin/learned/user 三层查看与编辑） */
    GENRE_CORPUS: 'novel-writer-genre-corpus',

    // ─── 工具类 ───
    DIAGNOSE: 'novel-writer-diagnose',
    /** 跨章一致性审核（S1+S2 合成入口：抽断言 → 配对 → 出证据链） */
    CONSISTENCY_AUDIT: 'novel-writer-consistency-audit',
    /** 知识库事实库浏览（v4.90） */
    FACT_STORE: 'novel-writer-fact-store',
    TOMATO_RANK: 'novel-writer-tomato-rank',
    REFRESH_INFO_DEBT: 'novel-writer-refresh-info-debt',
    SWITCH_PROVIDER: 'switch-provider',
    IDEATION: 'novel-writer-ideation',
    OPENING_EXPLORE: 'novel-writer-opening-explore',
    GOLDEN_OPENING: 'novel-writer-golden-opening',
    STEP_RESULT_VIEWER: 'novel-writer-step-result-viewer',
    BATCH_DECONSTRUCT: 'novel-writer-batch-deconstruct',
    EXPORT_MANUSCRIPT: 'novel-writer-export-manuscript',
    /** 发布前文面体检：本地规则扫描错别字/标点，问题可逐条跳转（长篇） */
    TEXT_PRECHECK: 'novel-writer-text-precheck',
    /** 听校（TTS）：朗读当前章（从正文开头逐句念，高亮当前句） */
    TTS_READ_CHAPTER: 'novel-writer-tts-read-chapter',
    /** 听校（TTS）：只朗读编辑器里选中的文字 */
    TTS_READ_SELECTION: 'novel-writer-tts-read-selection',
    /** 听校（TTS）：停止朗读并收起播放条 */
    TTS_STOP: 'novel-writer-tts-stop',
    STORY_LINKAGE_BOARD: 'novel-writer-story-linkage',
    /** 把本章蒸馏侧车应用到剧情记忆摘要（PH/OP 回填相邻章） */
    APPLY_DISTILL_BACKFLOW: 'novel-writer-apply-distill-backflow',
    /** 批量蒸馏：缺失/过时/失败章节逐章执行 */
    RUN_DISTILL_BATCH: 'novel-writer-distill-batch',
    /** 只读校验：断链/孤立实体/关系缺卡/类型冲突，输出故事一致性报告 */
    VALIDATE_STORY_GRAPH: 'novel-writer-validate-story-graph',
    /** v4.34.0：手动触发会话保留清理（与设置开关「启动时清理旧会话」配套） */
    PRUNE_SESSIONS: 'novel-writer-prune-sessions',

    // ─── 视图类 ───
    OPEN_HOME: 'novel-writer-open-home',
    JOB_CENTER: 'novel-writer-job-center',
    PROJECT_HEALTH: 'novel-writer-project-health',
    ASSET_REGISTRY: 'novel-writer-asset-registry',
    USAGE_LEDGER: 'novel-writer-usage-ledger',
    BACKUP_CENTER: 'novel-writer-backup-center',
    FULL_WRITER: 'novel-writer-full-writer',
    CREATION_FLOW: 'novel-writer-open-flow',
    MIGRATE_ENTITY_LINKS: 'novel-writer-migrate-entity-links',
    PROJECT_SIDE_PANEL: 'novel-writer-project-side-panel',
    GENERATE_BASES: 'novel-writer-generate-bases',
    MIGRATE_NAMESPACE_TAGS: 'novel-writer-migrate-namespace-tags',
    MIGRATE_LEDGER_CARDS: 'novel-writer-migrate-ledger-cards',
    CONTEXT_METRICS: 'novel-writer-context-metrics',
    REBUILD_UNIT_OUTLINE: 'novel-writer-rebuild-unit-outline',
    COMPLETE_PROPERTIES: 'novel-writer-complete-properties',
    CO_WRITING: 'novel-writer-co-writing',
    READER_PREVIEW: 'novel-writer-reader-preview',
    /** 世界地图：地点层级 + 到访 + 生成入口 */
    WORLD_MAP: 'novel-writer-world-map',
    /** 待确认正文：查看/采用/弃用 .pending 生成结果 */
    PENDING_BODIES: 'novel-writer-pending-bodies',
    /** 逐场确认生成：基于 Scene展开 逐场生成并逐场确认 */
    SCENE_CONFIRM: 'novel-writer-scene-confirm',
    /** 章节大纲树：按卷/章/场景查看与编辑分卷大纲（含拖拽排序与回写） */
    CHAPTER_OUTLINE_TREE: 'novel-writer-chapter-outline-tree',
    /** 故事结构：编辑长篇叙述结构/创作模式，保存后同步指南与提示词 */
    STORY_STRUCTURE: 'novel-writer-story-structure',
    /** 风格/偏好记忆：查看协同写作学到的模式，手动写入偏好 */
    MEMORY_MANAGER: 'novel-writer-memory-manager',

    // ─── 版本管理类 ───
    /** 规划画布（事件节点 + 连线） */
    /** 设定实体图（实体卡 + 关系边） */
    MEMORY_GRAPH: 'novel-writer-memory-graph',
    PLANNING_CANVAS: 'novel-writer-planning-canvas',
    VERSION_HISTORY: 'novel-writer-version-history',
    SAVE_VERSION: 'novel-writer-save-version',

    // ─── 写作统计 / 桌面宠物 ───
    WRITING_STATS: 'novel-writer-writing-stats',
    TOGGLE_PET: 'novel-writer-toggle-pet',

    // ─── 设置 / 引导 ───
    OPEN_SETTINGS: 'novel-writer-open-settings',
    OPEN_ONBOARDING: 'novel-writer-onboarding',
    /** 打开 MCP 服务管理中心 */
    MCP_MANAGER: 'novel-writer-mcp-manager',

    // ─── 内部调试命令（不暴露到 Obsidian 命令面板） ───
    CLEAR_WORLDVIEW_CACHE: 'clear-worldview-cache',
    WORLDVIEW_CACHE_STATS: 'worldview-cache-stats',
    POPULATE_SETTING_LIB_INTERNAL: 'populate-setting-lib',
} as const;

/**
 * 命令ID结构定义。
 */
export type CommandId = typeof CommandIds[keyof typeof CommandIds];
