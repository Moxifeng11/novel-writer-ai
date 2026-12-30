#!/usr/bin/env node
/**
 * check-agent-coverage.mjs — Agent 覆盖棘轮（R-A6）
 *
 * ## 目的
 *
 * 2026-12-03 审计发现：107 条命令全部 `run_command` 可达，但其中 71 条执行后
 * 只是「打开界面」；Agent 无法真正完成操作。本轮已为 14 类 P0/P1 缺口补了工具，
 * 但**没有任何门禁防止后续再退回去**——新加功能若只开弹窗、不给 Agent 入口，
 * 缺口会重新长大。
 *
 * ## 口径（不靠命令执行器猜）
 *
 * 命令「有 Agent 能力」= 该命令对应的功能存在一个 agent 工具（显式映射表）。
 * 映射表是本文件里的 AGENT_COVERAGE；新增覆盖时同步加一行。
 *
 * ## 规则
 *
 * 未覆盖的命令数**只许下降不许上升**，基线在 `docs/generated/agent-coverage.baseline.json`。
 * 需要放宽必须改基线文件（进 diff、可 review），不允许脚本里静默豁免。
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(import.meta.dirname, '..');
const reachabilityPath = path.join(root, 'docs/generated/agent-reachability.json');
const baselinePath = path.join(root, 'docs/generated/agent-coverage.baseline.json');

/**
 * 命令 → Agent 能力映射。
 *
 * 两种豁免理由（都必须显式列出）：
 * 1. 已有等价工具（写清工具名）；
 * 2. 设计上保留交互（口径 A 的 P2/P3）。
 *
 * 这是显式声明：每加一条都要写理由，不允许默认豁免。
 */
const COVERED_BY_TOOL = new Map([
    // 项目创建：已有 create_*_project 工具
    ['CREATE_PROJECT', 'create_long_project'],
    ['CREATE_SHORT', 'create_short_project'],
    ['CREATE_SCRIPT', 'create_script_project'],
    // 正文生成入口：run_write_step 可逐步推进（含自动续写）
    ['BATCH_NOVELS', 'run_write_step × N'],
    ['CONTINUE_CHAPTERS', 'run_write_step'],
    ['SCENE_CONFIRM', 'run_write_step'],
    // 实体检索：memory_search / read_chapter 覆盖只读需求
    ['FACT_STORE', 'memory_search'],
    ['ENTITY_MANAGER', 'memory_search'],
    // 索引/图谱校验：check_project_health / compile_manuscript 覆盖
    ['NARRATIVE_OVERVIEW', 'compile_manuscript'],
    ['DIAGNOSE', 'check_project_health'],
    ['CONSISTENCY_AUDIT', 'check_chapter'],
    ['VALIDATE_STORY_GRAPH', 'check_project_health'],
    ['CONTEXT_METRICS', 'get_write_options'],
    ['WORLDVIEW_CACHE_STATS', 'check_project_health'],
    // 短篇/剧本专属文档：generate_mode_doc 覆盖 4 种 kind
    ['SHORT_STORY_CORE', 'generate_mode_doc(storyCore)'],
    ['SHORT_OUTLINE', 'generate_mode_doc(outline)'],
    ['SCRIPT_SCENE_BIBLE', 'generate_mode_doc(bible)'],
    ['SCRIPT_OUTLINE', 'generate_mode_doc(outline)'],
    ['SCRIPT_STORYBOARD', 'generate_mode_doc(storyboard)'],
    // 项目级管理
    ['RENAME_PROJECT', 'rename_project'],
    ['IMPORT_EXAMPLE', 'import_example_project'],
    ['PRUNE_SESSIONS', 'prune_sessions'],
    ['MIGRATE_ENTITY_LINKS', 'scan_note_migration + apply_note_migration'],
    ['MIGRATE_NAMESPACE_TAGS', 'scan_note_migration + apply_note_migration'],
    ['COMPLETE_PROPERTIES', 'scan_note_migration + apply_note_migration'],
    ['GENERATE_BASES', 'generate_project_bases'],
    ['MIGRATE_LEDGER_CARDS', 'migrate_ledger_and_knowledge'],
    ['REBUILD_UNIT_OUTLINE', 'rebuild_unit_outline'],
    ['VOLUME_INTRO', 'generate_synopsis'],
    ['PROTECT_META', 'protect_meta_files'],
    ['RECOVER_SETTLEMENT', 'recover_interrupted_settlement'],
    ['CROSS_VOLUME_STATE', 'generate_cross_volume_snapshot'],
    ['ADVANCED_MAINTENANCE', 'run_maintenance'],
    ['EXTRACT_ELEMENTS', '依赖当前活动文件，无头无意义'],
    ['BACKUP_META', 'backup_meta_files'],
    // 内部命令：由其它工具间接触发，不单独开入口
    ['POPULATE_SETTING_LIB_INTERNAL', 'generate_entities'],
    ['POPULATE_SETTING_LIB', 'generate_entities'],
    ['CLEAR_WORLDVIEW_CACHE', 'generate_worldview'],
    ['REFRESH_INFO_DEBT', 'check_project_health'],
    ['SAVE_VERSION', 'write_file'],
]);

