/**
 * host-tools.ts — Harness 宿主工具集
 *
 * 把 GuideAgentPort（项目创建/界面打开）与故事结构随机、记忆槽位包装成
 * 模型可调用的受守卫工具。工具只做「参数整理 + 端口调用 + 结果摘要」，
 * 业务校验仍由端口背后的创建服务负责。
 */
import type { GuideAgentPort } from '@/engine/agent/agent-types';
import type { AgentContext } from '@/engine/agent/agent-types';
import type { HarnessMemoryState, HarnessTool, MemorySlotKey } from './harness-types';
import { MEMORY_SLOT_KEYS, isMemorySlotKey } from './harness-types';
import { parsePlanSteps, summarizePlanUpdate, type PlanStep } from './creation-plan';
import {
    createDefaultStorySettings,
    generateRandomStorySettings,
    STORY_STRUCTURES,
    type StoryStructureId,
} from '@/shared/story-structure';
import { SCRIPT_GENRES, SHORT_STORY_CATEGORIES, getCreationModeLabel } from '@/shared/creation-mode';
import { commandAllowedModes } from '@/shared/command-mode-rules';
import { DEFAULT_READ_LINES } from '@/shared/file-path-guard';
import { wrapUntrustedContent } from '@/shared/untrusted-content';
import { createP2Tools } from './p2-tools';

/** 记忆槽位白名单（与恢复路径共用 harness-types 的单源清单） */
const MEMORY_KEYS = MEMORY_SLOT_KEYS;

/**
 * 记忆键类型守卫（保留旧名，转发到 harness-types 的单一实现）。
 *
 * @param key - 键
 * @returns 布尔值
 */
export function isMemoryKey(key: string): key is MemorySlotKey {
    return isMemorySlotKey(key);
}

/**
 * 读取记忆槽。
 *
 * @param memory - 记忆
 * @param key - 键
 * @returns 槽内容
 */
export function readSlot(memory: HarnessMemoryState, key: MemorySlotKey): string {
    const value = memory.slots[key];
    return typeof value === 'string' ? value.trim() : '';
}

/**
 * 宿主工具依赖。
 */
export interface HostToolDeps {
    port: GuideAgentPort;
    ctx: AgentContext;
    memory: HarnessMemoryState;
    /** 创作计划状态（update_plan 工具读写；工作台左栏实时渲染） */
    plan?: { steps: PlanStep[] };
}

/**
 * 步骤执行错误码 → 可读提示。
 *
 * 端口层（ui/services/agent-port.ts）不放中文文案（UI 棘轮限制），
 * 只返回稳定错误码，由这里翻译成给模型看的原因。
 */
const STEP_ERROR_TEXT: Readonly<Record<string, string>> = {
    'chapter-not-found': '找不到该章节（先用 list_chapters 确认章节名）',
    'open-failed': '打开工作台或定位章节失败',
    'view-not-ready': '工作台尚未就绪，请稍后重试',
    'target-mismatch': '工作台定位到的章节与目标不一致，已中止（避免作用在旧章节）',
    'missing-step-key': '缺少 stepKey',
    'unknown-step-key': '未知的步骤 key（用 list_write_steps 核对）',
    'no-chapter-selected': '当前未定位到章节（先用 open_chapter 打开目标章节）',
};

/**
 * 创建宿主工具集（读写/检索/计划等）。
 *
 * @param deps - 依赖
 * @returns 工具数组
 */
