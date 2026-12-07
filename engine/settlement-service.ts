/**
 * settlement-service.ts — 章节结算的无头入口（2026-12-03）
 *
 * ## 为什么抽出来
 *
 * 原实现是 `ui/chapter-settlement-modal.ts::executeSettlement` 的私有方法，混着
 * 三件 UI 专属的事：
 * 1. 重复结算/轻结算的「确认弹窗」；
 * 2. 结算后 `safeOpenFile` 把结算表打开给用户看；
 * 3. Notice 文案。
 *
 * Agent 无法复用，只能重写一遍「读报告 → 结算 → 写表 → 标记 settled」——两份实现。
 *
 * ## 拆分原则
 *
 * - 本服务做「结算本体」：读文件、调 SettlementEngine、写结算表、写快照、
 *   重建叙事总览、标记正文 settled、落执行登记；
 * - 需要人确认的决策通过 `confirm` 回调交给调用方（UI 弹窗 / Agent 直接放行/拒绝）；
 * - 不打开任何文件、不弹 Notice，结果结构化返回。
 *
 * ## 关键语义（照抄弹窗，不能简化）
 *
 * - `mode === 'empty'`：分析报告无可应用指令 → **不写结算表、不标记 settled**；
 * - `rollback` / `settlementPartial` / `partialFailure`：结算失败不写表不标记，返回 failure；
 *   三者数据状态不同，`aborted` 必须区分「已回滚 / 回滚不完整 / 附加步骤未回滚」，不能统一说「已回滚」；
 * - `lightPartial`：轻结算部分写入失败（实体/伏笔/正文状态），同样按未完成返回；
 * - 重复结算守卫：已 settled 时先问 confirm，用户拒绝则直接返回。
 */
import type { App } from 'obsidian';
import { TFile } from 'obsidian';
import type { SettlementEngine } from '@/engine/settlement-engine';
import {
    writeSettlementArtifacts,
    settlementArtifactNotice,
    type SettlementArtifactReport,
} from '@/engine/settlement/settlement-coordinator';
import { writeSettlementTableFile } from '@/engine/settlement/settlement-table-writer';
import { writeChapterStateSnapshot } from '@/engine/chapter-state-snapshot-service';
import { ObsidianFileSystem, ObsidianFrontmatter, writeVaultText } from '@/shared/file-system-port';
import { isChapterSettledText } from '@/shared/chapter-status';
import type { StepStatus } from '@/shared/types';

/**
 * 步骤产物的「未生成」态。
 *
 * 从 `StepStatus` 联合类型上取值而不是另写字面量：
 * `StepStatus = 'pending' | 'generated' | 'reviewed' | 'stale'`，
 * 其中只有 `pending` 表示「还没跑过这一步」。
 */
const STEP_STATUS_PENDING: StepStatus = 'pending';
import { pjNarrativeOverview } from '@/shared/paths';
import { getExecutionLedger } from '@/services/execution-ledger';
import { summarizeSettlement } from '@/services/execution-ledger';
import { CommandIds } from '@/core/command-registry';
import { withWriteLock } from '@/shared/write-lock';
import { listFolderFiles } from '@/shared/vault-tree';
import { createLogger } from '@/shared/logger';

const log = createLogger('SettlementService');

/** 结算目标 */
export interface SettlementTarget {
    project: string;
    /** 章节步骤目录（如 .../第1卷/第1章） */
    chapDir: string;
    /** 章节名（如「第1章」） */
    chapName: string;
    /** 正文路径 */
    bodyPath: string;
    /**
     * 卷号与章号（由调用方解析后传入）。
     *
     * 不在本服务里用正则从路径反推——跨模块格式判断必须走唯一真源
     * （R-A5：`check:format-contracts` 会拦截自写章/节/集正则）。
     */
    volumeNumber: number;
    chapterNumber: number;
}