const DESIGNED_INTERACTIVE = new Set([
    // P2 交互选择类：本质要人挑（颜色/文件/模型/项目/布局）
    'OPEN_SETTINGS', 'MCP_MANAGER', 'CONTEXT_INJECTOR', 'ADD_FANFIC',
    'PROJECT_SIDE_PANEL', 'OPEN_ONBOARDING', 'OPEN_HOME',
    // 2026-12-04：清理 MODEL_PICKER / MODEL_EDITOR / FONT_MANAGER / PASSWORD /
    // MINI_SETTINGS / WELCOME 六条已删除命令的过期豁免（映射 id 不在 107 条命令里，
    // 会让「设计上保留交互」的统计虚高：74 → 实际 67）。
    // P3 人机协作设计类：逐步问出来的流程，保留交互
    'IDEATION', 'OPENING_EXPLORE', 'GOLDEN_OPENING', 'AI_BUILDER',
    'CHARACTER_RECOGNITION', 'PLAN_BOOK',
    // 首次建项调研（填表单 → 出建议 → 用户确认后建项目）：P3 人机协作，
    // 且 create_*_project 工具已能直接建项目，调研属可选增强
    'SHORT_RESEARCH', 'SCRIPT_RESEARCH',
    // 外部依赖型分析（番茄榜单需联网抓取、标签分析需平台数据）：P3 保留交互
    'TOMATO_RANK', 'TAGS_ANALYSIS',
    // 批量拆解 = 打开知识库视图（真正的拆解由知识库页发起）
    'BATCH_DECONSTRUCT',
    // 文笔风格蒸馏会覆盖 文笔风格.md，且需要人工挑选样文：P3 保留交互
    'STYLE_DISTILLER',
    // 重建章节：会先删除伏笔库/时间线看板中该章的行再重建骨架，
    // 需用户明确指定起止章号并确认删除 —— P3 保留交互
    'REBUILD_CHAPTERS',
    // 人物生成：弹窗内有分段/补全/校验解析（约 100 行 UI 逻辑），
    // 需先抽解析层到 shared 才能给 Agent；当前用 generate_entities 覆盖势力/地点/物品
    'CHARACTER',
    // 切换 AI 提供商：纯交互选择（选哪个渠道），无头无意义
    'SWITCH_PROVIDER',
    // 依赖「当前活动文件/编辑器选区」，无头无意义
    'APPLY_DISTILL_BACKFLOW', 'EXPAND_TEXT', 'OUTLINE_EXPAND', 'REWRITE_SUGGESTION',
    'TTS_READ_CHAPTER', 'TTS_READ_SELECTION', 'TTS_STOP',
    'VERSION_HISTORY', 'TOGGLE_PET',
    // 纯视图/展示类：Agent 已有结构化等价物（check_project_health 等），开窗只是给人看
    'OPEN_KNOWLEDGE_BASE', 'FINGERPRINT_LIBRARY', 'MEMORY_GRAPH', 'PLANNING_CANVAS',
    'WORLD_MAP', 'ASSET_REGISTRY', 'USAGE_LEDGER', 'BACKUP_CENTER', 'JOB_CENTER',
    'CREATION_FLOW', 'CO_WRITING', 'READER_PREVIEW', 'WRITING_STATS',
    'STEP_RESULT_VIEWER', 'QUALITY_DASHBOARD', 'STORY_LINKAGE_BOARD',
    'CHAPTER_OUTLINE_TREE', 'STORY_STRUCTURE', 'MEMORY_MANAGER',
    'PROJECT_HEALTH', 'PENDING_BODIES', 'FULL_WRITER', 'AGENT_GUIDE',
    // 子功能已由工具覆盖，命令本身是「打开对应界面」的入口
    'TEXT_PRECHECK', 'EXPORT_MANUSCRIPT', 'BATCH_CREATE', 'WORLDVIEW',
    'FACTION', 'LOCATION', 'ITEM', 'ENTITY_GENERATE',
    'CHAPTER_SETTLEMENT', 'REVIEW_CHAPTER', 'TARGETED_REVISION',
    'QUALITY_LOOP', 'RUN_DISTILL_BATCH',
    // 题材语料管理（AR77 缺陷 360）：三层语料查看/新增用户词条/撤销学习词条，
    // 纯人工维护面板（LLM 策展在拆解时自动发生，无头调用无意义）
    'GENRE_CORPUS',
]);

