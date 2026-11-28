/**
 * distill-auto.ts — 正文后自动蒸馏（`distillBackflowMode === 'auto'`）
 *
 * 把「是否该蒸馏 / 调模型 / 保存产物」从 StepRunner 里抽出来，
 * 让流水线只负责提供 IO 能力，行为本身可单测（不构造整个 StepRunner）。
 *
 * 边界：不直接读盘写盘；`hasRecord` / `callAI` / `saveArtifacts` 全部注入。
 *
 * @example
 * const outcome = await runAutoDistillOnce({
 *   hasRecord: async () => false,
 *   callAI: async () => 'C|第1章|x|y|z|k',
 *   saveArtifacts: async () => true,
 * }, { bodyPath: '书/第1章_正文.md', body: '正文', chapterName: '第1章', chapterNum: 1 });
 * outcome // 'saved'
 */
import { buildDistillProtocolPrompt } from '@/shared/distill-protocol';

/** 自动蒸馏结果 */
export type AutoDistillOutcome =
    /** 本章已有侧车（模型在正文末尾自带蒸馏行）→ 不重复调用 */
    | 'skipped-existing'
    /** 没有正文 / 没有正文路径 → 不调用 */
    | 'skipped-empty'
    /** 调用了模型并写出清单/侧车 */
    | 'saved'
    /** 调用了模型但没有产出 C/EL 行 */
    | 'no-lines';

/** 自动蒸馏输入 */
export interface AutoDistillInput {
    /** 正文路径（null 表示本次不是正文落盘） */
    bodyPath: string | null;
    /** 已落盘正文 */
    body: string;
    chapterName: string;
    chapterNum: number;
    /** 项目背景简报（世界观/主角等，≤300 字） */
    projectBrief?: string;
    /** 项目历法上下文 */
    calendarContext?: string;
    /** 主要角色姓名表 */
    characterRoster?: string;
    /** 前一章场景脚本（截取前 600 字） */
    previousSceneScript?: string;
    /** 已存在的待兑现事项清单（供 OLU 引用真实 ID） */
    activeObligations?: string;
}

/** 自动蒸馏依赖（由 StepRunner 注入真实实现） */
export interface AutoDistillPorts {
    /** 是否已存在蒸馏侧车（未提供 shouldRun 时使用） */
    hasRecord(bodyPath: string): Promise<boolean>;
    /** 更精细的跳过判定（如正文哈希未变且已完成）；优先于 hasRecord */
    shouldRun?(input: AutoDistillInput): Promise<boolean>;
    /** 调用模型，返回原始输出 */
    callAI(systemPrompt: string, userPrompt: string): Promise<string>;
    /** 保存清单/侧车/账本；无 C/EL 行时返回 false */
    saveArtifacts(raw: string, bodyPath: string, chapterName: string, chapterNum: number): Promise<boolean>;
}

/**
 * 执行一次「正文后自动蒸馏」。
 *
 * 只有「没有侧车 + 正文非空」才调用模型；模型输出交给 saveArtifacts 判定。
 * IO 异常向上抛出，由调用方决定提示/降级（正文已落盘，不受影响）。
 *
 * @param ports - IO 端口
 * @param input - 章节信息与正文
 * @returns 结果分类
 * @example
 * await runAutoDistillOnce(ports, { bodyPath: null, body: '', chapterName: '', chapterNum: 0 }) // 'skipped-empty'
 */
export async function runAutoDistillOnce(
    ports: AutoDistillPorts,
    input: AutoDistillInput,
): Promise<AutoDistillOutcome> {
    if (!input.bodyPath) return 'skipped-empty';
    if (ports.shouldRun) {
        if (!(await ports.shouldRun(input))) return 'skipped-existing';
    } else if (await ports.hasRecord(input.bodyPath)) {
        return 'skipped-existing';
    }
    const body = String(input.body ?? '').trim();
    if (!body) return 'skipped-empty';

    const prompt = buildDistillProtocolPrompt({
        正文: body.slice(-20000),
        项目背景: input.projectBrief,
        历法上下文: input.calendarContext,
        角色名册: input.characterRoster,
        前章场景脚本: input.previousSceneScript,
        活跃OL清单文本: input.activeObligations,
    });
    const raw = await ports.callAI(prompt.system, prompt.user);
    const saved = await ports.saveArtifacts(raw, input.bodyPath, input.chapterName, input.chapterNum);
    return saved ? 'saved' : 'no-lines';
}