export function createHostTools(deps: HostToolDeps): HarnessTool[] {
    const { port, ctx, memory } = deps;
    const tools: HarnessTool[] = [];

    // ─── 记忆 ───
    tools.push({
        name: 'update_memory',
        kind: 'write-setting',
        description: '把用户确认过的信息记入长期记忆（创建项目时以此为准）。每次把 newly 确认的字段合并进来即可，不必重传全部。',
        parameters: {
            slots: {
                type: 'object',
                description: `要记录的字段与值，可用字段：${MEMORY_KEYS.join('、')}`,
                required: true,
            },
        },
        required: ['slots'],
        sideEffect: 'none',
        execute: async (args) => {
            const slots = args.slots;
            if (!slots || typeof slots !== 'object' || Array.isArray(slots)) {
                return { ok: false, content: 'slots 必须是对象' };
            }
            let applied = 0;
            const ignored: string[] = [];
            for (const [key, value] of Object.entries(slots as Record<string, unknown>)) {
                if (!isMemoryKey(key)) {
                    ignored.push(key);
                    continue;
                }
                if (value === null || value === undefined) continue;
                memory.slots[key] = typeof value === 'string' ? value.trim() : value;
                applied++;
            }
            return {
                ok: applied > 0,
                content: applied > 0
                    ? `已记录 ${applied} 项${ignored.length > 0 ? `；忽略未知字段：${ignored.join('、')}` : ''}。当前记忆：${Object.keys(memory.slots).join('、')}`
                    : '没有可记录的字段',
            };
        },
    });

    // ─── 创作计划（吸收 dsh plan-mode：计划呈现 → 工具维护 → UI 实时渲染）───
    tools.push({
        name: 'update_plan',
        kind: 'admin',
        description: '维护一份有序的创作计划（最多 8 步）。多步任务（新建→大纲→写章→质检→导出）开始时建立计划；每完成一步就把该步标为 done、下一步标为 in_progress。步骤要具体（如「写第2章正文」而不是「继续」）。',
        parameters: {
            steps: {
                type: 'array',
                description: '计划步骤数组，每项 {"step": 步骤描述, "status": "pending"|"in_progress"|"done"}',
                required: true,
            },
        },
        required: ['steps'],
        sideEffect: 'none',
        execute: async (args, toolCtx) => {
            const planState = (toolCtx as unknown as { plan?: { steps: PlanStep[] } }).plan;
            if (!planState) return { ok: false, content: '计划状态不可用' };
            const steps = parsePlanSteps(args.steps);
            if (!steps) {
                return { ok: false, content: 'steps 必须是非空数组，每项含 step（描述）与 status（pending/in_progress/done）' };
            }
            planState.steps = steps;
            const lines = steps.map((step, index) => `${index + 1}. [${step.status}] ${step.step}`);
            return { ok: true, content: `创作计划已更新（${summarizePlanUpdate(steps)}）：\n${lines.join('\n')}` };
        },
    });

    // ─── 项目目录 ───
    tools.push({
        name: 'list_projects',
        kind: 'read',
        description: '查看用户当前的全部项目与正在打开的项目。',
        parameters: {},
        required: [],
        sideEffect: 'none', timeoutMs: 10_000,
        execute: async () => {
            // S3-2（安全 r3）：项目名来自库目录名，属库内数据
            const roster = wrapUntrustedContent(
                `${ctx.projects.join('、')}${ctx.activeProject ? `；当前打开：${ctx.activeProject}` : ''}`,
                '库内数据',
            );
            return {
                ok: true,
                content: ctx.projects.length > 0 ? `共 ${ctx.projects.length} 个项目：${roster}` : '用户还没有项目',
                data: { projects: ctx.projects, activeProject: ctx.activeProject },
            };
        },
    });

    // ─── 随机设定 ───
    tools.push({
        name: 'random_story_settings',
        kind: 'read',
        description: '生成一套自洽的长篇故事设定随机组合（结构/主角起点/冲突/力量体系/金手指/原型/性格/基调/感情线/节奏）。用户说「随便/你推荐/随机」时使用。',
        parameters: {
            genre: { type: 'string', description: '题材，可留空' },
            structureId: {
                type: 'string',
                description: '锁定某个故事结构，可留空',
                enum: STORY_STRUCTURES.map(s => s.id),
            },
        },
        required: [],
        sideEffect: 'none',
        execute: async (args) => {
            const settings = generateRandomStorySettings({
                genre: typeof args.genre === 'string' ? args.genre : undefined,
                structureId: typeof args.structureId === 'string' ? (args.structureId as StoryStructureId) : undefined,
            });
            memory.slots.randomSettings = settings;
            return {
                ok: true,
                content: [
                    `结构：${settings.structureId}`,
                    `主角起点：${settings.protagonistStart}`,
                    `核心冲突：${settings.coreConflict}`,
                    `力量体系：${settings.powerSystem}`,
                    `金手指：${settings.goldenFinger}`,
                    `人物原型：${settings.archetype}`,
                    `性格：${settings.temperament}`,
                    `基调：${settings.tone}`,
                    `感情线：${settings.romance}`,
                    `节奏：${settings.pacing}`,
                ].join('；'),
                data: { settings },
            };
        },
    });

    // ─── 长篇创建 ───
    tools.push({
        name: 'create_long_project',
        kind: 'admin',
        description: '创建长篇小说项目。调用前必须已向用户展示设定摘要并获得确认。参数缺省时从记忆回填。',
        parameters: {
            projectName: { type: 'string', description: '项目名（2-20 字符）', required: true },
            genre: { type: 'string', description: '题材（1-12 字）', required: true },
            projectType: { type: 'string', description: 'original（原创）或 fanfic（同人）', enum: ['original', 'fanfic'] },
            sourceWork: { type: 'string', description: '原作名称（同人必填）' },
            channel: { type: 'string', description: '男频/女频/通用', enum: ['男频', '女频', '通用'] },
            fanficType: { type: 'string', description: '同人类型（同人时）' },
            canonScope: { type: 'string', description: '对原作改动范围（同人时）' },
            structureId: { type: 'string', description: '故事结构 id', enum: STORY_STRUCTURES.map(s => s.id) },
            tone: { type: 'string', description: '叙事基调' },
            goldenFinger: { type: 'string', description: '金手指' },
        },
        // 全部字段都可从记忆回填；缺失时工具体内返回定向错误让模型补问
        required: [],
        sideEffect: 'write', timeoutMs: 20_000,
        execute: async (args, toolCtx) => {
            const pick = (key: MemorySlotKey, argKey: string): string => {
                const arg = args[argKey];
                if (typeof arg === 'string' && arg.trim()) return arg.trim();
                return readSlot(toolCtx.memory, key);
            };
            const projectName = pick('projectName', 'projectName');
            const genre = pick('genre', 'genre');
            if (!projectName || !genre) {
                return { ok: false, content: '缺少项目名或题材，先向用户询问并用 update_memory 记录' };
            }

            const projectType = (pick('projectType', 'projectType') === 'fanfic' || pick('longVariant', 'longVariant') === 'fanfic') ? 'fanfic' : 'original';
            const sourceWork = pick('sourceWork', 'sourceWork');
            if (projectType === 'fanfic' && !sourceWork) {
                return { ok: false, content: '同人项目缺少原作名称，先向用户询问' };
            }

            // 结构：显式参数 > 随机设定 > 记忆 > 默认
            // （旧实现把记忆排在随机之前，用户明确要「随机」时会沿用旧结构，
            //   而 settings 来自另一套随机结果 → 结构 id 与阶段/基调互相矛盾并落盘）
            const random = (memory.slots.randomSettings && typeof memory.slots.randomSettings === 'object')
                ? memory.slots.randomSettings as ReturnType<typeof createDefaultStorySettings>
                : null;
            const structureArg = typeof args.structureId === 'string' && args.structureId.trim()
                ? args.structureId.trim() as StoryStructureId
                : '';
            const structureId: StoryStructureId = (structureArg
                || random?.structureId
                || (readSlot(toolCtx.memory, 'structureId') as StoryStructureId)
                || 'qichengzhuanhe');
            if (!STORY_STRUCTURES.some(s => s.id === structureId)) {
                return { ok: false, content: `故事结构 ${structureId} 无效，可用：${STORY_STRUCTURES.map(s => s.id).join('/')}` };
            }

            const settings = random && !structureArg ? { ...random } : createDefaultStorySettings(structureId);
            settings.structureId = structureId;
            const tone = pick('tone', 'tone') || settings.tone;
            if (tone) settings.tone = tone;
            const goldenFinger = pick('goldenFinger', 'goldenFinger') || settings.goldenFinger;
            if (goldenFinger) settings.goldenFinger = goldenFinger;

            memory.slots.creationType = 'long';
            memory.slots.projectName = projectName;
            memory.slots.genre = genre;
            memory.slots.structureId = structureId;

            const outcome = await port.createProject({
                projectName,
                genre,
                projectType,
                sourceWork: projectType === 'fanfic' ? sourceWork : undefined,
                channel: pick('channel', 'channel') || undefined,
                fanficType: projectType === 'fanfic' ? (pick('fanficType', 'fanficType') || undefined) : undefined,
                canonScope: projectType === 'fanfic' ? (pick('canonScope', 'canonScope') || undefined) : undefined,
                storySettings: settings,
            });
            if (outcome.created) {
                memory.slots.pickedProject = outcome.projectId;
            }
            return {
                ok: outcome.created,
                content: outcome.created
                    ? `长篇项目「${projectName}」创建成功（${outcome.fileCount} 个文件），项目 ID：${outcome.projectId}`
                    : `创建失败：${outcome.reason || '未知原因'}`,
                data: { ...outcome },
            };
        },
    });

    // ─── 短篇创建 ───
    tools.push({
        name: 'create_short_project',
        kind: 'admin',
        description: '创建短篇小说项目（番茄短篇规格：8 万字 / 20 节由工具默认）。调用前必须已获得用户确认。',
        parameters: {
            projectName: { type: 'string', description: '项目名', required: true },
            primaryCategory: { type: 'string', description: '番茄短篇分类名', required: true },
            premise: { type: 'string', description: '一句话故事', required: true },
            coreConflict: { type: 'string', description: '核心冲突', required: true },
            emotionalPromise: { type: 'string', description: '情绪承诺', required: true },
            reversals: { type: 'string', description: '反转设计', required: true },
            endingPayoff: { type: 'string', description: '结尾兑现', required: true },
            characterCore: { type: 'string', description: '主角核心欲望与软肋', required: true },
        },
        required: [],
        sideEffect: 'write', timeoutMs: 20_000,
        execute: async (args, toolCtx) => {
            const mem = toolCtx.memory;
            const pick = (key: MemorySlotKey, argKey: string): string => {
                const arg = args[argKey];
                if (typeof arg === 'string' && arg.trim()) return arg.trim();
                return readSlot(mem, key);
            };
            const projectName = pick('projectName', 'projectName');
            const primaryCategory = pick('shortCategory', 'primaryCategory');
            if (!projectName || !primaryCategory) {
                return { ok: false, content: '缺少项目名或短篇分类' };
            }
            if (!SHORT_STORY_CATEGORIES.some(c => c.name === primaryCategory)) {
                return { ok: false, content: `「${primaryCategory}」不是有效的番茄短篇分类，可用：${SHORT_STORY_CATEGORIES.map(c => c.name).join('、')}` };
            }

            memory.slots.creationType = 'short';
            memory.slots.projectName = projectName;

            // 前期调研是后续大纲/正文的硬约束：缺任何一项都不能「创建成功」，
            // 旧实现会写入空栏并回报成功，模型因此不会补问。
            const preResearch = {
                primaryCategory,
                premise: pick('premise', 'premise'),
                coreConflict: pick('coreConflict', 'coreConflict'),
                emotionalPromise: pick('emotionalPromise', 'emotionalPromise'),
                reversals: pick('reversals', 'reversals'),
                endingPayoff: pick('endingPayoff', 'endingPayoff'),
                characterCore: pick('characterCore', 'characterCore'),
            };
            const missingPillars = Object.entries(preResearch)
                .filter(([key, value]) => key !== 'primaryCategory' && !String(value || '').trim())
                .map(([key]) => key);
            if (missingPillars.length > 0) {
                return {
                    ok: false,
                    content: `短篇前期调研还缺：${missingPillars.join('、')}。先向用户询问并 update_memory 记录，再创建项目。`,
                };
            }

            const outcome = await port.createShortProject?.({
                projectName,
                targetWords: 80000,
                targetSections: 20,
                preResearch,
            });
            if (!outcome) return { ok: false, content: '当前环境不支持创建短篇项目' };
            if (outcome.created) memory.slots.pickedProject = outcome.projectId;
            return {
                ok: outcome.created,
                content: outcome.created
                    ? `短篇项目「${projectName}」创建成功，已写入前期调研`
                    : `创建失败：${outcome.reason || '未知原因'}`,
                data: { ...outcome },
            };
        },
    });

    // ─── 剧本创建 ───
    tools.push({
        name: 'create_script_project',
        kind: 'admin',
        description: '创建短剧剧本项目（红果规格）。调用前必须已获得用户确认。',
        parameters: {
            projectName: { type: 'string', description: '项目名', required: true },
            scriptGenre: { type: 'string', description: '红果短剧类型名', required: true },
            logline: { type: 'string', description: '一句话 logline', required: true },
            hook3s: { type: 'string', description: '前3秒钩子', required: true },
            coreConflict: { type: 'string', description: '核心冲突', required: true },
            payoff: { type: 'string', description: '核心爽点/兑现', required: true },
            characters: { type: 'string', description: '主要角色与关系', required: true },
            scenes: { type: 'string', description: '核心场景/名场面', required: true },
            targetEpisodes: { type: 'number', description: '目标集数（40-120）', required: true },
            paywallEpisode: { type: 'number', description: '付费卡点集数', required: true },
        },
        required: [],
        sideEffect: 'write', timeoutMs: 20_000,
        execute: async (args, toolCtx) => {
            const mem = toolCtx.memory;
            const pick = (key: MemorySlotKey, argKey: string): string => {
                const arg = args[argKey];
                if (typeof arg === 'string' && arg.trim()) return arg.trim();
                if (typeof arg === 'number') return String(arg);
                return readSlot(mem, key);
            };
            const projectName = pick('projectName', 'projectName');
            const scriptGenre = pick('scriptGenre', 'scriptGenre');
            if (!projectName || !scriptGenre) {
                return { ok: false, content: '缺少项目名或短剧类型' };
            }
            if (!SCRIPT_GENRES.some(g => g.name === scriptGenre)) {
                return { ok: false, content: `「${scriptGenre}」不是有效的红果短剧类型，可用：${SCRIPT_GENRES.map(g => g.name).join('、')}` };
            }
            const targetEpisodes = clampInt(args.targetEpisodes ?? mem.slots.targetEpisodes, 40, 120, 80);
            const paywallEpisode = clampInt(args.paywallEpisode ?? mem.slots.paywallEpisode, 1, 120, 12);

            memory.slots.creationType = 'script';
            memory.slots.projectName = projectName;

            // 与短篇同源：前期调研缺项不能「创建成功」（空栏会一路带到分集大纲）
            const preResearch = {
                scriptGenre,
                logline: pick('logline', 'logline'),
                hook3s: pick('hook3s', 'hook3s'),
                coreConflict: pick('coreConflict', 'coreConflict'),
                payoff: pick('payoff', 'payoff'),
                characters: pick('characters', 'characters'),
                scenes: pick('scenes', 'scenes'),
                targetEpisodes,
                paywallEpisode,
            };
            const missingPillars = ['logline', 'hook3s', 'coreConflict', 'payoff', 'characters', 'scenes']
                .filter(key => !String(preResearch[key as keyof typeof preResearch] || '').trim());
            if (missingPillars.length > 0) {
                return {
                    ok: false,
                    content: `剧本前期调研还缺：${missingPillars.join('、')}。先向用户询问并 update_memory 记录，再创建项目。`,
                };
            }

            const outcome = await port.createScriptProject?.({
                projectName,
                genre: scriptGenre,
                preResearch,
            });
            if (!outcome) return { ok: false, content: '当前环境不支持创建剧本项目' };
            if (outcome.created) memory.slots.pickedProject = outcome.projectId;
            return {
                ok: outcome.created,
                content: outcome.created
                    ? `剧本项目「${projectName}」创建成功（${targetEpisodes} 集，卡点第 ${paywallEpisode} 集）`
                    : `创建失败：${outcome.reason || '未知原因'}`,
                data: { ...outcome },
            };
        },
    });

    // ─── 界面打开 ───
    tools.push({
        name: 'open_wizard',
        kind: 'read',
        description: '打开长篇项目的初始化向导。仅适用于长篇；短篇/剧本请用 open_flow。',
        parameters: { project: { type: 'string', description: '项目 ID 或名称，可留空表示用记忆中的当前项目' } },
        required: [],
        sideEffect: 'none', timeoutMs: 10_000,
        execute: async (args, toolCtx) => {
            const mem = toolCtx.memory;
            const project = resolveProject(args, mem, ctx);
            if (!project) return { ok: false, content: '项目不存在或未指定；先向用户确认要打开哪个项目' };
            const projectStatus = port.getProjectStatus ? await port.getProjectStatus(project) : null;
            if (projectStatus && projectStatus.mode !== 'long') {
                const label = projectStatus.mode === 'short' ? '短篇' : '剧本';
                const unit = projectStatus.mode === 'short' ? '节' : '集';
                return {
                    ok: false,
                    content: `「${project}」是${label}项目，没有长篇的初始化向导。请改用 open_flow 查看创作流程，或 open_pre_research 补前期调研，再逐${unit}写作。`,
                    data: { mode: projectStatus.mode },
                };
            }
            const ok = await port.openWizard(project);
            return { ok, content: ok ? `已打开「${project}」的项目向导` : `打开向导失败，请让用户在项目页手动点击「向导」` };
        },
    });
    tools.push({
        name: 'open_flow',
        kind: 'read',
        description: '打开项目的「创作流程」页：显示当前阶段、进度与下一步动作。长篇、短篇、剧本都适用。',
        parameters: { project: { type: 'string', description: '项目 ID 或名称，可留空用当前项目' } },
        required: [],
        sideEffect: 'none', timeoutMs: 10_000,
        execute: async (args, toolCtx) => {
            const mem = toolCtx.memory;
            const project = resolveProject(args, mem, ctx);
            if (!port.openFlow) return { ok: false, content: '当前环境不支持打开创作流程' };
            const ok = await port.openFlow(project || undefined);
            return { ok, content: ok ? `已打开${project ? `「${project}」的` : ''}创作流程` : '打开创作流程失败' };
        },
    });
    tools.push({
        name: 'open_full_writer',
        kind: 'read',
        description: '打开项目与章节工作台。',
        parameters: { project: { type: 'string', description: '项目 ID 或名称，可留空' } },
        required: [],
        sideEffect: 'none', timeoutMs: 10_000,
        execute: async (args, toolCtx) => {
            const mem = toolCtx.memory;
            const project = resolveProject(args, mem, ctx);
            // 项目参数必须真的生效：旧实现端口丢弃参数，打开的是「当前活动项目」，
            // 新建项目后调用会把用户带到旧项目，后续写作/批量命令也作用在旧项目上。
            const ok = project ? await port.openFullWriter(project) : await port.openFullWriter();
            return { ok, content: ok ? `已打开${project ? `「${project}」的` : ''}项目与章节工作台` : '打开失败' };
        },
    });
    tools.push({
        name: 'open_story_settings',
        kind: 'read',
        description: '打开项目的设定界面：长篇是故事结构与九组设定；短篇打开故事核，剧本打开场景圣经。',
        parameters: { project: { type: 'string', description: '项目 ID 或名称，可留空' } },
        required: [],
        sideEffect: 'none',
        execute: async (args, toolCtx) => {
            const mem = toolCtx.memory;
            const project = resolveProject(args, mem, ctx);
            if (!project) return { ok: false, content: '没有指定项目；先向用户确认' };
            const ok = port.openStorySettings(project);
            return { ok, content: ok ? `已打开「${project}」的故事结构设置` : '打开失败' };
        },
    });
    tools.push({
        name: 'open_pre_research',
        kind: 'read',
        description: '打开短篇/剧本的前期调研界面。',
        parameters: {
            mode: { type: 'string', description: 'short（短篇）或 script（剧本）', enum: ['short', 'script'], required: true },
            project: { type: 'string', description: '项目 ID 或名称，可留空' },
        },
        required: ['mode'],
        sideEffect: 'none',
        execute: async (args, toolCtx) => {
            const mem = toolCtx.memory;
            const mode = String(args.mode) === 'script' ? 'script' : 'short';
            const project = resolveProject(args, mem, ctx);
            const ok = port.openPreResearch(mode, project || undefined);
            return { ok, content: ok ? `已打开${mode === 'script' ? '剧本' : '短篇'}前期调研` : '打开失败' };
        },
    });
    tools.push({
        name: 'open_co_writing',
        kind: 'read',
        description: '打开句级协同写作工作台（需要先有打开的章节）。',
        parameters: {},
        required: [],
        sideEffect: 'none',
        execute: async () => {
            if (!port.openCoWriting) return { ok: false, content: '当前环境不支持协同写作' };
            const ok = port.openCoWriting();
            return { ok, content: ok ? '已打开句级协同写作' : '打开失败；请先在工作台打开一个章节' };
        },
    });

    // ─── 章节与项目状态 ───
    tools.push({
        name: 'list_chapters',
        kind: 'read',
        description: '列出指定项目的章节（或短篇的节/剧本的集）与状态（pending/written/settled）。用于判断创作进度和下一步建议。',
        parameters: { project: { type: 'string', description: '项目 ID 或名称，可留空用当前项目' } },
        required: [],
        sideEffect: 'none', timeoutMs: 15_000,
        execute: async (args, toolCtx) => {
            const mem = toolCtx.memory;
            const project = resolveProject(args, mem, ctx);
            if (!project) return { ok: false, content: '没有指定项目，也没有已选中的项目' };
            if (!port.listChapters) return { ok: false, content: '当前环境不支持读取章节' };
            const chapters = await port.listChapters(project);
            if (chapters.length === 0) return { ok: true, content: `「${project}」还没有任何章节` };
            const written = chapters.filter(chapter => chapter.written);
            const latestWritten = written.length > 0 ? written[written.length - 1].chapter : '（无）';
            const lines = chapters.slice(0, 30).map(chapter => {
                const tag = chapter.written
                    ? `已写，${Math.round(chapter.size / 1000)}KB`
                    : '待写骨架，未完成';
                return `- ${chapter.chapter}${chapter.title ? `「${chapter.title}」` : ''}（${tag}）`;
            });
            // S3-2（安全 r3）：章节标题/项目名来自库内文件，围栏后才进上下文
            const roster = wrapUntrustedContent(
                `「${project}」共 ${chapters.length} 个章节条目，其中已写 ${written.length} 章（最后一章已写：${latestWritten}）。\n${lines.join('\n')}${chapters.length > 30 ? `\n…等共 ${chapters.length} 个` : ''}`,
                '库内数据',
            );
            return {
                ok: true,
                content: [
                    roster,
                    '注意：标为「待写骨架」的章节只是批量建章生成的空文件，不算完成，也不能当作续写起点。',
                ].join('\n'),
                data: { chapters: chapters.slice(0, 30), writtenCount: written.length, latestWritten },
            };
        },
    });
    tools.push({
        name: 'open_chapter',
        kind: 'read',
        description: '在工作台打开指定章节（如「第3章」）或短篇/剧本的单元（如「第3节」「第3集」）。打开后用户可继续写作或执行该单元的生成步骤。',
        parameters: {
            chapter: { type: 'string', description: '章节名，如「第3章」', required: true },
            project: { type: 'string', description: '项目 ID 或名称，可留空用当前项目' },
        },
        required: ['chapter'],
        sideEffect: 'none', timeoutMs: 10_000,
        execute: async (args, toolCtx) => {
            const mem = toolCtx.memory;
            const project = resolveProject(args, mem, ctx);
            const chapter = String(args.chapter || '').trim();
            if (!project || !chapter) return { ok: false, content: '需要项目与章节名' };
            if (!port.openChapter) return { ok: false, content: '当前环境不支持打开章节' };
            const ok = port.openChapter(project, chapter);
            return { ok, content: ok ? `已打开「${project}」的 ${chapter}` : `未找到 ${chapter}` };
        },
    });
    tools.push({
        name: 'get_project_status',
        kind: 'read',
        description: '读取项目状态摘要：创作模式、故事结构、规划单元数、已写单元数、待写骨架数、最后一个已写单元、建议接下来写的单元，以及统一创作阶段快照（flow：stages / nextStageId / 阻塞原因）。长篇的单位是章，短篇是节，剧本是集。用于判断真实创作进度与下一步，不要用条目总数当已完成数。',
        parameters: { project: { type: 'string', description: '项目 ID 或名称，可留空用当前项目' } },
        required: [],
        sideEffect: 'none', timeoutMs: 15_000,
        execute: async (args, toolCtx) => {
            const mem = toolCtx.memory;
            const project = resolveProject(args, mem, ctx);
            if (!project) return { ok: false, content: '没有指定项目，也没有已选中的项目' };
            if (!port.getProjectStatus) return { ok: false, content: '当前环境不支持读取项目状态' };
            const status = await port.getProjectStatus(project);
            if (!status) return { ok: false, content: `读取「${project}」状态失败` };
            const modeLabel = status.mode === 'long' ? '长篇' : status.mode === 'short' ? '短篇' : '剧本';
            const unitLabel = status.mode === 'long' ? '章' : status.mode === 'short' ? '节' : '集';
            const statusText = Object.entries(status.byStatus).map(([key, count]) => `${key} ${count}`).join('、') || `无${unitLabel}`;
            const latest = status.latestWrittenChapter || `（尚无已写${unitLabel}）`;
            const lines = [
                `「${project}」：${modeLabel}；结构 ${status.structureId || '未设置'}`,
                `规划 ${status.plannedChapters} ${unitLabel}；已写 ${status.writtenChapters} ${unitLabel}；待写骨架 ${status.skeletonChapters} ${unitLabel}`,
                `最后一个已写${unitLabel}：${latest}；建议接下来写：${status.nextChapterToWrite}`,
            ];
            // v5 B1：阶段快照是唯一阶段事实源（shared/creation-flow），这里只做投影
            const flow = status.flow;
            if (flow) {
                const percent = Math.round(flow.overallRatio * 100);
                const nextStage = flow.stages.find(stage => stage.id === flow.nextStageId);
                const blockedStage = flow.stages.find(stage => stage.state === 'blocked');
                lines.push(`阶段进度：${percent}%（下一步：${nextStage ? `${nextStage.label}${nextStage.blockedReason ? `（阻塞：${nextStage.blockedReason}）` : ''}` : '全部完成'}）`);
                if (blockedStage && blockedStage.id !== nextStage?.id) {
                    lines.push(`当前阻塞：${blockedStage.label}${blockedStage.blockedReason ? `（${blockedStage.blockedReason}）` : ''}`);
                }
                lines.push(`阶段明细：${flow.stages.map(stage => `${stage.state === 'done' ? '✓' : stage.state === 'active' ? '→' : stage.state === 'blocked' ? '!' : '○'}${stage.label}`).join(' ')}`);
            }
            lines.push(`（状态明细：${statusText}。注意：status=pending 的是批量建${unitLabel}生成的空骨架，不算已完成。）`);
            return {
                ok: true,
                // S3-2：状态数据来自库内文件/目录名，围栏后进上下文
                content: wrapUntrustedContent(lines.join('\n'), '库内数据'),
                data: status as unknown as Record<string, unknown>,
            };
        },
    });

    // ─── 文件检索（吸收 dsh context/file-reference：按需读，不整库塞上下文）───
    tools.push({
        name: 'read_file',
        kind: 'read',
        description: '读取库里某个文件的一段内容（按行分页）。用于查看章节正文、大纲、设定、结算表、spill 存档等。只支持文本文件；单次最多 200 行/8192 字符，返回里若提示还有后续，用 offset 继续读。',
        parameters: {
            path: { type: 'string', description: '库内相对路径（如「项目名/03-大纲与章节/正文/第1章.md」）', required: true },
            offset: { type: 'number', description: '起始行（1-based，默认 1）' },
            limit: { type: 'number', description: '读取行数（默认 200，最多 2000）' },
        },
        required: ['path'],
        sideEffect: 'none', timeoutMs: 10_000,
        execute: async (args) => {
            if (!port.readFile) return { ok: false, content: '当前环境不支持读取文件' };
            const path = String(args.path || '').trim();
            const result = await port.readFile(path, {
                offset: clampInt(args.offset, 1, 10_000_000, 1),
                limit: clampInt(args.limit, 1, 2000, DEFAULT_READ_LINES),
            });
            if (!result) {
                return {
                    ok: false,
                    content: `未找到文件「${path}」。请先用 list_projects / list_chapters 或 search_vault 确认路径，不要臆造路径。`,
                };
            }
            const head = `【${result.path}】第 ${result.startLine}-${result.endLine} 行，共 ${result.totalLines} 行`;
            const tail = result.truncated ? `\n……（后面还有内容，用 offset=${result.endLine + 1} 继续读）` : '';
            return {
                ok: true,
                // S2-8/F5：用一次性 nonce 围栏，内容自带的结束标记会被转义，无法提前闭合
                content: wrapUntrustedContent(`${head}\n${result.content}${tail}`),
                data: {
                    path: result.path,
                    startLine: result.startLine,
                    endLine: result.endLine,
                    totalLines: result.totalLines,
                    truncated: result.truncated,
                },
            };
        },
    });
    tools.push({
        name: 'search_vault',
        kind: 'read',
        description: '在库中按关键词检索文本文件，返回「路径:行号:摘要」（默认最多 20 条）。用于定位人名/物品/伏笔/设定出现的位置，然后再用 read_file 精读那一段。只读，不改动任何文件。',
        parameters: {
            query: { type: 'string', description: '关键词（中文不需要分词，按原文子串匹配；大小写不敏感）', required: true },
            folder: { type: 'string', description: '限定检索目录（库内相对路径，如「项目名/05-设定库」）' },
            limit: { type: 'number', description: '最多返回条数（默认 20，最多 50）' },
        },
        required: ['query'],
        sideEffect: 'none', timeoutMs: 20_000,
        execute: async (args) => {
            if (!port.searchVault) return { ok: false, content: '当前环境不支持库内检索' };
            const query = String(args.query || '').trim();
            if (!query) return { ok: false, content: '缺少关键词' };
            const hits = await port.searchVault(query, {
                limit: clampInt(args.limit, 1, 50, 20),
                folder: typeof args.folder === 'string' ? args.folder : undefined,
            });
            if (hits.length === 0) {
                return {
                    ok: true,
                    content: `没有找到「${query}」。可以换同义词/更短的关键词，或先 list_chapters 看目录结构。`,
                };
            }
            const lines = hits.map(hit => `${hit.path}:${hit.line}: ${hit.text}`);
            return {
                ok: true,
                content: wrapUntrustedContent(`「${query}」命中 ${hits.length} 处：\n${lines.join('\n')}`),
                data: { count: hits.length },
            };
        },
    });

    // ─── 文件/项目写操作（Agent 全权限：写文件、删文件、移动、删项目）───
    tools.push({
        name: 'write_file',
        kind: 'write-setting',
        description: '创建/覆盖/追加库内文本文件（md/txt/json/yaml 等）。用于写设定、大纲、笔记、配置或用户明确要求直接改正文；写正文优先走写作命令以保留 frontmatter/格式契约。路径必须是库内相对路径。',
        parameters: {
            path: { type: 'string', description: '库内相对路径（如「长篇小说/书A/01-世界架构/设定库.md」）', required: true },
            content: { type: 'string', description: '完整文本内容（追加模式下为追加片段）', required: true },
            append: { type: 'boolean', description: 'true = 追加到文件末尾；默认覆盖' },
        },
        required: ['path', 'content'],
        sideEffect: 'write', timeoutMs: 20_000,
        execute: async (args) => {
            if (!port.writeFile) return { ok: false, content: '当前环境不支持写文件' };
            const path = String(args.path || '').trim();
            if (!path) return { ok: false, content: '缺少文件路径' };
            const result = await port.writeFile(path, String(args.content ?? ''), { append: args.append === true });
            return {
                ok: true,
                content: `${result.created ? '已创建' : '已写入'}「${result.path}」（${result.bytes} 字节）`,
                data: { ...result },
            };
        },
    });
    tools.push({
        name: 'delete_file',
        kind: 'write-setting',
        description: '删除库内单个文件。默认进系统回收站；permanent=true 时永久删除。删除前必须向用户说明路径；目录请用 delete_project 或 run_command。',
        parameters: {
            path: { type: 'string', description: '库内相对路径', required: true },
            permanent: { type: 'boolean', description: 'true = 永久删除（不进回收站）' },
        },
        required: ['path'],
        sideEffect: 'dangerous', timeoutMs: 20_000,
        execute: async (args) => {
            if (!port.deleteFile) return { ok: false, content: '当前环境不支持删除文件' };
            const path = String(args.path || '').trim();
            if (!path) return { ok: false, content: '缺少文件路径' };
            const result = await port.deleteFile(path, { permanent: args.permanent === true });
            if (!result.deleted) return { ok: false, content: `文件不存在或无法删除：${result.path}` };
            return {
                ok: true,
                content: `${result.trashed ? '已移入回收站' : '已永久删除'}「${result.path}」`,
                data: { ...result },
            };
        },
    });
    tools.push({
        name: 'move_file',
        kind: 'write-setting',
        description: '移动或重命名库内文件。用于整理章节/设定/导出稿；目标目录会自动创建。',
        parameters: {
            from: { type: 'string', description: '源路径（库内相对路径）', required: true },
            to: { type: 'string', description: '目标路径（库内相对路径）', required: true },
        },
        required: ['from', 'to'],
        sideEffect: 'write', timeoutMs: 20_000,
        execute: async (args) => {
            if (!port.moveFile) return { ok: false, content: '当前环境不支持移动文件' };
            const from = String(args.from || '').trim();
            const to = String(args.to || '').trim();
            if (!from || !to) return { ok: false, content: '需要源路径与目标路径' };
            const result = await port.moveFile(from, to);
            return { ok: true, content: `已移动「${result.from}」→「${result.to}」`, data: { ...result } };
        },
    });
    tools.push({
        name: 'delete_project',
        kind: 'admin',
        description: '彻底删除一个项目及其全部文件（含正文、大纲、设定与项目内 _versions 版本历史；.sessions 会话存档不在项目目录内、不会被删除）。删除前必须向用户说明项目名并获得确认；这是不可恢复操作。',
        parameters: {
            project: { type: 'string', description: '项目 ID（库/项目名）或完整名称；必须显式指定，不接受留空' },
        },
        // D3-19（安全 r3）：删除项目必须显式给出目标——旧实现 required:[] 允许空参，
        // 审批摘要退化成「执行完成」，用户看不到将删除哪个项目。
        required: ['project'],
        sideEffect: 'dangerous', timeoutMs: 60_000,
        execute: async (args, toolCtx) => {
            if (!port.deleteProject) return { ok: false, content: '当前环境不支持删除项目' };
            const mem = toolCtx.memory;
            const requested = typeof args.project === 'string' ? args.project.trim() : '';
            if (!requested) {
                return { ok: false, content: '必须明确指定要删除的项目（如 长篇小说/旧项目），不支持留空' };
            }
            // 已从项目列表消失、但目录仍残留的项目（ghost）允许用完整路径直接删除；
            // 只给显示名时仍走会话快照，避免误删同名目录。
            const project = resolveProject(args, mem, ctx) || (requested.includes('/') ? requested : '');
            if (!project) return { ok: false, content: '没有指定项目，也没有已选中的项目；清理残留请给出完整路径（如 长篇小说/旧项目）' };
            const result = await port.deleteProject(project);
            if (!result.deleted) {
                return { ok: false, content: `未删除「${project}」：${result.reason || '未知原因'}` };
            }
            // 同一会话里的项目快照必须立即刷新，否则后续 list_projects / get_project_status
            // 仍会看到已删除项目（Agent 工作台与其他视图不同步的根因之一）。
            ctx.projects = port.listProjects?.() ?? ctx.projects.filter(item => item !== project);
            if (ctx.activeProject === project) ctx.activeProject = null;
            return {
                ok: true,
                content: `已彻底删除项目「${project}」及其全部文件`,
                data: { ...result, projects: ctx.projects },
            };
        },
    });

    // ─── 长流程执行结果（v4.21：run_command 之后的闭环）───
    tools.push({
        name: 'get_execution_status',
        kind: 'read',
        description: '查询最近的长流程执行结果（一键成文/章节结算/导出/看板等）：状态、耗时、失败原因、结算回写量（更新/新建/搁置/伏笔闭环）。用 run_command 触发过长流程后必须调用它核对结果，再向用户汇报进展，不要只说「请去界面查看」。',
        parameters: {
            limit: { type: 'number', description: '返回条数（默认 5，最多 20）' },
            project: { type: 'string', description: '只看某个项目（可留空看全部）' },
        },
        required: [],
        sideEffect: 'none', timeoutMs: 5_000,
        execute: async (args, toolCtx) => {
            if (!port.getExecutionLedger) return { ok: false, content: '当前环境不支持读取执行记录' };
            const limit = clampInt(args.limit, 1, 20, 5);
            const mem = toolCtx.memory;
            const project = typeof args.project === 'string' && args.project.trim()
                ? resolveProject(args, mem, ctx)
                : '';
            const records = port.getExecutionLedger(limit).filter(record => !project || record.project === project);
            if (records.length === 0) {
                return {
                    ok: true,
                    content: project
                        ? `「${project}」还没有长流程执行记录。若刚用 run_command 触发过，可能仍在运行或该命令不需要登记（如纯界面跳转）。`
                        : '还没有长流程执行记录。批量生成/结算/导出完成后会自动登记。',
                };
            }
            const lines = records.map((record, index) => {
                const statusText = record.status === 'running' ? '进行中' : record.status === 'done' ? '完成' : '失败';
                const duration = typeof record.finishedAt === 'number'
                    ? `，耗时 ${Math.max(1, Math.round((record.finishedAt - record.startedAt) / 1000))}s`
                    : '';
                const head = `${index + 1}. [${statusText}] ${record.label || record.commandId}${record.project ? ` · ${record.project}` : ''}${duration}`;
                const extras: string[] = [];
                if (record.detail) extras.push(record.detail);
                if (record.failure) extras.push(`失败原因：${record.failure}`);
                if (record.settlement) {
                    const s = record.settlement;
                    const parts = [`更新 ${s.updated}`, `新建 ${s.created}`, `伏笔推进 ${s.updatedForeshadows}`];
                    if (s.missingEntities > 0) parts.push(`搁置 ${s.missingEntities}`);
                    if (s.rejected > 0) parts.push(`拒绝字段 ${s.rejected}`);
                    if (s.linkFieldWrites > 0) parts.push(`链接化 ${s.linkFieldWrites}`);
                    if (s.recordedBehaviors > 0) parts.push(`出场记录 ${s.recordedBehaviors}`);
                    if (s.foreshadowLoop) parts.push(`伏笔闭环${s.foreshadowLoop.pass ? '通过' : '未通过：' + s.foreshadowLoop.summary}`);
                    extras.push(`结算：${parts.join('、')}`);
                }
                return extras.length > 0 ? `${head}\n   ${extras.join('；')}` : head;
            });
            return {
                ok: true,
                content: `最近 ${records.length} 条长流程记录：\n${wrapUntrustedContent(lines.join('\n'), '库内数据')}`,
                data: { count: records.length },
            };
        },
    });

    // ─── 全功能命令 ───
    tools.push({
        name: 'list_commands',
        kind: 'read',
        description: '列出本插件全部可用命令（批量建章/一键成文/质检/结算/导出/世界观生成等）。在用 run_command 之前先用它确认命令 ID。',
        parameters: {},
        required: [],
        sideEffect: 'none',
        execute: async () => {
            if (!port.listCommands) return { ok: false, content: '当前环境不支持列出命令' };
            const commands = port.listCommands();
            if (commands.length === 0) return { ok: true, content: '没有可用命令' };
            const byGroup = new Map<string, string[]>();
            for (const cmd of commands) {
                const list = byGroup.get(cmd.group) || [];
                list.push(`${cmd.name} → ${cmd.id}`);
                byGroup.set(cmd.group, list);
            }
            const parts = [...byGroup.entries()].map(([group, list]) => `【${group}】\n${list.join('\n')}`);
            return { ok: true, content: parts.join('\n\n') };
        },
    });
    tools.push({
        name: 'run_command',
        kind: 'admin',
        description: '执行插件的任意命令（批量建章、一键成文、章节结算、导出成稿等）。执行前必须向用户说明将要运行的命令并确认。先 list_commands 拿到准确命令 ID。',
        parameters: {
            commandId: { type: 'string', description: '命令 ID（来自 list_commands）', required: true },
            reason: { type: 'string', description: '一句话说明为什么要执行该命令' },
            project: { type: 'string', description: '目标项目（库/项目名）；留空用当前项目。执行前会核对项目确实存在' },
        },
        required: ['commandId'],
        sideEffect: 'dangerous', timeoutMs: 30_000,
        execute: async (args, toolCtx) => {
            const commandId = String(args.commandId || '').trim();
            if (!commandId) return { ok: false, content: '缺少 commandId' };
            if (!port.runCommand) return { ok: false, content: '当前环境不支持执行命令' };
            // 只允许执行本插件命令：旧实现会把任意 ID 透传给 Obsidian 命令系统，
            // 模型（或提示注入）可以借此执行 app:delete-file 等破坏性命令。
            if (!/^novel-writer[-:]/.test(commandId)) {
                return {
                    ok: false,
                    content: `拒绝执行 ${commandId}：只能执行本插件命令（novel-writer-*）。请用 list_commands 获取可用 ID。`,
                };
            }
            // S3-7（安全 r3）：显式指定的项目必须真实存在，不能把模型给的字符串
            // 直接当命令目标（否则确认框显示 A、命令实际作用在界面上的 B）。
            const mem = toolCtx.memory;
            const requestedProject = typeof args.project === 'string' ? args.project.trim() : '';
            const targetProject = resolveProject(args, mem, ctx);
            if (requestedProject && !targetProject) {
                return { ok: false, content: `未找到项目「${requestedProject}」；请用 list_projects 确认完整项目路径` };
            }
            // 模式守卫：长篇命令在短篇/剧本项目下会写错目录，直接拒绝并给出替代路径。
            // 命令面板已用 checkCallback 隐藏，但 Agent 走 registry，必须在这里再拦一次。
            const allowedModes = commandAllowedModes(commandId);
            if (allowedModes && port.getProjectStatus) {
                const project = targetProject;
                if (project) {
                    const status = await port.getProjectStatus(project);
                    if (status && !allowedModes.includes(status.mode)) {
                        const expected = allowedModes.map(mode => getCreationModeLabel(mode)).join(' / ');
                        return {
                            ok: false,
                            content: `命令 ${commandId} 仅适用于${expected}项目；当前「${project}」是${getCreationModeLabel(status.mode)}。请改用 open_flow 查看下一步，或调用短篇/剧本对应的工具。`,
                        };
                    }
                }
            }
            // 危险命令必须让用户确认（吸收 dsh user-approval）；没有确认端口时拒绝执行。
            // 若回合层已通过 HarnessApprovalRequest 批准过，这里不再二次弹窗。
            if (isDangerousCommand(commandId) && toolCtx.approvalGranted !== true) {
                if (!port.confirmDangerousAction) {
                    return {
                        ok: false,
                        content: `「${commandId}」属于高成本/破坏性操作，当前界面不支持确认，已拒绝执行。请让用户在界面上手动触发。`,
                    };
                }
                const approved = await port.confirmDangerousAction({
                    title: 'Agent 请求执行高成本命令',
                    // S3-7：确认框必须显示真实目标项目
                    detail: `${commandId}${targetProject ? ` → ${targetProject}` : ' → 当前界面项目'}${args.reason ? `\n原因：${String(args.reason)}` : ''}`,
                });
                if (!approved) {
                    return {
                        ok: false,
                        content: `用户拒绝执行「${commandId}」。不要重复尝试；询问用户希望改用哪种方式继续。`,
                    };
                }
            }
            const ok = await Promise.resolve(port.runCommand(commandId, targetProject || undefined));
            return {
                ok,
                content: ok
                    ? `已执行命令 ${commandId}${targetProject ? `（目标：${targetProject}）` : ''}${args.reason ? `（${String(args.reason)}）` : ''}；长流程（成文/结算/导出）的真实结果稍后用 get_execution_status 查询，不要只说「请去界面看」。`
                    : `命令 ${commandId} 执行失败；请用 list_commands 确认 ID 后重试`,
            };
        },
    });

    // ─── 写作步骤级工具（2026-12-02）：让 Agent 像用户一样逐步推进正文 ───
    tools.push({
        name: 'list_write_steps',
        kind: 'read',
        description: '列出某章的 11 个写作步骤及完成状态（上下文加载/信息规划/情节蒸馏/角色灵魂/大纲摘要/情绪规划/Scene展开/正文生成/质量控制/分析报告/章节结算）。用它判断「下一步该跑哪一步」。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            chapter: { type: 'string', description: '章节名（如「第1章」）', required: true },
        },
        required: ['chapter'],
        sideEffect: 'none',
        timeoutMs: 15_000,
        execute: async (args) => {
            if (!port.listWriteSteps) return { ok: false, content: '当前环境不支持步骤查询' };
            const project = String(args.project || '').trim() || ctx.activeProject || '';
            const steps = await port.listWriteSteps(project, String(args.chapter || '').trim());
            if (!steps) return { ok: false, content: `找不到章节「${args.chapter}」（先用 list_chapters 确认名称）` };
            const lines = steps.map(s => {
                const mark = s.done ? '✅' : '⬜';
                const req = s.required ? '（必需）' : '';
                return `${mark} ${s.index}. ${s.label}${req}${s.key ? ` — key=${s.key}` : ''}`;
            });
            return {
                ok: true,
                content: `【${project} / ${args.chapter}】写作步骤：\n${lines.join('\n')}\n\n下一步通常是第一个「⬜」。用 run_write_step 执行，或用 read_write_step 先看已有产物。`,
                data: { steps },
            };
        },
    });

    tools.push({
        name: 'read_write_step',
        kind: 'read',
        description: '读取某一步已落盘的结果（如信息规划、大纲摘要、Scene 展开、正文、分析报告）。先把内容讲给用户听或用它决定要不要改写这一步。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            chapter: { type: 'string', description: '章节名', required: true },
            stepKey: { type: 'string', description: '步骤 key（来自 list_write_steps）', required: true },
        },
        required: ['chapter', 'stepKey'],
        sideEffect: 'none',
        timeoutMs: 20_000,
        execute: async (args) => {
            if (!port.readWriteStep) return { ok: false, content: '当前环境不支持读取步骤结果' };
            const project = String(args.project || '').trim() || ctx.activeProject || '';
            const result = await port.readWriteStep(
                project,
                String(args.chapter || '').trim(),
                String(args.stepKey || '').trim(),
            );
            if (!result) {
                return { ok: false, content: `「${args.chapter}」还没有 ${args.stepKey} 的结果（可能未执行，或 key 不对）。用 list_write_steps 核对。` };
            }
            return {
                ok: true,
                content: wrapUntrustedContent(`【${result.path}】\n${result.content}`),
                data: { path: result.path, length: result.content.length },
            };
        },
    });

    tools.push({
        name: 'run_write_step',
        kind: 'admin',
        description: '执行单个写作步骤（真正调用引擎跑这一步，不是只打开界面）。可用于「先跑信息规划」「再跑大纲」「重跑 Scene 展开」等逐步推进。执行前先向用户说明要跑哪一步。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            chapter: { type: 'string', description: '章节名', required: true },
            stepKey: { type: 'string', description: '步骤 key（来自 list_write_steps，不能是空 key 的上下文加载/章节结算）', required: true },
        },
        required: ['chapter', 'stepKey'],
        sideEffect: 'dangerous',
        timeoutMs: 10 * 60_000,
        execute: async (args) => {
            if (!port.runWriteStep) return { ok: false, content: '当前环境不支持单步执行' };
            const project = String(args.project || '').trim() || ctx.activeProject || '';
            const stepKey = String(args.stepKey || '').trim();
            if (!stepKey) {
                return { ok: false, content: '上下文加载与章节结算不是可单独执行的步骤，请用 open_full_writer 让用户在界面触发。' };
            }
            const result = await port.runWriteStep(project, String(args.chapter || '').trim(), stepKey);
            if (!result.ok) {
                // 端口返回错误码（UI 层不放中文文案，由这里翻成可读提示）
                const reason = STEP_ERROR_TEXT[String(result.error || '')] || result.error || '未知原因';
                return { ok: false, content: `执行 ${stepKey} 失败：${reason}` };
            }
            return {
                ok: true,
                content: `已执行 ${stepKey}${result.saved ? '并落盘' : '（注意：未检测到结果文件，可能被跳过或失败，用 read_write_step 核对）'}。`,
                data: result,
            };
        },
    });

    tools.push({
        name: 'write_write_step',
        kind: 'write-setting',
        description: '覆写某一步的结果（整份覆盖）。用于「信息规划漏了伏笔，补上后再跑正文」这类人工/AI 修订。只接受 list_write_steps 里的步骤 key。覆写正文请用 write_chapter。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            chapter: { type: 'string', description: '章节名', required: true },
            stepKey: { type: 'string', description: '步骤 key', required: true },
            content: { type: 'string', description: '新的步骤结果全文', required: true },
        },
        required: ['chapter', 'stepKey', 'content'],
        sideEffect: 'dangerous',
        timeoutMs: 20_000,
        execute: async (args) => {
            if (!port.writeWriteStep) return { ok: false, content: '当前环境不支持写入步骤结果' };
            const project = String(args.project || '').trim() || ctx.activeProject || '';
            const result = await port.writeWriteStep(
                project,
                String(args.chapter || '').trim(),
                String(args.stepKey || '').trim(),
                String(args.content ?? ''),
            );
            if (!result.ok) {
                const reason = STEP_ERROR_TEXT[String(result.error || '')] || result.error || '未知原因';
                return { ok: false, content: `写入失败：${reason}` };
            }
            return { ok: true, content: `已覆写 ${args.stepKey}（${result.path}）。后续步骤会用这份新内容。`, data: { path: result.path } };
        },
    });

    // 写作生成选项（2026-12-03 第二批控件的 Agent 入口）。
    // kind = write-setting：改的是设置，不是正文；按 harness 既有分级
    // 由 writeApproval=ask 决定是否弹确认，不额外升级为 dangerous。
    tools.push({
        name: 'get_write_options',
        kind: 'read',
        description: '读取当前正文生成选项：续写衔接模式、内容侧重（多选）、节奏。生成正文前先看一眼，避免与用户预期不符。',
        parameters: {},
        required: [],
        sideEffect: 'none',
        execute: async () => {
            if (!port.getWriteOptions) return { ok: false, content: '当前环境不支持读取写作选项' };
            const options = port.getWriteOptions();
            return { ok: true, content: formatWriteOptions(options), data: { ...options } };
        },
    });
    tools.push({
        name: 'set_write_options',
        kind: 'write-setting',
        description: '修改正文生成选项（部分更新，只改传入的键）。'
            + 'continuationMode：bodyText=上一章实际结尾（默认，衔接最准）/ outlineSummary=上一章大纲摘要（省 token）；'
            + 'contentFocus：多选，只加权重、不增删大纲事件；'
            + 'pacing：fast/medium/slow，只调叙事密度、不改字数目标；pacing 传空串表示清除。'
            + '改完再用 run_write_step 生成正文。',
        parameters: {
            continuationMode: { type: 'string', description: 'bodyText 或 outlineSummary', enum: ['bodyText', 'outlineSummary'] },
            contentFocus: {
                type: 'array',
                description: '内容侧重（可多选）：battle/dialogue/psychology/environment/plot/romance/daily/suspense。传空数组=全部取消',
            },
            pacing: { type: 'string', description: '节奏：fast/medium/slow；空串=清除', enum: ['fast', 'medium', 'slow', ''] },
        },
        required: [],
        sideEffect: 'write',
        timeoutMs: 10_000,
        execute: async (args) => {
            if (!port.setWriteOptions) return { ok: false, content: '当前环境不支持修改写作选项' };
            // 三个键都没传：明确报错，而不是静默成功（否则模型会以为设置生效了）
            if (args.continuationMode === undefined && args.contentFocus === undefined && args.pacing === undefined) {
                return { ok: false, content: '至少要传一个选项（continuationMode / contentFocus / pacing）' };
            }
            const patch: { continuationMode?: string; contentFocus?: readonly string[]; pacing?: string } = {};
            if (args.continuationMode !== undefined) patch.continuationMode = String(args.continuationMode);
            if (args.contentFocus !== undefined) {
                if (!Array.isArray(args.contentFocus)) {
                    return { ok: false, content: 'contentFocus 必须是数组（例如 ["battle","suspense"]）' };
                }
                patch.contentFocus = args.contentFocus.map(item => String(item));
            }
            if (args.pacing !== undefined) patch.pacing = String(args.pacing);
            const result = await port.setWriteOptions(patch);
            const rejectedText = result.rejected.length > 0
                ? `\n\n以下输入被拒绝（未写入）：\n${result.rejected.map(r => `- ${r.field}: ${JSON.stringify(r.value)}（${r.reason}）`).join('\n')}`
                : '';
            return {
                ok: result.rejected.length === 0,
                content: `当前生效选项：\n${formatWriteOptions(result.options)}${rejectedText}`,
                data: { ...result.options, rejected: result.rejected },
            };
        },
    });

    // 文面体检（2026-12-03 口径 A：只读功能返回结构化结果，不再只开弹窗）
    tools.push({
        name: 'precheck_manuscript',
        kind: 'read',
        description: '对项目正文跑文面体检（错别字/重复词/中英标点混用/引号配对/省略号/破折号），纯本地规则不调 AI、不耗 token。'
            + '返回问题总数、按严重度/规则分布、有问题的章节数与前 20 条问题。'
            + '发现大量问题时建议先修再导出，不要直接 run_command 导出成稿。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
        },
        required: [],
        sideEffect: 'none',
        timeoutMs: 60_000,
        execute: async (args) => {
            if (!port.precheckManuscript) return { ok: false, content: '当前环境不支持文面体检' };
            const project = String(args.project || '').trim();
            const summary = await port.precheckManuscript(project);
            if (!summary) {
                return { ok: false, content: `未找到项目${project ? `「${project}」` : ''}；请用 list_projects 确认完整路径` };
            }
            if (summary.total === 0) {
                return {
                    ok: true,
                    content: `文面体检通过：扫描 ${summary.chaptersScanned} 章，未发现问题。`,
                    data: { ...summary },
                };
            }
            const ruleLines = Object.entries(summary.byRule)
                .filter(([, count]) => count > 0)
                .sort((a, b) => b[1] - a[1])
                .map(([rule, count]) => `- ${rule}: ${count}`)
                .join('\n');
            const issueLines = summary.topIssues
                .map(issue => `- [${issue.severity}] ${issue.chapter} 第${issue.line ?? '?'}行 ${issue.rule}：${issue.message}`)
                .join('\n');
            return {
                ok: true,
                content: `文面体检：扫描 ${summary.chaptersScanned} 章，${summary.chaptersWithIssues} 章有问题，共 ${summary.total} 处`
                    + `（error ${summary.bySeverity.error} / warning ${summary.bySeverity.warning} / info ${summary.bySeverity.info}）。\n`
                    + `按规则：\n${ruleLines}\n\n前 ${summary.topIssues.length} 条：\n${issueLines}\n\n`
                    + '（完整列表与行列跳转仍在「文面体检」弹窗里；这里只给前 20 条用于判断。）',
                data: { ...summary },
            };
        },
    });

    // 项目体检（2026-12-03 口径 A：只读结构化返回）
    tools.push({
        name: 'check_project_health',
        kind: 'read',
        description: '检查项目结构健康度：重复正文、未结算章节、frontmatter 异常、正文目录孤儿文件。'
            + '纯本地扫描不调 AI。生成/导出前先跑一次，能提前发现「同一章有多份正文」这类会导致导出错乱的问题。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
        },
        required: [],
        sideEffect: 'none',
        timeoutMs: 60_000,
        execute: async (args) => {
            if (!port.checkProjectHealth) return { ok: false, content: '当前环境不支持项目体检' };
            const project = String(args.project || '').trim();
            const summary = await port.checkProjectHealth(project);
            if (!summary) {
                return { ok: false, content: `未找到项目${project ? `「${project}」` : ''}；请用 list_projects 确认完整路径` };
            }
            if (summary.total === 0) {
                return {
                    ok: true,
                    content: `项目体检通过：《${summary.project}》（${summary.mode}），检查 ${summary.checkedBodies} 份正文，未发现问题。`,
                    data: { ...summary },
                };
            }
            const kindLines = Object.entries(summary.byKind)
                .filter(([, count]) => count > 0)
                .sort((a, b) => b[1] - a[1])
                .map(([kind, count]) => `- ${kind}: ${count}`)
                .join('\n');
            const issueLines = summary.topIssues
                .map(issue => `- [${issue.severity}] ${issue.kind} ${issue.label}：${issue.detail}（${issue.path}）`)
                .join('\n');
            return {
                ok: true,
                content: `项目体检：《${summary.project}》（${summary.mode}），检查 ${summary.checkedBodies} 份正文，`
                    + `发现 ${summary.total} 个问题。\n按类别：\n${kindLines}\n\n前 ${summary.topIssues.length} 条：\n${issueLines}\n\n`
                    + '（完整列表在「项目体检」弹窗里；这里只给前 20 条用于判断优先级。）',
                data: { ...summary },
            };
        },
    });

    // 稿件编译（2026-12-03 口径 A：导出前置检查，只编译不落盘）
    tools.push({
        name: 'compile_manuscript',
        kind: 'read',
        description: '编译全书稿件并返回统计（章数/卷数/总字数/空章数），**不写文件**。'
            + '用途：导出前先确认篇幅与空章，或回答「全书多少字」。'
            + '真正导出成稿（生成文件）仍需 run_command EXPORT_MANUSCRIPT 或用户手动操作。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            format: { type: 'string', description: '输出格式', enum: ['markdown', 'text', 'html'] },
            includeVolumeHeadings: { type: 'boolean', description: '是否输出卷标题（默认 true）' },
            includeChapterTitles: { type: 'boolean', description: '是否输出章标题（默认 true）' },
        },
        required: [],
        sideEffect: 'none',
        timeoutMs: 120_000,
        execute: async (args) => {
            if (!port.compileManuscript) return { ok: false, content: '当前环境不支持编译稿件' };
            const project = String(args.project || '').trim();
            const format = (String(args.format || 'markdown') || 'markdown') as 'markdown' | 'text' | 'html';
            const result = await port.compileManuscript(project, {
                format,
                includeVolumeHeadings: args.includeVolumeHeadings !== false,
                includeChapterTitles: args.includeChapterTitles !== false,
            });
            if (!result) {
                return { ok: false, content: `项目${project ? `「${project}」` : ''}没有可编译的正文，或项目不存在（用 list_projects 确认）` };
            }
            const emptyNote = result.emptyChapters > 0
                ? `，其中 ${result.emptyChapters} 个为空（可能还没写正文）`
                : '';
            return {
                ok: true,
                content: `编译完成（${result.format}）：${result.volumeCount} 卷 / ${result.chapterCount} 章 / ${result.wordCount} 字${emptyNote}。`
                    + `编译产物约 ${result.contentChars} 字符（未写文件）。`
                    + (result.emptyChapters > 0 ? ' 建议先用 check_project_health 排查空章再导出。' : ''),
                data: { ...result },
            };
        },
    });

    // 单章连贯性审查（2026-12-03 口径 A：长流程补无头入口）
    tools.push({
        name: 'review_chapter',
        kind: 'read',
        description: '对单章跑连贯性审查（跨章衔接、人物状态、时间线、逻辑断裂），'
            + '返回审查报告正文，同时把报告落盘到步骤目录（不改正文）。'
            + '审查会调用 AI，但结果只读不改数据；发现严重问题时再让用户决定是否修订。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            chapter: { type: 'string', description: '章节名（如「第1章」）', required: true },
        },
        required: ['chapter'],
        sideEffect: 'none',
        timeoutMs: 180_000,
        execute: async (args) => {
            if (!port.reviewChapter) return { ok: false, content: '当前环境不支持连贯性审查' };
            const project = String(args.project || '').trim();
            const chapter = String(args.chapter || '').trim();
            const result = await port.reviewChapter(project, chapter);
            if (!result.ok) {
                const reasonMap: Record<string, string> = {
                    'project-not-found': `未找到项目${project ? `「${project}」` : ''}；请用 list_projects 确认完整路径`,
                    'missing-chapter': '缺少 chapter 参数',
                    'chapter-not-found': `未找到章节「${chapter}」；请用 list_chapters 确认章节名`,
                    'chapter-dir-mismatch': '章节路径不符合标准结构（不在 03-大纲与章节/正文/第N卷/ 下）',
                    'report-missing': '审查未产出报告（可能 AI 调用失败），请检查模型配置后重试',
                };
                const reason = reasonMap[String(result.error || '')] || result.error || '未知原因';
                return { ok: false, content: `审查失败：${reason}` };
            }
            const content = String(result.content || '').trim();
            // 报告带 frontmatter 与「本报告不修改任何文件」尾注，正文部分足够模型判断
            return {
                ok: true,
                content: `审查完成：《${chapter}》。报告已落盘（${result.path}）。\n\n${content}`,
                data: { path: result.path },
            };
        },
    });

    // 定向修订（2026-12-03 口径 A：写正文类，按 harness 分级走 write 审批）
    tools.push({
        name: 'revise_chapter',
        kind: 'write-prose',
        description: '对单章跑定向修订闭环：先校验找出问题，只改问题处，落盘后复检；'
            + '有长度/内容守卫（改不出改进就保留原稿）与轮次上限，不会无限重写。'
            + '**会修改正文文件**。建议先用 review_chapter 或 run_write_step qualityControl 看问题，再决定是否修订。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            chapter: { type: 'string', description: '章节名（如「第1章」）', required: true },
            maxRounds: { type: 'number', description: '最大修订轮次（默认 2，最多 5）' },
            maxTasks: { type: 'number', description: '每轮最多修改的问题数（默认 5）' },
        },
        required: ['chapter'],
        sideEffect: 'write',
        timeoutMs: 300_000,
        execute: async (args) => {
            if (!port.reviseChapter) return { ok: false, content: '当前环境不支持定向修订' };
            const project = String(args.project || '').trim();
            const chapter = String(args.chapter || '').trim();
            const options: { maxRounds?: number; maxTasks?: number } = {};
            if (args.maxRounds !== undefined) options.maxRounds = clampInt(args.maxRounds, 1, 5, 2);
            if (args.maxTasks !== undefined) options.maxTasks = clampInt(args.maxTasks, 1, 20, 5);
            const result = await port.reviseChapter(project, chapter, options);
            if (!result.ok) {
                const reason = String(result.error || '');
                const text = reason === 'project-not-found'
                    ? `未找到项目${project ? `「${project}」` : ''}；请用 list_projects 确认完整路径`
                    : reason === 'missing-chapter'
                        ? '缺少 chapter 参数'
                        : `修订失败：${reason || '未知原因'}`;
                return { ok: false, content: text };
            }
            const roundText = result.rounds && result.rounds.length > 0
                ? `每轮问题数：${result.rounds.join(' → ')}`
                : '未产生修订轮次';
            const verdict = result.passed
                ? '复检通过'
                : '复检未通过，已标记待人工处理（未强行改坏原稿）';
            return {
                ok: true,
                content: `定向修订完成：《${chapter}》。${verdict}。`
                    + `${result.wrote ? '正文已更新。' : '正文未变更（守卫拦截或无需修改）。'}`
                    + `\n${roundText}`
                    + (result.abortedReason ? `\n中止原因：${result.abortedReason}` : '')
                    + (result.pendingHuman ? '\n建议：把仍未通过的问题列给用户，由其决定是否手工修改。' : ''),
                data: { ...result },
            };
        },
    });

    // 批量建章（2026-12-03 口径 A：写文件类，幂等可重跑）
    tools.push({
        name: 'batch_create_chapters',
        kind: 'write-setting',
        description: '按全书规划（分卷大纲）批量创建章节骨架：每章 8 个步骤空文件 + 正文空文件。'
            + '幂等——已存在的文件一律跳过，可安全重跑。'
            + '**不调 AI、不写正文内容**，只建骨架；建完后用 run_write_step 逐步填充。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
        },
        required: [],
        sideEffect: 'write',
        timeoutMs: 180_000,
        execute: async (args) => {
            if (!port.batchCreateChapters) return { ok: false, content: '当前环境不支持批量建章' };
            const project = String(args.project || '').trim();
            const result = await port.batchCreateChapters(project);
            if (!result.ok) {
                if (result.error === 'project-not-found') {
                    return { ok: false, content: `未找到项目${project ? `「${project}」` : ''}；请用 list_projects 确认完整路径` };
                }
                if (result.error === 'no-volume-plan') {
                    return {
                        ok: false,
                        content: '该项目没有可解析的分卷大纲（全书规划为空或格式不匹配）。'
                            + '请先用 PLAN_BOOK 生成全书规划，或检查分卷大纲文件。',
                    };
                }
                return { ok: false, content: `建章失败：${result.error || '未知原因'}` };
            }
            const failureText = (result.failures ?? []).length > 0
                ? `\n失败 ${result.failures!.length} 章：\n${result.failures!.slice(0, 10).map(item => `- ${item}`).join('\n')}`
                : '';
            const invalidText = (result.invalidFiles ?? []).length > 0
                ? `\n落盘异常 ${result.invalidFiles!.length} 项：\n${result.invalidFiles!.slice(0, 10).map(item => `- ${item}`).join('\n')}`
                : '';
            const healthy = (result.failures ?? []).length === 0 && (result.invalidFiles ?? []).length === 0;
            return {
                ok: healthy,
                content: `批量建章完成：${result.volumes} 卷 / ${result.createdChapters}/${result.totalChapters} 章，新建 ${result.createdFiles} 个文件。`
                    + (healthy ? '落盘校验通过。' : `\n存在异常，请修复后重跑（已存在的文件会自动跳过）。`)
                    + failureText + invalidText,
                data: { ...result },
            };
        },
    });

    // 章节结算（2026-12-03 口径 A：高危写操作，走 dangerous 确认）
    tools.push({
        name: 'settle_chapter',
        kind: 'write-prose',
        description: '结算单章：把分析报告里的 UPDATE_*/NEW_*/RELATION 指令回写到实体卡、伏笔库、'
            + '时间线、关系图与账本，写结算表与状态快照，并把正文标 settled。'
            + '**会大量修改数据**，且重复结算会再写一遍（追加类已按章去重，但手改过的实体可能被覆盖）。'
            + '默认拒绝重跑已结算的章；确需重跑必须显式 allowRerun=true 并先向用户说明风险。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            chapter: { type: 'string', description: '章节名（如「第1章」）', required: true },
            allowRerun: { type: 'boolean', description: '允许重新结算已 settled 的章（默认 false，风险自负）' },
            allowLight: { type: 'boolean', description: '无分析报告时允许执行轻结算（只更实体出场状态，默认 false）' },
        },
        required: ['chapter'],
        sideEffect: 'dangerous',
        timeoutMs: 300_000,
        execute: async (args) => {
            if (!port.settleChapter) return { ok: false, content: '当前环境不支持章节结算' };
            const project = String(args.project || '').trim();
            const chapter = String(args.chapter || '').trim();
            const result = await port.settleChapter(project, chapter, {
                allowRerun: args.allowRerun === true,
                allowLight: args.allowLight === true,
            });
            if (!result.ok) {
                if (result.error === 'project-not-found') {
                    return { ok: false, content: `未找到项目${project ? `「${project}」` : ''}；请用 list_projects 确认完整路径` };
                }
                if (result.error === 'chapter-not-found') {
                    return { ok: false, content: `未找到章节「${chapter}」；请用 list_chapters 确认章节名` };
                }
                if (result.error === 'missing-chapter') return { ok: false, content: '缺少 chapter 参数' };
                if (result.aborted === 'user-declined') {
                    return {
                        ok: false,
                        content: `「${chapter}」已经结算过，重跑会再写一遍实体/伏笔/时间线。`
                            + '未执行。如需重跑，先向用户说明风险并让用户确认，再带 allowRerun=true 重试。',
                    };
                }
                if (result.aborted === 'no-report') {
                    return {
                        ok: false,
                        content: `「${chapter}」没有分析报告，未执行。`
                            + '要么先在流水线跑「分析报告」步骤，要么让用户确认后带 allowLight=true 执行轻结算（只更新实体出场状态）。',
                    };
                }
                if (result.aborted === 'empty-instructions') {
                    return {
                        ok: false,
                        content: `「${chapter}」的分析报告没有解析出可应用指令（UPDATE_*/NEW_*/RELATION），未写结算表、未标记 settled。`
                            + '请检查报告内容，或改用轻结算。',
                    };
                }
                if (result.aborted === 'rolled-back') {
                    return {
                        ok: false,
                        content: `「${chapter}」结算失败并已回滚（${result.failure || '未知原因'}）；未写结算表、未标记 settled。请修正报告后重试。`,
                    };
                }
                if (result.aborted === 'rollback-incomplete') {
                    return {
                        ok: false,
                        content: `「${chapter}」结算失败，回滚不完整（${result.failure || '未知原因'}）；未写结算表，但部分文件可能仍处于半改状态。请让用户先在章节版本历史手动核对，再重试。`,
                    };
                }
                if (result.aborted === 'partial-failure') {
                    return {
                        ok: false,
                        content: `「${chapter}」结算失败（${result.failure || '未知原因'}）；附加步骤（关系/承诺账本/角色弧线）已写入部分无法回滚。请让用户先人工核对这些数据，再重试结算。`,
                    };
                }
                if (result.aborted === 'light-partial') {
                    return {
                        ok: false,
                        content: `「${chapter}」轻结算部分失败（${result.failure || '未知原因'}）；本章未标记 settled。轻结算幂等，修正失败项后重跑即可修复。`,
                    };
                }
                return { ok: false, content: `结算失败：${result.error || result.failure || '未知原因'}` };
            }
            if (result.mode === 'light') {
                return {
                    ok: true,
                    content: `轻结算完成：「${chapter}」已按正文 frontmatter 更新实体出场状态（${result.wordCount ?? 0} 字）。`
                        + '轻结算**不**更新关系/伏笔/时间线/成长记录。',
                    data: { ...result },
                };
            }
            const warn = result.artifactWarning ? `\n注意：${result.artifactWarning}` : '';
            return {
                ok: true,
                content: `结算完成：「${chapter}」更新 ${result.updated ?? 0} 项，新建 ${result.created ?? 0} 项；正文已标 settled。${warn}`,
                data: { ...result },
            };
        },
    });

    // 蒸馏（2026-12-03 口径 A：写数据类，幂等可重跑）
    tools.push({
        name: 'scan_distill',
        kind: 'read',
        description: '扫描项目的蒸馏候选：列出缺失/过时/已完成的章节摘要。'
            + '蒸馏 = 从正文提取章尾悬念/章首承接/事件流等结构化记忆，写进剧情记忆供后续章节使用。'
            + '先扫描确认有多少待处理，再决定是否 run_distill_batch。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
        },
        required: [],
        sideEffect: 'none',
        timeoutMs: 60_000,
        execute: async (args) => {
            if (!port.scanDistill) return { ok: false, content: '当前环境不支持蒸馏扫描' };
            const project = String(args.project || '').trim();
            const summary = await port.scanDistill(project);
            if (!summary) {
                return { ok: false, content: `未找到项目${project ? `「${project}」` : ''}；请用 list_projects 确认完整路径` };
            }
            if (summary.pending === 0) {
                return {
                    ok: true,
                    content: `蒸馏状态：共 ${summary.total} 章，已全部完成（${summary.done}），无需处理。`,
                    data: { ...summary },
                };
            }
            return {
                ok: true,
                content: `蒸馏状态：共 ${summary.total} 章，待处理 ${summary.pending} 章`
                    + `（缺失 ${summary.missing} / 过时 ${summary.stale} / 失败 ${summary.failed}），已完成 ${summary.done}。`
                    + '\n可用 run_distill_batch 批量处理（只跑待处理章节，已完成的跳过）。',
                data: { ...summary },
            };
        },
    });
    tools.push({
        name: 'run_distill_batch',
        kind: 'write-setting',
        description: '批量蒸馏待处理章节（缺失/过时/失败）。每章调一次 AI 提取结构化记忆并落盘，'
            + '已完成的章节自动跳过（幂等可重跑）。不修改正文。'
            + '章节多时耗时与 token 消耗较大，建议先用 scan_distill 看数量再决定。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
        },
        required: [],
        sideEffect: 'write',
        timeoutMs: 600_000,
        execute: async (args) => {
            if (!port.runDistillBatch) return { ok: false, content: '当前环境不支持批量蒸馏' };
            const project = String(args.project || '').trim();
            const result = await port.runDistillBatch(project);
            if (!result.ok) {
                if (result.error === 'project-not-found') {
                    return { ok: false, content: `未找到项目${project ? `「${project}」` : ''}；请用 list_projects 确认完整路径` };
                }
                return { ok: false, content: `蒸馏失败：${result.error || '未知原因'}` };
            }
            if ((result.pending ?? 0) === 0) {
                return { ok: true, content: '没有待蒸馏的章节（全部已完成）。', data: { ...result } };
            }
            const errorText = (result.errors ?? []).length > 0
                ? `\n失败详情：\n${result.errors!.slice(0, 10).map(item => `- ${item}`).join('\n')}`
                : '';
            const wbFailed = result.writebackFailed ?? 0;
            const wbErrors = result.writebackErrors ?? [];
            let wb = '';
            if (result.writebackApplied) {
                wb = wbFailed > 0
                    ? `\n回写权威数据未全部成功：成功 ${result.writebackAppliedCount ?? 0} 章，失败 ${wbFailed} 章。`
                    : `\n已按 writeback 模式回写权威数据（${result.writebackAppliedCount ?? 0} 章）。`;
                if (wbErrors.length > 0) {
                    wb += `\n回写失败详情：\n${wbErrors.slice(0, 10).map(item => `- ${item}`).join('\n')}`;
                }
            }
            return {
                ok: (result.failed ?? 0) === 0 && !result.cancelled && wbFailed === 0,
                content: `批量蒸馏完成：处理 ${result.pending} 章，成功 ${result.saved}，失败 ${result.failed}。`
                    + (result.cancelled ? '（已取消）' : '') + wb + errorText,
                data: { ...result },
            };
        },
    });

    // 生成后校验（2026-12-03 口径 A：质量闭环的只读入口）
    tools.push({
        name: 'check_chapter',
        kind: 'read',
        description: '跑单章的生成后校验（B1 四项检查：人物/时间线/伏笔/逻辑一致性），'
            + '返回是否通过、各严重度计数与前 20 条问题。只读不改正文。'
            + '未通过时可用 revise_chapter 只改问题处。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            chapter: { type: 'string', description: '章节名（如「第1章」）', required: true },
        },
        required: ['chapter'],
        sideEffect: 'none',
        timeoutMs: 120_000,
        execute: async (args) => {
            if (!port.checkChapter) return { ok: false, content: '当前环境不支持生成后校验' };
            const project = String(args.project || '').trim();
            const chapter = String(args.chapter || '').trim();
            const result = await port.checkChapter(project, chapter);
            if (!result.ok) {
                if (result.error === 'project-not-found') {
                    return { ok: false, content: `未找到项目${project ? `「${project}」` : ''}；请用 list_projects 确认完整路径` };
                }
                if (result.error === 'missing-chapter') return { ok: false, content: '缺少 chapter 参数' };
                return { ok: false, content: `校验失败：${result.error || '未知原因'}` };
            }
            const counts = result.counts ?? {};
            const countText = Object.entries(counts)
                .filter(([, n]) => n > 0)
                .map(([level, n]) => `${level} ${n}`)
                .join(' / ') || '无问题';
            if (result.passed) {
                return { ok: true, content: `校验通过：《${chapter}》（${countText}）。`, data: { ...result } };
            }
            const issueLines = (result.issues ?? [])
                .map(issue => `- [${issue.severity}] ${issue.kind}：${issue.message}${issue.suggestion ? `（建议：${issue.suggestion}）` : ''}`)
                .join('\n');
            return {
                ok: true,
                content: `校验未通过：《${chapter}》（${countText}）。\n前 ${(result.issues ?? []).length} 条问题：\n${issueLines}\n\n`
                    + '可用 revise_chapter 只改这些问题（有守卫保护原稿）。',
                data: { ...result },
            };
        },
    });

    // 实体生成（2026-12-03 口径 A：写数据，需要世界观）
    tools.push({
        name: 'generate_entities',
        kind: 'write-setting',
        description: '生成并落盘一批实体卡（势力 / 地点 / 物品功法）。'
            + '需要项目已有世界观（缺世界观会返回 no-worldview，先用 generate_worldview）。'
            + '会调用 AI 并按模板落盘到对应实体目录；同名实体默认跳过（不覆盖）。'
            + '角色卡有独立的解析/补全流程，暂不在此工具内。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            kind: { type: 'string', description: '实体种类', enum: ['factions', 'locations', 'items'], required: true },
            count: { type: 'number', description: '生成数量（默认 3，最多 20）' },
            customPrompt: { type: 'string', description: '自定义生成要求（题材/风格/限制）' },
            names: { type: 'array', description: '指定名称列表（可选；不传则让 AI 自己起名）' },
        },
        required: ['kind'],
        sideEffect: 'write',
        timeoutMs: 300_000,
        execute: async (args) => {
            if (!port.generateEntities) return { ok: false, content: '当前环境不支持实体生成' };
            const kind = String(args.kind || '').trim();
            if (kind !== 'factions' && kind !== 'locations' && kind !== 'items') {
                return { ok: false, content: 'kind 只能是 factions / locations / items' };
            }
            const project = String(args.project || '').trim();
            const options: { count?: number; customPrompt?: string; names?: string[] } = {};
            if (args.count !== undefined) options.count = clampInt(args.count, 1, 20, 3);
            if (args.customPrompt !== undefined) options.customPrompt = String(args.customPrompt);
            if (Array.isArray(args.names)) options.names = args.names.map(item => String(item));

            const result = await port.generateEntities(project, kind, options);
            const kindLabel = kind === 'factions' ? '势力' : kind === 'locations' ? '地点' : '物品';
            if (!result.ok && result.error === 'no-worldview') {
                return {
                    ok: false,
                    content: '该项目还没有世界观，无法按世界观生成实体。'
                        + '请先用 generate_worldview 生成世界观（或让用户手动填写），再重试。',
                };
            }
            if (!result.ok && result.error === 'empty-result') {
                return { ok: false, content: `AI 未返回任何${kindLabel}（可能被内容策略拦截或模型异常），请重试或调整 customPrompt` };
            }
            if (!result.ok && result.error === 'project-not-found') {
                return { ok: false, content: `未找到项目${project ? `「${project}」` : ''}；请用 list_projects 确认完整路径` };
            }
            if (!result.ok && result.error) {
                return { ok: false, content: `生成失败：${result.error}` };
            }
            const saved = result.saved;
            if (!saved) return { ok: false, content: '生成完成但未取得落盘结果，请用 list_chapters 或项目体检确认' };
            const failureText = saved.failures.length > 0
                ? `\n落盘失败 ${saved.failed} 个：\n${saved.failures.slice(0, 10).map(item => `- ${item.name}：${item.error}`).join('\n')}`
                : '';
            return {
                ok: saved.failed === 0,
                content: `已生成 ${result.generated} 个${kindLabel}：新建 ${saved.created}，改名保存 ${saved.renamed}，跳过（已存在）${saved.skipped}，失败 ${saved.failed}。`
                    + failureText,
                data: { ...result },
            };
        },
    });
    tools.push({
        name: 'generate_worldview',
        kind: 'write-setting',
        description: '生成并写入「世界观总览」。**会覆盖已有世界观文件**，'
            + '因此覆盖前应先确认用户可以接受；若已有世界观只想补充，请改用 write_file 或 patch_file。'
            + '生成实体之前必须先生成世界观。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            genre: { type: 'string', description: '题材（如 都市/玄幻/科幻）' },
            theme: { type: 'string', description: '主题/基调' },
            customPrompt: { type: 'string', description: '自定义要求' },
        },
        required: [],
        sideEffect: 'write',
        timeoutMs: 300_000,
        execute: async (args) => {
            if (!port.generateWorldview) return { ok: false, content: '当前环境不支持世界观生成' };
            const project = String(args.project || '').trim();
            const options: { genre?: string; theme?: string; customPrompt?: string } = {};
            if (args.genre !== undefined) options.genre = String(args.genre);
            if (args.theme !== undefined) options.theme = String(args.theme);
            if (args.customPrompt !== undefined) options.customPrompt = String(args.customPrompt);
            const result = await port.generateWorldview(project, options);
            if (!result.ok) {
                if (result.error === 'project-not-found') {
                    return { ok: false, content: `未找到项目${project ? `「${project}」` : ''}；请用 list_projects 确认完整路径` };
                }
                if (result.error === 'empty-result') {
                    return { ok: false, content: 'AI 未返回世界观内容（可能被内容策略拦截或模型异常），请重试或调整题材/主题' };
                }
                return { ok: false, content: `世界观生成失败：${result.error || '未知原因'}` };
            }
            return {
                ok: true,
                content: `世界观已生成并写入（${result.chars ?? 0} 字符）。接下来可以用 generate_entities 生成势力/地点/物品。`,
                data: { ...result },
            };
        },
    });

    // 短篇/剧本专属文档（2026-12-03 口径 A：覆盖 5 条同构命令）
    tools.push({
        name: 'generate_mode_doc',
        kind: 'write-setting',
        description: '生成并写入短篇/剧本专属文档。kind 取值：'
            + 'storyCore（短篇故事核）/ outline（短篇分节大纲 或 剧本分集大纲，取决于 mode）/ '
            + 'bible（剧本场景圣经）/ storyboard（剧本分镜表）。'
            + '**已有内容时默认拒绝覆盖**（返回 already-exists），需显式 overwrite=true 才替换。'
            + '写盘前会核对项目模式与 kind 是否匹配，防止写错目录。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            mode: { type: 'string', description: '创作模式', enum: ['short', 'script'], required: true },
            kind: { type: 'string', description: '文档类型', enum: ['storyCore', 'outline', 'bible', 'storyboard'], required: true },
            instruction: { type: 'string', description: '生成要求（题材/风格/篇幅等）' },
            overwrite: { type: 'boolean', description: '已有内容时是否覆盖（默认 false，覆盖会丢失手写内容）' },
        },
        required: ['mode', 'kind'],
        sideEffect: 'write',
        timeoutMs: 300_000,
        execute: async (args) => {
            if (!port.generateModeDoc) return { ok: false, content: '当前环境不支持模式文档生成' };
            const mode = String(args.mode || '').trim();
            const kind = String(args.kind || '').trim();
            if (mode !== 'short' && mode !== 'script') {
                return { ok: false, content: 'mode 只能是 short / script' };
            }
            if (!['storyCore', 'outline', 'bible', 'storyboard'].includes(kind)) {
                return { ok: false, content: 'kind 只能是 storyCore / outline / bible / storyboard' };
            }
            const project = String(args.project || '').trim();
            const result = await port.generateModeDoc(
                project,
                mode,
                kind as 'storyCore' | 'outline' | 'bible' | 'storyboard',
                {
                    instruction: args.instruction !== undefined ? String(args.instruction) : undefined,
                    overwrite: args.overwrite === true,
                },
            );
            if (!result.ok) {
                const err = String(result.error || '');
                if (err === 'project-not-found') {
                    return { ok: false, content: `未找到项目${project ? `「${project}」` : ''}；请用 list_projects 确认完整路径` };
                }
                if (err.startsWith('mode-mismatch:')) {
                    const actual = err.split(':')[1];
                    return { ok: false, content: `项目实际模式是 ${actual}，与请求的 ${mode} 不符；请确认 mode 参数或换项目` };
                }
                if (err === 'mode-unknown') {
                    return { ok: false, content: '无法识别项目模式（项目元数据缺失或损坏），请先用项目体检检查' };
                }
                if (err.startsWith('kind-mismatch:')) {
                    const parts = err.split(':');
                    return { ok: false, content: `kind=${parts[1]} 只适用于 ${parts[2]} 项目；请确认 mode 参数或换项目` };
                }
                if (err === 'already-exists') {
                    return {
                        ok: false,
                        content: `「${result.path}」已有内容，已拒绝覆盖。`
                            + '若确实要重新生成，先向用户确认会丢失手写内容，再带 overwrite=true 重试；'
                            + '若只想局部修改，请用 patch_file。',
                    };
                }
                if (err === 'empty-result') {
                    return { ok: false, content: 'AI 未返回内容（可能被内容策略拦截或模型异常），请重试或调整 instruction' };
                }
                return { ok: false, content: `生成失败：${err || '未知原因'}` };
            }
            return {
                ok: true,
                content: `已生成并写入（${result.chars ?? 0} 字符）：${result.path}`,
                data: { ...result },
            };
        },
    });

    // 项目重命名（2026-12-03 口径 A：admin 级高风险写操作）
    tools.push({
        name: 'rename_project',
        kind: 'admin',
        description: '重命名项目（移动整个项目目录，并迁移版本/偏好/会话等外部状态）。'
            + '**高风险**：会改变项目路径，之前用到旧路径的记录会失效。执行前必须向用户确认新名称。'
            + '拒绝重命名模式库根目录（如「长篇小说」）与非项目目录。',
        parameters: {
            project: { type: 'string', description: '当前项目路径（省略用当前项目）' },
            newName: { type: 'string', description: '新的项目名（不含 / 等路径分隔符）', required: true },
        },
        required: ['newName'],
        sideEffect: 'dangerous',
        timeoutMs: 60_000,
        execute: async (args) => {
            if (!port.renameProject) return { ok: false, content: '当前环境不支持项目重命名' };
            const project = String(args.project || '').trim();
            const newName = String(args.newName || '').trim();
            if (!newName) return { ok: false, content: '缺少 newName' };
            const result = await port.renameProject(project, newName);
            if (!result.ok) {
                const err = String(result.error || '');
                if (err === 'project-not-found') {
                    return { ok: false, content: `未找到项目${project ? `「${project}」` : ''}；请用 list_projects 确认完整路径` };
                }
                return { ok: false, content: `重命名失败：${err || '未知原因'}` };
            }
            const warnText = (result.warnings ?? []).length > 0
                ? `\n注意：\n${result.warnings!.map(w => `- ${w}`).join('\n')}`
                : '';
            const stateNote = result.stateComplete === false
                ? '\n⚠️ 外部状态迁移不完整，部分历史（版本/会话/偏好）可能仍指向旧路径。'
                : '';
            return {
                ok: true,
                content: `项目已重命名：${result.oldProject} → ${result.newProject}${stateNote}${warnText}`,
                data: { ...result },
            };
        },
    });

    // 导入示例项目（2026-12-03 口径 A）
    tools.push({
        name: 'import_example_project',
        kind: 'write-setting',
        description: '导入内置示例项目（含世界观/人物/大纲/正文样例），用于快速了解插件。'
            + '幂等：已存在时只补缺失文件，不覆盖用户改过的内容。',
        parameters: {},
        required: [],
        sideEffect: 'write',
        timeoutMs: 120_000,
        execute: async () => {
            if (!port.importExampleProject) return { ok: false, content: '当前环境不支持导入示例项目' };
            const result = await port.importExampleProject();
            if (!result.ok) return { ok: false, content: `导入失败：${result.error || '未知原因'}` };
            if (result.created) {
                return { ok: true, content: `已创建示例项目「${result.project}」。可用 list_chapters 查看其结构。`, data: { ...result } };
            }
            if ((result.repaired ?? 0) > 0) {
                return {
                    ok: true,
                    content: `示例项目「${result.project}」已存在，本次补齐 ${result.repaired} 个缺失文件（未覆盖已有内容）。`,
                    data: { ...result },
                };
            }
            return { ok: true, content: `示例项目「${result.project}」已完整存在，未做改动。`, data: { ...result } };
        },
    });

    // 清理旧会话（admin 级删除）
    tools.push({
        name: 'prune_sessions',
        kind: 'admin',
        description: '清理超出保留上限的旧 AI 分析会话与 Agent 会话（最近各 30 个不动）。'
            + '**删除操作不可恢复**，执行前应向用户确认。返回各目标删除数量。',
        parameters: {},
        required: [],
        sideEffect: 'dangerous',
        timeoutMs: 60_000,
        execute: async () => {
            if (!port.pruneSessions) return { ok: false, content: '当前环境不支持会话清理' };
            const result = await port.pruneSessions();
            if (!result.ok) return { ok: false, content: `清理失败：${result.error || '未知原因'}` };
            if ((result.total ?? 0) === 0) {
                return { ok: true, content: '没有需要清理的旧会话（最近各 30 个以内不动）。', data: { ...result } };
            }
            const detail = (result.byTarget ?? [])
                .map(item => `${item.label} ${item.removed} 个`)
                .join('、');
            return {
                ok: true,
                content: `会话清理完成：共删除 ${result.total} 个（${detail}）。`,
                data: { ...result },
            };
        },
    });

    // 元文件备份（写副本，不动原文件）
    tools.push({
        name: 'backup_meta_files',
        kind: 'write-setting',
        description: '把 `元文件/` 整目录备份到带时间戳的新目录（如 元文件_备份_20261204_0915）。'
            + '**不改原文件**，只复制；适合在批量维护/迁移前留一份。',
        parameters: {},
        required: [],
        sideEffect: 'write',
        timeoutMs: 120_000,
        execute: async () => {
            if (!port.backupMetaFiles) return { ok: false, content: '当前环境不支持元文件备份' };
            const result = await port.backupMetaFiles();
            // 扫描阶段读不出来的目录会被 engine/meta-backup-service 记进 scanFailures：
            // 这些目录下的文件根本没进备份，不能按 ok 之外的普通错误一笔带过（AR34）。
            const scanFailures = result.scanFailures ?? [];
            if (scanFailures.length > 0) {
                const shown = scanFailures.slice(0, 5).map(f => `- ${f}`).join('\n');
                const more = scanFailures.length > 5 ? `\n…另有 ${scanFailures.length - 5} 个目录未列出` : '';
                const copyFailed = (result.failed ?? 0) > 0 ? `，${result.failed} 个文件复制失败` : '';
                return {
                    ok: false,
                    content: `备份不完整：${scanFailures.length} 个目录读取失败，其下文件未进备份（已复制 ${result.copied ?? 0} 个${copyFailed}）：\n${shown}${more}\n\n`
                        + '请检查目录权限或同步状态后重试；不要把本次备份当作完整备份。',
                    data: { ...result },
                };
            }
            if (!result.ok) {
                if (result.error === 'meta-empty') {
                    return { ok: false, content: '`元文件/` 目录为空或不存在，没有可备份的内容' };
                }
                const failText = (result.failures ?? []).length > 0
                    ? `\n失败文件（前 ${result.failures!.length} 个）：\n${result.failures!.map(f => `- ${f}`).join('\n')}`
                    : '';
                return {
                    ok: false,
                    content: `备份不完整：${result.copied ?? 0} 个成功，${result.failed ?? 0} 个失败。${failText}`,
                };
            }
            return {
                ok: true,
                content: `备份完成：${result.backupName}（${result.copied} 个文件）。`,
                data: { ...result },
            };
        },
    });

    // 笔记级迁移（2026-12-03 口径 A：scan 只读 + apply 写入，两段式）
    tools.push({
        name: 'scan_note_migration',
        kind: 'read',
        description: '扫描笔记级迁移的待改动项（只读，不改任何文件）。kind 取值：'
            + 'entityLinks（归属字段转 wiki-link）/ namespaceTags（补分层标签）/ completeProperties（补缺失属性）。'
            + '先扫描看要改多少、改什么，再决定是否 apply_note_migration。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            kind: { type: 'string', description: '迁移种类', enum: ['entityLinks', 'namespaceTags', 'completeProperties'], required: true },
        },
        required: ['kind'],
        sideEffect: 'none',
        timeoutMs: 120_000,
        execute: async (args) => {
            if (!port.scanNoteMigration) return { ok: false, content: '当前环境不支持迁移扫描' };
            const kind = String(args.kind || '').trim() as 'entityLinks' | 'namespaceTags' | 'completeProperties';
            if (!['entityLinks', 'namespaceTags', 'completeProperties'].includes(kind)) {
                return { ok: false, content: 'kind 只能是 entityLinks / namespaceTags / completeProperties' };
            }
            const result = await port.scanNoteMigration(String(args.project || '').trim(), kind);
            if (result.error === 'project-not-found') {
                return { ok: false, content: '未找到项目；请用 list_projects 确认完整路径' };
            }
            if (result.error) return { ok: false, content: `扫描失败：${result.error}` };
            if (result.changes === 0) {
                return { ok: true, content: `扫描 ${result.scanned} 项，无需迁移。`, data: { ...result } };
            }
            const sampleText = result.samples.length > 0 ? `\n示例（前 ${result.samples.length} 条）：\n${result.samples.map(s => `- ${s}`).join('\n')}` : '';
            return {
                ok: true,
                content: `扫描 ${result.scanned} 项，待改动 ${result.changes} 处。${sampleText}\n\n`
                    + '确认后可用 apply_note_migration 执行（会修改笔记 frontmatter）。',
                data: { ...result },
            };
        },
    });
    tools.push({
        name: 'apply_note_migration',
        kind: 'write-setting',
        description: '执行笔记级迁移（**会修改笔记 frontmatter**）。'
            + '应先用 scan_note_migration 看清改动并向用户确认，再调用本工具。'
            + '只改动扫描出的目标字段/标签，不改正文。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            kind: { type: 'string', description: '迁移种类', enum: ['entityLinks', 'namespaceTags', 'completeProperties'], required: true },
        },
        required: ['kind'],
        sideEffect: 'write',
        timeoutMs: 180_000,
        execute: async (args) => {
            if (!port.applyNoteMigration) return { ok: false, content: '当前环境不支持执行迁移' };
            const kind = String(args.kind || '').trim() as 'entityLinks' | 'namespaceTags' | 'completeProperties';
            if (!['entityLinks', 'namespaceTags', 'completeProperties'].includes(kind)) {
                return { ok: false, content: 'kind 只能是 entityLinks / namespaceTags / completeProperties' };
            }
            const result = await port.applyNoteMigration(String(args.project || '').trim(), kind);
            if (!result.ok) {
                if (result.error === 'project-not-found') return { ok: false, content: '未找到项目；请用 list_projects 确认完整路径' };
                const failed = result.failed ?? 0;
                if (failed > 0) {
                    return { ok: false, content: `迁移失败：${failed} 个文件均未能写入（请检查文件权限 / YAML 格式后重试）。`, data: { ...result } };
                }
                return { ok: false, content: `迁移失败：${result.error || '未知原因'}` };
            }
            const failed = result.failed ?? 0;
            if (failed > 0) {
                return { ok: false, content: `迁移部分完成：已写入 ${result.written} 个文件${result.applied !== undefined ? `（实际改动 ${result.applied} 处）` : ''}，${failed} 个文件写入失败（其余改动已生效；可重跑 scan/apply 处理剩余项）。`, data: { ...result } };
            }
            if (result.written === 0) {
                return { ok: true, content: '无需迁移（扫描结果为空），未改动任何文件。', data: { ...result } };
            }
            return {
                ok: true,
                content: `迁移完成：写入 ${result.written} 个文件${result.applied !== undefined ? `，实际改动 ${result.applied} 处` : ''}。`,
                data: { ...result },
            };
        },
    });
    tools.push({
        name: 'generate_project_bases',
        kind: 'write-setting',
        description: '生成/刷新项目的四个 Bases 看板（章节进度 / 人物状态 / 物品归属 / 地点与势力）。'
            + '会写入 .base 文件；已有看板会被覆盖（内容由数据推导，不含手写内容）。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
        },
        required: [],
        sideEffect: 'write',
        timeoutMs: 60_000,
        execute: async (args) => {
            if (!port.generateProjectBases) return { ok: false, content: '当前环境不支持生成看板' };
            const result = await port.generateProjectBases(String(args.project || '').trim());
            if (!result.ok) {
                if (result.error === 'project-not-found') return { ok: false, content: '未找到项目；请用 list_projects 确认完整路径' };
                return { ok: false, content: `生成看板失败：${result.error || '未知原因'}` };
            }
            return {
                ok: true,
                content: `已生成 ${(result.files ?? []).length} 个看板：\n${(result.files ?? []).map(f => `- ${f}`).join('\n')}`,
                data: { ...result },
            };
        },
    });

    // 全书简介（2026-12-03 口径 A）
    tools.push({
        name: 'generate_synopsis',
        kind: 'write-setting',
        description: '生成四版全书简介（不同风格），**不写文件**——返回文本由用户挑选。'
            + '适合开书阶段确定简介，或在改了大纲后重新提炼。'
            + '若要落盘，用 write_file 写入用户指定的路径，不要自作主张覆盖 全书简介.md。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            length: { type: 'string', description: '篇幅：short / standard / long（默认 standard）', enum: ['short', 'standard', 'long'] },
        },
        required: [],
        sideEffect: 'write',
        timeoutMs: 300_000,
        execute: async (args) => {
            if (!port.generateSynopsis) return { ok: false, content: '当前环境不支持简介生成' };
            const length = String(args.length || 'standard');
            if (!['short', 'standard', 'long'].includes(length)) {
                return { ok: false, content: 'length 只能是 short / standard / long' };
            }
            const result = await port.generateSynopsis(
                String(args.project || '').trim(),
                length as 'short' | 'standard' | 'long',
            );
            if (!result.ok) {
                if (result.error === 'project-not-found') return { ok: false, content: '未找到项目；请用 list_projects 确认完整路径' };
                if (result.error === 'empty-result') return { ok: false, content: 'AI 未返回内容，请重试或检查模型配置' };
                if (result.error === 'parse-failed') {
                    return { ok: false, content: 'AI 返回内容无法解析成四版简介（格式不符），请重试' };
                }
                return { ok: false, content: `生成失败：${result.error || '未知原因'}` };
            }
            const lines = (result.variants ?? []).map(
                variant => `### ${variant.title}（${variant.style}，${variant.wordCount} 字）\n${variant.text}`,
            );
            return {
                ok: true,
                content: `已生成 ${lines.length} 版简介（未写文件）：\n\n${lines.join('\n\n')}\n\n`
                    + '请让用户挑一版；要落盘时用 write_file 写到用户指定路径。',
                data: { variants: result.variants },
            };
        },
    });

    // 元文件保护 / 派生视图重建 / 台账迁移（2026-12-03 口径 A）
    tools.push({
        name: 'protect_meta_files',
        kind: 'admin',
        description: '把 `元文件/` 目录设为只读保护，防止误改误删。**仅桌面端可用**；'
            + '移动端或非文件系统 vault 会返回明确原因与手动操作提示。'
            + '设为只读后如需再改元文件，要先手动取消只读。',
        parameters: {},
        required: [],
        sideEffect: 'dangerous',
        timeoutMs: 60_000,
        execute: async () => {
            if (!port.protectMetaFiles) return { ok: false, content: '当前环境不支持元文件保护' };
            const result = await port.protectMetaFiles();
            if (!result.ok) {
                if (result.error === 'mobile-not-supported') {
                    return { ok: false, content: '移动端不支持只读保护，请在桌面版 Obsidian 中操作' };
                }
                if (result.error === 'not-desktop-fs') {
                    return { ok: false, content: '当前 vault 不是本地文件系统（可能被同步工具接管），无法设置只读' };
                }
                const hint = result.manualHint ? `\n手动操作：${result.manualHint}` : '';
                return { ok: false, content: `设置只读失败：${result.error || '未知原因'}${hint}` };
            }
            return { ok: true, content: '元文件已设为只读保护，无法误改误删。' };
        },
    });
    tools.push({
        name: 'rebuild_unit_outline',
        kind: 'write-setting',
        description: '重建短篇/剧本的派生大纲（以各节/各集文件为真源重新汇总）。'
            + 'dryRun=true 时只预览摘要不写盘。仅适用于短篇小说/剧本项目。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            mode: { type: 'string', description: 'short 或 script', enum: ['short', 'script'], required: true },
            dryRun: { type: 'boolean', description: '只预览不写（默认 false）' },
        },
        required: ['mode'],
        sideEffect: 'write',
        timeoutMs: 120_000,
        execute: async (args) => {
            if (!port.rebuildUnitOutline) return { ok: false, content: '当前环境不支持重建派生大纲' };
            const mode = String(args.mode || '');
            if (mode !== 'short' && mode !== 'script') return { ok: false, content: 'mode 只能是 short / script' };
            const dryRun = args.dryRun === true;
            const result = await port.rebuildUnitOutline(String(args.project || '').trim(), mode, dryRun);
            // 读取单元或写派生文件失败时 ok=false 且 failures 非空：先报失败明细，不能落到「重建失败：未知原因」（AR36）。
            const failures = result.failures ?? [];
            if (failures.length > 0) {
                const shown = failures.slice(0, 5)
                    .map(f => `- ${f.path}：${f.reason}`)
                    .join('\n');
                const more = failures.length > 5 ? `\n…另有 ${failures.length - 5} 项未列出` : '';
                return {
                    ok: false,
                    content: `${dryRun ? '预览' : '重建'}有 ${failures.length} 项失败：\n${shown}${more}\n\n`
                        + '派生大纲未完整生成/未全部写入；请修复后重试（失败项不会自动重试）。',
                    data: { ...result },
                };
            }
            if (!result.ok) {
                if (result.error === 'project-not-found') return { ok: false, content: '未找到项目；请用 list_projects 确认完整路径' };
                return { ok: false, content: `重建失败：${result.error || '未知原因'}` };
            }
            return {
                ok: true,
                content: `${dryRun ? '预览' : '重建'}完成：${result.summary || '（无摘要）'}`,
                data: { ...result },
            };
        },
    });
    tools.push({
        name: 'migrate_ledger_and_knowledge',
        kind: 'write-setting',
        description: '把时间线看板/伏笔库/世界观总览/设定库的单表 md 拆成条目卡（台账与设定迁移）。'
            + 'dryRun=true 只预览不写。会改动多个文件，建议先 dryRun 看摘要再执行。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            dryRun: { type: 'boolean', description: '只预览不写（默认 true，安全优先）' },
        },
        required: [],
        sideEffect: 'write',
        timeoutMs: 180_000,
        execute: async (args) => {
            if (!port.migrateLedgerAndKnowledge) return { ok: false, content: '当前环境不支持台账迁移' };
            // 默认 dryRun=true：这条迁移会改多个文件，Agent 不应默认写
            const dryRun = args.dryRun !== false;
            const result = await port.migrateLedgerAndKnowledge(String(args.project || '').trim(), dryRun);
            // 部分失败/整批回滚时 ok=false 且 failures 非空：必须先报失败明细，
            // 不能落到下面的「迁移失败：未知原因」，更不能报迁移完成（AR26）。
            const failures = result.failures ?? [];
            if (failures.length > 0) {
                const shown = failures.slice(0, 5)
                    .map(f => `- ${f.part === 'ledger' ? '台账' : '知识库'}「${f.path}」：${f.reason}`)
                    .join('\n');
                const more = failures.length > 5 ? `\n…另有 ${failures.length - 5} 项未列出` : '';
                return {
                    ok: false,
                    content: `${dryRun ? '迁移预览' : '迁移执行'}有 ${failures.length} 项失败：\n${shown}${more}\n\n`
                        + '迁移未全部完成；请按失败原因修复后重试（失败项不会自动重试）。',
                    data: { ...result },
                };
            }
            if (!result.ok) {
                if (result.error === 'project-not-found') return { ok: false, content: '未找到项目；请用 list_projects 确认完整路径' };
                return { ok: false, content: `迁移失败：${result.error || '未知原因'}` };
            }
            const written = dryRun
                ? ''
                : `\n- 实际写入卡片：台账 ${result.ledgerCards ?? 0} 张 / 知识库 ${result.knowledgeCards ?? 0} 张`;
            return {
                ok: true,
                content: `${dryRun ? '迁移预览' : '迁移完成'}：\n- 台账：${result.ledgerSummary || '（无）'}\n- 知识库：${result.knowledgeSummary || '（无）'}${written}`
                    + (dryRun ? '\n\n确认无误后用 dryRun=false 执行。' : ''),
                data: { ...result },
            };
        },
    });

    // 恢复中断结算（2026-12-03 口径 A：两段式，默认 dryRun）
    tools.push({
        name: 'recover_interrupted_settlement',
        kind: 'write-setting',
        description: '按结算回滚日志，回滚崩溃/退出遗留的半套结算写入。'
            + 'dryRun=true（默认）只预览有多少条待回滚，不写；确认后用 dryRun=false 执行。'
            + '用于「上次结算中途失败」导致的数据不一致。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            chapter: { type: 'string', description: '只恢复指定章（省略则扫全部）' },
            dryRun: { type: 'boolean', description: '只预览不写（默认 true，安全优先）' },
        },
        required: [],
        sideEffect: 'write',
        timeoutMs: 180_000,
        execute: async (args) => {
            if (!port.recoverInterruptedSettlement) return { ok: false, content: '当前环境不支持结算恢复' };
            const dryRun = args.dryRun !== false;
            const chapter = args.chapter !== undefined ? String(args.chapter) : undefined;
            const result = await port.recoverInterruptedSettlement(
                String(args.project || '').trim(),
                chapter,
                dryRun,
            );
            if (!result.ok) {
                if (result.error === 'project-not-found') return { ok: false, content: '未找到项目；请用 list_projects 确认完整路径' };
                return { ok: false, content: `恢复失败：${result.error || '未知原因'}` };
            }
            const rows = result.rows ?? [];
            if (rows.length === 0) {
                return { ok: true, content: '没有中断的结算记录，无需恢复。', data: { ...result } };
            }
            const lines = rows.map(row => {
                if (dryRun) return `- ${row.chapterName}：待回滚 ${row.entries} 条`;
                return `- ${row.chapterName}：已回滚 ${row.reverted} 条${row.failed > 0 ? `，失败 ${row.failed} 条` : ''}${row.cleaned ? '（日志已清理）' : ''}`;
            }).join('\n');
            const hasFailure = rows.some(row => row.failed > 0);
            return {
                ok: !hasFailure,
                content: `${dryRun ? '恢复预览' : '恢复完成'}（${rows.length} 章）：\n${lines}`
                    + (dryRun ? '\n\n确认无误后用 dryRun=false 执行。' : '')
                    + (hasFailure ? '\n\n⚠️ 有回滚失败的条目，请检查后手动处理。' : ''),
                data: { ...result },
            };
        },
    });

    // 跨卷状态快照（2026-12-03 口径 A）
    tools.push({
        name: 'generate_cross_volume_snapshot',
        kind: 'write-setting',
        description: '生成某卷的「状态快照」（人物当前状态 / 未揭示伏笔 / 当前时间线），'
            + '写入 04-项目总控/。下一卷开头靠它继承上下文。'
            + '不调 AI，纯聚合已有数据；建议在本卷最后一章结算后生成。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            volume: { type: 'string', description: '卷名（如「第1卷」）', required: true },
        },
        required: ['volume'],
        sideEffect: 'write',
        timeoutMs: 60_000,
        execute: async (args) => {
            if (!port.generateCrossVolumeSnapshot) return { ok: false, content: '当前环境不支持跨卷快照' };
            const volume = String(args.volume || '').trim();
            if (!volume) return { ok: false, content: '缺少 volume 参数' };
            const result = await port.generateCrossVolumeSnapshot(String(args.project || '').trim(), volume);
            if (!result.ok) {
                const err = String(result.error || '');
                if (err === 'project-not-found') return { ok: false, content: '未找到项目；请用 list_projects 确认完整路径' };
                if (err === 'invalid-volume') return { ok: false, content: `卷名「${volume}」无法解析出卷号；应形如「第1卷」` };
                return { ok: false, content: `生成快照失败：${err || '未知原因'}` };
            }
            return {
                ok: true,
                content: `已生成「${volume}」状态快照：末章第${result.lastChapter ?? 0}章，`
                    + `聚合 ${result.characterCount ?? 0} 个人物、${result.foreshadowCount ?? 0} 条未揭示伏笔。`
                    + `\n路径：${result.path}`,
                data: { ...result },
            };
        },
    });

    // 高级维护（2026-12-03 口径 A：两段式，默认 dryRun）
    tools.push({
        name: 'run_maintenance',
        kind: 'write-setting',
        description: '项目维护动作。action 取值：'
            + 'sync（同步关系图：把实体卡的归属/关系字段写成图谱边）/ '
            + 'assertions（重建设定断言索引）。'
            + '两者默认 dryRun=true 只预览；确认后用 dryRun=false 执行。'
            + '适合在批量改实体卡后、或关系图/断言索引与文件不一致时修复。',
        parameters: {
            project: { type: 'string', description: '项目路径（省略用当前项目）' },
            action: { type: 'string', description: 'sync 或 assertions', enum: ['sync', 'assertions'], required: true },
            dryRun: { type: 'boolean', description: '只预览不写（默认 true，安全优先）' },
        },
        required: ['action'],
        sideEffect: 'write',
        timeoutMs: 180_000,
        execute: async (args) => {
            if (!port.runMaintenance) return { ok: false, content: '当前环境不支持维护动作' };
            const action = String(args.action || '');
            if (action !== 'sync' && action !== 'assertions') {
                return { ok: false, content: 'action 只能是 sync / assertions' };
            }
            const dryRun = args.dryRun !== false;
            const result = await port.runMaintenance(String(args.project || '').trim(), action, dryRun);
            if (!result.ok) {
                if (result.error === 'project-not-found') return { ok: false, content: '未找到项目；请用 list_projects 确认完整路径' };
                return { ok: false, content: `维护失败：${result.error || '未知原因'}` };
            }
            return {
                ok: true,
                content: `${action === 'sync' ? '关系图同步' : '断言索引重建'}${dryRun ? '（预览）' : '（已执行）'}：\n${result.summary || '（无摘要）'}`
                    + (dryRun ? '\n\n确认无误后用 dryRun=false 执行。' : ''),
                data: { ...result },
            };
        },
    });

    // P2 新增工具（文件 patch / 章节 / 设定 / 统一打开视图）
    tools.push(...createP2Tools({ port }));
    return tools;
}