/** 结算结果 */
export interface SettlementOutcome {
    /** 是否完成（false 时看 aborted / failure） */
    ok: boolean;
    /** 实际执行的是完整结算还是轻结算 */
    mode: 'full' | 'light' | 'none';
    /** 因何种原因中止（消费方据此给用户正确的处置建议） */
    aborted?:
        | 'user-declined'
        | 'no-report'
        | 'empty-instructions'
        /** 核心写入失败且回滚完成（数据已恢复） */
        | 'rolled-back'
        /** 核心写入失败、回滚不完整（部分文件可能半改，需人工核对） */
        | 'rollback-incomplete'
        /** 附加步骤（V2 关系/承诺账本/角色弧线）失败，已提交部分无法回滚 */
        | 'partial-failure'
        /** 轻结算部分写入失败（实体/伏笔/正文状态），幂等重跑可修复 */
        | 'light-partial';
    /** 失败原因（回滚/部分失败） */
    failure?: string;
    /** 更新/新建计数（完整结算才有） */
    updated?: number;
    created?: number;
    /** 轻结算时的字数 */
    wordCount?: number;
    /** 轻结算部分失败明细（仅 aborted === 'light-partial'） */
    lightFailures?: { entities: string[]; foreshadow: boolean; bodyFrontmatter: boolean };
    /** artifacts 警告文本（原 Notice 内容） */
    artifactWarning?: string;
}

/** 依赖 */
export interface SettlementDeps {
    app: App;
    engine: SettlementEngine;
    /**
     * 需要用户确认时调用（重复结算 / 轻结算）。
     * 不传 = 一律拒绝需确认的分支（fail-closed，Agent 场景应显式提供）。
     */
    confirm?: (request: {
        kind: 'already-settled' | 'light-settlement';
        chapter: string;
        detail: string;
    }) => Promise<boolean>;
    /** 结算成功后是否把结算表打开给用户看（UI 传 true，Agent 不传） */
    openSettlementFile?: boolean;
}

/**
 * 判定「需要用户确认的分支」是否放行。
 *
 * 两个分支的授权是独立的：`allowRerun` 只放行重复结算，`allowLight` 只放行
 * 无报告时的轻结算。旧实现用 `allowRerun || allowLight` 一把梭，导致只想要
 * 轻结算的调用方（Agent 常带 allowLight）意外放行了「重跑已结算章」。
 *
 * @param kind - 确认分支
 * @param options - 授权开关
 * @returns 是否放行
 */
export function allowSettlementConfirm(
    kind: 'already-settled' | 'light-settlement',
    options: { allowRerun?: boolean; allowLight?: boolean } | undefined,
): boolean {
    if (!options) return false;
    return kind === 'already-settled' ? options.allowRerun === true : options.allowLight === true;
}

/**
 * 判断一份步骤产物文件是否只是「未生成的模板副本」（AR77 缺陷 128）。
 *
 * 项目初始化会预建 `第N章_分析报告.md` / `第N章_质量控制.md` 等文件，
 * 内容取自 `00-系统模板/`，frontmatter 固定带 `step_status: pending`。
 * 真正跑过某一步之后，插件会回写 `step_status: generated` 与 `step_model`。
 *
 * 判据（命中任一即视为未生成）：
 *  1. frontmatter `step_status` 明确为 `pending` / `draft` / 空；
 *  2. 正文里残留未替换的模板变量 `${...}`。
 *
 * 第 2 条是兜底：即便有人手改了 frontmatter，只要正文还是占位符，
 * 结算也不该把它当真报告去解析。
 *
 * @param app - Obsidian 应用
 * @param file - 待检查的步骤产物
 * @returns 是否未生成
 * @example
 * await isUnrenderedStepArtifact(app, reportFile); // true = 空模板，不可当报告用
 */
