/**
 * main.ts — 插件组合根与生命周期
 *
 * 职责：加载设置、初始化 EngineRegistry、注册命令/视图/设置页、启动后台服务。
 * 不变量：
 * - 业务逻辑不放这里；这里只做装配与转发；
 * - 命令必须三处登记（定义、内部注册、命令面板）；
 * - 启动阶段抛错必须可见（Notice + 日志），不允许静默失败。
 * 使用方式：Obsidian 加载 `main.js` 后由 `Plugin#onload` 驱动；测试与 E2E 以
 * 「命令是否注册」「视图是否可开」作为加载成功判据。
 */
import { rebuildAssertionsForProject } from './engine/consistency/consistency-audit-wiring';
import { InternalRegistry } from './shared/internal-registry';
import { registerVaultStorageHost } from './shared/local-storage';
import { Plugin, Notice, Platform, TFile, TFolder, WorkspaceLeaf } from 'obsidian';
import { AIEngine } from './engine/ai-engine';
import { canonBookIdFor, indexCanonSources as indexCanonSourcesImpl } from './engine/canon-vector-indexer';
import { CoWriterEngine } from './engine/co-writer-engine';
import { ContextManager } from './engine/context-manager';
import { ForeshadowManager } from './engine/foreshadow-manager';
import { getExecutionLedger } from './services/execution-ledger';
import { ReviewAgent } from './engine/review-agent';
import { NovelWriterSettingTab } from './ui/settings-tab';
import { SETTINGS_GROUPS, SETTINGS_TAB_DEFINITIONS } from './ui/settings/section-factory';
import './ui/create-project-modal';
import './ui/plan-book-modal';
import './ui/review-chapter-modal';
import './ui/batch-create-modal';
import './ui/generate-worldview-modal';
import './ui/generate-character-modal';
import './ui/generate-faction-modal';
import './ui/generate-location-modal';
import './ui/generate-item-modal';
import './ui/cross-volume-state-modal';
import './ui/style-distiller-modal';
import './ui/context-injector-modal';
import './ui/chapter-settlement-modal';
import './ui/volume-intro-modal';
import './ui/continue-chapters-modal';
import './ui/diagnose-writer-modal';
import './ui/tomato-rank-modal';
import './ui/rebuild-chapters-modal';
import './ui/backup-yuan-modal';
import './ui/protect-yuan-modal';
import './ui/novel-tags-modal';
import './ui/ai-builder-modal';
import { UnifiedEntityManagerModal } from './ui/unified-entity-manager-modal';
import './ui/add-fanfic-setting-modal';
import { FullWriterView, VIEW_TYPE as FULL_WRITER_VIEW_TYPE } from './ui/full-writer-view';
import { WritingStatsService } from './services/writing-stats-service';
import { WritingStatsModal } from './ui/writing-stats-modal';
import { WritingPet } from './ui/writing-pet';
import { formatWords } from './shared/writing-stats';
import { redactSecrets } from './shared/secret-redaction';
import type { InjectionLedger } from './shared/injection-ledger';
import { projectIdFromPath, pluginRootDirPath, resolvePluginRootDir, setPluginRootDir, kbGenreCorpusOverridesFile, kbConfigFile } from './shared/paths';
import { CoWritingView, VIEW_TYPE_CO_WRITE } from './ui/co-writing-view';
import { KnowledgeBaseView, VIEW_TYPE_KNOWLEDGE_BASE } from './ui/views/knowledge-base-view';
import { ReaderPreviewView, VIEW_TYPE_READER_PREVIEW } from './ui/reader-preview-view';
import { AgentWorkbenchView } from './ui/agent-workbench-view';
import { VIEW_TYPE_AGENT_WORKBENCH } from './shared/view-types';
import { detachPluginLeaves } from './shared/plugin-leaves';
import { executeObsidianCommand, listObsidianCommands } from './shared/obsidian-internal-bridge';
import { actionKind } from './shared/action-contract';
import { readOnlyCommandDenyReason } from './shared/read-only-guard';
import { disposeInlineWorkerUrls, getWorkerRuntimeMode, probePluginWorkers } from './shared/plugin-worker-url';
import { clearPetActivity, markPetActivity } from './shared/pet-activity';
import { isProjectDirectory } from './shared/project-catalog';
import './shared/secret-value';
import { revealLeafCompat } from './shared/workspace-reveal';
import { WritingFingerprintView, VIEW_TYPE_WRITING_FINGERPRINT } from './ui/views/writing-fingerprint-view';
import { ProjectSidePanelView, VIEW_TYPE_PROJECT_SIDE_PANEL } from './ui/project-side-panel-view';
import { openModelSwitcherMenu, refreshAllModelSwitchers } from './ui/model-quick-switcher';
import { registerAllCustomFonts, unregisterAllCustomFonts, addRegisteredFontsTo } from './services/font-manager';
import { registerDocumentScope, unregisterDocumentScope, clearDocumentScopes } from './shared/document-scopes';
import { WelcomeModal } from './ui/welcome-modal';
import { HomeView, VIEW_TYPE_HOME } from './ui/home-view';
import { JobCenterModal } from './ui/job-center-modal';
import { OnboardingModal } from './ui/onboarding-modal';
import { ProjectHealthModal } from './ui/project-health-modal';
import { AssetRegistryModal } from './ui/asset-registry-modal';
import { UsageLedgerModal } from './ui/usage-ledger-modal';
import { ProjectIndexService } from './services/project-index-service';
import type { ProjectScopedStateDeps } from './services/project-scoped-state-service';
import { FileTxService } from './services/file-tx';
import { buildUsageGuide, USAGE_GUIDE_PATH } from './shared/usage-guide-content';
import { importExampleProject } from './core/example-project-service';
import { SetupReadinessService } from './services/setup-readiness-service';
import { SessionPresetService } from './services/session-preset-service';
import { MemoryGraphService } from './services/memory-graph-service';
import { SceneContextService } from './services/scene-context-service';
import { LedgerMigrationService } from './services/ledger-migration-service';
import { KnowledgeMigrationService } from './services/knowledge-migration-service';
import { UnitDerivedService } from './services/unit-derived-service';
import { CowriteSnapshotService } from './services/cowrite-snapshot-service';
import { ContextMetricsService } from './services/context-metrics-service';
import { BaselineProbeService } from './services/baseline-probe-service';
import { RelationGraphSyncService } from './services/relation-graph-sync-service';
import { PostGenerationCheckService } from './services/post-generation-check-service';
import { TargetedRevisionService } from './services/targeted-revision-service';
import { ConstraintBlockService, createVaultConstraintDeps } from './services/constraint-block-service';
import { QualityPanelService } from './services/quality-panel-service';
import { FourCheckService } from './engine/quality/four-check-refresh';
import { SceneLoopBodyService } from './services/scene-loop-body-service';
import { SceneRetrievalService } from './services/scene-retrieval-service';
import type { SceneTask } from './engine/scene-generation-loop';
import { toQualityRecord } from './shared/quality-panel-model';
import { getRelationshipFilePath, parseRelationshipFile } from './engine/relationship-engine';
import { BodyWriter } from './engine/body-writer';
import { createSceneBodyGenerator } from './engine/scene-body-generator';
import { IdRegistryService } from './services/id-registry-service';
import { ContextSessionService } from './services/context-session-service';
import type { SessionPresetPayload } from '@/shared/session-preset-model';
import { PlanningCanvasView, PLANNING_CANVAS_VIEW_TYPE } from './ui/views/planning-canvas-view';
import { NovelInlineSuggest } from '@/ui/inline-suggest';
import { createInlineSuggestHost } from '@/ui/inline-suggest-host';
import { MemoryGraphView, MEMORY_GRAPH_VIEW_TYPE } from './ui/views/memory-graph-view';
import { pluginViewTabTitle } from './ui/view-tab-titles';
import { BackupCenterModal } from './ui/backup-center-modal';
import { ChangelogModal } from './ui/changelog-modal';
import { compareVersions, isMajorUpdate } from './services/update-checker';
import { PromptManager } from './services/prompt-manager';
import type { PromptManagerConfig } from './shared/prompt-manager-types';
import { DEFAULT_PROMPT_MANAGER_CONFIG } from './shared/prompt-manager-types';

import { FloatWorkspaceManager } from './ui/workspace-manager';
import { KnowledgeBaseManager } from './services/knowledge-base-manager';
import { KnowledgeVectorStore } from './engine/knowledge-vector-store';
import { KnowledgeTagManager } from './engine/knowledge-tags';
import { DeconstructionScheduler } from './engine/deconstruction-scheduler';
import type { DeconstructionEngineSettings } from './engine/deconstruction-scheduler';
import { WorldviewCacheService } from './services/worldview-cache-service';
import { WritingProfileManager } from './engine/writing-profile';
import { EngineRegistry, ENGINE_NAMES } from './engine/engine-registry';
import { AnalysisReportEngine } from './engine/analysis-report-engine';
import { KnowledgeInjector } from './engine/knowledge-injector';
import { CharacterConsistencyChecker } from './engine/character-consistency-checker';
import { EntityStateManager } from './engine/entity-state-manager';
import { EntityRecheckGate } from './shared/entity-recheck-gate';
import { AdaptiveDebounceManager } from './shared/adaptive-debounce-manager';
import { getDegradationNotifier } from './shared/degradation-notifier';
import { AntiAIDetector } from './engine/anti-ai-detector';
import { setBusinessThresholdOverrides, setInfoDebtMax } from './shared/thresholds';
import { SerializedWriter } from './shared/serialized-writer';
import './shared/settings-migrator';
import type { JobService } from './services/job-service';
import { PluginCacheManager } from './shared/plugin-cache';
import './shared/paths';
import { resolveActiveChapterTarget, volumeNumber, type ActiveChapterTarget, type WorkbenchChapterContext } from './shared/chapter-target';
import { resolveBodyFilePath } from '@/engine/chapter-utils';
import { LEGACY_STORAGE_KEYS } from './shared/storage-keys';
import { ensureTemplateScaffold } from './shared/template-scaffold';
import { normalizePetImageConfig } from './shared/pet-image-model';
import { clearPetImageFromDisk, loadPetImageFromDisk, savePetImageToDisk } from './shared/pet-image-store';
import { shouldAutoOpenFirstRunGuide } from './shared/first-run-guide';
import { RulesService } from './services/rules-service';
import { GenreConfigRegistry, GenreCorpusRegistry } from './engine/genre';
import { loadCorpusOverrides } from './engine/genre/genre-corpus/genre-corpus-learner';
import { clearSharedEmbeddingProvider } from './engine/embedding/embedding-service';
import { getPromptCache } from './engine/prompt-cache';
import { StyleFingerprintLibrary } from './engine/style-fingerprint-library';
import { forgetProjectMode } from './shared/project-mode';
import { ForeshadowConfigManager, ForeshadowConfig } from './engine/foreshadow-config-manager';

// ─── core 服务层（从 main.ts 拆出）───
import { CryptoService } from './core/crypto-service';
import { ThemeManager } from './core/theme-manager';
import { ProviderManager } from './core/provider-manager';
import { CommandRegistry, parseChapterFromPath } from './core/command-registry';
import { SettingsService, getDefaultSettings, type SaveSettingsOutcome } from './core/settings-service';
import { CommandUiExecutor } from './ui/command-ui-executor';
import { PasswordModal } from './ui/password-modal';
import { TemplateManager } from './ui/template-manager';
import type { CommandUiPort } from './shared/command-ui-port';
import './services/chapter-version-service';
import { loadHumanSamples } from './ui/services/human-sample-loader';


/** v3.5.0: 用户自定义 API 提供商，可持久化保存 */
export interface CustomProvider {
    id: string;       // 唯一标识（自动生成，如 custom-1）
    name: string;     // 显示名称
    endpoint: string; // API 端点
    models: string[]; // 模型列表
    maxContext: number;
    maxOutput: number;
    /** v4.11: 模型源类型，区分云端与本地（Ollama / LM Studio / vLLM 等 OpenAI 兼容端点） */
    sourceType?: 'cloud' | 'local';
    /** v4.15: 端点协议类型（由 URL 识别或用户手动指定） */
    apiStyle?: 'openai' | 'ollama' | 'custom';
    /** v4.21: API 协议格式，决定请求路径、请求体与响应解析；缺省按 openai-chat 兼容旧配置 */
    apiFormat?: 'openai-chat' | 'anthropic-messages' | 'openai-responses';
    /**
     * v4.21: 被用户关闭的模型。
     * 仍显示在模型列表中（可随时重新启用），但不参与默认/回退候选。
     */
    disabledModels?: string[];
    /**
     * v4.21: 端点披露的模型元数据（上下文窗口/输出上限/是否支持图片）。
     * 只作为展示与默认值，不覆盖用户手填的全局上限。
     */
    modelMeta?: Record<string, {
        contextWindow?: number; maxTokens?: number; vision?: boolean;
        /** 输入单价（元/百万 tokens）；留空不参与费用估算 */
        inputPricePerM?: number;
        /** 输出单价（元/百万 tokens）；留空不参与费用估算 */
        outputPricePerM?: number;
        /**
         * 单价的原始币种。
         *
         * 端点自动识别（OpenCode/OpenRouter）给的是美元，记账时按汇率折算；
         * 用户手填按元。缺省视为元，兼容旧配置。
         */
        priceCurrency?: 'USD' | 'CNY';
        /** 是否支持可调思考（端点披露）；供设置页展示思考强度开关 */
        reasoning?: boolean;
    }>;
    /**
     * 上次「从 URL 获取」模型时使用的端点（Base URL 或实际请求 URL）。
     *
     * 端点变了说明模型列表来自别处：旧模型在新端点通常不可用，
     * 导入时应替换而不是叠加（例如 Zen 的 claude-opus-* 换到 Go 端点全部 400）。
     */
    modelsEndpoint?: string;
    /** v4.15: URL 自动识别出的预设供应商 ID；仅用于提示，不覆盖用户设置 */
    providerIdHint?: string;
    isDefault?: boolean; // 标记是否为初始默认供应商
    isHidden?: boolean;  // 标记是否被隐藏
    /** 额外请求头（适配 OpenRouter/自建网关等需要 HTTP-Referer、X-Title 等头的渠道） */
    headers?: Record<string, string>;
    /**
     * 用户显式指定的「实际请求 URL」（方案 C）。
     *
     * 为空 = 按 Base URL + API 格式自动推导；非空 = 所见即所发，不再推导/拼接。
     * 改 Base URL 时会自动清空，避免地址变了还打旧地址。
     */
    requestUrlOverride?: string;
}

/** 模型源类型与解析（v4.11 架构底座，定义见 shared/model-source.ts） */
export type { ModelSourceType } from './shared/model-source';
export { resolveProviderSourceType } from './shared/model-source';

// 导入集中化的模型能力映射（避免与 token-estimator.ts 重复硬编码）
import { MODEL_CAPABILITIES, findModelCapability } from './shared/model-capabilities';
import type { AiTask, TaskBudgetOverride, ThinkingMode, ThinkingLevel } from './shared/task-model';
export type { AiTask, TaskBudgetOverride, ThinkingMode, ThinkingLevel } from './shared/task-model';
import { hasUsableAiCredentials } from './shared/ai-credentials';
import { projectFromFilePath } from './domains/kernel/project-locator';
import { listProjectIds } from '@/shared/project-catalog';
import { consumePendingReloadState } from '@/shared/reload-state';
import { migrateLegacyPluginData } from '@/shared/plugin-data-migration';
import { mergeDuplicateOverrideKeys, pruneUnknownProviderIds } from '@/shared/provider-settings-maintenance';
import { UnloadBarrier } from '@/shared/unload-barrier';
import { createLogger } from './shared/logger';
import { applyLocaleSetting, t } from './i18n';
import { pruneSessions, SESSION_RETENTION_DEFAULTS } from './shared/session-retention';
import type { PruneResult, RetentionTarget } from './shared/session-retention';
import { cancelScheduledGraphValidations } from './engine/graph/graph-validation-trigger';
import { listAnalysisSessionFiles } from './engine/analysis-session-manager';
import { listAgentSessionFiles, agentSessionPathFor } from './ui/services/agent-session-store';
import { legacyAgentSessionPathFor } from './shared/project-scoped-paths';

const log = createLogger('Main');
export { MODEL_CAPABILITIES, findModelCapability };

/**
 * 默认提供商初始化模板，不作为运行时数据源
 * 新代码应从 ProviderManager 获取供应商列表
 */
export const DEFAULT_PROVIDERS: Record<string, CustomProvider> = {
    ollama:   { id: 'ollama',   name: '本地 Ollama',  endpoint: 'http://localhost:11434/v1/chat/completions',            models: ['qwen2.5:7b', 'deepseek-r1:7b'],                                      maxContext: 32768,  maxOutput: 8192,   sourceType: 'local', isDefault: true },
    deepseek: { id: 'deepseek', name: 'DeepSeek 官网', endpoint: 'https://api.deepseek.com/v1/chat/completions',            models: ['deepseek-v4-flash', 'deepseek-v4-pro'],                             maxContext: 1048576, maxOutput: 384000, sourceType: 'cloud', isDefault: true },
    sensenova: { id: 'sensenova', name: '日日新/SenseNova', endpoint: 'https://token.sensenova.cn/v1/chat/completions',        models: ['sensenova-6.7-flash-lite', 'deepseek-v4-flash'],                   maxContext: 262144,  maxOutput: 65536,  sourceType: 'cloud', isDefault: true },
    // OpenCode Zen：OpenAI 兼容网关（https://opencode.ai/zen/v1）；模型可用「从 URL 获取」刷新
    opencode: { id: 'opencode', name: 'OpenCode Zen', endpoint: 'https://opencode.ai/zen/v1/chat/completions',             models: ['deepseek-v4-flash', 'deepseek-v4-pro', 'big-pickle'],               maxContext: 1048576, maxOutput: 65536,  sourceType: 'cloud', isDefault: true },
};

// v3.4.7: 模型能力表已迁移至 shared/model-capabilities.ts，此处 re-export 仅用于向后兼容
// 新代码应直接从 './shared/model-capabilities' 导入

export interface CanonResearchSettings {
    /**
     * 考据检索通道。
     *
     * `wikipedia` / `bangumi` 是免 Key 的公开 API，但可能受网络环境影响
     * （实测部分网络直接超时）；其余需要第三方搜索 Key。
     */
    provider: 'manual' | 'bing' | 'brave' | 'serper' | 'tavily' | 'wikipedia' | 'bangumi' | 'deepseek' | 'mcp';
    apiKey?: string;
    allowedDomains?: string[];
    blockedDomains?: string[];
    maxSources?: number;
    /** 单条来源抓取入库字符上限（200–20000）；prompt 注入另有独立预算 */
    excerptChars?: number;
    /** MCP 检索通道：服务 id */
    mcpServerId?: string;
    /** MCP 检索通道：工具名 */
    mcpToolName?: string;
    /** MCP 检索通道：查询参数名（query/q/search_query） */
    mcpQueryParam?: string;
}

export interface NovelWriterSettings {
    /**
     * 用户追加的语义关键词（按类别；设置界面逗号分隔录入）。
     * 用途：内置词表没覆盖某个说法时，用户无需改代码即可补充。
     * 仅影响「词表兜底」层，不改变结构化判定。
     */
    /** 追加的风格统计词表（C 类可配置化；只影响统计口径） */
    styleKeywordOverrides?: {
        positiveEmotion?: string[];
        negativeEmotion?: string[];
        highIntensity?: string[];
    };
    /** 桌面宠物吸附边（默认三条都开；threshold 为吸附判定距离，0 表示不吸附） */
    /** 只读模式：开启后拒绝一切写动作（动作契约判定，见 shared/action-contract） */
    readOnlyMode?: boolean;
    petSnapEdges?: { left: boolean; right: boolean; bottom: boolean; threshold?: number };
    /** MCP 服务列表（用户配置；启动会话时连接并桥接工具） */
    mcpServers?: Array<{ id: string; name: string; transport: 'stdio' | 'http'; command?: string; args?: string[]; env?: Record<string, string>; url?: string; kind?: 'read' | 'write-setting' | 'write-prose' | 'admin'; enabled?: boolean }>;