const reachability = JSON.parse(fs.readFileSync(reachabilityPath, 'utf8'));
const commands = reachability.commands ?? [];
const total = commands.length;

const uncovered = commands
    .filter(c => !DESIGNED_INTERACTIVE.has(c.id) && !COVERED_BY_TOOL.has(c.id))
    .map(c => c.id);

const coveredCount = commands.filter(c => COVERED_BY_TOOL.has(c.id)).length;
const interactiveCount = commands.filter(c => DESIGNED_INTERACTIVE.has(c.id)).length;
/**
 * 映射表里的「过期条目」：id 已不在 COMMANDS 表中（命令被删/改名后没清理）。
 *
 * 这类条目不会造成漏检（新命令 id 仍会被判为未覆盖），但会让统计数字虚高，
 * 且掩盖「映射表与命令表不同步」这一事实。只告警不阻断：清理属渐进整治。
 */
const commandIds = new Set(commands.map(c => c.id));
const staleEntries = [
    ...COVERED_BY_TOOL.keys(),
    ...DESIGNED_INTERACTIVE,
].filter(id => !commandIds.has(id));

const baseline = fs.existsSync(baselinePath)
    ? JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
    : { uncovered: uncovered.length, total, note: '初始基线（未落盘）' };

console.log('=== Agent 覆盖棘轮（R-A6） ===');
console.log(`命令总数 ${total} / 已有等价工具 ${coveredCount} / 设计上保留交互 ${interactiveCount} / 待补 ${uncovered.length}`);
if (staleEntries.length > 0) {
    console.warn(`⚠️  映射表有 ${staleEntries.length} 条过期条目（命令已不存在，建议清理）：${staleEntries.join(', ')}`);
}
if (uncovered.length > 0) {
    console.log(`待补清单（前 30）：${uncovered.slice(0, 30).join(', ')}`);
}

if (!fs.existsSync(baselinePath)) {
    fs.writeFileSync(baselinePath, JSON.stringify({
        uncovered: uncovered.length,
        total,
        note: '初始基线：2026-12-03 建账时的待补数量',
    }, null, 2) + '\n', 'utf8');
    console.log(`ℹ️  已写入初始基线 ${path.relative(root, baselinePath)}`);
    process.exit(0);
}

if (uncovered.length > baseline.uncovered) {
    console.error(`❌ Agent 待补数量上升：${baseline.uncovered} → ${uncovered.length}`);
    console.error('   新增「只开界面」的命令必须二选一：');
    console.error('   ① 补 agent 工具并加入本脚本 DESIGNED_INTERACTIVE 之外的覆盖；');
    console.error('   ② 若是设计上保留交互，加进 DESIGNED_INTERACTIVE 并写明分类理由。');
    process.exit(1);
}

if (uncovered.length < baseline.uncovered) {
    console.log(`📉 待补数量下降：${baseline.uncovered} → ${uncovered.length}（可收紧基线）`);
}
console.log('✅ Agent 覆盖棘轮通过');