export async function isUnrenderedStepArtifact(app: App, file: TFile): Promise<boolean> {
    let raw = '';
    try {
        raw = await app.vault.read(file);
    } catch {
        // 读不出来按「不可用」处理：宁可走轻结算，也不要拿半份内容去解析
        return true;
    }
    // 注意：仓库是 CRLF，`\s*$` 在多行模式下会因为 `\r` 匹配不上，
    // 这里只取行内容、不做行尾锚定。
    const statusMatch = raw.match(/^step_status:[ \t]*(.*)$/m);
    // 「没有 step_status 字段」≠「status 为空」：前者是旧数据/手写报告，应当放行；
    // 只有字段存在且值为空或未生成态才判未生成。
    //
    // 未生成态的判定用 shared/types 的 `StepStatus` 真源派生，不在这里另写字面量
    // （format-contracts 检查 R-A5 明确要求状态判定走共享类型）。
    if (statusMatch) {
        const status = (statusMatch[1] || '').replace(/["']/g, '').trim().toLowerCase();
        const ungenerated: Array<StepStatus | ''> = [STEP_STATUS_PENDING, ''];
        if (ungenerated.includes(status as StepStatus | '')) return true;
    }
    // 未替换的模板变量（`${chapNum}` / `${outlineContent}` …）
    if (/\$\{[a-zA-Z_][a-zA-Z0-9_]*\}/.test(raw)) return true;
    return false;
}

/**
 * 执行章节结算。
 *
 * @param deps - 依赖
 * @param target - 结算目标
 * @returns 结构化结果
 * @example
 * ```ts
 * const outcome = await settleChapter({ app, engine }, target);
 * outcome.aborted; // 'empty-instructions' 表示报告无可应用指令，未写表
 * ```
 */
export async function settleChapter(deps: SettlementDeps, target: SettlementTarget): Promise<SettlementOutcome> {
    const { app, engine } = deps;

    // 找分析报告与正文（只在本章步骤目录内找，避免全库扫描）
    const stepFiles = listFolderFiles<TFile>(app.vault, target.chapDir, { recursive: false });
    const reportCandidate = stepFiles.find(f => f.name.includes('分析报告'));
    const bodyFile = app.vault.getAbstractFileByPath(target.bodyPath);
    const bodyText = bodyFile instanceof TFile ? await app.vault.read(bodyFile) : '';

    // AR77 缺陷 128：项目初始化会**预建**步骤产物文件（分析报告/质量控制），
    // 内容是模板副本、frontmatter 是 `step_status: pending` + `step_model: ""`。
    // 旧实现只判断「文件是否存在」，于是空模板被当成真报告：
    //   - 结算读到一堆 `${chapNum}` 占位符 → 解析不出指令 → 报「请检查报告」，
    //     但用户看到的是「有报告」，完全不知道该去重新生成；
    //   - 质量控制报告同样带着未替换的 `${outlineContent}` 显示在界面上。
    // 这里把「未生成的模板副本」与「真的没有报告」区分开，两者都走轻结算，
    // 但给用户的原因不同。
    const reportFile = reportCandidate && await isUnrenderedStepArtifact(app, reportCandidate)
        ? null
        : reportCandidate;
    const reportWasTemplate = Boolean(reportCandidate) && !reportFile;

    // 重复结算守卫
    if (isChapterSettledText(bodyText)) {
        const approved = deps.confirm
            ? await deps.confirm({
                kind: 'already-settled',
                chapter: target.chapName,
                detail: `「${target.chapName}」状态已是 settled。重新结算会再次回写实体/伏笔/时间线（追加类写入已按章去重）。`,
            })
            : false;
        if (!approved) return { ok: false, mode: 'none', aborted: 'user-declined' };
    }

    // 无可用分析报告（缺失，或只是未生成的模板副本）→ 轻结算（必须确认）
    if (!reportFile) {
        const approved = deps.confirm
            ? await deps.confirm({
                kind: 'light-settlement',
                chapter: target.chapName,
                detail: reportWasTemplate
                    ? `「${target.chapName}」的分析报告仍是未生成的模板（step_status=pending），`
                        + '里面只有占位符。将执行「轻结算」：只根据正文 frontmatter 更新实体出场状态。'
                    : '未找到分析报告，将执行「轻结算」：只根据正文 frontmatter 更新实体出场状态。',
            })
            : false;
        if (!approved) return { ok: false, mode: 'none', aborted: 'no-report' };
        const light = await settleLight(deps, target, bodyText);
        return light;
    }

    const report = await app.vault.read(reportFile);
    const ledger = getExecutionLedger();
    const runId = ledger.begin({
        commandId: CommandIds.CHAPTER_SETTLEMENT,
        project: target.project,
        source: 'ui',
        label: `${target.chapName} 结算`,
    });

    let result;
    try {
        result = await engine.settle(target.project, target.chapDir, target.chapName, report, bodyText);
    } catch (error) {
        ledger.finish(runId, { status: 'failed', failure: error instanceof Error ? error.message : String(error) });
        throw error;
    }

    // 空指令集：不写表、不标记 settled
    //
    // AR77 缺陷 127：旧实现在这里直接返回 `empty-instructions`，界面只弹一句
    // 「请检查报告，或改用轻结算」——但这条路径上根本没有轻结算入口
    // （弹窗只给「执行结算」一个按钮，`confirm` 也只在「报告缺失」时才问）。
    // 用户点完等于什么都没发生，也无从「改用轻结算」。
    //
    // 现在把它当成一个可处置的岔口：如实说明「报告存在但没有可应用指令」，
    // 再问是否降级为轻结算；同意就真的执行，不同意才返回中止。
    if (result.mode === 'empty') {
        const approved = deps.confirm
            ? await deps.confirm({
                kind: 'light-settlement',
                chapter: target.chapName,
                detail: '分析报告存在但没有解析出可应用指令（UPDATE_*/NEW_*/RELATION 等），'
                    + '通常是报告尚未生成内容或是空模板。将执行「轻结算」：只根据正文 frontmatter 更新实体出场状态。',
            })
            : false;
        if (!approved) {
            ledger.finish(runId, {
                status: 'done',
                detail: `${target.chapName} 分析报告无可应用指令，用户放弃轻结算`,
            });
            return { ok: false, mode: 'none', aborted: 'empty-instructions' };
        }
        ledger.finish(runId, {
            status: 'done',
            detail: `${target.chapName} 分析报告无可应用指令，降级为轻结算`,
        });
        return await settleLight(deps, target, bodyText);
    }

    // 回滚/部分失败：不写表、不标记。三种数据状态不同，不能统一说「已回滚」：
    // - settlementPartial：回滚不完整（部分文件可能半改，需人工核对）；
    // - partialFailure（无 rollback）：附加步骤在回滚终态之后执行，已写入部分无法回滚；
    // - rollback：回滚完成，数据已恢复。
    if (result.rollback || result.settlementPartial || result.partialFailure?.length) {
        const detail = result.rollback
            ? `恢复 ${result.rollback.reverted} 项${result.rollback.failed > 0 ? `，回滚失败 ${result.rollback.failed} 项` : ''}`
            : result.settlementPartial
                ? '回滚不完整'
                : `附加步骤失败：${result.partialFailure!.join('、')}`;
        const aborted: SettlementOutcome['aborted'] = result.settlementPartial
            ? 'rollback-incomplete'
            : result.partialFailure?.length && !result.rollback
                ? 'partial-failure'
                : 'rolled-back';
        const ledgerFailure = aborted === 'rolled-back'
            ? `${target.chapName} 结算失败并已回滚（${detail}）`
            : aborted === 'rollback-incomplete'
                ? `${target.chapName} 结算失败，回滚不完整（${detail}）`
                : `${target.chapName} 结算失败，附加步骤已写入部分无法回滚（${detail}）`;
        ledger.finish(runId, {
            status: 'failed',
            failure: ledgerFailure,
        });
        return { ok: false, mode: 'full', aborted, failure: detail };
    }

    ledger.finish(runId, {
        status: 'done',
        detail: `${target.chapName} 结算表已写入`,
        settlement: summarizeSettlement(result),
    });

    const totalCreated = result.createdChars + result.createdLocs + result.createdFactions
        + result.createdItems + result.createdForeshadows + result.createdTimelines;

    const artifactReport: SettlementArtifactReport = await writeSettlementArtifacts({
        chapterName: target.chapName,
        volume: `第${target.volumeNumber}卷`,
        mode: 'full',
        result,
        model: '',
    }, {
        writeSettlementTable: async text => { await writeSettlementTable(deps, target, text); },
        writeSnapshot: () => writeStateSnapshot(deps, target, bodyText, result.chars),
        refreshNarrativeOverview: async () => {
            const overview = await engine.generateNarrativeOverview(target.project);
            if (overview.trim()) {
                await writeVaultText(app, pjNarrativeOverview(target.project), overview);
            }
        },
    });
    const warning = settlementArtifactNotice(artifactReport);

    return {
        ok: true,
        mode: 'full',
        updated: result.updated,
        created: totalCreated,
        artifactWarning: warning ? warning.replace(/^⚠️\s*/u, '') : undefined,
    };
}

/**
 * 轻结算：只按正文 frontmatter 更新实体出场状态。
 *
 * @param deps - 依赖
 * @param target - 目标
 * @param bodyText - 正文
 * @returns 结果
 */
async function settleLight(deps: SettlementDeps, target: SettlementTarget, bodyText: string): Promise<SettlementOutcome> {
    const trimmed = bodyText.trim();
    const wordCount = trimmed.length;
    let detail: Awaited<ReturnType<SettlementEngine['settleLight']>>;
    try {
        // 弹窗原实现把 bodyText 整段传入（引擎内部自己截取摘要）
        detail = await deps.engine.settleLight(target.project, target.chapDir, target.chapName, trimmed);
    } catch (error) {
        log.warn('[SettlementService] light settlement failed:', error);
        return { ok: false, mode: 'light', failure: error instanceof Error ? error.message : String(error) };
    }
    // 部分失败：引擎不标 settled，且每次写入幂等（重跑即可修复）。必须结构化返回，
    // 不能按「轻结算完成」收尾——旧实现丢弃返回值，UI/Agent 都会报成功（AR21）。
    if (detail.lightPartial) {
        const failures = detail.lightFailures;
        const parts: string[] = [];
        if (failures && failures.entities.length > 0) parts.push(`实体卡 ${failures.entities.join('、')}`);
        if (failures?.foreshadow) parts.push('伏笔库');
        if (failures?.bodyFrontmatter) parts.push('正文状态');
        const failure = `部分更新失败：${parts.join('、') || '实体/伏笔/正文状态'}；本章未标记 settled`;
        log.warn('[SettlementService] light settlement partial:', failure);
        return {
            ok: false,
            mode: 'light',
            aborted: 'light-partial',
            failure,
            wordCount,
            ...(failures ? { lightFailures: failures } : {}),
        };
    }
    return { ok: true, mode: 'light', wordCount };
}

/**
 * 写结算表（并可选打开给用户看）。
 *
 * @param deps - 依赖
 * @param target - 目标
 * @param content - 结算表内容
 * @returns 结算表路径
 */
async function writeSettlementTable(
    deps: SettlementDeps,
    target: SettlementTarget,
    content: string,
): Promise<string> {
    const settlePath = await writeSettlementTableFile(new ObsidianFileSystem(deps.app), {
        project: target.project,
        volume: `第${target.volumeNumber}卷`,
        chapterNum: target.chapterNumber,
        chapterName: target.chapName,
        content,
        chapDir: target.chapDir,
    });
    // 标记正文 settled —— 与弹窗一致，放在写表之后
    await markBodySettled(deps.app, target, settlePath);
    return settlePath;
}

/**
 * 写章节状态快照。
 *
 * @param deps - 依赖
 * @param target - 目标
 * @param bodyText - 正文
 * @param updatedChars - 更新过的角色名
 */
async function writeStateSnapshot(
    deps: SettlementDeps,
    target: SettlementTarget,
    bodyText: string,
    updatedChars: string[],
): Promise<void> {
    // 只在本章目录内找 Scene展开（避免全库扫描）
    const stepFiles = listFolderFiles<TFile>(deps.app.vault, target.chapDir, { recursive: false });
    const sceneFile = stepFiles.find(f => f.name.includes('Scene展开'));
    const sceneExpansion = sceneFile ? await deps.app.vault.read(sceneFile) : '';
    await writeChapterStateSnapshot(deps.app, {
        project: target.project,
        chapterNum: target.chapterNumber,
        chapterName: target.chapName,
        bodyText,
        sceneExpansion,
        updatedChars,
    });
}

/**
 * 把正文 frontmatter 的 status 标为 settled。
 *
 * @param app - Obsidian 应用
 * @param target - 目标
 * @param settlePath - 结算表路径（写入 link 字段）
 */
async function markBodySettled(app: App, target: SettlementTarget, settlePath: string): Promise<void> {
    const bodyFile = app.vault.getAbstractFileByPath(target.bodyPath);
    if (!(bodyFile instanceof TFile)) {
        log.warn('[SettlementService] body file missing, cannot mark settled:', target.bodyPath);
        return;
    }
    try {
        // D2-14（r3）：processFrontmatter 是整文件读改写，必须与协同自动保存/
        // BodyWriter 共用同一路径锁，否则会把并发写入的正文覆盖回旧快照。
        await withWriteLock(target.bodyPath, async () => {
            await new ObsidianFrontmatter(app).processFrontmatter(bodyFile, (fm: Record<string, unknown>) => {
                fm['status'] = 'settled';
                fm['结算表'] = settlePath;
            });
        });
    } catch (error) {
        log.warn('[SettlementService] failed to mark body settled:', error);
    }
}
