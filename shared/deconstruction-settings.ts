/**
 * deconstruction-settings.ts — 拆解引擎的维度类型与默认配置
 *
 * 为什么放在 shared：core/settings-service 生成 DEFAULT_SETTINGS 时需要默认值，
 * engine/deconstruction-scheduler、ui 设置面板、main 再导出也都要用。
 * 常量与类型零运行时依赖，放 engine 会让 core 产生一条 core → engine 反向边。
 */

import { hasMessage, t } from '@/i18n';

/**
 * 拆解维度标识（八维）。
 */
export type BreakdownDimension = 'style' | 'rhythm' | 'technique' | 'structure' | 'character' | 'foreshadow' | 'commercial' | 'readability';

/**
 * DeconstructionQualityLevel 类型定义。
 */
export type DeconstructionQualityLevel = 'fast' | 'standard' | 'deep';

/**
 * DeconstructionEngineSettings 类型定义。
 */
export interface DeconstructionEngineSettings {
    defaultQualityLevel: 'fast' | 'standard' | 'deep';
    enableAutoUpgrade: boolean;
    enabledDimensions: BreakdownDimension[];
    includeCommercial: boolean;
    includeReadability: boolean;
    /**
     * 是否启用朱雀人味检测（2026-11-25）。
     *
     * **默认关闭**：它会消耗 EdgeOne Makers 额度（每月 50 万 tokens）。
     * 开启后拆解多一个「朱雀人味检测」维度，返回真实的人工率占比。
     *
     * 为什么值得开：其余 8 个维度都是本地统计代理指标，
     * 与朱雀人工率的相关性弱（长句 r=0.150）。只有朱雀自己给的分才可信。
     */
    includeZhuque: boolean;
    /** 朱雀单次检测的最大字符数（超出截断，省额度） */
    zhuqueMaxChars: number;
    vectorEnabled: boolean;
    vectorModel: string;
    vectorCacheSize: number;
    vectorBatchSize: number;
    llmEnabled: boolean;
    llmModel: string;
    /**
     * LLM 增强所用模型的**供应商 id**（AR77 缺陷 154）。
     *
     * ## 为什么必须存
     *
     * 设置页的模型选择器是按供应商分组的，同一个模型名可能在多个供应商下都有
     * （实测库里的 `deepseek-flash` 同时存在于 deepseek 官网 / 日日新 / SenseNova /
     * opencode 四家）。旧实现只存 `llmModel`，解析时用
     * `providers.find(p => p.models.includes(model))` 反查——永远命中第一个，
     * 于是用户在下拉里选「日日新 / deepseek-flash」，请求实际打到 DeepSeek 官网。
     *
     * 存了 providerId 后，解析优先按 id 精确匹配；为空时回退到旧的反查逻辑
     * （旧 data.json 没有这个字段，不能因此失效）。
     */
    llmProviderId?: string;
    maxConcurrency: number;
    textSampleLimit: number;
    dimensionConcurrency: number;
    sampleMode?: boolean;
    /**
     * 参考书籍来源目录（vault 相对路径）。AR77 缺陷 132/133 的根本解法。
     *
     * ## 为什么需要
     *
     * 「导入书籍」原先从整个 vault 列候选文件。真实库里有 1.9 万个文件、
     * 6 千多个 md/txt，绝大多数是插件自己的产物（版本快照、步骤结果、
     * 派生看板）与项目创作内容（正文、大纲、人物卡）。实测单本导入列表
     * 12,268 条、批量导入列表 449,892 字符，用户无法判断该选哪个文件。
     *
     * ## 为什么不用黑名单
     *
     * 先试过「按目录名排除内部产物」，逐个入口补了 20 多个目录名仍然漏
     * （短篇/剧本项目的 `故事核.md`、`调研报告.md` 等又冒出来）。
     * 黑名单永远补不全：项目结构会变、用户可能有自定义目录、
     * 每加一个入口就要再补一次，而且越补越可能误伤用户自己的文件。
     *
     * ## 现在的口径
     *
     * 反过来：**用户指定一个目录，插件只从那里（含子目录）列书**。
     * 默认 `参考书籍`；为空或未设置时，导入入口提示用户先配置目录，
     * 而不是退回全库列表。
     *
     * 可选：旧 data.json 没有这个字段，读取方用 `?? '参考书籍'` 兜底。
     */
    bookSourceDir?: string;
}

/**
 * DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS 常量。
 */
export const DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS: DeconstructionEngineSettings = {
    defaultQualityLevel: 'standard',
    enableAutoUpgrade: true,
    enabledDimensions: ['style', 'rhythm', 'technique', 'structure', 'character', 'foreshadow'],
    includeCommercial: true,
    includeReadability: true,
    includeZhuque: false,
    zhuqueMaxChars: 20000,
    vectorEnabled: true,
    vectorModel: 'bge-m3',
    vectorCacheSize: 5000,
    vectorBatchSize: 32,
    llmEnabled: false,
    /**
     * LLM 增强模型：**必须云端**（2026-11-25 修正，用户明确要求）。
     *
     * 旧默认值是 `'deepseek-r1:7b'`（本地 Ollama），两个问题：
     * 1. 拆解增强要求严格 JSON 结构化输出，7B 级本地模型成功率低——用户实测「会出错」
     * 2. 本地模型走主线程串行调用，是知识库拆解卡死的直接原因之一
     *
     * 空字符串 = 未选择：用户必须显式选云端模型才能开 LLM 增强。
     * 注意：`vectorModel` 用本地是**正确**的（embedding 轻量、不要求结构化输出）。
     */
    llmModel: '',
    maxConcurrency: 2,
    textSampleLimit: 100000,
    dimensionConcurrency: 3,
    sampleMode: false,
    /** 默认书籍来源目录：用户可改成自己的书库路径 */
    bookSourceDir: '参考书籍',
};

/**
 * ALL_BREAKDOWN_DIMENSIONS 常量。
 */
export const ALL_BREAKDOWN_DIMENSIONS: BreakdownDimension[] = [
    'style', 'rhythm', 'technique', 'structure', 'character', 'foreshadow', 'commercial', 'readability',
];

/**
 * 维度标签列表常量。
 */
export const DIMENSION_LABELS: Record<BreakdownDimension, string> = {
    style: '风格分析',
    rhythm: '节奏分析',
    technique: '写作技巧',
    structure: '结构拆解',
    character: '人设提取',
    foreshadow: '伏笔梳理',
    commercial: '商业价值',
    readability: '可读性分析',
};

/** 维度显示名的资源键（界面用；引擎日志仍用上面的中文常量） */
export const DIMENSION_LABEL_KEYS: Record<BreakdownDimension, string> = {
    style: 'deconstruction.dimension.style',
    rhythm: 'deconstruction.dimension.rhythm',
    technique: 'deconstruction.dimension.technique',
    structure: 'deconstruction.dimension.structure',
    character: 'deconstruction.dimension.character',
    foreshadow: 'deconstruction.dimension.foreshadow',
    commercial: 'deconstruction.dimension.commercial',
    readability: 'deconstruction.dimension.readability',
};

/**
 * 取维度的界面显示名（跟随当前语言）。
 *
 * 未登记语言的资源缺失时回落到中文常量，避免英文界面出现裸键名。
 *
 * @param dim - 拆解维度
 * @returns 显示名
 */
export function dimensionLabel(dim: BreakdownDimension): string {
    const key = DIMENSION_LABEL_KEYS[dim];
    return key && hasMessage(key) ? t(key) : (DIMENSION_LABELS[dim] ?? dim);
}