    /** 允许出现在其他模块（快切/工作台/协同）里的供应商；未设置 = 全部显示 */
    enabledProviderIds?: string[];
    /** 每个供应商各自记住的全局模型分配（切换渠道时恢复，不再互相覆盖） */
    providerAssignments?: Record<string, { defaultModel: string; flashModel: string; proModel: string }>;
    /** 每个供应商各自的任务级模型参数覆盖（切换渠道时恢复，避免互相污染） */
    providerTaskBudgets?: Record<string, Partial<Record<AiTask, TaskBudgetOverride>>>;
    /** 每个供应商各自的思考强度（未设置时用全局 thinkingMode/thinkingBudget） */
    providerThinking?: Record<string, { mode?: ThinkingMode; budget?: number }>;
    /** 桌面宠物自定义形象（用户自己的图片；未设置则用内置分层 SVG） */
    petImage?: { source?: 'vault' | 'file'; path?: string; dataUrl?: string; cols: number; rows: number } | null;
    /** 追加的 AI 高频词（C 类统计词表可配置化） */
    extraAiHighFreqWords?: string[];
    semanticKeywordOverrides?: {
        injury?: string[];
        action?: string[];
        modern?: string[];
        location?: string[];
        drastic?: string[];
    };
    apiKey: string;
    apiEndpoint: string;
    defaultModel: string;
    flashModel: string;
    proModel: string;
    /** 地图图片生成渠道 ID（空 = 用当前渠道；需该渠道支持 /images/generations） */
    imageGenerationProviderId?: string;
    /** 地图图片生成模型（空 = 未启用 AI 生图，只支持本地图片） */
    imageGenerationModel?: string;
    /** 地图图片尺寸（默认 1024x1024） */
    imageGenerationSize?: string;
    /** v6.3: 协同写作专用模型（可设为本地 Ollama 模型如 qwen2.5:7b，减少远程 API 调用） */
    coWriteModel: string;
    /** v6.5: 协同写作本地模型 temperature（0-2，默认 0.7） */
    coWriteTemperature: number;
    /** 温度模式：auto=按动作取任务档位；manual=沿用 coWriteTemperature；缺省按旧值是否偏离 0.7 推断 */
    coWriteTemperatureMode?: 'auto' | 'manual';
    /** v6.5: 协同写作本地模型 max_tokens（默认 600） */
    coWriteMaxTokens: number;
    /** v4.15: 协同写作本地 num_ctx；0=按模型探测窗口自动 */
    coWriteNumCtx?: number;
    /** 记忆管理「近期使用」窗口（天）；0=不启用近期置顶，默认 14 */
    memoryRecentWindowDays?: number;
    /** M7：协同续写启用「prompt 内去重」（默认关；开启后 storyContext 已含的实体/设定不再重复注入） */
    coWriteContextDelta?: boolean;
    /** A4：协同写作复用正文步的结构化约束块（默认关） */
    coWriteStructuredConstraints?: boolean;
    /** M5 收口：正文步严格场景注入（默认关）——整库实体/设定交给场景上下文，减少重复注入 */
    bodySceneContextStrict?: boolean;
    /** A1：正文步使用逐场场景循环生成（默认关，可回退到整章单次） */
    sceneLoopBodyGeneration?: boolean;
    /** M12 写入切换：结算前校验并剔除非法指令（默认关，开启后脏值不再落盘） */
    settlementStrictWrites?: boolean;
    /** v4.17: 本地协同候选批量化；true=一次调用返回多方向候选 */
    coWriteCandidateBatching?: boolean;
    /** v7.2: 协同写作模型模式：'local'(本地Ollama) | 'cloud'(云端API) */
    coWriteModelMode: 'local' | 'cloud';
    /** v7.2: 云端模型所属供应商 ID（如 'volc'、'deepseek'、'openai'） */
    coWriteCloudProvider: string;
    /** v7.2: 云端模型名称（留空则使用 defaultModel） */
    coWriteCloudModel: string;
    /** v7.1: 是否启用自动剧情完成度评估（输入时自动刷新） */
    autoPlotEvaluation: boolean;
    /**
     * v7.x: 是否启用自动联想（幽灵建议）。
     * 默认 true；关闭后输入不再发起联想 AI 请求（每 4 秒最多一次），可显著减少本地/云端调用。
     */
    autoGhostAssociation?: boolean;
    /** v7.5: 是否启用精准模式（逐句检索+风格评分+反AI检测） */
    precisionMode: boolean;
    /** P0 效率: 精修迭代轮数（0-5，默认 3，0=跳过精修；调用点 step-modal-controller） */
    refineRounds?: number;
    /**
     * 单步 prompt 输入 token 上限（0 = 按模型真实窗口自动分配）。
     * 实测事故：闸门曾回退到 32768/8192，正文只拿到 24K token，与模型 1M 窗口差 40 倍。
     * 现在默认按模型能力走；只有用户想控成本时才在此夹一个硬上限（硬上限最大 200K）。
     */
    contextTokenCap?: number;
    /** 上下文溢出压缩模式：extractive=确定性抽取压缩；off=超预算直接报错 */
    contextCompressionMode?: 'extractive' | 'off';
    /** 人味约束模式：'exemplar'（样文优先，默认）| 'quota'（旧版数值配额，回退用） */
    humanVoiceMode?: 'exemplar' | 'quota';
    /**
     * 生效的写作规则版本（id 或版本号；空 = 按「项目 → vault → 内置」优先级）。
     * 支持多版本并存、同一时刻只生效一个，便于做规则消融实验。
     */
    activeRulesVersion?: string;
    /** 正文模板变体：'auto'（有灵魂层用 V2）| 'v1' | 'v2' | 'v3'（节拍先行）| 'v4'（对话主干） */
    activeBodyTemplate?: 'auto' | 'v1' | 'v2' | 'v3' | 'v4';
    /** 追加「可数硬指标」（时间锚点/口语/对话段数）；实验 C9 的组成部分，默认关 */
    countableHumanHints?: boolean;
    /**
     * 蒸馏回流模式（云笔「蒸馏闭环」的落地开关）。
     *
     * - `off`：完全不介入
     * - `parse`：只解析正文末尾的蒸馏行（C/EL/T/CF/M/K/G/L/W/OP/PH），生成
     *   「蒸馏回流待确认」清单；不注入指令、零 token 成本（默认）
     * - `inject`：额外把蒸馏行指令注入正文模板（约 200 字/章），提高产出率
     * - `auto`：正文完整落盘后另调一次蒸馏（模型没自带蒸馏行时才实际产出，约 1 次调用/章）
     *
     * 无论哪种模式都**不直写数据表**：产物是待确认清单，由人核对后执行。
     */
    distillBackflowMode?: 'off' | 'parse' | 'inject' | 'auto' | 'writeback';
    /**
     * 正文末尾追加结构化变更行（CR/CI/BT/NE，省一次蒸馏调用）。
     *
     * 默认关：这段指令约 350 字，每章都要付 token；且会让模型在正文尾部
     * 输出程序可解析的行，对不跑步骤流程的用户是纯噪声。开启后协议行由
     * `step-result-saver` 解析成「待确认」文件，不会直接改数据表。
     */
    structuredChangeLines?: boolean;
    /**
     * 实验：把待兑现事项（未回收伏笔 + 强制揭示提示）额外放进 system 头部独立区块。
     * 默认关；开启后 user prompt 里的原段仍保留（结算依赖这些变量），属于注意力增强而非省 token。
     */
    bodyPendingItemsSystemSection?: boolean;
    /**
     * 实验：在正文 user prompt 最末尾追加 L0 最终强制确认（平台合规/POV/不泄露后章）。
     * 默认关；必须在知识注入与预算装配之后追加，才是真正的“最后一段”。
     */
    bodyTailL0Confirmation?: boolean;
    /** 上下文体检自动清空重复段（保留权威版本）；默认开，串章只告警不改 */
    contextHygieneAutoFix?: boolean;
    /** 首次启动引导已完成（创建第一个项目后置 true） */
    /** 启动时是否自动把「元文件」模板树写入库根（关闭后仅新建项目时落盘） */
    templateScaffoldOnStartup?: boolean;
    firstRunComplete?: boolean;
    /** 质量控制完成后自动跑一次定向修订（消耗 1 次正文调用）；默认开，闸门拒绝则保留原稿 */
    autoRevisionAfterQC?: boolean;
    /** 定向修订采纳后自动复检（AI味/对话占比对照，不耗调用）；默认开 */
    autoRecheckAfterRevision?: boolean;
    /** 实验分组标签（写进注入账本与步骤 frontmatter，便于归因） */
    experimentGroup?: string;
    /**
     * 是否去掉「文笔风格」里的规则副本（默认 true）。
     * 旧实现把规则编号章再注入 user 一次，规则权重翻倍、且绕过版本管理。
     */
    dedupeRulesInStyle?: boolean;
    /** P0 效率: 句级候选并行生成（默认 true，本地小模型用户可关闭退回串行） */
    candidateParallel?: boolean;
    /** P0 效率: prompt 哈希缓存开关（默认 true，命中相同五元组时跳过 AI 调用） */
    promptCacheEnabled?: boolean;
    /**
     * R2: 用户扩充的 AI 味高频词（每项一个词）。
     * 默认空数组 → AI 味检测/协同写作约束/连接词密度统计与内置词表完全一致；
     * 非空时同时作用于三处（见 engine/anti-ai-detector.ts）。
     */
    antiAiExtraWords?: string[];
    /** R1: 步骤输出最低字数比例（相对目标字数，默认 0.70，见 shared/thresholds.ts） */
    wordMinRatio?: number;
    /** R1: 超长提示词保留头部的比例（默认 0.67，见 shared/thresholds.ts） */
    promptSplitRatio?: number;
    /**
     * 2026-10-27: 自然段模式。
     * true（默认）：AI 写入时把相邻的“一句一段”合并成 2–6 句的自然段；
     * false：保留模型原始分行。只影响 pipeline/batch/auto/continue/scene，不影响 manual/co-writer。
     */
    naturalParagraphMode?: boolean;
    /**
     * 2026-10-28: 自定义字体清单（FontFace API 载入自 vault `元文件/字体/`）。
     * family = FontFace family 名；path = vault 内字体文件路径（ttf/otf/woff/woff2）。
     */
    customFonts?: Array<{ family: string; path: string }>;
    /** 2026-10-28: 协同写作编辑器字体（CSS font-family 值；空 = 跟随主题） */
    coWriteEditorFont?: string;
    /** 2026-10-28: Agent 创作工作台左栏宽度（px，可拖拽调整，160–600） */
    agentWorkbenchLeftWidth?: number;
    /** 2026-10-28: Agent 创作工作台右栏宽度（px，可拖拽调整，280–760） */
    agentWorkbenchRightWidth?: number;
    /** 2026-10-28: Agent 工作台左栏折叠状态 */
    agentWorkbenchLeftCollapsed?: boolean;
    /** 2026-10-28: Agent 工作台右栏折叠状态 */
    agentWorkbenchRightCollapsed?: boolean;
    /** 设置页是否展开「高级设置」页签组 */
    settingsUiShowAdvanced?: boolean;
    /**
     * 界面语言（i18n 第一期）：`'auto'` = 跟随 Obsidian 应用语言；
     * 其余取 `'zh-CN'` / `'en-US'`。缺省按 auto 处理。
     */
    language?: 'auto' | 'zh-CN' | 'en-US';
    /**
     * 听校（TTS）语速：0.5–2，缺省 1。
     * 播放器下拉直接改这个值（即时生效 + 持久化），不做单独设置页。
     */
    ttsRate?: number;
    /** 听校音色：SpeechSynthesisVoice.voiceURI；空 / 缺省 = 系统默认（桌面端常无清单） */
    ttsVoice?: string;
    /**
     * Agent 对话后端（D）：native = 内置 Harness（默认）；dsh = 外部 DeepSeek Harness。
     * dsh 仅桌面端、需用户自行安装 @deepseek-ai/dsh。
     */
    /** dsh provider 路由（默认 deepseek-official） */
    /** dsh 模型名（空 = 跟随 defaultModel） */
    /** dsh 固定包版本（默认 0.2.1-rc.5；不允许 npx 拉 latest） */
    /** dsh 单回合最长等待（ms，默认 10 分钟；0 = 沿用旧 180s） */
    /** Agent 写工具审批：ask=覆盖/写入前确认（默认）；allow=自动放行 */
    agentWriteApproval?: 'ask' | 'allow';
    /** Agent 单轮最多工具调用次数（默认 16；跑长流程时需要更多额度） */
    agentMaxSteps?: number;
    /** 自由写作模式：事件完整性优先，不强制目标字数（2026-12-03，对齐云笔） */
    bodyFreeWriteMode?: boolean;
    /** 写作上下文模块预设：normal=全开 / focus=核心+衔接 / minimal=仅核心（2026-12-03） */
    writeContextPreset?: 'normal' | 'focus' | 'minimal';
    /** 写作视角：thirdLimited / omniscient / firstPerson（2026-12-03） */
    writingPerspective?: string;
    /** 续写衔接模式：bodyText=上一章正文结尾（默认）/ outlineSummary=大纲摘要（2026-12-03） */
    continuationMode?: 'bodyText' | 'outlineSummary';
    /** 内容侧重（多选，8 项；空=不干预）：battle/dialogue/psychology/environment/plot/romance/daily/suspense */
    contentFocus?: string[];
    /** 节奏控制：fast / medium / slow；缺省=不注入（2026-12-03） */
    writingPace?: 'fast' | 'medium' | 'slow';
    /**
     * 是否允许 dsh 本会话写入 vault。
     * SDK 协议没有逐次审批通道：开启等于整会话 workspace-write，启动前会再确认一次。
     */
    /**
     * 项目最近打开时间（工作台首页「最近使用」排序用）。
     *
     * 键 = 项目 id（含模式目录前缀），值 = 毫秒时间戳。
     * 只保留最近 30 项，避免无限增长；写入集中在 recent-projects.recordProjectOpened()。
     */
    projectLastOpened?: Record<string, number>;
    /**
     * 2026-10-29 第 4 轮：其余面板的可拖拽尺寸（px）。
     * 统一放在 panelSizes 下，避免再加一堆散落字段。
     */
    panelSizes?: {
        /** 完整写作工作台：左侧步骤导航 */
        fwStepNav?: number;
        /** 完整写作工作台：右侧预览/上下文栏 */
        fwRightPanel?: number;
        /** 协同写作：左栏素材区 */
        coWriteLeft?: number;
        /** 协同写作：右栏建议区 */
        coWriteRight?: number;
        /** 知识库 / 指纹库侧栏 */
        kbSidebar?: number;
        /** 实体管理侧栏 */
        entitySide?: number;
    };
    /**
     * 2026-10-27: 故事上下文总线的档位。
     * auto：协同按 coWriteModelMode，一键按默认模型/端点推断；
     * local：强制本地小窗口策略（压缩文本、较少条目）；
     * cloud：强制云端大窗口策略（完整文本、更多条目）。
     */
    storyContextTier?: 'auto' | 'local' | 'cloud';
    /** v4.20 写作指纹注入总预算（字符）；0 = 不限制 */
    fingerprintInjectionBudget?: number;
    /**
     * v4.34.0: 启动时自动清理旧会话的开关（会话保留策略的用户入口）。
     * 默认 true；读取处用 `!== false` 兼容旧设置缺字段（core/settings-service 的
     * 默认清单不在此处维护）。关闭后启动不再自动修剪，仍可手动执行「清理旧会话」命令。
     */
    sessionRetentionEnabled?: boolean;
    availableModels: string[];
    maxContext: number;   // v6.2: 当前生效值（由 modelOverrides 或 MODEL_CAPABILITIES 决定）
    maxOutput: number;    // v6.2: 当前生效值（由 modelOverrides 或 MODEL_CAPABILITIES 决定）
    /**
     * v7.0: 两层索引的模型覆盖值
     * 外层 key = endpoint URL，内层 key = 模型名
     * 切换供应商时自动按 endpoint 索引，不会丢失旧供应商下的覆盖值
     */
    modelOverrides: Record<string, Record<string, { maxContext?: number; maxOutput?: number }>>;
    /**
     * v4.15: 任务级模型/预算覆盖。
     * 不覆盖时按 planning=flash、body/quality/fingerprint=pro 等策略回退。
     */
    taskBudgets?: Partial<Record<AiTask, TaskBudgetOverride>>;
    /**
     * v4.22: 全局预算档位。
     *
     * 任务级参数不再逐个配置——用户只选一个档位，输入/输出/思考预算
     * 由 `shared/task-budget-engine.ts` 按任务类别分发。
     * 缺省 balanced 与旧行为逐值一致；`taskBudgets` 里的手工覆盖仍优先。
     */
    budgetTier?: 'lean' | 'balanced' | 'generous' | 'extreme';
    /** v4.15: 全局思考模式；任务级配置优先。 */
    thinkingMode?: ThinkingMode;
    /** v4.20: 全局四级思考等级与 0–100 强度；未设置时兼容 thinkingMode */
    thinkingLevel?: ThinkingLevel;
    thinkingIntensity?: number;
    /** v4.15: 全局思考预算（token），0 表示不单独预留。 */
    thinkingBudget?: number;
    /**
     * v6.2: 覆盖值修改历史（每次用户手动修改时追加）
     * 用于查看/追溯每次渠道-模型配置变更
     */
    modelOverrideHistory: Array<{
        timestamp: string;    // ISO 时间
        providerId: string;   // 渠道 ID（如 volc / openai / deepseek / custom-1）
        model: string;        // 模型 ID
        field: 'maxContext' | 'maxOutput' | 'both';
        oldValue: number;
        newValue: number;
    }>;
    defaultWordCount: number;
    enableAutoReview: boolean;
    enableAutoCorrect: boolean;
    enableAutoModelFallback: boolean;  // P0-13: AI断联时自动切换同端点下其他模型
    contextScope: 'full' | 'compact';  // 上下文范围：compact=仅本章涉及实体，full=遍历全部实体
    infoDebtThreshold: number;
    maxUnrevealedForeshadow: number;
    foreshadowConfig?: ForeshadowConfig;
    maxApiRetries: number;
    maxEntityBatchRetries: number;
    /** 各提供商的 API Key，key=providerId, value=apiKey */
    providerKeys: Record<string, string>;
    customProviderName: string;
    /** v3.5.0: 用户自定义 API 提供商列表，可持久化保存、切换、删除 */
    customProviders: CustomProvider[];
    theme: 'light' | 'dark' | 'auto';
    /**
     * 三层配色（v4.22 重构）。
     *
     * 只有 基底 / 卡片 / 强调 三项 + 氛围预设。面板由基底按氛围派生，
     * 文字按基底亮度自动取深浅——这两项不再作为配置项存在。
     * 旧版的 panelBg / enableCustomCardBg 已由 schemaVersion 5 迁移清除；
     * textPrimary 仅用于「旧配色」方案的冻结值，不再从 UI 写入。
     */
    themeColors?: {
        accent?: string;
        cardBg?: string;
        textPrimary?: string;
        /** 应用底色（L1 基底） */
        appBg?: string;
        /** 界面氛围预设 */
        appearancePreset?: 'soft' | 'clear' | 'paper';
        /** 当前选中的配色方案 ID（仅用于 UI 回显） */
        activePresetId?: string;
    };
    /** v4.22: 保存的主题配色方案，可一键切换 */
    themePresets?: Array<{
        id: string;
        name: string;
        createdAt: number;
        base?: string;
        card?: string;
        accent?: string;
        text?: string;
        preset?: 'soft' | 'clear' | 'paper';
        theme?: 'auto' | 'light' | 'dark';
        /** 仅「旧配色」这类迁移冻结的方案会带面板直通值 */
        legacyPanel?: string;
    }>;
    /**
     * 协同写作参考书籍（知识库的消费方）。
     * 以前只存在插件实例字段里、从不落盘：重启后选择与主参考全部丢失。
     */
    referenceBookIds?: string[];
    /** 参考书籍权重（bookId → 0.1~1），缺省 0.5；主参考固定按 1 处理 */
    referenceBookWeights?: Record<string, number>;
    /** 桌面宠物：浮窗显示每日字数（移动端不创建） */
    petEnabled?: boolean;
    /** 宠物窗口位置（左上角像素） */
    petPosition?: { x: number; y: number };
    /** 每日目标字数，0 = 不设目标 */
    dailyWordTarget?: number;
    /** 状态栏显示今日字数 */
    showWordCountInStatusBar?: boolean;
    /** 浮窗工作台布局（位置/折叠状态/自动恢复） */
    panelLayout?: {
        panels: Array<{
            id: string;
            position: { x: number; y: number };
            size: { width: number; height: number };
            collapsed: boolean;
        }>;
        autoRestore: boolean;
        lastWorkspaceOpen: boolean;
    };
    /** v7.3: 向量嵌入模型名称（用于写作指纹库检索） */
    embeddingModel: string;
    /** v7.3: 向量嵌入 API 端点（Ollama 默认 http://localhost:11434） */
    embeddingEndpoint: string;
    /** v7.4: 是否启用向量增强拆解 */
    vectorEnhancedDeconstruction: boolean;
    /** v7.4: 向量拆解置信度阈值（0.1-0.9） */
    vectorDeconstructionThreshold: number;
    /** v7.6: 向量模型提供商类型 */
    vectorProviderType: 'ollama' | 'openai' | 'doubao' | 'qwen';
    /** v4.15: embedding 不可用时的回退策略。默认 local-only，禁止静默把本地文本发到云端。 */
    embeddingFallbackPolicy?: 'never' | 'local-only' | 'allow-cloud';
    /** v7.6: Ollama 向量模型 baseUrl */
    vectorOllamaBaseUrl: string;
    /** v7.6: Ollama 向量模型名称 */
    vectorOllamaModel: string;
    /** v7.6: OpenAI 兼容向量模型 baseUrl */
    vectorOpenaiBaseUrl: string;
    /** v7.6: OpenAI 兼容向量模型名称 */
    vectorOpenaiModel: string;
    /** v7.6: OpenAI 兼容向量模型 API Key（加密存储） */
    vectorOpenaiApiKey: string;
    /** v7.7: 豆包/火山引擎向量模型 baseUrl */
    vectorDoubaoBaseUrl?: string;
    /** v7.7: 豆包/火山引擎向量模型名称 */
    vectorDoubaoModel?: string;
    /** v7.7: 豆包/火山引擎向量模型 API Key（加密存储） */
    vectorDoubaoApiKey?: string;
    /** v7.7: 通义千问向量模型 baseUrl */
    vectorQwenBaseUrl?: string;
    /** v7.7: 通义千问向量模型名称 */
    vectorQwenModel?: string;
    /** v7.7: 通义千问向量模型 API Key（加密存储） */
    vectorQwenApiKey?: string;
    /** v7.7: 向量模型模式：auto(自动降级) | primary(仅主提供商) | hybrid(混合模式) */
    vectorMode?: 'auto' | 'primary' | 'hybrid';
    /** v7.8: 是否启用自动更新检查 */
    autoCheckUpdates?: boolean;
    /** v7.8: 更新检查源：github / custom */
    updateSource?: 'github' | 'custom';
    /** v7.8: GitHub 仓库地址（owner/repo） */
    updateGithubRepo?: string;
    /** 私有 GitHub 仓库更新检查 Token（可留空） */
    updateGithubToken?: string;
    /**
     * EdgeOne Makers API Key（2026-11-25）。
     *
     * 用于朱雀 AIGC 检测（设置 → 拆解引擎 → 朱雀人味检测）。
     * 与 `apiKey` 同级加密存储（`aes256v2:`），**不硬编码**，可随时在设置里改。
     * 未开启朱雀检测时不需要填。
     */
    makersModelsKey?: string;
    /**
     * 正文生成后是否走「待确认」（2026-11-27，云笔四态的本仓实现）。
     *
     * - 'off'（默认）：生成后直接写正文（旧行为）
     * - 'overwrite'：仅当要覆盖已有正文时才确认（新建章节不打扰）
     * - 'always'：每次都确认
     */
    bodyConfirmMode?: 'off' | 'overwrite' | 'always';
    /**
     * 步骤执行门禁（2026-11-27，T8 最小可行子集）。
     *
     * 本仓步骤链是自动连跑的：点「开始」就一路跑到底，正文生成会直接覆盖正文。
     * - 'off'：从不确认
     * - 'costly'（默认）：只确认高成本步骤（正文生成/质量控制/分析报告）
     * - 'all'：所有手动步骤都确认
     */
    stepGateMode?: 'off' | 'costly' | 'all';
    /** v7.8: 自定义更新检查 URL */
    updateCustomUrl?: string;
    /** v7.8: 更新检查间隔（小时） */
    updateCheckIntervalHours?: number;
    /** v7.9: 提示词管理配置（自定义模板、A/B测试等） */
    promptManagerConfig?: PromptManagerConfig;
    /** v8.0: 拆解引擎配置（增强级别、维度、向量、LLM、性能） */
    deconstructionEngine?: DeconstructionEngineSettings;
    /** v4.18: 同人考据来源检索（默认手动官方来源；可选第三方搜索 API） */
    canonResearch?: CanonResearchSettings;

    /** v8.1: 角色识别 - 启用的识别层 */
    characterRecognitionLayers?: ('rule' | 'vector' | 'llm')[];

    /** v8.1: 角色识别 - 规则层配置 */
    ruleLayer?: {
        minMentionCount: number;
        enableFreqFilter: boolean;
        enableContextCheck: boolean;
        enableVerbFilter: boolean;
    };

    /** v8.1: 角色识别 - 向量层配置 */
    vectorLayer?: {
        enabled: boolean;
        semanticFilterThreshold: number;
        mergeSimilarityThreshold: number;
    };

    /** v8.1: 角色识别 - LLM 层配置 */
    llmLayer?: {
        enabled: boolean;
        verifyBatchSize: number;
        titleBatchSize: number;
        minConfidence: number;
    };

    /** v8.1: 建议采纳相关配置 */
    suggestions?: {
        autoAdoptHighConfidence: boolean;
        autoAdoptThreshold: number;
        showEvidenceByDefault: boolean;
        batchAdoptThreshold: number;
    };

    /** v8.2: 协同写作界面布局配置 */
    coWriteLayout?: 'split' | 'stacked';
    /** v8.2: 协同写作编辑器宽度比例（0.4-0.85，默认 0.65） */
    coWriteEditorWidthRatio?: number;
    /** v8.2: 协同写作建议面板是否可见 */
    coWriteSuggestionPanelVisible?: boolean;
    /** 协同编辑区字号（px，E-06） */
    coWriteFontSize?: number;
    /** 协同编辑区行距倍数（E-06） */
    coWriteLineHeight?: number;
    /** Markdown 语法着色（E-11） */
    coWriteSyntaxHighlight?: boolean;
    /** 专注模式（E-07） */
    coWriteFocusMode?: boolean;
    /** 全书规划上次填写的参数（P-16：下次打开直接回填） */
    planBookLastParams?: { totalChars?: string; volCount?: string; chapWords?: string };
    /** v8.2: 是否显示协同写作高级功能 */
    coWriteShowAdvanced?: boolean;
}