/**
 * 把写作选项格式化成给模型看的短文本。
 *
 * @param options - 选项
 * @returns 多行文本
 */
function formatWriteOptions(options: {
    continuationMode: 'bodyText' | 'outlineSummary';
    contentFocus: string[];
    pacing: 'fast' | 'medium' | 'slow' | null;
}): string {
    const modeText = options.continuationMode === 'outlineSummary'
        ? '大纲摘要模式（省 token，开头依据上一章大纲而非原文）'
        : '正文模式（默认，直接接上一章实际结尾）';
    const focusText = options.contentFocus.length > 0 ? options.contentFocus.join('、') : '（未指定，不干预）';
    const pacingText = options.pacing ? options.pacing : '（未指定，不干预）';
    return `- 续写衔接：${modeText}\n- 内容侧重：${focusText}\n- 节奏：${pacingText}`;
}

/**
 * 只读命令白名单：open/show/list/get/status/refresh/view/check/help/guide。
 * 其余命令一律按危险处理并确认——旧实现用危险词正则，漏掉
 * targeted-revision / generate-bases / complete-properties / migrate-* 等写盘命令。
 */
const READ_ONLY_COMMAND_PATTERN = /^novel-writer[-:](open|show|list|get|status|refresh|view|check|help|guide)\b/i;