export type { DeconstructionEngineSettings } from './engine/deconstruction-scheduler';
export { DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS, ALL_BREAKDOWN_DIMENSIONS, DIMENSION_LABELS } from './engine/deconstruction-scheduler';

export const DEFAULT_SETTINGS: NovelWriterSettings = getDefaultSettings();

/** v4.34.0: 修剪结果标签 → 中文文案（手动清理的 Notice 汇总用） */
const PRUNE_RESULT_LABELS: Record<string, string> = {
    analysisSessions: '分析会话',
    agentSessions: 'Agent 会话',
};

// 主题 CSS 变量已迁移至 core/theme-manager.ts

export type { WorkbenchChapterContext, ActiveChapterTarget } from './shared/chapter-target';

/** 插件主类：组合根。持有 settings / engineRegistry，负责生命周期与注册。 */
export default class NovelWriterPlugin extends Plugin {
    settings!: NovelWriterSettings;
    private _degradationSinkUnregister: (() => void) | null = null;
    private contextManager!: ContextManager;
    private _foreshadowManager!: ForeshadowManager;
    public _foreshadowConfigManager!: ForeshadowConfigManager;
    private _reviewAgent!: ReviewAgent;
    registry!: InternalRegistry;
    /** 引擎注册表 — 集中管理所有引擎实例 */
    public engineRegistry!: EngineRegistry;
    // ─── core 服务实例 ───
    private _cryptoService!: CryptoService;
    private _themeManager!: ThemeManager;
    private _providerManager!: ProviderManager;
    private _commandRegistry!: CommandRegistry;
    /** 命令 UI 执行端口（core 只按 id 委托，不直接依赖 ui） */
    public commandUiPort?: CommandUiPort;
    private _settingsService!: SettingsService;
    /** 设置页实例（供命令/工作台直达某分区） */
    private settingsTab: NovelWriterSettingTab | null = null;
    /** 热重载恢复状态 */
    public _pendingReloadState: { project: string; chapterFileName: string; volume?: string; chapDir?: string } | null = null;
    /** L2-1：卸载期有界等待视图保存（协同正文/Agent 会话） */
    public _unloadBarrier = new UnloadBarrier();
    /** 卸载后阻止启动期 setTimeout/onLayoutReady 回调继续执行 */
    private _isUnloaded = false;
    /** 实体生成弹窗的预选项目（跨 modal 临时传递） */
    public _pendingEntityProject: string | null = null;
    /** 实体生成弹窗的上下文标记（跨 modal 临时传递） */
    public _pendingEntityContext: { project: string; isEarlyStage: boolean } | null = null;
    /** 实体生成弹窗刚关闭标记（向导渲染时检测并刷新步骤状态） */
    public _entityModalJustClosed: boolean = false;
    /** 实体生成弹窗关闭回调列表（向导渲染器注册，Modal onClose 时调用） */
    public _entityModalCloseCallbacks: Array<() => void> = [];
    /** 工作台上下文标记：true=当前工作台视图打开中，Modal 不应在 Obsidian 主窗口打开文件 */
    public _isWorkbenchContext: boolean = false;
    /** 工作台当前章节：由 FullWriterView 每次渲染时写入，关闭时清空 */
    public _workbenchContext: WorkbenchChapterContext | null = null;
    /** 浮窗管理器（运行时注入，可能未初始化） */
    public workspaceManager?: FloatWorkspaceManager;

    public knowledgeBaseManager?: KnowledgeBaseManager;
    public knowledgeVectorStore?: KnowledgeVectorStore;
    public knowledgeTagManager?: KnowledgeTagManager;
    public deconstructionScheduler?: DeconstructionScheduler;
    public batchImportManager?: import('./engine/batch-import-manager').BatchImportManager;
    public writingProfileManager?: WritingProfileManager;
    public knowledgeInjector?: KnowledgeInjector;
    public characterConsistencyChecker?: CharacterConsistencyChecker;
    public worldviewCacheService?: WorldviewCacheService;
    /** 当前选中的参考书籍ID列表（用于生成时注入） */
    public referenceBookIds: string[] = [];

    /** 写作统计台账（每日/周/月产出的唯一数据源） */
    private _writingStats: WritingStatsService | null = null;
    /** 桌面宠物浮窗（body 级，非 workspace leaf） */
    private _writingPet: WritingPet | null = null;
    /** 本机桌宠图片的运行时 data URL（图片本体存插件目录，settings 只留元数据） */
    private _petImageDataUrl: string | null = null;
    /** 状态栏「今日字数」元素 */
    private _wordCountStatusEl: HTMLElement | null = null;

    /**
     * 供 UI 层读取统计服务（弹窗/宠物/设置页）
     *
      * @returns WritingStatsService 或 null
     */
    public get writingStats(): WritingStatsService | null {
        return this._writingStats;
    }

    /** 提示词管理器 */
    public promptManager?: PromptManager;

    /** P0修复#2：当前章节涉及的实体集（由 FullWriterView 同步，context-panel 读取以过滤显示） */
    public _involvedChars: Set<string> = new Set<string>();
    public _involvedLocs: Set<string> = new Set<string>();
    public _involvedFactions: Set<string> = new Set<string>();
    public _involvedItems: Set<string> = new Set<string>();

    /**
     * 安全打开文件：工作台上下文中仅显示 Notice，避免跳转到 Obsidian 主窗口
     * 用于替换 Modal 中所有 workspace.getLeaf(false).openFile(file) 调用
     * @param file - 文件
     */
    async safeOpenFile(file: TFile): Promise<void> {
        if (this._isWorkbenchContext) {
            new Notice(`📄 文件已保存：${file.name}`);
        } else {
            const leaf = this.app.workspace.getLeaf(false);
            await leaf.openFile(file);
        }
    }

    /** 公开访问器 — 供 Modal 层依赖注入使用 */
    public get ctxManager(): ContextManager { return this.contextManager; }

    /**
     * 是否具备发起 AI 调用的凭据：云端密钥，或本地免密钥推理端点（Ollama 等）。
     * UI 的「生成前守卫」必须用它，不能直接看 `settings.apiKey`——本地模型用户本来就无需密钥。
     * @returns 是否成功
     */
    /**
     * 启动阶段耗时快照（毫秒）。
     *
     * 阶段：beforeInitialize / engineReady / engineFieldsReady / writingStatsReady /
     * recoverBooksReady / commandsRegistered。用于诊断慢设备「命令面板空白」。
     *
     * @returns 各阶段累计耗时
     * @example
     * ```ts
     * plugin.getStartupTimings().commandsRegistered; // 例如 1200
     * ```
     */
    getStartupTimings(): Record<string, number> {
        return { ...this._startupTimings };
    }

    get hasAiCredentials(): boolean {
        return hasUsableAiCredentials(this.settings);
    }

    /**
     * 把同人考据来源写入 RAG 向量库（P2）。
     *
     * `services/canon-research-service.ts` 不允许直接依赖 `engine/`（架构门禁），
     * 因此由入口层注入实现：考据服务只声明回调，这里落到
     * `engine/canon-vector-indexer`。向量库未就绪时返回原因而不抛错。
     *
     * @param project - 项目路径
     * @param workName - 原作名
     * @param sources - 考据来源
     * @returns 索引结果
     */
    async indexCanonSources(
        project: string,
        workName: string,
        sources: Parameters<typeof indexCanonSourcesImpl>[3],
    ): ReturnType<typeof indexCanonSourcesImpl> {
        return indexCanonSourcesImpl(this.knowledgeVectorStore ?? null, project, workName, sources);
    }

    /**
     * 调用用户配置的 MCP 服务里的工具（考据/调研的联网检索通道）。
     *
     * 每次调用短连接：连接目标服务 → 调工具 → 立即关闭，不常驻进程
     * （设置页检索是偶发操作，常驻反而占资源、且会与 Agent 工作台的连接冲突）。
     *
     * @param serverId - MCP 服务 id
     * @param toolName - 工具名
     * @param args - 工具参数
     * @returns 工具返回文本
     */
    async mcpCallTool(serverId: string, toolName: string, args: Record<string, unknown>): Promise<string> {
        const servers = (this.settings.mcpServers || []).filter(server => server.id === serverId);
        if (servers.length === 0) throw new Error(`未找到 MCP 服务「${serverId}」，请先在设置 → MCP 服务里配置`);
        const { connectMcpServers, closeMcpClients } = await import('./engine/agent/harness/mcp-manager');
        const connected = await connectMcpServers(servers);
        try {
            if (connected.failures.length > 0) {
                throw new Error(`MCP 服务连接失败：${connected.failures.map(item => item.reason).join('；')}`);
            }
            const target = connected.tools.find(tool => tool.name === `mcp__${serverId}__${toolName}`)
                ?? connected.tools.find(tool => tool.name.endsWith(`__${toolName}`));
            if (!target) {
                throw new Error(`MCP 服务里没有工具「${toolName}」，可用：${connected.tools.map(tool => tool.name.split('__').pop()).join('、')}`);
            }
            const result = await target.execute(args, { memory: { slots: {} } });
            if (!result.ok) throw new Error(result.content || 'MCP 工具调用失败');
            return result.content;
        } finally {
            closeMcpClients(connected.clients);
        }
    }

    /**
     * 从当前活动文件检测所属项目名（非项目目录返回 null）
     *
      * @returns 文本结果 或 null
     */
    getActiveProject(): string | null {
        const activeFile = this.app.workspace.getActiveFile();
        if (activeFile) {
            // 项目候选与 Agent 工作台/导出/项目卡同源：只用 shared/project-catalog。
            // 旧实现把模式库下所有子目录都当候选，`_versions`、删除残留的
            // `03-大纲与章节` 空骨架都会被识别成活动项目。
            const candidates = listProjectIds(this.app);
            const project = projectFromFilePath(activeFile.path, candidates);
            if (project) return project;
        }
        // 工作台/项目页激活时没有 activeFile：回退到界面当前选中的项目，
        // 否则快捷工具里的实体管理、批量生成等会拿不到项目。
        const fallback = this._workbenchContext?.project;
        if (fallback && listProjectIds(this.app).includes(fallback)) return fallback;
        return null;
    }

    /**
     * 工作台每次渲染时写入当前章节上下文；关闭工作台时传入 null 清空
     *
     * @param ctx - 上下文
     */
    setWorkbenchContext(ctx: WorkbenchChapterContext | null): void {
        this._workbenchContext = ctx;
    }

    getWorkbenchContext(): WorkbenchChapterContext | null {
        return this._workbenchContext;
    }

    /**
     * 解析命令层可用的章节目标。
     * 优先级：工作台上下文 > activeFile 标准正文 > activeFile 步骤结果目录 > null。
     * 所有从快捷工具/命令面板触发的章节级操作都应走这里，禁止各自读 getActiveFile。
      * @returns ActiveChapterTarget 或 null
     */
    getActiveChapterTarget(): ActiveChapterTarget | null {
        return resolveActiveChapterTarget({
            workbench: this._workbenchContext,
            activeFilePath: this.app.workspace.getActiveFile()?.path ?? null,
            // 已有标题化正文（第3章_风起_正文.md）时必须命中真实文件；
            // 只有新建章节才回退 `第N章_正文.md`。
            resolveBodyPath: (project, volume, chapterNum) =>
                resolveBodyFilePath(this.app, project, volumeNumber(volume), chapterNum),
        });
    }