/**
 * 判断命令是否属于危险操作。
 *
 * @param commandId - 命令 ID
 * @returns 布尔值
 */
export function isDangerousCommand(commandId: string): boolean {
    return !READ_ONLY_COMMAND_PATTERN.test(commandId);
}

function resolveProject(args: Record<string, unknown>, memory: HarnessMemoryState, ctx: AgentContext): string {
    // 项目名来自模型输出，按不可信输入处理：只接受「项目列表里真实存在」的路径。
    // 旧实现对未命中的显式参数原样返回，`../..`/任意目录会被当成项目去读写
    // （open_story_settings 会往 `${project}/.project` 写文件）。
    const safeLibraryPath = (value: string): boolean => {
        // 至少「库/项目」两段，且不含空段、`.`/`..`、隐藏目录
        if (!/^[^/\\]+(\/[^/\\]+)+$/.test(value)) return false;
        return !value.split('/').some(seg => seg === '.' || seg === '..' || seg.startsWith('.'));
    };
    const match = (value: string): string => {
        const matched = ctx.projects.find(p => p === value || p.endsWith(`/${value}`));
        return matched || '';
    };

    const explicit = typeof args.project === 'string' ? args.project.trim() : '';
    if (explicit) {
        // 未命中就视为不存在，绝不把原始字符串透传成路径
        return match(explicit);
    }

    const picked = readSlot(memory, 'pickedProject');
    if (picked) {
        // 新创建的项目可能还没进入会话启动时的列表：仅在路径形状合法时接受
        return match(picked) || (safeLibraryPath(picked) ? picked : '');
    }
    if (ctx.projects.length === 1) return ctx.projects[0];
    return ctx.activeProject || '';
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
    const num = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.max(min, Math.min(max, Math.round(num)));
}