    /**
     * 插件加载入口。
     *
     * 顺序：设置迁移/解密 → EngineRegistry 初始化 → 命令注册 → 视图注册 →
     * 设置页 → 后台服务（统计/宠物/模板自举/更新检查）。
     * 任一阶段失败必须留日志并给出可见提示，不允许整段静默跳过。
     */
    async onload() {
        log.info(`[小说工坊] 开始加载插件 v${PLUGIN_VERSION}...`);
        // vault 级键值存储（1.8.7+）：先注册宿主，后面各模块的读写才会走按 vault 隔离的命名空间。
        registerVaultStorageHost(this.app);
        const startupBegin = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const mark = (name: string): void => {
            this._startupTimings[name] = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startupBegin);
        };
        // v4.76.0：插件数据目录单源。必须先于任何 shared/paths 派生路径调用注入——
        // 用户可改 vault.configDir（如 .config/obsidian），BRAT 安装的文件夹名也可能不同，
        // 业务代码不得再硬编码 `.obsidian/plugins/novel-writer-ai`。
        if (this.manifest.dir) {
            // manifest.dir 已是 vault 相对路径（通常含 configDir）；幂等计算避免
            // 旧实现的 `.obsidian/.obsidian/plugins/...` 双前缀。
            setPluginRootDir(resolvePluginRootDir(this.app.vault.configDir, this.manifest.dir));
            // 旧版双拼路径下可能已有 usage-ledger/writing-stats/knowledge-vectors：
            // 首次升级时搬回正确目录，否则统计/用量丢失、向量检索突然为空。
            try {
                const legacyRoot = `${this.app.vault.configDir}/${this.manifest.dir}`
                    .replace(/\\/g, '/')
                    .replace(/\/+$/, '');
                if (legacyRoot !== pluginRootDirPath()) {
                    const migrated = await migrateLegacyPluginData(
                        this.app.vault.adapter,
                        legacyRoot,
                        pluginRootDirPath(),
                    );
                    if (migrated.migrated > 0) {
                        log.info(`[小说工坊] 已迁移旧插件数据目录（${migrated.migrated}${migrated.renamed ? ' 个目录' : ' 个文件'}）`);
                    }
                }
            } catch (e) {
                log.warn('[小说工坊] 旧插件数据目录迁移失败（下次启动重试）:', e);
            }
        }
        this.engineRegistry = new EngineRegistry();
        // 启动期可见性：命令/视图注册在引擎初始化之后，慢设备上有可感知空窗，
        // 先用状态栏占位告知「正在初始化」（性能/生命周期审查 P2）。
        try {
            this._startupStatusEl = this.addStatusBarItem();
            this._startupStatusEl.setText('⏳ 小说工坊初始化…');
        } catch { // silent-ok: 状态栏在部分环境不可用，不影响启动
            this._startupStatusEl = null;
        }
        // 本地真人样文（仅本机 data 目录）：失败静默，提示词自动退化为弱约束模式
        void loadHumanSamples(this.app);
        // core 层不依赖 ui：命令的 Modal / 视图执行由本端口注入
        this.commandUiPort = new CommandUiExecutor({
            app: this.app,
            plugin: this,
            getVersionService: () => this.engineRegistry.get(ENGINE_NAMES.CHAPTER_VERSION_SERVICE),
        });
        // 探测是否带 workers/（社区 3 文件安装没有 → 走内联 Blob Worker）
        try {
            await probePluginWorkers(this.app);
        } catch (e) {
            log.warn('[小说工坊] Worker 探测失败（按内联/降级处理）:', e);
        }
        try {
            // ─── 引擎注册表初始化（Phase 1-8） ───
            mark('beforeInitialize');
            await this.engineRegistry.initialize(this, {
                settingsWriter: this._settingsWriter,
                // engine 层不 import ui/：口令弹窗与模板管理器由组合根注入
                passwordPort: {
                    requestPassword: () => PasswordModal.ask(this.app),
                    requestNewPassword: () => PasswordModal.setup(this.app),
                },
                createTemplateManager: () => new TemplateManager(this.app),
            });
            mark('engineReady');
            this._assignEngineFields();
            // 桌宠本机图片：图片本体在插件目录，settings 只存元数据；启动时回读到内存，
            // 这样即使 settings 被重置/迁移丢字段，也能认出用户之前选的图片。
            // 非关键路径（桌宠是装饰性功能）：不 await 图片读盘/迁移，避免拖慢命令与视图注册；
            // 失败只影响桌宠形象，不影响任何写作功能。
            void this.hydratePetImage().catch(e => log.warn('[小说工坊] 桌宠图片回读失败（不影响启动）:', e));
            // 预设供应商收敛迁移（旧火山/CatCat → 自定义供应商）；引擎初始化时设置可能还没加载，
            // 这里设置就绪后再补一次，避免老用户升级后预设"消失"。
            this._providerManager?.migrateLegacyPresets();
            // 供应商数据清理（幂等）：合并重复的覆盖 key、清掉 enabledProviderIds 里的幽灵 id。
            // 纯设置整理，放后台执行即可；失败只影响设置整洁度。
            void this.maintainProviderSettings().catch(e => log.warn('[小说工坊] 供应商设置清理失败（不影响启动）:', e));
            // 参考书籍：设置里的 referenceBookIds → 实例字段镜像。
            // 启动路径只走 SettingsService.loadSettings()，不会调用 plugin.loadSettings()，
            // 不在这里补一次，重启后协同写作的参考书籍与主参考会全部为空。
            this.referenceBookIds = [...(this.settings.referenceBookIds ?? [])];
            // 写作统计 + 桌面宠物 + 状态栏今日字数
            mark('engineFieldsReady');
            await this._initWritingStats();
            mark('writingStatsReady');

            // R2: 应用用户扩充的 AI 味词表（默认空数组 → 与内置词表行为一致）
            AntiAIDetector.setExtraHighFreqWords(this.settings.antiAiExtraWords ?? []);

            // R1: 应用业务阈值覆盖（未设置/非法值 → 回落内置常量，行为不变）
            setBusinessThresholdOverrides({
                wordMinRatio: this.settings.wordMinRatio,
                promptSplitRatio: this.settings.promptSplitRatio,
            });
            // v4.25：信息债阈值此前零消费方；接上运行时覆盖（非法值回落内置 15）
            setInfoDebtMax(this.settings.infoDebtThreshold);

            // 恢复中断的拆解状态改到后台维护里执行（见 _runStartupMaintenance）：
            // 它要遍历全部书再逐本 saveBookInfo，属于纯磁盘 I/O，不该挡在命令/视图注册之前。

            // F1（维度⑤二轮）：模板自举（56 次 exists）与规则副本清理不再挡在
            // 命令/Ribbon/视图注册之前；统一延后到布局就绪 + 1.5s 后台执行。
            mark('recoverBooksReady');
            this._scheduleStartupMaintenance();

            // 初始化提示词管理器
            this.promptManager = new PromptManager({
                getConfig: () => this.settings.promptManagerConfig || {},
                setConfig: async (config) => {
                    this.settings.promptManagerConfig = {
                        ...DEFAULT_PROMPT_MANAGER_CONFIG,
                        ...this.settings.promptManagerConfig,
                        ...config,
                    };
                    await this.saveSettings();
                },
            });

            // 语言必须在注册命令之前落定：命令面板的命令名是 Obsidian 注册时写死的字符串，
            // 晚一步切换只会让设置页变英文、命令面板仍是中文（i18n 第二期第一片踩过）。
            applyLocaleSetting(this.settings.language);

            // 注册 Obsidian 命令（CommandRegistry 已在 initialize 中创建并 registerInternalCommands）
            const commandRegistry = this.engineRegistry.get(ENGINE_NAMES.COMMAND_REGISTRY);
            commandRegistry.registerObsidianCommands((cmd) => this.addCommand(cmd));

            mark('commandsRegistered');
            log.info('[小说工坊] 注册命令...');
            const registeredCmds = listObsidianCommands(this.app).map(command => command.id).filter((id: string) => id.startsWith('novel-writer'));
            log.info('[小说工坊] 命令注册完成，已注册:', registeredCmds.length, '个命令');
            log.info('[小说工坊] 命令列表:', registeredCmds);
            this._startupStatusEl?.remove();
            this._startupStatusEl = null;

            this.initProjectIndex();
            void this.recoverFileTransactions();

            // vault rename 事件监听（从 registerCommands 迁移）
            this.registerEvent(
                this.app.vault.on('rename', (file, oldPath) => {
                    this.engineRegistry?.invalidateRepositoryCachesByPath(file.path);
                    this.engineRegistry?.invalidateRepositoryCachesByPath(oldPath);
                    if (file instanceof TFolder) {
                        new Notice(`📁 项目已重命名: ${oldPath} → ${file.path}`, 4000);
                        // D3-11：项目级目录改名时迁移字数台账键。
                        // 旧条件只认两级路径，根目录 legacy 项目（如 `书名`）改名会漏迁移，
                        // 新路径首次扫描把整本书算成当日新增；这里按项目身份标记判断。
                        if (isProjectDirectory(this.app, file.path)) {
                            void this._writingStats?.migrateProjectPath(oldPath, file.path);
                        } else {
                            // AR16：卷目录等非项目目录改名只迁移台账快照前缀，避免整卷重计
                            void this._writingStats?.migrateFilePathPrefix(oldPath, file.path);
                        }
                    } else if (file instanceof TFile) {
                        // AR16：正文文件改名/移动（含启动期旧格式迁移）迁移快照，避免整章重计
                        void this._writingStats?.handleFileRename(oldPath, file);
                    }
                })
            );

            // 2026-10-28: 移除 Obsidian 全局状态栏浮窗（右下角「提供商 | Flash | Pro」）。
            // 快速切换入口改为装配在四个主界面的两级选择器（ui/model-quick-switcher.ts），
            // 模型/供应商变化时由 updateStatusBarText() 统一刷新各处切换器。

            this._degradationSinkUnregister = getDegradationNotifier().registerSink((event) => {
                if (event.severity === 'info') return;
                const dim = event.dimension ? `[${event.dimension}] ` : '';
                const icon = event.severity === 'critical' ? '❌' : '⚠️';
                new Notice(
                    `${icon} ${dim}能力降级: ${event.from} → ${event.to}（${event.reason}）`,
                    event.severity === 'critical' ? 10000 : 6000
                );
            });

            log.info('[小说工坊] 添加设置面板...');
            this.settingsTab = new NovelWriterSettingTab(this.app, this);
            this.addSettingTab(this.settingsTab);
            // 设置直达命令（2026-11-16）：命令面板可直接打开任一分区，不必先开设置再翻 tab
            this.registerSettingsNavigationCommands();

            // 2026-10-28: 恢复自定义字体（FontFace API，vault 元文件/字体/）
            void registerAllCustomFonts(this).catch(err => log.warn('[小说工坊] 自定义字体恢复失败:', err));

            log.info('[小说工坊] 添加侧边栏图标...');
            // 主入口收敛为「创作主页」；项目/流程/协同/知识库/指纹库保留命令深链
            this.addRibbonIcon('home', '小说工坊 · 创作主页', () => {
                void this.openHomeView();
            });

            // 长任务统一入口
            this.addRibbonIcon('list-checks', '小说工坊 · 任务中心', () => {
                this.openJobCenter();
            });

            // 第五个 Ribbon 图标，Agent 创作工作台（交互革命主入口）
            this.addRibbonIcon('bot', '小说工坊 · Agent 创作工作台', () => {
                void this.openAgentWorkbench();
            });

            // 右侧「项目速览」面板：属性 / 标签 / 快捷动作（可折叠侧栏）
            this.addRibbonIcon('sidebar-right', '小说工坊 · 项目速览面板', () => {
                void this.openProjectSidePanel();
            });

            log.info('[小说工坊] 注册视图...');
        this.registerView(MEMORY_GRAPH_VIEW_TYPE, leaf => new MemoryGraphView(leaf, this));
        this.registerView(PLANNING_CANVAS_VIEW_TYPE, leaf => new PlanningCanvasView(leaf, this));

        // 2026-12-03：编辑器内联补全（@设定卡 / #伏笔 / //AI 续写）。
        // 用 Obsidian 原生 EditorSuggest，与 [[链接 同一套交互，不打断写作流。
        try {
            this.registerEditorSuggest(new NovelInlineSuggest(this.app, createInlineSuggestHost(this.app, this)));
        } catch (error) {
            log.warn('[小说工坊] 内联补全注册失败（不影响其它功能）:', error);
        }

            this.registerView(
                VIEW_TYPE_HOME,
                (leaf) => new HomeView(leaf, this)
            );
            this.registerView(
                FULL_WRITER_VIEW_TYPE,
                (leaf) => new FullWriterView(leaf, this)
            );

            // v4.0: 注册句级协同写作视图
            this.registerView(
                VIEW_TYPE_CO_WRITE,
                (leaf) => new CoWritingView(leaf, this)
            );

            // 注册知识库管理视图
            this.registerView(
                VIEW_TYPE_KNOWLEDGE_BASE,
                (leaf) => new KnowledgeBaseView(leaf, this)
            );

            // 注册读者预览视图（只读正文 + 互动点）
            this.registerView(
                VIEW_TYPE_READER_PREVIEW,
                (leaf) => new ReaderPreviewView(leaf, this)
            );

            // 2026-10-28: 注册 Agent 创作工作台（交互革命主载体，取代旧对话引导弹窗）
            this.registerView(
                VIEW_TYPE_AGENT_WORKBENCH,
                (leaf) => new AgentWorkbenchView(leaf, this)
            );

            // 注册写作指纹库视图
            this.registerView(
                VIEW_TYPE_WRITING_FINGERPRINT,
                (leaf) => new WritingFingerprintView(leaf, this)
            );

            // 右侧「项目速览」面板（属性 + 标签 + 快捷动作；接入原生属性/标签能力）
            this.registerView(
                VIEW_TYPE_PROJECT_SIDE_PANEL,
                (leaf) => new ProjectSidePanelView(leaf, this)
            );

            // v5.5: 实例化浮窗管理器并注册监控面板A/B视图
            // （此前 workspaceManager 仅声明字段、从未实例化 -> MONITOR_A/B 永不注册，
            //  导致分离监控面板「丢失」、分析结果回退塞进协同视图内嵌容器造成拥挤）
            this.workspaceManager = new FloatWorkspaceManager(this);
            this.workspaceManager.registerAll();

            log.info('[小说工坊] 注册事件...');
            this.registerEvent(
                this.app.vault.on('modify', (file) => {
                    if (file.path.includes('/02-时间线与伏笔/')) {
                        // G6-8：旧实现每个 modify 都全库 detectProjects + 逐项目 2 次 getFiles +
                        // 串行读全部人物卡（自动保存 2s 一次 → 每秒级全库重扫）。
                        // 改为：只刷被改项目，并做 800ms 防抖。
                        const project = projectIdFromPath(file.path);
                        if (project) {
                            this._debounceManager.debounceFixed(`info-debt:${project}`, () => {
                                void this._foreshadowManager.generateInfoDebtBoard(project).catch((e: unknown) => {
                                    log.warn('[小说工坊] 信息债看板刷新失败:', e);
                                });
                            }, 800);
                        }
                    }
                    if (file instanceof TFile && /\/03-大纲与章节\/正文\/[^/]+\/第\d+章[^/]*_正文\.md$/.test(file.path)) {
                        this.handleBodyFileModify(file);
                    }
                    this.contextManager.invalidateCacheByPath(file.path);
                    this.engineRegistry?.invalidateRepositoryCachesByPath(file.path);
                })
            );

            // P0-14/16 + O-3: 热重载恢复
            // — Obsidian 启动加载插件：没有交接状态 → 不主动打开工作台
            // — 用户点 🔄 热重载按钮：旧实例在 disable 前把工作台位置写进
            //   sessionStorage（10 分钟 TTL、读取即删），新实例 onload 在这里取回
            // — 用户点 ribbon 图标：没有交接状态 → 打开工作台至「项目与章节」
            //
            // 彻底清理旧实现遗留的 localStorage 键（跨会话污染），
            // 一次性交接只走 sessionStorage。
            for (const key of LEGACY_STORAGE_KEYS) window.localStorage.removeItem(key);
            const restoredReloadState = consumePendingReloadState();
            if (restoredReloadState) {
                this._pendingReloadState = restoredReloadState;
            }
            if (this._pendingReloadState?.project) {
                const reopenTimer = window.setTimeout(() => {
                    if (this._isUnloaded) return;
                    void this.openFullWriterView();
                }, 300);
                this.register(() => window.clearTimeout(reopenTimer));
            }

            this.injectThemeVariables();
            this.injectLayoutVariables();  // v3.4.8: 布局变量全插件可用，不再依赖 full-writer-view 打开

            // M3-2：popout 第二窗口有独立的 documentElement 与 FontFaceSet，
            // 主窗口注入的 --nw-* 变量与自定义字体不会跨窗口生效。
            // 窗口打开时登记并按当前设置补齐，关闭时注销。
            this.registerEvent(this.app.workspace.on('window-open', (_workspaceWindow, win) => {
                registerDocumentScope(win.document);
                this.injectThemeVariables();
                this.injectLayoutVariables();
                addRegisteredFontsTo(win.document);
            }));
            this.registerEvent(this.app.workspace.on('window-close', (_workspaceWindow, win) => {
                unregisterDocumentScope(win.document);
            }));

            // v7.8: 版本管理 - 静默检查更新 + 欢迎引导 + 数据迁移验证
            this.handleVersionManagement();

            // 审计 P2：会话落点统一保留策略 —— 启动后台修剪一次（按数量上限）
            this._scheduleSessionRetentionPrune();
        this._scheduleDeferredTabTitlesFix();
        this._scheduleWorkbenchRestore();

            log.info('[小说工坊] 插件加载完成！');
        } catch (error) {
            // 结构断言（纯类型擦除，零运行时）：不用 instanceof Error —— DOMException 等抛出物不是 Error 子类
            log.error('[小说工坊] 插件加载失败:', (error as { message?: string }).message);
            log.error('[小说工坊] 错误堆栈:', (error as { stack?: string }).stack);
            this._startupStatusEl?.setText('⚠️ 小说工坊初始化失败');
            new Notice(`❌ 小说工坊插件加载失败: ${(error as { message?: string }).message}`);
        }
    }

    /**
     * 启动后修剪一次会话文件（审计 P2：会话落点统一保留策略，按数量上限）
     *
     * 覆盖两套会话落点（协同 settings 历史已在 v4.27.0 截断到 10 条，不在其中）：
     * - 分析会话：插件目录 `.sessions/*.json`（AnalysisSessionManager.listSessionFiles，排除索引）；
     * - Agent 会话：库根 `.sessions/agent/*.jsonl`（listAgentSessionFiles）。
     * 各保留最近 SESSION_RETENTION_DEFAULTS 个；Agent 会话把当前活跃项目的存档
     * 加入 keep 豁免，防止误删正在使用的会话。
     * v4.34.0：受设置开关 sessionRetentionEnabled 控制——关闭时自动路径完全不调用
     * prune（手动入口 runSessionPrune 不受此限制）。延迟到布局就绪 + setTimeout
     * 之后执行，不阻塞启动；不在 onunload 调用（卸载窗口宝贵）。
     * 任何异常 log.warn 吞掉，绝不影响主流程。
     */
    /** 启动维护（模板自举/规则副本清理）只调度一次 */
    private _startupMaintenanceScheduled = false;
    /** 启动阶段耗时（毫秒）：用于诊断「命令面板空白」与启动优化成效 */
    private _startupTimings: Record<string, number> = {};
    /** 启动期状态栏占位（引擎初始化完成即移除；慢设备上避免「插件没加载」的错觉） */
    private _startupStatusEl: HTMLElement | null = null;

    /**
     * 延后执行启动维护：UI 注册完成后再补模板与规则副本，避免拖慢入口可用。
     */
    private _scheduleStartupMaintenance(): void {
        if (this._startupMaintenanceScheduled) return;
        this._startupMaintenanceScheduled = true;
        this.app.workspace.onLayoutReady(() => {
            if (this._isUnloaded) return;
            const timer = window.setTimeout(() => {
                if (this._isUnloaded) return;
                void this._runStartupMaintenance();
            }, 1500);
            this.register(() => window.clearTimeout(timer));
        });
    }

    /** 启动维护实际执行（不阻塞 UI 注册） */
    private async _runStartupMaintenance(): Promise<void> {
        // 恢复中断的拆解状态（插件重载时磁盘上仍为 processing 的书籍需重置为 interrupted）。
        // 放在后台维护里：纯磁盘 I/O，不参与命令/视图注册的启动关键路径。
        if (this.knowledgeBaseManager) {
            try {
                const recoveredCount = await this.knowledgeBaseManager.recoverInterruptedBooks();
                if (this._isUnloaded) return;
                if (recoveredCount > 0) {
                    new Notice(`⚠️ ${recoveredCount} 本书拆解被中断，请在知识库中查看`, 5000);
                    log.warn(`[小说工坊] 恢复了 ${recoveredCount} 本中断的拆解书籍`);
                }
            } catch (e) {
                log.warn('[小说工坊] 恢复中断拆解状态失败（不影响启动）:', e);
            }
        }
        if (this._isUnloaded) return;
        // P0 分发自举：全新安装（仅 3 个发布文件）时初始化「元文件」模板树。
        // 社区审核视角：未获确认就往库根写 56 个文件不妥 → 设置里可关闭启动自举，
        // 关闭后只在「新建项目」时按需落盘（project-create-service 会调用）。
        if (this.settings.templateScaffoldOnStartup === false) {
            log.info('[小说工坊] 已关闭启动时模板自举（templateScaffoldOnStartup=false），改由新建项目时落盘');
        } else try {
            const scaffold = await ensureTemplateScaffold(this.app);
            if (this._isUnloaded) return;
            if (scaffold.created > 0) {
                new Notice(`📁 已初始化模板目录「元文件」（${scaffold.created} 个文件）`, 5000);
                log.info('[小说工坊] 模板目录已初始化:', scaffold);
            } else if (scaffold.failed > 0) {
                new Notice(`⚠️ 模板目录初始化不完整（${scaffold.failed} 个文件失败），详见控制台`, 8000);
            }
        } catch (e) {
            log.error('[小说工坊] 模板目录初始化失败:', e);
            if (!this._isUnloaded) {
                new Notice('⚠️ 模板目录初始化失败，新建项目时仍会重试，详见控制台', 8000);
            }
        }
        if (this._isUnloaded) return;
        try {
            await this._checkRulesVersion();
        } catch (e) {
            log.warn('[小说工坊] 规则副本清理失败（不影响启动）:', e);
        }
        // 孤儿向量清理：用户用文件管理器删书/早期异常退出时向量会永久堆积（实测 7 个约 5.6MB）
        if (this.knowledgeBaseManager) {
            try {
                const swept = await this.knowledgeBaseManager.sweepOrphanVectorArtifacts();
                if (swept.removedFiles > 0 || swept.removedBooks > 0) {
                    log.info(`[小说工坊] 已清理孤儿向量：${swept.removedFiles} 个文件 / ${Math.round(swept.bytes / 1024)}KB，失效索引 ${swept.removedBooks} 条`);
                }
            } catch (e) {
                log.warn('[小说工坊] 孤儿向量清理失败（不影响启动）:', e);
            }
        }
        // 2027-01-02 §3.6：GenreConfigRegistry 自定义配置 loader 接入（此前 setCustomConfigLoader/
        // reloadCustomConfigs 仅单测，生产零调用 → 文件头注释「main.ts 注入」是假的）。
        // 读取知识库 `_config/knowledge-base-config.json` 的 customGenres（知识库题材编辑器保存的），
        // 转成框架 GenreConfig 形态注册到 GenreConfigRegistry；失败只 log，不影响启动。
        try {
            const adapter = this.app.vault.adapter;
            const kbConfigPath = kbConfigFile();
            const registry = GenreConfigRegistry.getInstance();
            registry.setCustomConfigLoader(async () => {
                try {
                    if (!(await adapter.exists(kbConfigPath))) return [];
                    const raw = await adapter.read(kbConfigPath);
                    const parsed = JSON.parse(raw) as { customGenres?: Array<Record<string, unknown>> };
                    const custom = Array.isArray(parsed.customGenres) ? parsed.customGenres : [];
                    const out: Array<import('./engine/genre/types').GenreConfig> = [];
                    for (const g of custom) {
                        const id = typeof g.id === 'string' ? g.id : '';
                        const name = typeof g.name === 'string' ? g.name : '';
                        if (!id || !name) continue;
                        const strArr = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
                        const sig = strArr(g.keywords).length > 0 ? strArr(g.keywords) : strArr(g.personalityTags);
                        const techKw = strArr((g as { techniqueKeywords?: unknown }).techniqueKeywords);
                        out.push({
                            genreId: id,
                            displayName: name,
                            behaviorTraits: [],
                            abilityKeywords: strArr(g.abilityTypes),
                            techniqueKeywords: techKw.length > 0 ? techKw : strArr(g.subGenres),
                            foreshadowTypes: strArr((g as { foreshadowTypes?: unknown }).foreshadowTypes),
                            conflictKeywords: [],
                            showSignalWords: [],
                            styleKeywords: [],
                            detectorSignals: sig,
                        });
                    }
                    return out;
                } catch (e) {
                    log.warn('[小说工坊] 读取自定义题材配置失败（忽略）:', e);
                    return [];
                }
            });
            await registry.reloadCustomConfigs();
        } catch (e) {
            log.warn('[小说工坊] 注入自定义题材配置 loader 失败（忽略）:', e);
        }
        // AR77 缺陷 357：加载题材语料学习层/用户层覆盖（vault `_config/genre-corpus-overrides.json`）。
        // 学习层来自历次拆解的 LLM 策展（`learnGenreCorpusFromWorldbuilding`），用户层可手改；
        // 读失败/文件不存在都按空覆盖处理，不写盘。
        try {
            const adapter = this.app.vault.adapter;
            const overridesPath = kbGenreCorpusOverridesFile();
            const overrides = await loadCorpusOverrides(
                async (p: string) => {
                    if (!(await adapter.exists(p))) return null;
                    return await adapter.read(p);
                },
                overridesPath,
            );
            GenreCorpusRegistry.getInstance().setOverrides(overrides.learned, overrides.user);
            const learnedCount = Object.values(overrides.learned).reduce(
                (n, b) => n + Object.values(b ?? {}).reduce((m, arr) => m + (Array.isArray(arr) ? arr.length : 0), 0),
                0,
            );
            if (learnedCount > 0) {
                log.info(`[小说工坊] 已加载题材语料学习层：${learnedCount} 个词条`);
            }
        } catch (e) {
            log.warn('[小说工坊] 加载题材语料覆盖层失败（不影响启动）:', e);
        }
    }

    /**
     * 启动期补写被 DeferredView 冲掉的页签标题（2026-11-20 真实点击验收修复）
     *
     * Obsidian 1.7.2+ 把后台页签存成 DeferredView，其 getDisplayText() 返回视图类型 id，
     * 保存布局时把这个 id 写进 workspace.json，于是重启后页签显示 novel-writer-knowledge-base
     * 这样的原始 id，必须手点一次才恢复中文。这里在布局就绪后只改页签文字，
     * 不实例化视图（不触发各视图的加载与 AI 调用）。
     */
    /** 启动时恢复上次打开的工作台（设置 panelLayout.autoRestore；视图 onOpen/onClose 维护标记） */
    private _scheduleWorkbenchRestore(): void {
        this.app.workspace.onLayoutReady(() => {
            if (this._isUnloaded) return;
            const layout = this.settings.panelLayout;
            if (!layout || layout.autoRestore === false || layout.lastWorkspaceOpen !== true) return;
            const timer = window.setTimeout(() => {
                if (this._isUnloaded) return;
                void this.openFullWriterView();
            }, 800);
            this.register(() => window.clearTimeout(timer));
        });
    }

    /**
     * 记录工作台开关状态，供下次启动 autoRestore 使用。
     *
     * @param open - 工作台是否打开
     */
    setWorkbenchOpenState(open: boolean): void {
        if (!this.settings.panelLayout) {
            this.settings.panelLayout = { panels: [], autoRestore: true, lastWorkspaceOpen: false };
        }
        if (this.settings.panelLayout.lastWorkspaceOpen === open) return;
        this.settings.panelLayout.lastWorkspaceOpen = open;
        void this.saveSettings().catch((e: unknown) => {
            log.warn('[小说工坊] 保存工作台开关状态失败:', e);
        });
    }

    private _scheduleDeferredTabTitlesFix(): void {
        this.app.workspace.onLayoutReady(() => {
            if (this._isUnloaded) return;
            // 页签 DOM 在布局就绪后才渲染出来，单次调用会因 tabHeaderInnerTitleEl 尚未生成而空跑；
            // 用几次延迟重试覆盖渲染时机，之后靠 layout-change 兜住新开的页签。
            for (const delay of [0, 300, 1000, 2500]) {
                const timer = window.setTimeout(() => {
                    if (this._isUnloaded) return;
                    try {
                        this._fixDeferredTabTitles();
                    } catch (e) {
                        log.warn('[小说工坊] 页签标题补写失败（不影响启动）:', e);
                    }
                }, delay);
                this.register(() => window.clearTimeout(timer));
            }
            this.registerEvent(
                this.app.workspace.on('layout-change', () => {
                    if (this._isUnloaded) return;
                    try {
                        this._fixDeferredTabTitles();
                    } catch { // silent-ok: 布局变化频繁（拖页签即触发），补写失败不影响使用
                    }
                })
            );
        });
    }

    /** 遍历全部叶子，把仍显示视图类型 id 的插件页签改回中文名 */
    private _fixDeferredTabTitles(): void {
        const workspace = this.app.workspace as unknown as {
            iterateAllLeaves?: (cb: (leaf: unknown) => void) => void;
        };
        if (typeof workspace.iterateAllLeaves !== 'function') return;
        workspace.iterateAllLeaves((rawLeaf) => {
            const leaf = rawLeaf as {
                getViewState?: () => { type?: string } | undefined;
                tabHeaderInnerTitleEl?: HTMLElement;
            };
            const viewType = leaf.getViewState?.()?.type;
            if (!viewType) return;
            const title = pluginViewTabTitle(viewType);
            if (!title) return;
            const titleEl = leaf.tabHeaderInnerTitleEl;
            if (!titleEl) return;
            // 只在其显示的正是视图类型 id 时才改写，避免覆盖已正常加载的视图标题
            if ((titleEl.textContent || '').trim() !== viewType) return;
            titleEl.setText(title);
        });
    }

    private _scheduleSessionRetentionPrune(): void {
        this.app.workspace.onLayoutReady(() => {
            if (this._isUnloaded) return;
            const pruneTimer = window.setTimeout(() => {
                if (this._isUnloaded) return;
                // v4.34.0：开关关闭时自动路径直接短路，不发起任何列举/删除
                if (this.settings.sessionRetentionEnabled === false) {
                    log.info('[小说工坊] 启动会话自动清理已关闭，跳过本次修剪');
                    return;
                }
                void this._pruneSessionsOnce();
            }, 0);
            this.register(() => window.clearTimeout(pruneTimer));
        });
    }

    /**
     * 执行一次会话保留修剪（由 _scheduleSessionRetentionPrune 调度；runSessionPrune 复用）
     *
     * v4.34.0：返回各目标修剪结果供手动入口汇总 Notice；两个目标各带 enabled
     * （`sessionRetentionEnabled !== false`），开关关闭时目标在 pruneSessions 内被
     * 跳过（返回 removed: []）。
     *
     * @param force - 强制修剪（手动入口传 true）：忽略开关，自动清理关闭后仍可手动执行
     * @returns 各目标的修剪结果（label + removed）；整体异常时返回空数组
     */
    private async _pruneSessionsOnce(force = false): Promise<PruneResult[]> {
        try {
            const adapter = this.app.vault.adapter;
            // 与 step-runner 同源：统一走 shared/paths 注入的插件根目录（v4.76.0 单源）
            const pluginDir = pluginRootDirPath();
            // 独立列举函数：避免为了一次目录列举再实例化 AnalysisSessionManager（引擎守卫）
            const analysisPort: RetentionTarget = {
                list: () => listAnalysisSessionFiles(this.app.vault, `${pluginDir}/.sessions`, `${pluginDir}/.sessions/_index.json`),
                remove: (p) => adapter.remove(p),
            };
            const activeProject = this.getActiveProject();
            const agentPort: RetentionTarget = {
                list: () => listAgentSessionFiles(this.app),
                remove: (p) => adapter.remove(p),
                // 当前活跃项目的会话豁免：工作台正在使用，删了会丢恢复点
                keep: activeProject ? [agentSessionPathFor(activeProject), legacyAgentSessionPathFor(activeProject)] : [],
            };
            // 手动清理（force）忽略开关；自动路径由设置开关控制（缺省视为开启）
            const enabled = force || this.settings.sessionRetentionEnabled !== false;
            const results = await pruneSessions([
                { label: 'analysisSessions', port: analysisPort, maxCount: SESSION_RETENTION_DEFAULTS.analysisSessions, enabled },
                { label: 'agentSessions', port: agentPort, maxCount: SESSION_RETENTION_DEFAULTS.agentSessions, enabled },
            ]);
            for (const r of results) {
                if (r.removed.length > 0) {
                    log.info(`[小说工坊] 会话保留修剪 [${r.label}]: 已删除 ${r.removed.length} 个旧会话文件`);
                }
            }
            return results;
        } catch (e) {
            log.warn('[小说工坊] 会话保留修剪失败（忽略，不影响使用）:', e);
            return [];
        }
    }

    /**
     * 手动执行一次会话保留清理（「🧹 清理旧会话」命令入口，v4.34.0 用户入口）。
     *
     * 复用 _pruneSessionsOnce 的修剪管线；与启动自动修剪的差异：
     * - manual=true 时忽略 sessionRetentionEnabled 开关（关闭自动清理后仍可手动清理）；
     * - 结束后用 Notice 汇总各落点的删除数；全部为 0 时提示「没有需要清理的旧会话」。
     *
     * @param manual - 是否用户手动触发；true 强制清理（默认 false，保持受开关控制）
     */
    async runSessionPrune(manual = false): Promise<void> {
        const results = await this._pruneSessionsOnce(manual);
        const total = results.reduce((sum, r) => sum + r.removed.length, 0);
        if (total === 0) {
            new Notice('✅ 没有需要清理的旧会话', 4000);
            return;
        }
        const detail = results
            .filter((r) => r.removed.length > 0)
            .map((r) => `${PRUNE_RESULT_LABELS[r.label] ?? r.label} ${r.removed.length} 个`)
            .join('、');
        new Notice(`🧹 会话清理完成：${detail}`, 5000);
    }

    /**
     * 执行一次会话保留修剪并返回结构化结果（Agent 工具用，不弹 Notice）。
     *
     * 与 `runSessionPrune` 共用同一个 `_pruneSessionsOnce`，
     * 区别只在于「结果给调用方」而不是「弹提示」。
     *
     * @param manual - 手动触发（忽略「启动时清理」开关）
     * @returns 各目标的修剪结果
     */
    async pruneSessionsWithResult(manual = true): Promise<Array<{ label: string; removed: string[] }>> {
        const results = await this._pruneSessionsOnce(manual);
        return results.map(result => ({ label: result.label, removed: result.removed }));
    }

    /**
     * 从引擎注册表获取实例并赋值给 Plugin 的私有字段
     * （私有字段无法从 EngineRegistry 直接赋值，需在 Plugin 内部完成）
     */
    private _assignEngineFields(): void {
        this._cacheManager = this.engineRegistry.get(ENGINE_NAMES.CACHE_MANAGER);
        this._cryptoService = this.engineRegistry.get(ENGINE_NAMES.CRYPTO_SERVICE);
        this._providerManager = this.engineRegistry.get(ENGINE_NAMES.PROVIDER_MANAGER);
        this._themeManager = this.engineRegistry.get(ENGINE_NAMES.THEME_MANAGER);
        this._settingsService = this.engineRegistry.get(ENGINE_NAMES.SETTINGS_SERVICE);
        this.contextManager = this.engineRegistry.get(ENGINE_NAMES.CONTEXT_MANAGER);
        this._foreshadowManager = this.engineRegistry.get(ENGINE_NAMES.FORESHADOW_MANAGER);
        this._reviewAgent = this.engineRegistry.get(ENGINE_NAMES.REVIEW_AGENT);
        this._commandRegistry = this.engineRegistry.get(ENGINE_NAMES.COMMAND_REGISTRY);
    }

    /**
     * 启动时执行写作规则 v4 迁移（唯一来源：元文件/00-系统模板/写作规则.md）。
     * - 元文件缺失 → 写入 v4 模板；旧版本 → 直接覆写（不备份）；
     * - 删除各项目内副本；此后不再有「多版本/漂移」概念。
     */
    private async _checkRulesVersion(): Promise<void> {
        try {
            const rulesService = RulesService.getInstance(this.app);
            const migration = await rulesService.migrateToVaultSingleSource();
            if (migration.overwrote) {
                new Notice('📜 写作规则已更新到 v4 引导版（唯一来源：元文件/00-系统模板）', 5000);
            }
            if (migration.removedProjectCopies > 0) {
                new Notice(`🗂 已移除 ${migration.removedProjectCopies} 个项目内写作规则副本（规则只保留一份）`, 5000);
            }
        } catch (e) {
            log.warn('[小说工坊] 写作规则 v4 迁移失败:', e);
        }
    }

    async activateView(): Promise<void> {
        // 重定向到完整写作工作台
        void this.openFullWriterView();
    }

    public async openFullWriterView(): Promise<void> {
        const { workspace } = this.app;
        // 优先复用已有视图，避免每次热重载开新窗口（v3.4.7 P0-7）
        const existing = workspace.getLeavesOfType(FULL_WRITER_VIEW_TYPE);
        let leaf: WorkspaceLeaf;
        if (existing.length > 0) {
            leaf = existing[0];
            // v4.5.1: 清理重复实例（避免多 leaf 共存导致 tabContent undefined 等问题）
            for (let i = 1; i < existing.length; i++) {
                existing[i].detach();
            }
        } else {
            leaf = workspace.getLeaf('tab');  // 当前窗口新建 tab，而非 getLeaf('window') 开新窗口
        }
        await leaf.setViewState({
            type: FULL_WRITER_VIEW_TYPE,
            active: true
        });
        revealLeafCompat(workspace, leaf);
        // 复用已有视图时 Obsidian 不会重新触发 onOpen：主动从磁盘恢复步骤状态，
        // 确保从协同写作返回后正文步骤/质量控制状态是最新的。
        if (existing.length > 0) {
            const view = leaf.view as unknown as { refreshChapterStateFromDisk?: () => Promise<void> };
            if (typeof view?.refreshChapterStateFromDisk === 'function') {
                await view.refreshChapterStateFromDisk();
            }
        }
    }

    /**
     * 「项目与章节」入口（快捷工具「流程规划工作台」/ 左侧 ribbon）：
     * 打开或聚焦工作台，并确保落在项目与章节页。
     *
     * 复用已打开视图时 openFullWriterView 只做静默 refresh，没有章节时直接 return，
     * 用户点击后看不到任何变化。这里补一次显式路由：不在项目页 → 切页；
     * 已在项目页 → 重新扫描项目列表并提示，保证点击必有反馈。
     */
    /**
     * 打开创作主页（统一入口）。
     */
    public async openHomeView(): Promise<void> {
        const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_HOME);
        if (existing.length > 0) {
            revealLeafCompat(this.app.workspace, existing[0]);
            return;
        }
        const leaf = this.app.workspace.getLeaf('tab');
        await leaf.setViewState({ type: VIEW_TYPE_HOME, active: true });
        revealLeafCompat(this.app.workspace, leaf);
    }

    /** 打开任务中心。 */
    public openJobCenter(): void {
        new JobCenterModal(this.app, this).open();
    }

    /** 打开首启向导。 */
    /**
     * 首启环境自检（B/社区下载可用性）：返回清单与修复建议。
     *
     * @returns 自检报告
     */
    public async runSetupReadiness() {
        const indexService = this._projectIndex ??= new ProjectIndexService(this.app);
        const active = this.getActiveProject() || '';
        const service = new SetupReadinessService(this.app, {
            hasApiKey: () => Boolean(String(this.settings.apiKey || '').trim())
                || Object.values(this.settings.providerKeys || {}).some(key => String(key || '').trim().length > 0),
            currentModel: () => String(this.settings.defaultModel || this.settings.flashModel || ''),
            activeProject: () => active,
            indexEntryCount: async (project: string) => {
                const index = await indexService.ensure(project);
                return index.entries.length;
            },
            workerMode: () => getWorkerRuntimeMode(),
            pendingSettlementCount: async (project: string) => {
                const engine = this.engineRegistry.get(ENGINE_NAMES.SETTLEMENT_ENGINE);
                const report = await engine.recoverInterruptedSettlement(project, undefined, true);
                return report.chapters.length;
            },
        });
        return service.check();
    }

    /** 一键补齐「元文件」模板树 */
    public async ensureTemplatesNow() {
        return ensureTemplateScaffold(this.app);
    }

    /** 一键创建示例项目（已存在则不覆盖） */
    /**
     * 恢复上次中断的结算（按落盘日志回滚）。
     *
     * @param project - 项目路径
     * @param chapterName - 章节名（省略恢复全部残留）
     * @param dryRun - 只预览（默认 true）
     * @returns 恢复报告
     */
    public async recoverInterruptedSettlement(project: string, chapterName?: string, dryRun = true) {
        const engine = this.engineRegistry.get(ENGINE_NAMES.SETTLEMENT_ENGINE);
        return engine.recoverInterruptedSettlement(project, chapterName, dryRun);
    }

    public async createExampleProjectNow() {
        return importExampleProject(this.app);
    }

    /** 生成/覆盖「插件使用约定」速查文档 */
    public async writeUsageGuideNow() {
        const path = USAGE_GUIDE_PATH;
        const content = buildUsageGuide(PLUGIN_VERSION);
        const dir = path.split('/').slice(0, -1).join('/');
        if (dir && !this.app.vault.getAbstractFileByPath(dir)) {
            await this.app.vault.createFolder(dir).catch(() => undefined); // silent-ok: 已存在时忽略
        }
        const existing = this.app.vault.getAbstractFileByPath(path);
        if (existing instanceof TFile) await this.app.vault.modify(existing, content);
        else await this.app.vault.create(path, content);
        return { path };
    }

    public openOnboarding(): void {
        new OnboardingModal(this.app, this).open();
    }

    /**
     * 打开项目体检。
     *
     * @param project - 项目 ID；空时取当前项目或第一个项目
     */
    public openProjectHealth(project?: string): void {
        new ProjectHealthModal(this.app, this, project).open();
    }

    /** 打开资产总览。 */
    public openAssetRegistry(project?: string): void {
        new AssetRegistryModal(this.app, this, project).open();
    }

    /** 打开 AI 用量账本。 */
    /** 项目索引服务（索引与全文分离；懒建 + vault 事件失效） */
    private _projectIndex?: ProjectIndexService;

    /**
     * 取项目索引（列表/候选只读摘要，正文按需单读）。
     *
     * @param project - 项目路径
     * @returns 项目索引
     */
    /** 文件事务服务（多文件写入的暂存/提交/回滚） */
    private _fileTx?: FileTxService;

    /**
     * 原子写入多个文件（失败自动回滚，中断由启动恢复处理）。
     *
     * @param project - 项目路径
     * @param writes - 目标文件与内容
     * @returns 已提交的事务日志
     */
    public async runFileTx(project: string, writes: readonly { path: string; content: string }[]) {
        this._fileTx ??= new FileTxService(this.app);
        return this._fileTx.run(project, writes);
    }

    /** 启动恢复：回滚上次中断的文件事务（覆盖长篇小说/短篇小说/剧本三种模式库 + 根目录项目） */
    private async recoverFileTransactions(): Promise<void> {
        this._fileTx ??= new FileTxService(this.app);
        const projects = listProjectIds(this.app);
        for (const project of projects) {
            try {
                const recovered = await this._fileTx.recover(project);
                if (recovered > 0) log.info(`[小说工坊] 已回滚 ${recovered} 个中断的文件事务:`, project);
            } catch (error) {
                log.warn('[小说工坊] 事务恢复失败:', project, error);
            }
        }
    }

    /**
     * 打开规划画布（事件节点 + 连线，节点不是章节）。
     */
    /**
     * 打开设定实体图（实体卡 + 关系边）。
     */
    public async openMemoryGraph(): Promise<void> {
        const existing = this.app.workspace.getLeavesOfType(MEMORY_GRAPH_VIEW_TYPE)[0];
        if (existing) {
            // 视图单例复用：按当前活动项目重载，否则会继续显示/写回上一个项目
            const view = existing.view as unknown as { refreshFromActiveProject?: () => Promise<void> };
            if (view.refreshFromActiveProject) await view.refreshFromActiveProject();
            this.app.workspace.setActiveLeaf(existing, { focus: true });
            return;
        }
        const leaf = this.app.workspace.getLeaf('tab');
        await leaf.setViewState({ type: MEMORY_GRAPH_VIEW_TYPE, active: true });
        this.app.workspace.setActiveLeaf(leaf, { focus: true });
    }

    public async openPlanningCanvas(): Promise<void> {
        const existing = this.app.workspace.getLeavesOfType(PLANNING_CANVAS_VIEW_TYPE)[0];
        if (existing) {
            // 视图单例复用：也要重新读盘，否则看不到别处（协同视图/其它窗口）刚写的事件
            const view = existing.view as unknown as { refreshFromDisk?: () => Promise<void> };
            if (view.refreshFromDisk) await view.refreshFromDisk();
            this.app.workspace.setActiveLeaf(existing, { focus: true });
            return;
        }
        const leaf = this.app.workspace.getLeaf('tab');
        await leaf.setViewState({ type: PLANNING_CANVAS_VIEW_TYPE, active: true });
        this.app.workspace.setActiveLeaf(leaf, { focus: true });
    }

    /**
     * 取本会话的预设快照（首次调用创建并固化，之后不跟随设置变化）。
     *
     * @param project - 项目路径
     * @param sessionId - 会话 id
     * @param current - 当前预设
     * @returns 快照与变更字段
     */
    public async ensureSessionPreset(project: string, sessionId: string, current: SessionPresetPayload) {
        this._fileTx ??= new FileTxService(this.app);
        this._sessionPreset ??= new SessionPresetService(this.app, this._fileTx);
        return this._sessionPreset.ensure(project, sessionId, current);
    }

    /** 会话预设快照服务 */
    private _sessionPreset?: SessionPresetService;

    /**
     * 局部替换设定卡内容（patch 语义：唯一匹配；newText 为空即删除该段）。
     *
     * @param cardPath - 设定卡 vault 路径
     * @param patch - { oldText, newText }
     * @returns 结果
     */
    /**
     * 构建场景上下文包（场景锚点 → 精确检索 → 迭代装配 → 提示词段落）。
     *
     * @param project - 项目路径
     * @param sceneExpandText - 「Scene 展开」全文
     * @param sceneIndex - 目标场景序号（1 起）
     * @returns 上下文包
     */
    /**
     * 迁移时间线/伏笔（M14）：单表 md → 条目卡 + 派生视图。
     *
     * @param project - 项目路径
     * @param dryRun - 是否只预览（默认 true）
     * @returns 迁移结果
     */
    /**
     * 协同写作注入差异（M7）：同一场景内只补新增条目。
     *
     * @param sessionKey - 会话键（项目 + 章号）
     * @param sceneKey - 场景键
     * @param keys - 本次需要的条目 key（kind:id）
     * @returns 差异结果（inject=false 表示无需注入）
     */
    public cowriteDelta(sessionKey: string, sceneKey: string, keys: string[]) {
        this._cowriteSnapshots.setSession(sessionKey);
        return this._cowriteSnapshots.compute(sceneKey, keys);
    }

    /** 协同注入快照（内存态） */
    private readonly _cowriteSnapshots = new CowriteSnapshotService();

    /**
     * 迁移世界观/设定库（M13）：单份 md → 条目卡 + 派生视图。
     *
     * @param project - 项目路径
     * @param dryRun - 是否只预览（默认 true）
     * @returns 迁移结果
     */
    /**
     * 生成短篇/剧本派生视图（M8/M9）：单元文件为真源，大纲文件由插件重建。
     *
     * @param project - 项目路径
     * @param mode - short | script
     * @param dryRun - 是否只预览
     * @returns 生成结果
     */
    public async generateUnitDerivedViews(project: string, mode: 'short' | 'script', dryRun = true) {
        return new UnitDerivedService(this.app).generate(project, mode, dryRun);
    }

    public async migrateKnowledge(project: string, dryRun = true) {
        const registry = new IdRegistryService(this.app, new FileTxService(this.app));
        const fileTx = this._fileTx ??= new FileTxService(this.app);
        const service = new KnowledgeMigrationService(this.app, async (type, pathFor) => {
            const provisional = pathFor(type === 'worldview' ? 'WLD-0000' : 'SET-0000');
            const id = await registry.ensureId(project, type, provisional);
            await registry.renamePath(project, id, pathFor(id));
            return id;
        }, fileTx);
        return service.migrate(project, dryRun);
    }

    public async migrateLedger(project: string, dryRun = true) {
        const fileTx = this._fileTx ??= new FileTxService(this.app);
        const registry = new IdRegistryService(this.app, fileTx);
        const service = new LedgerMigrationService(
            this.app,
            async (type, pathFor) => {
                // 先用临时路径占号拿到 ID，再改成带正式 ID 的真实卡片路径：
                // 否则登记表里永远存的是临时路径，validate 会误报文件不存在、重迁移会重复分配。
                const provisional = pathFor(type === 'timeline' ? 'EVT-0000' : 'FSH-0000');
                const id = await registry.ensureId(project, type, provisional);
                await registry.renamePath(project, id, pathFor(id));
                return id;
            },
            fileTx,
        );
        return service.migrate(project, dryRun);
    }

    /**
     * 实测注入量对比（M14 ②）：旧策略整份注入 vs 新策略场景精确注入。
     *
     * @param project - 项目路径
     * @param sceneIndex - 场景序号（默认 1）
     * @returns 实测结果
     */
    /**
     * 采集写作效果基线（架构整改 §3.3）：同一项目/模型各跑一次整份注入与场景注入，记录真实 prompt token。
     *
     * @param project - 项目路径
     * @param chapterName - 章节名
     * @param model - 模型（默认用插件 flash 模型）
     * @returns 基线结果
     */
    /**
     * 重建断言索引（C3）：事实库/摘要/档案/台账 → 断言.json（派生、幂等、可备份）。
     *
     * @param project - 项目路径
     * @param dryRun - 是否只预览（默认 true）
     * @returns 重建结果
     */
    /**
     * 同步关系设定图（C4）：关系状态.md 为权威，设定图 rel: 边为派生，手工边保留。
     *
     * @param project - 项目路径
     * @param dryRun - 是否只预览（默认 true）
     * @returns 同步结果
     */
    /**
     * 生成后校验（B1）：场景实体覆盖、伏笔逾期、节奏偏离、本章已记录矛盾。
     *
     * @param project - 项目路径
     * @param chapterName - 章节名
     * @returns 校验报告
     */
    /**
     * 定向修订闭环（B2）：生成后校验 → 只改问题处 → 重校验，未通过标记待人工。
     *
     * @param project - 项目路径
     * @param chapterName - 章节名
     * @param options - 最大轮次/任务数
     * @returns 修订结果
     */
    /**
     * 组装结构化约束块（B3）：在场人物事实/口吻 + 高重要度伏笔 + 节奏约束。
     *
     * @param project - 项目路径
     * @param chapterName - 章节名
     * @returns 约束块与渲染结果
     */
    /**
     * 质量面板（B4）：聚合校验/修订历史，输出通过率、问题类型分布、待人工清单。
     *
     * @param project - 项目路径
     * @returns 面板视图
     */
    /**
     * 正文步场景循环生成（A1）：逐场生成 → 合并 → 落盘（默认预览）。
     *
     * @param project - 项目路径
     * @param chapterName - 章节名
     * @param dryRun - 是否只预览（默认 true）
     * @returns 生成结果
     */
    public async generateChapterBySceneLoop(project: string, chapterName: string, dryRun = true) {
        const loop = this.engineRegistry.get(ENGINE_NAMES.SCENE_GENERATION_LOOP);
        const engine = this.aiEngine;
        const model = this.settings.proModel || this.settings.defaultModel;
        const constraints = await this.buildConstraintBlocks(project, chapterName);
        const index2 = this._projectIndex ??= new ProjectIndexService(this.app);
        const retrieval = new SceneRetrievalService(this.app, async (name) => {
            const resolved = await index2.resolve(project, name);
            const entry = resolved.match;
            return entry ? (entry.id || entry.path) : null;
        });
        let sceneHint = '';
        const stats: Array<{ scene: number; chars: number; resolvedCount: number; missing: string[]; hinted: boolean }> = [];
        const baseGenerator = createSceneBodyGenerator({
            projectPath: project,
            model,
            injectForSceneBody: async () => [constraints.section, sceneHint].filter(Boolean).join('\n\n'),
            // 2026-11-28 修真实缺陷（必须层降级）：原 stub 把 constraints.section
            // 全塞进 user——那是人物硬事实/口吻/高重要度伏笔「不得改设定」类
            // **必须层**内容，分层注入器的设计就是必须层进 system（不参与裁剪，
            // 避免 user 尾部截断丢掉），sceneHint（逐场检索提示）才是按需层。
            injectForSceneBodyLayers: async () => ({
                system: constraints.section,
                user: sceneHint,
            }),
            callAI: (system, user, targetModel) => engine.callAI(system, user, targetModel, 0.7, undefined, { isWritingTask: true }),
            // 2026-11-28：逐场循环此前不带写作规则（主链路每章都注入）。同一份
            // RulesService 单一来源，缓存由生成器内部处理。
            getWritingRules: () => RulesService.getInstance(this.app).getWritingRules(projectIdFromPath(project) || project),
        });
        const generateSceneBody = async (task: SceneTask, prevEnding: string, directive?: string) => {
            const info = await retrieval.retrieve(task);
            sceneHint = info.hint;
            const response = await baseGenerator(task, prevEnding, directive);
            stats.push({ scene: info.scene, chars: (response.content || '').length, resolvedCount: info.resolved.length, missing: info.missing, hinted: Boolean(info.hint) });
            sceneHint = '';
            return response;
        };
        const service = SceneLoopBodyService.fromVault(
            this.app,
            (expansionText) => loop.run({
                expansionText,
                snapshot: { previousEnding: { mustContinue: '' } } as never,
                beats: [],
                generateSceneBody,
            }),
            async (p, c, body) => {
                const target = await this.findChapterBodyPath(p, c);
                if (!target) throw new Error(`找不到 ${c} 的正文文件`);
                await new BodyWriter({ app: this.app }).write({ path: target, raw: body, writingMode: 'pipeline', project: p });
            },
        );
        const outcome = await service.generate(project, chapterName, { dryRun });
        if (stats.length > 0) {
            // The chapter body is already on disk: a ledger write failure must not turn a
            // successful generation into a reported failure. Surface it as a warning (AR49).
            try {
                await retrieval.recordCoverage(project, chapterName, stats);
            } catch (e) {
                new Notice(t('settings.writing.sceneCoverageWriteFailed', { error: e instanceof Error ? e.message : String(e) }), 8000);
            }
        }
        return outcome;
    }

    /**
     * 校验项目存在（公共方法入口统一前置，避免对不存在项目写入/返回假结论）。
     *
     * @param project - 项目路径
     */
    private assertProjectExists(project: string): void {
        const normalized = String(project || '').trim();
        if (!normalized || !isProjectDirectory(this.app, normalized)) {
            throw new Error(`项目不存在或不是作品目录：${normalized || '(空)'}`);
        }
    }

    public async runQualityPanel(project: string) {
        this.assertProjectExists(project);
        return new QualityPanelService(this.app).view(project);
    }

    public async buildConstraintBlocks(project: string, chapterName: string) {
        this.assertProjectExists(project);
        const index = this._projectIndex ??= new ProjectIndexService(this.app);
        const deps = createVaultConstraintDeps(this.app, async (name) => {
            const resolved = await index.resolve(project, name);
            const entry = resolved.match;
            if (!entry) return null;
            const file = this.app.vault.getAbstractFileByPath(entry.path);
            const fm = file && (file instanceof TFile) ? (this.app.metadataCache.getFileCache(file)?.frontmatter ?? {}) : {};
            const readList = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : typeof value === 'string' ? value.split(/[|,，、]/).map(s => s.trim()).filter(Boolean) : []);
            const hardFacts: Record<string, string> = {};
            for (const field of ['当前境界', '身份', '年龄', '性格']) {
                const value = fm?.[field];
                if (typeof value === 'string' && value.trim()) hardFacts[field] = value.trim();
            }
            return {
                id: entry.id || entry.path,
                name: entry.name,
                voiceSamples: readList(fm?.['口吻样本']),
                speechTraits: readList(fm?.['说话特征']),
                hardFacts,
            };
        });
        return new ConstraintBlockService(deps).assemble(project, chapterName);
    }

    public async autoReviseChapter(project: string, chapterName: string, options: { maxRounds?: number; maxTasks?: number } = {}) {
        this.assertProjectExists(project);
        const index = this._projectIndex ??= new ProjectIndexService(this.app);
        const checker = new PostGenerationCheckService(this.app, async (name) => {
            const resolved = await index.resolve(project, name);
            const entry = resolved.match;
            return entry ? (entry.id || entry.path) : null;
        });
        const engine = this.aiEngine;
        const revision = new TargetedRevisionService(this.app, {
            callAI: async (system, user) => {
                const response = await engine.callAI(system, user, this.settings.proModel || this.settings.defaultModel, 0.3, undefined, { isWritingTask: true });
                return response.content || '';
            },
            check: (p, c) => checker.check(p, c),
            writeBody: async (p, c, body) => {
                const target = await this.findChapterBodyPath(p, c);
                if (!target) throw new Error(`找不到 ${c} 的正文文件`);
                await new BodyWriter({ app: this.app }).write({ path: target, raw: body, writingMode: 'manual', project: p });
            },
        });
        const outcome = await revision.revise(project, chapterName, options);
        await new QualityPanelService(this.app).record(project, toQualityRecord(outcome.report, outcome.attempts, {
            pendingHuman: !outcome.passed,
            abortedReason: outcome.abortedReason,
        }));
        return outcome;
    }

    /** 找本章正文路径（章节名 + 正文） */
    private async findChapterBodyPath(project: string, chapterName: string): Promise<string | null> {
        const root = this.app.vault.getAbstractFileByPath(project);
        if (!(root instanceof TFolder)) return null;
        const stack: TFolder[] = [root];
        while (stack.length > 0) {
            const current = stack.pop();
            if (!current) continue;
            for (const child of current.children) {
                if (child instanceof TFolder) stack.push(child);
                else if (child instanceof TFile && child.extension === 'md'
                    && child.path.includes('/正文/')
                    && child.basename.startsWith(chapterName)
                    && child.basename.includes('正文')) {
                    return child.path;
                }
            }
        }
        return null;
    }

    /**
     * 按磁盘正文重算一章的「四项校验」并归档。
     *
     * 覆盖不经过步骤 7 的正文路径（协同写作保存、场景循环生成、续写、定向修订），
     * 判定口径与步骤 7 自动记录完全一致（同一套 buildFourCheckReport）。
     *
     * @param project - 项目路径
     * @param chapterName - 章节名
     * @returns 聚合报告
     */
    public async refreshFourChecks(project: string, chapterName: string) {
        this.assertProjectExists(project);
        const bodyPath = await this.findChapterBodyPath(project, chapterName);
        if (!bodyPath) throw new Error(`找不到「${chapterName}」的正文文件`);
        return new FourCheckService(this.app).refresh({
            project,
            chapterName,
            bodyPath,
            targetWords: this.settings.defaultWordCount,
        });
    }

    public async runPostGenerationCheck(project: string, chapterName: string) {
        this.assertProjectExists(project);
        const index = this._projectIndex ??= new ProjectIndexService(this.app);
        const service = new PostGenerationCheckService(this.app, async (name) => {
            const resolved = await index.resolve(project, name);
            const entry = resolved.match;
            return entry ? (entry.id || entry.path) : null;
        });
        const report = await service.check(project, chapterName);
        await new QualityPanelService(this.app).record(project, toQualityRecord(report));
        return report;
    }

    public async syncRelationGraph(project: string, dryRun = true) {
        const index = this._projectIndex ??= new ProjectIndexService(this.app);
        const graphService = this._memoryGraph ??= new MemoryGraphService(this.app, index, new FileTxService(this.app));
        const relPath = getRelationshipFilePath(project);
        const service = new RelationGraphSyncService(this.app, {
            readRelationFile: async () => {
                const file = this.app.vault.getAbstractFileByPath(relPath);
                if (!file) return '';
                try { return await this.app.vault.adapter.read(relPath); } catch { return ''; } // silent-ok: 读失败按无关系处理
            },
            parseRelations: (content) => parseRelationshipFile(content).map(pair => ({ charA: pair.charA, charB: pair.charB, status: pair.state?.status })),
            resolve: async (name) => {
                const resolved = await index.resolve(project, name);
                const entry = resolved.match;
                return entry ? { id: `${entry.type ?? entry.kind}:${entry.path}` } : null;
            },
            loadGraph: async () => (await graphService.load(project)).graph,
            saveGraph: async (graph) => graphService.save(project, graph, '关系状态同步'),
        });
        return service.sync(project, dryRun);
    }

    public async rebuildAssertions(project: string, dryRun = true) {
        return rebuildAssertionsForProject(this.app, this, project, { dryRun });
    }

    public async runBaselineProbe(project: string, chapterName: string, model?: string) {
        const engine = this.aiEngine;
        return new BaselineProbeService(this.app, this, (system, user, targetModel) =>
            engine.callAI(system, user, targetModel, 0.3, 32, { isWritingTask: false, bypassCache: true }))
            .probe(project, chapterName, model);
    }

    public async measureContextMetrics(project: string, sceneIndex = 1) {
        const service = new ContextMetricsService(this.app, (p, text, idx) => this.buildSceneContext(p, text, idx));
        return service.measure(project, sceneIndex);
    }

    /** 最近一次正文生成的注入账本（内存保留，供上下文体检面板查看） */
    private _lastInjectionLedger: { project: string; chapter: string; ledger: InjectionLedger; recordedAt: number } | null = null;

    /**
     * 记录最近一次生成的注入账本；只保留最新一份，不落盘。
     *
     * @param project - 项目名
     * @param chapter - 章节名
     * @param ledger - 注入账本
     * @example
     * plugin.recordInjectionLedger('长篇', '第1章', ledger);
     */
    public recordInjectionLedger(project: string, chapter: string, ledger: InjectionLedger): void {
        this._lastInjectionLedger = { project, chapter, ledger, recordedAt: Date.now() };
    }

    /**
     * 读取最近一次注入账本（可按项目过滤）。
     *
     * @param project - 项目名；省略时不限项目
     * @returns 最近账本记录，无记录或项目不符时 null
     * @example
     * const recent = plugin.getLastInjectionLedger('长篇');
     */
    public getLastInjectionLedger(project?: string): { project: string; chapter: string; ledger: InjectionLedger; recordedAt: number } | null {
        const recent = this._lastInjectionLedger;
        if (!recent) return null;
        if (project && recent.project !== project) return null;
        return recent;
    }

    public async buildSceneContext(project: string, sceneExpandText: string, sceneIndex = 1) {
        const indexService = this._projectIndex ??= new ProjectIndexService(this.app);
        this._sceneContext ??= new SceneContextService(
            indexService,
            new ContextSessionService(this.app, indexService),
        );
        return this._sceneContext.build(project, sceneExpandText, sceneIndex);
    }

    /** 场景上下文服务（懒初始化） */
    private _sceneContext?: SceneContextService;

    public async patchMemoryCard(cardPath: string, patch: { oldText: string; newText: string }) {
        this._memoryGraph ??= new MemoryGraphService(
            this.app,
            new ProjectIndexService(this.app),
            this._fileTx ?? new FileTxService(this.app),
        );
        return this._memoryGraph.patchCard(cardPath, patch);
    }

    /** 设定实体图服务（懒初始化） */
    private _memoryGraph?: MemoryGraphService;

    public async getProjectIndex(project: string) {
        this._projectIndex ??= new ProjectIndexService(this.app);
        return this._projectIndex.ensure(project);
    }

    /** 初始化项目索引的 vault 事件失效（create/modify/delete/rename） */
    private initProjectIndex(): void {
        this._projectIndex ??= new ProjectIndexService(this.app);
        const invalidate = (path: string): void => {
            // 索引是派生数据且写在项目目录内：不排除会形成「写索引 → modify →
            // 标脏 → 下次 ensure 重建 → 再写索引」的自失效循环。
            if (path.endsWith('/索引.json')) return;
            const project = this._projectIndex?.projectOfPath(path);
            if (project) this._projectIndex?.invalidate(project);
        };
        this.registerEvent(this.app.vault.on('create', file => invalidate(file.path)));
        this.registerEvent(this.app.vault.on('modify', file => invalidate(file.path)));
        this.registerEvent(this.app.vault.on('delete', file => invalidate(file.path)));
        this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
            invalidate(file.path);
            invalidate(oldPath);
        }));
    }

    public openUsageLedger(): void {
        new UsageLedgerModal(this.app, this).open();
    }

    /** 打开版本与备份中心。 */
    public openBackupCenter(project?: string): void {
        new BackupCenterModal(this.app, this, project).open();
    }

    public async openFullWriterHome(): Promise<void> {
        const reused = this.app.workspace.getLeavesOfType(FULL_WRITER_VIEW_TYPE).length > 0;
        await this.openFullWriterView();
        if (!reused) return; // 首次打开时 onOpen 已默认落在项目与章节
        const leaf = this.app.workspace.getLeavesOfType(FULL_WRITER_VIEW_TYPE)[0];
        const view = leaf?.view as unknown as { showProjectSelector?: () => Promise<void> } | undefined;
        if (typeof view?.showProjectSelector === 'function') {
            await view.showProjectSelector();
        }
    }

    /**
     * 打开统一实体管理弹窗（组合根入口）。
     * 供 `ui/unified-entity-generate-modal` 反向跳转时调用：弹窗只依赖插件实例，
     * 不再 import 管理弹窗，从而断开两个兄弟模态的运行时循环依赖。
     * @param project - 项目（路径或对象）
     */
    openEntityManagerModal(project: string): void {
        new UnifiedEntityManagerModal(this.app, this, project).open();
    }

    /**
     * 右侧「项目速览」面板：挂在右侧 dock（可折叠界面）。
     * 已打开则聚焦；右栏折叠时先展开，保证点击必有反馈。
     */
    public async openProjectSidePanel(): Promise<void> {
        const { workspace } = this.app;
        const existing = workspace.getLeavesOfType(VIEW_TYPE_PROJECT_SIDE_PANEL);
        if (existing.length > 0) {
            for (let i = 1; i < existing.length; i++) {
                existing[i].detach();
            }
            revealLeafCompat(workspace, existing[0], { side: 'right' });
            return;
        }

        const leaf = workspace.getRightLeaf(false);
        if (!leaf) {
            new Notice('当前布局没有右侧栏，可先打开右侧栏再试', 5000);
            return;
        }
        await leaf.setViewState({ type: VIEW_TYPE_PROJECT_SIDE_PANEL, active: true });
        // 右栏若处于折叠状态，展开后用户才能看到
        try {
            (workspace.rightSplit as unknown as { expand?: () => void }).expand?.();
        } catch {
            // 某些布局没有 rightSplit.expand，忽略
        }
        revealLeafCompat(workspace, leaf, { side: 'right' });
    }

    /**
     * 「创作流程」入口：打开工作台并停在指定项目的流程页签。
     * 创建短篇/剧本、Agent 引导、命令面板都走这里，避免各自重复实现跳转。
     * @param project - 项目（路径或对象）
     */
    /**
     * 打开指定项目的初始化向导（供协同视图「就地补规划」用，E-09）。
     *
     * @param project - 项目 id
     * @returns 无
     * @example
     * void plugin.openProjectWizard('长篇小说/斗破');
     */
    public async openProjectWizard(project: string): Promise<void> {
        await this.openFullWriterView();
        const leaves = this.app.workspace.getLeavesOfType('novel-writer-full-writer');
        const view = leaves[0]?.view as unknown as { openWizardForProjectById?: (id: string) => Promise<void> } | undefined;
        if (view?.openWizardForProjectById) {
            await view.openWizardForProjectById(project);
        }
    }

    public async openCreationFlow(project?: string): Promise<void> {
        await this.openFullWriterView();
        const leaf = this.app.workspace.getLeavesOfType(FULL_WRITER_VIEW_TYPE)[0];
        if (!leaf) return;
        const view = leaf.view as unknown as { openFlowTab?: (p?: string) => Promise<void> } | undefined;
        if (typeof view?.openFlowTab === 'function') {
            await view.openFlowTab(project);
        }
    }

    /**
     * v4.0: 打开句级协同写作视图
     *
     * @param project - 项目（路径或对象）
     * @param chapterName - 章节名
     * @param volume - 卷
     * @param chapterNum - 章号
     */
    public async activateCoWritingView(project?: string, chapterName?: string, volume?: string, chapterNum?: number): Promise<void> {
        const { workspace } = this.app;
        let leaf = workspace.getLeavesOfType(VIEW_TYPE_CO_WRITE)[0];

        if (!leaf) {
            // 协同写作是「左预览 / 中编辑 / 右控制台」三栏布局，需要完整宽度。
            // 必须落在主编辑区（tab），不能用 getRightLeaf 放进右侧 dock（约 400px），
            // 否则三栏 grid 把中间编辑栏压成 0px，界面看起来「错乱 / 打不开」。
            leaf = workspace.getLeaf('tab');
            await leaf.setViewState({ type: VIEW_TYPE_CO_WRITE, active: true });
        }

        revealLeafCompat(workspace, leaf);

        if (project || chapterName) {
            const view = leaf.view as CoWritingView;
            if (view) {
                await view.openChapter(project || '', chapterName || '', volume || '第1卷', chapterNum || 1);
            }
        } else {
            // D6：无显式上下文的入口必须回到空态，不能沿用上一个项目/章节
            const view = leaf.view as CoWritingView;
            if (view && typeof view.clearChapterBinding === 'function') {
                await view.clearChapterBinding();
            }
        }

        // v5.5: 协同写作视图打开后，补开分离式监控面板A/B（节奏/情绪/OOC/实体、结局/风格/偏好）。
        // 不向 openAll 传 project/chapterName，避免其内部以 2 参再次调用 openChapter 覆盖 volume/chapterNum。
        await this.workspaceManager?.openAll();
    }

    /**
     * v6.0: 协同写作直达入口的智能绑定。
     * 优先级：①当前打开的正文文件反解出的章节 → ②空态视图。
     * 这样无论从命令面板、Ribbon 还是快捷键进入，都尽量带着章节上下文，避免打开后一片空白。
     * 注意：不再读 `_workbenchState`（无写入方，恒为 null），章节上下文只认磁盘路径反解。
     */
    public async openCoWritingFromActiveContext(): Promise<void> {
        // ① 从当前打开的正文文件路径反解章节
        const activeFile = this.app.workspace.getActiveFile();
        const ctx = activeFile ? parseChapterFromPath(activeFile.path) : null;
        if (ctx) {
            await this.activateCoWritingView(ctx.project, ctx.chapterName, ctx.volume, ctx.chapterNum);
            new Notice(`✍️ 已绑定章节：${ctx.project} · ${ctx.volume} · 第${ctx.chapterNum}章`, 3000);
            return;
        }

        // ② 没有可用上下文：打开空态视图并提示如何绑定
        await this.activateCoWritingView();
        new Notice('已打开句级协同写作工作台。请先打开某章「正文」文件，或从完整写作工作台选择章节后再进入，即可自动绑定。', 6000);
    }

    /** 打开知识库管理视图 */
    /** 打开读者预览视图（只读正文 + 互动点） */
    public async openReaderPreview(): Promise<void> {
        const { workspace } = this.app;
        const existing = workspace.getLeavesOfType(VIEW_TYPE_READER_PREVIEW);
        let leaf: WorkspaceLeaf;
        if (existing.length > 0) {
            leaf = existing[0];
            for (let i = 1; i < existing.length; i++) {
                existing[i].detach();
            }
        } else {
            leaf = workspace.getLeaf('tab');
        }
        await leaf.setViewState({ type: VIEW_TYPE_READER_PREVIEW, active: true });
    }

    public async openKnowledgeBaseView(): Promise<void> {
        const { workspace } = this.app;
        const existing = workspace.getLeavesOfType(VIEW_TYPE_KNOWLEDGE_BASE);
        let leaf: WorkspaceLeaf;
        if (existing.length > 0) {
            leaf = existing[0];
            for (let i = 1; i < existing.length; i++) {
                existing[i].detach();
            }
        } else {
            leaf = workspace.getLeaf('tab');
        }
        await leaf.setViewState({
            type: VIEW_TYPE_KNOWLEDGE_BASE,
            active: true
        });
        revealLeafCompat(workspace, leaf);
        new Notice('📚 已打开知识库管理界面');
    }

    /**
     * 2026-10-28: 打开 Agent 创作工作台（取代旧的对话引导小弹窗）。
     * 全 leaf 三栏布局：左创作导航 / 中对话 / 右监控，Agent 可操作插件全部功能。
     */
    public async openAgentWorkbench(): Promise<void> {
        const { workspace } = this.app;
        const existing = workspace.getLeavesOfType(VIEW_TYPE_AGENT_WORKBENCH);
        if (existing.length > 0) {
            for (let i = 1; i < existing.length; i++) {
                existing[i].detach();
            }
            revealLeafCompat(workspace, existing[0]);
            // 复用视图不会重新触发 onOpen：重启会话，保证每次入口都是全新引导
            const view = existing[0].view;
            if (view instanceof AgentWorkbenchView) {
                await view.restart();
            }
            return;
        }
        const leaf = workspace.getLeaf('tab');
        await leaf.setViewState({
            type: VIEW_TYPE_AGENT_WORKBENCH,
            active: true
        });
        revealLeafCompat(workspace, leaf);
    }

    async commandPopulateSettingLib() {
        const { workspace } = this.app;
        let leaf = workspace.getLeaf(false);
        if (!leaf) {
            leaf = workspace.createLeafBySplit(workspace.getLeaf(true));
        }
        await leaf.setViewState({
            type: FULL_WRITER_VIEW_TYPE,
            active: true
        });
        revealLeafCompat(workspace, leaf);
        const view = leaf.view as FullWriterView;
        if (view) await view.populateSettingLib();
    }

    // ─── API 密钥加密（委托至 core/crypto-service）───
    private async encryptKey(plaintext: string): Promise<string> {
        return this._cryptoService.encrypt(plaintext);
    }
    /**
     * 解密单个密钥（供 AIApiClient 在请求前按需解锁）
     *
     * @param stored - 已存储值
     * @returns 文本结果
     */
    async decryptKey(stored: string): Promise<string> {
        return this._cryptoService.decrypt(stored);
    }
    /**
     * 静默解密：不弹口令框。未解锁时原样返回密文。
     * 供章节打开时的后台分析（如情节线 AI 解析）使用——这类调用失败可以跳过，
     * 不应该用口令弹窗打断用户。
     * @param stored - 已存储值
     * @returns 文本结果
     */
    async decryptKeyWithoutPrompt(stored: string): Promise<string> {
        return this._cryptoService.decryptWithoutPrompt(stored);
    }

    /**
     * 设置页读取加密状态用（未初始化时返回 null）
     *
      * @returns boolean } 结果 或 null
     */
    /**
     * 任务服务（任务中心 / 长任务取消重试）。
     *
     * @returns JobService 实例
     */
    getJobService(): JobService {
        return this.engineRegistry.get(ENGINE_NAMES.JOB_SERVICE);
    }

    getSettingsService(): {
        lockedSecretCount(): number;
        legacySecretCount(): number;
        hasEncryptedSecrets(): boolean;
        mismatchedSecretCount(): number;
        mismatchedSecretLabels(): string[];
    } | null {
        const service = this.engineRegistry.getOrNull<{
            lockedSecretCount(): number;
            legacySecretCount(): number;
            hasEncryptedSecrets(): boolean;
            mismatchedSecretCount(): number;
            mismatchedSecretLabels(): string[];
        }>(ENGINE_NAMES.SETTINGS_SERVICE);
        return service ?? null;
    }

    /**
     * 设置会话口令（解锁 / 首次设定口令后调用）
     *
     * @param password - 口令
     */
    setSessionPassword(password: string): void {
        this._cryptoService.setSessionPassword(password);
    }

    /**
     * 当前会话是否已持有口令（2026-11-17：区分「未解锁」与「口令不匹配」）。
     *
     * @returns 已解锁为 true
     */
    hasSessionPassword(): boolean {
        return this._cryptoService.hasSessionPassword();
    }

    /**
     * 重置密钥加密口令（2026-10-29 恢复路径）。
     *
     * 用新口令重新加密所有可读的明文；解不开的旧密文会被清空并列名，
     * 让用户重新填写——避免它们停留在「看起来配好但实际无效」的状态。
     * @param password - 新口令
     * @returns 重新加密的条目数与需要重新填写的字段标签
     */
    async resetKeyPassword(password: string): Promise<{ reencrypted: number; cleared: string[] }> {
        this._cryptoService.setSessionPassword(password);
        const settings = this.settings;
        let reencrypted = 0;
        const cleared: string[] = [];

        const handle = async (label: string, value: string): Promise<string> => {
            if (!value) return '';
            if (!value.startsWith('aes256v2:') && !value.startsWith('aes256:')) {
                reencrypted += 1;
                return value;
            }
            const ok = await this._cryptoService.canDecryptWith(password, value);
            if (ok) return value;
            cleared.push(label);
            return '';
        };

        settings.apiKey = await handle('当前供应商密钥', settings.apiKey);
        settings.providerKeys = settings.providerKeys || {};
        for (const key of Object.keys(settings.providerKeys)) {
            settings.providerKeys[key] = await handle(key, settings.providerKeys[key]);
        }
        settings.vectorOpenaiApiKey = await handle('向量-OpenAI', settings.vectorOpenaiApiKey || '');
        settings.vectorDoubaoApiKey = await handle('向量-豆包', settings.vectorDoubaoApiKey || '');
        settings.vectorQwenApiKey = await handle('向量-千问', settings.vectorQwenApiKey || '');
        settings.updateGithubToken = await handle('更新令牌', settings.updateGithubToken || '');
        // S3-15：考据检索密钥此前漏在重置清单外——口令重置后它仍是旧口令密文，
        // 导致「考据 Key 永久解不开」。补进统一处理，解不开即清空并提示。
        settings.canonResearch = settings.canonResearch || { provider: 'manual' };
        settings.canonResearch.apiKey = await handle('同人考据密钥', settings.canonResearch.apiKey || '');
        // 与 settings-service 的解密清单保持同源：落掉任何一个字段，
        // 「重置口令」后它仍是旧口令密文，表现为永久解不开（且提示说全部已重加密）。
        settings.makersModelsKey = await handle('朱雀检测 Makers Key', settings.makersModelsKey || '');
        for (const provider of settings.customProviders || []) {
            if (!provider.headers) continue;
            for (const name of Object.keys(provider.headers)) {
                const label = `供应商 ${provider.id || provider.name || '?'} 请求头 ${name}`;
                provider.headers[name] = await handle(label, provider.headers[name] || '');
            }
        }

        await this.saveSettings();
        return { reencrypted, cleared };
    }

    /**
     * 供应商相关设置的一次性清理（幂等，仅在确有变化时保存）。
     *
     * - 同一端点因历史写法残留两条 `modelOverrides` key → 合并为一条（读取语义不变）
     * - `enabledProviderIds` 残留已删除渠道 id → 过滤
     *
     * @returns 是否发生了写入
     */
    async maintainProviderSettings(): Promise<boolean> {
        const providers = this.settings.customProviders || [];
        const endpoints = providers.map(provider => provider.endpoint);
        const ids = providers.map(provider => provider.id);
        const merged = mergeDuplicateOverrideKeys(this.settings.modelOverrides, endpoints);
        const pruned = pruneUnknownProviderIds(this.settings.enabledProviderIds, ids);
        if (!merged.changed && !pruned.changed) return false;
        if (merged.changed) this.settings.modelOverrides = merged.value;
        if (pruned.changed) this.settings.enabledProviderIds = pruned.value;
        await this.saveSettings();
        log.info('[小说工坊] 已清理供应商设置', {
            mergedOverrides: merged.changed,
            prunedEnabledIds: pruned.changed,
        });
        return true;
    }

    /**
     * 打开设置页并跳到指定分区。
     *
     * @param tabId - 设置页签 id
     * @param itemName - 可选：跳转后定位并高亮的设置项名
     * @returns 无
     * @example
     * plugin.openSettingsTab('mcp');
     */
    openSettingsTab(tabId: string, itemName?: string): void {
        // app.setting 是 Obsidian 运行时 API，类型声明里没有；显式收窄避免 any 扩散
        const settingApi = (this.app as unknown as {
            setting?: { open(): void; openTabById(id: string): void };
        }).setting;
        settingApi?.open();
        settingApi?.openTabById(this.manifest.id);
        window.setTimeout(() => this.settingsTab?.openTab(tabId, itemName), 120);
    }

    /**
     * 注册「设置：打开 <分组> › <页签>」命令族。
     *
     * 每个 tab 一条（按 SETTINGS_GROUPS 展开，当前 17 条），命令面板可直接跳转；纯注册，无副作用。
     */
    private registerSettingsNavigationCommands(): void {
        const strip = (text: string): string => text.replace(/^[^\p{L}\p{N}]+/u, '');
        for (const group of SETTINGS_GROUPS) {
            for (const tabId of group.tabs) {
                const tab = SETTINGS_TAB_DEFINITIONS.find(item => item.id === tabId);
                if (!tab) continue;
                this.addCommand({
                    id: `open-settings-${tab.id}`,
                    name: `设置：打开 ${strip(group.label)} › ${strip(tab.label)}`,
                    callback: () => this.openSettingsTab(tab.id),
                });
            }
        }
    }

    async loadSettings() {
        await this._settingsService.loadSettings();
        // 参考书籍既存在设置里（落盘），也镜像到实例字段（旧调用方读这里）。
        // 旧版本两者都没落盘，重启后协同写作的参考书籍与主参考会全部丢失。
        this.referenceBookIds = [...(this.settings.referenceBookIds ?? [])];
    }

    async saveSettings(): Promise<void> {
        await this._settingsService.saveSettings();
        // 向量配置变化热生效；相同配置由 registry 签名去重
        void this.engineRegistry?.refreshEmbeddingProvider().catch((e) => {
            log.warn('[小说工坊] 刷新 embedding provider 失败:', e);
        });
    }

    /**
     * 项目删除/重命名：统一释放项目级运行时缓存。
     *
     * @param project - 项目 ID
     */
    forgetProjectRuntime(project: string): void {
        void this.engineRegistry?.disposeProject(project).catch(() => undefined);
        this.engineRegistry?.forgetProjectCaches?.(project);
        this.ctxManager?.invalidateContextCache(project);
        forgetProjectMode(project);
        this._projectIndex?.forget(project);
        StyleFingerprintLibrary.evict(project);
        if (this._workbenchContext?.project === project) {
            this._workbenchContext = null;
        }
    }

    /**
     * 项目级状态清理/迁移的唯一依赖装配入口。
     *
     * 删除/重命名/迁移入口过去各自手写 settings/runtime（Agent 删除甚至完全不传），
     * 导致统计、最近打开、缓存残留；统一从这里取，避免再次漏接。
     *
     * @returns 项目级状态服务依赖
     */
    getProjectScopedStateDeps(): ProjectScopedStateDeps {
        return {
            settings: {
                getProjectLastOpened: () => this.settings.projectLastOpened,
                setProjectLastOpened: (map) => { this.settings.projectLastOpened = map; },
                save: () => this.saveSettings(),
            },
            beforeDirectoryChange: async (oldProject) => {
                await StyleFingerprintLibrary.flushProject(oldProject);
            },
            runtime: {
                onDeleted: (project) => this.forgetProjectRuntime(project),
                onMigrated: (project) => this.forgetProjectRuntime(project),
                migrateWritingStats: async (oldProject, newProject) => {
                    await this._writingStats?.migrateProjectPath(oldProject, newProject);
                },
                removeWritingStats: async (project) => {
                    await this._writingStats?.removeProject(project);
                },
                // canon 考据向量以 `canon:<项目路径>` 虚拟书存在知识向量库里，不在项目目录内；
                // 删除/改名不清理会留下一份仍参与 RAG 的旧项目副本（跨项目串味）。
                // 改名只清旧 id：新 id 尚无索引，用户重新索引时会按新路径重建。
                forgetCanonVectors: async (project) => {
                    const store = this.knowledgeVectorStore;
                    if (!store) return;
                    await store.removeBook(canonBookIdFor(project)).catch(() => undefined);
                },
            },
        };
    }

    /**
     * 保存设置并返回结果（S3-8）。设置页保存密钥时用它判断是否需要提示「未保存」。
     *
     * @returns 保存结果（含因口令未解锁而未写入的密钥字段）
     */
    async saveSettingsWithOutcome(): Promise<SaveSettingsOutcome> {
        return this._settingsService.saveSettings();
    }

    /**
     * 模型/供应商变化后的统一刷新入口（保留旧方法名，调用方遍布设置/弹窗/引擎层）。
     * 旧版更新 Obsidian 状态栏浮窗；浮窗已移除，现在刷新四个主界面装配的快速切换器。
     */
    public updateStatusBarText(): void {
        refreshAllModelSwitchers();
    }

    // ─── 写作统计 / 桌面宠物 / 状态栏 ───
    /** 初始化统计台账：事件驱动增量更新，layout ready 后做一次全量补齐 */
    private async _initWritingStats(): Promise<void> {
        const service = this.engineRegistry.getOrNull<WritingStatsService>(ENGINE_NAMES.WRITING_STATS);
        this._writingStats = service ?? null;
        if (!service) return;
        service.setOnUpdated(() => this.refreshWritingSurfaces());

        const onChange = (file: unknown) => {
            if (file instanceof TFile) void this._writingStats?.handleFileChange(file);
        };
        this.registerEvent(this.app.vault.on('modify', onChange));
        this.registerEvent(this.app.vault.on('create', onChange));
        this.registerEvent(this.app.vault.on('delete', (file) => {
            this.engineRegistry?.invalidateRepositoryCachesByPath(file.path);
            if (file instanceof TFile) this._writingStats?.handleFileDelete(file.path);
        }));

        this.app.workspace.onLayoutReady(() => {
            void this._writingStats?.scan().then(() => this.refreshWritingSurfaces());
        });
        // 跨天刷新：0 点后「今日」要归零，不能等下次写盘
        this.registerInterval(window.setInterval(() => this.refreshWritingSurfaces(), 60_000));

        this._setupWordCountStatusBar();
        this.setWritingPetEnabled(this.settings.petEnabled !== false);
        this.refreshWritingSurfaces();
    }

    private _setupWordCountStatusBar(): void {
        if (Platform.isMobile) return;
        const el = this.addStatusBarItem();
        el.addClass('nw-wordcount-status');
        el.setAttribute('role', 'button');
        el.setAttribute('tabindex', '0');
        el.addEventListener('click', () => this.openWritingStats());
        el.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                this.openWritingStats();
            }
        });
        this._wordCountStatusEl = el;
    }

    /** 状态栏 / 宠物统一刷新入口（统计变更、定时器、设置改动都会走这里） */
    public refreshWritingSurfaces(): void {
        const summary = this._writingStats?.getReport().global;
        if (summary && this._wordCountStatusEl) {
            const show = this.settings.showWordCountInStatusBar !== false;
            this._wordCountStatusEl.setText(show ? `✍️ 今日 ${formatWords(summary.today)} 字` : '');
            this._wordCountStatusEl.toggleClass('nw-status-hidden', !show);
            this._wordCountStatusEl.setAttribute(
                'aria-label',
                `今日 ${formatWords(summary.today)} 字，本周 ${formatWords(summary.week)} 字，点击查看写作统计`,
            );
            this._wordCountStatusEl.setAttribute('title', '点击查看写作统计');
        }
        this._writingPet?.update();
    }

    public openWritingStats(): void {
        // 打开前扫一次增量，保证刚写完的章立刻反映在统计里
        void this._writingStats?.scan().then(() => this.refreshWritingSurfaces());
        new WritingStatsModal(this.app, this, 'day').open();
    }

    /**
     * 桌面宠物开关（设置页、命令、宠物自身关闭按钮共用）
     *
     * @param enabled - 是否启用
     */
    /**
     * 桌面宠物本机图片的运行时 data URL（settings 里只存元数据，图片本体在插件目录）。
     *
     * @returns data URL 或 null（内置形象/vault 图片时为 null）
     */
    public getPetImageRuntimeDataUrl(): string | null {
        return this._petImageDataUrl;
    }

    /**
     * 设置桌宠本机图片的运行时 data URL（不落 settings，避免 data.json 膨胀）。
     *
     * @param dataUrl - 图片 data URL 或 null
     */
    public setPetImageRuntimeDataUrl(dataUrl: string | null): void {
        this._petImageDataUrl = dataUrl ? String(dataUrl) : null;
    }

    /**
     * 启动时回读桌宠形象：
     * - settings 有 dataUrl（旧数据）→ 采用并迁移成「文件 + 元数据」，从 settings 去掉大字段；
     * - settings 只有元数据 → 从插件目录读回图片；
     * - settings 全丢 → 只要插件目录还有图就恢复。
     */
    private async hydratePetImage(): Promise<void> {
        const stored = normalizePetImageConfig((this.settings as { petImage?: unknown }).petImage);
        if (stored?.source === 'vault') {
            this._petImageDataUrl = null;
            return;
        }
        if (stored?.source === 'file') {
            // 旧数据：图在 settings 里 → 采用并迁移成「文件 + 元数据」
            if (stored.dataUrl) {
                this._petImageDataUrl = stored.dataUrl;
                const persisted = await savePetImageToDisk(this.app, stored.dataUrl, stored);
                if (persisted) {
                    (this.settings as { petImage?: unknown }).petImage = {
                        source: 'file',
                        cols: stored.cols,
                        rows: stored.rows,
                    };
                    void this.saveSettings();
                }
                return;
            }
            // 新数据：settings 只有元数据，图片本体从插件目录回读
            const fromDisk = await loadPetImageFromDisk(this.app);
            this._petImageDataUrl = fromDisk?.source === 'file' ? (fromDisk.dataUrl ?? null) : null;
            if (this._petImageDataUrl) {
                log.info('[小说工坊] 已从插件目录回读桌宠图片');
            } else {
                // 元数据还在但图片文件丢了：清掉元数据回到内置形象，避免设置页显示「已有图片」
                log.warn('[小说工坊] 桌宠图片元数据存在但插件目录图片缺失，恢复到内置形象');
                (this.settings as { petImage?: unknown }).petImage = null;
                void this.saveSettings();
            }
            return;
        }
        // settings 没有有效图片（被重置/丢失）：只要插件目录还有图就恢复
        const fromDisk = await loadPetImageFromDisk(this.app);
        if (fromDisk?.source === 'file' && fromDisk.dataUrl) {
            this._petImageDataUrl = fromDisk.dataUrl;
            (this.settings as { petImage?: unknown }).petImage = {
                source: 'file',
                cols: fromDisk.cols,
                rows: fromDisk.rows,
            };
            void this.saveSettings();
            log.info('[小说工坊] 已从插件目录恢复桌宠图片（settings 曾丢失）');
        }
    }

    /**
     * 应用桌宠自定义形象（设置页与外部调用共用单一入口）：
     * - 本机图片：图写插件目录，settings 只存元数据；
     * - vault 图片：settings 存路径；
     * - null：恢复内置形象并清磁盘图片。
     *
     * @param raw - 原始配置（可以是 settings 里的元数据 / 带 dataUrl 的新选择）
     * @returns ok=是否已成功应用；configured=生效的配置元数据
     * @example
     * ```ts
     * await plugin.applyPetImageConfig({ source: 'file', dataUrl, cols: 2, rows: 2 });
     * ```
     */
    public async applyPetImageConfig(raw: unknown): Promise<{ ok: boolean; configured: unknown }> {
        const config = normalizePetImageConfig(raw);
        const settings = this.settings as { petImage?: unknown };
        if (config?.source === 'file' && config.dataUrl) {
            const saved = await savePetImageToDisk(this.app, config.dataUrl, config);
            if (!saved) {
                // 2026-12-03 修真实缺陷：旧实现落盘失败只 log.warn，仍写 settings 元数据。
                // 于是元数据说「有一张 file 图片」，但插件目录里并没有文件——
                // 下次启动 hydratePetImage 读不回图片，用户看到的是「保存了但重载又没了」。
                // 现在落盘失败直接抛错，让设置页给出明确提示，并保持原有配置不变。
                throw new Error('pet image could not be written to the plugin folder');
            }
            this._petImageDataUrl = config.dataUrl;
            settings.petImage = { source: 'file', cols: config.cols, rows: config.rows };
        } else if (config?.source === 'vault') {
            this._petImageDataUrl = null;
            settings.petImage = { source: 'vault', path: config.path, cols: config.cols, rows: config.rows };
        } else if (!config) {
            this._petImageDataUrl = null;
            settings.petImage = null;
            await clearPetImageFromDisk(this.app);
        }
        await this.saveSettings();
        this.refreshWritingPet();
        return { ok: Boolean(config), configured: settings.petImage ?? null };
    }

    /**
     * 清除桌宠自定义形象（恢复内置形象）：同时清内存、settings 元数据与磁盘图片。
     */
    public async clearPetImage(): Promise<void> {
        this._petImageDataUrl = null;
        (this.settings as { petImage?: unknown }).petImage = null;
        await clearPetImageFromDisk(this.app);
        // 元数据必须一起落盘：只清内存会让下次启动仍认为「有一张图片」而图片已不存在
        await this.saveSettings();
        this.refreshWritingPet();
    }

    /**
     * 重新挂载桌面宠物（形象/配置变更后调用）。
     */
    public refreshWritingPet(): void {
        if (!this._writingPet) return;
        this._writingPet.destroy();
        this._writingPet = null;
        this.setWritingPetEnabled(this.settings.petEnabled !== false);
    }

    public setWritingPetEnabled(enabled: boolean): void {
        this.settings.petEnabled = enabled;
        if (!enabled || Platform.isMobile) {
            this._writingPet?.destroy();
            this._writingPet = null;
            return;
        }
        if (!this._writingPet) {
            this._writingPet = new WritingPet({
                plugin: this,
                getSummary: () => this._writingStats?.getReport().global ?? null,
                getTarget: () => Number(this.settings.dailyWordTarget) || 0,
                openStats: () => this.openWritingStats(),
                openUsage: () => this.openUsageLedger(),
                // 无自定义图片时点击占位块 / 右键「自定义形象」→ 直接定位到外观页
                // （桌宠设置在「外观设置」页的写作统计与桌宠分区）。
                openPetImageSettings: () => this.openSettingsTab('appearance'),
                hide: () => {
                    this.setWritingPetEnabled(false);
                    void this.saveSettings();
                },
            });
        }
        this._writingPet.mount();
        this._writingPet.update();
    }

    public toggleWritingPet(): void {
        const next = this.settings.petEnabled === false;
        this.setWritingPetEnabled(next);
        void this.saveSettings();
        new Notice(next ? '🐾 桌面宠物已开启（可拖动）' : '🐾 桌面宠物已隐藏（设置 → 外观可重新开启）');
    }

    // ─── 提供商管理（委托至 core/provider-manager）───
    public getCurrentProviderId(): string | null { return this._providerManager.getCurrentProviderId(); }
    public switchProviderByEndpoint(endpoint: string): boolean { return this._providerManager.switchByEndpoint(endpoint); }
    public resolveModelLimits(modelName: string, endpoint?: string) { return this._providerManager.resolveModelLimits(modelName, endpoint); }
    public updateModelLimitsFromModel(modelName: string): void { this._providerManager.updateModelLimits(modelName); }
    public setCurrentModelOverride(field: 'maxContext' | 'maxOutput', value: number): void {
        this._providerManager.setModelOverride(this.getCurrentProviderId() || 'unknown', this.settings.defaultModel, field, value);
    }
    /**
     * 按「指定渠道 + 指定模型」写上限覆盖。
     *
     * 旧实现固定写「当前渠道 + settings.defaultModel」，在非当前渠道的设置页里
     * 改上限会静默写到别的渠道，切过去也不生效。
     *
     * @param providerId - 渠道 id
     * @param model - 模型 id
     * @param field - maxContext | maxOutput
     * @param value - 新值
     */
    public setProviderModelOverride(providerId: string, model: string, field: 'maxContext' | 'maxOutput', value: number): void {
        this._providerManager.setModelOverride(providerId, model, field, value);
    }
    /**
     * 清除指定渠道/模型的上限覆盖，回到自动识别。
     *
     * @param providerId - 渠道 id
     * @param model - 模型 id
     * @param field - maxContext | maxOutput
     */
    public clearProviderModelOverride(providerId: string, model: string, field: 'maxContext' | 'maxOutput'): void {
        this._providerManager.clearModelOverride(providerId, model, field);
    }
    /**
     * 读取指定渠道/模型的覆盖值（与运行时同源，避免 UI 与请求读不同 key）。
     *
     * @param providerId - 渠道 id
     * @param model - 模型 id
     * @returns 覆盖值与所在端点 key；未命中 undefined
     */
    public getProviderModelOverride(providerId: string, model: string) {
        return this._providerManager.getModelOverride(providerId, model);
    }
    public addCustomProvider(name: string, endpoint: string, models: string[], maxContext: number, maxOutput: number, apiKey: string, apiFormat?: CustomProvider['apiFormat']): string | null {
        return this._providerManager.addCustom(name, endpoint, models, maxContext, maxOutput, apiKey, apiFormat);
    }
    public deleteCustomProvider(id: string): boolean { return this._providerManager.deleteCustom(id); }
    public getAllProviders() { return this._providerManager.getAllProviders(); }
    /** 只返回允许出现在其他模块（快切/工作台/协同）的供应商 */
    public getEnabledProviders() { return this._providerManager.getEnabledProviders(); }
    /** 供应商是否允许出现在其他模块（不代表当前使用中） */
    public isProviderEnabled(id: string): boolean { return this._providerManager.isProviderEnabled(id); }
    /** 切换供应商在其它模块的显示 */
    public setProviderEnabled(id: string, enabled: boolean): boolean { return this._providerManager.setProviderEnabled(id, enabled); }
    /** 读该渠道的全局模型分配 */
    public getProviderAssignment(id: string) { return this._providerManager.getProviderAssignment(id); }
    /** 保存该渠道的全局模型分配 */
    public setProviderAssignment(id: string, assignment: { defaultModel: string; flashModel: string; proModel: string }): void {
        this._providerManager.setProviderAssignment(id, assignment);
    }
    /** 该渠道思考强度的自动识别结果 */
    public getThinkingCapability(id: string, model?: string) { return this._providerManager.getThinkingCapability(id, model); }
    /** 读/写该渠道思考强度 */
    public getProviderThinking(id: string) { return this._providerManager.getProviderThinking(id); }
    public setProviderThinking(id: string, thinking: { mode?: 'auto' | 'off' | 'on' | 'deep'; budget?: number }): void {
        this._providerManager.setProviderThinking(id, thinking);
    }
    public setHidden(id: string, hidden: boolean): boolean { return this._providerManager.setHidden(id, hidden); }
    /**
     * 删除自定义供应商（与「隐藏预设」区分：自定义项真删，预设可恢复）
     *
     * @param id - 标识
     */
    public removeCustomProvider(id: string): boolean { return this._providerManager.removeCustomProvider(id); }
    /**
     * 解锁前校验口令（没有密文时直接通过）
     *
     * @param password - 口令
     * @returns 是否成功
     */
    public async verifySettingsPassword(password: string): Promise<boolean> {
        const service = this.getSettingsService?.() as { canDecryptStoredSecret?: (pw: string) => Promise<boolean> } | null;
        if (!service?.canDecryptStoredSecret) return true;
        return service.canDecryptStoredSecret(password);
    }
    public restoreDefaultProviders(): void { this._providerManager.restoreDefaultProviders(); }
    public updateProvider(id: string, updates: Partial<CustomProvider>): boolean { return this._providerManager.updateProvider(id, updates); }
    // 以下四个是 plugin-api 的兼容入口（外部脚本可能仍在调用），内部直接走非废弃实现。
    public hidePreset(presetId: string): boolean { return this._providerManager.setHidden(presetId, true); }
    public restorePreset(presetId: string): boolean { return this._providerManager.setHidden(presetId, false); }
    public restoreAllPresets(): void { this._providerManager.restoreDefaultProviders(); }
    public savePresetOverride(presetId: string, name: string, endpoint: string, models: string[], maxContext: number, maxOutput: number): boolean {
        return this._providerManager.updateProvider(presetId, { name, endpoint, models: [...models], maxContext, maxOutput });
    }

    /**
     * 快速切换入口（命令面板 + 快捷工具「切换 AI 提供商」共用）：
     * 两级菜单 —— 第一级选 API 供应商，第二级选该供应商下的模型 ID。
     */
    public openProviderSwitcher(): void {
        openModelSwitcherMenu(this);
    }

    public refreshFullWriterContextPanel(): void {
        this.app.workspace.trigger('novel-writer:refresh-context-panel', {});
    }

    get aiEngine(): AIEngine {
        return this.engineRegistry.get(ENGINE_NAMES.AI_ENGINE);
    }

    get coWriterEngine(): CoWriterEngine {
        return this.engineRegistry.get(ENGINE_NAMES.CO_WRITER_ENGINE);
    }

    /** 公开访问器 — 供 Modal / UI 组件依赖注入使用 */
    public get foreshadowManager(): ForeshadowManager { return this._foreshadowManager; }
    public get reviewAgent(): ReviewAgent { return this._reviewAgent; }

    /**
     * 分析报告引擎（懒加载，首次访问时由注册表创建）
     *
      * @returns AnalysisReportEngine 实例
     */
    get analysisReportEngine(): AnalysisReportEngine {
        return this.engineRegistry.get(ENGINE_NAMES.ANALYSIS_REPORT_ENGINE);
    }

    get cacheManager(): PluginCacheManager {
        if (!this._cacheManager) {
            throw new Error('cacheManager not initialized');
        }
        return this._cacheManager;
    }

    /**
     * 打开本插件的设置页。
     * Obsidian 未提供公开 API，只能用内部的 `app.setting`；不可用时退回提示用户手动进入。
     * @returns 是否成功
     */
    openPluginSettings(): boolean {
        const appSetting = (this.app as unknown as {
            setting?: { open(): void; openTabById(id: string): void };
        }).setting;
        try {
            if (appSetting?.openTabById) {
                appSetting.open();
                appSetting.openTabById(this.manifest.id);
                return true;
            }
        } catch (e) {
            log.warn('[小说工坊] 打开设置页失败:', e);
        }
        new Notice('请在「设置 → 第三方插件 → 小说工坊 AI」中打开插件设置', 6000);
        return false;
    }

    executeCommand(commandId: string): boolean {
        // 快捷工具/侧栏/其他 UI 都走这里，不能只依赖命令面板的 guardExecute。
        const kind = actionKind(commandId);
        const denyReason = readOnlyCommandDenyReason(this.settings, kind);
        if (denyReason) {
            new Notice(denyReason, 5000);
            return false;
        }
        // 使用内置的 Registry（函数指针）替代 Obsidian 字符串 ID 路由
        if (this.registry.has(commandId)) {
            this.registry.execute(commandId).catch(err => {
                log.error('[小说工坊] Registry 执行失败:', err);
                // 命令失败必须可见：旧实现只写控制台，用户表现为「点了没反应」
                new Notice(`命令执行失败：${err instanceof Error ? err.message : String(err)}`, 8000);
            });
            return true;
        }
        // 临时兼容桥：registry 中不存在时 fallback 到 Obsidian 命令系统
        log.warn('[小说工坊] 命令 ' + commandId + ' 未在 Registry 注册，fallback 到 Obsidian 路由');
        return executeObsidianCommand(this.app, commandId);
    }

    /**
     * 最近的长流程执行记录（诊断/E2E/Agent 端口共用；新→旧）
     *
     * @param limit - 上限
     * @returns 结果数组
     */
    getExecutionLedgerRecords(limit = 20): Array<Record<string, unknown>> {
        return getExecutionLedger().getRecent(limit) as unknown as Array<Record<string, unknown>>;
    }

    /**
     * 可等待的命令执行（Agent 长流程用）。
     *
     * executeCommand 是 fire-and-forget（UI 点击不需要等），Agent 却必须知道
     * 「派发成功还是立刻抛错」。这里对 registry 命令 await 真实完成，
     * 未注册的命令仍走 Obsidian 路由（同步派发，无法等待）。
     * @param commandId - 命令ID
     * @returns 是否成功
     */
    async executeCommandAsync(commandId: string, project?: string): Promise<boolean> {
        // 桌宠：长命令运行期间显示「思考/执行中」，结束后恢复
        markPetActivity('thinking', 120000);
        try {
            return await this.executeCommandAsyncInner(commandId, project);
        } finally {
            clearPetActivity('thinking');
        }
    }

    private async executeCommandAsyncInner(commandId: string, project?: string): Promise<boolean> {
        // 与同步路由同一判定：Agent/长流程不能成为只读模式的旁路。
        const denyReason = readOnlyCommandDenyReason(this.settings, actionKind(commandId));
        if (denyReason) {
            new Notice(denyReason, 5000);
            return false;
        }
        // S3-7（安全 r3）：Agent 显式指定目标项目时，执行期间把它作为工作台上下文，
        // 避免命令层回退到「活动文件/界面当前项目」而作用到另一个项目。
        const target = String(project || '').trim();
        const previous = this._workbenchContext;
        if (target) {
            this._workbenchContext = { ...(previous || {}) as WorkbenchChapterContext, project: target };
        }
        try {
            if (this.registry.has(commandId)) {
                try {
                    await this.registry.execute(commandId);
                    return true;
                } catch (err) {
                    log.error('[小说工坊] Registry 执行失败:', err);
                    return false;
                }
            }
            log.warn('[小说工坊] 命令 ' + commandId + ' 未在 Registry 注册，fallback 到 Obsidian 路由');
            return executeObsidianCommand(this.app, commandId);
        } finally {
            if (target) this._workbenchContext = previous;
        }
    }


    // ─── 自适应防抖管理器 ───

    private _debounceManager = new AdaptiveDebounceManager({ debug: false });
    private _settingsWriter = new SerializedWriter({ debug: false });
    private _cacheManager: PluginCacheManager | null = null;

    // ─── 设置持久化 debounce ───

    private scheduleOverrideSave(): void {
        this._debounceManager.debounceFixed('override-save', () => {
            this.saveSettings().catch(e => log.warn('[小说工坊] 模型覆盖保存失败:', e));
        }, 500);
    }

    // ─── 正文文件变更监听与实体状态重检 ───

    /** 正文重检去重：同一路径 + 同一内容哈希只跑一次（协同 2s 自动保存会反复触发） */
    private _entityRecheckGate = new EntityRecheckGate();
    /** 实体检测失败提示只弹一次（离线时避免每个文件一条 Notice） */
    private _entityRecheckNoticeShown = false;
    /** 每个正文路径的在途实体重检；新编辑到来时取消上一轮，避免排队抢本地模型 */
    private _entityRecheckAbort = new Map<string, AbortController>();

    private handleBodyFileModify(file: TFile): void {
        const path = file.path;
        // 桌宠：正文被编辑/自动保存 → 「写作中」状态（8 秒 TTL，随编辑持续续期）
        markPetActivity('writing', 8000);
        this._debounceManager.debounceFixed(`body-modify:${path}`, () => {
            const previous = this._entityRecheckAbort.get(path);
            previous?.abort();
            const controller = new AbortController();
            this._entityRecheckAbort.set(path, controller);
            this.runEntityStateRecheck(file, controller.signal)
                .catch(e => log.warn('[小说工坊] 正文编辑实体状态重检失败:', e))
                .finally(() => {
                    if (this._entityRecheckAbort.get(path) === controller) {
                        this._entityRecheckAbort.delete(path);
                    }
                });
        }, 3000);
    }

    private async runEntityStateRecheck(file: TFile, signal?: AbortSignal): Promise<void> {
        try {
            // 正文可能被重命名为「第N章_标题_正文.md」，正则必须覆盖标题段
            const pathMatch = file.path.match(/^([^/]+\/[^/]+)\/03-大纲与章节\/正文\/第(\d+)卷\/第(\d+)章[^/]*_正文\.md$/);
            if (!pathMatch) return;

            const project = pathMatch[1];
            parseInt(pathMatch[2], 10);
            const chapN = parseInt(pathMatch[3], 10);

            const content = await this.app.vault.read(file);
            if (!content || content.length < 50) return;

            // P1-16 + W-7（2026-11-10 审计）：哈希没变跳过之外，叠加每路径冷却窗口——
            // 连续写作时内容每 2s 都在变，旧实现每次停顿都发一次 AI 实体检测（无冷却）
            const hash = `${content.length}:${content.slice(-120)}`;
            if (!this._entityRecheckGate.shouldRun(file.path, hash)) return;

            const manager = new EntityStateManager({
                app: this.app,
                plugin: this,
                aiEngine: this.aiEngine,
            });

            const changes = await manager.detectStateChanges(
                content,
                project,
                chapN,
                `第${chapN}章`,
                { callOptions: { signal, allowKeyPrompt: false } },
            );
            if (signal?.aborted) return;

            if (changes.length > 0) {
                const outcome = await manager.applyStateChanges(project, changes, chapN, `第${chapN}章`);
                await manager.updateInvolvedEntities(project, file.path, content);
                // AR35：检测六类、实际只写人物，日志必须按真实写入/跳过数报
                const skipped = outcome.unmatchedCharacters.length + outcome.unsupported.length;
                log.info(`[小说工坊] 正文手动编辑触发实体状态更新: 写入 ${outcome.applied.length} 项，跳过 ${skipped} 项（未匹配人物卡或非人物类型）`);
            }
        } catch (e) {
            log.warn('[小说工坊] 实体状态自动重检异常:', e);
        }
    }

    // ─── 主题变量注入（委托至 core/theme-manager）───
    public injectThemeVariables(): void { this._themeManager.injectThemeVariables(); }
    public injectLayoutVariables(): void { this._themeManager.injectLayoutVariables(); }

    openChapterInFullWriter(project: string, chapterPath: string) {
        // Open the full writer view with this chapter
        void this.activateFullWriterView(project, chapterPath);
    }

    async activateFullWriterView(project: string, chapterPath?: string) {
        // Find or create full writer workspace leaf
        const { workspace } = this.app;
        const leaves = workspace.getLeavesOfType('novel-writer-full-writer');
        let leaf = leaves[0];
        if (!leaf) {
            try {
                leaf = workspace.getLeaf('tab');
            } catch (e) {
                log.warn('[main] getLeaf(tab) 失败，回退到已有 leaf:', e);
            }
            if (!leaf) {
                // 完全回退，创建新的 leaf
                log.warn('[main] 无法获取 workspace leaf，跳过面板创建');
                new Notice('⚠️ 工作台面板创建失败，请检查侧边栏是否已打开', 5000);
                return;
            }
            try {
                await leaf.setViewState({ type: 'novel-writer-full-writer', active: true });
            } catch (e) {
                log.error('[main] setViewState 失败:', e);
                new Notice('⚠️ 工作台面板激活失败，请重试', 5000);
                return;
            }
        }
        if (!leaf) {
            new Notice('⚠️ 工作台面板创建失败', 5000);
            return;
        }
        revealLeafCompat(workspace, leaf);
        
        if (chapterPath && leaf?.view) {
            const view = leaf.view;
            if (view instanceof FullWriterView) {
                await view.openChapterByPath(project, chapterPath);
            } else {
                log.warn('[小说工坊] 工作台视图类型不匹配，跳过章节自动定位');
            }
        }
    }

    // ─── 版本管理 ───

    /**
     * 处理版本管理相关逻辑：
     * 1. 静默检查更新（如果启用）
     * 2. 首次安装欢迎引导
     * 3. 版本升级时显示更新内容
     * 4. 数据迁移验证和备份
     */
    private handleVersionManagement(): void {
        const currentVersion = PLUGIN_VERSION || '4.5.1';
        const cacheManager = this._cacheManager;
        if (!cacheManager) return;

        const lastVersion = cacheManager.getLastRunVersion();
        const isFirstInstall = !lastVersion;

        // 备份设置（版本升级时）
        if (lastVersion && lastVersion !== currentVersion) {
            try {
                // 备份只用于「对比旧配置」，绝不能带密钥：脱敏后再落 cache.json
                const settingsCopy = redactSecrets(JSON.parse(JSON.stringify(this.settings)));
                cacheManager.setSettingsBackup({
                    version: lastVersion,
                    timestamp: new Date().toISOString(),
                    settings: settingsCopy,
                });
                log.info(`[版本管理] 已备份 v${lastVersion} 的设置`);
            } catch (e) {
                log.warn('[版本管理] 设置备份失败:', e);
                new Notice('⚠️ 设置备份失败，请查看控制台', 5000);
            }
        }

        // 更新上次运行版本
        cacheManager.setLastRunVersion(currentVersion);
        // 升级后旧 updateLastResult 可能仍记录旧 currentVersion；读取一次会按当前版本纠正并回写。
        try {
            const updateChecker = this.engineRegistry.getOrNull(ENGINE_NAMES.UPDATE_CHECKER);
            updateChecker?.getLastCheckResult?.();
        } catch (e) {
            log.warn('[版本管理] 更新缓存版本纠正失败:', e);
        }

        // 首次安装：直接进入「3 分钟引导」（市场下载后打开即可用，不停在欢迎弹窗）
        if (isFirstInstall) {
            this.scheduleFirstRunGuide();
            return;
        }

        // 版本升级时：大版本更新显示更新内容
        if (lastVersion && compareVersions(currentVersion, lastVersion) > 0) {
            const isMajor = isMajorUpdate(lastVersion, currentVersion);
            if (isMajor) {
                const majorTimer = window.setTimeout(() => {
                    if (this._isUnloaded) return;
                    this.showWelcomeModal(false);
                }, 1000);
                this.register(() => window.clearTimeout(majorTimer));
            }
        }

        // 升级场景兜底：还没完成引导且一个作品都没有 → 也自动进引导（只弹一次）
        this.scheduleFirstRunGuide();

        // 静默检查更新（后台执行，不阻塞）
        if (this.settings.autoCheckUpdates) {
            const updateTimer = window.setTimeout(() => {
                if (this._isUnloaded) return;
                void this.silentCheckForUpdates();
            }, 3000);
            this.register(() => window.clearTimeout(updateTimer));
        }
    }

    /** 静默检查更新（后台运行，不打扰用户） */
    private async silentCheckForUpdates(): Promise<void> {
        try {
            const updateChecker = this.engineRegistry.getOrNull(ENGINE_NAMES.UPDATE_CHECKER);
            if (!updateChecker) return;

            if (!updateChecker.shouldCheck()) return;

            log.info('[版本管理] 正在后台检查更新...');
            const result = await updateChecker.checkForUpdates(false);

            if (result.hasUpdate && result.latestVersion) {
                log.info(`[版本管理] 发现新版本: v${result.latestVersion}`);
            } else if (result.error) {
                log.warn('[版本管理] 更新检查失败:', result.error);
            } else {
                log.info('[版本管理] 已是最新版本');
            }
        } catch (e) {
            log.warn('[版本管理] 静默检查更新异常:', e);
        }
    }

    /** 调度首启引导：延迟 800ms 弹（避开 Obsidian 启动布局与其它启动弹窗） */
    private scheduleFirstRunGuide(): void {
        const timer = window.setTimeout(() => {
            if (this._isUnloaded) return;
            void this.openFirstRunGuideIfNeeded();
        }, 800);
        this.register(() => window.clearTimeout(timer));
    }

    /**
     * 首装即用：补齐模板目录（用户无需手动建文件夹）后直接打开引导页。
     *
     * 只在「首次安装 / 从未完成引导且无作品 / 尚未自动弹过」时执行一次；
     * 弹过后写 cache.welcomed=true，避免每次启动打扰；用户仍可从命令面板重开。
     */
    private async openFirstRunGuideIfNeeded(): Promise<void> {
        const cacheManager = this._cacheManager;
        if (!cacheManager) return;
        const should = shouldAutoOpenFirstRunGuide({
            hasLastRunVersion: Boolean(cacheManager.getLastRunVersion()),
            firstRunComplete: this.settings.firstRunComplete === true,
            projectCount: listProjectIds(this.app).length,
            guideShownBefore: cacheManager.hasWelcomed(),
        });
        if (!should) return;
        // 先自举模板目录：引导第 4 步「导入示例项目」与新项目创建都依赖它，
        // 用户不需要自己去建「元文件」等文件夹（失败不阻断引导，只记日志）。
        if (this.settings.templateScaffoldOnStartup !== false) {
            try {
                const scaffold = await ensureTemplateScaffold(this.app);
                if (scaffold.created > 0) {
                    log.info('[小说工坊] 首启模板目录已自动初始化:', scaffold);
                }
            } catch (error) { // silent-ok: 模板自举失败不阻断引导（引导内导入示例项目会再兜底）
                log.warn('[小说工坊] 首启模板目录初始化失败:', error);
            }
        }
        cacheManager.setWelcomed(true);
        this.openOnboarding();
    }

    /** 显示欢迎/更新模态框 */
    private showWelcomeModal(isNewInstall: boolean): void {
        const cacheManager = this._cacheManager;
        if (!cacheManager) return;

        const modal = new WelcomeModal(this.app, {
            currentVersion: PLUGIN_VERSION || '4.5.1',
            isNewInstall,
            onOpenSettings: () => {
                this.openPluginSettings();
            },
            onStartWriting: () => {
                void this.openFullWriterView();
            },
            onStartOnboarding: () => {
                this.openOnboarding();
            },
            onChangelog: () => {
                new ChangelogModal(this.app, {
                    highlightVersion: PLUGIN_VERSION || '4.9.0',
                    showWelcomeMessage: isNewInstall,
                }).open();
            },
            onDontShowAgain: () => {
                cacheManager.setWelcomed(true);
            },
        });
        modal.open();
    }

    /**
     * 打开更新日志模态框
     *
     * @param highlightVersion - 高亮版本
     */
    public openChangelog(highlightVersion?: string): void {
        new ChangelogModal(this.app, {
            highlightVersion,
        }).open();
    }

    /**
     * 插件卸载入口：销毁宠物/统计/调度器等持有资源，避免重载后重复实例与定时器泄漏。
     *
     * P1-4：Obsidian 不会 await 本方法，卸载窗口有限，因此异步清理按
     * 「flush → disposeAll」顺序在限时窗口内尽力完成（withUnloadDeadline）；
     * 超时或失败只告警不抛出，卸载流程永不失败。
     */
    onunload(): void {
        // Obsidian 不 await 本方法；异步清理体自行兜住异常，宿主的 void 契约据此满足。
        void this.runUnloadCleanup();
    }

    private async runUnloadCleanup(): Promise<void> {
        // L2-1：先进入卸载态，启动期 timer/onLayoutReady 回调据此短路；
        // onClose 内继续登记的保存仍允许 track，由下方 drain 有界等待。
        this._isUnloaded = true;
        this._unloadBarrier.close();
        // F-2（2026-11-10 生命周期审计）：abort 全部在途实体重检——unload 后
        // detectStateChanges 的写盘路径（applyStateChanges）必须被 signal 拦截
        for (const controller of this._entityRecheckAbort.values()) {
            controller.abort();
        }
        this._entityRecheckAbort.clear();
        // F-1（同审计）：清掉结算后防抖的图谱校验定时器，避免 unload 后
        // runGraphValidation 仍读全库并写诊断文件
        cancelScheduledGraphValidations();
        // 清理拆解调度器资源（定时器、看门狗、事件监听器）
        this._writingPet?.destroy();
        this._writingPet = null;
        this._writingStats?.dispose();
        this._wordCountStatusEl = null;
        this.deconstructionScheduler?.destroy();
        // 清理防抖管理器
        this._debounceManager.dispose();
        // P1-4：冲刷各串行写队列，从 fire-and-forget 改为在 2s 卸载窗口内 await。
        // settingsWriter 改用 dispose()（flush+reset 原子收尾）替代 flush().catch；
        // 知识库 / 批量导入管理器持有 SerializedWriter、指纹库为静态队列，
        // 不在这里 flush，卸载瞬间的最后一批索引/书籍元数据会丢。
        // allSettled 保证单个失败不拖累其他；flush 在 disposeAll 之前顺序完成，不再竞争。
        try {
            await this.withUnloadDeadline(2000, Promise.allSettled([
                this._settingsWriter.dispose(),
                this.knowledgeBaseManager?.flush(),
                this.batchImportManager?.flush(),
                StyleFingerprintLibrary.flushAll(),
            ]));
        } catch (e) {
            log.warn('[小说工坊] 卸载时冲刷设置/知识库/批量导入写队列失败:', e);
        }
        // 清理缓存管理器
        this._cacheManager?.dispose();
        // 内存响应缓存与规则单例持有 App/整章文本，卸载时不能留给下一次热重载
        getPromptCache().clear();
        RulesService.resetInstance();
        // 2026-11-28 修真实缺陷：`GenreConfigRegistry.registerCustomConfig` 只 set 不删，
        // `genre-detector` 在 LLM 识别出新题材时**生产路径**就会写入。而
        // `resetInstance` 定义了却从不被调用（grep main.ts 为 0）——热重载/切 vault
        // 后，A vault 的 LLM 自创 genreId 会留在 B vault，污染 getGenreConfig 的回退。
        GenreConfigRegistry.resetInstance();
        // 2026-11-28：共享向量 provider 含 baseUrl/apiKey，且热重载后新实例会
        // setSharedEmbeddingProvider 覆盖——但卸载时不清，旧引用（连同凭据）会
        // 一直留在模块级变量里。clear 在 engine-registry 之外只有测试调用过。
        clearSharedEmbeddingProvider();
        // P0-14/16 + O-3: 不向 localStorage 保存恢复状态。
        // 热重载交接由按钮 handler 写入 sessionStorage（10 分钟 TTL、读取即删），
        // 新实例 onload 消费一次；Obsidian 正常关闭→启动时 sessionStorage 已随窗口清空，
        // 因此不会有跨会话残留，工作台默认不打开。
        for (const key of LEGACY_STORAGE_KEYS) window.localStorage.removeItem(key);
        // v5.5: 卸载时关闭分离式浮窗（监控面板A/B + 协同写作视图叶子），避免残留空叶子。
        this.workspaceManager?.closeAll();
        // v4.79.0（交叉审计）：主视图 leaf 同样摘除。此前只处理浮窗，禁用/热重载后
        // 7 个主视图会留下空白页签并写回工作区布局（官方样例插件同做法）。
        detachPluginLeaves(this.app.workspace, [
            VIEW_TYPE_HOME,
            FULL_WRITER_VIEW_TYPE,
            VIEW_TYPE_CO_WRITE,
            VIEW_TYPE_KNOWLEDGE_BASE,
            VIEW_TYPE_AGENT_WORKBENCH,
            VIEW_TYPE_WRITING_FINGERPRINT,
            VIEW_TYPE_PROJECT_SIDE_PANEL,
            // 2027-01-01 修：注册了 10 个主视图但卸载只摘了 7 个——
            // 漏 MEMORY_GRAPH / PLANNING_CANVAS / READER_PREVIEW，热重载后残留空白页签。
            MEMORY_GRAPH_VIEW_TYPE,
            PLANNING_CANVAS_VIEW_TYPE,
            VIEW_TYPE_READER_PREVIEW,
        ]);
        // L2-1：detach 只触发 onClose，不 await 其 Promise；在 disposeAll 之前
        // 有界等待协同正文保存/Agent 会话 flush，避免旧快照在新实例启动后覆盖。
        try {
            const drained = await this._unloadBarrier.drain(2500);
            if (!drained) {
                log.warn('[小说工坊] 卸载时有视图保存超过 2.5s，已放弃等待（旧实例写入可能迟到）');
            }
        } catch (e) {
            log.warn('[小说工坊] 卸载等待视图保存失败:', e);
        }
        // 2026-10-28: 状态栏浮窗已移除，其点击监听清理随之删除；快速切换器由各视图自行销毁。
        // 注销降级事件 sink
        if (this._degradationSinkUnregister) {
            this._degradationSinkUnregister();
            this._degradationSinkUnregister = null;
        }
        // 清理所有注入的样式标签（匹配 novel-writer 前缀）
        const allStyles = document.querySelectorAll('style[id^="novel-writer-"]');
        allStyles.forEach(el => el.remove());
        // P1-4：注销全部自定义 FontFace（同步清理），避免热重载后 document.fonts 残留重复字体；
        // settings.customFonts 清单保留，下次启动 registerAllCustomFonts 可恢复。
        unregisterAllCustomFonts();
        // M3-2：popout 文档登记表是模块单例，卸载时清空，避免热重载后残留旧窗口引用
        clearDocumentScopes();
        // M1（技术审计）：释放 EngineRegistry 全部实例（含 HeavyTaskWorkerManager 的 Worker 池、
        // ThemeManager 注入的样式标签与 --nw-* 布局变量等）。
        // 此前 disposeAll 生产代码零调用，插件卸载/禁用后 Worker 与重资源残留。
        // disposeAll 按依赖逆序逐个释放，单个失败不影响其他；同步清理在前，故置于末尾。
        // P1-4：改为在 3s 卸载窗口内 await，且位于写队列 flush 之后，不再与 flush 竞争。
        try {
            await this.withUnloadDeadline(3000, this.engineRegistry?.disposeAll() ?? Promise.resolve());
        } catch (e) {
            log.warn('[小说工坊] 卸载时释放引擎实例失败:', e);
        }
        disposeInlineWorkerUrls();
        log.info('Novel Writer AI plugin unloaded');
    }

    /**
     * 在限时窗口内等待卸载清理任务完成（P1-4）。
     *
     * Obsidian 卸载插件时不 await onunload，宿主可能在任意时刻回收资源，
     * 异步清理只能在有限窗口内「尽力而为」：任务超时或失败均只告警，
     * 不向上抛错，由调用方继续执行后续清理步骤。
     *
     * @param ms - 最长等待毫秒数
     * @param task - 卸载清理任务
     */
    private async withUnloadDeadline<T>(ms: number, task: Promise<T>): Promise<void> {
        let timer: number | undefined;
        let timedOut = false;
        try {
            // 预挂 no-op catch：超时放弃等待后，task 迟到的 rejection 不能变成 unhandled
            void task.catch(() => undefined);
            await Promise.race([
                task,
                new Promise<void>(resolve => {
                    timer = window.setTimeout(() => {
                        timedOut = true;
                        resolve();
                    }, ms);
                }),
            ]);
        } catch (e) {
            // 卸载窗口有限：清理失败只告警，不让 onunload 抛错
            log.warn(`[小说工坊] 卸载清理任务失败（卸载窗口有限，忽略后继续）:`, e);
            return;
        } finally {
            if (timer !== undefined) window.clearTimeout(timer);
        }
        if (timedOut) {
            log.warn(`[小说工坊] 卸载清理任务超过 ${ms}ms 窗口仍未完成（卸载窗口有限，放弃等待继续）`);
        }
    }
}


